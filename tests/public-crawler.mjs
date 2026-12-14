// The crawler's own steps on the fictional notices of tests/fixtures/pipeline/pages: what the HTML parser reads out of
// a page, how far apart requests to one host are sent, and when the scheduler comes back to a source. The rest of the
// collection path (failures, robots.txt, duplicates, change detection, review, publication) is in public-pipeline.mjs.
// Nothing here reaches the network: the global fetch refuses every request and the "site" answers from local files.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Collector} from '../pipeline/collector.mjs';
import {normalizeHtml, segmentHtml} from '../pipeline/html.mjs';
import {plan, runScheduler} from '../pipeline/scheduler.mjs';
import {HOST, LISTING, PROJECT, SCHOLARSHIP, notice, page} from './fixtures/pipeline/harness.mjs';
import {syntheticProject} from './fixtures/pipeline/synthetic-project.mjs';

const realFetch = globalThis.fetch;
globalThis.fetch = async url => { throw Error('a test tried to reach the network: ' + url); };
test.after(() => { globalThis.fetch = realFetch; });

test('parse: a notice table, a definition list and "항목: 값" paragraphs become the same normalized fields; what is not stated stays Unknown', () => {
  const table = normalizeHtml(page('notice-900001-v1.html'), SCHOLARSHIP);
  assert.deepEqual(table.fields, {
    title:'새빛 생활비 장학금', target:'학부 재학생', eligibility:'직전 학기 12학점 이상 이수한 재학생',
    period:'2026. 12. 10.(목) 09:00 ~ 2026. 12. 24.(목) 18:00', benefit:'학기 중 생활비 지원', documents:'장학금 신청서, 재학증명서',
    procedure:'통합정보시스템에서 장학금 신청서 작성 · 재학증명서 첨부 · 학생지원과 접수 확인', department:'학생지원과',
    apply:HOST + '/web/fixture/apply/saebit.do', opensAt:'2026-12-10T09:00:00+09:00', deadline:'2026-12-24T18:00:00+09:00'
  }, 'the Korean date with weekday and time is normalized to an ISO time in KST');
  assert.deepEqual([table.details.steps, table.details.prerequisites, table.details.amount],
    [['통합정보시스템에서 장학금 신청서 작성', '재학증명서 첨부', '학생지원과 접수 확인'], '국가장학금 신청 완료', '1인당 500,000원']);
  assert.equal(table.details.evidence.period, '신청기간', 'each value names the label it was read from');
  assert.match(table.textHash, /^[a-f0-9]{64}$/);

  // "항목: 값" paragraphs, an arrow-separated procedure, and a period that is not a date.
  const paragraphs = normalizeHtml(page('notice-900005.html'), notice(900005));
  assert.deepEqual([paragraphs.fields.target, paragraphs.fields.department, paragraphs.details.steps],
    ['학부 재학생 (개인 또는 팀)', '교육혁신본부', ['참가 신청서 작성', '아이디어 제안서 제출', '접수 확인']]);
  assert.deepEqual([paragraphs.fields.period, paragraphs.fields.opensAt, paragraphs.fields.deadline, paragraphs.fields.eligibility, paragraphs.fields.apply],
    ['추후 공지', 'Unknown', 'Unknown', 'Unknown', 'Unknown'], 'nothing is guessed');

  // One notice announcing two programs under their own headings (definition lists): two records, notice-wide values shared.
  const segments = segmentHtml(page('notice-900002.html'), notice(900002));
  assert.deepEqual(segments.map(item => [item.fields.title, item.fields.opensAt, item.fields.deadline, item.fields.department, item.details.inherited]), [
    ['겨울방학 개인 심리상담', '2026-12-14', '2027-01-15', '학생상담센터', ['department', 'procedure']],
    ['학생 건강검진 지원', 'Unknown', 'Unknown', '학생상담센터', ['department', 'procedure']]
  ]);

  // A listing page yields the notice links whose titles look like student support and whose paths are post addresses.
  const listing = normalizeHtml(page('listing-v1.html'), LISTING);
  assert.deepEqual(listing.links.map(link => link.url), [SCHOLARSHIP, notice(900002), notice(900003), notice(900004), SCHOLARSHIP + '&pageIndex=2'],
    'the "대학 소개" page is not a notice; the same post under a paging parameter is merged later by its post key');
  // Scripts, navigation and footers are dropped before reading; no script ever runs.
  // (A second "지원대상" inside the navigation would make the value ambiguous, and an ambiguous value is left Unknown.)
  const scripted = normalizeHtml(Buffer.from('<main><h1>가상 공지</h1><p>지원대상: 재학생</p><script>globalThis.ran = true</script>' +
    '<nav><p>지원대상: 교직원</p></nav><footer><p>담당부서: 가상 총무과</p></footer></main>'), PROJECT);
  assert.deepEqual([scripted.fields.title, scripted.fields.target, scripted.fields.department, globalThis.ran], ['가상 공지', '재학생', 'Unknown', undefined]);
});

test('rate: requests to one host are spaced by the registry minimum, a longer robots.txt Crawl-delay is honoured, and one over 60 s is refused', async () => {
  const robotsBody = {text:'User-agent: *\nAllow: /\n'};
  const waits = [];
  const fetcher = async url => url.endsWith('/robots.txt')
    ? new Response(robotsBody.text, {headers:{'content-type':'text/plain'}})
    : new Response(page('project-notice.html'), {headers:{'content-type':'text/html; charset=utf-8'}});
  const policies = {[HOST]:{policyUrl:HOST + '/web/fixture/policy.do', reviewedAt:'2026-12-01', reviewedBy:'fixture', allowPublicCollection:true, paths:['/web/fixture/']}};
  const collector = (options = {}) => new Collector({fetcher, wait:async ms => { waits.push(ms); }, policies, minDelaySeconds:2, ...options});
  const close = (ms, seconds) => ms > seconds * 1000 - 1000 && ms <= seconds * 1000;

  // robots.txt is the first request to the host; the page after it waits for the minimum gap (2 s in the registry).
  const plain = collector();
  await plain.collect(PROJECT);
  await plain.collect(PROJECT);
  assert.equal(waits.length, 2, 'the robots.txt request had nothing to wait for; both page requests waited');
  assert(waits.every(ms => close(ms, 2)), 'about two seconds each: ' + waits);

  // A Crawl-delay longer than the registry minimum wins for that host.
  waits.length = 0;
  robotsBody.text = 'User-agent: *\nCrawl-delay: 5\nAllow: /\n';
  await collector().collect(PROJECT);
  assert.equal(waits.length, 1);
  assert(close(waits[0], 5), 'about five seconds: ' + waits);

  // A delay over a minute is treated as "do not crawl", not as a very slow crawl.
  robotsBody.text = 'User-agent: *\nCrawl-delay: 61\n';
  await assert.rejects(collector().collect(PROJECT), {code:'robots'});
});

test('schedule: each source comes back after its own interval (60 min by default, 30 min for the project notice), not earlier', async t => {
  const project = syntheticProject(t);
  const first = await project.tick();
  assert.deepEqual(first.sources.filter(item => item.id).map(item => item.id).sort(), ['fixture-hq-notice-board', 'fixture-project-notice']);
  const due = () => plan(project.registry(), project.state(), project.now());
  const entry = id => project.state().schedule.sources[id];
  const gap = id => (Date.parse(entry(id).nextAttemptAt) - Date.parse(entry(id).lastAttemptAt)) / 60_000;
  assert.deepEqual([gap('fixture-hq-notice-board'), gap('fixture-project-notice')], [60, 30]);

  project.advance(29);
  assert.deepEqual(due().due.map(source => source.id), []);
  assert.deepEqual(due().waiting.map(item => [item.id, item.reason]), [['fixture-hq-notice-board', 'interval'], ['fixture-project-notice', 'interval']]);
  const before = project.site.requests.length;
  const idle = await project.tick();
  assert.deepEqual([idle.status, project.site.requests.length - before], ['idle', 0], 'a tick with nothing due sends no request');

  project.advance(1);
  assert.deepEqual(due().due.map(source => source.id), ['fixture-project-notice']);
  const half = await project.tick();
  assert.deepEqual(half.sources.filter(item => item.id).map(item => item.id), ['fixture-project-notice']);
  project.advance(30);
  assert.deepEqual(due().due.map(source => source.id).sort(), ['fixture-hq-notice-board', 'fixture-project-notice']);
});

test('schedule: the scheduler loop runs one tick at a time until stopped, and a tick that throws is recorded, not fatal', async () => {
  const results = [], sleeps = [];
  let running = 0, overlap = false, count = 0;
  const tick = async () => {
    running++; overlap ||= running > 1;
    await new Promise(resolve => setImmediate(resolve));
    running--;
    if (++count === 2) throw Error('fixture tick failure');
    return {status:'success', tick:count};
  };
  const ran = await runScheduler({tick, everyMinutes:60, maxTicks:3, sleep:async ms => { sleeps.push(ms); }, onResult:result => results.push(result)});
  assert.equal(ran, 3);
  assert.equal(overlap, false);
  assert.deepEqual(results.map(result => result.status), ['success', 'error', 'success']);
  assert.equal(results[1].error, 'fixture tick failure');
  assert.deepEqual(sleeps, [3_600_000, 3_600_000], 'one hour between ticks, no sleep after the last');
  // Stopping: an aborted signal ends the loop before the next tick.
  const controller = new AbortController();
  const stopped = await runScheduler({tick:async () => { controller.abort(); return {status:'success'}; }, signal:controller.signal, sleep:async () => {}});
  assert.equal(stopped, 1);
  await assert.rejects(runScheduler({tick, everyMinutes:0}), /at least 1 minute/);
});
