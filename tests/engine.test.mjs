import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {evaluate,recommend,analyzeSituation,deadlineState,todayKST,nextStep,sanitizeProgress} from '../lib/engine.js';
const catalog=JSON.parse(readFileSync(new URL('../data/catalog.json',import.meta.url)));
const find=id=>catalog.programs.find(p=>p.id===id);
const now=new Date('2026-12-03T01:00:00+09:00');
test('catalog has unique IDs, known schools/categories and complete sourced steps',()=>{
 assert.equal(new Set(catalog.programs.map(p=>p.id)).size,catalog.programs.length);
 for(const p of catalog.programs){assert(catalog.schools.some(s=>s.id===p.schoolId));assert(catalog.categories.some(c=>c.id===p.category));assert(p.steps.length>=2);assert.match(p.checkedAt,/^\d{4}-\d{2}-\d{2}$/);assert(p.sourceSummary.length>10);for(const url of[p.source,p.apply,...p.steps.map(s=>s.url)])assert.equal(new URL(url).protocol,'https:');for(const r of p.rules)for(const k of['field','allowed','question','pass','fail'])assert(r[k]);}
});
test('Korean timezone changes the day before UTC midnight',()=>assert.equal(todayKST(new Date('2026-12-02T15:01:00Z')),'2026-12-03'));
test('date-only deadlines include the last Korean day',()=>{assert.equal(deadlineState(find('j-point'),new Date('2026-12-06T23:59:59+09:00')).closed,false);assert.equal(deadlineState(find('j-point'),new Date('2026-12-07T00:00:00+09:00')).closed,true);});
test('exact time deadlines close only after their timestamp',()=>{const p={deadline:'2026-12-03T18:00:00+09:00'};assert.equal(deadlineState(p,new Date('2026-12-03T17:59:59+09:00')).closed,false);assert.equal(deadlineState(p,new Date('2026-12-03T18:00:01+09:00')).closed,true);});
test('evergreen information never invents a fixed deadline',()=>assert.deepEqual(deadlineState(find('personal-counseling'),now),{closed:false,days:null,label:'상시 안내 · 예약 일정 확인'}));
test('leave students can use personal counseling',()=>assert.equal(evaluate(find('personal-counseling'),{enrollment:'leave'},now).status,'matched'));
test('graduates are excluded from personal counseling',()=>assert.equal(evaluate(find('personal-counseling'),{enrollment:'graduate'},now).status,'ineligible'));
test('graduates can use career counseling',()=>assert.equal(evaluate(find('career-counseling'),{enrollment:'graduate'},now).status,'matched'));
test('medical support never approves solely on enrollment',()=>{const e=evaluate(find('medical-aid'),{enrollment:'enrolled'},now);assert.equal(e.status,'check');assert(e.missing.some(t=>t.includes('납부')));});
test('medical support detects loss of eligibility on leave',()=>assert.equal(evaluate(find('medical-aid'),{enrollment:'leave'},now).status,'ineligible'));
test('missing information is unknown, not ineligible',()=>{const e=evaluate(find('personal-counseling'),{},now);assert.equal(e.status,'check');assert(e.missing.length);assert.equal(e.conflicts.length,0);});
test('J-Point cs second year can match the supplied base rules',()=>assert.equal(evaluate(find('j-point'),{enrollment:'enrolled',year:'2',major:'cs'},now).status,'matched'));
test('J-Point first year exceptions need review',()=>assert.equal(evaluate(find('j-point'),{enrollment:'enrolled',year:'1',major:'cs'},now).status,'check'));
test('J-Point other majors are not automatically excluded',()=>assert.equal(evaluate(find('j-point'),{enrollment:'enrolled',year:'2',major:'other'},now).status,'check'));
test('expired applications supersede base eligibility',()=>assert.equal(evaluate(find('j-point'),{enrollment:'enrolled',year:'2',major:'cs'},new Date('2026-12-07T00:01:00+09:00')).status,'closed'));
test('natural language extracts only explicit profile conditions',()=>assert.deepEqual(analyzeSituation('컴공 2학년 재학생인데 장학금이 궁금해요',catalog.categories),{profile:{enrollment:'enrolled',year:'2',major:'cs'},interests:['aid']}));
test('natural language leaves unknown profile fields unset',()=>assert.deepEqual(analyzeSituation('팀플 공간',catalog.categories).profile,{}));
test('scholarship query excludes unrelated destinations',()=>{const results=recommend(catalog,{query:'2학년 재학생 장학금',now});assert(results.some(p=>p.id==='j-point'));assert(results.every(p=>p.category==='aid'));});
test('team project query finds the group room',()=>assert(recommend(catalog,{query:'팀플 공간을 찾고 있어요',now}).some(p=>p.id==='library-group-room')));
test('unknown searches return an empty result',()=>assert.equal(recommend(catalog,{query:'qwertyxyz123',now}).length,0));
test('profile interests affect ordering, not eligibility facts',()=>{const results=recommend(catalog,{profile:{schoolId:'jbnu',enrollment:'enrolled',interests:['aid']},now});assert.equal(results.find(p=>p.id==='medical-aid').eligibilityResult.status,'check');});
test('category and matched filters compose',()=>{const results=recommend(catalog,{profile:{enrollment:'leave'},category:'wellness',onlyMatched:true,now});assert(results.length);assert(results.every(p=>p.category==='wellness'&&p.eligibilityResult.status==='matched'));});
test('expired programs are excluded unless explicitly requested',()=>{const after=new Date('2026-12-07T10:00:00+09:00');assert(!recommend(catalog,{now:after}).some(p=>p.id==='j-point'));assert(recommend(catalog,{includeClosed:true,now:after}).some(p=>p.id==='j-point'));});
test('a second school can be added without changing the engine',()=>{const extended={...catalog,schools:[...catalog.schools,{id:'sample'}],programs:[...catalog.programs,{...find('career-counseling'),id:'sample-career',schoolId:'sample'}]};assert.deepEqual(recommend(extended,{profile:{schoolId:'sample'},now}).map(p=>p.id),['sample-career']);});
test('next step is first missing stop, not number of checks',()=>{const p=find('j-point');assert.equal(nextStep(p,[1]),0);assert.equal(nextStep(p,[0,1]),2);assert.equal(nextStep(p,[0,1,2]),-1);});
test('record import drops unknown IDs, duplicate and out-of-range checks',()=>assert.deepEqual(sanitizeProgress({saved:['j-point','j-point','unknown'],progress:{'j-point':[0,0,1,99,-1,'2'],unknown:[0]}},catalog.programs),{saved:['j-point'],progress:{'j-point':[0,1]}}));

test('fieldwork explicitly excludes leave students while other unverified conditions stay unknown',()=>{assert.equal(evaluate(find('fieldwork-guide'),{enrollment:'leave'},now).status,'ineligible');assert.equal(evaluate(find('fieldwork-guide'),{enrollment:'enrolled'},now).status,'check');});

test('a closed period does not overwrite the independent eligibility result',()=>{
  const profile={enrollment:'enrolled',major:'cs',year:'2'};
  const result=evaluate(find('j-point'),profile,new Date('2026-12-07T00:00:00+09:00'));
  assert.equal(result.eligibility,'eligible');
  assert.equal(result.availability,'closed');
  assert.equal(result.status,'closed');
  assert(result.conditions.every(condition=>condition.state==='eligible'));
});

test('each condition distinguishes absent, documented exception, unknown and explicit exclusion',()=>{
  const p=find('medical-aid');
  assert.equal(evaluate(p,{},now).conditions[0].code,'missing_input');
  assert.equal(evaluate(p,{enrollment:'graduate'},now).conditions[0].code,'documented_exception');
  assert.equal(evaluate(p,{enrollment:'unlisted'},now).conditions[0].code,'unverified_value');
  assert.equal(evaluate(p,{enrollment:'leave'},now).conditions[0].code,'excluded_value');
  assert.equal(evaluate({...p,rules:[],reviewNote:null},{},now).eligibility,'unknown');
});

test('opening and timed cutoff are inclusive and counted in Korean calendar days',()=>{
  const p={...find('j-point'),opensAt:'2026-12-03',deadline:'2026-12-03T16:00:00Z'};
  assert.equal(evaluate(p,{},new Date('2026-12-02T14:59:59.999Z')).availability,'upcoming');
  assert.equal(evaluate(p,{},new Date('2026-12-02T15:00:00Z')).availability,'open');
  assert.equal(deadlineState(p,new Date('2026-12-03T15:59:59.999Z')).days,0);
  assert.equal(evaluate(p,{},new Date(p.deadline)).availability,'open');
  assert.equal(evaluate(p,{},new Date('2026-12-03T16:00:00.001Z')).availability,'closed');
});

test('hypothetical, reported or contradictory input does not supply enrollment facts',()=>{
  for(const text of ['휴학을 고민 중이에요','휴학생이 지원할 수 있나요','친구는 휴학 중이에요','재학생은 아니에요','재학 중 또는 휴학 중']) {
    assert.equal(analyzeSituation(text,catalog.categories).profile.enrollment,undefined,text);
  }
  assert.equal(analyzeSituation('저는 휴학 중이에요',catalog.categories).profile.enrollment,'leave');
});
