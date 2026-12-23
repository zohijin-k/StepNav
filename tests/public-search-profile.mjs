import assert from 'node:assert/strict';
import test from 'node:test';
import {closingSoon} from '../lib/discovery.js';
import {formatBirthday, studentProfile, storedStudentProfile} from '../lib/student-profile.js';
import {restoreAgencyRecords} from '../lib/agency-records.js';
import {planStop} from '../lib/ui/route-plan.js';

test('마감 임박 필터는 오늘부터 14일까지 열려 있는 항목을 기한순으로 정렬한다',()=>{
  const item=(days,eligibility='eligible',availability='open')=>({
    eligibilityResult:{deadline:{days},eligibility,availability}
  });
  const input=[item(14),item(15),item(null),item(0,'unknown'),item(1,'ineligible'),item(1,'eligible','closed')];
  assert.deepEqual(closingSoon(input),[input[3],input[0]]);
});

test('지역 정보가 불분명하면 임의로 주소를 채우지 않고 기존 값을 보존한다',()=>{
  const profile=studentProfile({residence:'outside'},true);
  assert.equal(profile.province,'');
  assert.equal(profile.residence,'outside');
  assert.equal(storedStudentProfile(profile,{province:'이전 표기'}).province,'이전 표기');
  assert.equal(profile.province,'');
  assert.equal(formatBirthday('２００２-０５-０９'),'2002.05.09');
  assert.equal(formatBirthday('2002.05.09X'),'2002.05.09X');
});

test('기관 기록 복원은 지역과 전국 ID를 구분하고 중복과 미래 제출일을 거른다',()=>{
  const steps=Object.fromEntries(['period','conditions','papers','method'].map(k=>[k,'a'.repeat(20)]));
  const row={id:'gov-test',title:'지원',steps,done:['papers','other'],submittedAt:'2026-12-24'};
  const local={...row,id:'jb26-p001-01'};
  const rows=[local,row,{...row,title:'중복'}];
  const options={regional:false,today:'2026-12-23'};
  const restored=restoreAgencyRecords(rows,options);
  assert.equal(restored.length,1);
  assert.equal(restored[0].title,'지원');
  assert.equal(restored[0].submittedAt,undefined);
  assert.deepEqual(restored[0].done,['papers']);
  assert.deepEqual(restoreAgencyRecords(rows,{...options,regional:true}).map(r=>r.id),[local.id]);
});

test('신청 경로는 다음 행동과 누락 서류 안내를 표시하고 입력 문구를 이스케이프한다',()=>{
  const stop={programId:'a',order:1,title:'<지원>',documents:{items:[]},deadline:{days:null,label:'미정'},
    progress:{confirmed:0,total:1,nextStepTitle:'확인'},status:'check',steps:1,reasons:[],warnings:[]};
  const html=planStop(stop,{position:{current:'a'}},true,'전국','시연 안내에서 확인');
  assert.match(html,/aria-current="step"/);
  assert.match(html,/&lt;지원&gt;/);
  assert.match(html,/시연 안내에서 확인/);
});
