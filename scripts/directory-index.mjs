// Local only. A failed refresh never replaces the last complete in-memory generation.
import {readFileSync,statSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';

import {assess,rolling,safeLink} from './directory-quality.mjs';
import {todayKST} from '../lib/engine.js';

const hash=value=>createHash('sha256').update(value).digest('hex').slice(0,20);
const fields={
  period:['dates','period'], conditions:['age','target','rule'],
  papers:['docs','related'], method:['method','link','desk']
};

export function prepare(group){
  const ids=group.map(r=>r.id);
  const steps=Object.fromEntries(Object.entries(fields).map(([step,keys])=>[step,
    hash(JSON.stringify(group.map(r=>[r.id,r.title,r.owner,...keys.map(key=>r[key])]))) ]));
  return {ids,steps};
}

function build(buffer){
  const {asOf,groups}=JSON.parse(buffer);
  if(!/^\d{4}-\d\d-\d\d$/.test(asOf)||new Date(asOf).toISOString().slice(0,10)!==asOf||!groups.length)
    throw Error('invalid index');
  const version=hash(buffer), records=new Map(), sources=new Set();
  const rows=groups.map(group=>{
    for(const r of group){
      if(!/^(gov|cen|loc|yth)-[\w-]+$/.test(r.id)||typeof r.title!=='string'||!r.title||records.has(r.id))
        throw Error('invalid identity');
      if(['owner','source','period','target','docs','rule','method','desk','link','province','district']
        .some(key=>r[key]!=null&&typeof r[key]!=='string')||
        ['age','dates','related'].some(key=>r[key]!=null&&!Array.isArray(r[key]))||
        r.related?.some(pair=>!Array.isArray(pair)||pair.length!==2||pair.some(v=>typeof v!=='string')))
        throw Error('invalid evidence');
      sources.add(r.id.split('-')[0]);
      records.set(r.id,group);
    }
    const [{id,title,owner}]=group;
    const {province,district}=group.find(r=>r.province)||{};
    const {age}=group.find(r=>r.age)||{};
    const {dates}=group.find(r=>r.dates)||{};
    const continuous=group.some(rolling);
    return {id,title,owner,dates,age,province,district,rolling:continuous||undefined,linked:group.some(r=>safeLink(r.link)),
      // Only the title informs sorting. Do not ship full descriptions in the list.
      ready:group.some(r=>r.method||r.link||r.desk)||undefined};
  });
  if(sources.size!==4)throw Error('incomplete directory');
  let cached;
  function index(day,state){
    if(cached?.day!==day||cached.state!==state){
      const summary=rows.map(row=>({...row,grade:assess(records.get(row.id),day,state).grade}));
      cached={day,state,body:Buffer.from(JSON.stringify({asOf,version,state,day,rows:summary}))};
    }
    return cached.body;
  }
  return {version,asOf,records,index};
}

export function openDirectory(root='.run'){
  const path=join(root,'directory.json'), status=join(root,'directory-store/status.json');
  let last, current, broken=false;
  function reload(){
    try{
      const stat=statSync(path);
      const stamp=[stat.ino,stat.mtimeMs,stat.size].join(':');
      if(stamp!==last){
        last=stamp;
        current=build(readFileSync(path));
        broken=false;
      }
    }catch{
      broken=true;
      if(!current){
        const folder=join(root,'directory-store');
        const backups=readdirSync(folder).filter(f=>/^backup-[a-f0-9]{20}\.json$/.test(f))
          .sort((a,b)=>statSync(join(folder,b)).mtimeMs-statSync(join(folder,a)).mtimeMs);
        for(const name of backups){
          try{
            const body=readFileSync(join(folder,name));
            if(name!=='backup-'+hash(body)+'.json')continue;
            current=build(body);
            break;
          }catch{continue;}
        }
      }
    }
    if(!current)throw Error('No complete agency directory');
  }
  reload();
  return (key,requested)=>{
    reload();
    const {asOf,version,records,index}=current;
    const day=todayKST();
    let state='ready';
    try{
      const lastRun=JSON.parse(readFileSync(status));
      state=lastRun.version&&lastRun.version!==version?'failed':lastRun.state;
    }
    catch(error){if(error.code!=='ENOENT')state='failed';}
    const age=Date.now()-Date.parse(asOf+'T00:00:00+09:00');
    if(broken||!['ready','failed','review','rolled-back','rejected'].includes(state))state='failed';
    else if(age>=3*86400000||age<0)state='stale';
    let scheduler='unknown';
    try{
      const pulse=JSON.parse(readFileSync(join(root,'directory-store/heartbeat.json')));
      const elapsed=Date.now()-Date.parse(pulse.at);
      scheduler=elapsed>=0&&elapsed<45*60000&&['watch','due'].includes(pulse.mode)?pulse.mode:'late';
    }catch(error){if(error.code!=='ENOENT')scheduler='late';}
    if(scheduler==='late'&&state==='ready')state='failed';
    const ok=state==='ready';
    if(key==='health'||key==='version'){
      return [key==='health'&&!ok?503:200,JSON.stringify({version,asOf,state,day,scheduler,status:ok?'ok':'degraded',records:records.size})];
    }
    if(key==='index')return [200,index(day,state)];
    if(requested!==version)return [409,'{}'];
    const group=records.get(key);
    return group?[200,JSON.stringify({
      group:group.map(r=>r.link&&!safeLink(r.link)?{...r,link:undefined}:r),
      quality:assess(group,day,state),...prepare(group)
    })]:[404,'{}'];
  };
}
