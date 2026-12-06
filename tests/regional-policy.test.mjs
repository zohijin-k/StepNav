import assert from 'node:assert/strict';
import test from 'node:test';
import {collectYouth, parseYouth} from '../pipeline/youth.mjs';
import {evaluate} from '../lib/engine.js';

test('the youth API requires a key, paginates through all records and strips the key and contact fields', async () => {
  const prior = process.env.STEPNAV_YOUTH_API_KEY;
  try {
    delete process.env.STEPNAV_YOUTH_API_KEY;
    await assert.rejects(collectYouth({collect:() => assert.fail('requested without a key')}), {code:'credentials'});
    process.env.STEPNAV_YOUTH_API_KEY = 'test-only-key';
    const pages = [
      [{plcyNo:'sample-a',plcyNm:'테스트 항목 A',zipCd:'52113, 52790',sprtTrgtMinAge:'18',sprtTrgtMaxAge:'39',
        jobCd:'0013003',schoolCd:'0049005',srchPrtId:'unused',sprvsnInstPicNm:'not archived'}],
      [{plcyNo:'sample-b',plcyNm:'테스트 항목 B',pvsnInstGroupCd:'0054001'},
        {plcyNo:'sample-c',plcyNm:'테스트 항목 C',zipCd:'11680'}]
    ];
    const requests = [];
    const collector = {collect:async value => {
      const url = new URL(value);
      assert.equal(url.searchParams.get('apiKeyNm'),'test-only-key');
      const page = Number(url.searchParams.get('pageNum'));
      requests.push(page);
      return {status:200,url:value,raw:Buffer.from(JSON.stringify({resultCode:200,
        result:{pagging:{totCount:3},youthPolicyList:pages[page-1]}}))};
    }};
    const result = await collectYouth(collector);
    assert.deepEqual(requests,[1,2]);
    assert(!result.url.includes('apiKeyNm'));
    assert.doesNotMatch(result.raw.toString(),/not archived|test-only-key/);
    const {records} = parseYouth(result.raw,{});
    assert.deepEqual(records.map(item => item.details.policy.scope),['regional','national']);
    assert.equal(records[0].details.policy.residence,'Unknown');
    assert.equal(records[0].details.rules[0].field,'enrollment');
    const program = {policy:records[0].details.policy,rules:records[0].details.rules};
    assert.equal(evaluate(program,{age:30,employment:'employed',enrollment:'enrolled'}).eligibility,'ineligible');
    assert.equal(evaluate(program,{age:40,employment:'unemployed',enrollment:'enrolled'}).eligibility,'ineligible');
    assert.equal(evaluate(program,{age:30,employment:'unemployed',enrollment:'enrolled'}).eligibility,'eligible');
    assert.equal(evaluate(program,{age:30,employment:'unemployed'}).eligibility,'unknown');
    pages[1] = pages[0];
    await assert.rejects(collectYouth(collector), {code:'parse'});
  } finally {
    if (prior === undefined) delete process.env.STEPNAV_YOUTH_API_KEY;
    else process.env.STEPNAV_YOUTH_API_KEY = prior;
  }
});
