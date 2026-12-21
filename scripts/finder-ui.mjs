import {todayKST,welfareTopic,welfareTopics,provinces,provinceName,REGION_OPTIONS} from './lib/engine.js';
import {guideTopics} from './jeonbuk-topics.js';
import {assess,rolling} from './directory-quality.js';
import {destinationTerms,queryTerms,search} from './directory-search.js';

if(/^#\/route\/welfare-[a-f0-9]{16}$/.test(location.hash))location.replace('/students.html'+location.hash);
const jb=document.body.hasAttribute('data-regional');
const region='전북특별자치도';
const topics=(jb?guideTopics:welfareTopics).map(({id,name,terms})=>({
  id,name,icon:welfareTopics.find(t=>t.id===id).icon,
  terms:jb?({activity:['정착','전입'],academic:['학자금','대학생','응시료'],campus:['주거','전세','주택','임대','이사비']}[id]||terms):destinationTerms[id]
}));
const compact=s=>s.normalize('NFKC').toLowerCase().replace(/[^가-힣a-z0-9]/g,'');
const agencies={gov:'정부24',cen:'복지로 중앙',loc:'복지로 지자체'};
function source(id){
  const [code,no]=id.split('-');
  const link=code==='gov'?'https://www.gov.kr/portal/rcvfvrSvc/dtlEx/'+no:
    'https://www.bokjiro.go.kr/ssis-tbu/twataa/wlfareInfo/moveTWAT52011M.do?wlfareInfoId='+no+'&wlfareInfoReldBztpCd='+(code==='cen'?'01':'02');
  return {id,source:agencies[code],link};
}
function category(title){
  if(!jb)return welfareTopic(title);
  if(/주택|주거|전세|월세|임대|이사비|중개보수/.test(title))return 'campus';
  if(/전입|지역정착/.test(title))return 'activity';
  if(/학자금|대학|응시료|장학/.test(title))return 'academic';
  return /면접|근로|취업|창업|영농|농업|구직/.test(title)?'learning':'aid';
}
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
const stepHash=async value=>(await hash(new TextEncoder().encode(JSON.stringify(value)))).slice(0,20);
let catalog,province='',district='',profileKey;
const available=(r,day)=>!r.dates||r.dates[1]>=day;
async function read(path){
  if(path==='version'){
    const response=await fetch('/api/health',{cache:'no-store',signal:AbortSignal.timeout(8000)});
    const {finder}=await response.json();
    return {...finder,state:'ready',day:todayKST()};
  }
  if(path==='index'){
    const response=await fetch('/data/finder.json',{cache:'no-cache',signal:AbortSignal.timeout(25000)});
    const bytes=await response.arrayBuffer();
    const digest=await hash(bytes);
    if(!response.ok||digest!==document.body.dataset.finder)throw Error('Release mismatch');
    const {asOf,rows:tuples}=JSON.parse(new TextDecoder().decode(bytes));
    const day=todayKST(),rows=[],byId=new Map();
    for(const [id,title,owner,province,district,period,target,method,docs,dates,second] of tuples){
      const local=province===region&&/청년|대학생|대학원생|학자금대출/.test(title+' '+target)&&!/고등학생 학자금/.test(title);
      const row={id,title,owner,province,district,period,target,method,docs,dates,second,field:category(title),asOf};
      byId.set(id,row);
      if(jb&&!local||!available(row,day))continue;
      row.place=provinceName(province,district)||province;
      row.words=compact(title)+' '+compact(owner)+' '+compact(district);
      row.audienceText=compact(target);
      row.rolling=rolling(row);
      row.grade=assess([{...row,source:agencies[id.slice(0,3)]}],day).grade;
      rows.push(row);
    }
    catalog={day,version:digest.slice(0,16),asOf,state:'ready',rows,byId,groups:topics};
    return catalog;
  }
  const [id,version]=path.split('?v=');
  if(version!==catalog.version)throw Object.assign(Error('Changed'),{status:409});
  const r=catalog.byId.get(id);
  if(!r)throw Object.assign(Error('Missing'),{status:404});
  const group=[{...r,...source(id)}];
  if(r.second)group.push({...source(r.second),title:r.title,owner:r.owner});
  const quality=assess(group,todayKST());
  const [period,conditions,papers,method]=await Promise.all([[r.period,r.dates],r.target,r.docs,[r.method,r.owner]].map(stepHash));
  return {group,quality,ids:group.map(x=>x.id),steps:{period,conditions,papers,method}};
}
function areas(rows,place){
  if(jb)return REGION_OPTIONS.slice(1,-1).map(x=>x[1]);
  return [...new Set(rows.filter(r=>r.place===place&&r.district).map(r=>r.district))].sort((a,b)=>a.localeCompare(b,'ko'));
}
function scope(meta,profile){
  const key=[profile.province,profile.district].join('|');
  if(key!==profileKey){
    profileKey=key;
    province=jb?region:profile.province||'';
    district=areas(meta.rows,province).find(s=>profile.district&&(s===profile.district||s.slice(0,-1)===profile.district||profile.district.startsWith(s)))||'';
  }
  return meta.rows.filter(r=>(!province||r.place===province||r.place==='전남광주통합특별시'&&['전라남도','광주광역시'].includes(province))&&
    (!district||!r.district||r.district===district));
}
const aliases={면접옷:['면접정장','면접복장','면접의상'],면접복장:['면접정장','면접의상'],취업:['구직','면접','일자리','채용'],월세:['임차료'],병원비:['의료비','진료비','치료비'],장학금:['장학','학자금'],생활비:['생계','생활안정'],저축:['적금','통장'],면접정장:['면접복장','면접의상']};
function match(row,word){
  return row.words.includes(word)||word.length>1&&row.audienceText.includes(word)||aliases[word]?.some(w=>row.words.includes(w))||
    !!row.place&&provinceName(word)===row.place;
}
function fields(rows){
  return topics.map(g=>{
    const items=rows.filter(r=>r.field===g.id);
    const choices=g.terms.filter(t=>items.some(r=>match(r,compact(t)))).map(title=>({title}));
    return {...g,items,count:items.length,choices};
  });
}
export function destinations(meta,profile){
  return fields(scope(meta,profile)).filter(g=>g.count);
}
function tag(name,text='',cls=''){
  const el=document.createElement(name);
  el.textContent=text;
  el.className=cls;
  return el;
}
function button(text,action){
  const b=tag('button',text);
  b.type='button';
  b.dataset.action=action;
  return b;
}
function select(label,first,values,value,change){
  const el=tag('select');
  el.setAttribute('aria-label',label);
  el.add(new Option(first,''));
  for(const v of values)el.add(new Option(v,v));
  el.value=value;
  el.onchange=()=>change(el.value);
  return el;
}
function nav(){
  const tabs=tag('nav','','finder-nav');
  tabs.setAttribute('aria-label','정책 모음');
  for(const [label,url,active] of [['전국 복지','/',!jb],['전북 청년','/jeonbuk.html',jb],['대학생','/students.html',false]]){
    const a=tag('a',label);
    a.href=url;
    if(active)a.setAttribute('aria-current','page');
    tabs.append(a);
  }
  return tabs;
}
export const regional={
  title:jb?'전북 청년정책 내비게이션':'전국 복지 내비게이션',
  topics,read,
  clear(){profileKey=undefined;},
  name:id=>topics.find(t=>t.id===id)?.name,
  about(content){
    const sections=content.querySelectorAll('section');
    sections[1].querySelector('p:nth-of-type(2)').textContent='지원 대상과 기간은 담당 기관에서 최종 확인하세요. 경로와 신청 진행 상황은 이 브라우저에만 저장돼요.';
    const text=tag('p','행정안전부 정부24, 한국사회보장정보원 복지로 중앙·지자체 공개자료를 정리했어요. 지역은 소관 기관 기준이며, 지역을 지정하면 지역 미분류 자료는 제외돼요. 전북 청년은 청년·대학생·학자금대출 관련 자료를 선별했어요.');
    sections[2].replaceChildren(tag('h3','자료 범위'),text);
    if(jb){
      const a=tag('a','전북 청년정책 가이드북 게시처 ↗');
      a.href='https://youth.wanju.go.kr/index.wanju?menuCd=DOM_000000113002000000';
      a.target='_blank';a.rel='noopener noreferrer';
      sections[2].append(a);
    }
  },
  show(el,meta,options,store,resultBatch){
    const {profile,browse,term,topic}=options;
    const home=!browse&&!term&&!topic;
    const words=Array.isArray(term)?term.map(compact):queryTerms((term||'').replace(/(면접옷|면접정장|정장|주거비|돌봄)(?:이|가|을|를)(?=\s|$)/g,'$1'));
    const all=scope(meta,profile).filter(r=>!term||(Array.isArray(term)?words.some(w=>match(r,w)):words.length&&words.every(w=>match(r,w))));
    const groups=fields(all);
    const rows=topic?all.filter(r=>r.field===topic):all;
    const heading=tag('h1',home?this.title:[this.name(topic),Array.isArray(term)?term.join(' · '):term].filter(Boolean).join(' · ')||'전체 정책');
    heading.tabIndex=-1;
    const refresh=label=>{
      this.show(el,meta,options,store,resultBatch);
      el.querySelector('select[aria-label="'+label+'"]')?.focus({preventScroll:true});
    };
    const bar=tag('div','','jb-bar');
    if(!jb)bar.append(select('시·도','전국',provinces,province,value=>{
      province=value;district='';refresh('시·도');
    }));
    const places=areas(meta.rows,province);
    if(places.length)bar.append(select('시·군·구',jb?'전북 전체':'시·군·구 전체',places,district,value=>{
      district=value;refresh('시·군·구');
    }));
    const count=tag('strong',rows.length.toLocaleString('ko-KR')+'건');
    count.setAttribute('role','status');
    const reset=button(home?'전체 보기':'처음으로',home?'all-programs':'home');
    reset.className='text-button';
    const line=tag('div','','finder-line');
    line.append(heading,count);
    bar.append(reset);
    const stale=Date.parse(todayKST())-Date.parse(meta.asOf)>=3*86400000;
    const date=tag('small',meta.asOf+' 수집 · '+(stale?'최신 공고 확인 필요 · ':'')+(district?'시·도 공통 포함':province?'소관 기관 기준':'정부24 · 복지로')+' · 접수 확인 필요');
    el.replaceChildren(nav(),line,bar,date);
    if(home){
      const tiles=tag('div','','jb-tiles');
      const order=['aid','learning','activity','academic','campus'];
      for(const g of jb?[...groups].sort((a,b)=>order.indexOf(a.id)-order.indexOf(b.id)):groups){
        const b=button('','directory-topic');
        b.dataset.topic=g.id;
        b.className=g.id;
        const total=tag('span');
        total.innerHTML=store.icon(g.icon);
        total.append(g.count.toLocaleString('ko-KR')+'건');
        b.append(tag('strong',g.name),total);
        tiles.append(b);
      }
      const goals=tag('div','','jb-goals');
      for(const q of (jb?['면접 정장','주거','취업','학자금']:['월세','취업','돌봄','장학금'])){
        if(!all.some(r=>match(r,compact(q))))continue;
        const b=button(q+' 찾기','example');
        b.dataset.query=q;
        goals.append(b);
      }
      el.append(tiles,goals);
    }else if(rows.length){
      const ranked=search(rows,'',{...profile,province,district},meta.day,false,true);
      const literal=words.join('');
      if(literal){
        const weight=r=>compact(r.title).includes(literal)?2:words.some(w=>r.words.includes(w))?1:0;
        ranked.sort((a,b)=>weight(b)-weight(a));
      }
      el.append(...resultBatch(ranked,meta.version));
    }else{
      el.append(tag('p','일치하는 정책이 없어요. 지역을 넓히거나 다른 검색어를 입력하세요.'));
      if(province&&!jb){
        const clear=tag('button','전국에서 다시 찾기','text-button');
        clear.onclick=()=>{province=district='';refresh('시·도');};
        el.append(clear);
      }
    }
    store.map(groups.filter(g=>g.count),topic);
    if(!home&&document.activeElement===document.body)heading.focus({preventScroll:true});
  }
};
