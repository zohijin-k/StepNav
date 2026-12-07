// Local replay and fault injection. Every request is answered in memory.
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {startOperations} from '../pipeline/ops-server.mjs';
import {collectorFor, readState, tickOnce} from '../pipeline/ops.mjs';
import {KOREA_BRIEFING, YOUTH_API, sha} from '../pipeline/collector.mjs';
import {readRegistry} from '../pipeline/registry.mjs';
import {settle} from '../pipeline/scheduler.mjs';
import {readJson, writeJson} from '../pipeline/state.mjs';
import {catalogVersion} from './catalog-version.mjs';

const repo = resolve(import.meta.dirname,'..');
const childRun = process.argv[2] === '--worker';
const capture = resolve(process.argv[childRun ? 3 : 2] ?? 'tmp/phase13/live');
const receipt = readJson(join(capture,'receipt.json'));
const apiOrigin = new URL(YOUTH_API).origin;
const boardId = 'korea-policy-news', apiId = 'ontong-youth-api';
const key = 'fixture-credential-that-never-leaves-this-process';
const registryEnvironment = 'staging';
const minute = 60_000, day = 1440 * minute;
process.env.STEPNAV_YOUTH_API_KEY = key;
delete process.env.STEPNAV_YOUTH_COLLECTION;

function replay({at, mode, requests}) {
  const registry = readRegistry(undefined,{environment:registryEnvironment});
  return collectorFor(registry,{now:() => new Date(at),wait:async () => {},async fetcher(value, options) {
    const url = new URL(value);
    assert.equal(options.method,'GET');
    requests[url.origin] = (requests[url.origin] ?? 0) + 1;
    if (url.pathname === '/robots.txt') return url.origin === apiOrigin ? new Response(null,{status:404}) :
      new Response('User-agent: *\nAllow: /\n',{headers:{'Content-Type':'text/plain'}});
    if (url.origin === KOREA_BRIEFING) {
      const page = Number(url.searchParams.get('pageIndex'));
      if (page) return new Response(`<form id="mainForm"><input id="pageIndex" value="${page}"><input id="srchWord" value="사회연대경제"></form>
        <div class="article_body"><div class="list_type"><ul><li><a href="/news/policyNewsView.do?newsId=148966967"><span class="text"><strong>검증 공지</strong></span></a></li></ul></div>
        <div class="paging"><span class="num on"><a>${page}</a></span>${page === 1 ? '<span class="num"><a>2</a></span>' : ''}</div></div>`,{headers:{'Content-Type':'text/html; charset=utf-8'}});
      if (mode === 'html-drift') return new Response(`<html lang="ko"><h1>바뀐 구조</h1>
        <div class="kogl_wrap"><div class="type"><img src="/images/v5/common/open_type_01.png">텍스트에 한하여 공공누리 제1유형</div></div></html>`,{headers:{'Content-Type':'text/html; charset=utf-8'}});
      return new Response(`<html><head><link rel="canonical" href="${KOREA_BRIEFING}/news/policyNewsView.do?newsId=148966967"></head>
        <h1>검증용 청년 일경험</h1><div class="article_head"><div class="info"><span>2026.12.04</span><span><a>행정안전부</a></span></div></div>
        <div class="article_body"><div class="view_cont"><p>미취업 청년이 마을기업이나 협동조합에서 일하는 '사회연대경제 청년 일경험 사업'이다.</p>
        <p>참여 대상은 19세 이상 34세 이하 청년이며, 지방자치단체 조례에서 별도의 청년 연령 기준을 정한 경우 최대 39세까지 참여할 수 있다.</p>
        <p>사업 참여 청년에게는 월 234만 원의 참여 수당과 4대 보험이 제공된다.</p><p><a href="https://www.work24.go.kr/fixture/apply?id=100">공식 안내</a></p></div></div>
        <div class="kogl_wrap"><div class="type"><img src="/images/v5/common/open_type_01.png">텍스트에 한하여 공공누리 제1유형</div></div></html>`,{headers:{'Content-Type':'text/html; charset=utf-8'}});
    }
    assert.equal(url.origin+url.pathname,YOUTH_API);
    assert(url.searchParams.get('apiKeyNm') === key,'Synthetic credential missing');
    const page = Number(url.searchParams.get('pageNum'));
    if (mode === 'authentication') return new Response(null,{status:401});
    if (mode === 'throttle') return new Response(null,{status:429,headers:{'Retry-After':'172800'}});
    if (mode === 'empty') return Response.json({resultCode:200,result:{pagging:{totCount:0,pageNum:1,pageSize:100},youthPolicyList:[]}});
    if (mode === 'schema') return Response.json({resultCode:200,data:[]});
    if (page === 2 && mode === 'timeout') {
      await delay(1000,undefined,{signal:options.signal}).catch(() => { throw options.signal.reason; });
      assert.fail('The configured request timeout did not abort the response');
    }
    if (page === 2 && mode === 'interrupt') {
      process.send({event:'page-2-in-flight'});
      await delay(60_000);
      assert.fail('The parent did not terminate the worker');
    }
    const number = mode === 'reverse' ? receipt.pages + 1 - page : page === 2 && mode === 'duplicate' ? 1 : page;
    const payload = readJson(join(capture,`page-${number}.json`));
    payload.result.pagging.pageNum = page;
    if (mode === 'reverse') payload.result.youthPolicyList.reverse();
    if (page === 2 && mode === 'incomplete') payload.result.youthPolicyList.pop();
    return Response.json(payload);
  }});
}

const root = () => resolve('archive');
const doTick = (at, mode, requests, trigger = 'schedule', force = false) => tickOnce({root:root(),registryEnvironment,publicRoot:null,
  collector:replay({at,mode,requests}),now:() => new Date(at).toISOString(),trigger,force});
if (childRun) {
  const at = Number(process.argv[4]), mode = process.argv[5], requests = {};
  const ops = await startOperations({environment:'staging',registryEnvironment,archive:root(),opsDir:resolve('ops-child'),storeRoot:resolve('store'),
    service:false,console:false,publicRoot:null,now:() => new Date(at).toISOString(),collector:replay({at,mode,requests}),log:tick => process.send({event:'tick',tick,requests})});
  try { await ops.stop(); } finally { process.disconnect(); }
} else {
  const out = resolve(process.argv[3] ?? 'tmp/mission02/evidence');
  const work = mkdtempSync(join(tmpdir(),'stepnav-recovery-'));
  const sources = readJson(join(repo,'data/pipeline/staging-web-sources.json'));
  const reviewed = readJson(join(repo,'data/pipeline/sources.json'));
  sources.sources = [{...sources.sources[0],intervalMinutes:5},reviewed.sources.find(item => item.id === apiId),
    reviewed.sources.find(item => item.status === 'needs-review')];
  sources.defaults.timeoutSeconds = 0.05;
  sources.policies[apiOrigin] = reviewed.policies[apiOrigin];
  const baseline = {...readJson(join(repo,'dist-public/web/data/catalog.json')),dataset:'staging'};
  baseline.dataVersion = catalogVersion(baseline);
  const expected = process.argv[4] ? readJson(resolve(process.argv[4])) : null;
  mkdirSync(out,{recursive:true});
  const evidence = {mode:'virtual clock and in-memory replay of prior API pages plus synthetic HTML and faults',externalRequests:0,previousCapture:{pages:receipt.pages,total:receipt.total,requests:receipt.requests},checks:[]};
  let child, childExit, consoleOps, browser;
  try {
    process.chdir(work);
    writeJson('data/pipeline/sources.json',sources);
    writeJson('data/pipeline/staging-seed.json',baseline);
    writeJson('data/pipeline/reviewed.json',{schemaVersion:1,changes:[]});
    writeJson('data/pipeline/link-hosts.json',{hosts:[...new Set([...readJson(join(repo,'data/pipeline/link-hosts.json')).hosts,'www.korea.kr'])]});
    writeJson('data/catalog.json',baseline);
    const catalogHash = sha(readFileSync('data/catalog.json'));
    const state = () => readState(root());
    const schedule = id => state().schedule.sources[id];
    const candidates = () => state().proposals.filter(item => item.details?.policy?.documentType === 'api-record' && !item.decision);
    const signature = () => sha(JSON.stringify(candidates().map(({id,fields,status}) => [id,fields,status])));
    const facts = () => sha(JSON.stringify(candidates().map(item => [item.details.policy.sourceId,item.fields]).sort(([a],[b]) => a.localeCompare(b))));
    async function check(label, at, mode, trigger = 'schedule') {
      const requests = {};
      const start = performance.now();
      const run = await doTick(at,mode,requests,trigger,trigger === 'manual');
      assert.equal(sha(readFileSync('data/catalog.json')),catalogHash);
      assert(Object.keys(requests).every(origin => [apiOrigin,KOREA_BRIEFING].includes(origin)));
      assert(!JSON.stringify(run).includes(key));
      evidence.checks.push({label,at:new Date(at).toISOString(),status:run.status,trigger,requests,elapsedMs:Math.round(performance.now()-start),
        api:run.collected?.find(item => item.source === apiId),html:run.collected?.find(item => item.parentSourceId === boardId),
        apiSchedule:schedule(apiId),htmlSchedule:schedule(boardId),pending:candidates().length});
      return run;
    }
    let at = Date.parse('2026-12-07T09:00:00Z');
    const initial = await check('combined initial',at,'normal');
    assert.equal(initial.status,'success',JSON.stringify(initial.failures));
    assert.equal(candidates().length,908);
    if (expected) {
      const previous = expected.proposals.filter(item => item.details?.policy?.documentType === 'api-record' && !item.decision);
      assert.equal(previous.length,908);
      assert.deepEqual(candidates().map(item => item.details.policy.sourceId).sort(),previous.map(item => item.details.policy.sourceId).sort());
      evidence.priorCandidateIdsMatched = previous.length;
    }
    const originalCandidates = signature();
    const originalFacts = facts();
    const firstArchive = state().observations.findLast(item => item.coverage).rawHash;
    assert.equal((await check('before either source is due',at+5*minute-1,'normal')).status,'idle');
    assert.equal((await check('HTML due, API waits 24 hours',at+5*minute,'normal')).collected.some(item => item.source === apiId),false);
    at += day;
    const repeated = await check('same API records, reverse page order',at,'reverse');
    assert.deepEqual([repeated.newCandidates,repeated.unchanged],[0,909]);
    assert.equal(state().observations.findLast(item => item.coverage).rawHash,firstArchive);
    assert.equal(signature(),originalCandidates);
    const previousSuccess = schedule(apiId).lastSuccessAt;
    at += day;
    for (const [mode,code] of [['timeout','timeout'],['schema','parse'],['empty','parse'],['incomplete','parse'],['duplicate','parse'],['authentication','http']]) {
      const run = await check(mode,at,mode);
      assert.equal(run.status,'partial');
      assert.equal(run.collected.find(item => item.source === apiId).code,code);
      assert.equal(run.collected.find(item => item.parentSourceId === boardId).outcome,'ok');
      assert.equal(schedule(apiId).lastSuccessAt,previousSuccess);
      assert.equal(signature(),originalCandidates);
      at = Date.parse(schedule(apiId).nextAttemptAt);
    }
    assert.equal((await check('HTTP 429 with 48-hour Retry-After',at,'throttle')).status,'partial');
    const retryAt = at + 2*day;
    assert.equal(Date.parse(schedule(apiId).nextAttemptAt),retryAt);
    const during = await check('operator request during cooldown',at+5*minute,'normal','manual');
    assert(!during.collected.some(item => item.source === apiId));
    assert.equal(schedule(apiId).lastSuccessAt,previousSuccess);
    const beforeCrash = readFileSync(join(root(),'state.json'));
    const launch = (at,mode) => {
      child = fork(fileURLToPath(import.meta.url),['--worker',capture,String(at),mode],{cwd:work,stdio:['ignore','inherit','inherit','ipc']});
      childExit = once(child,'exit');
      return Promise.race([once(child,'message').then(([message]) => message),childExit.then(([code]) => {throw Error('Worker exited before evidence: ' + code);})]);
    };
    assert.equal((await launch(retryAt,'interrupt')).event,'page-2-in-flight');
    const duplicate = await doTick(retryAt,'normal',{},'manual',true);
    assert.deepEqual([duplicate.status,duplicate.trigger],['skipped','manual']);
    child.kill('SIGKILL');
    assert.deepEqual(await childExit,[null,'SIGKILL']);
    assert(readFileSync(join(root(),'state.json')).equals(beforeCrash));
    assert(existsSync(join(root(),'lock')));
    const recovered = await launch(retryAt,'normal');
    assert.equal(recovered.tick.status,'success');
    assert.deepEqual(await childExit,[0,null]);
    assert(!existsSync(join(root(),'lock')));
    assert.equal(facts(),originalFacts);
    assert.equal(Date.parse(schedule(apiId).lastSuccessAt),retryAt);
    const recoveredCandidates = signature();
    evidence.restart = {duplicate:duplicate.status,killed:'SIGKILL',stateBytesIdenticalAfterKill:true,staleLockCleared:true,
      replacement:recovered,apiFactsIdentical:true,priorApiSuccessAt:previousSuccess,restoredApiSuccessAt:schedule(apiId).lastSuccessAt,pending:candidates().length,runs:state().runs.length};
    const htmlSuccess = schedule(boardId).lastSuccessAt;
    const drift = await check('HTML detail schema drift',retryAt+5*minute,'html-drift');
    const detailFailure = drift.collected.find(item => item.parentSourceId === boardId);
    assert.deepEqual([detailFailure.outcome,detailFailure.code],['failed','parse']);
    assert.equal(schedule(boardId).lastSuccessAt,htmlSuccess);
    sources.sources.find(source => source.id === apiId).status = 'suspended';
    writeJson('data/pipeline/sources.json',sources);
    const disabled = await launch(retryAt+day,'normal');
    assert.deepEqual(await childExit,[0,null]);
    assert.equal(disabled.requests[apiOrigin],undefined);
    assert.equal(Date.parse(schedule(apiId).lastSuccessAt),retryAt);
    assert.equal(signature(),recoveredCandidates);
    evidence.disabledAfterRestart = {requests:disabled.requests,priorSuccessAt:schedule(apiId).lastSuccessAt,pending:candidates().length};
    const registry = readRegistry(undefined,{environment:registryEnvironment});
    const entry = {};
    evidence.backoffMinutes = Array.from({length:8},() => {
      const now = new Date(at).toISOString();
      settle(entry,{outcome:'failed'},registry.sources[1],registry.defaults,now);
      return (Date.parse(entry.nextAttemptAt)-at)/minute;
    });
    assert.deepEqual(evidence.backoffMinutes,[15,30,60,120,240,360,360,360]);
    const final = state();
    assert(!JSON.stringify(final).includes(key));
    assert.equal(sha(readFileSync('data/catalog.json')),catalogHash);
    evidence.catalogUnchanged = true;
    evidence.publications = final.publications.filter(item => item.trigger !== 'baseline').length;
    assert.equal(evidence.publications,0);
    writeJson(join(out,'replay-and-recovery.json'),evidence);

    if (process.env.STEPNAV_PLAYWRIGHT_MODULE) {
      const {chromium} = await import(pathToFileURL(resolve(process.env.STEPNAV_PLAYWRIGHT_MODULE)).href);
      consoleOps = await startOperations({environment:'staging',registryEnvironment,archive:root(),opsDir:resolve('ops-console'),storeRoot:resolve('store'),
        service:false,scheduler:false,adminPort:0,publicRoot:null});
      browser = await chromium.launch(process.env.STEPNAV_CHROME ? {executablePath:process.env.STEPNAV_CHROME} : {});
      const page = await browser.newPage({viewport:{width:1440,height:1080},locale:'ko-KR',timezoneId:'Asia/Seoul'});
      await page.goto(consoleOps.adminUrl+'/#token='+consoleOps.token);
      await page.getByRole('tab',{name:/수집·승인·발행 이력/}).click();
      const history = page.getByRole('table',{name:'수집 실행 이력'});
      await history.getByText('수동 수집',{exact:true}).waitFor();
      assert(await history.getByText('예약 수집',{exact:true}).count() > 0);
      await history.screenshot({path:join(out,'05-fixture-history.png')});
      await page.getByRole('tab',{name:/오류·오래된 데이터/}).click();
      const table = page.getByRole('table',{name:'수집 오류'});
      await table.getByText('http 429').waitFor();
      await table.screenshot({path:join(out,'04-fixture-errors.png')});
    }
    console.log(JSON.stringify({checks:evidence.checks.length,priorApiCandidates:candidates().length,externalRequests:0,killedWorkerRecovered:true}));
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await childExit; }
    await browser?.close();
    await consoleOps?.stop();
    process.chdir(repo);
    rmSync(work,{recursive:true,force:true});
  }
}
