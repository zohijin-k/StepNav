import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {provinces} from '../lib/engine.js';
import {schedule,assess,isYouthPolicy} from './directory-quality.mjs';

const digest=text=>createHash('sha256').update(text).digest('hex');
const approved='d29b0fff3054bcab547be0db08ddaf1ea6559cab522249fa691d9e5ebde1299b';
const idPattern=/^(?:gov-[A-Za-z0-9]{6,22}|(?:cen|loc)-WLF\d{8}|yth-\d{20})$/;
const sources={gov:'정부24',cen:'복지로 중앙',loc:'복지로 지역',yth:'온통청년'};
const unsafe=/[<>@\\\u0000-\u001f]|https?:|www\.|[a-z0-9-]+\.(?:com|net|org|kr)\b|(?:\d[\s.()/~-]*){9,}|0[1-6]\d?[-. ]\d{3,4}[-. ]\d{4}|\d{3,4}[-. ]\d{4}|주무관|담당관|팀장|과장|담당\s*[:：]|담당자|연락처|계좌번호|서비스키|api[_-]?key|jbnu|전북대/i;
function clean(value,limit){
  if(typeof value!=='string')return '';
  const text=value.normalize('NFKC').trim().replace(/\s+/g,' ');
  return text.length<=limit&&!unsafe.test(text)?text:'';
}
const date=s=>/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;

const isYouth=id=>id.startsWith('yth-');
const validAge=age=>age==null||Array.isArray(age)&&age.length===2&&age.every(n=>Number.isInteger(n)&&n>0&&n<100)&&age[0]<=age[1];
const identities=s=>s.normalize('NFKC').replace(/\s/g,'');
const jurisdictions=[...provinces,'전남광주통합특별시'];
function youthOffice(owner,areas){
  const [province,district]=owner.split(' ');
  if(jurisdictions.includes(province)){
    return [province,areas.get(district)?.has(province)?district:''];
  }
  // Never guess which province a shared district name belongs to.
  if(['중구','동구','서구','남구','북구','강서구','고성군'].includes(province))return ['',''];
  const match=areas.get(province);
  return match?.size===1?[[...match][0],province]:['',''];
}
const youthPolicy=([id,title,,,,,target])=>isYouthPolicy(id,title,target);

// Only project approved fields. An incomplete description must never be clipped into an eligibility rule.
export function project({asOf,groups}){
  if(!date(asOf))throw Error('Invalid collection date');
  const rows=[],areas=new Map(),youthRows=new Map();
  for(const r of groups.flat()){
    if(!['정부24','복지로 지역'].includes(r.source)||sources[r.id?.slice(0,3)]!==r.source||
       !jurisdictions.includes(r.province)||!clean(r.district,25))continue;
    if(!areas.has(r.district))areas.set(r.district,new Set());
    areas.get(r.district).add(r.province);
  }
  for(const group of groups){
    const records=group.filter(r=>idPattern.test(r.id)&&sources[r.id.slice(0,3)]===r.source)
      .map(r=>schedule(r,asOf)).sort((a,b)=>Number(b.id.startsWith('gov-'))-Number(a.id.startsWith('gov-')));
    if(!records.length||records.length>2||assess(records,asOf).grade==='보류')continue;
    const [r,second]=records;
    const youth=isYouth(r.id);
    const title=clean(r.title,160);
    const owner=clean(r.owner,85);
    if(youth&&(!validAge(r.age)||/마감|모집종료|접수중단|사업중단|[\[(]종료|예산소진/.test(title.replace(/\s/g,''))||
       [...title.matchAll(/(?:^|\D)(20\d\d)(?=\s|년)/g)].some(m=>m[1]<asOf.slice(0,4))||r.period&&!r.dates))continue;
    let province=clean(r.province,18),district=clean(r.district,25);
    if(youth&&!r.province)[province,district]=youthOffice(owner,areas);
    if([...title.matchAll(/(?:^|\D)(20\d\d)년/g)].some(m=>m[1]<asOf.slice(0,4)))continue;
    if(!title||!owner||r.province&&!province||r.district&&!district||/접수종료|사업종료|모집마감|시범테스트/.test(title.replaceAll(' ','')))continue;
    const period=clean(r.period,90);
    // Ambiguous dated calls and multi-round notices require separate review.
    if(r.multiple||!r.dates&&/(?:20\d\d(?:[.\-/년]|\d{4})|\d{1,2}월\s*\d{1,2}일|\d{1,2}[./]\d{1,2}\s*[~～∼])/.test((r.period||'').replace(/\s+/g,'')))continue;
    const row=[r.id,title,owner,province,district,period,clean(r.target,260),clean(r.method,180),clean(r.docs,200),
      !r.multiple&&r.dates||null,second?.id||''];
    if(youth){
      row.push(r.age??null);
      // Prefer the latest identifier only when all normalized public facts agree.
      const key=JSON.stringify(row.slice(1).map(v=>typeof v==='string'?identities(v):v));
      if(!youthRows.has(key)||youthRows.get(key)[0]<r.id)youthRows.set(key,row);
    }else rows.push(row);
  }
  rows.push(...youthRows.values());
  return {asOf,rows};
}
export function checkFinder(text){
  const {asOf,rows}=JSON.parse(text);
  const ids=new Set(),sources={gov:0,loc:0,cen:0,yth:0};
  if(!date(asOf)||!rows.length)throw Error('Invalid finder release');
  for(const row of rows){
    if(!idPattern.test(row[0]))throw Error('Invalid or repeated finder ID');
    if(row.length!==(isYouth(row[0])?12:11)||!validAge(row[11])||!row[1]||!row[2]||row.slice(1,9).some(x=>typeof x!=='string'||unsafe.test(x))||
       row[9]&&(!Array.isArray(row[9])||row[9].length!==2||!row[9].every(date)||row[9][1]<asOf||row[9][1]<row[9][0]))throw Error('Invalid finder row');
    for(const id of [row[0],...(row[10]?[row[10]]:[])]){
      if(!idPattern.test(id)||ids.has(id))throw Error('Invalid or repeated finder ID');
      ids.add(id);
      sources[id.slice(0,3)]++;
    }
  }
  if(digest(text)!==approved)throw Error('Unapproved finder release');
  return {asOf,policies:rows.length,youth:rows.filter(youthPolicy).length,jeonbuk:rows.filter(row=>row[3]==='전북특별자치도'&&youthPolicy(row)).length,sources,version:approved.slice(0,16)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [, ,input,output]=process.argv;
  if(!input||!output||input===output)throw Error('Provide input and separate candidate path');
  const data=project(JSON.parse(readFileSync(input,'utf8')));
  const text='{"asOf":"'+data.asOf+'","rows":[\n'+data.rows.map(r=>JSON.stringify(r)).join(',\n')+'\n]}\n';
  writeFileSync(output,text);
  console.log(data.asOf,data.rows.length,'policies',digest(text));
}
