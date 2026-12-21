import {readFileSync,readdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {assess,safeLink} from './directory-quality.mjs';

const codes=['gov','loc','yth','cen'];
const byCode=fn=>Object.fromEntries(codes.map(key=>[key,fn(key)]));
const blank=()=>({count:0,active:0,closed:0,open:0,future:0,rolling:0,unknown:0,
  grades:{A:0,B:0,C:0,'보류':0},coverage:{period:0,conditions:0,papers:0,method:0,link:0,contact:0,related:0},auto:0});
function add(stats,group,day){
  stats.count++;
  const dates=group.find(r=>r.dates)?.dates;
  if(dates?.[1]<day){stats.closed++;return;}
  stats.active++;
  const {available,grade,noForm}=assess(group,day);
  stats.grades[grade]++;
  stats[dates?dates[0]>day?'future':'open':available.includes('period')?'rolling':'unknown']++;
  for(const key of available)stats.coverage[key]++;
  if(noForm)stats.auto++;
  if(group.some(r=>safeLink(r.link)))stats.coverage.link++;
  if(group.some(r=>r.contact))stats.coverage.contact++;
  if(group.some(r=>r.related?.length))stats.coverage.related++;
}
// Evaluate groups and individual records separately. Never credit one agency with another's fields.
export function metrics(rows,records,day){
  const groups=blank(),sources=byCode(blank);
  let pairs=0;
  for(const row of rows){
    const group=records.get(row.id);
    add(groups,group,day);
    if(group.length>1)pairs++;
    for(const item of group)add(sources[item.id.split('-')[0]],[item],day);
  }
  return {groups,sources,pairs,raw:records.size};
}
const time=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():null;
const states=['ready','failed','review','rejected','rolled-back'];
const optional=(path,fallback)=>{try{return JSON.parse(readFileSync(path));}catch{return fallback;}};
const fieldNames=['owner','title','period','method','target','docs','age','link','dates','province','district','contact','desk','rule','related','source'];
export function counts(report){
  if(!report?.sources)return null;
  const changes={};
  for(const code of codes){
    const entry=report.sources[code];
    if(!entry||!Array.isArray(entry.new)||!Array.isArray(entry.missing)||!entry.changed||typeof entry.changed!=='object')return null;
    const fields=Object.fromEntries(fieldNames.filter(k=>Number.isSafeInteger(entry.fields?.[k])&&entry.fields[k]>0).map(k=>[k,entry.fields[k]]));
    changes[code]={added:entry.new.length,missing:entry.missing.length,changed:Object.keys(entry.changed).length,fields};
  }
  return changes;
}
export function event(row){
  if(!states.includes(row?.state)||!time(row.at))return null;
  const source=[...codes,'civil','index'].includes(row.source)?row.source:null;
  const mode=['api','snapshot','approval','rollback','local','demo'].includes(row.mode)?row.mode:null;
  return {at:time(row.at),state:row.state,source,mode,
    elapsedMs:Number.isSafeInteger(row.elapsedMs)&&row.elapsedMs>=0?row.elapsedMs:null,
    attempts:byCode(key=>typeof row.attempts?.[key]==='boolean'?row.attempts[key]:null)};
}
export function dashboard(lookup,root,example=false){
  const [status,meta]=lookup('metrics');
  const dir=join(root,'directory-store');
  const log=optional(join(dir,'runs.json'),[]);
  const runs=Array.isArray(log)?log.slice(0,50).map(event).filter(Boolean):[];
  const latest=event(optional(join(dir,'status.json'),null));
  if(latest&&(!runs.length||latest.at>runs[0].at))runs.unshift(latest);
  let files=[];
  try{files=readdirSync(dir);}catch{/* History is optional. */}
  const history=files.filter(f=>/^diff-[a-f0-9]{20}\.json$/.test(f)).map(file=>{
    try{
      const path=join(dir,file);
      const report=optional(path,null);
      if(report?.version!==file.slice(5,-5)||!report.previous||report.previous===report.version)return null;
      const changes=counts(report);
      return changes&&{at:statSync(path).mtime.toISOString(),current:meta?.version===report.version,rollback:!!report.rollback,changes};
    }catch{return null;}
  }).filter(Boolean).sort((a,b)=>b.at.localeCompare(a.at)).slice(0,8);
  const review=optional(join(dir,'review.json'),null);
  const pending=meta?.state==='review'&&review?.previous===meta.version?counts(review):null;
  const info={example,runs:runs.slice(0,50),history,pending,backups:files.filter(f=>/^backup-[a-f0-9]{20}\.json$/.test(f)).length};
  if(status!==200)return {...info,state:'unavailable'};
  const {groups,sources,pairs,raw,asOf,day,state,scheduler,lastSuccess,retryAt}=meta;
  return {...info,groups,sources,pairs,raw,asOf,day,state,scheduler,lastSuccess:time(lastSuccess),retryAt:time(retryAt)};
}
