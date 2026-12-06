// Phase 9 — Live Data Integration. Source survey and registry, licensed open-data selection, the catalog store, the
// Worker reading a publication without a rebuild, the operations runtime, and the operator console and its API.
// Fixtures only: the "sites" answer from memory, and the global fetch refuses anything but this machine's loopback
// address (the operations server under test listens there). Nothing in this file reaches a real site.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import http from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {restoreNavigation} from '../lib/navigation.js';
import {adapterFor} from '../pipeline/adapters.mjs';
import {candidateDetail, decideCandidate, decideMany, overview, publishNow, rollbackNow} from '../pipeline/admin.mjs';
import {Collector} from '../pipeline/collector.mjs';
import {tickOnce} from '../pipeline/ops.mjs';
import {startOperations} from '../pipeline/ops-server.mjs';
import {OPEN_LICENSE, collectPortal, datasetOf, normalizeAbroad, normalizePortal, validSelect} from '../pipeline/portal.mjs';
import {METHODS, TOPICS, UNIVERSITY_WIDE, activeSources, describeSource, loadRegistry, registrySummary} from '../pipeline/registry.mjs';
import {withState} from '../pipeline/state.mjs';
import {activate, readPointer, storeBinding, storeHistory, storeStatus, storedVersions, syncStore, trySyncStore} from '../pipeline/store.mjs';
import {inspectHomepage, parseCollegePage, surveyRobots, surveySite} from '../pipeline/survey.mjs';
import {PUBLIC_FILES} from '../scripts/public-files.mjs';
import {repo, scratchProject} from './fixtures/pipeline/harness.mjs';

const json = path => JSON.parse(readFileSync(join(repo, path), 'utf8'));
const operational = json('data/pipeline/sources.json');
const survey = json('data/pipeline/source-survey.json');
const realFetch = globalThis.fetch;
let leaked = 0;
globalThis.fetch = async (url, init) => {
  if (new URL(String(url)).hostname === '127.0.0.1') return realFetch(url, init);
  leaked++;
  throw Error('a test tried to reach the network: ' + url);
};
test.after(() => { globalThis.fetch = realFetch; });

const SCHOLARSHIP = '새빛 생활비 장학금', COUNSELING = '겨울방학 개인 심리상담';
const scratchStore = t => { const dir = mkdtempSync(join(tmpdir(), 'stepnav-store-')); t.after(() => rmSync(dir, {recursive:true, force:true})); return dir; };
// A fresh instance of the built Worker, so one test's cached catalog is never another test's "last good version".
let instance = 0;
const freshWorker = async () => (await import(pathToFileURL(join(repo, 'dist/server/index.js')).href + '?live=' + ++instance)).default;
const ask = async (worker, path, env) => (await worker.fetch(new Request('https://stepnav.test' + path), env, {})).json();
const published = project => [project.file('data/catalog.json'), project.file('data/catalog-changelog.json')];
/** Collect, approve one candidate and publish on the fixture site; returns the new data version. */
async function publishOne(project, title) {
  if (!project.proposalFor(title)) await project.tick();
  await project.review(project.proposalFor(title).id);
  project.advance(60);
  const run = await project.tick();
  assert.equal(run.publication.status, 'published');
  return run.publication.dataVersion;
}

// ================================================================ 1. Official sources
test('1 sources: headquarters, colleges, departments and support institutes are registered with topic, method, terms and scope', () => {
  const registry = loadRegistry(operational);
  const summary = registrySummary(registry);
  assert.equal(summary.total, 162);
  assert.deepEqual(summary.byUnit, {headquarters:15, college:15, department:102, project:1, institute:22, public:7});
  assert.equal(Object.values(summary.byTopic).every(count => count > 0), true, 'notices, scholarships, counselling, career, learning and campus life each have sources');
  assert.deepEqual(Object.keys(summary.byTopic), Object.keys(TOPICS));
  assert.deepEqual(Object.keys(summary.byMethod), Object.keys(METHODS));
  assert.deepEqual([summary.byMethod['open-data-file'], summary.byMethod['open-api'], summary.byMethod.rss], [3, 1, 0], 'the youth API is explicitly registered');
  for (const source of registry.sources) {
    const described = describeSource(source);
    assert(described.topics.length, source.id + ' has a topic');
    assert(described.methodLabel && described.terms && described.scope, source.id + ' records how it could be collected, under which terms and to what extent');
    assert(described.status === 'allowed' || described.statusReason, source.id + ' says why it is not collected');
  }
});

test('1 sources: only licensed open data is collected; every university site stays registered and uncollected', () => {
  const registry = loadRegistry(operational);
  const active = activeSources(registry);
  assert.deepEqual(active.map(source => source.id), ['kosaf-student-aid-csv', 'kosaf-study-abroad-csv', 'jeonju-youth-guide', 'ontong-youth-api']);
  assert.deepEqual([...new Set(active.map(source => new URL(source.url).origin))], ['https://www.data.go.kr','https://www.youthcenter.go.kr']);
  const university = registry.sources.filter(source => /(^|\.)jbnu\.ac\.kr$/.test(new URL(source.url).hostname));
  assert.equal(university.length, 155);
  assert.equal(university.every(source => source.status === 'needs-review' && !source.permission.confirmed), true);
  assert.equal(registry.policies[UNIVERSITY_WIDE].allowPublicCollection, false);
  // Sites whose notice board address was not confirmed are recorded as sites, with no parser assigned.
  const sites = registry.sources.filter(source => source.kind === 'site');
  assert.equal(sites.length, 127);
  assert.equal(sites.every(source => source.adapter === 'unassigned'), true);
});

test('1 sources: a site without a confirmed board, the university-wide fallback and unknown labels can never grant collection', () => {
  const edit = change => { const copy = structuredClone(operational); change(copy); return () => loadRegistry(copy); };
  const site = operational.sources.find(source => source.kind === 'site');
  assert.throws(edit(config => { config.sources.find(source => source.id === site.id).status = 'allowed'; }), /site|permission|allowed/i);
  assert.throws(edit(config => { config.policies[UNIVERSITY_WIDE].allowPublicCollection = true; }), /university|wildcard|grant|withhold/i);
  assert.throws(edit(config => { config.sources[0].topics = ['gossip']; }), /topic/i);
  assert.throws(edit(config => { config.sources[0].method = 'scrape-everything'; }), /method/i);
  assert.throws(edit(config => { config.sources.find(source => source.id === 'kosaf-student-aid-csv').select = [{anything:true}]; }), /select/i);
  // A university source cannot be switched on while the fallback policy withholds its origin.
  const board = operational.sources.find(source => source.id === 'jbnu-student-notice-board');
  assert.throws(edit(config => { config.sources.find(source => source.id === board.id).status = 'allowed'; }), /permission/i);
});

test('1 sources: the survey record matches the registry — what was asked, what each site answered and what was decided', () => {
  assert.deepEqual(survey.summary.robots, {missing:126, allows:9, disallows:1, unreachable:1});
  assert.equal(survey.summary.openLicenseMarks, 0, 'no university site showed an open-licence mark, so none is collectable');
  const registry = loadRegistry(operational);
  for (const source of registry.sources.filter(item => item.kind === 'site')) {
    assert(survey.origins[new URL(source.url).origin]?.robots, source.id + ' has a recorded robots.txt answer');
  }
  const connected = survey.openData.datasets.filter(item => item.decision === 'connected');
  assert.deepEqual(connected.map(item => item.source).sort(), activeSources(registry).filter(source => /-csv$/.test(source.adapter)).map(source => source.id).sort());
  assert.equal(connected.every(item => item.license === OPEN_LICENSE && item.format === 'CSV'), true);
  assert.equal(survey.openData.datasets.filter(item => item.decision !== 'connected').every(item => item.note), true, 'every dataset left out says why');
});

test('1 survey: a site is asked for robots.txt first, and its pages are not read when that is missing or forbids', async () => {
  const requests = [];
  const answers = {
    'https://open.jbnu.ac.kr/robots.txt':['User-agent: *\nAllow: /\n', 'text/plain'],
    'https://open.jbnu.ac.kr/':['<html><body><nav><a href="/board/notice.do">공지사항</a><a href="/board/job.do">취업정보</a><a href="https://other.example/x">공지사항</a></nav><footer>COPYRIGHT ALL RIGHTS RESERVED</footer></body></html>', 'text/html; charset=utf-8'],
    'https://closed.jbnu.ac.kr/robots.txt':['User-agent: *\nDisallow: /\n', 'text/plain'],
    'https://plain.jbnu.ac.kr/robots.txt':['<html>404</html>', 'text/html', 404]
  };
  const fetcher = async url => {
    requests.push(url);
    const answer = answers[url];
    if (!answer) throw Object.assign(new TypeError('fetch failed'), {cause:{code:'ENOTFOUND'}});
    return new Response(answer[0], {status:answer[2] ?? 200, headers:{'content-type':answer[1]}});
  };
  const options = {fetcher, wait:async () => {}, now:() => '2026-12-04T00:00:00.000Z'};
  const open = await surveySite('https://open.jbnu.ac.kr/', options);
  assert.equal(open.robots.collectable, true);
  assert.deepEqual(open.homepage.noticeBoards.map(board => [board.url, board.topic]), [['https://open.jbnu.ac.kr/board/notice.do', 'notice'], ['https://open.jbnu.ac.kr/board/job.do', 'career']]);
  assert.deepEqual([open.homepage.openLicense, open.homepage.copyrightNotice, open.homepage.feed], [null, true, null]);
  const closed = await surveySite('https://closed.jbnu.ac.kr/', options);
  assert.deepEqual([closed.robots.allowsCollector, closed.robots.collectable, closed.homepage], [false, false, null]);
  const plain = await surveySite('https://plain.jbnu.ac.kr/', options);
  assert.deepEqual([plain.robots.status, plain.robots.collectable, plain.homepage], [404, false, null]);
  const gone = await surveyRobots('https://gone.jbnu.ac.kr', options);
  assert.deepEqual([gone.status, gone.error, gone.collectable], [null, 'ENOTFOUND', false]);
  const outside = await surveySite('https://www.example.com/dept', options);
  assert.equal(outside.outsideUniversityDomain, true);
  assert.deepEqual(requests, ['https://open.jbnu.ac.kr/robots.txt', 'https://open.jbnu.ac.kr/', 'https://closed.jbnu.ac.kr/robots.txt', 'https://plain.jbnu.ac.kr/robots.txt', 'https://gone.jbnu.ac.kr/robots.txt'],
    'no page of a site without a usable robots.txt, and nothing outside the university domain, was requested');

  assert.deepEqual(parseCollegePage(Buffer.from('<meta charset="utf-8"><table><tr><td><a href="https://csai.jbnu.ac.kr" title="컴퓨터인공지능학부 홈페이지 새 창 열림">바로가기</a></td></tr><tr><td><a href="/web/x.do" title="내부 홈페이지 새 창 열림">x</a></td></tr></table>')),
    [{name:'컴퓨터인공지능학부', homepage:'https://csai.jbnu.ac.kr'}]);
  assert.deepEqual(inspectHomepage(Buffer.from('<html><body><img alt="공공누리 제1유형"></body></html>'), 'https://x.jbnu.ac.kr/').openLicense, {mark:'KOGL', type:1});
});

// ================================================================ 2. Licensed open data
const csv = (headers, rows) => Buffer.from([headers, ...rows].map(row => row.map(value => `"${String(value).replaceAll('"', '""')}"`).join(',')).join('\r\n') + '\r\n');
const AID_HEADERS = ['운영기관명', '상품명', '학자금유형구분', '대학구분', '학년구분', '학과구분', '성적기준 상세내용', '소득기준 상세내용', '특정자격 상세내용', '지역거주여부 상세내용',
  '자격제한 상세내용', '지원내역 상세내용', '제출서류 상세내용', '모집시작일', '모집종료일'];
const aidRow = (department, title, university, type = '장학금') => [department, title, type, university, '대학신입생', '제한없음', '-', '-', '-', '-', '-', '등록금 일부', '-', '2026-11-01', '2026-12-31'];

test('2 open data: a registered selection widens the rows that become candidates, and nothing else of the file is taken', () => {
  const raw = csv(AID_HEADERS, [
    aidRow('(재)한국장학재단', '국가장학금 I유형(학생직접지원형)', '4년제(5~6년제포함)'),
    aidRow('(재)한국장학재단', '전문대 전용 장학금', '전문대(2~3년제)'),
    aidRow('전주인재육성재단', '전주 인재 장학금', '4년제(5~6년제포함)', '지역연고'),
    aidRow('다른지역장학회', '다른 지역 장학금', '4년제(5~6년제포함)', '지역연고'),
    aidRow('전북대학교', '교내 장학금', '4년제(5~6년제포함)')
  ]);
  const source = operational.sources.find(item => item.id === 'kosaf-student-aid-csv');
  const curatedOnly = normalizePortal(raw, source.rows);
  assert.deepEqual(curatedOnly.records.map(record => [record.fields.title, record.curated]), [['국가장학금 I유형(학생직접지원형)', true], ['교내 장학금', false]]);
  const selected = normalizePortal(raw, source.rows, {select:source.select});
  assert.deepEqual(selected.records.map(record => record.fields.title), ['국가장학금 I유형(학생직접지원형)', '전주 인재 장학금', '교내 장학금'],
    'the foundation\'s four-year rows and the named regional foundations — not the junior-college row, not another region');
  assert.equal(selected.rowCount, 5);
  assert.deepEqual([selected.records[1].fields.deadline, selected.records[1].fields.documents, selected.records[1].fields.apply], ['2026-12-31', 'Unknown', 'Unknown'], 'what the file does not state stays Unknown');
  assert.equal(validSelect(source.select), true);
  assert.equal([[{}], [{department:''}], [{departmentIn:[]}], [{regional:'yes'}], [{title:'x'}], 'all'].some(validSelect), false);
  assert.equal(adapterFor(source).parse(raw, source).records.length, 3, 'the adapter applies the registry\'s own selection');
});

test('2 open data: the study-abroad dataset is mapped without inventing a period, documents or a procedure', () => {
  const headers = ['해외유학설계지원기관명', '해외유학설계상품명', '학자금유형구분', '해외유학학교구분', '해외유학학년구분', '해외유학설계학과구분', '언어기준내용', '성적기준내용', '소득제한내용', '자격제한내용', '특정자격내용', '최대지원내용'];
  const raw = csv(headers, [
    ['국립국제교육원', '정부초청 해외 파견 장학', '장학금', '대학(4년제)', '3학년', '제한없음', 'TOEFL 80점 이상', '평점 3.0 이상', '-', '휴학생 제외', '-', '월 100만 원'],
    ['국립국제교육원', '대학원 전용 연구 장학', '장학금', '대학원', '-', '-', '-', '-', '-', '-', '-', '연 1,000만 원'],
    ['다른재단', '다른 재단 유학 장학', '장학금', '대학(4년제)', '-', '-', '-', '-', '-', '-', '-', '-']
  ]);
  const source = operational.sources.find(item => item.id === 'kosaf-study-abroad-csv');
  const result = adapterFor(source).parse(raw, source);
  assert.equal(result.rowCount, 3);
  assert.deepEqual(result.records.map(record => record.identity), ['abroad/국립국제교육원/정부초청 해외 파견 장학']);
  const {fields} = result.records[0];
  assert.match(fields.eligibility, /언어기준 TOEFL 80점 이상 · 성적기준 평점 3\.0 이상 · 자격제한 휴학생 제외/);
  assert.deepEqual([fields.period, fields.opensAt, fields.deadline, fields.apply, fields.documents, fields.procedure], Array(6).fill('Unknown'));
  assert.equal(fields.benefit, '월 100만 원');
  assert.deepEqual(normalizeAbroad(raw, [], {select:[]}).records, [], 'without a registered selection no row is taken');
});

test('2 open data: the licence, the publisher and the format are read from the portal on every collection, for the dataset the source names', async () => {
  const page = (id, {license = OPEN_LICENSE, publisher = '한국장학재단'} = {}) => `<html><head><meta charset="utf-8"><script type="application/ld+json">${JSON.stringify({identifier:id, license:{name:license}, encodingFormat:'CSV', creator:{name:publisher}})}</script></head>
    <body><a onclick="fileDetailObj.fn_fileDataDown('${id}', 'uddi:0a1b2c3d-0000-4000-8000-00000000000a', '', '1', '1')">다운로드</a></body></html>`;
  const site = (id, options) => {
    const requests = [];
    return {requests, fetcher:async (url, init = {}) => {
      requests.push(new URL(url).pathname);
      const {pathname} = new URL(url);
      const reply = (body, type) => new Response(body, {headers:{'content-type':type}});
      if (pathname === '/robots.txt') return reply('User-agent: *\nAllow: /\n', 'text/plain');
      if (pathname === `/data/${id}/fileData.do`) return reply(page(id, options), 'text/html; charset=utf-8');
      if (pathname === '/tcs/dss/selectFileDataDownload.do') return reply(JSON.stringify({status:true, atchFileId:'FILE_000000000000001', fileDetailSn:'1', dataSetFileDetailInfo:{publicDataPk:id, dataNm:'fixture'}}), 'application/json');
      if (pathname === '/cmm/cmm/check-limit.json') return reply(JSON.stringify({needCaptcha:false}), 'application/json');
      if (pathname === '/cmm/cmm/fileDownload.do') return reply(csv(['a'], [['b']]), 'text/csv');
      return new Response('', {status:404});
    }};
  };
  const collector = fetcher => new Collector({fetcher, wait:async () => {}, policies:operational.policies, timeoutMs:1000, minDelaySeconds:0, maxRequestsPerRun:10});
  const abroad = operational.sources.find(item => item.id === 'kosaf-study-abroad-csv');
  const ok = site('15145372');
  const collected = await collectPortal(collector(ok.fetcher), datasetOf(abroad));
  assert.equal(collected.datasetUrl, abroad.url);
  assert.deepEqual(ok.requests, ['/robots.txt', '/data/15145372/fileData.do', '/tcs/dss/selectFileDataDownload.do', '/cmm/cmm/check-limit.json', '/cmm/cmm/fileDownload.do']);
  for (const changed of [{license:'저작자표시-변경금지'}, {publisher:'다른 기관'}]) {
    const other = site('15145372', changed);
    await assert.rejects(collectPortal(collector(other.fetcher), datasetOf(abroad)), error => error.code === 'policy');
    assert.equal(other.requests.includes('/cmm/cmm/fileDownload.do'), false, 'a dataset whose licence or publisher changed is not downloaded');
  }
  // A dataset nobody registered has no permitted path, whatever the portal shows.
  const unregistered = site('15070462');
  await assert.rejects(collectPortal(collector(unregistered.fetcher), {id:'15070462', publisher:'한국장학재단'}), error => error.code === 'policy');
  assert.deepEqual(unregistered.requests, []);
  assert.throws(() => datasetOf({url:'https://www.data.go.kr/data/15028252/fileData.do', dataset:{id:'15145372', publisher:'한국장학재단'}}), /registered dataset/);
  assert.throws(() => datasetOf({dataset:{id:'../x', publisher:'한국장학재단'}}), /Invalid portal dataset/);
});

// ================================================================ 3. Dynamic catalog
test('3 store: a publication becomes the live version atomically; versions are kept, recorded and can be returned to', async t => {
  const project = scratchProject(t), root = scratchStore(t);
  const v0 = project.file('data/catalog.json').dataVersion;
  assert.equal(readPointer(root), null);
  assert.deepEqual(syncStore({root, trigger:'startup', now:project.now()}), {status:'activated', dataVersion:v0, previousVersion:null});
  assert.deepEqual(syncStore({root, now:project.now()}).status, 'unchanged', 'bringing the store up to date twice changes nothing');
  const v1 = await publishOne(project, SCHOLARSHIP);
  assert.deepEqual(syncStore({root, trigger:'schedule', now:project.now()}), {status:'activated', dataVersion:v1, previousVersion:v0});
  const v2 = await publishOne(project, COUNSELING);
  syncStore({root, trigger:'schedule', now:project.now()});
  assert.deepEqual(storedVersions(root).sort(), [v0, v1, v2].sort());
  assert.deepEqual([readPointer(root).dataVersion, readPointer(root).previousVersion, readPointer(root).programs], [v2, v1, 27]);

  // Rollback through the pipeline, then the store follows; the earlier version's file is reused, not rewritten.
  project.advance(60);
  const back = await rollbackNow({to:v1, by:'운영자', note:'상담 일정 오류 확인'}, {root:project.root, storeRoot:root, now:project.now()});
  assert.deepEqual([back.dataVersion, back.exact, back.store.status, back.store.previousVersion], [v1, true, 'activated', v2]);
  assert.equal(readPointer(root).dataVersion, v1);
  assert.deepEqual(storeHistory(root).map(entry => [entry.dataVersion, entry.trigger, entry.by]), [[v0, 'startup', null], [v1, 'schedule', null], [v2, 'schedule', null], [v1, 'rollback', '운영자']]);
  const status = storeStatus({root});
  assert.deepEqual([status.liveVersion, status.pipelineVersion, status.inSync, status.activations], [v1, v1, true, 4]);

  // Only the three kinds of key are readable through the binding.
  const binding = storeBinding(root);
  assert.equal(JSON.parse(await binding.get('current')).dataVersion, v1);
  assert.equal(JSON.parse(await binding.get('catalog/' + v2)).dataVersion, v2, 'an earlier version stays readable');
  for (const key of ['history', '../current', 'catalog/../../etc/passwd', 'catalog/' + v1 + '.json', '', null]) assert.equal(await binding.get(key), null);
});

test('3 store: anything that fails before the switch leaves the live version exactly as it was', async t => {
  const project = scratchProject(t), root = scratchStore(t);
  const [catalog0, changelog0] = published(project);
  activate(root, catalog0, changelog0, {now:project.now()});
  const pointerBefore = readFileSync(join(root, 'current.json'));
  await publishOne(project, SCHOLARSHIP);
  const [catalog1, changelog1] = published(project);

  assert.throws(() => activate(root, catalog1, changelog1, {hooks:{beforeSwitch() { throw Error('disk full'); }}}), /disk full/);
  assert.deepEqual(readFileSync(join(root, 'current.json')), pointerBefore, 'a fault after the files were written does not move the pointer');
  const altered = {...catalog1, programs:catalog1.programs.map((program, index) => index ? program : {...program, title:program.title + ' (변조)'})};
  assert.throws(() => activate(root, altered, changelog1), /does not match its data version/, 'content that is not what its version says');
  assert.throws(() => activate(root, catalog1, changelog0), /does not end at this catalog version/);
  assert.throws(() => activate(root, {...catalog1, dataset:'synthetic'}, changelog1), /operational/);
  assert.deepEqual(readFileSync(join(root, 'current.json')), pointerBefore);
  assert.equal(storeHistory(root).length, 1, 'no failed attempt is recorded as an activation');

  // The never-throwing form used after every tick reports the failure and the version that stays live.
  writeFileSync(join(project.dir, 'data/catalog.json'), '{"broken":');
  const failed = trySyncStore({root});
  assert.deepEqual([failed.status, failed.keptVersion], ['failed', catalog0.dataVersion]);
  assert(failed.error);
  // A stored version whose bytes were changed is refused rather than served under the same version.
  writeFileSync(join(project.dir, 'data/catalog.json'), JSON.stringify(catalog1) + '\n');
  writeFileSync(join(root, 'catalog', catalog1.dataVersion + '.json'), JSON.stringify({...catalog1, updatedAt:'2000-01-01'}) + '\n');
  assert.match(trySyncStore({root}).error, /different content under version/);
  assert.equal(readPointer(root).dataVersion, catalog0.dataVersion);
});

test('3 service: the running Worker serves a new publication from the store — no rebuild, no restart', async t => {
  const project = scratchProject(t), root = scratchStore(t);
  const worker = await freshWorker();
  const env = {STEPNAV_CATALOG:storeBinding(root), STEPNAV_CATALOG_TTL_SECONDS:'0'};
  const bundled = json('data/catalog.json').dataVersion;

  // Without a store, and with an empty one, the Worker serves what it was built with.
  assert.deepEqual([(await ask(worker, '/api/health')).storage, (await ask(worker, '/api/health', {})).catalogSource], ['bundled-catalog', 'bundled']);
  const empty = await ask(worker, '/api/health', env);
  assert.deepEqual([empty.dataVersion, empty.catalogSource], [bundled, 'bundled']);

  syncStore({root, now:project.now()});
  const before = await ask(worker, '/api/catalog', env);
  assert.equal(before.programs.some(program => program.title === SCHOLARSHIP), false);
  const v1 = await publishOne(project, SCHOLARSHIP);
  assert.equal((await ask(worker, '/api/catalog', env)).dataVersion, before.dataVersion, 'published into data/ but not yet activated: the service is unchanged');
  syncStore({root, trigger:'schedule', now:project.now()});

  const after = await ask(worker, '/api/catalog', env);
  assert.equal(after.dataVersion, v1);
  const added = after.programs.find(program => program.title === SCHOLARSHIP);
  assert(added, 'the same Worker instance now serves the reviewed new program');
  const health = await ask(worker, '/api/health', env);
  assert.deepEqual([health.storage, health.catalogSource, health.dataVersion, health.programs, health.dataPublishedAt], ['catalog-store', 'published', v1, before.programs.length + 1, '2026-12-04T01:00:00.000Z']);
  assert.equal('catalogStoreError' in health, false);
  assert.equal((await ask(worker, '/api/changelog', env)).entries.at(-1).dataVersion, v1);
  assert.equal((await ask(worker, '/data/catalog.json', env)).dataVersion, v1, 'the static address and the API agree');
  assert.equal((await ask(worker, '/data/catalog-changelog.json', env)).entries.at(-1).dataVersion, v1);
  // The engine answers from the new data too.
  const detail = await worker.fetch(new Request('https://stepnav.test/api/programs/' + encodeURIComponent(added.id)), env, {});
  assert.equal(detail.status, 200);

  // A student's records made on the earlier version survive the new one: confirmed steps and saved routes are kept.
  const record = {saved:['personal-counseling'], progress:{'personal-counseling':[0]}, lastRoute:'personal-counseling'};
  const earlier = restoreNavigation(before, record), later = restoreNavigation(after, record);
  assert.deepEqual([earlier.saved, earlier.navigation['personal-counseling'].confirmed.length, earlier.lastRoute], [['personal-counseling'], 1, 'personal-counseling']);
  assert.deepEqual(later, earlier, 'the record restored on the new version is the record the student had');
});

test('3 service: a broken or tampered store never reaches students — the last good version stays, and health says so', async t => {
  const project = scratchProject(t), root = scratchStore(t);
  const worker = await freshWorker();
  const env = {STEPNAV_CATALOG:storeBinding(root), STEPNAV_CATALOG_TTL_SECONDS:'0'};
  syncStore({root, now:project.now()});
  const v0 = (await ask(worker, '/api/catalog', env)).dataVersion;
  const v1 = await publishOne(project, SCHOLARSHIP);
  syncStore({root, now:project.now()});
  assert.equal((await ask(worker, '/api/catalog', env)).dataVersion, v1);

  const pointer = readFileSync(join(root, 'current.json'), 'utf8');
  writeFileSync(join(root, 'current.json'), '{"schemaVersion":1,"dataVersion":');
  let health = await ask(worker, '/api/health', env);
  assert.deepEqual([health.status, health.dataVersion, health.catalogSource], ['ok', v1, 'published']);
  assert(health.catalogStoreError?.message, 'the read failure is reported');
  assert.equal((await ask(worker, '/api/catalog', env)).programs.some(program => program.title === SCHOLARSHIP), true);

  // The pointer names v0, but the file under that name holds other content.
  const catalog0 = JSON.parse(readFileSync(join(root, 'catalog', v0 + '.json'), 'utf8'));
  writeFileSync(join(root, 'catalog', v0 + '.json'), JSON.stringify({...catalog0, programs:catalog0.programs.slice(0, 3)}));
  writeFileSync(join(root, 'current.json'), JSON.stringify({...JSON.parse(pointer), dataVersion:v0}));
  health = await ask(worker, '/api/health', env);
  assert.deepEqual([health.dataVersion, health.programs > 3], [v1, true]);
  assert(health.catalogStoreError);
  // A store that throws (unreachable) is the same: last good data, an error in health, never a failed page.
  const down = {STEPNAV_CATALOG:{get:async () => { throw Error('store unreachable'); }}, STEPNAV_CATALOG_TTL_SECONDS:'0'};
  assert.equal((await ask(worker, '/api/catalog', down)).dataVersion, v1);
  assert.equal((await worker.fetch(new Request('https://stepnav.test/'), down, {})).status, 200);
  // Repaired: the service returns to the store's version on the next read.
  writeFileSync(join(root, 'current.json'), pointer);
  health = await ask(worker, '/api/health', env);
  assert.deepEqual([health.dataVersion, 'catalogStoreError' in health], [v1, false]);
});

// ================================================================ 4. Operations runtime
test('4 operations: a scheduled tick collects, queues for review and — once approved — publishes to the running service', async t => {
  const project = scratchProject(t), storeRoot = scratchStore(t);
  const worker = await freshWorker();
  const env = {STEPNAV_CATALOG:storeBinding(storeRoot), STEPNAV_CATALOG_TTL_SECONDS:'0'};
  const tick = (options = {}) => tickOnce({root:project.root, storeRoot, collector:project.collector(), now:project.now, registryEnvironment:'fixture', ...options});
  const v0 = project.file('data/catalog.json').dataVersion;

  const first = await tick();
  assert.equal(first.status, 'success');
  assert.deepEqual([first.newCandidates > 0, first.publication.status, first.store.status, first.store.dataVersion], [true, 'none', 'activated', v0],
    'new notices wait for a person; the store goes live with what is already published');
  assert.deepEqual(first.notCollected.sources.sort(), ['fixture-college-notice', 'fixture-department-notice', 'fixture-institute-stopped', 'fixture-public-portal']);
  assert.equal((await ask(worker, '/api/catalog', env)).programs.some(program => program.title === SCHOLARSHIP), false, 'an unreviewed candidate is not served');

  await project.review(project.proposalFor(SCHOLARSHIP).id);
  project.advance(60);
  const second = await tick();
  assert.deepEqual([second.publication.status, second.store.status, second.store.previousVersion], ['published', 'activated', v0]);
  assert.equal((await ask(worker, '/api/catalog', env)).dataVersion, second.publication.dataVersion);

  // The scheduler's own history: one line per tick, with what was published and what the service was left on.
  const log = readFileSync(join(project.root, 'scheduler.log'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(log.map(entry => [entry.status, entry.publication, entry.store]), [['success', 'none', 'activated'], ['success', 'published', 'activated']]);
  assert.equal(log[1].liveVersion, second.publication.dataVersion);

  // A tick while another holds the lock is skipped, not queued, and changes nothing.
  const release = Promise.withResolvers();
  const holding = withState(project.root, () => release.promise);
  const skipped = await tick();
  assert.deepEqual([skipped.status, 'store' in skipped], ['skipped', false]);
  release.resolve();
  await holding;
});

test('4 operations: when collection fails, the published data, the store and the last success time are all kept', async t => {
  const project = scratchProject(t), storeRoot = scratchStore(t);
  const tick = () => tickOnce({root:project.root, storeRoot, collector:project.collector(), now:project.now, registryEnvironment:'fixture'});
  await tick();
  await project.review(project.proposalFor(SCHOLARSHIP).id);
  project.advance(60);
  const good = await tick();
  const version = good.publication.dataVersion, catalogBytes = project.bytes('data/catalog.json'), pointerBytes = readFileSync(join(storeRoot, 'current.json'));
  const lastSuccess = overview({root:project.root, storeRoot, now:project.now(), registryEnvironment:'fixture'}).status.runs.lastSuccessAt;

  // Every page of the site now fails.
  for (const url of [...project.site.routes.keys()]) project.site.set(url, {status:503});
  project.advance(60);
  const failed = await tick();
  assert.notEqual(failed.status, 'success');
  assert(failed.failures.length > 0);
  assert.deepEqual(project.bytes('data/catalog.json'), catalogBytes, 'the published catalog is byte-for-byte unchanged');
  assert.deepEqual(readFileSync(join(storeRoot, 'current.json')), pointerBytes, 'the service stays on the last good version');
  const report = overview({root:project.root, storeRoot, now:project.now(), registryEnvironment:'fixture'});
  assert.equal(report.store.liveVersion, version);
  assert.equal(report.status.runs.lastSuccessAt, lastSuccess, 'the last success time is the earlier run, not the failed one');
  assert(report.failures.length > 0 && report.failures[0].code, 'the failure is listed for the operator with its cause');
  assert.equal(report.sources.filter(source => source.lastFailureAt && source.lastError).length > 0, true, 'and shown on the source it happened to');
  assert.equal(report.review.pending.every(item => item.kinds.includes('deleted') === false), true, 'a temporary failure is not treated as a removed notice');
});

// ================================================================ 5. Operator console
test('5 console API: sources, the review queue, decisions, publications, failures and old data are reported from the records', async t => {
  const project = scratchProject(t), storeRoot = scratchStore(t);
  const scope = {root:project.root, storeRoot, registryEnvironment:'fixture'};
  await tickOnce({...scope, collector:project.collector(), now:project.now});
  const view = overview({...scope, now:project.now()});
  assert.deepEqual(Object.keys(view), ['generatedAt', 'status', 'store', 'ops', 'categories', 'survey', 'sources', 'review', 'history', 'failures', 'stale']);
  assert.deepEqual(view.sources.map(source => [source.id, source.statusLabel, Boolean(source.lastSuccessAt)]), [
    ['fixture-hq-notice-board', '수집 허용', true], ['fixture-project-notice', '수집 허용', true], ['fixture-college-notice', '확인 필요', false],
    ['fixture-department-notice', '확인 필요', false], ['fixture-institute-stopped', '수집 중단', false], ['fixture-public-portal', '확인 필요', false]]);
  assert.equal(view.sources.every(source => source.status === 'allowed' || /not collected/.test(source.collection)), true);
  const candidate = view.review.pending.find(item => item.title === SCHOLARSHIP);
  assert.deepEqual([candidate.kindLabels, candidate.valid, candidate.review.route], [['신규'], true, 'review']);
  const detail = candidateDetail(candidate.id, {root:project.root});
  assert.deepEqual([detail.fields.title, detail.before, detail.observation.sourceUrl === candidate.sourceUrl], [SCHOLARSHIP, null, true]);
  assert.throws(() => candidateDetail('00000000-0000-4000-8000-000000000000', {root:project.root}), error => error.status === 404);

  // A decision needs a named reviewer and a note; several candidates cannot be approved in one step.
  await assert.rejects(decideCandidate({id:candidate.id, command:'approve', by:' ', note:'원문 확인'}, scope), error => error.status === 400 && /검토자 이름/.test(error.message));
  await assert.rejects(decideCandidate({id:candidate.id, command:'approve', by:'검토자', note:''}, scope), error => error.status === 400);
  await assert.rejects(decideCandidate({id:candidate.id, command:'delete', by:'검토자', note:'x'}, scope), error => error.status === 400);
  await assert.rejects(decideCandidate({id:candidate.id, command:'approve', by:'검토자', note:'x', category:'nonsense'}, scope), error => error.status === 400);
  const others = view.review.pending.filter(item => item.id !== candidate.id).map(item => item.id);
  await assert.rejects(decideMany({ids:others, command:'approve', by:'검토자', note:'x'}, scope), /한 번에 승인할 수 없습니다/);
  assert.equal(project.pending().length, view.review.pending.length, 'refused requests decide nothing');

  await decideCandidate({id:candidate.id, command:'approve', by:'검토자 가', note:'공지 원문과 대조해 확인'}, {...scope, now:project.now()});
  const rejected = await decideMany({ids:others.slice(0, 2), command:'reject', by:'검토자 가', note:'대상이 아님'}, {...scope, now:project.now()});
  assert.deepEqual(rejected, {decided:2, failed:[]});
  await assert.rejects(publishNow({by:''}, scope), error => error.status === 400);
  project.advance(5);
  const publication = await publishNow({by:'검토자 가'}, {...scope, now:project.now()});
  assert.deepEqual([publication.status, publication.added, publication.store.status, publication.store.dataVersion], ['published', 1, 'activated', publication.dataVersion]);

  const after = overview({...scope, now:project.now()});
  assert.deepEqual(after.history.decisions.slice(0, 3).map(item => [item.status, item.by, item.automatic]).sort(), [['approved', '검토자 가', false], ['rejected', '검토자 가', false], ['rejected', '검토자 가', false]]);
  assert.deepEqual([after.history.publications[0].dataVersion, after.history.publications[0].by, after.history.publications[0].added], [publication.dataVersion, '검토자 가', 1]);
  assert.deepEqual([after.store.liveVersion, after.store.inSync, after.status.publishing.publishedVersion], [publication.dataVersion, true, publication.dataVersion]);
  assert.equal(after.review.pending.length, view.review.pending.length - 3);

  // Old data: 40 days on, nothing was re-read by a person, and the collected sources are overdue.
  project.advance(40 * 24 * 60);
  const later = overview({...scope, now:project.now()});
  assert.equal(later.stale.programs.length > 0, true);
  assert.equal(later.stale.programs.every(item => item.stale && item.days > later.stale.staleAfterDays), true);
  assert.deepEqual(later.stale.overdueSources.map(item => item.id), ['fixture-hq-notice-board', 'fixture-project-notice']);
  assert.equal(later.stale.oldPending, later.review.pending.length);
});

const request = (url, {method = 'GET', headers = {}, body} = {}) => new Promise((resolve, reject) => {
  const target = new URL(url);
  const req = http.request({host:target.hostname, port:target.port, path:target.pathname, method, headers}, res => {
    const chunks = [];
    res.on('data', chunk => chunks.push(chunk));
    res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let value = null; try { value = JSON.parse(text); } catch {} resolve({status:res.statusCode, headers:res.headers, text, json:value}); });
  });
  req.on('error', reject);
  req.end(body);
});

test('5 console: it is a separate, local, token-protected server — the student service has no part of it', async t => {
  const project = scratchProject(t), storeRoot = scratchStore(t);
  const ops = await startOperations({workerPath:join(repo, 'dist/server/index.js'), servicePort:0, adminPort:0, scheduler:false, archive:project.root, storeRoot,
    opsDir:scratchStore(t), ttlSeconds:0, collector:project.collector(), now:project.now, registryEnvironment:'fixture'});
  const opsDir = ops.status().opsDir;
  try {
  const auth = {Authorization:'Bearer ' + ops.token}, post = {...auth, 'Content-Type':'application/json'};
  assert.match(ops.serviceUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(ops.adminUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.notEqual(ops.serviceUrl, ops.adminUrl);
  assert.match(ops.token, /^[0-9a-f]{64}$/);

  // The console's pages are public files of nothing: the service does not serve them and no user-facing file names them.
  for (const path of ['/admin', '/admin/', '/admin/index.html', '/admin.js', '/admin.css', '/api/overview', '/api/candidates/reject']) {
    assert.equal((await request(ops.serviceUrl + path)).status, 404, 'the student service has no ' + path);
  }
  assert.equal(PUBLIC_FILES.some(file => file.startsWith('admin')), false);
  const bundle = readFileSync(join(repo, 'dist/server/index.js'), 'utf8');
  assert.equal(/운영자 콘솔|admin-token|\/api\/overview/.test(bundle), false, 'nothing of the console is in the service bundle');
  for (const file of ['index.html', 'app.js']) assert.equal(/admin|운영자 콘솔|8090/.test(readFileSync(join(repo, file), 'utf8')), false, file + ' does not refer to the console');

  // The console page loads without a token (it holds no data); every API call needs it.
  const page = await request(ops.adminUrl + '/');
  assert.equal(page.status, 200);
  assert.match(page.headers['content-security-policy'], /default-src 'none'.*script-src 'self'.*frame-ancestors 'none'/);
  assert.deepEqual([page.headers['x-robots-tag'], page.headers['cache-control'], page.headers['x-frame-options']], ['noindex, nofollow', 'no-store', 'DENY']);
  assert.equal(/<script(?![^>]*\bsrc=)|\son[a-z]+=|style=/.test(page.text), false, 'no inline script, handler or style');
  assert.equal((await request(ops.adminUrl + '/admin.js')).status, 200);
  assert.equal((await request(ops.adminUrl + '/admin.css')).status, 200);
  for (const path of ['/package.json', '/admin/admin.js', '/../package.json', '/.run/ops/admin-token', '/data/catalog.json']) assert.equal((await request(ops.adminUrl + path)).status, 404);
  assert.equal((await request(ops.adminUrl + '/api/overview')).status, 401);
  assert.equal((await request(ops.adminUrl + '/api/overview', {headers:{Authorization:'Bearer ' + '0'.repeat(64)}})).status, 401);
  assert.equal((await request(ops.adminUrl + '/api/overview?token=' + ops.token)).status, 401, 'a token in the address is not accepted');
  // Requests that a page on another site could cause are refused even with the token.
  assert.equal((await request(ops.adminUrl + '/api/overview', {headers:{...auth, Host:'console.attacker.example'}})).status, 403);
  assert.equal((await request(ops.adminUrl + '/api/collect', {method:'POST', headers:{...post, Origin:'https://attacker.example'}, body:'{}'})).status, 403);
  assert.equal((await request(ops.adminUrl + '/api/collect', {method:'POST', headers:{...auth, 'Content-Type':'text/plain'}, body:'{}'})).status, 415);
  assert.equal((await request(ops.adminUrl + '/api/collect', {method:'POST', headers:post, body:'{"a":'})).status, 422);
  assert.equal((await request(ops.adminUrl + '/api/collect', {method:'POST', headers:post, body:JSON.stringify({pad:'x'.repeat(70000)})})).status, 413);
  assert.equal((await request(ops.adminUrl + '/api/overview', {method:'DELETE', headers:auth})).status, 405);
  assert.equal(project.state().runs.length, 0, 'none of the refused requests started a collection');
  const token = readFileSync(join(opsDir, 'admin-token'), 'utf8').trim();
  assert.equal(token, ops.token);

  // The whole operator path over HTTP: collect, read the queue, decide, publish — and the service follows.
  const collected = await request(ops.adminUrl + '/api/collect', {method:'POST', headers:{...post, Origin:ops.adminUrl}, body:'{}'});
  assert.deepEqual([collected.status, collected.json.status, collected.json.trigger], [200, 'success', 'manual']);
  const view = (await request(ops.adminUrl + '/api/overview', {headers:auth})).json;
  assert.deepEqual([view.ops.ticks, view.ops.schedulerEnabled, view.ops.serviceUrl], [1, false, ops.serviceUrl]);
  const candidate = view.review.pending.find(item => item.title === SCHOLARSHIP);
  assert.equal((await request(`${ops.adminUrl}/api/candidates/${candidate.id}`, {headers:auth})).json.fields.title, SCHOLARSHIP);
  const unnamed = await request(`${ops.adminUrl}/api/candidates/${candidate.id}/decision`, {method:'POST', headers:post, body:JSON.stringify({command:'approve', note:'확인'})});
  assert.deepEqual([unnamed.status, /검토자 이름/.test(unnamed.json.detail)], [400, true]);
  const approved = await request(`${ops.adminUrl}/api/candidates/${candidate.id}/decision`, {method:'POST', headers:post, body:JSON.stringify({command:'approve', by:'검토자 나', note:'공지 원문과 대조'})});
  assert.equal(approved.status, 200);
  assert.equal((await request(ops.serviceUrl + '/api/catalog')).json.programs.some(program => program.title === SCHOLARSHIP), false, 'approved is not yet published');
  project.advance(10);
  const publication = await request(ops.adminUrl + '/api/publish', {method:'POST', headers:post, body:JSON.stringify({by:'검토자 나'})});
  assert.deepEqual([publication.status, publication.json.status, publication.json.store.status], [200, 'published', 'activated']);
  const served = (await request(ops.serviceUrl + '/api/catalog')).json;
  assert.deepEqual([served.dataVersion, served.programs.some(program => program.title === SCHOLARSHIP)], [publication.json.dataVersion, true], 'the running service serves the publication');
  const health = (await request(ops.serviceUrl + '/api/health')).json;
  assert.deepEqual([health.storage, health.dataVersion], ['catalog-store', publication.json.dataVersion]);

  // Rollback from the console reaches the service the same way.
  const before = view.status.publishing.publishedVersion;
  project.advance(10);
  const back = await request(ops.adminUrl + '/api/rollback', {method:'POST', headers:post, body:JSON.stringify({to:before, by:'검토자 나', note:'검증용 되돌리기'})});
  assert.deepEqual([back.status, back.json.exact, back.json.store.status], [200, true, 'activated']);
  assert.equal((await request(ops.serviceUrl + '/api/catalog')).json.dataVersion, before);
  assert.equal((await request(ops.adminUrl + '/api/rollback', {method:'POST', headers:post, body:JSON.stringify({to:'2020-01-01.000000000000', by:'검토자 나', note:'x'})})).status, 409);
  const stored = JSON.parse(readFileSync(join(opsDir, 'status.json'), 'utf8'));
  assert.deepEqual([stored.ticks, stored.pid, stored.serviceUrl], [1, process.pid, ops.serviceUrl]);
  } finally { await ops.stop(); }
});

test('5 operations: the scheduler keeps running on its interval, records every tick and stops cleanly', async t => {
  const project = scratchProject(t), storeRoot = scratchStore(t);
  let naps = 0, ops;
  const done = Promise.withResolvers();
  // Each "sleep" moves the clock by the interval; after six ticks the environment is stopped.
  const sleep = async (ms, _value, {signal} = {}) => {
    naps++;
    project.advance(ms / 60000);
    if (naps === 3) await project.review(project.proposalFor(SCHOLARSHIP).id);
    if (naps >= 6) { done.resolve(); await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(Error('stopped')))); }
  };
  ops = await startOperations({workerPath:join(repo, 'dist/server/index.js'), servicePort:0, adminPort:0, scheduler:true, everyMinutes:20, archive:project.root, storeRoot,
    opsDir:join(project.dir, '.run/ops'), ttlSeconds:0, collector:project.collector(), now:project.now, sleep, registryEnvironment:'fixture'});
  await done.promise;
  const status = ops.status();
  await ops.stop();
  assert.deepEqual([status.ticks, status.schedulerEnabled, status.everyMinutes, status.running], [6, true, 20, false]);
  const log = readFileSync(join(project.dir, '.run/ops/ops.log'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(log.map(entry => entry.event), ['start', 'tick', 'tick', 'tick', 'tick', 'tick', 'tick', 'stop']);
  const ticks = log.filter(entry => entry.event === 'tick');
  assert.deepEqual(ticks.map(entry => entry.at), ['2026-12-04T00:00:00.000Z', '2026-12-04T00:20:00.000Z', '2026-12-04T00:40:00.000Z', '2026-12-04T01:00:00.000Z', '2026-12-04T01:20:00.000Z', '2026-12-04T01:40:00.000Z']);
  // Sources keep their own intervals (30 and 60 minutes): a 20-minute tick does not mean a request every 20 minutes.
  assert.deepEqual(ticks.map(entry => entry.collected), [6, 0, 1, 5, 1, 0], 'first everything; then the 30-minute source at 40 and 80 minutes, the 60-minute listing and its notices at 60');
  assert.deepEqual(ticks.map(entry => entry.publication), ['none', 'none', 'none', 'published', 'none', 'none'], 'the approval given between ticks was published by the next one');
  assert.deepEqual(ticks.map(entry => [entry.status, entry.failures]), [['success', 0], ['idle', 0], ['success', 0], ['success', 0], ['success', 0], ['idle', 0]], 'a tick with nothing due is recorded as idle, not as a success');
  assert.equal(readPointer(storeRoot).dataVersion, project.file('data/catalog.json').dataVersion);
  assert.equal(project.state().runs.length, 6);
  assert.equal(existsSync(join(project.root, 'state.lock')), false, 'no lock is left behind');
});

test('no test in this file reached the network', () => assert.equal(leaked, 0));
