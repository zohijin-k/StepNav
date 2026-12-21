import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {collectYouth, parseYouth, YOUTH_API} from '../pipeline/youth.mjs';
import {externalUseFor, publicEdition} from '../pipeline/editions.mjs';
import {ageFromBirthDate, evaluate} from '../lib/engine.js';
import {Collector} from '../pipeline/collector.mjs';
import {resume, settle} from '../pipeline/scheduler.mjs';
import {DEFAULTS} from '../pipeline/registry.mjs';

test('birth dates use calendar birthdays at Korean midnight and the existing age range', () => {
  const now = new Date('2026-12-15T15:00:00Z');
  assert.equal(ageFromBirthDate('2002-12-16', new Date(+now - 1)), 23);
  assert.equal(ageFromBirthDate('2002-12-16', now), 24);
  assert.equal(ageFromBirthDate('2026-12-16', now), 0);
  assert.equal(ageFromBirthDate('1905-12-17', now), 120);
  assert.equal(ageFromBirthDate('2004-02-29', new Date('2026-03-01')), 22);
  for(const invalid of [null,'','bad','2003-02-29','2026-12-17','1905-12-16','2002-13-01'])
    assert.equal(ageFromBirthDate(invalid, now), undefined);
});

test('the youth API requires a key, paginates through all records and strips the key and contact fields', async () => {
  const prior = process.env.STEPNAV_YOUTH_API_KEY;
  try {
    delete process.env.STEPNAV_YOUTH_API_KEY;
    await assert.rejects(collectYouth({collect:() => assert.fail('requested without a key')}), {code:'credentials'});
    process.env.STEPNAV_YOUTH_API_KEY = 'test-only-key';
    const pages = [
      [{plcyNo:'sample-a',plcyNm:'테스트 항목 A',zipCd:'52113, 52790',sprtTrgtMinAge:'18',sprtTrgtMaxAge:'39',
        jobCd:'0013003',schoolCd:'0049005',srchPrtId:'unused',sprvsnInstPicNm:'not archived'}],
      [{plcyNo:'sample-b',plcyNm:'테스트 항목 B',zipCd:'00000',pvsnInstGroupCd:'0054001'},
        {plcyNo:'sample-c',plcyNm:'테스트 항목 C',zipCd:'11680'}]
    ];
    pages[0].push(...Array.from({length:99},(_,i) => ({plcyNo:'other-' + i,plcyNm:'테스트 기타',zipCd:'11680'})));
    const requests = [];
    const collector = {collect:async value => {
      const url = new URL(value);
      assert.equal(url.searchParams.get('apiKeyNm'),'test-only-key');
      const page = Number(url.searchParams.get('pageNum'));
      requests.push(page);
      return {status:200,url:value,raw:Buffer.from(JSON.stringify({resultCode:200,
        result:{pagging:{totCount:102,pageNum:page,pageSize:100},youthPolicyList:pages[page-1]}}))};
    }};
    const result = await collectYouth(collector);
    assert.deepEqual(requests,[1,2]);
    assert(!result.url.includes('apiKeyNm'));
    assert.doesNotMatch(result.raw.toString(),/not archived|test-only-key/);
    const {records} = parseYouth(result.raw,{});
    assert.deepEqual(records.map(item => item.details.policy.scope),['regional','national']);
    assert.deepEqual(records[0].details.policy.residence,['52110','52790']);
    assert.equal(records[0].details.rules[0].field,'enrollment');
    const program = {policy:records[0].details.policy,rules:records[0].details.rules};
    assert.equal(evaluate(program,{residence:'52110',age:30,employment:'employed',enrollment:'enrolled'}).eligibility,'ineligible');
    const seeking={residence:'52110',age:30,enrollment:'enrolled',jobSeeking:true};
    assert.equal(evaluate(program,seeking).eligibility,'unknown');
    assert.equal(evaluate(program,{...seeking,employment:'employed'}).eligibility,'ineligible');
    assert.equal(evaluate(program,{...seeking,employment:'unemployed'}).eligibility,'eligible');
    assert.equal(evaluate(program,{residence:'52110',age:40,employment:'unemployed',enrollment:'enrolled'}).eligibility,'ineligible');
    assert.equal(evaluate(program,{residence:'52110',age:30,employment:'unemployed',enrollment:'enrolled'}).eligibility,'eligible');
    assert.equal(evaluate(program,{residence:'52110',age:30,employment:'unemployed'}).eligibility,'unknown');
    pages[1] = pages[0].slice(0,2);
    await assert.rejects(collectYouth(collector), {code:'parse'});
  } finally {
    if (prior === undefined) delete process.env.STEPNAV_YOUTH_API_KEY;
    else process.env.STEPNAV_YOUTH_API_KEY = prior;
  }
});

test('a missing robots file permits only the licensed authentication endpoint', async () => {
  const {Collector, YOUTH_API} = await import('../pipeline/collector.mjs');
  const origin = new URL(YOUTH_API).origin;
  const policies = {[origin]:{reviewedBy:'fixture',reviewedAt:'2026-12-07',policyUrl:'https://www.data.go.kr/',
    allowPublicCollection:true,paths:['/go/ythip/getPlcy','/other']}};
  let robotsStatus = 404;
  const collector = () => new Collector({policies,wait:async()=>{},fetcher:async url =>
    url.endsWith('/robots.txt') ? new Response('',{status:robotsStatus}) : Response.json({})});
  const result = await collector().collect(YOUTH_API,{types:/application\/json/});
  assert.equal(result.robotsStatus,404);
  await assert.rejects(collector().collect(origin + '/other'),{code:'robots'});
  robotsStatus = 503;
  await assert.rejects(collector().collect(YOUTH_API),{code:'robots'});
});

test('an empty inventory, a throttle result and an echoed key all fail before archiving', async () => {
  const previous = process.env.STEPNAV_YOUTH_API_KEY;
  process.env.STEPNAV_YOUTH_API_KEY = 'private-fixture-value';
  const response = payload => ({collect:async url => ({status:200,url,raw:Buffer.from(JSON.stringify(payload))})});
  try {
    const empty = {resultCode:200,result:{pagging:{totCount:0,pageNum:1,pageSize:100},youthPolicyList:[]}};
    await assert.rejects(collectYouth(response(empty)),{code:'parse'});
    await assert.rejects(collectYouth(response({resultCode:429})),{code:'rate',restricted:true});
    await assert.rejects(collectYouth(response({resultCode:200,resultMessage:'private-fixture-value'})),error =>
      error.code === 'credentials' && !error.message.includes('private-fixture-value'));
    await assert.rejects(collectYouth({collect:async () => { throw Object.assign(Error('private-fixture-value'), {code:'private-fixture-value'}); }}),
      error => error.code === 'network' && !error.message.includes('private-fixture-value'));
  } finally {
    if (previous === undefined) delete process.env.STEPNAV_YOUTH_API_KEY;
    else process.env.STEPNAV_YOUTH_API_KEY = previous;
  }
});

test('Youth API HTTP 429 honors Retry-After without sending another page or bypassing a pause', async () => {
  const previous = process.env.STEPNAV_YOUTH_API_KEY;
  process.env.STEPNAV_YOUTH_API_KEY = 'fixture-credential';
  const {origin, pathname} = new URL(YOUTH_API);
  const at = '2026-12-07T09:00:00.000Z';
  const later = '2026-12-09T09:00:00.000Z';
  const minimum = '2026-12-08T09:00:00.000Z';
  try {
    for (const [header, retryAt, next] of [['172800',later,later], [new Date(later).toUTCString(),later,later], ['60','2026-12-07T09:01:00.000Z',minimum], ['bad',undefined,minimum]]) {
      const collector = new Collector({policies:{[origin]:{allowPublicCollection:true, reviewedBy:'fixture', reviewedAt:'2026-12-07',
        policyUrl:'https://www.data.go.kr/', paths:[pathname]}},now:() => new Date(at),wait:async () => {},
      fetcher:async value => new URL(value).pathname === '/robots.txt' ? new Response(null,{status:404}) :
        new Response('limited',{status:429,headers:{'Retry-After':header}})});
      await assert.rejects(collectYouth(collector), error => {
        assert.equal(error.status,429);
        assert.equal(error.retryAt,retryAt);
        const entry = settle({accessDenials:DEFAULTS.maxAccessDenials-1},{outcome:'failed',...error}, {intervalMinutes:1440},DEFAULTS,at);
        assert.equal(entry.nextAttemptAt,next);
        assert.throws(() => resume({schedule:{sources:{youth:entry}}},'youth',{by:'operator',note:'reviewed',now:at}),/Rate limit cooldown/);
        return true;
      });
      assert.equal(collector.requests.get(origin),2);
    }
  } finally {
    if (previous === undefined) delete process.env.STEPNAV_YOUTH_API_KEY;
    else process.env.STEPNAV_YOUTH_API_KEY = previous;
  }
});

test('full region lists from local providers and missing region values require a scope review', async () => {
  const all = '11110,12130,26110,27110,28110,30110,31110,36110,41111,43111,44131,47111,48121,50110,51110,52113';
  const raw = Buffer.from(JSON.stringify([
    {plcyNo:'fixture-a',plcyNm:'중앙부처 정책',pvsnInstGroupCd:'0054001',zipCd:all,aplyPrdSeCd:'0057002'},
    {plcyNo:'fixture-b',plcyNm:'지자체 정책',pvsnInstGroupCd:'0054002',zipCd:all},
    {plcyNo:'fixture-c',plcyNm:'지역 미지정',pvsnInstGroupCd:'0054001',aplyPrdSeCd:'0057003'}
  ]));
  const {records} = parseYouth(raw,{});
  assert.deepEqual(records.map(item=>item.details.policy.scope),['national','Unknown','Unknown']);
  assert.deepEqual(records.map(item=>evaluate({policy:item.details.policy}).availability),['open','unverified','closed']);
});

test('Youth API source rights can be confirmed while production publication is still pending', () => {
  const catalog = JSON.parse(readFileSync(new URL('./fixtures/synthetic-catalog.json', import.meta.url)));
  const [seed] = catalog.programs;
  catalog.programs = [{...seed,source:YOUTH_API}];
  catalog.relations = [];
  const {origin, pathname} = new URL(YOUTH_API);
  const record = {status:'confirmed',basis:'fixture',reviewedBy:'fixture',reviewedAt:'2026-12-07',paths:[pathname]};
  const policies = {[origin]:{externalUse:record}};
  const pending = externalUseFor(policies,YOUTH_API);
  assert.equal(pending.confirmed,true);
  assert.equal(pending.publicationPending,true);
  assert.equal(pending.reason,null);
  const withheld = publicEdition(catalog,policies);
  assert.equal(withheld.catalog,null);
  assert.equal(withheld.withheld[0].basis,record.basis);
  assert.match(withheld.withheld[0].reason,/발행 승인 대기/);
  record.releaseApproved = true;
  assert.equal(publicEdition(catalog,policies).included.length,1);
  record.paths = ['/other'];
  assert.equal(externalUseFor(policies,YOUTH_API).confirmed,false);
  assert.equal(publicEdition(catalog,policies).catalog,null);
});
