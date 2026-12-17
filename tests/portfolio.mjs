import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {readJson} from '../pipeline/state.mjs';
import {YOUTH_API} from '../pipeline/youth.mjs';
import {externalUseFor,publicEdition} from '../pipeline/editions.mjs';
import {localSelection,portfolio,projectProgram} from '../pipeline/portfolio.mjs';
import {optionsFor,priority,destinations} from '../lib/portfolio.js';

const root = resolve(process.env.STEPNAV_CAPTURE_ROOT || '..');
const approval = readJson('.run/portfolio-approval.json');
const {policies} = readJson(join(root,'data/pipeline/sources.json'));
const review = readJson(join(root,'tmp/catalog-followup/review-final/catalog.json'));
const {programs} = portfolio(root,approval);
const byId = id => programs.find(p => p.id === id);
const snapshot = {catalog:approval.catalogSha256,archive:approval.archiveSha256};

test('보관한 API 원본과 검토판에서 승인된 네 정책의 사실·링크만 투영한다', () => {
  assert.equal(programs.length,4);
  assert.deepEqual(programs.map(p => p.notice.split('/').at(-1)),approval.approved);
  for (const p of programs) {
    const original = review.programs.find(item => item.id === p.id);
    assert.equal(original.source,YOUTH_API);
    for (const name of ['eligibility','benefit','apply','checkedAt','schedule','title']) assert.equal(p[name],original[name]);
    assert.equal(p.checkedAt,'2026-12-07');
  }
  assert.deepEqual(destinations(programs,'통학비 절감'),['rail']);
  assert.deepEqual(destinations(programs,'취업 준비 지원'),['work']);
  assert.deepEqual(destinations(programs,'전입장려금'),['move']);
  assert.deepEqual(['rail','work','move'].map(goal => optionsFor(programs,goal,{}).length),[1,1,2]);
});

test('전입 기한·재학·거주지에 따라 안내가 달라지고 자격을 확정하지 않는다', () => {
  const student = byId('iksan-student-relocation-aid');
  const household = byId('iksan-household-relocation-aid');
  for (const [elapsed,expected] of [['',['check','check']],['early',['now','wait']],['half',['now','now']],
    ['over-year',['check','now']],['later',['check','check']]]) {
    const profile = {residence:'52140',enrollment:'enrolled',elapsed};
    assert.deepEqual([student,household].map(p => priority(p,profile).key),expected);
    for (const enrollment of ['leave','graduate','']) assert.equal(priority(student,{...profile,enrollment}).key,'check');
    assert.equal(priority(household,{...profile,residence:'52110'}).key,'check');
  }
});

test('외부 이용 기록은 공개 발행 승인이 아니며 기존 공개판은 검토판을 거부한다', () => {
  assert.equal(externalUseFor(policies,YOUTH_API).publicationPending,true);
  assert.throws(() => publicEdition(review,policies),/staging/);
  const baseline = publicEdition(readJson(join(root,'data/catalog.json')),policies);
  assert.equal(baseline.included.length,1);
  assert.ok(baseline.catalog.programs.every(p => !byId(p.id)));
});

test('승인 범위·원본·검토판·이용 권한·공식 링크 변조를 차단한다', () => {
  for (const patch of [{approved:[]},{scope:'public'},{catalogSha256:'changed'},{archiveSha256:'changed'}]) {
    assert.throws(() => localSelection({...approval,...patch},snapshot,policies));
  }
  assert.throws(() => localSelection(approval,snapshot,{}),/이용 권한/);
  const p = review.programs.find(p => p.id === programs[0].id);
  const ledger = readJson(join(root,'tmp/catalog-followup/review-final/review-ledger.json'));
  const row = ledger.rows.find(item => item.candidateId === p.id);
  for (const patch of [{source:'https://www.jbnu.ac.kr'},{synthetic:true},{eligibility:'Unknown'},
    {apply:'https://www.iksan.go.kr/'},{apply:'https://invalid.example/'}]) {
    assert.throws(() => projectProgram({...p,...patch},row));
  }
  assert.throws(() => projectProgram(p,{...row,applicationPath:'Unknown'}));
});

test('승인 기록 누락·빈 승인·수집본 누락은 가상 대체 없이 이전 산출물도 차단한다', t => {
  const cwd = mkdtempSync(join(tmpdir(),'stepnav-portfolio-'));
  t.after(() => rmSync(cwd,{recursive:true,force:true}));
  mkdirSync(join(cwd,'.run'));
  for (const [grant,captures,reason] of [[null,root,/승인 기록/],[{...approval,approved:[]},root,/승인 0건/],[approval,cwd,/입력 누락/]]) {
    const out = join(cwd,'dist/portfolio');
    mkdirSync(out,{recursive:true});
    writeFileSync(join(out,'old.json'),'{}');
    if (grant) writeFileSync(join(cwd,'.run/portfolio-approval.json'),JSON.stringify(grant));
    const result = spawnSync(process.execPath,[resolve('scripts/build-portfolio.mjs')],{cwd,encoding:'utf8',env:{STEPNAV_CAPTURE_ROOT:captures}});
    assert.equal(result.status,1);
    assert.match(result.stderr,reason);
    assert.ok(!existsSync(out));
  }
});

test('배포 파일 목록과 공개 필드를 전수 대조하고 미승인 정책·운영 기록을 제외한다', () => {
  const out = 'dist/portfolio';
  assert.deepEqual(readdirSync(out,{recursive:true}).sort(),
    ['app.js','favicon.svg','index.html','lib','lib/engine.js','lib/navigation.js','lib/portfolio.js','policies.json','style.css']);
  const bundle = readFileSync(out+'/policies.json','utf8');
  assert.deepEqual(JSON.parse(bundle),{dataset:'local-portfolio',programs});
  for (const p of programs) assert.deepEqual(Object.keys(p).sort(),
    ['apply','benefit','checkedAt','eligibility','goal','id','notice','procedure','publisher','schedule','source','title']);
  for (const p of review.programs.filter(p => !byId(p.id))) assert.ok(!bundle.includes('"'+p.id+'"'));
  assert.doesNotMatch(bundle,/reviewedBy|approvedBy|releaseApproved|apiKey|\.ac\.kr|korea\.kr|demo\.invalid|Unknown|staging|rawHash|가상/iu);
});
