import {todayKST} from './engine.js';

// Restore records for the current directory only. Keep dates stable across a midnight import.
export function restoreAgencyRecords(input, {regional, limit=100, today=todayKST()}){
  const validDate=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
  const round=dates=>Array.isArray(dates)&&dates.length===2&&dates.every(validDate)&&dates[0]<=dates[1]?{round:dates}:{};
  const submitted=s=>validDate(s)&&s<=today;
  const records=new Map();
  for(const raw of Array.isArray(input)?input:[]){
    if(typeof raw?.id!=='string'||!(regional?/^jb26-p\d{3}-\d{2}$/:/^(?:gov|cen|loc|yth)-[a-zA-Z0-9_-]{1,100}$/).test(raw.id)||
      typeof raw.title!=='string'||!Array.isArray(raw.done)||records.has(raw.id))continue;
    const keys=['period','conditions','papers','method'];
    if(!keys.every(k=>typeof raw.steps?.[k]==='string'&&/^[a-f0-9]{20}$/.test(raw.steps[k])))continue;
    records.set(raw.id,{id:raw.id,grade:['A','B','C','보류'].includes(raw.grade)?raw.grade:undefined,title:raw.title.slice(0,160),steps:Object.fromEntries(keys.map(k=>[k,raw.steps[k]])),
      ...round(raw.round),...(raw.archived===true?{archived:true}:{}),
      ...(Array.isArray(raw.history)?{history:raw.history.filter(h=>submitted(h?.submittedAt)).map(h=>({
        submittedAt:h.submittedAt,result:h.result===true,...round(h.round)}))}:{}),
      ...(submitted(raw.submittedAt)?{submittedAt:raw.submittedAt,...(raw.followup==='result'?{followup:'result'}:{})}:
        ['waiting','preparing'].includes(raw.followup)?{followup:raw.followup}:{}),
      done:keys.filter(k=>raw.done.includes(k))});
    if(records.size===limit)break;
  }
  return [...records.values()];
}
