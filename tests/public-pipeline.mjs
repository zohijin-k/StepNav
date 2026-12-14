// Collection, change detection, review, publication and rollback of the data pipeline, on fictional data only.
// Every "site" answers from tests/fixtures/pipeline/pages and the global fetch refuses anything else, so no request
// leaves the process. The project is a temporary folder (tests/fixtures/pipeline/synthetic-project.mjs).
//
// The operating working copy has a larger suite over the reviewed operating data (npm run test:operational). This
// file is the part of that behaviour that can be checked from the public repository alone: the failure paths.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {Collector, canonicalUrl, sha} from '../pipeline/collector.mjs';
import {postIdOf, postKey} from '../pipeline/detect.mjs';
import {decideMany} from '../pipeline/admin.mjs';
import {compileCatalog, reviewedChanges} from '../pipeline/publish.mjs';
import {publishQueue, versions} from '../pipeline/publisher.mjs';
import {addSource, setStatus} from '../pipeline/registry.mjs';
import {plan, resume} from '../pipeline/scheduler.mjs';
import {lockHolder, readJson, readOriginal, withState} from '../pipeline/state.mjs';
import {pipelineStatus} from '../pipeline/status.mjs';
import {tickOnce} from '../pipeline/ops.mjs';
import {catalogVersion} from '../scripts/catalog-version.mjs';
import {pipelineSeed} from '../scripts/prepare-data.mjs';
import {HOST, LISTING, PROJECT, SCHOLARSHIP, notice, page} from './fixtures/pipeline/harness.mjs';
import {SEED_PROGRAM, syntheticProject} from './fixtures/pipeline/synthetic-project.mjs';

const realFetch = globalThis.fetch;
globalThis.fetch = async url => { throw Error('a test tried to reach the network: ' + url); };
test.after(() => { globalThis.fetch = realFetch; });

const titles = {scholarship:'새빛 생활비 장학금', tutoring:'겨울학기 코딩 튜터링 참여 학생 모집', counseling:'겨울방학 개인 심리상담', checkup:'학생 건강검진 지원'};
const PUBLISHED = ['data/catalog.json', 'data/catalog-changelog.json', 'data/pipeline/reviewed.json'];
const sourceOf = (run, id) => run.sources.find(source => source.id === id);
const scheduleOf = (project, id) => project.state().schedule.sources[id];
const deleted = project => project.state().proposals.filter(item => item.kinds.includes('deleted'));
const liveTitles = project => project.published().programs.filter(program => !program.retired).map(program => program.title);
const snapshot = project => PUBLISHED.map(path => existsSync(project.path(path)) ? project.bytes(path) : null);
const sameBytes = (project, before) => PUBLISHED.forEach((path, index) => {
  const now = existsSync(project.path(path)) ? project.bytes(path) : null;
  assert.equal(now === null ? null : sha(now), before[index] === null ? null : sha(before[index]), `${path} is byte-for-byte what it was`);
});

// ================================================================ 1. Provenance and versions
test('1 provenance: every candidate names its official address, collection time, archived original, robots file and permission record', async t => {
  const project = syntheticProject(t);
  const run = await project.tick();
  assert.deepEqual([run.status, run.drafts, run.excluded], ['success', 4, 2], 'four student-support programs; a tender and a staff vacancy are left out');
  const state = project.state();
  for (const proposal of state.proposals) {
    const observation = state.observations.find(item => item.id === proposal.observationId);
    assert.equal(observation.runId, run.id);
    assert.equal(canonicalUrl(observation.sourceUrl), observation.sourceUrl, 'the address is inside the official collection scope');
    assert(proposal.key.startsWith(observation.sourceUrl + '\n'), 'candidate and observation name the same source');
    assert.deepEqual([observation.status, observation.collectedAt, observation.policyUrl], [200, project.now(), HOST + '/web/fixture/policy.do']);
    assert.match(observation.robotsHash, /^[a-f0-9]{64}$/, 'the robots.txt that allowed the request is identified');
    // The original is kept under its own SHA-256, so "what did the page say" stays answerable and tampering is detectable.
    const original = readOriginal(project.root, observation.rawHash);
    assert.equal(sha(original), observation.rawHash);
  }
  const scholarship = project.proposalFor(titles.scholarship);
  const observed = state.observations.find(item => item.id === scholarship.observationId);
  assert(readOriginal(project.root, observed.rawHash).equals(page('notice-900001-v1.html')), 'the archived bytes are the bytes the site sent');
  assert.equal(scholarship.postId, 'board:900001');
  // What the notice does not say stays Unknown: nothing is guessed to fill a field.
  assert.equal(project.proposalFor(titles.checkup).fields.deadline, 'Unknown');
  assert(project.proposalFor(titles.checkup).validation.warnings.some(item => item.code === 'deadline-unknown'));
  // The run record says which registered sources were NOT requested, so "not collected" is never read as "nothing new".
  assert.deepEqual(run.skippedSources.map(item => [item.id, item.status]), [['fixture-college-notice', 'needs-review'], ['fixture-department-notice', 'needs-review'],
    ['fixture-institute-stopped', 'suspended'], ['fixture-public-portal', 'needs-review']]);
  assert.equal(project.site.requests.some(url => /eng\.jbnu|csai\.jbnu|data\.go\.kr|stopped/.test(url)), false, 'no request went to an unconfirmed or suspended source');
});

test('1 provenance: an archived original that no longer matches its hash blocks approval and publication', async t => {
  const project = syntheticProject(t);
  await project.tick();
  const tutoring = project.proposalFor(titles.tutoring), scholarship = project.proposalFor(titles.scholarship);
  await project.review(tutoring.id);
  const hashOf = proposal => project.state().observations.find(item => item.id === proposal.observationId).rawHash;
  const before = snapshot(project);

  // Approval: the reviewer decides on what the source said, so the stored original is re-read first.
  writeFileSync(join(project.root, 'originals', hashOf(scholarship)), 'edited after collection');
  await assert.rejects(project.review(scholarship.id), /Archived original has changed/);
  assert.equal(project.proposalFor(titles.scholarship).decision, undefined, 'the candidate stays undecided');

  // Publication: every approved candidate's evidence is checked again before a published file is touched.
  writeFileSync(join(project.root, 'originals', hashOf(tutoring)), 'edited after approval');
  const result = await project.publish();
  assert.deepEqual([result.status, result.stage], ['failed', 'validation']);
  assert.match(result.error, /Archived original has changed/);
  sameBytes(project, before);
  assert.equal(liveTitles(project).includes(titles.tutoring), false);
});

test('1 versions: the data version is the date plus a hash of the content, and the same reviewed input rebuilds the same version', async t => {
  const project = syntheticProject(t);
  const v0 = project.published().dataVersion;
  assert.equal(catalogVersion(project.published()), v0);
  await project.tick();
  await project.review(project.proposalFor(titles.scholarship).id);
  project.advance(5);
  const result = await project.publish();
  assert.equal(result.status, 'published');
  const catalog = project.published(), reviewed = project.file('data/pipeline/reviewed.json');
  assert.match(catalog.dataVersion, /^\d{4}-\d{2}-\d{2}\.[a-f0-9]{12}$/);
  assert.notEqual(catalog.dataVersion, v0);
  assert.equal(catalogVersion(catalog), catalog.dataVersion, 'the version is recomputable from the content alone');
  // Reproducibility: seed + reviewed changes → the published catalog, with no clock or machine in between.
  assert.deepEqual(compileCatalog(pipelineSeed('staging'), reviewed), catalog);
  assert.equal(compileCatalog(pipelineSeed('staging'), structuredClone(reviewed)).dataVersion, catalog.dataVersion);
  // A catalog edited by hand no longer matches its version.
  const edited = structuredClone(catalog);
  edited.programs[0].title = '손으로 고친 이름';
  assert.notEqual(catalogVersion(edited), catalog.dataVersion);
  // The published program carries where it came from and when that was checked.
  const program = catalog.programs.find(item => item.title === titles.scholarship);
  assert.deepEqual([program.source, program.checkedAt, program.welfare.releaseId, program.welfare.collectedAt],
    [SCHOLARSHIP, '2026-12-04', project.proposalFor(titles.scholarship).id, '2026-12-04T00:00:00.000Z']);
  const release = reviewed.changes[0];
  assert.deepEqual([release.review.by, release.review.status, release.source.sourceUrl, /^[a-f0-9]{64}$/.test(release.source.rawHash)], ['테스트 검토자', 'approved', SCHOLARSHIP, true]);
  // The change history ends at the published version and says what was added.
  const entry = project.file('data/catalog-changelog.json').entries.at(-1);
  assert.deepEqual([entry.previousVersion, entry.dataVersion, entry.changes.added.map(item => item.title), entry.publishedAt], [v0, catalog.dataVersion, [titles.scholarship], project.now()]);
});

test('1 provenance: the operator files keep source, collection time, original hash, reviewer and approval time; what a browser receives names no person', async t => {
  const project = syntheticProject(t);
  await project.tick();
  const candidate = project.proposalFor(titles.scholarship);
  project.advance(3);
  const approvedAt = project.now();
  await project.review(candidate.id, 'approve', {by:'김검토', note:'공지 원문과 대조'});
  project.advance(5);
  const result = await project.publish();
  assert.equal(result.status, 'published');
  // Operator side (data/pipeline/reviewed.json and the archive): who approved what, when, from which bytes.
  const change = project.file('data/pipeline/reviewed.json').changes.find(item => item.id === candidate.id);
  assert.deepEqual([change.source.sourceUrl, change.source.collectedAt, change.source.policyUrl], [SCHOLARSHIP, '2026-12-04T00:00:00.000Z', HOST + '/web/fixture/policy.do']);
  assert.match(change.source.rawHash, /^[a-f0-9]{64}$/);
  assert.match(change.source.robotsHash, /^[a-f0-9]{64}$/);
  assert.equal(sha(readOriginal(project.root, change.source.rawHash)), change.source.rawHash, 'the hash names an archived original');
  assert.deepEqual(change.review, {status:'approved', by:'김검토', note:'공지 원문과 대조', at:approvedAt});
  const publication = project.state().publications.at(-1);
  assert.deepEqual([publication.by, publication.at, publication.dataVersion, publication.reviewedIds], ['테스트 발행자', project.now(), project.published().dataVersion, [candidate.id]]);
  // Browser side (the two files every build serves): the source and the review time, never the names of the people.
  const catalogText = JSON.stringify(project.published()), changelog = project.file('data/catalog-changelog.json');
  const evidence = changelog.entries.at(-1).evidence.find(item => item.releaseId === candidate.id);
  assert.deepEqual([evidence.source, evidence.reviewedAt], [SCHOLARSHIP, approvedAt]);
  for (const text of [catalogText, JSON.stringify(changelog)]) {
    for (const name of ['김검토', '테스트 발행자']) assert.equal(text.includes(name), false, name + ' does not reach the browser');
  }
});

test('1 registry: a source becomes collectable only with a recorded permission, and every change needs a name and a note', t => {
  const project = syntheticProject(t);
  const registry = 'data/pipeline/sources.json', options = {environment:'staging'};
  const who = {by:'운영자', note:'이용 조건 확인', ...options};
  assert.throws(() => setStatus(registry, 'fixture-college-notice', 'allowed', who), /without a confirmed collection permission/);
  assert.throws(() => setStatus(registry, 'fixture-college-notice', 'suspended', options), /--by and --note/);
  assert.throws(() => setStatus(registry, 'fixture-hq-notice-board', 'paused', who), /Status must be one of/);
  const added = addSource(registry, {id:'fixture-new-board', name:'[fixture] 새 게시판', unit:'college', url:'https://eng.jbnu.ac.kr/fixture/new/list.do', kind:'listing'}, who);
  assert.equal(added.status, 'needs-review', 'a new source never starts as collectable');
  assert.throws(() => addSource(registry, {id:'outside', name:'x', unit:'college', url:'https://example.com/board', kind:'listing'}, who), /outside the official collection scope/);
  const stopped = setStatus(registry, 'fixture-project-notice', 'suspended', {...who, note:'기관 요청', now:project.now()});
  assert.deepEqual(stopped.history.at(-1), {at:project.now(), by:'운영자', note:'기관 요청', status:'suspended'});
  const {due, inactive} = plan(project.registry(), {}, project.now());
  assert.deepEqual(due.map(source => source.id), ['fixture-hq-notice-board']);
  assert(inactive.some(item => item.id === 'fixture-project-notice' && item.status === 'suspended'));
});

// ================================================================ 2. Collection failures
test('2 failure: one failing source does not stop the run, keeps what was collected before and is retried with a growing delay', async t => {
  const project = syntheticProject(t);
  await project.tick();
  const proposals = project.state().proposals.length, lastSuccess = scheduleOf(project, 'fixture-project-notice').lastSuccessAt;
  const gaps = [];
  // Dropped connection, time-out, server errors and a page with no readable body: none of them says anything about the notice.
  const faults = [{error:'ECONNRESET'}, {timeout:true}, {status:500}, {status:502}, {body:'<html><body></body></html>'}, {error:'ETIMEDOUT'}, {status:504}];
  for (const route of faults) {
    project.site.set(PROJECT, route);
    project.advance(gaps.at(-1) ?? 60);
    const run = await project.tick({force:true});
    const failed = sourceOf(run, 'fixture-project-notice');
    assert.equal(failed.outcome, 'failed', JSON.stringify(route));
    assert.equal(run.status, 'partial', 'the listing on the same host was still collected');
    assert.equal(sourceOf(run, 'fixture-hq-notice-board').outcome, 'ok');
    assert.equal(run.failures.length, 1);
    const entry = scheduleOf(project, 'fixture-project-notice');
    gaps.push((Date.parse(entry.nextAttemptAt) - Date.parse(entry.lastAttemptAt)) / 60_000);
  }
  assert.deepEqual(gaps, [15, 30, 60, 120, 240, 360, 360], 'the retry delay doubles and is capped');
  const entry = scheduleOf(project, 'fixture-project-notice');
  assert.deepEqual([entry.consecutiveFailures, entry.lastSuccessAt, entry.lastError.stage], [7, lastSuccess, 'collection']);
  assert.equal(project.state().proposals.length, proposals, 'no candidate was created, changed or withdrawn by the failures');
  assert.equal(deleted(project).length, 0);
  assert.equal(project.state().posts[postKey(PROJECT)].status, 'present', 'the notice is still considered present');
  assert.equal(project.proposalFor(titles.tutoring).decision, undefined, 'the candidate collected before the failures is still waiting for review');
  // The HTML adapter does not retry inside a run (only the korea.kr adapter passes retry:true to the collector):
  // one request per run, and the scheduler's growing delay is the retry.
  const run = await (async () => { project.advance(360); project.site.set(PROJECT, {status:500}); return project.tick({force:true}); })();
  assert.equal(run.failures[0].message, 'HTTP 500');
  assert.equal(project.site.requests.filter(url => url === PROJECT).length, 1 + faults.length + 1, 'one request per run: the first collection, seven faults and this one');
  // The next successful collection clears the failure state.
  project.site.set(PROJECT, {page:'project-notice.html'});
  project.advance(360);
  const recovered = await project.tick();
  assert.deepEqual([recovered.status, sourceOf(recovered, 'fixture-project-notice').change], ['success', 'unchanged']);
  assert.deepEqual([scheduleOf(project, 'fixture-project-notice').consecutiveFailures, scheduleOf(project, 'fixture-project-notice').lastError], [0, null]);
  // What an operator sees: the last failure with its source and category.
  const report = pipelineStatus({state:project.state(), registry:project.registry(), root:project.root, now:project.now()});
  assert.deepEqual([report.runs.lastFailure.failures[0].sourceUrl, report.runs.lastFailure.failures[0].code, report.runs.partial >= 8], [PROJECT, 'http', true]);
});

test('2 failure: an access restriction stops the host for the run, cools down for a day, pauses after three and is never worked around', async t => {
  const project = syntheticProject(t);
  await project.tick();
  const pages = () => project.site.requests.filter(url => !url.endsWith('/robots.txt')).length;
  const sent = pages();
  project.site.set(LISTING, {status:403});
  project.advance(60);
  const run = await project.tick();
  const board = sourceOf(run, 'fixture-hq-notice-board');
  assert.deepEqual([board.outcome, board.restricted, board.status], ['failed', true, 403]);
  assert.equal(pages() - sent, 1, 'after the 403 nothing else was asked of that host in this run');
  assert(run.sources.filter(source => source !== board).every(source => source.code === 'access'));
  const entry = () => scheduleOf(project, 'fixture-hq-notice-board');
  assert.equal((Date.parse(entry().nextAttemptAt) - Date.parse(entry().lastAttemptAt)) / 60_000, 1440);
  project.advance(120);
  assert.equal(plan(project.registry(), project.state(), project.now()).due.some(source => source.id === 'fixture-hq-notice-board'), false, 'still cooling down');
  const forced = await project.tick({force:true});
  assert.equal(sourceOf(forced, 'fixture-hq-notice-board'), undefined, 'a forced run does not shorten the cool-down either');
  for (let i = 0; i < 2; i++) { project.advance(1440); await project.tick(); }
  assert.equal(entry().paused.reason, 'access-restricted');
  project.advance(100_000);
  const {due, waiting} = plan(project.registry(), project.state(), project.now());
  assert.equal(due.some(source => source.id === 'fixture-hq-notice-board'), false, 'a paused source does not come back by itself');
  assert.equal(waiting.find(item => item.id === 'fixture-hq-notice-board').reason, 'paused');
  await assert.rejects(withState(project.root, state => resume(state, 'fixture-hq-notice-board', {by:'운영자'})), /--by and --note/);
  await withState(project.root, state => resume(state, 'fixture-hq-notice-board', {by:'운영자', note:'기관에 확인 후 재개', now:project.now()}));
  assert.equal(plan(project.registry(), project.state(), project.now()).due.some(source => source.id === 'fixture-hq-notice-board'), true);
  assert.deepEqual(entry().resumed.map(item => [item.by, item.note, item.reason]), [['운영자', '기관에 확인 후 재개', 'access-restricted']]);
  assert.equal(deleted(project).length, 0, 'being refused is never read as "the notice is gone"');
});

test('2 failure: robots.txt is obeyed, and redirects, oversized bodies and unexpected content types are refused before anything is stored', async t => {
  const project = syntheticProject(t);
  project.site.set(HOST + '/robots.txt', {body:'User-agent: *\nDisallow: /web/fixture/project/\n'});
  const run = await project.tick();
  assert.equal(sourceOf(run, 'fixture-project-notice').code, 'robots');
  assert.equal(project.site.requests.includes(PROJECT), false, 'a disallowed address is never requested');

  const closed = syntheticProject(t);
  closed.site.set(HOST + '/robots.txt', {status:500});
  const blocked = await closed.tick();
  assert.equal(blocked.status, 'failed');
  assert(blocked.sources.every(source => source.code === 'robots' && source.restricted));
  assert.deepEqual([...new Set(closed.site.requests)], [HOST + '/robots.txt'], 'without a readable robots.txt no page is requested');
  assert.equal(closed.state().observations.length, 0);

  const registry = project.registry();
  const collectorFor = fetcher => new Collector({fetcher, wait:async () => {}, policies:registry.policies, minDelaySeconds:0});
  const robots = () => new Response('User-agent: *\nAllow: /\n', {headers:{'content-type':'text/plain'}});
  const answer = response => collectorFor(async url => url.endsWith('/robots.txt') ? robots() : response());
  await assert.rejects(answer(() => new Response('', {status:302, headers:{location:'https://example.com/'}})).collect(LISTING), {code:'redirect'});
  await assert.rejects(answer(() => new Response('x'.repeat(4_000_001), {headers:{'content-type':'text/html'}})).collect(LISTING), {code:'size'});
  await assert.rejects(answer(() => new Response('x', {headers:{'content-type':'text/html', 'content-length':'5000000'}})).collect(LISTING), {code:'size'});
  await assert.rejects(answer(() => new Response('{}', {headers:{'content-type':'application/json'}})).collect(LISTING), {code:'content-type'});
  // An address outside the recorded permission is refused without any request, robots.txt included.
  const silent = collectorFor(() => assert.fail('requested'));
  await assert.rejects(silent.collect(HOST + '/web/other/board.do'), {code:'policy'});
  await assert.rejects(silent.collect('https://eng.jbnu.ac.kr/fixture/notice/list.do'), {code:'policy'});
  assert.throws(() => canonicalUrl('http://www.jbnu.ac.kr/web/fixture/notice/list.do'), /outside the official collection scope/);
  assert.throws(() => canonicalUrl('https://example.com/'), /outside the official collection scope/);
  // The request budget of a run is a hard limit.
  const limited = new Collector({fetcher:async url => url.endsWith('/robots.txt') ? robots() : new Response('<main>x</main>', {headers:{'content-type':'text/html'}}),
    wait:async () => {}, policies:registry.policies, minDelaySeconds:0, maxRequestsPerRun:2});
  await limited.collect(LISTING);
  await assert.rejects(limited.collect(PROJECT), {code:'rate'});
});

// ================================================================ 2. Duplicates and change detection
test('2 duplicates: collecting the same content again creates nothing, however often; one post under two addresses is one post', async t => {
  const project = syntheticProject(t);
  const first = await project.tick();
  assert.deepEqual(first.sources.map(source => source.change), Array(6).fill('new'));
  const state = project.state();
  assert.deepEqual(Object.keys(state.discovered), [SCHOLARSHIP, notice(900002), notice(900003), notice(900004)],
    'the listing links post 900001 twice (a paging parameter); it is registered once');
  assert.equal(postKey(SCHOLARSHIP), postKey(notice(900001) + '?menu=2377&pageIndex=2'));
  assert.deepEqual([postIdOf(SCHOLARSHIP), postIdOf(HOST + '/web/academic/scholarship/sub02.do')], ['board:900001', null]);
  const ids = state.proposals.map(item => item.id), originals = readdirSync(join(project.root, 'originals')).sort();

  for (let round = 0; round < 5; round++) {
    project.advance(60);
    const again = await project.tick();
    assert.deepEqual([again.status, again.drafts, again.unchanged, again.excluded], ['success', 0, 4, 2], `round ${round + 2}`);
    assert(again.sources.every(source => source.change === 'unchanged'));
  }
  const after = project.state();
  assert.deepEqual(after.proposals.map(item => item.id), ids, 'the same four candidates, no copies');
  assert.equal(Object.keys(after.excluded).length, 2);
  assert.deepEqual(readdirSync(join(project.root, 'originals')).sort(), originals, 'identical bytes are archived once (the file name is their hash)');
  const post = after.posts[postKey(SCHOLARSHIP)];
  assert.deepEqual([post.revisions.length, post.status, post.firstSeenAt < post.lastSeenAt], [1, 'present', true]);
  assert.equal(after.runs.length, 6, 'every run is recorded even when it found nothing new');
  // Program ids are derived from the source and the notice's own identity, so they do not depend on the run.
  const other = syntheticProject(t);
  await other.tick();
  assert.deepEqual(other.state().proposals.map(item => item.programId).sort(), state.proposals.map(item => item.programId).sort());
});

test('2 duplicates: two runs never overlap — the second is skipped, not queued, and a lock left by a dead process is reclaimed', async t => {
  const project = syntheticProject(t);
  const collector = project.collector();
  let skipped;
  await withState(project.root, async () => {
    assert.deepEqual([lockHolder(project.root).alive, lockHolder(project.root).pid], [true, process.pid]);
    await assert.rejects(withState(project.root, () => 'ran'), {code:'LOCKED'});
    skipped = await tickOnce({root:project.root, collector, now:project.now, registryEnvironment:'staging', force:true});
  });
  assert.deepEqual([skipped.status, skipped.reason], ['skipped', 'another run holds the state lock']);
  assert.equal(project.site.requests.length, 0, 'the skipped run requested nothing');
  assert.equal(existsSync(join(project.root, 'lock')), false, 'the lock is released when the run ends');
  // A crash leaves the lock behind; the next run takes it over instead of waiting forever.
  const {mkdirSync} = await import('node:fs');
  mkdirSync(join(project.root, 'lock'));
  writeFileSync(join(project.root, 'lock/pid'), String(2 ** 22 + 4321));
  assert.equal(lockHolder(project.root).alive, false);
  const run = await tickOnce({root:project.root, collector, now:project.now, registryEnvironment:'staging', force:true});
  assert.deepEqual([run.status, run.newCandidates], ['success', 4]);
  // Every tick, the skipped one included, leaves one line in the scheduler log.
  const lines = readFileSync(join(project.root, 'scheduler.log'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(lines.map(line => [line.status, line.newCandidates, line.failures]), [['skipped', 0, 0], ['success', 4, 0]]);
});

test('2 change: a modified notice gives a field-by-field before/after, replaces the open candidate and keeps the earlier text', async t => {
  const project = syntheticProject(t);
  await project.tick();
  const original = project.proposalFor(titles.scholarship);
  const firstRaw = project.state().observations.find(item => item.id === original.observationId).rawHash;
  project.site.set(SCHOLARSHIP, {page:'notice-900001-v2-deadline.html'});
  project.advance(60);
  const run = await project.tick();
  assert.equal(run.drafts, 1);
  assert.equal(run.sources.find(source => source.url === SCHOLARSHIP).change, 'modified');
  assert(run.sources.filter(source => source.url !== SCHOLARSHIP).every(source => source.change === 'unchanged'));
  const changed = project.proposalFor(titles.scholarship);
  assert.equal(changed.programId, original.programId, 'the same post is the same program, not a second one');
  assert.deepEqual(Object.keys(changed.changes).sort(), ['deadline', 'period']);
  assert.deepEqual(changed.changes.deadline, {before:'2026-12-24T18:00:00+09:00', after:'2026-12-31T18:00:00+09:00'});
  const state = project.state();
  assert.equal(state.proposals.find(item => item.id === original.id).decision.status, 'superseded', 'a reviewer is never shown the outdated candidate');
  assert.equal(project.pending().filter(item => item.programId === original.programId).length, 1);
  const post = state.posts[postKey(SCHOLARSHIP)];
  assert.equal(post.revisions.length, 2);
  assert(readOriginal(project.root, firstRaw).equals(page('notice-900001-v1.html')), 'the text before the change can still be read');
  assert(readOriginal(project.root, post.revisions[1].rawHash).equals(page('notice-900001-v2-deadline.html')));

  // After publication a change to a critical field waits for a person; it is never applied by the pipeline itself.
  await project.review(changed.id);
  assert.equal((await project.publish()).status, 'published');
  project.site.set(SCHOLARSHIP, {page:'notice-900001-v1.html'});
  project.advance(60);
  const back = await project.tick();
  const again = project.proposalFor(titles.scholarship);
  assert.deepEqual([back.autoApproved.length, back.reviewRequired.includes(again.id), again.kinds, again.policy.rule, again.policy.fields.sort()],
    [0, true, ['changed'], 'critical-fields', ['deadline', 'period']]);
  assert.equal(project.published().programs.find(item => item.title === titles.scholarship).deadline, '2026-12-31T18:00:00+09:00', 'the published deadline is the approved one');
  // A change limited to the department name is a "minor" change; it still waits for a person by default.
  project.site.set(SCHOLARSHIP, {page:'notice-900001-v2-deadline.html'});
  project.advance(60); await project.tick();
  project.site.set(SCHOLARSHIP, {page:'notice-900001-v3-department.html'});
  project.advance(60); await project.tick();
  assert.equal(project.proposalFor(titles.scholarship).policy.route, 'review');
});

test('2 change: a notice is proposed as removed only after the site itself says "not found" repeatedly over a day, or says 410 Gone', async t => {
  const project = syntheticProject(t);
  await project.tick();
  await project.review(project.proposalFor(titles.tutoring).id);
  assert.equal((await project.publish()).status, 'published');
  const post = () => project.state().posts[postKey(PROJECT)];
  project.site.set(PROJECT, {status:404});
  for (let i = 0; i < 2; i++) { project.advance(60); await project.tick({force:true}); }
  assert.equal(deleted(project).length, 0, 'twice within two hours is not enough');
  assert.deepEqual([post().status, post().misses], ['missing', 2]);
  project.site.set(PROJECT, {page:'project-notice.html'});
  project.advance(60); await project.tick({force:true});
  assert.equal(post().misses, 0, 'a page that comes back resets the count');
  project.site.set(PROJECT, {status:404});
  for (let i = 0; i < 3; i++) { project.advance(60); await project.tick({force:true}); }
  assert.equal(deleted(project).length, 0, 'three misses must also span the minimum period');
  project.advance(24 * 60);
  const run = await project.tick({force:true});
  assert.equal(sourceOf(run, 'fixture-project-notice').deletionCandidate, true);
  assert.deepEqual(deleted(project).map(item => [item.status, item.decision, item.policy.rule]), [['removed', undefined, 'deletion']]);
  assert.equal(liveTitles(project).includes(titles.tutoring), true, 'the program stays published until a person confirms the removal');
  // Confirmed and published: the program is retired, not erased, and names the page that said so.
  await project.review(deleted(project)[0].id, 'approve', {note:'공식 공지가 내려간 것을 확인'});
  project.advance(5);
  assert.equal((await project.publish()).status, 'published');
  const retired = project.published().programs.find(item => item.title === titles.tutoring);
  assert.deepEqual([retired.retired, retired.retirement.source], [true, PROJECT]);
  assert.deepEqual(project.file('data/catalog-changelog.json').entries.at(-1).changes.retired.map(item => item.title), [titles.tutoring]);

  // 410 Gone is explicit: one answer is enough for a candidate.
  const gone = syntheticProject(t);
  await gone.tick();
  await gone.review(gone.proposalFor(titles.tutoring).id);
  await gone.publish();
  gone.site.set(PROJECT, {status:410});
  gone.advance(60); await gone.tick();
  assert.equal(deleted(gone).length, 1);
  // A notice that disappears before it was ever published leaves nothing to review: its open candidate is closed.
  const unpublished = syntheticProject(t);
  await unpublished.tick();
  unpublished.site.set(PROJECT, {status:410});
  unpublished.advance(60); await unpublished.tick();
  const candidate = unpublished.proposalFor(titles.tutoring);
  assert.deepEqual([candidate.decision.status, candidate.decision.reason], ['superseded', 'source-removed']);
  assert.equal(deleted(unpublished).length, 0);
});

// ================================================================ 3. Review: approve, reject, hold, correct
test('3 review: every decision needs a named reviewer and a note, is final once made, and keeps its history', async t => {
  const project = syntheticProject(t);
  await project.tick();
  const [scholarship, tutoring, counseling, checkup] = [titles.scholarship, titles.tutoring, titles.counseling, titles.checkup].map(title => project.proposalFor(title));
  await assert.rejects(project.review(scholarship.id, 'approve', {by:' '}), /--by and --note/);
  await assert.rejects(project.review(scholarship.id, 'approve', {note:''}), /--by and --note/);
  await assert.rejects(project.review(scholarship.id, 'publish'), /Unsupported review decision/);
  await assert.rejects(project.review('00000000-0000-4000-8000-000000000000'), /Unknown proposal/);
  assert.equal(project.pending().length, 4, 'a refused decision changes nothing');

  // Hold: the candidate stays in the queue with the reason, and can still be decided later.
  const hold = await project.review(checkup.id, 'hold', {note:'모집 기간이 추후 공지라 보류'});
  assert.deepEqual([hold.status, hold.by, hold.at], ['held', '테스트 검토자', project.now()]);
  assert.equal(project.proposalFor(titles.checkup).decision, undefined);
  assert.equal(project.proposalFor(titles.checkup).hold.note, '모집 기간이 추후 공지라 보류');

  const approved = await project.review(scholarship.id, 'approve', {by:'김검토', note:'공지 원문과 대조'});
  assert.deepEqual([approved.status, approved.by, approved.note, approved.at], ['approved', '김검토', '공지 원문과 대조', project.now()]);
  const rejected = await project.review(tutoring.id, 'reject', {note:'참여학과 한정이라 수록하지 않음'});
  assert.equal(rejected.status, 'rejected');
  await assert.rejects(project.review(scholarship.id, 'reject'), /already resolved: approved/);
  await assert.rejects(project.review(tutoring.id, 'approve'), /already resolved: rejected/);
  await assert.rejects(project.review(tutoring.id, 'reject', {edit:{summary:'x'}}), /already resolved/);
  await assert.rejects(project.review(counseling.id, 'reject', {edit:{summary:'x'}}), /cannot include edits/);

  // Only the approved candidate is a publication target; pending, held and rejected ones are not.
  const queue = publishQueue(project.state());
  assert.deepEqual(queue.add.map(item => item.id), [scholarship.id]);
  assert.equal((await project.publish()).status, 'published');
  assert.deepEqual(liveTitles(project).filter(title => Object.values(titles).includes(title)), [titles.scholarship]);
  assert.deepEqual(project.file('data/pipeline/reviewed.json').changes.map(change => change.id), [scholarship.id]);

  // A rejected notice is not proposed again while it says the same thing…
  project.advance(60);
  const again = await project.tick();
  assert.equal(again.drafts, 0);
  // …and a rejection is not a baseline: when the notice changes, it comes back as a new program for full review.
  project.site.set(PROJECT, {body:page('project-notice.html').toString().replace('2027-01-05', '2027-01-12')});
  project.advance(60); await project.tick();
  const reproposed = project.proposalFor(titles.tutoring);
  assert.notEqual(reproposed.id, tutoring.id);
  assert.deepEqual([reproposed.decision, reproposed.policy.rule], [undefined, 'new-program']);

  // Withdrawing a published approval: the decision moves to the history and the next publication leaves the program out.
  await assert.rejects(project.revoke(counseling.id), /Only an approved proposal can be revoked/);
  await assert.rejects(project.revoke(scholarship.id, {note:' '}), /--by and --note/);
  await project.revoke(scholarship.id, {by:'김검토', note:'모집 요강 정정 예정'});
  const withdrawn = project.proposalFor(titles.scholarship);
  assert.deepEqual([withdrawn.decision.status, withdrawn.decisionHistory.map(item => item.status)], ['revoked', ['approved']]);
  project.advance(5);
  const republished = await project.publish();
  assert.deepEqual([republished.status, republished.withdrawn, republished.source], ['published', [scholarship.id], 'pipeline-revoke']);
  assert.equal(liveTitles(project).includes(titles.scholarship), false);
  // A revoked approval may be approved again; nothing of the earlier decisions is lost.
  await project.review(scholarship.id, 'approve', {by:'김검토', note:'정정 없음 확인'});
  assert.deepEqual(project.proposalFor(titles.scholarship).decisionHistory.map(item => item.status), ['approved', 'revoked']);
});

test('3 review: a reviewer\'s correction is validated and is exactly what gets published; the collected value stays in the record', async t => {
  const project = syntheticProject(t);
  await project.tick();
  const scholarship = project.proposalFor(titles.scholarship), counseling = project.proposalFor(titles.counseling);
  const refuse = (edit, pattern) => assert.rejects(project.review(scholarship.id, 'approve', {edit}), pattern, JSON.stringify(edit));
  await refuse({approvedBy:'someone'}, /Invalid review edit/);
  await refuse(['fields'], /Invalid review edit/);
  await refuse({fields:{amount:'1,000,000원'}}, /Unknown normalized field/);
  await refuse({fields:{deadline:'2026-13-45'}}, /Invalid application period/);
  await refuse({fields:{opensAt:'2027-01-10', deadline:'2026-12-24'}}, /starts after the deadline/);
  await refuse({fields:{title:'Unknown'}}, /official program title is missing/);
  await refuse({fields:{apply:'https://example.com/apply'}}, /Invalid official application link/);
  await refuse({references:['https://example.com/notice']}, /Invalid review reference/);
  await refuse({category:'lottery'}, /Validation failed/);
  await refuse({steps:[{title:'신청', description:'신청', url:'https://example.com/a', linkLabel:'열기', checklist:['확인']}]}, /Validation failed|official URL/);
  assert.equal(project.proposalFor(titles.scholarship).decision, undefined, 'none of the refused corrections decided the candidate');

  const decision = await project.review(scholarship.id, 'approve', {note:'마감 시각을 공지 본문과 대조해 정정',
    edit:{fields:{deadline:'2026-12-23T18:00:00+09:00', benefit:'학기 중 생활비 500,000원 지원'}, summary:'생활비가 필요한 재학생을 위한 가상 장학금', category:'aid', tags:['장학', '생활비']}});
  assert.deepEqual([decision.fields.deadline, decision.edit.summary], ['2026-12-23T18:00:00+09:00', '생활비가 필요한 재학생을 위한 가상 장학금']);
  await project.review(counseling.id);
  assert.equal((await project.publish()).status, 'published');
  const program = project.published().programs.find(item => item.title === titles.scholarship);
  assert.deepEqual([program.deadline, program.benefit, program.summary, program.category, program.tags],
    ['2026-12-23T18:00:00+09:00', '학기 중 생활비 500,000원 지원', '생활비가 필요한 재학생을 위한 가상 장학금', 'aid', ['장학', '생활비']]);
  const stored = project.proposalFor(titles.scholarship);
  assert.equal(stored.fields.deadline, '2026-12-24T18:00:00+09:00', 'what the source said is kept next to what the reviewer decided');
  // An uncorrected approval publishes the collected values unchanged.
  const other = project.published().programs.find(item => item.title === titles.counseling);
  assert.deepEqual([other.deadline, other.category, other.welfare.fields.target], ['2027-01-15', 'wellness', '재학생 및 휴학생']);
  // The corrected source is collected again unchanged: nothing new is proposed, the correction stays published.
  project.advance(60);
  assert.equal((await project.tick()).drafts, 0);
});

test('3 review: several candidates can be rejected in one step, never approved in one step', async t => {
  const project = syntheticProject(t);
  await project.tick();
  const ids = project.pending().map(item => item.id);
  const options = {root:project.root, registryEnvironment:'staging', now:project.now()};
  await assert.rejects(decideMany({ids, command:'approve', by:'운영자', note:'일괄 승인'}, options), /여러 후보를 한 번에 승인할 수 없습니다/);
  await assert.rejects(decideMany({ids:[], command:'reject', by:'운영자', note:'x'}, options), /후보를 선택해 주세요/);
  await assert.rejects(decideMany({ids, command:'reject', by:'', note:'x'}, options), /검토자 이름/);
  assert.equal(project.pending().length, 4);
  const result = await decideMany({ids:[ids[0], ids[1], '00000000-0000-4000-8000-000000000000'], command:'reject', by:'운영자', note:'이번 학기 수록 범위 밖'}, options);
  assert.deepEqual([result.decided, result.failed.map(item => item.id)], [2, ['00000000-0000-4000-8000-000000000000']]);
  assert.deepEqual(project.state().proposals.filter(item => item.decision).map(item => [item.decision.status, item.decision.by, item.decision.note]),
    Array(2).fill(['rejected', '운영자', '이번 학기 수록 범위 밖']));
});

// ================================================================ 4. Publication safety and rollback
test('4 publish: a fault before the switch leaves the published files byte-for-byte as they were, and the failure is recorded', async t => {
  const project = syntheticProject(t);
  await project.tick();
  await project.review(project.proposalFor(titles.scholarship).id);
  const before = snapshot(project), goodVersion = project.published().dataVersion;
  project.advance(5);
  // The review file and the history have been written; the catalog has not been switched yet.
  const failed = await project.publish({hooks:{beforeCatalogSwitch() { throw Error('disk full'); }}});
  assert.deepEqual([failed.status, failed.stage, failed.error, failed.restoredVersion], ['failed', 'publication', 'disk full', goodVersion]);
  assert.notEqual(failed.attemptedVersion, goodVersion);
  sameBytes(project, before);
  const leftovers = [...readdirSync(project.path('data')), ...readdirSync(project.path('data/pipeline'))].filter(name => name.endsWith('.tmp'));
  assert.deepEqual(leftovers, [], 'no partial file is left behind');
  assert.equal(existsSync(join(project.root, 'catalogs', failed.attemptedVersion + '.json')), false, 'no snapshot of a version that never went live');
  const report = pipelineStatus({state:project.state(), registry:project.registry(), root:project.root, now:project.now()});
  assert.deepEqual([report.publishing.publishedVersion, report.publishing.lastFailure.keptVersion, report.publishing.lastFailure.stage, report.publishing.waitingToPublish],
    [goodVersion, goodVersion, 'publication', 1], 'the operator sees the failure, the version that stayed live and what is still waiting');

  // A result that does not pass the release audit is rolled back the same way: here the prepared history is damaged.
  const audited = await project.publish({hooks:{beforeCatalogSwitch() {
    const log = readJson('data/catalog-changelog.json');
    log.entries.at(-1).dataVersion = goodVersion;
    writeFileSync('data/catalog-changelog.json', JSON.stringify(log));
  }}});
  assert.equal(audited.status, 'failed');
  assert.match(audited.error, /failed its audit: \[history\]/);
  sameBytes(project, before);

  // Nothing is half-applied, so the same publication simply succeeds on the next attempt.
  project.advance(5);
  const retry = await project.publish();
  assert.deepEqual([retry.status, retry.dataVersion, retry.previousVersion], ['published', failed.attemptedVersion, goodVersion]);
  assert.equal(liveTitles(project).includes(titles.scholarship), true);
  assert.deepEqual(project.state().publications.map(item => item.status), ['published', 'failed', 'failed', 'published']);
  // Publishing again with nothing new is a no-op, not a new version.
  project.advance(5);
  const noop = await project.publish();
  assert.deepEqual([noop.status, noop.dataVersion], ['unchanged', retry.dataVersion]);
  assert.equal(project.file('data/catalog-changelog.json').entries.length, 1);
});

test('4 publish: what is published is what was previewed, links stay on reviewed hosts, and an invalid approval blocks the release', async t => {
  const project = syntheticProject(t);
  await project.tick();
  const scholarship = project.proposalFor(titles.scholarship);
  await project.review(scholarship.id);
  const current = project.published().dataVersion;
  const target = compileCatalog(pipelineSeed('staging'), reviewedChanges(project.state())).dataVersion;
  const before = snapshot(project);
  // The operator confirmed a preview; another approval arrives before the button is pressed.
  await project.review(project.proposalFor(titles.counseling).id);
  await assert.rejects(project.publish({expected:{currentVersion:current, targetVersion:target}}), {code:'STALE_PREVIEW'});
  sameBytes(project, before);
  assert.equal(project.state().publications?.some(item => item.status === 'published' && item.trigger === 'manual') ?? false, false);

  // A link on a host nobody reviewed stops the release before any file is written.
  writeFileSync(project.path('data/pipeline/link-hosts.json'), JSON.stringify({hosts:['synthetic.invalid']}));
  const stray = await project.publish();
  assert.deepEqual([stray.status, stray.stage], ['failed', 'validation']);
  assert.match(stray.error, /hosts that were not reviewed: www\.jbnu\.ac\.kr/);
  sameBytes(project, before);
  writeFileSync(project.path('data/pipeline/link-hosts.json'), JSON.stringify({hosts:['synthetic.invalid', 'www.jbnu.ac.kr']}));

  // An approved candidate that later fails validation is not silently dropped: it blocks the release until it is resolved.
  await withState(project.root, state => { state.proposals.find(item => item.id === scholarship.id).validation = {ok:false, errors:[{code:'original', message:'보관된 원문이 없습니다.'}], warnings:[]}; });
  const blocked = await project.publish();
  assert.equal(blocked.status, 'failed');
  assert.match(blocked.error, /failed validation and are not publication targets/);
  sameBytes(project, before);
  const idle = await project.tick();
  assert.equal(idle.publication.status, 'blocked');

  // With the right preview the release goes out, and the version is the one that was shown.
  await withState(project.root, state => { state.proposals.find(item => item.id === scholarship.id).validation = {ok:true, errors:[], warnings:[]}; });
  const next = compileCatalog(pipelineSeed('staging'), reviewedChanges(project.state())).dataVersion;
  const result = await project.publish({expected:{currentVersion:current, targetVersion:next}});
  assert.deepEqual([result.status, result.dataVersion, result.added.length], ['published', next, 2]);
});

test('4 rollback: every publication is a recorded version; the data returns to an earlier one exactly, and forward again', async t => {
  const project = syntheticProject(t);
  const v0 = project.published().dataVersion, seedBytes = project.bytes('data/catalog.json');
  await project.tick();
  await project.review(project.proposalFor(titles.scholarship).id);
  project.advance(60);
  await project.publish();
  const v1 = project.published().dataVersion, v1Bytes = project.bytes('data/catalog.json');
  await project.review(project.proposalFor(titles.counseling).id);
  project.advance(60);
  await project.publish();
  const v2 = project.published().dataVersion;
  assert.equal(new Set([v0, v1, v2]).size, 3);
  assert.deepEqual(versions(project.state()).map(item => [item.dataVersion, item.trigger, item.reviewed]), [[v0, 'baseline', 0], [v1, 'manual', 1], [v2, 'manual', 2]]);
  for (const version of [v1, v2]) assert(existsSync(join(project.root, 'catalogs', version + '.json')), 'a copy of each published version is kept in the operator archive');
  const log = project.file('data/catalog-changelog.json');
  assert.deepEqual(log.entries.map(entry => [entry.previousVersion, entry.dataVersion]), [[v0, v1], [v1, v2]]);

  await assert.rejects(project.rollback(v1, {note:' '}), /--by and --note/);
  await assert.rejects(project.rollback('2020-01-01.000000000000'), /No published version is recorded/);
  await assert.rejects(project.rollback(v2), /already matches that version/);
  assert.equal(project.published().dataVersion, v2, 'a refused rollback changes nothing');

  // The wrong publication is withdrawn: one step back.
  project.advance(60);
  const back = await project.rollback(v1, {by:'운영자', note:'상담 일정 오류 확인'});
  assert.deepEqual(back, {target:v1, dataVersion:v1, exact:true, revoked:1, restored:0});
  assert(project.bytes('data/catalog.json').equals(v1Bytes), 'the catalog is byte-for-byte the one that was live at that version');
  assert.deepEqual([liveTitles(project).includes(titles.scholarship), liveTitles(project).includes(titles.counseling)], [true, false]);
  const entry = project.file('data/catalog-changelog.json').entries.at(-1);
  assert.deepEqual([entry.previousVersion, entry.dataVersion], [v2, v1]);
  assert.match(entry.basis, /철회/);
  const withdrawn = project.proposalFor(titles.counseling);
  assert.deepEqual([withdrawn.decision.status, withdrawn.decision.rollbackTo, withdrawn.decision.by, withdrawn.decisionHistory[0].status], ['revoked', v1, '운영자', 'approved'], 'the approval is kept in the history');

  // All the way back to what was live before the pipeline published anything, then forward to the newest version.
  project.advance(60);
  assert.equal((await project.rollback(v0, {note:'전체 되돌림'})).exact, true);
  assert(project.bytes('data/catalog.json').equals(seedBytes));
  assert.deepEqual(project.file('data/pipeline/reviewed.json').changes, []);
  project.advance(60);
  const forward = await project.rollback(v2, {note:'오류 아님으로 확인'});
  assert.deepEqual(forward, {target:v2, dataVersion:v2, exact:true, revoked:0, restored:2});
  assert.deepEqual([liveTitles(project).includes(titles.scholarship), liveTitles(project).includes(titles.counseling)], [true, true]);
  assert.equal(project.file('data/catalog-changelog.json').entries.length, log.entries.length + 3, 'each return is a new history entry; none is erased');
  assert.deepEqual(project.state().publications.filter(item => item.trigger === 'rollback').map(item => [item.status, item.by, item.dataVersion]),
    [['published', '운영자', v1], ['published', '테스트 발행자', v0], ['published', '테스트 발행자', v2]]);

  // A rollback that cannot be published (here: an I/O fault) is refused as a whole and leaves the live data alone.
  project.advance(60);
  const live = snapshot(project);
  await assert.rejects(project.rollback(v1, {note:'장애 주입', hooks:{beforeCatalogSwitch() { throw Error('disk full'); }}}), /Rollback was not published; the data on disk is unchanged/);
  sameBytes(project, live);
  assert.equal(project.proposalFor(titles.counseling).decision.status, 'approved', 'the decisions of a refused rollback are not saved either');
});

test('4 seed program: the fictional seed stays published through every release and rollback', async t => {
  const project = syntheticProject(t);
  await project.tick();
  await project.review(project.proposalFor(titles.scholarship).id);
  await project.publish();
  assert(project.published().programs.some(program => program.id === SEED_PROGRAM));
  assert.equal(project.published().dataset, 'staging', 'a rehearsal catalog can never be taken for the operating one');
});
