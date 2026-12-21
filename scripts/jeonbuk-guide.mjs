// Local, edition-specific adapter. Guide entries are leads for inquiries, never live applications.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {todayKST,welfareTopics} from '../lib/engine.js';
import {guideTopics} from './jeonbuk-topics.js';
import {prepare} from './directory-index.mjs';
import {safeLink} from './directory-quality.mjs';

const province='전북특별자치도',common='전북 공통';
const areas=['전주시','군산시','익산시','정읍시','남원시','김제시','완주군','진안군','무주군','장수군','임실군','순창군','고창군','부안군'];
const hash=data=>createHash('sha256').update(data).digest('hex');
const validDay=day=>/^\d{4}-\d\d-\d\d$/.test(day)&&Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day;
function matchKey(title,area){
  let key=title.normalize('NFKC').toLowerCase().replace(/[^가-힣a-z0-9]/g,'').replace(/^2026(?:년도?)?/,'');
  for(const prefix of [province,'전라북도','전북',area])if(key.startsWith(prefix))key=key.slice(prefix.length);
  key=key.replace(/(?:지원)?사업$/,'');
  return key.length>=5?area+'|'+key:null;
}
function relatedIndex(directory){
  const result=new Map();
  if(!directory||!validDay(directory.asOf))return result;
  for(const group of directory.groups)for(const r of group){
    if(r.province!==province||!r.source||!r.title)continue;
    const key=matchKey(r.title,r.district||common);
    if(!key)continue;
    const values=result.get(key)||[];
    // Never inherit an agency date, target, application link or documents.
    if(!values.some(v=>v.id===r.id))values.push({id:r.id,title:r.title,source:r.source,owner:r.owner,
      asOf:directory.asOf,period:typeof r.period==='string'?r.period:undefined,
      method:typeof r.method==='string'?r.method:undefined,link:safeLink(r.link)?r.link:undefined});
    result.set(key,values);
  }
  return result;
}
export function guideCatalog(policies,history,directory,day=todayKST()){
  const related=relatedIndex(directory),details=new Map(),past=new Map();
  for(const item of history){
    if(!item.rounds.length||past.has(item.guide_id)||item.rounds.some(r=>r.state!=='closed'||!validDay(r.start)||!validDay(r.end)||
      r.end<r.start||r.end>=day||!/^https:\/\/www\.jb2030\.or\.kr\/(?:policy\/p2|app\/a1)_pol_view\.html\?id=\d+(?:&offset=\d+)?$/.test(r.source)))throw Error('Invalid historical notice');
    past.set(item.guide_id,item.rounds.map(({start,end,source})=>({start,end,source})));
  }
  const rows=policies.map(p=>{
    const {id,title,area,category,page,pdf_page,fields,flags,target}=p;
    const topic=guideTopics.find(t=>t.name===category)?.id;
    if(!topic||!title?.trim()||!p.organization||!Number.isInteger(page)||page<1||pdf_page!==page+1||pdf_page>254||
      !/^jb26-p\d{3}-\d{2}$/.test(id)||Number(id.slice(6,9))!==page||details.has(id)||!Array.isArray(flags)||
      (area!==common&&!areas.includes(area))||p.source_id!=='jb-guide-2026'||p.publication!=='local_review_only'||
      p.application_status!=='unverified'||p.individual_eligibility!=='unverified'||p.apply_url)throw Error('Invalid guide entry');
    const benefit=p.benefit||fields.사업내용||fields.주요내용||'';
    const contact=flags.some(f=>f.includes('겹친 문의처'))?'':p.contact?.split('|').join(' · ');
    const candidates=related.get(matchKey(title,area))||[];
    const guide={area,category,topic,page,pdf_page,benefit,flags,candidates,past:past.get(id)||[]};
    const record={id,title,source:'2026 전북 청년정책 가이드북 '+page+'쪽',owner:p.organization,province,
      district:area===common?undefined:area,target,rule:fields.지원기준||fields.선발기준||fields.지원조건,
      method:fields.신청방법,docs:fields.신청서류,contact,guide};
    const available=['conditions','papers','method'].filter(k=>k==='conditions'?target||record.rule:k==='papers'?record.docs:record.method);
    const missing=['period','conditions','papers','method'].filter(k=>!available.includes(k));
    const group=[record];
    const prepared=prepare(group);
    prepared.steps.conditions=hash(JSON.stringify([prepared.steps.conditions,benefit,flags])).slice(0,20);
    details.set(id,{group,quality:{grade:'C',available,missing,reasons:['현재 모집 미확인']},...prepared});
    return {id,title,area,category,topic,target,benefit,owner:p.organization,keywords:p.topic,closedRounds:guide.past.length};
  });
  if(rows.length!==418||rows.filter(r=>r.area===common).length!==129||areas.some(a=>!rows.some(r=>r.area===a))||
     [...past.keys()].some(id=>!details.has(id)))throw Error('Incomplete 2026 guide');
  const groups=guideTopics.map(({id,name,count,terms})=>{
    if(rows.filter(r=>r.topic===id).length!==count)throw Error('Incomplete guide category');
    return {id,name,count,icon:welfareTopics.find(t=>t.id===id).icon,choices:terms.map(title=>({title}))};
  });
  const version=hash(JSON.stringify([...details])).slice(0,20);
  const meta={day,version,asOf:'2026-05-22',state:'ready',status:'ok',records:rows.length};
  const summary=JSON.stringify({...meta,groups,areas,rows});
  return (key,requested)=>{
    if(key==='health'||key==='version')return [200,JSON.stringify(meta)];
    if(key==='summary')return [200,summary];
    if(requested!==version)return [409,'{}'];
    return details.has(key)?[200,JSON.stringify(details.get(key))]:[404,'{}'];
  };
}

export function openGuide(root='output/pdf/jeonbuk-youth-2026',directoryRoot='.run'){
  const read=name=>JSON.parse(readFileSync(join(root,name)));
  const pdf=readFileSync(join(root,'source/jeonbuk-youth-2026.pdf'));
  if(hash(pdf)!=='208bee42e7c15b9a4ba1b31ccdecea0cdd73377ed246df01f85ab33e6bf7eb2c')throw Error('Wrong guide edition');
  let directory;
  try{directory=JSON.parse(readFileSync(join(directoryRoot,'directory.json')));}
  catch(error){if(error.code!=='ENOENT')throw error;}
  const lookup=guideCatalog(read('policies.json'),read('rounds.json'),directory);
  return {pdf,lookup};
}
