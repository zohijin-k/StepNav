// Phase 8 — Continuous Data Pipeline. Source registry, scheduled crawler, incremental change detection, student
// support classifier, information normalizer, validation and publishing, on fixtures only (tests/fixtures/pipeline).
// No test in this file sends a network request: the fixture site answers from local files and the global fetch is
// replaced by one that fails the test if anything reaches it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {JSDOM, VirtualConsole} from 'jsdom';
import {assertCatalog} from '../lib/catalog.js';
import * as changelogLib from '../lib/changelog.js';
import * as engine from '../lib/engine.js';
import * as navigation from '../lib/navigation.js';
import * as router from '../lib/welfare-router.js';
import {adapterFor, adapterIds, registerAdapter} from '../pipeline/adapters.mjs';
import {CATEGORY_IDS, classify} from '../pipeline/classifier.mjs';
import {Collector, UNKNOWN} from '../pipeline/collector.mjs';
import {closedBetween, postIdOf, postKey} from '../pipeline/detect.mjs';
import {normalizeHtml, segmentHtml, stepList} from '../pipeline/html.mjs';
import {DEFAULT_POLICY, SYSTEM_REVIEWER, decide, loadPolicy} from '../pipeline/policy.mjs';
import {compileCatalog, reviewedChanges} from '../pipeline/publish.mjs';
import {publishRelease, rollbackTo, versions} from '../pipeline/publisher.mjs';
import {STATUSES, UNITS, activeSources, addSource, loadRegistry, readRegistry, registrySummary, setInterval as setSourceInterval, setStatus} from '../pipeline/registry.mjs';
import {plan, resume, runScheduler} from '../pipeline/scheduler.mjs';
import {pipelineStatus, statusText} from '../pipeline/status.mjs';
import {lockHolder, readJson, readOriginal, withState} from '../pipeline/state.mjs';
import {linkHostsPath, validateCandidate, readHosts} from '../pipeline/validate.mjs';
import {auditData} from '../scripts/data-audit.mjs';
import {manualCatalog} from '../scripts/prepare-data.mjs';
import {HOST, LISTING, PROJECT, SCHOLARSHIP, fixtureRegistry, fixtureSite, notice, page, repo, scratchProject} from './fixtures/pipeline/harness.mjs';

const json = path => JSON.parse(readFileSync(join(repo, path), 'utf8'));
const operational = json('data/pipeline/sources.json');
const realFetch = globalThis.fetch;
let leaked = 0;
globalThis.fetch = async url => { leaked++; throw Error('a test tried to reach the network: ' + url); };
test.after(() => { globalThis.fetch = realFetch; });

const titles = {scholarship:'새빛 생활비 장학금', counseling:'겨울방학 개인 심리상담', checkup:'학생 건강검진 지원', tutoring:'겨울학기 코딩 튜터링 참여 학생 모집', contest:'캠퍼스 문제해결 아이디어 공모전 참가자 모집'};
const licensedIds = ['kosaf-student-aid-csv','kosaf-study-abroad-csv','jeonju-youth-guide','ontong-youth-api'];
const hostsOf = requests => [...new Set(requests.map(url => new URL(url).hostname))];

// ================================================================ 1. Source Registry
test('1 registry: every operational source has an owner unit, a collection type, an interval, terms and one of three statuses', () => {
  const registry = loadRegistry(operational);
  assert.equal(registry.environment, 'operational');
  // Phase 9 widened the registry from 23 to 157 sources (source survey of 2026-12-04); the rules checked here are unchanged.
  assert.equal(registry.sources.length, 162);
  assert.equal(registry.defaults.intervalMinutes, 60, 'the default collection interval is 60 minutes');
  for (const source of registry.sources) {
    assert(Object.hasOwn(UNITS, source.unit) && Object.hasOwn(STATUSES, source.status), source.id);
    // Phase 9: a site whose board address is unconfirmed has no parser assigned (and can never be collected).
    assert(source.kind === 'site' ? source.adapter === 'unassigned' : adapterIds().includes(source.adapter), `${source.id} names a registered parser adapter`);
    assert(source.url.startsWith('https://') && source.name && source.intervalMinutes === (source.id === 'jeonju-youth-guide' ? 10080 : source.id === 'ontong-youth-api' ? 1440 : 60), source.id);
  }
  assert.deepEqual(Object.keys(STATUSES), ['allowed', 'needs-review', 'suspended']);
  assert.deepEqual(Object.values(STATUSES), ['수집 허용', '확인 필요', '수집 중단']);
  assert.deepEqual(Object.values(UNITS), ['본부', '단과대', '학과', '사업단', '부속·지원기관', '공공기관']);
  const summary = registrySummary(registry);
  assert.deepEqual(summary.byStatus, {allowed:4, 'needs-review':158, suspended:0});
  assert.equal(summary.byUnit.public, 7);
  assert(summary.byUnit.headquarters > 0 && summary.byUnit.project === 1 && summary.byUnit.institute > 0);
  // Phase 9: colleges and departments are registered (as sites to be confirmed), none of them collected.
  assert.deepEqual([summary.byUnit.department, summary.byUnit.college], [102, 15]);
  for (const policy of Object.values(registry.policies)) assert(policy.terms && policy.policyUrl, 'each reviewed origin records its terms of use');
});

test('1 registry: only the licensed open-data sources are active; every JBNU source stays registered but uncollected', () => {
  const registry = loadRegistry(operational);
  assert.deepEqual(activeSources(registry).map(source => source.id), licensedIds);
  const withheld = registry.sources.filter(source => new URL(source.url).hostname.endsWith('jbnu.ac.kr'));
  assert.equal(withheld.length, 155);
  for (const source of withheld) {
    assert.equal(source.status, 'needs-review', source.id);
    assert.equal(source.permission.confirmed, false, source.id);
    assert.match(source.statusReason, /수집 권한 미확인|수집 권한도 확인되지 않았습니다/);
  }
  const {due, waiting, inactive} = plan(registry, {}, '2026-12-04T00:00:00Z');
  const configured = Boolean(process.env.STEPNAV_YOUTH_API_KEY?.trim());
  assert.deepEqual(due.map(source => source.id), configured ? licensedIds : licensedIds.slice(0,3));
  assert.deepEqual(waiting, configured ? [] : [{id:'ontong-youth-api',reason:'credentials-required'}]);
  assert.equal(inactive.length, 158);
});

test('1 registry: a source without a confirmed permission cannot be marked allowed, by hand or by command', t => {
  const forged = structuredClone(operational);
  forged.sources.find(source => source.id === 'jbnu-notice-board').status = 'allowed';
  assert.throws(() => loadRegistry(forged), /"allowed" without a confirmed collection permission/);
  // An "allowed" flag on the origin is not enough either: the review record must be complete and cover the path.
  forged.policies['https://www.jbnu.ac.kr'].allowPublicCollection = true;
  assert.throws(() => loadRegistry(forged), /불완전/);
  forged.policies['https://www.jbnu.ac.kr'].paths = ['/web/other/'];
  assert.throws(() => loadRegistry(forged), /허용된 경로 밖/);

  const project = scratchProject(t);
  const path = 'data/pipeline/sources.json', before = project.bytes(path);
  const options = {environment:'fixture', by:'검토자', note:'승낙 문서 확인'};
  assert.throws(() => setStatus(path, 'fixture-college-notice', 'allowed', options), /without a confirmed collection permission/);
  assert.throws(() => setStatus(path, 'fixture-department-notice', 'allowed', options), /이용 조건 검토 기록이 없습니다/);
  assert(project.bytes(path).equals(before), 'a refused change leaves the registry file untouched');
  assert.throws(() => setStatus(path, 'fixture-hq-notice-board', 'suspended', {environment:'fixture'}), /--by and --note/);

  // Stopping and re-allowing a source that does have a permission record works, and is recorded with who and why.
  assert.equal(setStatus(path, 'fixture-hq-notice-board', 'suspended', {...options, note:'기관 요청'}).status, 'suspended');
  assert.equal(activeSources(project.registry()).some(source => source.id === 'fixture-hq-notice-board'), false);
  const again = setStatus(path, 'fixture-hq-notice-board', 'allowed', options);
  assert.deepEqual(again.history.map(entry => entry.status), ['suspended', 'allowed']);

  // A new source always starts as "확인 필요", whatever its origin.
  const added = addSource(path, {id:'fixture-new-department', name:'[fixture] 새 학과 공지', unit:'department', url:HOST + '/web/fixture/dept/list.do', kind:'listing'}, options);
  assert.equal(added.status, 'needs-review');
  assert.equal(project.registry().sources.find(source => source.id === 'fixture-new-department').unit, 'department');
  assert.throws(() => addSource(path, {id:'fixture-new-department', name:'x', unit:'department', url:HOST + '/web/fixture/dept2/list.do', kind:'listing'}, options), /\.id/);
  assert.throws(() => addSource(path, {id:'outside', name:'x', unit:'public', url:'https://example.com/list', kind:'listing'}, options), /outside the official collection scope/);
  assert.equal(setSourceInterval(path, 'fixture-project-notice', 15, {environment:'fixture'}).intervalMinutes, 15);
  assert.throws(() => setSourceInterval(path, 'fixture-project-notice', 2, {environment:'fixture'}), /intervalMinutes/);
});

test('1 registry: real sources and fixtures cannot be loaded into each other\'s pipeline', t => {
  assert.throws(() => loadRegistry(fixtureRegistry()), /marked "fixture"; the operational pipeline does not load it/);
  assert.throws(() => loadRegistry(operational, {environment:'fixture'}), /marked "operational"; the fixture pipeline does not load it/);
  const fixtureIds = fixtureRegistry().sources.map(source => source.id);
  assert(fixtureIds.every(id => id.startsWith('fixture-')) && !operational.sources.some(source => /fixture/.test(source.id + source.url)));
  // The operator CLI in a project that holds the fixture registry refuses to collect, and sends nothing.
  const project = scratchProject(t);
  for (const command of ['tick', 'status']) {
    const result = spawnSync(process.execPath, [join(repo, 'pipeline/cli.mjs'), command], {cwd:project.dir, encoding:'utf8'});
    assert.equal(result.status, 1, command);
    assert.match(result.stderr, /marked "fixture"/);
  }
  assert.equal(project.state().runs.length, 0);
});

// ================================================================ 2. Scheduled Crawler
test('2 crawler: a tick requests only allowed sources and names every source it did not collect', async t => {
  const project = scratchProject(t);
  const run = await project.tick();
  assert.equal(run.status, 'success');
  assert.equal(run.trigger, 'schedule');
  assert.deepEqual(hostsOf(project.site.requests), ['www.jbnu.ac.kr'], 'nothing is sent to the unconfirmed college, department or portal sources');
  assert(!project.site.requests.some(url => url.includes('/fixture/stopped/')), 'a suspended source is not requested');
  assert.deepEqual(run.skippedSources, [
    {id:'fixture-college-notice', status:'needs-review'}, {id:'fixture-department-notice', status:'needs-review'},
    {id:'fixture-institute-stopped', status:'suspended'}, {id:'fixture-public-portal', status:'needs-review'}
  ]);
  assert.deepEqual(run.sources.filter(source => source.id).map(source => [source.id, source.outcome]),
    [['fixture-hq-notice-board', 'ok'], ['fixture-project-notice', 'ok']]);
  assert.equal(leaked, 0);
});

test('2 crawler: each source follows its own interval; the default is 60 minutes and can be changed', async t => {
  const project = scratchProject(t);
  await project.tick();
  const due = () => plan(project.registry(), project.state(), project.now()).due.map(source => source.id);
  project.advance(29);
  assert.deepEqual(due(), []);
  const idle = await project.tick();
  assert.equal(idle.status, 'idle');
  project.advance(1);
  assert.deepEqual(due(), ['fixture-project-notice'], 'the 30-minute source is due first');
  project.advance(30);
  assert.deepEqual(due(), ['fixture-hq-notice-board', 'fixture-project-notice']);
  // A shorter interval for the whole run (CLI --interval / STEPNAV_COLLECT_INTERVAL_MINUTES).
  project.at('2026-12-04T09:00:00+09:00');
  project.advance(10);
  assert.deepEqual(plan(project.registry(), project.state(), project.now(), {intervalOverride:10}).due.length, 2);
  // And per source, in the registry.
  setSourceInterval('data/pipeline/sources.json', 'fixture-hq-notice-board', 5, {environment:'fixture'});
  assert.deepEqual(due(), ['fixture-hq-notice-board']);
  const waiting = plan(project.registry(), project.state(), project.now()).waiting;
  assert.deepEqual(waiting.map(item => [item.id, item.reason]), [['fixture-project-notice', 'interval']]);
});

test('2 crawler: requests to one host are spaced, capped per run and time out', async () => {
  const registry = loadRegistry(fixtureRegistry(), {environment:'fixture'});
  const site = fixtureSite({[LISTING]:{page:'listing-v1.html'}, [PROJECT]:{page:'project-notice.html'}, [notice(900003)]:{timeout:true}});
  const collector = new Collector({fetcher:site.fetcher, wait:site.wait, policies:registry.policies, minDelaySeconds:registry.defaults.minDelaySeconds, maxRequestsPerRun:3});
  await collector.collect(LISTING);
  await collector.collect(PROJECT);
  assert(site.waits.length >= 2 && site.waits.every(ms => ms > 1500 && ms <= 2000), 'at least the minimum gap between requests to the same host: ' + site.waits);
  await assert.rejects(collector.collect(notice(900003)), {code:'rate'}, 'the fourth request of the run to this host is refused');
  const slow = new Collector({fetcher:site.fetcher, wait:site.wait, policies:registry.policies});
  await assert.rejects(slow.collect(notice(900003)), {code:'timeout'});
  const strict = new Collector({fetcher:(url, init) => { assert(init.signal instanceof AbortSignal); return site.fetcher(url); }, wait:site.wait, policies:registry.policies, timeoutMs:1234});
  assert.equal(strict.timeoutMs, 1234);
  await strict.collect(LISTING);
});

test('2 crawler: failures back off (15 → 30 → 60 … minutes, capped) and recover on the next success', async t => {
  const project = scratchProject(t);
  project.site.set(PROJECT, {error:'ECONNRESET'});
  const entry = () => project.state().schedule.sources['fixture-project-notice'];
  const gaps = [];
  for (let attempt = 0; attempt < 7; attempt++) {
    const run = await project.tick({force:true});
    assert.equal(run.sources.find(source => source.id === 'fixture-project-notice').outcome, 'failed');
    gaps.push((Date.parse(entry().nextAttemptAt) - Date.parse(entry().lastAttemptAt)) / 60_000);
    project.advance(gaps.at(-1));
  }
  assert.deepEqual(gaps, [15, 30, 60, 120, 240, 360, 360]);
  assert.equal(entry().consecutiveFailures, 7);
  assert.deepEqual(entry().lastError, {code:'network', stage:'collection'});
  assert.equal(plan(project.registry(), project.state(), project.now()).due.some(source => source.id === 'fixture-project-notice'), true);
  project.site.set(PROJECT, {page:'project-notice.html'});
  await project.tick();
  assert.deepEqual([entry().consecutiveFailures, entry().lastError], [0, null]);
  assert.equal(project.state().proposals.some(item => item.kinds.includes('deleted')), false, 'seven failed attempts proposed no deletion');
});

test('2 crawler: an access restriction stops the host for the run, cools down for a day and is never worked around', async t => {
  const project = scratchProject(t);
  await project.tick();
  const pages = () => project.site.requests.filter(url => !url.endsWith('/robots.txt')).length;
  const sent = pages();
  project.site.set(LISTING, {status:403});
  project.advance(60);
  const run = await project.tick();
  const board = run.sources.find(source => source.id === 'fixture-hq-notice-board');
  assert.deepEqual([board.outcome, board.restricted, board.status], ['failed', true, 403]);
  // After the 403 nothing else was asked of that host in this run — not the other source, not the discovered notices.
  assert.equal(pages() - sent, 1);
  assert(run.sources.filter(source => source !== board).every(source => source.code === 'access'));
  const entry = () => project.state().schedule.sources['fixture-hq-notice-board'];
  assert.equal((Date.parse(entry().nextAttemptAt) - Date.parse(entry().lastAttemptAt)) / 60_000, 1440);
  project.advance(120);
  assert.equal(plan(project.registry(), project.state(), project.now()).due.some(source => source.id === 'fixture-hq-notice-board'), false, 'still cooling down');
  // Three restrictions in a row pause the source until a person resumes it.
  for (let i = 0; i < 2; i++) { project.advance(1440); await project.tick(); }
  assert.equal(entry().paused.reason, 'access-restricted');
  project.advance(100000);
  const {due, waiting} = plan(project.registry(), project.state(), project.now());
  assert.equal(due.some(source => source.id === 'fixture-hq-notice-board'), false, 'a paused source does not come back by itself');
  assert.equal(waiting.find(item => item.id === 'fixture-hq-notice-board').reason, 'paused');
  await assert.rejects(withState(project.root, state => resume(state, 'fixture-hq-notice-board', {by:'운영자'})), /--by and --note/);
  await withState(project.root, state => resume(state, 'fixture-hq-notice-board', {by:'운영자', note:'기관에 확인 후 재개', now:project.now()}));
  assert.equal(plan(project.registry(), project.state(), project.now()).due.some(source => source.id === 'fixture-hq-notice-board'), true);
  assert.equal(project.state().proposals.some(item => item.kinds.includes('deleted')), false);
});

test('2 crawler: robots.txt is obeyed and its absence stops collection', async t => {
  const project = scratchProject(t);
  project.site.set(HOST + '/robots.txt', {body:'User-agent: *\nDisallow: /web/fixture/project/\n'});
  const run = await project.tick();
  assert.deepEqual(run.sources.find(source => source.id === 'fixture-project-notice').code, 'robots');
  assert(!project.site.requests.includes(PROJECT), 'a disallowed address is never requested');
  const closed = scratchProject(t);
  closed.site.set(HOST + '/robots.txt', {status:500});
  const blocked = await closed.tick();
  assert.equal(blocked.status, 'failed');
  assert(blocked.sources.every(source => source.code === 'robots' && source.restricted));
  assert.deepEqual(closed.site.requests, [HOST + '/robots.txt']);
});

test('2 crawler: two runs never overlap; an abandoned lock is reclaimed, a live one is respected', async t => {
  const project = scratchProject(t);
  let inner;
  await withState(project.root, async () => {
    inner = await withState(project.root, () => 'ran').catch(error => error);
    assert.deepEqual([lockHolder(project.root).alive, lockHolder(project.root).pid], [true, process.pid]);
  });
  assert.equal(inner.code, 'LOCKED');
  assert.equal(lockHolder(project.root).locked, false);
  // A lock left by a process that no longer exists.
  mkdirSync(join(project.root, 'lock'));
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  writeFileSync(join(project.root, 'lock/pid'), String(dead));
  assert.equal(lockHolder(project.root).alive, false);
  assert.equal(await withState(project.root, () => 'reclaimed'), 'reclaimed');
  // The scheduler loop runs ticks one after another and stops on its signal.
  let active = 0, peak = 0;
  const stop = new AbortController();
  const results = [];
  const count = await runScheduler({everyMinutes:60, signal:stop.signal, maxTicks:3, sleep:async ms => { assert.equal(ms, 3_600_000); },
    tick:async () => { active++; peak = Math.max(peak, active); await new Promise(resolve => setTimeout(resolve, 5)); active--; return {status:'idle'}; },
    onResult:result => results.push(result.status)});
  assert.deepEqual([count, peak, results], [3, 1, ['idle', 'idle', 'idle']]);
  const failing = await runScheduler({everyMinutes:1, maxTicks:1, tick:async () => { throw Error('boom'); }, onResult:result => results.push(result.error)});
  assert.deepEqual([failing, results.at(-1)], [1, 'boom'], 'a tick that throws does not end the scheduler silently');
  await assert.rejects(runScheduler({everyMinutes:0, tick:async () => ({})}), /at least 1 minute/);
});

test('2 crawler: sources are parsed through adapters, and a new adapter extends the pipeline without touching the loop', async t => {
  assert.deepEqual(adapterIds().slice(0, 3), ['html-detail', 'html-listing', 'kosaf-portal-csv']);
  assert.throws(() => adapterFor({kind:'detail', adapter:'no-such-adapter'}), /No parser adapter registered/);
  assert.throws(() => adapterFor({kind:'listing', adapter:'html-detail'}), /does not read listing sources/);
  assert.throws(() => registerAdapter('html-detail', {collect() {}, parse() {}}), /already registered/);
  assert.throws(() => registerAdapter('broken', {collect() {}}), /Invalid parser adapter/);
  // A JSON feed adapter, registered by the test.
  registerAdapter('fixture-json-feed', {kinds:['detail'],
    collect:(collector, source, url) => collector.collect(url, {types:/^application\/json\b/}),
    parse:raw => ({records:JSON.parse(raw.toString('utf8')).items.map(item => ({identity:'feed/' + item.id, fields:{
      title:item.name, target:item.who, eligibility:UNKNOWN, period:UNKNOWN, benefit:item.what, documents:UNKNOWN, procedure:UNKNOWN,
      department:item.office, apply:UNKNOWN, opensAt:UNKNOWN, deadline:UNKNOWN}}))})
  });
  const registry = fixtureRegistry();
  registry.sources = [{id:'fixture-feed', name:'[fixture] JSON 피드', unit:'project', url:HOST + '/web/fixture/feed.json', kind:'detail', adapter:'fixture-json-feed', status:'allowed', programIds:[]}];
  const site = fixtureSite({[HOST + '/web/fixture/feed.json']:{type:'application/json',
    body:JSON.stringify({items:[{id:1, name:'근로장학생 모집', who:'학부 재학생', what:'교내 근로 장학금', office:'학생지원과'}]})}});
  const project = scratchProject(t, {registry, site});
  const run = await project.tick();
  assert.equal(run.drafts, 1);
  assert.deepEqual([project.pending()[0].fields.title, project.pending()[0].classification.category], ['근로장학생 모집', 'aid']);
});

// ================================================================ 3. Incremental Change Detection
test('3 detection: new notices are found once; the same post under another address or in a later run is not duplicated', async t => {
  const project = scratchProject(t);
  const first = await project.tick();
  assert.equal(first.drafts, 4, 'scholarship, two programs of one notice, tutoring');
  const state = project.state();
  assert.deepEqual(Object.keys(state.discovered), [SCHOLARSHIP, notice(900002), notice(900003), notice(900004)],
    'the listing shows post 900001 twice (paging parameter); it is registered once');
  assert.equal(postKey(SCHOLARSHIP), postKey(notice(900001) + '?menu=2377&pageIndex=2'));
  assert.equal(postIdOf(SCHOLARSHIP), 'board:900001');
  assert.equal(postIdOf('https://iei.jbnu.ac.kr/appProgram/iei/11469/view.do'), 'program:iei:11469');
  assert.equal(postIdOf('https://swuniv.jbnu.ac.kr/main/jbnusw?bwrite_id=VcWdOQ4jJ8B2&do=view&gc=605XOAS'), 'bwrite_id:VcWdOQ4jJ8B2');
  assert.equal(postIdOf(HOST + '/web/academic/scholarship/sub02.do'), null, 'a fixed information page has no post ID');
  assert.equal(state.proposals.find(item => item.fields.title === titles.scholarship).postId, 'board:900001');
  assert.deepEqual(first.sources.map(source => source.change), Array(6).fill('new'));

  project.advance(60);
  const second = await project.tick();
  assert.deepEqual([second.drafts, second.unchanged, second.status], [0, 4, 'success']);
  assert(second.sources.every(source => source.change === 'unchanged'));
  assert.equal(project.state().proposals.length, state.proposals.length);
  const post = project.state().posts[postKey(SCHOLARSHIP)];
  assert.deepEqual([post.revisions.length, post.status, post.firstSeenAt < post.lastSeenAt], [1, 'present', true]);
});

test('3 detection: a modified notice gives a before/after comparison and keeps the earlier version', async t => {
  const project = scratchProject(t);
  await project.tick();
  const original = project.proposalFor(titles.scholarship);
  const firstRaw = project.state().observations.find(item => item.id === original.observationId).rawHash;
  project.site.set(SCHOLARSHIP, {page:'notice-900001-v2-deadline.html'});
  project.advance(60);
  const run = await project.tick();
  assert.equal(run.drafts, 1);
  assert.equal(run.sources.find(source => source.url === SCHOLARSHIP).change, 'modified');
  const changed = project.proposalFor(titles.scholarship);
  assert.equal(changed.programId, original.programId, 'the same post is the same program, not a second one');
  assert.deepEqual(Object.keys(changed.changes).sort(), ['deadline', 'period']);
  assert.deepEqual(changed.changes.deadline, {before:'2026-12-24T18:00:00+09:00', after:'2026-12-31T18:00:00+09:00'});
  assert.equal(changed.before.deadline, '2026-12-24T18:00:00+09:00');
  // History: the superseded candidate, both revisions and both archived originals are still there.
  const state = project.state();
  assert.equal(state.proposals.find(item => item.id === original.id).decision.status, 'superseded');
  const post = state.posts[postKey(SCHOLARSHIP)];
  assert.equal(post.revisions.length, 2);
  assert.notEqual(post.revisions[0].contentHash, post.revisions[1].contentHash);
  assert.deepEqual(post.revisions.map(revision => revision.rawHash)[0], firstRaw);
  assert(readOriginal(project.root, firstRaw).equals(page('notice-900001-v1.html')), 'the text before the change can still be read');
  assert(readOriginal(project.root, post.revisions[1].rawHash).equals(page('notice-900001-v2-deadline.html')));
});

test('3 detection: a temporary access failure is never a deletion; only repeated "not found" over a day, or 410 Gone, is', async t => {
  const project = scratchProject(t);
  await project.tick();
  await project.review(project.proposalFor(titles.tutoring).id);
  project.advance(60);
  assert.equal((await project.tick()).publication.status, 'published');
  const deleted = () => project.state().proposals.filter(item => item.kinds.includes('deleted'));
  // Server errors, dropped connections, timeouts and an unreadable page, hour after hour.
  for (const route of [{status:503}, {error:'ECONNRESET'}, {timeout:true}, {status:500}, {body:'<main><h1>점검 중입니다</h1></main>'}, {error:'ETIMEDOUT'}]) {
    project.site.set(PROJECT, route);
    project.advance(1500);
    await withState(project.root, state => { const entry = state.schedule.sources['fixture-project-notice']; delete entry.paused; entry.accessDenials = 0; });
    const run = await project.tick({force:true});
    assert.equal(run.sources.find(source => source.id === 'fixture-project-notice').outcome, 'failed', JSON.stringify(route));
  }
  assert.equal(deleted().length, 0);
  assert.equal(project.state().posts[postKey(PROJECT)].status, 'present', 'the post is still considered present');

  // The site answers "not found": twice within two hours is not enough…
  project.site.set(PROJECT, {status:404});
  for (let i = 0; i < 2; i++) { project.advance(60); await project.tick({force:true}); }
  assert.equal(deleted().length, 0);
  assert.deepEqual([project.state().posts[postKey(PROJECT)].status, project.state().posts[postKey(PROJECT)].misses], ['missing', 2]);
  // …a page that comes back in between resets the count…
  project.site.set(PROJECT, {page:'project-notice.html'});
  project.advance(60); await project.tick({force:true});
  assert.equal(project.state().posts[postKey(PROJECT)].misses, 0);
  // …and three misses spread over more than 24 hours make a deletion candidate, which still waits for a person.
  project.site.set(PROJECT, {status:404});
  for (let i = 0; i < 2; i++) { project.advance(60); await project.tick({force:true}); }
  assert.equal(deleted().length, 0, 'three misses are required');
  project.advance(60); await project.tick({force:true});
  assert.equal(deleted().length, 0, 'and they must span the minimum period');
  project.advance(24 * 60);
  const run = await project.tick({force:true});
  assert.equal(run.sources.find(source => source.id === 'fixture-project-notice').deletionCandidate, true);
  assert.equal(deleted().length, 1);
  assert.deepEqual([deleted()[0].status, deleted()[0].decision, deleted()[0].policy.rule], ['removed', undefined, 'deletion']);
  const listed = project.file('data/catalog.json').programs.find(p => p.title === titles.tutoring);
  assert.equal(listed.retired, undefined, 'the program stays in the catalog until a person confirms the removal');

  // 410 Gone is explicit: one answer is enough for a candidate.
  const gone = scratchProject(t);
  await gone.tick();
  await gone.review(gone.proposalFor(titles.tutoring).id);
  gone.advance(60); await gone.tick();
  gone.site.set(PROJECT, {status:410});
  gone.advance(60); await gone.tick();
  assert.equal(gone.state().proposals.filter(item => item.kinds.includes('deleted')).length, 1);

  // A notice that disappears before it was ever published leaves no deletion to review: its open candidate is closed.
  const unpublished = scratchProject(t);
  await unpublished.tick();
  unpublished.site.set(PROJECT, {status:410});
  unpublished.advance(60); await unpublished.tick();
  const candidate = unpublished.proposalFor(titles.tutoring);
  assert.deepEqual([candidate.decision.status, candidate.decision.reason], ['superseded', 'source-removed']);
  assert.equal(unpublished.state().proposals.some(item => item.kinds.includes('deleted')), false);
});

test('3 detection: closing dates are detected from the clock, in the catalog and on the next collection', async t => {
  const project = scratchProject(t);
  await project.tick();
  await project.review(project.proposalFor(titles.scholarship).id);
  project.advance(60);
  const published = await project.tick();
  assert.equal(published.publication.status, 'published');
  const catalog = project.file('data/catalog.json');
  assert.deepEqual(closedBetween(catalog, '2026-12-24T17:00:00+09:00', '2026-12-24T18:00:00.001+09:00').map(p => p.title), [titles.scholarship]);
  assert.deepEqual(closedBetween(catalog, '2026-12-24T18:00:00+09:00', '2026-12-25T00:00:00+09:00'), [], 'reported once, in the interval that contains the deadline');
  project.at('2026-12-24T17:30:00+09:00');
  await project.tick();
  project.at('2026-12-24T18:30:00+09:00');
  const run = await project.tick({force:true});
  assert.deepEqual(run.closedSinceLastTick.map(p => p.title), [titles.scholarship]);
  // The same notice, collected after its deadline, is marked closed without any change of its text.
  const closed = project.proposalFor(titles.scholarship);
  assert.deepEqual([closed.kinds, closed.status, Object.keys(closed.changes)], [['closed'], 'closed', []]);
});

// ================================================================ 4. Student Support Classifier
const blank = {title:UNKNOWN, target:UNKNOWN, eligibility:UNKNOWN, period:UNKNOWN, benefit:UNKNOWN, documents:UNKNOWN, procedure:UNKNOWN, department:UNKNOWN, apply:UNKNOWN, opensAt:UNKNOWN, deadline:UNKNOWN};
const notice_ = (title, extra = {}) => ({...blank, title, ...extra});

test('4 classifier: each of the six categories is recognised, with the words the decision was based on', () => {
  const cases = [
    ['aid', '2027학년도 1학기 근로장학생 모집', {target:'학부 재학생', benefit:'교내 근로 장학금 지급'}],
    ['aid', '긴급 생활비 지원 신청 안내', {target:'재학생', benefit:'생활비 지원'}],
    ['wellness', '재학생 개인상담 및 심리검사 신청 안내', {target:'재학생'}],
    ['wellness', '학생 의료공제 의료비 신청', {target:'재학생', benefit:'의료비 지원'}],
    ['learning', '학습법 튜터링 프로그램 참여자 모집', {target:'학부생'}],
    ['learning', '하계 현장실습 참여 학생 모집', {target:'3·4학년 재학생'}],
    ['activity', '창업 아이디어 경진대회 참가자 모집', {target:'재학생 팀'}],
    ['activity', '대학 홍보대사 서포터즈 선발', {target:'학부 재학생'}],
    ['academic', '2027학년도 1학기 휴학·복학 신청 안내', {target:'재적생', procedure:'통합정보시스템에서 신청'}],
    ['academic', '동계 계절학기 수강신청 안내', {target:'재학생'}],
    ['campus', '2027학년도 1학기 생활관 입주생 모집', {target:'재학생'}],
    ['campus', '도서관 그룹학습실 예약 이용 안내', {target:'재학생'}]
  ];
  for (const [category, title, extra] of cases) {
    const result = classify(notice_(title, extra));
    assert.deepEqual([result.support, result.category, result.confidence], [true, category, 'high'], `${title} → ${JSON.stringify(result.scores)}`);
    assert(result.evidence.length && result.evidence.every(item => item.category === category && item.term), title);
  }
  assert.deepEqual(new Set(cases.map(([category]) => category)), new Set(CATEGORY_IDS));
  assert.deepEqual(CATEGORY_IDS, json('data/categories.json').map(category => category.id), 'the classifier and the catalog use the same six categories');
  // Deterministic: the same notice always gets the same answer.
  assert.deepEqual(classify(notice_(cases[0][1], cases[0][2])), classify(notice_(cases[0][1], cases[0][2])));
});

test('4 classifier: notices that are not student support are recognised, with the rule that decided it', () => {
  const cases = [
    ['학생식당 운영 지원 용역 입찰 공고', {target:'급식 운영 업체'}, 'excluded:procurement'],
    ['행정 직원 채용 모집 공고', {target:'일반인'}, 'excluded:staff-hiring'],
    ['전임교원 초빙 공고', {}, 'excluded:staff-hiring'],
    ['2026학년도 2학기 국가장학금 선발 결과 발표', {target:'신청 학생'}, 'excluded:result'],
    ['도서관 냉난방 공사 안내', {}, 'excluded:facility-work'],
    ['2026학년도 전기 학위수여식 안내', {}, 'excluded:ceremony-news'],
    ['교직원 건강검진 신청 안내', {target:'교직원'}, 'audience:not-students'],
    ['총장 동정', {}, 'excluded:ceremony-news'],
    ['2027학년도 대학 요람 발간', {}, 'no-support-terms']
  ];
  for (const [title, extra, reason] of cases) {
    const result = classify(notice_(title, extra));
    assert.deepEqual([result.support, result.category, result.reason], [false, null, reason], title);
  }
  // A category word alone, with nothing a student can act on, is not enough.
  assert.deepEqual([classify(notice_('장학 제도의 역사')).support, classify(notice_('장학 제도의 역사')).reason], [false, 'no-application-information']);
  // Students named next to staff are still students.
  assert.equal(classify(notice_('심리상담 신청 안내', {target:'재학생 및 교직원'})).support, true);
});

test('4 classifier: unrelated notices never reach the review queue or the catalog, and a reviewer can overrule the classifier', async t => {
  const project = scratchProject(t);
  await project.tick();
  const state = project.state();
  assert.deepEqual(Object.values(state.excluded).map(item => [item.title, item.reason]).sort(),
    [['학생식당 운영 지원 용역 입찰 공고', 'excluded:procurement'], ['행정 직원 채용 모집 공고', 'excluded:staff-hiring']]);
  assert.equal(state.proposals.some(item => /입찰|채용/.test(item.fields?.title ?? '')), false);
  // Collected again, they stay excluded and are not recorded twice.
  project.advance(60);
  const again = await project.tick();
  assert.deepEqual([again.excluded, Object.keys(project.state().excluded).length], [2, 2]);
  // Even an approval of everything in the queue cannot publish them: they are not candidates.
  for (const proposal of project.pending()) await project.review(proposal.id);
  project.advance(60);
  await project.tick();
  const published = project.file('data/catalog.json').programs.map(p => p.title);
  assert(published.includes(titles.scholarship) && published.includes(titles.counseling) && published.includes(titles.checkup) && published.includes(titles.tutoring));
  assert.equal(published.some(title => /입찰|채용/.test(title)), false);

  // A reviewer decides the hiring notice is a student job programme after all.
  await withState(project.root, current => {
    current.overrides = {[notice(900004)]:{category:'aid', by:'검토자', note:'학생 근로 모집으로 확인', at:project.now()}};
    delete current.excluded[notice(900004)];
  });
  project.advance(60);
  await project.tick();
  const included = project.proposalFor('행정 직원 채용 모집 공고');
  assert.deepEqual([included.classification.category, included.classification.reason, included.policy.rule, included.decision], ['aid', 'operator-override', 'new-program', undefined]);
});

test('4 classifier: one notice with several programs becomes one candidate per program', async t => {
  const segments = segmentHtml(page('notice-900002.html'), notice(900002));
  assert.deepEqual(segments.map(segment => segment.fields.title), [titles.counseling, titles.checkup]);
  const [counseling, checkup] = segments;
  assert.deepEqual([counseling.fields.target, counseling.fields.opensAt, counseling.fields.deadline, counseling.fields.benefit],
    ['재학생 및 휴학생', '2026-12-14', '2027-01-15', '전문상담사 1:1 심리상담 최대 6회']);
  assert.deepEqual([checkup.fields.target, checkup.fields.documents, checkup.fields.deadline], ['학부 재학생', '건강검진 신청서', UNKNOWN]);
  // What the notice states once applies to both, and is marked as inherited from the notice.
  for (const segment of segments) {
    assert.deepEqual([segment.fields.department, segment.fields.procedure], ['학생상담센터', '센터 누리집 온라인 신청']);
    assert.deepEqual(segment.details.inherited, ['department', 'procedure']);
    assert.equal(segment.details.noticeTitle, '겨울방학 마음건강 지원 프로그램 신청 안내');
  }
  assert.notEqual(counseling.textHash, checkup.textHash);
  // A table with one program per row.
  const table = '<main><h1>2027학년도 1학기 교내 장학 안내</h1><p>담당부서: 학생지원과</p><table><tr><th>제도명</th><th>지원대상</th><th>신청기간</th></tr>' +
    '<tr><td>성적우수 장학금</td><td>직전 학기 성적 상위 재학생</td><td>2026-12-10 ~ 2026-12-20</td></tr>' +
    '<tr><td>가계곤란 장학금</td><td>학자금 지원구간 3구간 이하 재학생</td><td>2026-12-10 ~ 2026-12-24</td></tr></table></main>';
  const rows = segmentHtml(table, notice(900010));
  assert.deepEqual(rows.map(row => [row.fields.title, row.fields.deadline, row.fields.department]),
    [['성적우수 장학금', '2026-12-20', '학생지원과'], ['가계곤란 장학금', '2026-12-24', '학생지원과']]);
  // A notice about one program is not split.
  assert.equal(segmentHtml(page('notice-900001-v1.html'), SCHOLARSHIP), null);
  assert.equal(segmentHtml(page('notice-900005.html'), notice(900005)), null);

  const project = scratchProject(t);
  await project.tick();
  const pair = project.state().proposals.filter(item => item.segment);
  assert.deepEqual(pair.map(item => item.fields.title), [titles.counseling, titles.checkup]);
  assert.equal(new Set(pair.map(item => item.programId)).size, 2);
  assert(pair.every(item => item.postId === 'board:900002' && item.classification.category === 'wellness' && item.observationId === pair[0].observationId));
  // Approving one of them publishes that one only.
  await project.review(pair[0].id);
  project.advance(60);
  await project.tick();
  const live = project.file('data/catalog.json').programs.map(p => p.title);
  assert.deepEqual([live.includes(titles.counseling), live.includes(titles.checkup)], [true, false]);
});

test('4 classifier: an unclear category is not guessed; the reviewer must set it', async t => {
  const mixed = classify(notice_('장학생 진로 멘토링 캠프 참가 신청', {target:'재학생'}));
  assert.deepEqual([mixed.support, mixed.confidence], [true, 'low']);
  const registry = fixtureRegistry();
  const site = fixtureSite({[LISTING]:{page:'listing-v1.html'}, [PROJECT]:{body:'<main><h1>장학생 진로 멘토링 캠프 참가 신청</h1><p>참여대상: 재학생</p><p>접수기간: 2026-12-10 ~ 2026-12-20</p></main>'},
    [SCHOLARSHIP]:{page:'notice-900001-v1.html'}, [notice(900002)]:{page:'notice-900002.html'}, [notice(900003)]:{page:'notice-900003.html'}, [notice(900004)]:{page:'notice-900004.html'}});
  const project = scratchProject(t, {registry, site});
  await project.tick();
  const proposal = project.proposalFor('장학생 진로 멘토링 캠프 참가 신청');
  assert.equal(proposal.classification.confidence, 'low');
  assert.deepEqual(proposal.validation.warnings.map(item => item.code), ['category']);
  await assert.rejects(project.review(proposal.id), /New programs require a reviewed category/);
  assert.equal(project.proposalFor('장학생 진로 멘토링 캠프 참가 신청').decision, undefined, 'a refused approval leaves the candidate pending');
  await project.review(proposal.id, 'approve', {edit:{category:'learning'}});
  project.advance(60);
  await project.tick();
  assert.equal(project.file('data/catalog.json').programs.find(p => p.title === '장학생 진로 멘토링 캠프 참가 신청').category, 'learning');
});

// ================================================================ 5. Information Normalizer
test('5 normalizer: name, target, eligibility, period, method, documents, steps, prerequisite, links, check time and source are extracted', async t => {
  const {fields, details} = normalizeHtml(page('notice-900001-v1.html'), SCHOLARSHIP);
  assert.deepEqual(fields, {
    title:'새빛 생활비 장학금', target:'학부 재학생', eligibility:'직전 학기 12학점 이상 이수한 재학생',
    period:'2026. 12. 10.(목) 09:00 ~ 2026. 12. 24.(목) 18:00', benefit:'학기 중 생활비 지원', documents:'장학금 신청서, 재학증명서',
    procedure:'통합정보시스템에서 장학금 신청서 작성 · 재학증명서 첨부 · 학생지원과 접수 확인', department:'학생지원과',
    apply:'https://www.jbnu.ac.kr/web/fixture/apply/saebit.do', opensAt:'2026-12-10T09:00:00+09:00', deadline:'2026-12-24T18:00:00+09:00'
  });
  assert.deepEqual(details.steps, ['통합정보시스템에서 장학금 신청서 작성', '재학증명서 첨부', '학생지원과 접수 확인']);
  assert.equal(details.prerequisites, '국가장학금 신청 완료');
  assert.equal(details.amount, '1인당 500,000원');
  // Basis: the label on the page each value was read from.
  assert.deepEqual(details.evidence, {title:'제도명', target:'지원대상', eligibility:'지원자격', period:'신청기간', benefit:'지원내용',
    documents:'제출서류', procedure:'신청방법', department:'담당부서', apply:'신청링크'});

  const project = scratchProject(t);
  await project.tick();
  const proposal = project.proposalFor(titles.scholarship);
  const observation = project.state().observations.find(item => item.id === proposal.observationId);
  // Check time, source and evidence travel with the candidate.
  assert.equal(observation.collectedAt, '2026-12-04T00:00:00.000Z');
  assert.deepEqual([observation.sourceUrl, observation.status, observation.policyUrl], [SCHOLARSHIP, 200, 'https://www.jbnu.ac.kr/web/fixture/policy.do']);
  assert(/^[a-f0-9]{64}$/.test(observation.rawHash) && /^[a-f0-9]{64}$/.test(observation.robotsHash));
  await project.review(proposal.id);
  project.advance(60);
  await project.tick();
  const program = project.file('data/catalog.json').programs.find(p => p.title === titles.scholarship);
  assert.deepEqual([program.category, program.source, program.apply, program.checkedAt, program.opensAt, program.deadline],
    ['aid', SCHOLARSHIP, 'https://www.jbnu.ac.kr/web/fixture/apply/saebit.do', '2026-12-04', '2026-12-10T09:00:00+09:00', '2026-12-24T18:00:00+09:00']);
  // The prerequisite and the listed steps become the route, in the notice's own words and order; the last step opens the official application.
  assert.deepEqual(program.steps.map(step => [step.title, step.url]), [
    ['선행 조건 확인', SCHOLARSHIP], ['통합정보시스템에서 장학금 신청서 작성', SCHOLARSHIP], ['재학증명서 첨부', SCHOLARSHIP],
    ['학생지원과 접수 확인', 'https://www.jbnu.ac.kr/web/fixture/apply/saebit.do']]);
  assert.equal(program.steps[0].description, '국가장학금 신청 완료');
  assert.deepEqual(program.documents, ['장학금 신청서, 재학증명서']);
  assert.deepEqual(program.welfare.details, {steps:details.steps, prerequisites:'국가장학금 신청 완료', amount:'1인당 500,000원'});
  assert.equal(program.welfare.collectedAt, observation.collectedAt);
});

test('5 normalizer: what the notice does not state stays Unknown — no amount, period or procedure is guessed', async t => {
  const {fields, details} = normalizeHtml(page('notice-900005.html'), notice(900005));
  assert.deepEqual([fields.period, fields.opensAt, fields.deadline], ['추후 공지', UNKNOWN, UNKNOWN], 'the notice\'s words are kept; no date is derived from them');
  assert.deepEqual([fields.eligibility, fields.documents, fields.apply], [UNKNOWN, UNKNOWN, UNKNOWN]);
  assert.equal(fields.benefit, '소정의 상금');
  assert.equal(details.amount, UNKNOWN, '"소정의 상금" is not an amount');
  assert.equal(details.prerequisites, UNKNOWN);
  assert.deepEqual(details.steps, ['참가 신청서 작성', '아이디어 제안서 제출', '접수 확인']);
  // Conflicting statements are not resolved by picking one.
  const conflict = normalizeHtml('<main><h1>생활비 장학금</h1><p>지원금액: 30만원</p><p>지원금액: 50만원</p><p>신청기간: 12월 중</p><p>신청방법: 방문 접수</p></main>', notice(900011));
  assert.deepEqual([conflict.details.amount, conflict.fields.deadline, conflict.details.steps], [UNKNOWN, UNKNOWN, UNKNOWN]);
  assert.equal(normalizeHtml('<main><h1>장학 안내</h1><p>지원금액: 추후 안내</p><p>지원대상: 재학생</p></main>', notice(900012)).details.amount, UNKNOWN);

  // Steps are taken only from an explicit sequence.
  assert.deepEqual(stepList('① 신청서 작성 ② 서류 제출 ③ 결과 확인'), ['신청서 작성', '서류 제출', '결과 확인']);
  assert.deepEqual(stepList('1. 누리집 로그인 2. 신청서 작성 3. 제출'), ['누리집 로그인', '신청서 작성', '제출']);
  assert.deepEqual(stepList('1단계: 상담 신청 2단계: 일정 확정'), ['상담 신청', '일정 확정']);
  for (const prose of ['학과 사무실 방문 접수', '1. 누리집에서 신청', '2026. 12. 10. 까지 이메일 제출', UNKNOWN, '']) assert.equal(stepList(prose), UNKNOWN, prose);

  const project = scratchProject(t);
  project.site.set(LISTING, {page:'listing-v2.html'});
  await project.tick();
  const proposal = project.proposalFor(titles.contest);
  assert.deepEqual(proposal.validation.unknownFields, ['eligibility', 'documents', 'apply', 'opensAt', 'deadline']);
  assert(proposal.validation.warnings.some(item => item.code === 'deadline-unknown'));
  await project.review(proposal.id);
  project.advance(60);
  await project.tick();
  const program = project.file('data/catalog.json').programs.find(p => p.title === titles.contest);
  assert.deepEqual([program.category, program.deadline, program.opensAt, program.schedule, program.eligibility, program.documents, program.apply],
    ['activity', null, null, '추후 공지', UNKNOWN, [], notice(900005)], 'no deadline is invented; the official notice is the only link');
  assert.equal(program.welfare.details.amount, UNKNOWN);
  assert.equal(program.welfare.fields.apply, UNKNOWN);
});

// ================================================================ 6. Validation & Publishing
test('6 validation: structure, source, evidence, links and the catalog contract are checked before a candidate can be published', async t => {
  const project = scratchProject(t);
  await project.tick();
  const state = project.state(), seed = manualCatalog(), registry = project.registry(), hosts = readHosts();
  const proposal = state.proposals.find(item => item.fields?.title === titles.scholarship);
  const check = (change, extra = {}) => {
    const copy = structuredClone(state);
    const target = copy.proposals.find(item => item.id === proposal.id);
    change(target, copy);
    return validateCandidate({state:copy, root:project.root, seed, proposal:target, registry, hosts, ...extra}).errors.map(item => item.code);
  };
  assert.deepEqual(check(() => {}), []);
  assert.deepEqual(check(target => { target.fields.deadline = '2026-13-40'; }), ['fields']);
  assert.deepEqual(check(target => { delete target.fields.target; }), ['fields']);
  assert.deepEqual(check(target => { target.status = 'draft'; }), ['structure']);
  assert.deepEqual(check(target => { target.observationId = 'missing'; }), ['observation']);
  assert.deepEqual(check(target => { target.postId = 'board:1'; }), ['post-mismatch']);
  assert.deepEqual(check(target => { target.key = notice(900002) + '\n' + target.programId; }), ['source-mismatch']);
  assert.deepEqual(check((target, copy) => { copy.observations.find(item => item.id === target.observationId).rawHash = 'f'.repeat(64); }), ['original']);
  assert.deepEqual(check((target, copy) => { delete copy.observations.find(item => item.id === target.observationId).policyUrl; }), ['evidence']);
  assert.deepEqual(check((target, copy) => { copy.observations.find(item => item.id === target.observationId).status = 404; }), ['evidence']);
  assert.deepEqual(check((target, copy) => { delete copy.discovered[SCHOLARSHIP]; }), ['unregistered-source']);
  assert.deepEqual(check(target => { target.fields.apply = 'https://www.kosaf.go.kr/apply'; }), []);
  assert.deepEqual(check(() => {}, {hosts:hosts.filter(host => host !== 'www.jbnu.ac.kr')}), ['host', 'host']);
  assert.deepEqual(check(target => { target.classification = {support:false, category:null, confidence:'high', reason:'excluded:result'}; }), ['classification']);
  assert.deepEqual(check(() => {}, {decision:{edit:{category:'no-such-category'}}}), ['classification']);
  assert.deepEqual(check(() => {}, {decision:{edit:{steps:[{title:'a', description:'b', url:'https://example.com/x', linkLabel:'c', checklist:['d']}]}}}), ['host']);
  assert.deepEqual(check(() => {}, {decision:{edit:{rules:[{field:'enrollment', allowed:['nobody'], excluded:[], question:'q', pass:'p', fail:'f'}]}}}), ['contract']);
  // A source that lost its permission no longer yields publishable candidates.
  const withheld = structuredClone(fixtureRegistry());
  withheld.sources[0].status = 'suspended';
  assert.deepEqual(check(() => {}, {registry:loadRegistry(withheld, {environment:'fixture'})}), ['permission']);

  // An invalid candidate is not approved, by a person or by the scheduler, and nothing is published.
  await withState(project.root, current => { current.proposals.find(item => item.id === proposal.id).postId = 'board:1'; });
  await assert.rejects(project.review(proposal.id), /Validation failed/);
  project.advance(60);
  const run = await project.tick();
  assert.deepEqual([run.invalid, run.publication.status], [[proposal.id], 'none']);
  assert.equal(project.file('data/catalog.json').dataVersion, json('data/catalog.json').dataVersion);
});

test('6 review policy: new programs, deletions and changes to eligibility, dates or procedure wait for a person; an unchanged source is reconfirmed', async t => {
  const policy = loadPolicy(join(repo, 'data/pipeline/publish-policy.json'));
  assert.deepEqual(policy.criticalFields, ['title', 'target', 'eligibility', 'period', 'opensAt', 'deadline', 'procedure', 'apply', 'documents', 'benefit']);
  assert.deepEqual([policy.minorFields, policy.auto, policy.reconfirmAfterDays], [['department'], {reconfirm:true, minor:false}, 7]);
  assert.deepEqual(DEFAULT_POLICY.auto, {reconfirm:true, minor:false});

  const project = scratchProject(t);
  const first = await project.tick();
  assert.equal(first.reviewRequired.length, 4);
  assert.equal(first.autoApproved.length, 0);
  assert(project.pending().every(item => item.policy.route === 'review' && item.policy.level === 'critical' && item.policy.rule === 'new-program'));
  assert.equal(first.publication.status, 'none', 'nothing is published without a decision');
  await project.review(project.proposalFor(titles.scholarship).id);
  project.advance(60);
  assert.equal((await project.tick()).publication.status, 'published');
  const live = () => project.file('data/catalog.json').programs.find(p => p.title === titles.scholarship);
  const approvedVersion = project.file('data/catalog.json').dataVersion;

  // The deadline moves: critical, waits for review, the published data keeps the reviewed deadline.
  project.site.set(SCHOLARSHIP, {page:'notice-900001-v2-deadline.html'});
  project.advance(60);
  const moved = await project.tick();
  const candidate = project.proposalFor(titles.scholarship);
  assert.deepEqual([candidate.policy.route, candidate.policy.level, candidate.policy.rule, candidate.policy.fields], ['review', 'critical', 'critical-fields', ['period', 'deadline']]);
  assert.deepEqual([moved.reviewRequired.includes(candidate.id), moved.autoApproved, moved.publication.status], [true, [], 'none']);
  assert.deepEqual([live().deadline, project.file('data/catalog.json').dataVersion], ['2026-12-24T18:00:00+09:00', approvedVersion]);
  // The reviewer rejects it (say, the change was a typo that the office withdrew), and the page returns to the first text.
  await project.review(candidate.id, 'reject', {note:'담당 부서에 확인: 마감 변경 없음'});
  project.site.set(SCHOLARSHIP, {page:'notice-900001-v1.html'});
  project.advance(60);
  await project.tick();

  // Only the department name changes: by default this also waits, as a standard review.
  project.site.set(SCHOLARSHIP, {page:'notice-900001-v3-department.html'});
  project.advance(60);
  await project.tick();
  const minor = project.proposalFor(titles.scholarship);
  assert.deepEqual([minor.policy.route, minor.policy.level, minor.policy.rule, minor.policy.fields, minor.decision], ['review', 'standard', 'minor-fields', ['department'], undefined]);
  // With the policy switched on for minor fields, the same candidate is applied by the system — and only that field moves.
  const state = project.state();
  const target = state.proposals.find(item => item.id === minor.id);
  assert.equal(decide(state, target, {...policy, auto:{reconfirm:true, minor:true}}).route, 'auto');
  const before = live();
  project.advance(60);
  const applied = await project.tick({policy:{auto:{reconfirm:true, minor:true}}});
  assert.deepEqual([applied.autoApproved, applied.publication.status], [[minor.id], 'published']);
  const after = live();
  assert.deepEqual([before.publisher, after.publisher], ['학생지원과', '학생지원과 장학팀']);
  const {publisher:a, welfare:b, checkedAt:c, ...restBefore} = before, {publisher:d, welfare:e, checkedAt:f, ...restAfter} = after;
  assert.deepEqual(restAfter, restBefore, 'steps, dates, eligibility, summary and route version are exactly what the reviewer approved');
  const system = project.proposalFor(titles.scholarship).decision;
  assert.deepEqual([system.by, system.policy.rule, system.policy.fields], [SYSTEM_REVIEWER, 'minor-fields', ['department']]);
});

test('6 review policy: a notice whose listed steps, prerequisite or amount read differently is never reconfirmed automatically', () => {
  const fields = {title:'가상 장학금', target:'재학생', eligibility:UNKNOWN, period:UNKNOWN, benefit:'생활비 지원', documents:UNKNOWN,
    procedure:'신청서 작성 · 서류 제출', department:'학생지원과', apply:UNKNOWN, opensAt:UNKNOWN, deadline:UNKNOWN};
  const details = {steps:['신청서 작성', '서류 제출'], prerequisites:UNKNOWN, amount:UNKNOWN};
  const approved = {id:'a', key:'k', programId:'p', kinds:['new'], status:'present', fields, details, decision:{status:'approved', by:'검토자', at:'2026-12-04T00:00:00.000Z'}};
  const candidate = change => ({id:'b', key:'k', programId:'p', kinds:['source-reviewed'], status:'present', fields, details:{...details, ...change}});
  const verdict = change => { const next = candidate(change); return decide({proposals:[approved, next]}, next, loadPolicy()); };
  assert.deepEqual([verdict({}).route, verdict({}).rule], ['auto', 'reconfirm']);
  assert.deepEqual([verdict({steps:[]}).route, verdict({steps:[]}).fields], ['review', ['details.steps']]);
  assert.deepEqual([verdict({prerequisites:'국가장학금 신청 완료'}).level, verdict({prerequisites:'국가장학금 신청 완료'}).fields], ['critical', ['details.prerequisites']]);
  assert.deepEqual(verdict({amount:'1인당 300,000원'}).fields, ['details.amount']);
  // "Not stated" recorded in different ways is the same thing, not a change.
  const legacy = {...approved, details:undefined, fields:{...fields, procedure:UNKNOWN}};
  const unstated = {...candidate({steps:UNKNOWN}), fields:legacy.fields};
  assert.equal(decide({proposals:[legacy, unstated]}, unstated, loadPolicy()).rule, 'reconfirm');
  const emptyList = {...unstated, details:{steps:[], prerequisites:UNKNOWN, amount:UNKNOWN}};
  assert.equal(decide({proposals:[legacy, emptyList]}, emptyList, loadPolicy()).rule, 'reconfirm');
});

test('6 publishing: an unchanged source is reconfirmed automatically — the check date moves, nothing else does', async t => {
  const project = scratchProject(t);
  await project.tick();
  // The reviewer approves with corrections of their own.
  const edit = {summary:'생활비가 필요한 재학생이 신청하는 장학금이에요.', reviewNote:'이수 학점 기준을 확인해 주세요.', tags:['장학금', '생활비'],
    fields:{benefit:'학기 중 생활비 50만원 지원'}};
  await project.review(project.proposalFor(titles.scholarship).id, 'approve', {edit});
  project.advance(60);
  await project.tick();
  const live = () => project.file('data/catalog.json').programs.find(p => p.title === titles.scholarship);
  const before = live();
  assert.deepEqual([before.checkedAt, before.summary, before.benefit], ['2026-12-04', edit.summary, edit.fields.benefit]);

  // Six days later nothing happens; from the seventh day the unchanged source moves the check date.
  project.at('2026-12-10T09:00:00+09:00');
  const early = await project.tick();
  assert.deepEqual([early.reconfirmed, early.publication.status], [0, 'none']);
  project.at('2026-12-11T10:00:00+09:00');
  const run = await project.tick();
  assert.equal(run.reconfirmed, 1);
  assert.equal(run.autoApproved.length, 1);
  assert.equal(run.publication.status, 'published');
  const after = live();
  assert.equal(after.checkedAt, '2026-12-11');
  const strip = ({checkedAt, welfare, ...rest}) => ({...rest, fields:welfare.fields, details:welfare.details});
  assert.deepEqual(strip(after), strip(before), 'the reviewer\'s summary, corrected benefit, steps and route version are untouched');
  assert.equal(after.routeVersion, before.routeVersion, 'students\' progress on this route is not reset');
  const decision = project.proposalFor(titles.scholarship).decision;
  assert.deepEqual([decision.by, decision.policy.rule], [SYSTEM_REVIEWER, 'reconfirm']);
  assert.match(decision.note, /내용 변경 없음/);
  const entry = project.file('data/catalog-changelog.json').entries.at(-1);
  assert.match(entry.basis, /다시 수집해 내용이 같음을 확인/);
  assert.deepEqual(entry.changes.changed, [{id:after.id, title:after.title, fields:['checkedAt']}]);
  // An open difference blocks reconfirmation: with a changed deadline waiting for review, the date does not move.
  project.site.set(SCHOLARSHIP, {page:'notice-900001-v2-deadline.html'});
  project.at('2026-12-20T10:00:00+09:00');
  const blocked = await project.tick();
  const open = project.proposalFor(titles.scholarship);
  assert.deepEqual([blocked.reconfirmed, blocked.reviewRequired.includes(open.id), open.policy.rule, live().checkedAt, live().deadline],
    [0, true, 'critical-fields', '2026-12-11', '2026-12-24T18:00:00+09:00']);
});

test('6 publishing: a failed publication leaves the published data exactly as it was', async t => {
  const project = scratchProject(t);
  await project.tick();
  await project.review(project.proposalFor(titles.scholarship).id);
  const files = ['data/catalog.json', 'data/catalog-changelog.json', 'data/pipeline/reviewed.json'];
  const before = files.map(path => project.bytes(path));
  const goodVersion = project.file('data/catalog.json').dataVersion;
  project.advance(60);
  // The fault happens after all three files were written.
  const run = await project.tick({hooks:{afterWrite() { throw Error('disk full'); }}});
  assert.deepEqual([run.publication.status, run.publication.error, run.publication.restoredVersion, run.publishFailed], ['failed', 'disk full', goodVersion, true]);
  files.forEach((path, index) => assert(project.bytes(path).equals(before[index]), `${path} is byte-for-byte what it was`));
  assert.equal(readdirSync(join(project.dir, 'data')).concat(readdirSync(join(project.dir, 'data/pipeline'))).some(name => name.endsWith('.tmp')), false, 'no partial file is left behind');
  const failure = project.state().publications.at(-1);
  assert.deepEqual([failure.status, failure.stage, failure.attemptedVersion === goodVersion], ['failed', 'publication', false]);
  const report = pipelineStatus({state:project.state(), registry:project.registry(), root:project.root, now:project.now()});
  assert.deepEqual([report.publishing.publishedVersion, report.publishing.lastFailure.keptVersion, report.publishing.waitingToPublish], [goodVersion, goodVersion, 1]);
  // A publication whose result fails the release audit is rolled back the same way.
  const audited = await withState(project.root, state => publishRelease({state, root:project.root, now:project.now,
    hooks:{afterWrite() { const catalog = readJson('data/catalog.json'); catalog.programs[0].title = 'edited by hand'; writeFileSync('data/catalog.json', JSON.stringify(catalog)); }}}));
  assert.equal(audited.status, 'failed');
  assert.match(audited.error, /failed its audit: \[version\]/);
  files.forEach((path, index) => assert(project.bytes(path).equals(before[index]), path));
  // The next tick publishes normally.
  project.advance(60);
  const retry = await project.tick();
  assert.equal(retry.publication.status, 'published');
  assert(project.file('data/catalog.json').programs.some(p => p.title === titles.scholarship));
});

test('6 publishing: every publication is a recorded version, and the data can be returned to an earlier one', async t => {
  const project = scratchProject(t);
  const v0 = project.file('data/catalog.json').dataVersion;
  await project.tick();
  await project.review(project.proposalFor(titles.scholarship).id);
  project.advance(60); await project.tick();
  const v1 = project.file('data/catalog.json').dataVersion;
  await project.review(project.proposalFor(titles.counseling).id);
  project.advance(60); await project.tick();
  const v2 = project.file('data/catalog.json').dataVersion;
  assert.equal(new Set([v0, v1, v2]).size, 3);
  const recorded = versions(project.state());
  assert.deepEqual(recorded.map(item => [item.dataVersion, item.trigger, item.reviewed]), [[v0, 'baseline', 1], [v1, 'schedule', 2], [v2, 'schedule', 3]]);
  for (const version of [v1, v2]) assert(existsSync(join(project.root, 'catalogs', version + '.json')), 'a copy of each published version is kept in the operator archive');
  const log = project.file('data/catalog-changelog.json');
  assert.deepEqual(log.entries.slice(-2).map(entry => [entry.previousVersion, entry.dataVersion]), [[v0, v1], [v1, v2]]);
  assert.deepEqual(log.entries.slice(-2).map(entry => entry.publishedAt), ['2026-12-04T01:00:00.000Z', '2026-12-04T02:00:00.000Z']);

  await assert.rejects(withState(project.root, state => rollbackTo({state, root:project.root, target:v1, by:'운영자'})), /--by and --note/);
  await assert.rejects(withState(project.root, state => rollbackTo({state, root:project.root, target:'2020-01-01.000000000000', by:'운영자', note:'x'})), /No published version is recorded/);
  project.advance(60);
  const back = await withState(project.root, state => rollbackTo({state, root:project.root, target:v1, by:'운영자', note:'상담 일정 오류 확인', now:project.now}));
  assert.deepEqual(back, {target:v1, dataVersion:v1, exact:true, revoked:1, restored:0});
  const titlesNow = () => project.file('data/catalog.json').programs.map(p => p.title);
  assert.deepEqual([titlesNow().includes(titles.scholarship), titlesNow().includes(titles.counseling)], [true, false]);
  const rollbackEntry = project.file('data/catalog-changelog.json').entries.at(-1);
  assert.deepEqual([rollbackEntry.previousVersion, rollbackEntry.dataVersion], [v2, v1]);
  assert.match(rollbackEntry.basis, /철회/);
  const withdrawn = project.proposalFor(titles.counseling);
  assert.deepEqual([withdrawn.decision.status, withdrawn.decision.rollbackTo, withdrawn.decisionHistory[0].status], ['revoked', v1, 'approved'], 'the approval is kept in the history');
  // All the way back to the version that was live before the pipeline published anything, then forward again.
  project.advance(60);
  assert.equal((await withState(project.root, state => rollbackTo({state, root:project.root, target:v0, by:'운영자', note:'전체 되돌림', now:project.now}))).exact, true);
  assert.equal(project.file('data/catalog.json').dataVersion, v0);
  assert.deepEqual(project.bytes('data/catalog.json'), readFileSync(join(repo, 'data/catalog.json')), 'the catalog is byte-for-byte the one that was live before');
  project.advance(60);
  const forward = await withState(project.root, state => rollbackTo({state, root:project.root, target:v2, by:'운영자', note:'오류 아님으로 확인', now:project.now}));
  assert.deepEqual(forward, {target:v2, dataVersion:v2, exact:true, revoked:0, restored:2});
  assert.deepEqual([titlesNow().includes(titles.scholarship), titlesNow().includes(titles.counseling)], [true, true]);
  assert.equal(project.file('data/catalog-changelog.json').entries.length, log.entries.length + 3, 'each return is a new history entry; none is erased');
});

// ================================================================ 7. StepNav integration
// The service code is the shipped one (index.html, app.js, lib/*), run in jsdom as in tests/ui.test.mjs. This checks
// behaviour, not layout; the browser checks of the release gate cover real rendering.
const appHtml = readFileSync(join(repo, 'index.html'), 'utf8');
const mapCode = readFileSync(join(repo, 'lib/welfare-map.js'), 'utf8').replace('export function', 'function');
const appCode = readFileSync(join(repo, 'app.js'), 'utf8').replace(/^import .*?;\n/gm, '');
const settle = () => new Promise(resolve => setTimeout(resolve, 15));
async function openApp({catalog, changelog, seed = null, hash = 'home', now}) {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error));
  const dom = new JSDOM(appHtml, {url:`https://stepnav.test/#/${hash}`, runScripts:'outside-only', pretendToBeVisual:true, virtualConsole});
  const w = dom.window;
  let time = Date.parse(now);
  const NativeDate = w.Date;
  w.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [time])); }
    static now() { return time; }
  };
  Object.assign(w, engine, navigation, router, changelogLib, {assertCatalog});
  const served = {catalog, changelog};
  w.fetch = async url => ({ok:true, json:async () => structuredClone(String(url).includes('changelog') ? served.changelog : served.catalog)});
  w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; };
  w.HTMLElement.prototype.getBoundingClientRect = function () {
    const size = this.id === 'main' ? {width:400, height:750} : {width:1400, height:850};
    return {...size, top:0, left:0, bottom:size.height, right:size.width};
  };
  if (seed) w.localStorage.setItem('stepnav-v2', JSON.stringify(seed));
  w.eval(mapCode + '\n' + appCode);
  await settle();
  return {
    w, doc:w.document, errors, close:() => w.close(),
    stored:() => JSON.parse(w.localStorage.getItem('stepnav-v2')),
    setNow:value => { time = Date.parse(value); },
    /** The server now serves another publication; the open page notices it (as it does on focus and on its timer). */
    async publish(next) { Object.assign(served, next); time += 60_000; w.dispatchEvent(new w.Event('online')); await settle(); }
  };
}
const published = project => ({catalog:project.file('data/catalog.json'), changelog:project.file('data/catalog-changelog.json')});
const student = {schoolId:'jbnu', enrollment:'enrolled', year:'2', interests:[]};

test('7 integration: a new official notice, once reviewed, is found by search, gets a route and appears on the map', async t => {
  const project = scratchProject(t);
  const before = published(project);
  await project.tick();
  await project.review(project.proposalFor(titles.scholarship).id);
  project.advance(60);
  assert.equal((await project.tick()).publication.status, 'published');
  const {catalog, changelog} = published(project);
  assertCatalog(catalog);
  const added = catalog.programs.find(p => p.title === titles.scholarship);
  assert.equal(before.catalog.programs.some(p => p.id === added.id), false);
  const now = new Date(project.now());

  // Search engine: by situation, and by name as a destination.
  const results = engine.recommend(catalog, {profile:student, query:'2학년 재학생 생활비 장학금', now, includeClosed:true});
  assert(results.some(item => item.id === added.id), 'the personalised search returns the new program');
  assert.equal(engine.findDestination(catalog, 'jbnu', '새빛 생활비 장학금').id, added.id);
  // Route: the steps are the ones the notice lists, after the prerequisite it states.
  const route = engine.buildRoute(added, student, [], now);
  assert.deepEqual(added.steps.map(step => step.title), ['선행 조건 확인', '통합정보시스템에서 장학금 신청서 작성', '재학증명서 첨부', '학생지원과 접수 확인']);
  assert.equal(route.steps.length, 4);
  assert.equal(added.steps.at(-1).url, 'https://www.jbnu.ac.kr/web/fixture/apply/saebit.do');
  // Composite route engine: the new program can be a stop of a planned route.
  // Composite route engine: before the application opens it says so; once open, the program is a stop of a planned route.
  const early = router.planWelfareRoutes(catalog, {profile:student, goal:{targets:[added.id]}, now});
  assert.deepEqual([early.routes.length, early.excluded.find(item => item.programId === added.id)?.code], [0, 'not_open']);
  const plan = router.planWelfareRoutes(catalog, {profile:student, goal:{targets:[added.id]}, now:new Date('2026-12-11T10:00:00+09:00')});
  assert(plan.routes.length > 0 && plan.routes.every(item => item.stops.some(stop => stop.programId === added.id)), 'the composite route engine plans through it');

  // The service itself, with the data as served.
  const app = await openApp({catalog, changelog, hash:'catalog', now:project.now()});
  t.after(app.close);
  assert(app.doc.querySelector(`.program-card[data-program="${added.id}"]`), 'listed among the programs');
  assert(app.doc.querySelector(`#map-markers [data-id="${added.id}"]`), 'placed on the virtual map');
  app.doc.querySelector(`.card-title[data-id="${added.id}"]`).click();
  await settle();
  assert.match(app.doc.querySelector('.route-header').textContent, /새빛 생활비 장학금/);
  assert.equal(app.doc.querySelectorAll('.primary-route[data-step]').length, 4);
  assert.equal(app.errors.length, 0);
});

test('7 integration: an open page picks up a publication, keeps the student\'s records and says what changed and when', async t => {
  const project = scratchProject(t);
  const start = published(project);
  // A student in the middle of a route, on the data that was live before.
  const app = await openApp({...start, seed:{profile:student, saved:['personal-counseling'], progress:{'personal-counseling':[0]}, lastRoute:'personal-counseling'},
    hash:'catalog', now:project.now()});
  t.after(app.close);
  const cardsBefore = app.doc.querySelectorAll('.program-card').length;
  const recordBefore = app.stored();

  await project.tick();
  await project.review(project.proposalFor(titles.scholarship).id);
  project.advance(60);
  await project.tick();
  const next = published(project);
  const added = next.catalog.programs.find(p => p.title === titles.scholarship);
  app.setNow(project.now());
  await app.publish(next);

  assert.match(app.doc.getElementById('toast').textContent, /제도 정보가 갱신됐어요 · 새 제도 ‘새빛 생활비 장학금’/);
  assert.equal(app.doc.querySelectorAll('.program-card').length, cardsBefore + 1, 'the new program is shown without reloading the page');
  assert(app.doc.querySelector(`#map-markers [data-id="${added.id}"]`));
  const recordAfter = app.stored();
  assert.deepEqual([recordAfter.saved, recordAfter.progress, recordAfter.lastRoute, recordAfter.profile],
    [recordBefore.saved, recordBefore.progress, recordBefore.lastRoute, recordBefore.profile], 'saved routes, confirmed steps and the profile are untouched');
  // "Last data update" for the user: the publication time, in Korean time, and the change in the history.
  app.doc.querySelector('.panel-footer [data-action="about"]').click();
  await settle();
  assert.equal(app.doc.getElementById('data-published').textContent, '2026-12-04 10:00 (한국 시간)');
  assert(app.doc.getElementById('about-content').textContent.includes(next.catalog.dataVersion));
  assert.match(app.doc.querySelector('#data-history .history-list li').textContent, /2026-12-04 10:00/);
  assert.equal(app.errors.length, 0);
});

test('7 integration: a reviewed change and a new check date reach the service; progress on the route is kept and the route is worked out again', async t => {
  // The application period of the fixture scholarship (12-10 ~ 12-24) is open on this day.
  const project = scratchProject(t, {start:'2026-12-11T09:00:00+09:00'});
  await project.tick();
  await project.review(project.proposalFor(titles.scholarship).id);
  project.advance(60);
  await project.tick();
  const first = published(project);
  const id = first.catalog.programs.find(p => p.title === titles.scholarship).id;
  // The student has started the route and confirmed its first step.
  const app = await openApp({...first, seed:{profile:student}, hash:'route/' + id, now:project.now()});
  t.after(app.close);
  app.doc.querySelector('[data-action="start-guidance"]').click();
  app.doc.querySelector('[data-action="complete-step"][data-step="0"]').click();
  const confirmed = app.stored().navigation[id].confirmed;
  assert.equal(confirmed.length, 1);

  // The office extends the deadline; a reviewer approves the change the next day.
  project.site.set(SCHOLARSHIP, {page:'notice-900001-v2-deadline.html'});
  project.at('2026-12-12T09:00:00+09:00');
  await project.tick();
  const change = project.proposalFor(titles.scholarship);
  assert.deepEqual(Object.keys(change.changes).sort(), ['deadline', 'period']);
  await project.review(change.id);
  project.advance(60);
  assert.equal((await project.tick()).publication.status, 'published');
  const second = published(project);
  const revised = second.catalog.programs.find(p => p.id === id);
  assert.deepEqual([revised.deadline, revised.checkedAt], ['2026-12-31T18:00:00+09:00', '2026-12-12']);
  assert.deepEqual(revised.steps.map(step => step.id), first.catalog.programs.find(p => p.id === id).steps.map(step => step.id), 'step identities are stable across the change');

  app.setNow(project.now());
  await app.publish(second);
  assert.match(app.doc.getElementById('toast').textContent, /제도 정보가 갱신됐어요 · 변경 1개/);
  assert.deepEqual(app.stored().navigation[id].confirmed, confirmed, 'the confirmed step is still confirmed');
  // The route is worked out again on the new data: the page says the official guidance changed, shows the new period
  // and check date, and continues from the step after the one already confirmed.
  const page = app.doc.getElementById('page-content').textContent;
  assert.match(page, /공식 안내가 변경됐어요/);
  assert.match(page, /2026\. 12\. 10\.\(목\) 09:00 ~ 2026\. 12\. 31\.\(목\) 18:00/);
  assert.match(page, /자료 확인일 2026-12-12/);
  const resume = app.doc.querySelector('[data-action="start-guidance"]');
  assert.equal(resume.textContent.trim(), '변경된 경로로 이어가기');
  resume.click();
  await settle();
  assert.match(app.doc.querySelector('.guide-step[aria-current="step"] .guide-step-title').textContent, /통합정보시스템에서 장학금 신청서 작성/);
  // The same holds for a record restored from storage on a later visit.
  const restored = navigation.restoreNavigation(second.catalog, app.stored());
  assert.deepEqual(restored.navigation[id].confirmed, confirmed);
  assert.equal(app.errors.length, 0);
});

test('7 integration: a program whose deadline has passed is shown as closed; one whose notice was removed is retired after review', async t => {
  const project = scratchProject(t);
  await project.tick();
  await project.review(project.proposalFor(titles.scholarship).id);
  project.advance(60);
  await project.tick();
  const id = project.file('data/catalog.json').programs.find(p => p.title === titles.scholarship).id;

  // The deadline (12-24 18:00) passes. No data change is needed for the service to show it.
  project.at('2026-12-24T18:30:00+09:00');
  const tick = await project.tick();
  assert(tick.closedSinceLastTick.some(item => item.id === id), 'the tick reports which programs closed since the last one');
  const {catalog, changelog} = published(project);
  const program = catalog.programs.find(p => p.id === id);
  const at = new Date(project.now());
  assert.deepEqual([engine.deadlineState(program, at).label, engine.applicationPeriod(program, at).state], ['접수 마감', 'closed']);
  assert.equal(engine.recommend(catalog, {profile:student, query:'생활비 장학금', now:at}).some(item => item.id === id), false, 'closed programs are not recommended');
  assert.equal(engine.recommend(catalog, {profile:student, query:'생활비 장학금', now:at, includeClosed:true}).find(item => item.id === id).eligibilityResult.availability, 'closed');
  const app = await openApp({catalog, changelog, seed:{profile:student, saved:[id], progress:{[id]:[0]}}, hash:'route/' + id, now:project.now()});
  t.after(app.close);
  assert.match(app.doc.getElementById('page-content').textContent, /접수 마감|마감/);
  // The pipeline also records the closing on its next collection (the source itself is unchanged).
  assert.equal(project.state().proposals.findLast(item => item.programId === id).status, 'closed');

  // Later the notice is taken down: 404 over more than a day, three times → deletion candidate → review → retired.
  project.site.set(SCHOLARSHIP, {status:404});
  for (const time of ['2026-12-26T09:00:00+09:00', '2026-12-26T21:00:00+09:00', '2026-12-27T10:00:00+09:00']) { project.at(time); await project.tick(); }
  const removal = project.state().proposals.findLast(item => item.programId === id);
  assert.deepEqual([removal.status, removal.policy.rule, removal.decision], ['removed', 'deletion', undefined]);
  assert.equal(project.file('data/catalog.json').programs.find(p => p.id === id).retired, undefined, 'still listed until a person confirms');
  await project.review(removal.id, 'approve', {note:'공지 삭제 확인'});
  project.advance(60);
  await project.tick();
  const after = published(project);
  assert.equal(after.catalog.programs.find(p => p.id === id).retired, true);
  app.setNow(project.now());
  await app.publish(after);
  assert.match(app.doc.getElementById('toast').textContent, /안내 종료 1개/);
  assert.deepEqual(app.stored().saved, [id], 'the student\'s record of the route is kept');
  assert.equal(engine.findDestination(after.catalog, 'jbnu', titles.scholarship), undefined);
  assert.equal(app.errors.length, 0);
});

// ================================================================ 8. Operations and verification
test('8 operations: every run is recorded with its result; last success, review backlog and published version are reported', async t => {
  const project = scratchProject(t);
  const report = () => pipelineStatus({state:project.state(), registry:project.registry(), root:project.root, now:project.now()});
  const empty = report();
  assert.deepEqual([empty.runs.total, empty.runs.lastSuccessAt, empty.scheduler.lastTickAt, empty.review.pending], [0, null, null, 0]);
  assert.deepEqual(empty.scheduler.dueNow, ['fixture-hq-notice-board', 'fixture-project-notice']);

  const first = await project.tick();
  // Two registered sources and the four notices the listing links to.
  assert.deepEqual([first.status, first.trigger, first.sources.length], ['success', 'schedule', 6]);
  assert(first.sources.every(item => item.outcome && item.url), 'each requested source has its own outcome');
  // One source fails on the next round: the run is partial, the failure is named, the last success stays.
  project.site.set(PROJECT, {error:'ECONNRESET'});
  project.at('2026-12-04T09:30:00+09:00');
  const second = await project.tick();
  assert.equal(second.status, 'failed');
  assert.deepEqual(second.failures.map(item => [item.sourceUrl, item.stage]), [[PROJECT, 'collection']]);
  await project.review(project.proposalFor(titles.scholarship).id);
  project.at('2026-12-04T10:00:00+09:00');
  const third = await project.tick();
  assert.deepEqual([third.status, third.publication.status], ['partial', 'published']);

  const now = report();
  assert.deepEqual([now.runs.total, now.runs.succeeded, now.runs.partial, now.runs.failed], [3, 1, 1, 1]);
  assert.deepEqual([now.runs.lastSuccessAt, now.scheduler.lastSuccessAt, now.runs.lastFailure.at], [third.finishedAt, third.finishedAt, third.finishedAt]);
  assert.deepEqual([now.review.pending, now.review.critical, now.review.excludedNotices], [3, 3, 2]);
  assert.deepEqual([now.publishing.publishedVersion, now.publishing.lastPublishedAt, now.publishing.lastPublicationTrigger, now.publishing.versionsRecorded],
    [project.file('data/catalog.json').dataVersion, third.finishedAt.replace(/\.\d+Z$/, '.000Z'), 'schedule', 2]);
  const failing = now.sources.find(item => item.id === 'fixture-project-notice');
  assert.deepEqual([failing.collection, failing.consecutiveFailures, failing.lastError.code], ['active', 2, 'network']);
  const idle = now.sources.find(item => item.id === 'fixture-college-notice');
  assert.deepEqual([idle.lastAttemptAt, idle.lastSuccessAt, idle.nextAttemptAt], [null, null, null]);
  assert.match(idle.collection, /^not collected/);
  assert.deepEqual(now.notCollected, ['fixture-college-notice', 'fixture-department-notice', 'fixture-institute-stopped', 'fixture-public-portal']);
  const text = statusText(now);
  assert.match(text, /수집 허용 2 · 확인 필요 3 · 수집 중단 1 · 실제 수집 대상 2/);
  assert.match(text, /검토   대기 3건/);
  assert.match(text, /미수집 4개 출처는 수집 권한 미확인 또는 중단 상태라 요청을 보내지 않았습니다/);
  assert(text.includes(now.publishing.publishedVersion));
});

test('8 operations: the operational pipeline reports its real state — licensed sources are registered and withheld sources are not requested', () => {
  // Read-only commands on the real project: they take no lock, write nothing and request nothing.
  const stateFile = join(repo, '.run/welfare/state.json');
  const before = existsSync(stateFile) ? readFileSync(stateFile) : null;
  const run = (...args) => spawnSync(process.execPath, ['pipeline/cli.mjs', ...args], {cwd:repo, encoding:'utf8'});
  const status = run('status', '--json');
  assert.equal(status.status, 0, status.stderr);
  const report = JSON.parse(status.stdout);
  assert.deepEqual([report.registry.total, report.registry.active, report.notCollected.length], [162, 4, 158]);
  assert.deepEqual(report.sources.filter(item => item.collection === 'active').map(item => item.id), licensedIds);
  assert(report.sources.filter(item => !licensedIds.includes(item.id)).every(item => /^not collected/.test(item.collection) && item.nextAttemptAt === null));
  assert.equal(report.publishing.publishedVersion, json('data/catalog.json').dataVersion);
  const list = run('registry', 'list');
  assert.equal(list.status, 0, list.stderr);
  assert.match(list.stdout, /확인 필요/);
  assert.match(list.stdout, /kosaf-student-aid-csv/);
  assert.deepEqual(existsSync(stateFile) ? readFileSync(stateFile) : null, before, 'the operator archive is not changed by reporting');
});

test('8 operations: fixtures never run as the operational pipeline, and the operational registry never runs in a fixture pipeline', async t => {
  const project = scratchProject(t);
  // The operator CLI in a project whose registry is a fixture refuses to collect.
  const cli = spawnSync(process.execPath, [join(repo, 'pipeline/cli.mjs'), 'tick', '--force'], {cwd:project.dir, encoding:'utf8'});
  assert.notEqual(cli.status, 0);
  assert.match(cli.stderr, /marked "fixture"; the operational pipeline does not load it/);
  assert.equal(project.state().runs.length, 0);
  assert.throws(() => loadRegistry(operational, {environment:'fixture'}), /marked "operational"; the fixture pipeline does not load it/);
  // Fixture pages live only under tests/; nothing in data/ refers to them.
  const fixtureUrls = fixtureRegistry().sources.map(source => source.url);
  const shipped = ['data/pipeline/sources.json', 'data/pipeline/reviewed.json', 'data/catalog.json', 'data/catalog-changelog.json'].map(path => readFileSync(join(repo, path), 'utf8')).join('\n');
  assert(fixtureUrls.every(url => !shipped.includes(url)) && !shipped.includes('/web/fixture/'), 'no fixture source or fixture notice is in the shipped data');
  assert(!shipped.includes(titles.scholarship));
});

test('8 verification: from a new notice to the map — collect, detect, classify, normalize, validate, review, publish, show', async t => {
  const project = scratchProject(t);
  const startVersion = project.file('data/catalog.json').dataVersion;
  // 09:00 the scheduler collects the allowed fixture sources.
  const run = await project.tick();
  const state = project.state();
  // Registry → crawler: only allowed sources were requested.
  assert(project.site.requests.every(url => url.startsWith(HOST)));
  assert.equal(run.skippedSources.length, 4);
  // Detection: each post once. Classifier: support notices proposed, others excluded.
  assert.deepEqual([run.drafts, run.excluded], [4, 2]);
  assert.deepEqual(Object.values(state.excluded).map(item => item.reason).sort(), ['excluded:procurement', 'excluded:staff-hiring']);
  // Normalizer + validation + policy on the candidate.
  const candidate = project.proposalFor(titles.scholarship);
  assert.deepEqual([candidate.kinds, candidate.classification.category, candidate.validation.ok, candidate.policy.rule], [['new'], 'aid', true, 'new-program']);
  assert.equal(candidate.fields.deadline, '2026-12-24T18:00:00+09:00');
  assert.equal(project.file('data/catalog.json').dataVersion, startVersion, 'nothing reaches the service before a review');
  // 09:20 a reviewer approves; 10:00 the next tick publishes.
  project.advance(20);
  await project.review(candidate.id);
  project.advance(40);
  const publishing = await project.tick();
  assert.equal(publishing.publication.status, 'published');
  const {catalog, changelog} = published(project);
  assert.equal(publishing.publication.dataVersion, catalog.dataVersion);
  assert.deepEqual(changelog.entries.at(-1).changes.added.map(item => item.title), [titles.scholarship]);
  const audit = auditData({catalog, changelog, hosts:readJson(linkHostsPath), policies:project.registry().policies, now:new Date(project.now())});
  assert.deepEqual([audit.ok, audit.errors], [true, []], 'the published data passes the release data audit');
  // The service: the notice is a destination on the map, with its source and check date.
  const app = await openApp({catalog, changelog, hash:'catalog', now:project.now()});
  t.after(app.close);
  const program = catalog.programs.find(p => p.title === titles.scholarship);
  assert(app.doc.querySelector(`#map-markers [data-id="${program.id}"]`));
  assert.deepEqual([program.source, program.checkedAt], [SCHOLARSHIP, '2026-12-04']);
  assert.equal(leaked, 0, 'no test in this file reached the network');
});
