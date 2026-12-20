// Evidence coverage only. An official information page alone is not an application desk.
const compact=value=>(value||'').normalize('NFKC').replace(/[^가-힣a-z0-9]/gi,'');
const none=/^(?:(?:별도|필요|제출|구비|신청)*(?:서류)?(?:제출)?(?:가|는|이)?(?:없음|불필요|필요없음)|해당(?:사항)?없음)$/;
const usable=value=>{
  const s=compact(value);
  return s.length>=2&&!none.test(s)&&!/^(?:null|unknown|미정|미상|기타|미입력|미제공|정보없음|추후공지|별도문의|기관문의|문의|온라인|상세내용|사이트|홈페이지|붙임|첨부파일|공고|공고문|사업별|기관별|상세페이지|안내문|별도안내|참고|참조|확인|상동|위와같음|0+)(?:참조|참고|확인|문의|상이)?$/i.test(s);
};
export const rolling=r=>/^(상시|연중)\s*(신청|접수)?$/.test(r.period||'');
export function safeLink(value){
  return URL.canParse(value)&&/^https:\/\/(?:[a-z0-9-]+\.)+(?:go|gov)\.kr(?:\/[^\s\\]*)?$/i.test(value)&&
    !/token|apiKey|serviceKey|password|redirect|https?%3a|[?&][^=]*=https?:/i.test(value);
}
function matchesDetail(row){
  const url=new URL(row.link);
  const ids=url.searchParams.getAll('wlfareInfoId');
  return url.hostname==='www.bokjiro.go.kr'&&ids.length===1&&ids[0]===row.id.slice(4);
}
const validDay=s=>/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
export function assess(group,day,state='ready'){
  const reasons=[];
  const has=field=>group.some(r=>usable(r[field]));
  const noDocs=group.some(r=>none.test(compact(r.docs)));
  const known={
    period:group.some(r=>r.dates||rolling(r)),
    conditions:has('target')||has('rule')||group.some(r=>r.age),
    papers:noDocs||has('docs'),
    method:has('desk')||group.some(r=>usable(r.method)&&
      (!/^(?:방문|우편|전화|팩스|온라인)(?:신청|접수)?$/.test(compact(r.method))||safeLink(r.link)))
  };
  const available=Object.keys(known).filter(k=>known[k]);
  const missing=Object.keys(known).filter(k=>!known[k]);
  const clash=['dates','age','province','district','owner','title'].some(k=>
    new Set(group.filter(r=>r[k]).map(r=>Array.isArray(r[k])?JSON.stringify(r[k]):compact(r[k]))).size>1);
  if(state!=='ready')reasons.push(state==='stale'?'수집일 확인 필요':'수집 상태 확인 필요');
  if(group.some(r=>!r.source||!r.owner||r.link&&(!safeLink(r.link)||
    /^(cen|loc)-/.test(r.id)&&!matchesDetail(r))))reasons.push('출처 확인 필요');
  if(clash||noDocs&&has('docs')||group.some(rolling)&&group.some(r=>r.dates)||
    group.some(r=>r.dates&&(r.dates.length!==2||!r.dates.every(validDay)||r.dates[0]>r.dates[1])||
      r.age&&(r.age.length!==2||!r.age.every(Number.isInteger)||r.age[0]>r.age[1])))reasons.push('원문 조건 충돌');
  if(group.some(r=>r.dates?.[1]<day))reasons.push('자료상 마감');
  else if(!group.some(r=>r.dates)&&group.some(r=>{
    const years=[...(r.title+' '+(r.period||'')).matchAll(/(?:^|\D)(20\d{2})(?=년|[.\/-]|\d{4}\b)/g)];
    return years.length&&years.every(m=>m[1]<day.slice(0,4));
  }))reasons.push('이전 연도 공고');
  const grade=reasons.length?'보류':!missing.length?'A':available.length>=2?'B':'C';
  return {grade,available,missing,noDocs,reasons};
}
