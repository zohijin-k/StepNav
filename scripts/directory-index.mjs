// Local only. A failed refresh never replaces the last complete in-memory generation.
import {readFileSync,statSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';

import {assess,rolling,safeLink,schedule,applicationRoute,automatic,contactOf} from './directory-quality.mjs';
import {groupTopics,destinationOptions,menuRows,needRows} from './directory-search.mjs';
import {metrics} from './directory-metrics.mjs';
import {todayKST,provinceCode} from '../lib/engine.js';

const hash=value=>createHash('sha256').update(value).digest('hex').slice(0,20);
const fields={
  period:['dates','period'], conditions:['age','target','rule','province','district'],
  papers:['docs','related'], method:['method','link','desk','contact']
};

export function prepare(group){
  const ids=group.map(r=>r.id);
  const steps=Object.fromEntries(Object.entries(fields).map(([step,keys])=>[step,
    hash(JSON.stringify(group.map(r=>[r.id,r.title,r.owner,...keys.filter(k=>k!=='contact'||r.contact).map(key=>r[key])]))) ]));
  return {ids,steps};
}

// Keep the full application text on the server. Hints are for ranking only.
function audienceOf(group){
  const target=[...new Set(group.flatMap(r=>[r.target||'',r.rule||'']))].join(' ').normalize('NFKC').replace(/\s/g,'');
  const hints=[];
  const evidence=group.flatMap(r=>[r.target,r.rule,r.method]).filter(Boolean).join('\n').normalize('NFKC');
  const compact=evidence.replace(/\s/g,'');
  if(/(?:미취업|미재직|무직)(?:상태인?|중인?)?(?:자|청년|여성|구직자)(?!제외|신청불가)/.test(compact)&&!/취업여부무관|미취업.{0,4}(?:또는|및)재직/.test(compact))hints.push('unemployed');
  for(const [code,pattern] of [['self-employed',/자영업자|개인사업자/],['employed',/(?<!미)취업자|재직자|직장인/],['unemployed',/미취업자|실업자/]]){
    if(evidence.split(/[\n.;]/).some(line=>new RegExp('(?:'+pattern.source+')(?:는|은|의경우)?(?:신청|지원|참여|대상에서)?(?:불가|제외|불가능)').test(line.replace(/\s/g,''))))hints.push('except:'+code);
  }
  if(/육아휴직|진폐장해|임업인|영구임대단지|남성근로자|여성근로자/.test(compact))hints.push('specific');
  const residents=new Set();
  for(const [,name] of evidence.matchAll(/(?:^|[\s,·(])([가-힣]{2,10}?)(?:에|내|에서)?\s*(?:거주|주민등록|주소를)/g)){
    const code=provinceCode(name)||provinceCode(name.replace(/도$/,''));
    if(code&&code!=='29+46')residents.add(code);
  }
  if(residents.size===1)hints.push('province:'+Array.from(residents)[0]);
  if(/(?:19|20)\d{2}년?\d{0,2}[.월]?.{0,12}출생|참전유공|결식우려|장애인체육|치매환자|거동불편|기초생활수급자|직계존속|기존대상자|중지신청|신규모집은종료|위탁가정|보호종료|퇴소아동|퇴소청소년|예술단체|경계선지능|국가유공자전용|장애학생|가정폭력피해|독거노인|군복무중|농업경영체|농업인대상|어업경영체|청소년부모|자녀를양육|중소기업대상|시설종사자|영농경력|경력단절여성|취업한청년|지원대상기업|법인사업자|농업법인|사업주대상|다문화가족만|한부모가정만|구직급여소정급여일수/.test(target)||
     group.some(r=>/공개경쟁\s*채용|수행기관\s*모집/.test(r.method)))hints.push('specific');
  const inclusion=target.split(/참여제한사항|지원제외대상|지원제외자|제외대상자|신청제한사항/)[0];
  if(/대학생|대학교재학|대학재학|대학\(원\)생|대학\(교\)재학|대학[1-6]학년|학[·ㆍ・]석박사재학생/.test(inclusion)&&
     !/대학생.{0,6}(제외|불가)|졸업생만/.test(target))hints.push('college');
  if(/대학생.{0,6}(제외|불가)|재학생.{0,12}(?:제외|불가)|재학중인자제외/.test(target))hints.push('exceptStudent');
  if(/무주택/.test(target))hints.push('noHome');
  if(/중위소득/.test(target))hints.push('income');
  if(/대학생[:：]?2학년이상|대학2학년이상/.test(inclusion))hints.push('secondYear');
  if(/대학2학년이상(?:을)?이수/.test(target))hints.push('twoYears');
  if(/졸업생만|졸업자만|졸업자에한/.test(target))hints.push('graduatesOnly');
  if(/노인|어르신|고령자|경로당/.test(target))hints.push('senior');
  if(/초등학생|중학생|고등학생|영유아|미취학|유아동|어린이집/.test(target))hints.push('child');
  if(/청년/.test(target))hints.push('young');
  if(/청소년/.test(target))hints.push('teen');
  if(/(?:휴학생|휴학중).{0,10}(?:제외|불가)/.test(target))hints.push('exceptLeave');
  if(/구직자|구직중/.test(inclusion))hints.push('seeker');
  if(/근로청년|재직기간|재직중인|재직자|근로중인|직장인전용/.test(inclusion)&&!/미취업|비재직|재직자제외/.test(inclusion))hints.push('worker');
  if(/미취업|미재직|무직자|실업자/.test(inclusion)&&!/미취업.{0,8}제외|취업여부무관|미취업.{0,4}(?:또는|및)재직/.test(inclusion))hints.push('unemployed');
  if(/전문대(?!학원)/.test(inclusion)&&!/4년제|일반대학|전문대학?제외/.test(inclusion))hints.push('junior');
  if(/4년제/.test(inclusion)&&!/전문대/.test(inclusion))hints.push('fourYear');
  if(/졸업(?:생|자|한자|필수)/.test(inclusion)&&!/재학생(?:및|또는|,|·)졸업|졸업(?:생|자)(?:및|또는|,|·)재학/.test(inclusion)){
    hints.push(/졸업여부무관|졸업.{0,10}예외/.test(inclusion)?'graduationException':'graduatesOnly');
  }
  const completed=inclusion.match(/([1-8])학기(?:이상)?(?:를)?이수/);
  if(completed)hints.push('completed:'+completed[1]);
  if(/전국민|전국누구나|지역제한없|거주지무관/.test(inclusion))hints.push('national');
  const cities=[...[...new Set(group.flatMap(r=>[r.target,r.rule]))].join(' ').matchAll(/(?:^|[\s,·(])([가-힣]{1,5}[시군구])(?:에|내)?\s*(?:거주|주민등록|주소를|주민인)/g)];
  const cityNames=[...new Set(cities.map(m=>m[1]).filter(d=>!/특별시|광역시|자치시|시군구|거주지구|전국/.test(d)))];
  if(cityNames.length===1)hints.push('resident:'+cityNames[0]);
  if(/(?:^|[,및])일반인$/.test(target)||/^[○◦\-•]*(?:전국민|모든국민|누구나|일반국민|시민누구나|도민누구나|국민누구나|대한민국국민)$/.test(target))hints.push('everyone');
  const ages=[...inclusion.matchAll(/(?<!\d)(?:만)?(\d{1,2})세?(?:[~∼\-]|이상[,~∼\-]?)만?(\d{1,2})세(미만)?/g)];
  if(ages.length===1){
    const [,lo,hi,under]=ages[0];
    const max=Number(hi)-(under?1:0);
    if(Number(lo)<=max)hints.push('range:'+Number(lo)+':'+max);
  }else if(!ages.length){
    const bounds=[...inclusion.matchAll(/(?<!\d)(\d{1,2})세(이상|이하|미만|초과)/g)];
    if(bounds.length===1){
      const [,age,op]=bounds[0];
      const n=Number(age);
      hints.push(['이상','초과'].includes(op)?'range:'+(n+(op==='초과'?1:0))+':120':
        'range:0:'+(n-(op==='미만'?1:0)));
    }
  }
  return hints.length?[...new Set(hints)]:undefined;
}

function build(buffer,day=todayKST()){
  const {asOf,groups}=JSON.parse(buffer);
  if(!/^\d{4}-\d\d-\d\d$/.test(asOf)||new Date(asOf).toISOString().slice(0,10)!==asOf||!groups.length)
    throw Error('invalid index');
  const version=hash(buffer), records=new Map(), sources=new Set();
  const districts=new Set(groups.flat().map(r=>r.district).filter(Boolean));
  const rows=groups.map(raw=>{
    const group=raw.map(r=>schedule(r,day));
    for(const r of group){
      if(!/^(gov|cen|loc|yth)-[\w-]+$/.test(r.id)||typeof r.title!=='string'||!r.title||records.has(r.id))
        throw Error('invalid identity');
      if(['owner','source','contact','period','target','docs','rule','method','desk','link','province','district']
        .some(key=>r[key]!=null&&typeof r[key]!=='string')||
        ['age','dates','related'].some(key=>r[key]!=null&&!Array.isArray(r[key]))||
        r.related?.some(pair=>!Array.isArray(pair)||pair.length!==2||pair.some(v=>typeof v!=='string')))
        throw Error('invalid evidence');
      r.contact=contactOf(r);
      sources.add(r.id.split('-')[0]);
      records.set(r.id,group);
    }
    const [{id,title,owner}]=group;
    const place=group.find(r=>r.province);
    const agency=owner?.match(/^(서울특별시|전남광주통합특별시|[가-힣]+(?:광역시|특별자치시|특별자치도|[남북]도)|경기도)(?:\s+([가-힣]{1,6}[시군구])(?=\s|$))?/);
    const province=place?.province||agency?.[1],district=place?.district||agency?.[2];
    const named=title.match(/[가-힣]{1,5}[시군구](?=\s|청년)/g)?.find(d=>districts.has(d));
    const {age}=group.find(r=>r.age)||{};
    const {dates}=group.find(r=>r.dates)||{};
    const continuous=group.some(rolling);
    const timed=group.some(r=>r.period&&!rolling(r)&&!r.dates&&/\d{1,2}\s*(?:월|[./-])\s*\d{1,2}/.test(r.period));
    return {id,title,owner,revision:hash(JSON.stringify(group)),named,dates,age,province,district,timed:timed||undefined,audience:audienceOf(group),rolling:continuous||undefined,linked:group.some(r=>safeLink(r.link)),
      multiple:group.some(r=>r.multiple)||undefined,contactable:group.some(r=>r.contact)||undefined,noForm:group.some(automatic)||undefined,ready:!group.some(automatic)&&group.some(applicationRoute)||undefined};
  });
  if(sources.size!==4)throw Error('incomplete directory');
  let cached;
  function index(day,state,part='index',timing={}){
    if(cached?.day!==day||cached.state!==state){
      const summary=rows.map(row=>({...row,grade:assess(records.get(row.id),day).grade,paused:state!=='ready'||undefined}));
      const groups=groupTopics(summary.filter(r=>!r.dates||r.dates[1]>=day)).map(g=>({
        id:g.id,name:g.name,icon:g.icon,count:g.items.length,choices:destinationOptions(g).map(title=>({title}))
      }));
      cached={day,state,summary,groups,pools:new Map()};
    }
    const meta={asOf,version,state,day,...timing};
    if(part==='metrics'){
      cached.metrics??=metrics(cached.summary,records,day);
      return cached.metrics;
    }
    if(part==='summary')return JSON.stringify({...meta,groups:cached.groups});
    if(part==='index')return Buffer.from(JSON.stringify({...meta,rows:cached.summary}));
    const match=part.match(/^page-([a-z]+)-(\d{1,3})-(\d{1,5})$/);
    if(!match)return null;
    const [,topic,mask,offset]=match, start=Number(offset), size=800;
    const poolKey=topic+'-'+mask;
    let pool=cached.pools.get(poolKey);
    if(!pool){
      pool=topic==='all'&&mask==='0'?cached.summary:topic==='need'?needRows(cached.summary,Number(mask)):menuRows(cached.summary,topic,Number(mask));
      if(!pool)return null;
      if(cached.pools.size>=32)cached.pools.delete(cached.pools.keys().next().value);
      cached.pools.set(poolKey,pool);
    }
    if(start>pool.length||start%size)return null;
    return JSON.stringify({...meta,total:pool.length,rows:pool.slice(start,start+size)});
  }
  return {version,asOf,records,index,day,buffer};
}

export function sampleMetrics(data){
  const current=build(Buffer.from(JSON.stringify(data)));
  return current.index(current.day,'ready','metrics');
}

export function openDirectory(root='.run'){
  const path=join(root,'directory.json'), status=join(root,'directory-store/status.json');
  let last, current, broken=false;
  function reload(){
    try{
      const stat=statSync(path);
      const stamp=[stat.ino,stat.mtimeMs,stat.size].join(':');
      if(stamp!==last||!current){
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
  return (key,requested)=>{
    try{reload();}
    catch{return [503,JSON.stringify({state:'unavailable',status:'degraded'})];}
    const day=todayKST();
    if(current.day!==day)current=build(current.buffer,day);
    const {asOf,version,records,index}=current;
    let state='ready',lastSuccess,retryAt;
    try{
      const lastRun=JSON.parse(readFileSync(status));
      lastSuccess=lastRun.lastSuccess||(lastRun.state==='ready'?lastRun.at:undefined);
      retryAt=lastRun.retryAt;
      if(!retryAt&&lastRun.state==='failed'&&Number.isFinite(Date.parse(lastRun.at)))retryAt=new Date(Date.parse(lastRun.at)+1800000).toISOString();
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
    const validTime=value=>typeof value==='string'&&Number.isFinite(Date.parse(value));
    const timing={
      lastSuccess:!broken&&validTime(lastSuccess)&&lastSuccess.slice(0,10)===asOf?lastSuccess:undefined,
      retryAt:validTime(retryAt)?retryAt:undefined
    };
    if(key==='metrics')return [200,{asOf,day,state,scheduler,version,...timing,...index(day,state,'metrics')}];
    if(key==='health'||key==='version'){
      return [key==='health'&&!ok?503:200,JSON.stringify({version,asOf,state,day,...timing,scheduler,status:ok?'ok':'degraded',records:records.size})];
    }
    if(key==='index'||key==='summary')return [200,index(day,state,key,timing)];
    if(requested!==version)return [409,'{}'];
    if(key.startsWith('page-')){
      const page=index(day,state,key,timing);
      return page?[200,page]:[400,'{}'];
    }
    const group=records.get(key);
    return group?[200,JSON.stringify({
      group:group.map(r=>r.link&&!safeLink(r.link)?{...r,link:undefined}:r),
      quality:assess(group,day,state),...prepare(group)
    })]:[404,'{}'];
  };
}
