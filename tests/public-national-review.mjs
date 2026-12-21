import test from 'node:test';
import assert from 'node:assert/strict';
import {nationwide, applicationStatus, koreaDay} from '../pipeline/demo-review.mjs';
import {applicationPeriod} from '../lib/engine.js';
import {normalizePortal} from '../pipeline/portal.mjs';

const header='번호,운영기관명,상품명,대학구분,학년구분,학과구분,성적기준 상세내용,소득기준 상세내용,특정자격 상세내용,지역거주여부 상세내용,자격제한 상세내용,지원내역 상세내용,제출서류 상세내용,모집시작일,모집종료일';
const row='1,다른기관,지원사업,4년제,대학신입생,,,,,주소 1년 이상,,지원금,,2026-12-01,2026-12-15';
const raw=(...rows)=>Buffer.from([header,...rows].join('\r\n'));

test('nationwide review deduplicates across serials and keeps different rounds and regional conditions',()=>{
  const source=raw(row,'2'+row,row.replace('1년','2년'),row.replace('12-15','12-16'));
  const {records,rowCount,failures}=nationwide(source);
  assert.equal(rowCount,4);
  assert.equal(records.length,3);
  assert.deepEqual(failures,[]);
  assert.deepEqual(records[0].details.csv.numbers,[1,2]);
  assert.equal(records[0].fields.documents,'Unknown');
  assert.equal(records[0].fields.apply,'Unknown');
  assert.match(records[0].fields.eligibility,/주소 1년 이상/);
  assert.equal(normalizePortal(source,[]).records.length,0);
});

test('bad records are counted and unreadable dates stay unknown',()=>{
  const {records,failures}=nationwide(raw(row.replace('12-15','02-31'),row.replace('12-15','11-30'),'1,short',row.replace('지원사업','')));
  assert.deepEqual(failures.map(f=>f.error),['모집 기간 역전','열 수 불일치','상품명 누락']);
  assert.equal(records[0].fields.deadline,'Unknown');
  assert.deepEqual(records[0].details.csv.issues,['모집종료일']);
  assert.equal(applicationStatus(records[0].fields,'2026-12-15'),'미확인');
});

test('the deadline is inclusive through Korean midnight, even with no start date',()=>{
  const f=nationwide(raw(row)).records[0].fields;
  assert.equal(applicationStatus(f,'2026-11-30'),'예정');
  assert.equal(applicationStatus(f,koreaDay('2026-12-15T14:59:59Z')),'모집 중');
  assert.equal(applicationStatus(f,koreaDay('2026-12-15T15:00:00Z')),'마감');
  assert.equal(applicationStatus({...f,opensAt:'Unknown'},'2026-12-16'),'마감');
});

test('a missing period boundary never advertises open enrollment in a sourced demo',()=>{
  const now=new Date('2026-12-15T12:00:00+09:00');
  const status=(opensAt,deadline)=>applicationPeriod({rights:{},opensAt,deadline},now).state;
  assert.equal(status(null,'2026-12-16'),'unverified');
  assert.equal(status('2026-12-10',null),'unverified');
  assert.equal(status(null,'2026-12-14'),'closed');
  assert.equal(status('2026-12-16',null),'upcoming');
});

import {evaluate, recommend, searchProfile} from '../lib/engine.js';
import {readFileSync} from 'node:fs';
import {publicCatalog} from '../scripts/demo-release.mjs';
import {sanitizeJourney} from '../lib/navigation.js';
import {planWelfareRoutes, journeySnapshot, replanWelfareRoute} from '../lib/welfare-router.js';

const json=file=>JSON.parse(readFileSync(new URL('../demo/'+file+'.json',import.meta.url)));
const demo=publicCatalog(json('release'),json('approvals'));
const now=new Date('2026-12-15T12:00:00+09:00');
const camp=demo.programs.find(p=>p.title==='대학생 재능봉사 캠프');
const busan={schoolId:'national-students',university:'4년제',semester:'3학기',discipline:'공학',province:'부산광역시'};
function verdict(target,profile=busan,eligibility='Unknown'){
  const fields={...camp.welfare.fields,target,eligibility};
  return evaluate({...camp,eligibility,welfare:{...camp.welfare,periodKind:undefined,fields}},profile,now);
}

// Expected outcomes are hand-picked from the CSV vocabulary, independent of the parser.
for (const [field,cell,yes,no,other] of [
  ['university','4년제(5~6년제포함)기술대학전문대(2~3년제)','전문대','전문대학원','4년'],
  ['university','학점은행제 대학해외대학원격대학','학점은행제','4년제','미등록'],
  ['university','일반대학원전문대학원','전문대학원','전문대','대학원'],
  ['semester','대학신입생대학2학기대학8학기이상','8학기 이상','3학기','1학년'],
  ['semester','석사신입생(1학기)석사2학기이상박사과정','석사 신입생','대학 신입생','석사'],
  ['discipline','교육계열사회계열인문계열','인문','공학','국어'],
  ['discipline','공학계열예체능계열의약계열자연계열','예체능','사회','예술']
]){
  test('CSV '+cell+' — exact match, exclusion, missing input and unrecognized text',()=>{
    const target=v=>['university','semester','discipline'].map(f=>field===f?v:'제한없음').join(' · ');
    assert.equal(verdict(target(cell),{[field]:yes}).eligibility,'eligible');
    assert.equal(verdict(target(cell),{[field]:no}).eligibility,'ineligible');
    for(const value of [other,'',undefined])assert.equal(verdict(target(cell),{[field]:value}).eligibility,'unknown');
    for(const value of [yes,no])assert.equal(verdict(target(cell+'기타'),{[field]:value}).eligibility,'unknown');
  });
}

test('제한없음 drops the restriction, 해당없음 is not evaluated and incomplete columns cannot shift',()=>{
  assert.equal(verdict('해외대학제한없음 · 제한없음 · 인문계열제한없음',{}).eligibility,'eligible');
  const target='해당없음 · 대학3학기해당없음 · 해당없음';
  assert.deepEqual(verdict(target).conditions.map(c=>c.field),['semester']);
  assert.equal(verdict(target).eligibility,'eligible');
  assert.equal(verdict(target,{semester:'4학기'}).eligibility,'ineligible');
  assert.equal(verdict(target,{}).eligibility,'unknown');
  for(const t of ['해당없음 · 해당없음 · 해당없음','Unknown','대학3학기 · 인문계열',
    '특정대학 · 제한없음 · 제한없음','제한없음 · 연령제한 · 제한없음','제한없음 · 제한없음 · 특정학과',
    '제한없음불명 · 제한없음 · 제한없음'])assert.equal(verdict(t).eligibility,'unknown',t);
});

for(const text of ['지역거주여부 ○ 부산광역시 3년 거주','성적기준 ○ 평균 3.0','소득기준 ○ 6구간 이내',
  '특정자격 ○ 만 20세 미취업','자격제한 ○ 휴학생 제외']){
  test('descriptive text requires review even with superficially matching or contrary facts: '+text,()=>{
    const target='4년제(5~6년제포함) · 대학3학기 · 공학계열';
    for(const profile of [{...busan,age:20,employment:'unemployed'},{...busan,province:'서울특별시',age:40,enrollment:'leave'}]){
      const result=verdict(target,profile,text);
      assert.equal(result.eligibility,'unknown');
      assert.equal(result.reasons.length,3);
      assert.deepEqual(result.conflicts,[]);
      assert.equal(result.conditions.at(-1).code,'official_review');
    }
    const mismatch=verdict(target,{...busan,discipline:'인문'},text);
    assert.equal(mismatch.eligibility,'ineligible');
    assert.equal(mismatch.missing.length,1);
  });
}

test('published profiles, college year ambiguity, article and non-demo isolation',()=>{
  const seoul={...busan,province:'서울특별시',university:'전문대',semester:'대학 신입생',discipline:'인문'};
  for(const profile of [{...busan,province:'경상남도'},seoul]){
    const results=demo.programs.map(p=>evaluate(p,profile,now).eligibility);
    assert.ok(results.every(result=>result==='unknown'));
    assert.deepEqual(recommend(demo,{profile,now,onlyMatched:true}),[]);
    assert.equal(evaluate(camp,profile,now).conditions[0].code,'campus_review');
  }
  const local=recommend(demo,{profile:busan,destination:'영천시장학회',now});
  assert.equal(local[0].title,'SOS 장학금');
  const matches=recommend(demo,{profile:busan,destination:'장학금',now});
  const open=matches.findIndex(p=>p.eligibilityResult.availability==='open');
  assert.ok(open>=0);
  assert.ok(matches.slice(0,open).every(p=>p.score>matches[open].score));
  const old=searchProfile(demo,{schoolId:camp.schoolId,year:'3',major:'cs'},'3학년 컴공');
  assert.equal(evaluate(camp,old,now).eligibility,'unknown');
  assert.equal(evaluate({...camp,schoolId:'other'},busan,now).eligibility,'unknown');
  assert.equal(evaluate(demo.programs.at(-1),{...busan,age:65,employment:'employed'},now).eligibility,'unknown');
  const grad={...busan,university:'일반대학원',semester:'박사과정'};
  assert.equal(evaluate(camp,grad,now).eligibility,'unknown');
  assert.equal(evaluate(demo.programs.find(p=>p.title.includes('멘토링장학금')),grad,now).eligibility,'unknown');
});

test('a saved public route re-evaluates a changed semester after reload',()=>{
  // Use a programme whose published eligibility actually distinguishes doctoral students.
  const work=demo.programs.find(p=>p.title==='국가근로장학금');
  const options={profile:busan,goal:{targets:[work.id]},now};
  const plan=planWelfareRoutes(demo,options);
  const saved=sanitizeJourney(demo,journeySnapshot(demo,plan,plan.routes[0],busan));
  assert.equal(saved.profile.semester,'3학기');
  const revised=replanWelfareRoute(demo,{...options,previous:saved,profile:{...busan,semester:'박사과정'}});
  assert.ok(revised.replan.changes.some(c=>c.code==='profile_changed'));
});
