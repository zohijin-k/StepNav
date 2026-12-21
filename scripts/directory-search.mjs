import {provinceCode,welfareTopics,welfareTopic} from '../lib/engine.js';
// Used only by the loopback preview. Queries and profile comparisons stay in the browser.
const key = value => (value || '').normalize('NFKC').toLowerCase().replace(/[^가-힣a-z0-9]/g,'');

function provinceKey(name,district){
  return provinceCode(name,district)||key(name);
}
function samePlace(value,district){
  const city=key(district), place=key(value);
  return !!city&&!!place&&(city===place||city.length>2&&place===city.slice(0,-1)||
    place.length>2&&city===place.slice(0,-1)||place.startsWith(city)&&place.endsWith('구'));
}
const synonyms=[
  ['면접정장','면접복장','면접옷','면접의상','면접복'],
  ['월세','임차료'],['병원비','의료비','진료비','치료비'],
  ['이사비용','이사비','이전비']
];
const termsByNeed=new Map([
  ...synonyms.flatMap(group=>group.map(word=>[word,group])),
  ['취업',['취업','구직','면접','취직']],['취준생',['구직','취업준비','면접']],
  ['생활비',['생활비','생계비','생계급여','긴급생계','생활안정자금','생계지원']],
  ['돌봄',['돌봄','아이돌보미','간병']]
]);
// Split known compounds before token matching, including when attached to a place name.
const compounds=new RegExp('('+synonyms.flat().sort((a,b)=>b.length-a.length)
  .map(word=>[...word].join('\\s*')).join('|')+')','g');
export function queryTerms(query){
  const sentence=query.normalize('NFKC').trim()
    .replace(/면접\s*(?:볼\s*때|때|보러)\s*(?:입을|입는)?\s*(정장|옷|복장)/g,'면접$1')
    .replace(/(생활비|장학금|교통비|학자금|월세|생계비)(?:가|이|는|은)(?=\s|$)/g,'$1')
    .replace(/[?!.]+$/,'').replace(/(?:빌리고|받고|신청하고|찾고)\s*싶(?:어요|습니다|어)?$|(?:필요해요|필요합니다|알려\s*주세요|찾아\s*주세요|빌릴\s*수\s*있(?:나요|을까|을까요))$/,'');
  return sentence.replace(compounds,word=>' '+key(word)+' ')
    .split(/\s+/).map(key).map(t=>t.replace(/^(.*?)(?:에서|으로|을|를)$/,'$1'))
    .filter(t=>t&&!/^(?:이|가|은|는|좀|저는|제가)$/.test(t));
}
// Send only a number from a fixed vocabulary, never a place, free text or profile.
// This is a superset of literal (including agency and district) and synonym matches.
const vocabulary=[...new Set([...termsByNeed.keys(), ...Object.values({
  work:['인턴','일자리','응시료','창업','직업훈련','면접','정장'],
  education:['장학금','학자금','등록금','교육','교통비','청년','대학생'],
  daily:['대출','임대','전세','주거','문화','예술','바우처','육아','출산','수당','소득','생계','상담','돌봄']
}).flat()])];
export function needBucket(query){
  if(typeof query!=='string')return 0;
  const terms=queryTerms(query);
  const token=vocabulary.find(t=>terms.includes(t));
  return vocabulary.indexOf(token)+1;
}
export function needRows(rows,id){
  const term=vocabulary[id-1];
  if(!term)return null;
  const words=termsByNeed.get(term)||[term];
  return rows.filter(row=>{
    const title=key(row.title);
    return words.some(w=>title.includes(w))||key(row.owner).includes(term)||key(row.district).includes(term);
  });
}
function jobHint(title){
  if(/미취업/.test(title))return 'unemployed';
  if(/자영업자|소상공인/.test(title))return 'self-employed';
  if(/재직자|근로자|직장인/.test(title))return 'employed';
  return '';
}

// Text can mention relatives and exceptions. Only use it to order candidates,
// never to certify eligibility or remove a result from an explicit search.
function audienceMatch(row,title,profile){
  const hints=row.audience||[];
  const age=Number.isInteger(profile.age)?profile.age:null;
  const college=/대학생|대학재학/.test(title)||hints.includes('college');
  const senior=/노인|어르신|고령자|경로당|경로우대|실버|장수수당/.test(title)||hints.includes('senior');
  const child=/초등학생|초중고|중고생|중고신입생|고등학생|미취학|영유아|유아동|꿈나무/.test(title)||hints.includes('child');
  const young=/청년/.test(title)||hints.includes('young');
  const teen=/청소년/.test(title)||hints.includes('teen');
  const student=profile.enrollment==='enrolled';
  const mixed=college||young||hints.includes('everyone');
  const range=hints.find(h=>h.startsWith('range:'))?.split(':');
  const earlyTerm=['대학 신입생','2학기','3학기','4학기'].includes(profile.semester);
  const term=profile.semester==='대학 신입생'?1:parseInt(profile.semester,10);
  const completed=Number(hints.find(h=>h.startsWith('completed:'))?.split(':')[1]);
  const city=hints.find(h=>h.startsWith('resident:'))?.slice(9);
  const province=hints.find(h=>h.startsWith('province:'))?.slice(9);
  const conflict=hints.includes('except:'+profile.employment)||province&&province!==provinceKey(profile.province)||
    hints.includes('secondYear')&&term<3||term<=completed||city&&(!profile.district||!samePlace(profile.district,city))||
    hints.includes('junior')&&profile.university&&profile.university!=='전문대'||
    hints.includes('fourYear')&&profile.university&&profile.university!=='4년제'||
    (student||profile.enrollment==='leave')&&(hints.includes('graduatesOnly')||hints.includes('graduationException'))||
    hints.includes('twoYears')&&earlyTerm||age!==null&&(
    range&&(age<Number(range[1])||age>Number(range[2]))||
    senior&&!mixed&&age<55||child&&!mixed&&age>19||
    (young&&age>49||teen&&age>24)&&!senior&&!row.age&&!range
  )||student&&(hints.includes('exceptStudent')||hints.includes('graduatesOnly')||
    !mixed&&(senior||child||/졸업생전용|졸업자대상|재학생제외/.test(title)))||
    profile.enrollment==='graduate'&&college&&!hints.includes('twoYears')&&!/졸업/.test(title)||
    profile.enrollment==='leave'&&(hints.includes('exceptLeave')||/재학생전용|휴학생제외/.test(title))||
    ['unemployed','self-employed'].includes(profile.employment)&&hints.includes('worker')||
    ['employed','self-employed'].includes(profile.employment)&&hints.includes('unemployed');
  const collegeMatch=student&&college&&!hints.includes('exceptStudent');
  const relevant=collegeMatch||age!==null&&(age>=65&&senior||age>=19&&age<=34&&young||age<=18&&(child||teen));
  const bounds=row.age||(range&&[Number(range[1]),Number(range[2])]);
  const ageMatch=!!bounds&&age!==null&&age>=bounds[0]&&age<=bounds[1]&&(bounds[0]>0||bounds[1]<100);
  return {conflict,relevant,collegeMatch,ageMatch,bounds,broad:hints.includes('everyone')};
}
function trustedArea(row,area,province,profile){
  if(!province||row.audience?.includes('national'))return true;
  if(area)return area===province&&(!row.district||!!profile.district&&samePlace(profile.district,row.district));
  // An unrecognised local issuer is not evidence of nationwide availability.
  return /^(?:[가-힣]{2,12}부|[가-힣]{2,8}청|[가-힣]{2,10}위원회|한국장학재단|서울올림픽기념국민체육진흥공단|국민건강보험공단|국민연금공단|한국고용정보원|근로복지공단|한국산업인력공단)$/.test(row.owner||'')&&
    !/(?:시청|구청|군청|교육청|지방청)$/.test(row.owner);
}

export function search(rows, query, profile, today, includeClosed=false, browse=false, menuTopic=''){
  // Evaluate each row once, even if several menu choices match the same notice.
  const multiple=Array.isArray(query);
  const choices=multiple?query:[query];
  const menu=choices.length>0&&choices.every(term=>destinationTerms[menuTopic]?.includes(term));
  if(multiple&&!menu)return [];
  const phrases=menu?choices.map(key):[];
  const terms=menu?[]:queryTerms(query);
  const text=terms.join('');
  if(!menu&&text.length<2&&!browse)return [];
  const results=[];
  const province=provinceKey(profile.province);
  for(const row of rows){
    const title=key(row.title), owner=key(row.owner);
    const phrase=menu?bestChoice(title,phrases):text;
    if(menu&&!phrase)continue;
    const code=provinceKey(row.province,row.district);
    const area=code==='29+46'&&['29','46'].includes(province)?province:code;
    const literal=t=>title.includes(t)||owner.includes(t)||key(row.district).includes(t)||
      provinceKey(t)===area&&!!area||code==='29+46'&&['29','46'].includes(provinceKey(t));
    const direct=title.includes(phrase)||(!menu&&terms.every(literal));
    if(!browse&&!menu&&!direct&&!terms.every(t=>literal(t)||
        termsByNeed.get(t)?.some(word=>title.includes(word))))continue;
    const [start,end]=row.dates||[];
    if(!includeClosed && end && end<today)continue;
    const related=(menu?phrase==='생활비':terms.includes('생활비'))&&!title.includes('생활비');
    const notes=[];
    let recommendable=true;
    let score=browse?0:title===phrase?100:title.startsWith(phrase)?20:title.includes(phrase)?15:direct?5:-5;
    if(row.age){
      const [min,max]=row.age;
      const age=Number.isInteger(profile.age)?profile.age:null;
      const outside=age!==null&&(age<min||age>max);
      if(outside){score-=150;recommendable=false;}
      else if(age!==null)score+=9;
      notes.push(min+'~'+max+'세'+(age===null?'':outside?' · 연령 범위 밖':' · 연령 범위 안'));
    }
    if(area && province&&!row.audience?.includes('national')){
      const same=area===province;
      const districtDiff=row.district&&profile.district&&!samePlace(profile.district,row.district);
      // Jurisdiction and words in the title are ranking signals, never proof of eligibility.
      if(!same||districtDiff){score-=24;recommendable=false;notes.push('다른 지역 기관');}
      else if(row.district&&profile.district){score+=38;notes.push('거주 지역 기관');}
      else {score+=14;notes.push('같은 시·도 기관');}
    }
    const status=jobHint(title);
    if(status&&profile.employment&&status!==profile.employment)recommendable=false;
    if(profile.employment&&status===profile.employment){
      score+=10;
      notes.push('취업 상태 관련 제목');
    }
    // Job search is optional and independent of current employment.
    if(profile.jobSeeking===true&&(!status||!profile.employment||status===profile.employment)){
      const explicit=/구직|취업준비|취준생|이직/.test(title);
      if(explicit||/면접|채용|취업알선|취업역량|(?<!미)취업지원/.test(title)){
        score+=explicit?10:5;
        notes.push('취업 준비 관련 제목');
      }
    }
    if(end && end<today){score-=250;recommendable=false;notes.push('자료상 마감');}
    else if(start && today<start){score-=12;recommendable=false;notes.push('시작 전');}
    else if(end)notes.push(end+'까지 · 접수 확인 필요');
    else if(row.rolling)notes.push('자료상 상시 · 접수 확인 필요');
    else if(!end){
      const year=title.match(/(20[0-9]{2})년/)?.[1];
      if(year&&year<today.slice(0,4)){score-=80;recommendable=false;notes.push('이전 연도 공고 · 회차 확인');}
    }
    const audience=audienceMatch(row,title,profile);
    if(row.noForm||row.paused||row.grade==='보류')recommendable=false;
    if(audience.conflict){
      recommendable=false;
      score-=120;
    }else if(audience.collegeMatch)score+=55;
    else if(audience.relevant)score+=22;
    if(audience.broad&&!audience.conflict)score+=18;
    if(!trustedArea(row,area,province,profile)||
        row.named&&!row.audience?.includes('national')&&!samePlace(profile.district,row.named)||
        code==='29+46'&&(/전라남도|전남지역/.test(title)&&province==='29'||/광주형|광주광역시/.test(title)&&province==='46')){
      recommendable=false;
      if(!area)score-=16;
    }
    if(status&&profile.employment&&status!==profile.employment)score-=40;
    if(row.linked)score+=3;
    if(row.ready)score+=2;
    if((browse||menu)&&['A','B'].includes(row.grade))score+=3;
    // Explain the specific overlap. No title or age match confirms eligibility.
    const reasons=[];
    if(audience.ageMatch){
      const [lo,hi]=audience.bounds;
      reasons.push(hi===120?lo+'세 이상':!lo?hi+'세 이하':lo+'~'+hi+'세');
      if(!row.age)score+=9;
    }
    if(audience.collegeMatch)reasons.push('대학생 대상');
    if(status&&status===profile.employment)reasons.push(({employed:'근로자 대상',unemployed:'미취업자 대상','self-employed':'자영업자 대상'})[status]);
    if(profile.jobSeeking&&/구직|취업준비|면접/.test(title))reasons.push('취업 준비');
    if(row.audience?.includes('worker')&&profile.employment==='employed'&&!status)reasons.push('재직자 대상');
    if(!reasons.length&&audience.relevant)
      reasons.push('연령대 관련');
    if(!reasons.length&&audience.broad)reasons.push('일반 대상');
    const restricted=/임업인|육아휴직|장해인|공동관리비/.test(title)||row.audience?.includes('specific')||
      row.audience?.includes('seeker')&&['employed','self-employed'].includes(profile.employment)&&!profile.jobSeeking||
      /변경신청|변경중지|중지신청|해지신청|경로당|저소득|참전|단체지원|개발제한구역/.test(title)||
      /의사상자|자해잔여흔|외국인근로자|저소득층|산재근로|체불청산|보육공간조성|대학기숙사확충|시범사업|모의적용|고용주|퇴거자|자살시도|정신질환|상병수당|의료급여수급|우먼업|북한이탈|무공영예|보조인력|임대농장|농가소득|농지연금|농지은행|귀산촌|원로체육인|청년창업농|청년일자리도약장려금|체육인기회소득|개발원운영지원/.test(title)||
      /퇴소|위탁가정|보훈|유공자|기업|사업체|청소년부모|농업종합자금|법인|단체|종사자|예술인|특기자|국가대표|신혼|임산부|출산|산모|자녀|농업인|어업인/.test(title)||
      /웨딩|예식|자립준비청년|취약계층|학교밖|귀농|귀어|장애|선수|자문단|군복무|소외계층|한부모|피해|지도인력|고용지원금|고용장려금|협력사업|가족돌봄|고립은둔|독거|부모급여|기초수급/.test(title);
    const topical=!browse||welfareTopic(row.title)!=='aid'||/생활비|소득|생계|금융|대출|적금|수당|보험료|바우처|지원금|저축|자산|연금|요금|자금/.test(title);
    const personal=Number.isInteger(profile.age)||profile.enrollment||profile.employment||profile.jobSeeking;
    const local=!!area&&area===province&&!row.audience?.includes('national');
    const ageSpecific=audience.ageMatch&&audience.bounds[1]-audience.bounds[0]<=35;
    const actionable=!!((end||row.rolling)&&row.ready&&['A','B'].includes(row.grade));
    const inquiry=!actionable&&recommendable&&!restricted&&!row.timed&&row.grade!=='보류';
    const narrow=ageSpecific||audience.ageMatch&&audience.bounds[0]>=55;
    const matched=narrow||audience.collegeMatch||audience.relevant&&!!row.audience?.some(h=>['young','teen','senior','child'].includes(h))||
      row.audience?.includes('worker')&&profile.employment==='employed'||
      status&&status===profile.employment||profile.jobSeeking&&/구직|취업준비|면접/.test(title);
    const supported=matched||audience.broad;
    // In an explicit search, a local notice with known dates can be useful even
    // without a personal overlap. Label this as a search match, never as eligibility.
    const byRequest=!!(menu&&local&&(row.rolling||end)&&!row.audience?.some(h=>['young','senior','child','teen','college','worker','unemployed'].includes(h))&&
      !/청년|노인|어린이|아이돌봄|영유아|아동|청소년|대학생|저소득|상환자|특수교육|농기계|고령자|기초보장/.test(title));
    const featured=!!(!related&&recommendable&&!row.timed&&!restricted&&actionable&&topical&&(!area||local||row.audience?.includes('national')||!personal&&!browse)&&
      (supported||byRequest||(!personal&&!browse&&!inquiry)));
    // Prefer an explicit local age match over an occupation or title association.
    const priority=score+(supported?45:0)+(local?40:0)+(audience.ageMatch?18:0)+(end?50:0)+(row.linked?16:0)-(inquiry?8:0);
    if(local&&featured)reasons.unshift(row.district||row.province);
    const check=row.audience?.includes('twoYears')?'대학 2학년 이상 이수 조건':
      row.audience?.includes('secondYear')?'대학 2학년 이상':
      row.audience?.includes('worker')?'재직 요건':
      row.audience?.includes('seeker')?'구직 요건':
      row.audience?.includes('graduationException')?'졸업 요건과 예외 유형':
      row.audience?.includes('graduatesOnly')?'졸업 요건':
      row.audience?.includes('junior')?'전문대 대상':
      row.audience?.includes('fourYear')?'4년제 대상':
      row.audience?.includes('unemployed')?'미취업 요건':
      row.audience?.includes('noHome')?'무주택 요건':row.audience?.includes('income')?'소득 기준':'';
    results.push({...row,related,inquiry,score,notes,recommendable,featured,priority,personalMatch:!!(featured&&personal&&matched),reasons:featured?reasons:[],check});
  }
  return results.sort((a,b)=>(browse||menu?Number(b.recommendable)-Number(a.recommendable):0)||b.score-a.score||a.title.length-b.title.length||a.id.localeCompare(b.id));
}

// One primary topic per result. These describe an aid diagram, not physical locations.
export function groupTopics(matches){
  const groups=new Map(welfareTopics.map(({id,name,icon})=>[id,{id,name,icon,items:[]}]));
  for(const row of matches)groups.get(welfareTopic(row.title)).items.push(row);
  return [...groups.values()].filter(group=>group.items.length);
}

// Menu entries must have a title match in the selected, non-expired group.
export const destinationTerms={
  aid:['생계','생활비','소득','수당','대출','바우처','긴급 지원'],
  wellness:['돌봄','의료비','건강검진','임신','출산','육아','장애','치매','상담'],
  learning:['취업','면접 정장','일자리','창업','소상공인','직업훈련','인턴','응시료'],
  activity:['문화','여행','체육','공연','예술','체험','여가'],
  academic:['교육','학습','장학금','학자금','등록금','교복','도서관'],
  campus:['주거','임대','월세','전세','이사비','교통비','버스','택시']
};
export function destinationTopic(term){
  return Object.keys(destinationTerms).find(id=>destinationTerms[id].includes(term));
}
function matchesChoice(title,phrase){
  if(phrase==='치매')title=title.replaceAll('가치매장','');
  if(phrase==='문화')title=title.replaceAll('다문화','');
  if(phrase==='공연')title=title.replace(/공공연(?:연)?구/g,'연구');
  return (termsByNeed.get(phrase)||[phrase]).some(word=>title.includes(word));
}
export function menuRows(rows,topic,mask){
  const terms=destinationTerms[topic];
  if(!Array.isArray(terms)||mask<1||mask>=2**terms.length)return null;
  const phrases=terms.filter((_,i)=>mask&(1<<i)).map(key);
  return rows.filter(r=>bestChoice(key(r.title),phrases));
}
function bestChoice(title,phrases){
  const matches=phrases.filter(phrase=>matchesChoice(title,phrase));
  return matches.find(p=>p===title)||matches.find(p=>title.startsWith(p))||
    matches.find(p=>title.includes(p))||matches[0];
}
export function destinationOptions(group){
  const titles=group.items.map(row=>key(row.title));
  return destinationTerms[group.id].filter(term=>{
    const phrase=key(term);
    return titles.some(title=>matchesChoice(title,phrase));
  });
}

// Only compare explicit needs within one jurisdiction. A shared topic alone is too broad.
export function alternatives(rows,source,excluded,profile,day){
  const title=key(source.title);
  const need=[...synonyms.flat(),'장학금','전세자금','아이돌봄','산후조리','난임','취업준비','청년창업']
    .find(word=>title.includes(word));
  if(!need||!source.owner)return [];
  const candidates=rows.filter(r=>!excluded.includes(r.id)&&['A','B'].includes(r.grade)&&
    (key(r.owner)===key(source.owner)||source.district&&source.province&&
      r.province===source.province&&r.district===source.district));
  return search(candidates,need,profile,day).slice(0,3);
}


// Keep the complete list. Only the short list groups near-identical titles by issuer.
export function shortlist(matches,limit=3){
  const unique=new Set(), picks=[];
  const candidates=matches.filter(r=>r.featured);
  const personal=candidates.filter(r=>r.personalMatch);
  const pool=personal.length?personal:candidates;
  for(const row of pool.sort((a,b)=>b.priority-a.priority)){
    const id=key(row.owner)+'/'+key(row.title).replace(/(?:운영|지원사업|사업)$/,'');
    if(unique.has(id))continue;
    unique.add(id);
    picks.push(row);
    if(picks.length===limit)break;
  }
  return picks;
}

export function deadlineInfo(dates,day){
  const [start,end]=dates||[];
  if(!end)return {label:'',days:Infinity};
  const days=Math.round((Date.parse(end)-Date.parse(day))/86400000);
  const label=days<0?'신청 마감':day<start?start.slice(5).replace('-','.')+' 접수 시작':
    days===0?'오늘 마감':days===1?'내일 마감':days<=7?days+'일 후 마감':end.slice(5).replace('-','.')+' 마감';
  return {days,label};
}

// A changed closing date alone does not start a new application.
export function roundOf(group){
  return group.find(r=>r.dates)?.dates;
}
export function currentRound(saved,data){
  const dates=roundOf(data.group);
  if(!saved||!dates||data.quality.grade==='보류')return saved;
  const previousEnd=saved.round?.[1]||saved.submittedAt;
  if(!previousEnd||previousEnd>=dates[0]){
    return saved.round?.[0]===dates[0]&&saved.round[1]===dates[1]?saved:{...saved,round:dates};
  }
  const history=[...(saved.history||[])];
  if(saved.submittedAt)history.push({submittedAt:saved.submittedAt,result:saved.followup==='result',round:saved.round});
  return {...saved,round:dates,history,submittedAt:undefined,followup:undefined,done:[]};
}

// Changes invalidate only the step they affect. Dates are Korean calendar days.
export function planNotices(records,day){
  const plan=records.map(({saved,data})=>{
    saved=currentRound(saved,data);
    const {quality,group,steps}=data;
    const {grade,available}=quality;
    const dates=group.find(r=>r.dates)?.dates;
    const {label,days}=deadlineInfo(dates,day);
    const changed=Object.keys(steps).filter(k=>steps[k]!==saved.steps[k]);
    const next=available.find(k=>changed.includes(k))||available.find(k=>!saved.done.includes(k));
    const blocked=grade==='보류'||days<0;
    const upcoming=dates?.[0]>day;
    const submitted=!!saved.submittedAt;
    const waiting=saved.followup==='waiting'&&!submitted&&quality.missing?.length!==0;
    const urgent=!quality.noForm&&!waiting&&!blocked&&!submitted&&!upcoming&&days<=7;
    const rank=blocked?8:submitted?7:waiting?6:upcoming?6:urgent?0:changed.length?1:!next&&grade!=='C'?4:grade==='C'?3:2;
    return {saved,data,changed,next,blocked,waiting,upcoming,urgent,submitted,days,label,rank};
  });
  return plan.sort((a,b)=>a.rank-b.rank||a.days-b.days);
}

// Only explicit preset searches can be followed. Free text and profile values stay out of the key.
export function watchKey(topic,term){
  const menu=destinationTerms[topic];
  const terms=Array.isArray(term)?term:[term];
  if(!Array.isArray(menu)||!terms.length||!terms.every(t=>menu.includes(t)))return '';
  return topic+'/'+menu.filter(t=>terms.includes(t)).join('/');
}
export function restoreWatches(raw){
  const valid=new Map();
  for(const item of Array.isArray(raw)?raw:[]){
    if(typeof item?.id!=='string'||!Array.isArray(item.seen))continue;
    const [topic,...terms]=item.id.split('/');
    const id=watchKey(topic,terms);
    if(id&&item.id===id){
      const seen=[...new Set(item.seen.filter(s=>typeof s==='string'&&/^(gov|yth|loc|cen)-[\w-]{1,100}$/.test(s)))];
      const versions={},upcoming=[],ends={};
      for(const key of seen){
        const end=item.ends?.[key];
        if(typeof end==='string'&&/^\d{4}-\d\d-\d\d$/.test(end)&&Number.isFinite(Date.parse(end))&&new Date(end).toISOString().slice(0,10)===end)ends[key]=end;
        const rev=item.versions?.[key];
        if(typeof rev==='string'&&/^[a-f0-9]{20}$/.test(rev))versions[key]=rev;
        if(Array.isArray(item.upcoming)&&item.upcoming.includes(key))upcoming.push(key);
      }
      valid.set(id,{id,seen,versions,upcoming,ends});
    }
    if(valid.size===8)break;
  }
  return [...valid.values()];
}
export function watchSnapshot(id,matches,day){
  matches=matches.filter(r=>!(r.dates?.[1]<day));
  return {id,ends:Object.fromEntries(matches.filter(r=>r.dates).map(r=>[r.id,r.dates[1]])),seen:matches.map(r=>r.id),upcoming:matches.filter(r=>r.dates?.[0]>day).map(r=>r.id),
    versions:Object.fromEntries(matches.filter(r=>r.revision).map(r=>[r.id,r.revision]))};
}
export function watchResults(rows,watch,profile,day){
  const [topic,...terms]=watch.id.split('/');
  const seen=new Set(watch.seen), upcoming=new Set(watch.upcoming);
  const all=search(rows,terms,profile,day,true,false,topic).filter(r=>welfareTopic(r.title)===topic);
  const matches=all.filter(r=>!(r.dates?.[1]<day));
  const snapshot=watchSnapshot(watch.id,matches,day);
  const closed=all.filter(r=>!r.paused&&seen.has(r.id)&&r.dates?.[1]<day);
  const present=new Set(all.map(r=>r.id));
  const missing=watch.seen.filter(id=>!present.has(id)).length;
  const eligible=matches.filter(r=>r.recommendable&&r.grade!=='보류'&&!r.timed);
  const started=eligible.filter(r=>(upcoming.has(r.id)||watch.ends?.[r.id]<r.dates?.[0])&&r.dates?.[0]<=day);
  const changed=matches.filter(r=>!r.paused&&watch.versions?.[r.id]&&watch.versions[r.id]!==r.revision&&!started.includes(r));
  return {title:terms.join(' · '),ids:snapshot.seen,snapshot,started,changed,closed,missing,
    fresh:eligible.filter(r=>!seen.has(r.id))};
}
