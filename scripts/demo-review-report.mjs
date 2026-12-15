// Offline review only. No browser request to any source, and no approval or release file.
import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {atomicWrite, readJson, readOriginal, writeJson} from '../pipeline/state.mjs';
import {validateFacts} from './demo-release.mjs';
import {sources} from '../demo/rights.mjs';
import {csvRows, decodeCsv} from '../pipeline/portal.mjs';
import {applicationStatus, koreaDay, nationwide} from '../pipeline/demo-review.mjs';

const root = process.argv[2];
if (!/^\.run\/demo-review\/\d+$/.test(root)) throw Error('Specify a local .run/demo-review/<run> folder');
const run = readJson(join(root,'run.json'));
const {S01,S04} = run;
const day = koreaDay(S01.collectedAt);
const raw = readOriginal(join(root,'S01'),S01.hash);
const [header,...rows] = csvRows(decodeCsv(raw));
const check = nationwide(raw);
assert.equal(check.records.length,S01.candidates);
assert.equal(rows.length,S01.rowCount);
assert.deepEqual(check.failures,S01.failures);
const candidates = [];
for (const code of ['S01','S04']) {
  const {proposals,observations,runs} = readJson(join(root,code,'state.json'));
  assert.equal(runs[0].provenance,'live');
  assert.equal(run[code].status,'success');
  assert.equal(proposals.length,run[code].candidates);
  for (const [i,p] of proposals.entries()) {
    assert(!p.decision);
    const obs = observations.find(o=>o.id===p.observationId);
    assert.equal(obs.sourceUrl,sources[code].url);
    assert.equal(obs.collectedAt,run[code].collectedAt);
    assert.equal(obs.responseHash ?? obs.rawHash,run[code].hash);
    const csv = p.details.csv;
    if (csv) {
      assert.deepEqual(check.records[i].fields,p.fields);
      assert.deepEqual(check.records[i].details.csv,csv);
    } else {
      const evidence = JSON.parse(readOriginal(join(root,code),obs.rawHash));
      assert.deepEqual(evidence.fields,p.fields);
    }
    let needsRedaction = false;
    try { validateFacts(p.fields); }
    catch { needsRedaction = true; }
    candidates.push({code,needsRedaction,number:csv?.numbers[0] ?? 1,id:p.id,programId:p.programId,fields:p.fields,rights:sources[code],sourceHash:run[code].hash,
      status:applicationStatus(p.fields,day),eligibility:'추가 확인',source:obs.sourceUrl,
      collectedAt:obs.collectedAt,details:p.details});
  }
}
assert.equal(S04.candidates,1);
const counts = labels => Object.fromEntries(Object.entries(Object.groupBy(labels,x=>x))
  .sort((a,b)=>b[1].length-a[1].length).map(([k,v])=>[k,v.length]));
const summary = {day, ...run, total:candidates.length, blocked:candidates.filter(p=>p.needsRedaction).length, status:{'모집 중':0,'예정':0,'마감':0,'미확인':0,
  ...counts(candidates.filter(p=>p.code==='S01').map(p=>p.status))}};
assert.equal(check.records.reduce((n,r)=>n+r.details.csv.numbers.length,0)+check.failures.length,S01.rowCount);
const groups = {
  대학구분:['4년제(5~6년제포함)','전문대(2~3년제)','기술대학','원격대학','일반대학원','전문대학원','학점은행제 대학','해외대학','특정대학','제한없음','해당없음'],
  학년구분:['대학신입생',...Array.from({length:6},(_,i)=>'대학'+(i+2)+'학기'),'대학8학기이상','석사신입생(1학기)','석사2학기이상','박사과정','연령제한','제한없음','해당없음']
};
for (const [key,labels] of Object.entries(groups)) {
  const column = header.indexOf(key);
  const values = check.records.map(r=>rows[r.details.csv.numbers[0]-1][column].trim() || 'Unknown');
  const parts = values.flatMap(value=>{
    const found = labels.filter(label=>value.includes(label));
    return found.reduce((v,k)=>v.replace(k,''),value) ? ['Unknown'] : found;
  });
  summary[key] = {labels:counts(parts),combinations:counts(values)};
}
writeJson(join(root,'summary.json'),summary);
writeJson(join(root,'candidates.json'),candidates);
const template = readFileSync(new URL('./demo-review.html',import.meta.url),'utf8');
atomicWrite(join(root,'review.html'),template.replace('<!--DATA-->',()=>JSON.stringify({summary,candidates,header,rows}).replaceAll('<','\\u003c')));
console.log(day,summary.status,summary.대학구분.labels,summary.학년구분.labels,summary.total);
