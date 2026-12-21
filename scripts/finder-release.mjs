import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {schedule,assess} from './directory-quality.mjs';

const digest=text=>createHash('sha256').update(text).digest('hex');
const approved='07666dd28d473a72feb66b17215c739735f367e20ec6311cd3dc8d8fbcf4d858';
const idPattern=/^(?:gov-[A-Za-z0-9]{6,22}|(?:cen|loc)-WLF\d{8})$/;
const sources={gov:'정부24',cen:'복지로 중앙',loc:'복지로 지역'};
const unsafe=/[<>@\\\u0000-\u001f]|https?:|www\.|[a-z0-9-]+\.(?:com|net|org|kr)\b|(?:\d[\s.()/~-]*){9,}|0[1-6]\d?[-. ]\d{3,4}[-. ]\d{4}|\d{3,4}[-. ]\d{4}|주무관|담당관|팀장|과장|담당\s*[:：]|담당자|연락처|계좌번호|서비스키|api[_-]?key|jbnu|전북대/i;
function clean(value,limit){
  if(typeof value!=='string')return '';
  const text=value.normalize('NFKC').trim().replace(/\s+/g,' ');
  return text.length<=limit&&!unsafe.test(text)?text:'';
}
const date=s=>/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;

// Only project approved fields. An incomplete description must never be clipped into an eligibility rule.
export function project({asOf,groups}){
  if(!date(asOf))throw Error('Invalid collection date');
  const rows=[];
  for(const group of groups){
    const records=group.filter(r=>idPattern.test(r.id)&&sources[r.id.slice(0,3)]===r.source)
      .map(r=>schedule(r,asOf)).sort((a,b)=>Number(b.id.startsWith('gov-'))-Number(a.id.startsWith('gov-')));
    if(!records.length||records.length>2||assess(records,asOf).grade==='보류')continue;
    const [r,second]=records;
    const title=clean(r.title,160),owner=clean(r.owner,85);
    const province=clean(r.province,18),district=clean(r.district,25);
    if([...title.matchAll(/(?:^|\D)(20\d\d)년/g)].some(m=>m[1]<asOf.slice(0,4)))continue;
    if(!title||!owner||r.province&&!province||r.district&&!district||/접수종료|사업종료|모집마감|시범테스트/.test(title.replaceAll(' ','')))continue;
    const period=clean(r.period,90);
    // Ambiguous dated calls and multi-round notices require separate review.
    if(r.multiple||!r.dates&&/(?:20\d\d(?:[.\-/년]|\d{4})|\d{1,2}월\s*\d{1,2}일|\d{1,2}[./]\d{1,2}\s*[~～∼])/.test((r.period||'').replace(/\s+/g,'')))continue;
    rows.push([r.id,title,owner,province,district,period,clean(r.target,260),clean(r.method,180),clean(r.docs,200),
      !r.multiple&&r.dates||null,second?.id||'']);
  }
  return {asOf,rows};
}
export function checkFinder(text){
  const {asOf,rows}=JSON.parse(text);
  const ids=new Set(),sources={gov:0,loc:0,cen:0};
  if(!date(asOf)||!rows.length)throw Error('Invalid finder release');
  for(const row of rows){
    if(row.length!==11||!row[1]||!row[2]||row.slice(1,9).some(x=>typeof x!=='string'||unsafe.test(x))||
       row[9]&&(!Array.isArray(row[9])||row[9].length!==2||!row[9].every(date)||row[9][1]<asOf||row[9][1]<row[9][0]))throw Error('Invalid finder row');
    for(const id of [row[0],...(row[10]?[row[10]]:[])]){
      if(!idPattern.test(id)||ids.has(id))throw Error('Invalid or repeated finder ID');
      ids.add(id);
      sources[id.slice(0,3)]++;
    }
  }
  if(digest(text)!==approved)throw Error('Unapproved finder release');
  return {asOf,policies:rows.length,sources,version:approved.slice(0,16)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [, ,input,output]=process.argv;
  if(!input||!output||input===output)throw Error('Provide input and separate candidate path');
  const data=project(JSON.parse(readFileSync(input,'utf8')));
  const text='{"asOf":"'+data.asOf+'","rows":[\n'+data.rows.map(r=>JSON.stringify(r)).join(',\n')+'\n]}\n';
  writeFileSync(output,text);
  console.log(data.asOf,data.rows.length,'policies',digest(text));
}
