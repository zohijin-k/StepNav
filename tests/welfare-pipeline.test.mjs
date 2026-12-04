import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {Collector, robotsAllowed, UNKNOWN} from '../pipeline/collector.mjs';
import {normalizeHtml, parsePeriod} from '../pipeline/html.mjs';
import {ingest} from '../pipeline/ingest.mjs';
import {normalizePortal} from '../pipeline/portal.mjs';
import {compileCatalog, reviewedChanges} from '../pipeline/publish.mjs';
import {readJson, readOriginal, withState} from '../pipeline/state.mjs';
import {manualCatalog} from '../scripts/prepare-data.mjs';
import {buildRoute, evaluate, findDestination, recommend} from '../lib/engine.js';
import {portableNavigation, restoreNavigation} from '../lib/navigation.js';
import worker from '../dist/server/index.js';

const seed = manualCatalog();
const config = readJson('data/pipeline/sources.json');
const origin = 'https://www.jbnu.ac.kr';
const board = origin + '/web/news/notice/sub01.do';
const page = origin + '/web/Board/12345/detailView.do';
const policies = {[origin]:{reviewedBy:'test', reviewedAt:'2026-12-03', policyUrl:origin, allowPublicCollection:true, paths:['/web/']}};

test('all 24 manual program IDs retain their official school source mapping', () => {
  const mapped = config.sources.flatMap(source=>source.programIds);
  assert.equal(seed.programs.length,24);
  assert.deepEqual([...mapped].sort(),seed.programs.map(program=>program.id).sort());
});

test('unapproved and disallowed URLs are skipped and hosts stop after rate limits', async () => {
  const requests = [];
  const fetcher = async url => {
    requests.push(url);
    if (url.endsWith('robots.txt')) return new Response('User-agent: *\nDisallow: /web/private/', {headers:{'content-type':'text/plain'}});
    return new Response('limited', {status:429});
  };
  const collector = new Collector({fetcher, wait:async()=>{}, policies});
  await assert.rejects(collector.collect('https://iei.jbnu.ac.kr/notice'), {code:'policy'});
  assert.deepEqual(requests, []);
  await assert.rejects(collector.collect(origin + '/web/private/notice'), {code:'robots'});
  await assert.rejects(collector.collect(page), {code:'http'});
  await assert.rejects(collector.collect(board), {code:'access'});
  assert.deepEqual(requests, [origin + '/robots.txt',page]);
  assert.equal(robotsAllowed('User-agent: *\nDisallow: /web/\nAllow: /web/open$',origin+'/web/open').allowed,true);
  assert.equal(robotsAllowed('User-agent: *\nDisallow: /web/\nAllow: /web/open$',origin+'/web/open?id=1').allowed,false);
});

test('normalization retains Unknown for conflicts and parses explicit Korean local times', () => {
  const html = '<main><h1>장학 안내</h1><p>지원 대상: 학부생</p><p>지원대상: 대학원생</p>' +
    '<dl><dt>신청링크</dt><dd><a href="/apply">신청하기</a></dd></dl></main>';
  const actual = normalizeHtml(Buffer.from(html),page);
  assert.equal(actual.fields.title,'장학 안내');
  assert.equal(actual.fields.target,UNKNOWN);
  assert.equal(actual.fields.procedure,UNKNOWN);
  assert.equal(actual.fields.apply,origin+'/apply');
  assert.deepEqual(parsePeriod('2026. 12. 1.(화) 09:00 ~ 2026. 12. 3.(목) 18:00'),{
    opensAt:'2026-12-01T09:00:00+09:00', deadline:'2026-12-03T18:00:00+09:00'
  });
  assert.equal(parsePeriod('2026-02-30 ~ 2026-03-02').deadline,UNKNOWN);
});

test('notice discovery, repeated collection, field updates, time closure and confirmed removal', async t => {
  const root = mkdtempSync(join(tmpdir(),'stepnav-welfare-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const registry = {sources:[{url:board,kind:'listing',programIds:[]}],policies};
  let body = '<main><h1>새 장학 안내</h1><p>지원 대상: 재학생</p><p>접수 기간: 2026-12-01 ~ 2026-12-15</p></main>';
  let status = 200, clock = '2026-12-03T10:30:00Z';
  const collector = new Collector({policies,wait:async()=>{},fetcher:async url => {
    if (url.endsWith('robots.txt')) return new Response('User-agent: *\nAllow: /',{headers:{'content-type':'text/plain'}});
    const html = url === board ? '<main><a href="/web/Board/12345/detailView.do">새 장학 안내</a></main>' : body;
    return new Response(html,{status:url===board?200:status,headers:{'content-type':'text/html'}});
  }});
  const collect = () => withState(root, state => ingest({state,root,seed,config:registry,collector,now:()=>clock}));
  const stateNow = () => readJson(join(root,'state.json'));
  assert.equal((await collect()).drafts,1);
  assert.equal((await collect()).drafts,0);
  const created = stateNow().proposals[0];
  assert.deepEqual(created.kinds,['new']);
  assert.equal(compileCatalog(seed, reviewedChanges(stateNow())).programs.length,seed.programs.length);
  await withState(root,state=>{
    state.proposals.at(-1).decision={status:'approved',by:'검토자',note:'검증 자료',at:clock,edit:{category:'aid'}};
  });
  const first = compileCatalog(seed,reviewedChanges(stateNow()));
  const program = first.programs.find(item=>item.id===created.programId);
  assert(program);
  body = body.replace('재학생','복학생');
  assert.equal((await collect()).drafts,1);
  assert.deepEqual(stateNow().proposals.at(-1).changes.target,{before:'재학생',after:'복학생'});
  clock = '2026-12-16T00:00:00+09:00';
  assert.equal((await collect()).drafts,1);
  assert.deepEqual(stateNow().proposals.at(-1).kinds,['closed']);
  body = '<main><h1>로그인이 필요합니다</h1></main>';
  assert.equal((await collect()).failures[0].stage,'parsing');
  status = 404;
  assert.equal((await collect()).drafts,0);
  assert.equal((await collect()).drafts,1);
  await withState(root,state=>{
    const proposal = state.proposals.at(-1);
    assert.deepEqual(proposal.kinds,['deleted']);
    proposal.decision={status:'approved',by:'검토자',note:'연속 404 확인',at:'2026-12-16T01:00:00+09:00'};
  });
  const released = compileCatalog(seed,reviewedChanges(stateNow()));
  const removed = released.programs.find(item=>item.id===program.id);
  assert.equal(removed.retired,true);
  assert.equal(buildRoute(removed,{}).gate,'retired');
  assert.equal(findDestination(released,'jbnu',removed.title),undefined);
  assert(!recommend(released,{includeClosed:true}).some(item=>item.id===removed.id));
  assert.deepEqual(restoreNavigation(released,{saved:[removed.id]}).saved,[removed.id]);
});

test('revised navigation keeps unchanged confirmed prefix and history across export', () => {
  const revised = structuredClone(seed);
  const program = revised.programs.find(item=>item.id==='personal-counseling');
  const [first,second] = program.steps;
  program.routeVersion='1234567890abcdef';
  program.steps[1]={...second,id:'personal-counseling-revised'};
  const result=restoreNavigation(revised,{recordVersion:3,saved:[program.id],navigation:{
    [program.id]:{phase:'active',confirmed:[first.id,second.id],opened:[first.id,second.id]}
  }});
  assert.deepEqual(result.navigation[program.id].confirmed,[first.id]);
  assert.deepEqual(result.navigation[program.id].confirmedHistory,[second.id]);
  assert.equal(result.navigation[program.id].phase,'rerouting');
  assert.equal(result.navigation[program.id].routeChanged,true);
  assert.deepEqual(restoreNavigation(revised,portableNavigation(result)).navigation[program.id].confirmedHistory,[second.id]);
  program.legacyStepCount=3;
  program.steps.length=1;
  const migration = restoreNavigation(revised,{progress:{[program.id]:[0,1,2,99]}});
  assert.deepEqual(migration.navigation[program.id].confirmedHistory,[second.id, program.id+'-2']);
});

const release = readJson('data/pipeline/reviewed.json');
const archiveRoot = process.env.STEPNAV_WELFARE_ARCHIVE || '.run/welfare';

test('archived official Windows-949 CSV parses against its stored hash and review evidence', {
  skip:!existsSync(join(archiveRoot,'originals',release.changes[0].source.rawHash))
}, () => {
  const evidence = release.changes[0].source;
  const row = config.sources.find(source=>source.kind==='portal');
  const result = normalizePortal(readOriginal(archiveRoot,evidence.rawHash),row.rows);
  assert.equal(result.rowCount,evidence.rowCount);
  const official = result.records.find(record=>record.fields.title==='국가장학금 I유형(학생직접지원형)');
  assert(official);
  assert.equal(official.fields.deadline,'2026-09-09');
  assert.equal(official.fields.apply,UNKNOWN);
});

test('published official data reaches Worker, discovery and eligibility with exact KST cutoff', async () => {
  const catalog = await (await worker.fetch(new Request('https://stepnav.test/api/catalog'))).json();
  const program = catalog.programs.find(item=>item.id===release.changes[0].programId);
  assert.equal(catalog.dataVersion,compileCatalog(seed,release).dataVersion);
  assert.equal(catalog.programs.length,seed.programs.length+1);
  assert.equal(program.welfare.fields.apply,UNKNOWN);
  assert.equal(program.welfare.references.length,2);
  assert.equal(evaluate(program,{},new Date('2026-09-09T18:00:00+09:00')).status,'check');
  assert.equal(evaluate(program,{},new Date('2026-09-09T18:00:00.001+09:00')).status,'closed');
  assert(recommend(catalog,{destination:program.title,includeClosed:true}).some(item=>item.id===program.id));
  const result = await worker.fetch(new Request('https://stepnav.test/api/programs/'+program.id));
  assert.equal((await result.json()).welfare.releaseId,release.changes[0].id);
  assert.equal((await worker.fetch(new Request('https://stepnav.test/data/pipeline/reviewed.json'))).status,404);
});
