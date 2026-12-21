import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {todayKST} from '../lib/engine.js';
import {openDirectory} from '../scripts/directory-index.mjs';
import {labHandler} from '../scripts/lab/server.mjs';
import {dashboard} from '../scripts/directory-metrics.mjs';

function setup(t){
  const root=mkdtempSync(join(tmpdir(),'stepnav-lab-'));
  t.after(()=>rmSync(root,{force:true,recursive:true}));
  const dir=join(root,'directory-store');
  mkdirSync(dir);
  const item=(code,n=1)=>({id:code+'-'+n,title:'PRIVATE_TITLE',owner:'PRIVATE_OWNER',source:'모의기관'});
  const groups=[[{...item('gov'),period:'상시',method:'센터 방문 접수',contact:'PRIVATE_PHONE'},item('loc')],
    [{...item('yth'),dates:['2020-01-01','2020-01-02']}],[item('cen')]];
  writeFileSync(join(root,'directory.json'),JSON.stringify({asOf:todayKST(),groups}));
  const lookup=openDirectory(root);
  const version=JSON.parse(lookup('health')[1]).version;
  return {root,dir,lookup,version};
}
test('dashboard computes active groups and independent raw fields without exposing private content',t=>{
  const {lookup,root,dir,version}=setup(t);
  const at=new Date().toISOString();
  writeFileSync(join(dir,'runs.json'),JSON.stringify([{at,state:'failed',mode:'api',source:'gov',error:'PRIVATE_KEY',
    attempts:{gov:false,yth:'PRIVATE_KEY',other:true}}]));
  const d=dashboard(lookup,root);
  assert.deepEqual([d.raw,d.pairs,d.groups.count,d.groups.active,d.groups.closed],[4,1,3,2,1]);
  assert.equal(d.groups.coverage.contact,1);
  assert.equal(d.sources.loc.coverage.method,0);
  assert.equal(d.sources.gov.coverage.method,1);
  assert.equal(d.sources.yth.active,0);
  assert.deepEqual(d.runs[0].attempts,{gov:false,loc:null,yth:null,cen:null});
  assert.doesNotMatch(JSON.stringify(d),new RegExp('PRIVATE|gov-1|loc-1|'+version));
  writeFileSync(join(dir,'status.json'),JSON.stringify({at,state:'failed',source:'gov'}));
  const degraded=dashboard(lookup,root);
  assert.equal(degraded.state,'failed');
  assert.deepEqual(degraded.groups,d.groups);
});
test('a pending candidate never replaces current statistics and a damaged history stays optional',t=>{
  const {lookup,dir,root,version}=setup(t);
  const sources=Object.fromEntries(['gov','loc','yth','cen'].map(k=>[k,
    {changed:{PRIVATE_ID:['title']},new:[],missing:['PRIVATE_ID'],fields:{title:1,secret:'PRIVATE'}}]));
  const put=(name,data)=>writeFileSync(join(dir,name),JSON.stringify(data));
  put('diff-'+version+'.json',{sources,previous:'0'.repeat(20),version});
  put('status.json',{state:'review',at:new Date().toISOString()});
  put('review.json',{previous:version,sources});
  const d=dashboard(lookup,root);
  assert.equal(d.history[0].current,true);
  assert.equal(d.pending.gov.missing,1);
  assert.doesNotMatch(JSON.stringify(d),/PRIVATE/);
  put('review.json',{previous:'old',sources});
  writeFileSync(join(dir,'runs.json'),'broken');
  assert.equal(dashboard(lookup,root).pending,null);
  assert.equal(dashboard(openDirectory(join(root,'absent')),join(root,'absent')).state,'unavailable');
});
test('offline lab uses actual parser, grouping, review and rollback paths',async()=>{
  const handle=labHandler();
  const [status,json]=await handle('/lab-api/stats');
  assert.equal(status,200);
  const d=JSON.parse(json);
  assert.equal(d.example,true);
  assert.deepEqual([d.raw,d.groups.count,d.groups.active],[15,13,12]);
  assert.ok(d.runs.some(r=>r.state==='review')&&d.runs.some(r=>r.state==='rolled-back'));
  assert.deepEqual(d.runs.find(r=>r.state==='failed').attempts,{gov:true,loc:null,yth:true,cen:false});
  assert.equal(d.trace.group[0].related.length,1);
  assert.equal((await handle('/lab-api/crawl/other'))[0],404);
});
test('offline crawler deduplicates, compares KST deadlines and never reads past robots denial',async()=>{
  const handle=labHandler();
  const read=async scenario=>JSON.parse((await handle('/lab-api/crawl/'+scenario))[1]);
  const d=await read('deadline');
  assert.deepEqual([d.links,d.distinct,d.detailRequests],[5,4,2]);
  assert.equal(d.deltas.deadline.after,'2026-12-31T18:00:00+09:00');
  assert.equal((await read('unknown')).after.fields.deadline,'Unknown');
  const denied=await read('denied');
  assert.deepEqual([denied.block,denied.detailRequests],['robots',0]);
  assert.equal((await read('outage')).block,'503');
});
