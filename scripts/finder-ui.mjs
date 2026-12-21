import {todayKST,welfareTopic,welfareTopics,provinces,provinceName,REGION_OPTIONS} from './lib/engine.js';
import {guideTopics} from './jeonbuk-topics.js';
import {assess,rolling,isYouthPolicy} from './directory-quality.js';
import {destinationTerms,queryTerms,search} from './directory-search.js';

if(/^#\/route\/welfare-[a-f0-9]{16}$/.test(location.hash))location.replace('/students.html'+location.hash);
const jb=document.body.hasAttribute('data-regional');
const youth=document.body.hasAttribute('data-youth');
const region='전북특별자치도';
const topics=(jb?guideTopics:welfareTopics).map(({id,name,terms})=>({
  id,name,icon:welfareTopics.find(t=>t.id===id).icon,
  terms:jb?({activity:['정착','전입'],academic:['학자금','대학생','응시료'],campus:['주거','전세','주택','임대','이사비']}[id]||terms):destinationTerms[id]
}));
const compact=s=>s.normalize('NFKC').toLowerCase().replace(/[^가-힣a-z0-9]/g,'');
const agencies={gov:'정부24',cen:'복지로 중앙',loc:'복지로 지자체',yth:'온통청년'};
function source(id){
  const [code,no]=id.split('-');
  const link=code==='yth'?'https://www.youthcenter.go.kr/youthPolicy/ythPlcyTotalSearch/ythPlcyDetail/'+no:
    code==='gov'?'https://www.gov.kr/portal/rcvfvrSvc/dtlEx/'+no:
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
    for(const [id,title,owner,province,district,period,target,method,docs,dates,second,age] of tuples){
      const row={id,title,owner,province,district,period,target,method,docs,dates,second,age,field:category(title),asOf};
      byId.set(id,row);
      if((jb||youth)&&!isYouthPolicy(id,title,target)||jb&&province!==region||!available(row,day))continue;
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
  const [period,conditions,papers,method]=await Promise.all([[r.period,r.dates],r.age?[r.target,r.age]:r.target,r.docs,[r.method,r.owner]].map(stepHash));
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
// A native dialog handles focus containment and Escape. Use a sheet on phones
// and position the same control next to the filter on wider screens.
function areaPicker(label,first,values,value,change,icon){
  const trigger=tag('button','','area-trigger');
  trigger.type='button';
  trigger.dataset.area=label;
  trigger.setAttribute('aria-label',label+' 선택, '+(value||first));
  trigger.setAttribute('aria-haspopup','dialog');
  trigger.setAttribute('aria-expanded','false');
  if(value)trigger.classList.add('chosen');
  const arrow=tag('span');
  arrow.innerHTML=icon('down');
  trigger.append(tag('span',value||first),arrow);
  trigger.onclick=()=>{
    const dialog=tag('dialog','','area-picker');
    const heading=tag('h2',label+' 선택');
    heading.id='area-heading';
    dialog.setAttribute('aria-labelledby',heading.id);
    const close=tag('button','','icon-button');
    close.type='button';
    close.setAttribute('aria-label','닫기');
    close.innerHTML=icon('close');
    close.onclick=()=>dialog.close();
    const head=tag('header');
    head.append(heading,close);
    const group=tag('div','','area-options');
    const cols=label==='시·도'?2:3;
    group.dataset.columns=cols;
    const buttons=['',...values].map(name=>{
      const b=tag('button');
      b.type='button';
      b.value=name;
      b.setAttribute('aria-pressed',String(name===value));
      b.append(tag('span',name||(label==='시·군·구'?'전체':first)));
      if(name===value)b.insertAdjacentHTML('beforeend',icon('check'));
      b.onclick=()=>{
        dialog.close();
        if(name!==value)change(name);
      };
      group.append(b);
      return b;
    });
    group.onkeydown=event=>{
      const i=buttons.indexOf(event.target);
      if(i<0)return;
      const next={ArrowRight:i+1,ArrowLeft:i-1,ArrowUp:i-cols,ArrowDown:i+cols,Home:0,End:buttons.length-1}[event.key];
      if(typeof next!=='number')return;
      event.preventDefault();
      buttons[Math.max(0,Math.min(buttons.length-1,next))].focus();
    };
    dialog.append(head,group);
    dialog.addEventListener('click',e=>{
      if(e.target!==dialog)return;
      const r=dialog.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();
    });
    const position=()=>{
      if(!trigger.isConnected){dialog.close();return;}
      const rect=trigger.parentElement.getBoundingClientRect();
      const left=Math.min(rect.left,innerWidth-dialog.offsetWidth-12);
      const top=Math.min(rect.bottom+6,innerHeight-dialog.offsetHeight-12);
      dialog.style.setProperty('--picker-x',Math.max(12,left)+'px');
      dialog.style.setProperty('--picker-y',Math.max(12,top)+'px');
    };
    dialog.onclose=()=>{
      trigger.setAttribute('aria-expanded','false');
      window.removeEventListener('resize',position);
      dialog.remove();
    };
    const current=buttons.find(b=>b.value===value)||buttons[0];
    current.autofocus=true;
    trigger.setAttribute('aria-expanded','true');
    document.body.append(dialog);
    dialog.showModal();
    position();
    current.focus({preventScroll:true});
    current.scrollIntoView({block:'nearest'});
    window.addEventListener('resize',position);
  };
  return trigger;
}
function nav(){
  const tabs=tag('nav','','finder-nav');
  tabs.setAttribute('aria-label','정책 모음');
  for(const [label,url,active] of [['전국 복지','/',!jb&&!youth],['전국 청년','/youth.html',youth],['전북 청년','/jeonbuk.html',jb],['대학생','/students.html',false]]){
    const a=tag('a',label);
    a.href=url;
    if(active)a.setAttribute('aria-current','page');
    tabs.append(a);
  }
  return tabs;
}
export const regional={
  title:jb?'전북 청년정책 내비게이션':youth?'전국 청년정책':'전국 복지 내비게이션',
  topics,read,
  clear(){profileKey=undefined;},
  name:id=>topics.find(t=>t.id===id)?.name,
  about(content){
    const sections=content.querySelectorAll('section');
    sections[1].querySelector('p:nth-of-type(2)').textContent='지원 대상과 기간은 담당 기관에서 최종 확인하세요. 경로와 신청 진행 상황은 이 브라우저에만 저장돼요.';
    const text=tag('p','행정안전부 정부24, 한국사회보장정보원 복지로 중앙·지자체, 한국고용정보원 온통청년 자료를 정리했어요. 지역은 소관 기관 기준이며, 지역을 지정하면 지역 미분류 자료는 제외돼요. 전국 청년과 전북 청년은 온통청년 정책과 다른 출처의 청년·대학생·학자금대출 관련 자료를 함께 보여 드려요.');
    sections[2].replaceChildren(tag('h3','자료 범위'),text);
    content.querySelector('[data-action="confirm-erase"]')?.before(tag('p','정책을 열면 정책 번호로 별점을 조회해요. 평가하면 서버에 정책별 임의 키의 해시와 점수를 저장해요. 참여 건수는 바로 공개하고 평균은 5건부터 보여 드려요. 별점은 검색이나 추천 순위에 반영하지 않아요. 내 기록 지우기와 별개로, 평가한 브라우저에서 별점 옆 취소를 눌러야 해당 점수가 삭제돼요.'));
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
      el.querySelector('[data-area="'+label+'"]')?.focus({preventScroll:true});
    };
    const bar=tag('div','','jb-bar');
    if(!jb)bar.append(areaPicker('시·도','전국',provinces,province,value=>{
      province=value;district='';refresh('시·도');
    },store.icon));
    const places=areas(meta.rows,province);
    if(places.length)bar.append(areaPicker('시·군·구',jb?'전북 전체':'시·군·구 전체',places,district,value=>{
      district=value;refresh('시·군·구');
    },store.icon));
    const count=tag('strong',rows.length.toLocaleString('ko-KR')+'건');
    count.setAttribute('role','status');
    const reset=button(home?'전체 보기':'처음으로',home?'all-programs':'home');
    reset.className='text-button';
    const line=tag('div','','finder-line');
    line.append(heading,count);
    const info=tag('div','','finder-info');
    const stale=Date.parse(todayKST())-Date.parse(meta.asOf)>=3*86400000;
    const basis=district?'시·도 공통 포함':province?'기관 기준':youth?'온통청년 등':'4개 출처';
    const date=tag('small',meta.asOf+' 수집 · '+basis+' · '+(stale?'최신 공고 확인 필요':'접수 확인'));
    info.append(date,reset);
    el.replaceChildren(nav(),line,bar,info);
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
      for(const q of (jb||youth?['면접 정장','주거','취업','학자금']:['월세','취업','돌봄','장학금'])){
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
    store.map(groups,topic);
    if(!home&&document.activeElement===document.body)heading.focus({preventScroll:true});
  }
};

// A separate random key per policy keeps votes independent of profile and route data.
export function addRating(content,id){
  const box=tag('div','','policy-rating');
  const line=tag('div','','rating-line');
  const label=tag('span','이 정책의 별점');
  const status=tag('span','불러오는 중…');
  status.setAttribute('role','status');
  const group=tag('div','','rating-stars');
  group.setAttribute('role','group');
  group.setAttribute('aria-label','내 별점 선택');
  const control=(title,score,cls)=>{
    const b=tag('button',title,cls);
    b.type='button';
    b.onclick=()=>update(score);
    return b;
  };
  const stars=[1,2,3,4,5].map(score=>{
    const b=control('',score,'rating-star');
    b.setAttribute('aria-label',score+'점');
    b.innerHTML='<svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 3.1 6.4 7.1 1-5.1 5 .9 7-6-3.3-6 3.3.9-7-5.1-5 7.1-1Z"/></svg>';
    return b;
  });
  const clear=control('취소',0,'rating-clear');
  clear.setAttribute('aria-label','내 별점 취소');
  const retry=control('다시 확인',undefined,'rating-clear');
  retry.hidden=clear.hidden=true;
  group.append(...stars,clear,retry);
  line.append(label,status);
  box.append(line,group);
  const card=content.closest('details');
  if(card)content.querySelector('.agency-control').after(box);
  else content.append(box);
  const storageKey='stepnav-vote:'+id;
  let busy=false;
  async function update(score){
    if(busy)return;
    busy=true;
    retry.hidden=true;
    for(const b of [...stars,clear])b.disabled=true;
    const write=score!==undefined;
    if(write)status.textContent='저장 중…';
    let key;
    try{
      try{
        key=localStorage.getItem(storageKey);
        if(!/^[a-f0-9]{32}$/.test(key))key=null;
        if(write&&!key){
          key=crypto.randomUUID().replaceAll('-','');
          localStorage.setItem(storageKey,key);
        }
      }catch{
        if(write){status.textContent='브라우저 저장을 허용해 주세요';return;}
      }
      const headers={};
      if(key)headers['X-StepNav-Voter']=key;
      if(write)headers['X-StepNav-Score']=String(score);
      const res=await fetch('/api/ratings?id='+encodeURIComponent(id),{
        method:write?'PUT':'GET',headers,cache:'no-store',referrerPolicy:'origin',
        signal:AbortSignal.timeout(9000)
      });
      if(!res.ok)throw Error(String(res.status));
      const {count,average,mine}=await res.json();
      if(!Number.isInteger(count)||!Number.isInteger(mine))throw Error();
      const participation=count.toLocaleString('ko-KR')+'건 참여';
      if(!count)status.textContent='첫 별점을 남겨 보세요';
      else if(count<5)status.textContent=participation+' · 5건부터 평균 공개';
      else if(Number.isFinite(average))status.textContent='평균 '+average.toFixed(1)+' · '+participation;
      else throw Error('Invalid average');
      label.textContent=mine?'내 별점 '+mine+'점':'이 정책의 별점';
      clear.hidden=!mine;
      if(write&&!mine){
        try{localStorage.removeItem(storageKey);}catch{}
      }
      stars.forEach((b,i)=>{
        b.classList.toggle('filled',i<mine);
        b.setAttribute('aria-pressed',String(i+1===mine));
      });
    }catch(error){
      status.textContent=error.message==='429'?'30초 후 다시 시도해 주세요':write?'저장 여부를 확인해 주세요':'별점 확인 불가';
      retry.hidden=false;
    }finally{
      busy=false;
      for(const b of [...stars,clear])b.disabled=false;
    }
  }
  if(!card||card.open)update();
  if(card)card.addEventListener('toggle',()=>{if(card.open)update();});
}
