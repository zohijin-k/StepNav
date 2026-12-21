// Offline by default. Collection is opt-in and delegates all permission checks to the registered adapters.
import {parseArgs} from 'node:util';
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {publicCatalog} from './demo-release.mjs';
import {releaseHealth, compareCollection, retainPublicIds} from '../pipeline/release-check.mjs';
import {readJson, writeJson, atomicWrite, withState} from '../pipeline/state.mjs';
import {assertCatalog} from '../lib/catalog.js';

const {values:args}=parseArgs({options:{
  collect:{type:'string'},run:{type:'string'},date:{type:'string'},strict:{type:'boolean'}
}});
if (args.collect && (args.run || args.date)) throw Error('수집 시 날짜나 기존 실행 번호를 함께 지정할 수 없습니다.');
if (args.run!==undefined && !/^\d+$/.test(args.run)) throw Error('수집 실행 번호는 숫자만 허용합니다.');
const now=args.date ? new Date(args.date+'T00:00:00+09:00') : new Date();
const release=readJson('demo/release.json');
const catalog=publicCatalog(release,readJson('demo/approvals.json'));
assertCatalog(catalog,{publicDemo:true});
const report=releaseHealth(catalog,now);
if (args.date && args.date!==report.day) throw Error('유효한 YYYY-MM-DD 날짜를 지정하세요.');
const root='.run/release-check';
function script(name, arg){
  return execFileSync(process.execPath,['scripts/'+name+'.mjs',arg],{encoding:'utf8',timeout:300000});
}
function review(id){
  const dir='.run/demo-review/'+id;
  // Rebuild from the original evidence, never from an edited candidate list.
  script('demo-review-report',dir);
  const candidates=readJson(dir+'/candidates.json');
  const comparison=compareCollection(release,readJson(dir+'/run.json'),candidates,report.day);
  writeJson(dir+'/reconciled.json',retainPublicIds(comparison,candidates));
  return {...comparison,run:id};
}
await withState(root, async state=>{
  const gate=root+'/attempt.json';
  if (args.collect) {
    // Limit live runs even after a collector error. Offline checks remain available.
    const last=existsSync(gate)?readJson(gate):{};
    if (last.retryAt && Date.parse(last.retryAt)>Date.now()) throw Error('다음 수집 가능 시각 '+last.retryAt);
    writeJson(gate,{retryAt:new Date(Date.now()+86400000).toISOString()});
    const output=script('collect-demo-review',args.collect);
    const id=output.match(/^\.run\/demo-review\/(\d+) /m)?.[1];
    if(!id)throw Error('수집 결과 위치를 확인하세요.');
    report.collection=review(id);

  } else if (args.run) report.collection=review(args.run);
  const {day, counts:c, collection:batch}=report;
  if (batch) {
    const last=existsSync(gate)?readJson(gate):{};
    const collected=Math.max(...Object.values(batch.collected).map(v=>Date.parse(v)));
    const retryAt=collected+86400000;
    if (!last.retryAt || Date.parse(last.retryAt)<retryAt) writeJson(gate,{retryAt:new Date(retryAt).toISOString()});
    state.lastCompared=batch.run;
  }
  const lines=['# StepNav 공개 자료 점검 · '+day+' (한국 시간)','',
    '자료상 모집 기간 '+c.open+'건 · 14일 이내 종료 '+c.closing+'건 · 예정 '+c.upcoming+'건 · 마감 '+c.closed+'건 · 기간 미확인 '+c.unverified+'건',
    '마지막 검토 후 30일이 지난 자료 '+c.stale+'건. 실제 접수 여부는 기관 공고에서 확인하세요.','',
    ...report.after.map(x=>'- '+x.day+' 기준 자료상 모집 기간에 속하는 제도 '+x.open+'건')];
  if (batch){
    const same=batch.next.filter(r=>r.state==='unchanged');
    lines.push('', '수집 '+batch.total+'건 · 공개 내용 일치 '+same.length+'건 · 기존 ID 연결 '+same.filter(r=>r.idChanged).length+'건 · 검토할 신규 후보 '+batch.additional.length+'건');
  }
  lines.push('', '## 먼저 확인할 공고','');
  for (const p of report.programs) {
    const check=batch?.next.find(r=>r.id===p.id);
    if (!p.closing && !p.stale && !['closed','unverified'].includes(p.period) && (!check||check.state==='unchanged')) continue;
    const flag=p.period==='closed'?' · 종료':p.stale?' · 재검토 필요':'';
    const status=check && check.state!=='unchanged' ? ' · '+check.state+' '+(check.changed||[]).join(', ') : '';
    const period=p.period==='unverified'?'접수 기간 확인 필요':p.deadline||'기간 미확인';
    lines.push('- '+period+' · '+p.publisher+' · '+p.title+flag+status);
  }
  if(batch?.additional.length){
    lines.push('', '## 신규 후보 및 추가 회차','');
    for(const item of batch.additional)lines.push('- '+item.source+' '+item.row+'행 · '+item.state);
  }
  const dest=root+'/'+(batch?'comparison':args.date?'forecast':'health');
  writeJson(dest+'.json',report);
  atomicWrite(dest+'.md',lines.join('\n')+'\n');
  console.log(lines.join('\n'));
  console.log('검토 결과 저장 위치 '+dest+'.json');
  if(args.strict && (!c.open || c.stale || batch?.next.some(r=>r.state!=='unchanged')))process.exitCode=2;
});
