// Evidence coverage only. An official information page alone is not an application desk.
const compact=value=>(value||'').normalize('NFKC').replace(/[^가-힣a-z0-9]/gi,'');
const none=/^(?:(?:별도|필요|제출|구비|신청)*(?:서류)?(?:제출)?(?:가|는|이)?(?:없음|불필요|필요없음)|해당(?:사항)?없음)$/;
const usable=value=>{
  const s=compact(value);
  return s.length>=2&&!none.test(s)&&!/^(?:null|unknown|미정|미상|기타|미입력|미제공|정보없음|추후공지|별도문의|기관문의|문의|온라인|상세내용|사이트|홈페이지|붙임|첨부파일|공고|공고문|사업별|기관별|상세페이지|안내문|별도안내|참고|참조|확인|상동|위와같음|0+)(?:참조|참고|확인|문의|상이)?$/i.test(s);
};
export const rolling=r=>/^(?:상시|연중)(?:신청|접수|모집)?$/.test(compact(r.period))&&!/\d/.test(r.period);

// Accept only complete date ranges. Never turn several rounds into one continuous call.
export function schedule(record,day){
  const text=(record.period||'').replace(/\s/g,'').replace(/\([월화수목금토일]\)/g,'');
  const parts=text.split(/[,;|/](?=(?:\d+차[:.]?)?20\d\d[.년-])/);
  const ranges=[];
  for(const part of parts){
    const pair=part.replace(/^(?:신청기간|접수기간|\d+차)[:：]?/,'').split(/[~～∼]/);
    const span=pair.map(date=>{
      const m=date.match(/^(20\d\d)(\d\d)(\d\d)$/)||date.match(/^(20\d\d)[./-](\d{1,2})[./-](\d{1,2})\.?$/)||
        date.match(/^(20\d\d)년(\d{1,2})월(\d{1,2})일$/);
      return m&&[m[1],m[2].padStart(2,'0'),m[3].padStart(2,'0')].join('-');
    });
    if(span.length!==2||!span.every(validDay)||span[0]>span[1])return {...record,multiple:(text.match(/[~～∼]/g)||[]).length>1||undefined};
    ranges.push(span);
  }
  ranges.sort((a,b)=>a[0].localeCompare(b[0]));
  if(ranges.some(([start],i)=>i&&start<=ranges[i-1][1]))return {...record,multiple:true};
  return {...record,multiple:ranges.length>1||undefined,dates:ranges.find(([,end])=>end>=day)||ranges.at(-1)};
}
export function automatic(r){
  return /신청(?:절차|서제출)?(?:가|이|은|을)?(?:불필요|필요없|없음|없이|하지않아도)|자동(?:으로|적으로)?(?:지급|지원|제공|선정)|일괄교부/.test(compact([r.period,r.method,r.desk].join(' ')));
}
export function contactOf(r){
  if(usable(r.contact))return r.contact;
  const text=[r.method,r.desk,r.period].join('\n');
  return text.match(/(?:문의처?|콜센터|상담전화|대표전화)[^\d\n]{0,18}((?:0(?:2|[3-6]\d|70)-\d{3,4}|1[568]\d\d)-\d{4})(?![\d~-])/)?.[1];
}
export function applicationRoute(r){
  if(automatic(r))return false;
  const method=compact(r.method);
  const place=/(?:센터|주민자치회|사무소|시청|군청|구청|보건소|복지관|지사|지점|공단|재단|학교|은행|행정실|담당부서|복지과|읍면동|지원청|도서관|사업소|협회|사업단)/;
  const desk=usable(r.desk)&&place.test(compact(r.desk))&&!/문의|콜센터|상담/.test(r.desk);
  if(!usable(r.method))return !!desk;
  if(/접수불가|신청불가|접수종료/.test(method))return false;
  if(/메일|email/i.test(method)&&/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(r.method))return true;
  if(/온라인|인터넷|홈페이지|사이트|누리집/.test(method)&&
    (/^(gov|yth)-/.test(r.id)&&safeLink(r.link)||/신청|접수/.test(method)&&
      (/정부24|복지로|고용24/.test(method)||/(?:[\w-]+\.)+go\.kr\b/i.test(r.method))))return true;
  if(/전화(?:로)?(?:신청|접수)|팩스(?:로)?(?:신청|접수)/.test(method)&&/\d{3,4}-\d{4}/.test(r.method))return true;
  return !!(desk||place.test(method))&&/방문|우편|제출|접수|내방/.test(method);
}
export function isYouthPolicy(id,title,target=''){
  const keywords=/청년|대학생|대학원생|학자금대출/;
  return id.startsWith('yth-')||!title.includes('고등학생 학자금')&&
    (keywords.test(title)||keywords.test(target)&&!/(?:청년|대학생|대학원생)(?:은|을|만)?\s*(?:참여\s*제한|제외)/.test(target));
}
export function safeLink(value){
  return URL.canParse(value)&&!/(?:\/fileData\.do|\.csv)(?:[?#]|$)/i.test(value)&&/^https:\/\/(?:[a-z0-9-]+\.)+(?:go|gov)\.kr(?:\/[^\s\\]*)?$/i.test(value)&&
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
  const noForm=group.some(automatic);
  const known={
    period:group.some(r=>r.dates||rolling(r)),
    conditions:has('target')||has('rule')||group.some(r=>r.age),
    papers:noDocs||has('docs'),
    method:!noForm&&group.some(applicationRoute)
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
  return {grade,available,missing,noDocs,noForm,reasons};
}
