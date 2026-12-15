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
