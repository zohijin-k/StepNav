import {search,needBucket,roundOf,currentRound,groupTopics,alternatives,destinationTerms,destinationTopic,shortlist,deadlineInfo,planNotices,watchKey,watchSnapshot,restoreWatches,watchResults} from './directory-search.js';
import {todayKST,sourceFreshness,welfareTopic,welfareTopics} from './lib/engine.js';

import {categoryLabel} from './lib/welfare-map.js';

import * as edition from './jeonbuk-ui.js';
const {regional,guideInfo,destinations}=edition;

let listing;
const pools=new WeakMap();
async function read(path){
  if(regional.read)return regional.read(path);
  const response=await fetch('/local-directory/'+path,{cache:'no-store',signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw Object.assign(Error('directory unavailable'),{status:response.status});
  return response.json();
}
function node(tag,text,cls){
  const el=document.createElement(tag);
  if(text)el.textContent=text;
  if(cls)el.className=cls;
  return el;
}
const phases={
  period:{title:'접수 시기 확인',keys:[]},
  conditions:{title:'지원 조건 확인',keys:[['target','지원 대상'],['rule','선정 기준']]},
  papers:{title:'제출 서류 확인',keys:[['docs','서류 안내']]},
  method:{title:'신청 방법 확인',keys:[['method','신청 방법'],['desk','접수 기관'],['contact','문의처']]}
};
const labels={period:'신청 기간',conditions:'지원 대상',papers:'필요한 서류',method:'신청 방법'};
let store;
function action(text,handler,cls='text-button'){
  const button=node('button',text,cls);
  button.type='button';
  button.addEventListener('click',handler);
  return button;
}
function evidence(data,phase,blocked){
  const {keys}=phases[phase];
  const section=node('section');
  if(phase==='period'){
    const period=data.multiple?data.period:data.dates?.join(' ~ ')||data.period||'';
    // Some providers put a venue (e.g. a welfare centre) in the deadline column.
    if(!/상시|연중|수시|매년|매월|매주|분기|소진|마감|공고|모집|이내|이후|이전|까지|\d\s*(?:년|월|일|[./-]\s*\d)/.test(period))return null;
    section.append(node('strong','신청 기간'),node('p',period));
  }
  if(phase==='conditions'&&data.age)section.append(node('strong','지원 연령'),node('p',data.age.join('~')+'세'));
  for(const [field,label] of keys){
    if(!data[field])continue;
    const value=data[field].replace(/^[○◦]\s*/gm,'').trim();
    if(field==='docs'&&/^(?:해당(?:사항)?없음|없음|불필요)$/.test(value.replace(/\s/g,''))){
      section.append(node('p','별도로 제출할 서류가 없습니다.'));
    }else if(value&&(field!=='rule'||data[field]!==data.target)){
      section.append(node('strong',label),node('p',value));
    }
  }
  if(phase==='papers'&&data.related?.length){
    const related=node('details');
    related.append(node('summary','제출 전 · 관련 서류 발급 방법'),
      node('p','제출 대상과 발급일 제한을 먼저 확인한 뒤, 필요한 서류만 준비하세요.'));
    for(const [title,method] of data.related)related.append(node('p',title+' · '+(method||'발급 방법 확인 필요')));
    related.append(node('small','행정안전부 민원안내 2025.12 · 제출 필요 여부는 공고 확인'));
    section.append(related);
  }
  if(phase==='method'&&!blocked&&!data.asOf)appendOfficialLink(section,data);
  return section.childElementCount?section:null;
}
function appendOfficialLink(section,data){
  if(!data.link)return;
  const url=new URL(data.link);
  if(url.protocol==='https:'&&/\.(go|gov)\.kr$/.test(url.hostname)&&!url.username&&!url.password){
    const link=node('a',(data.asOf&&data.id.startsWith('yth-')?'온통청년 상세 안내':data.asOf&&data.id.startsWith('gov-')?'정부24 상세 안내':data.source?.startsWith('복지로')?'복지로 상세 안내':url.hostname+(/^(yth|gov)-/.test(data.id)?' 신청 사이트 안내':' 출처 안내'))+' ↗');
    link.href=url.href;
    link.target='_blank';
    link.rel='noopener noreferrer';
    section.append(link);
  }
}
function iconButton(name,handler,cls){
  const button=action('',handler,cls);
  button.innerHTML=store.icon(name);
  button.append(node('span'));
  return button;
}
function setSaveAction(button,saved,title){
  const label=saved?'저장 해제':'경로 저장';
  button.lastElementChild.textContent=label;
  button.toggleAttribute('data-saved',!!saved);
  button.setAttribute('aria-label',title+' '+label);
}
const phaseNames={period:'기간',conditions:'대상',papers:'서류',method:'신청'};
const hints={
  period:'오늘 신청할 수 있는지 시작일과 마감일을 살펴보세요.',
  conditions:'아래 지원 대상과 선정 기준이 내 상황에 맞는지 확인하세요.',
  papers:'제출할 서류와 발급처를 확인하고 필요한 서류를 준비하세요.',
  method:'접수 기관과 신청 방법을 확인한 뒤 해당 기관에서 신청하세요.'
};
// A sparse notice can lead to an inquiry, but it cannot certify application steps.
function inquiryGuide(content,footer,row,data,contact,source,requested){
  const {group,quality:{available,missing}}=data;
  const first=group[0];
  const questions={
    period:'현재 모집 중인가요? 신청 기간을 알려 주세요.',
    conditions:'지원 대상과 선정 기준은 어떻게 되나요?',
    papers:'어떤 서류를 준비해야 하나요?',
    method:data.quality.noForm?'별도 신청 없이 지원받는 조건과 예외가 있나요?':'어디에서 어떻게 신청하나요?'
  };
  const stops=[];
  for(const key of available){
    const sources=group.map(r=>evidence(r,key,false)).filter(Boolean);
    if(sources.length)stops.push({title:phases[key].title,short:phaseNames[key],sources});
  }
  const inquiry=node('section');
  inquiry.append(node('strong',contact));
  for(const r of group)if(r.contact)inquiry.append(node('p','문의처 · '+r.contact));
  const lines=missing.map(k=>questions[k]);
  for(const line of lines)inquiry.append(node('p',line));
  if(!first.asOf&&!available.includes('method'))for(const row of group)appendOfficialLink(inquiry,row);
  stops.push({title:'담당 기관에 문의하기',short:'문의',sources:[inquiry]});
  const text=['안녕하세요. ‘'+first.title+'’에 대해 문의드립니다.',...lines].join('\n');
  const copy=action('문의 내용 복사',async()=>{
    try{await navigator.clipboard.writeText(text);store.toast('문의 내용을 복사했어요.');}
    catch{window.prompt('문의 내용을 복사하세요.',text);}
  },'button primary');
  const wrap=node('div',null,'agency-track');
  const nav=node('div',null,'agency-phases');
  nav.setAttribute('role','group');
  nav.setAttribute('aria-label','신청 전 확인할 내용');
  const stage=node('div',null,'agency-stage');
  const tabs=stops.map(({short,title},i)=>{
    const tab=action(short,()=>select(i),'agency-phase');
    tab.setAttribute('aria-label',title);
    return tab;
  });
  nav.append(...tabs);
  wrap.append(nav,footer,stage,source);
  content.replaceChildren(wrap);
  const route={id:row.id,title:first.title,category:first.guide?.topic||first.field||welfareTopic(first.title),
    steps:stops.map(({title,short})=>({title,short}))};
  function select(index,focus=true){
    const stop=stops[index];
    tabs.forEach((tab,i)=>{
      if(i===index)tab.setAttribute('aria-current','step');
      else tab.removeAttribute('aria-current');
    });
    const title=node('h3',stop.title);
    title.tabIndex=-1;
    stage.replaceChildren(title,...stop.sources);
    const last=index===stops.length-1;
    if(!last)stage.append(node('p','다음 단계에서 '+contact+'에 물어볼 내용을 확인하세요.','agency-hint'));
    const previous=action('이전 단계',()=>select(index-1),'button subtle');
    previous.disabled=!index;
    const next=last?copy:action(!first.guide||index===stops.length-2?'문의 내용 보기':'다음 단계',()=>select(index+1),'button primary');
    footer.replaceChildren(...(stops.length>1?[previous,next]:[next]));
    store.guideMap(route,[],index);
    if(focus){title.focus({preventScroll:true});store.scrollToStep();}
  }
  select(requested==='inquiry'||store.list().find(r=>r.id===row.id)?.followup?stops.length-1:0,false);
}
function unbookmark(old){
  if(old.submittedAt||old.followup||old.history?.length){
    store.toast('신청·문의 기록은 나의 경로에 보관했어요.');
    return store.set(store.list().map(r=>r.id===old.id?{...old,archived:true}:r));
  }
  return store.set(store.list().filter(r=>r.id!==old.id));
}
function showHistory(container,saved){
  for(const h of saved.history||[])container.append(node('p','이전 회차 · '+h.submittedAt+' 신청 · '+(h.result?'결과 확인':'결과 대기')));
}
function localStatus(saved){
  return saved.submittedAt?saved.submittedAt+' 신청 · '+(saved.followup==='result'?'결과 확인':'결과 대기'):
    saved.followup==='waiting'?'답변 대기':saved.followup==='preparing'?'서류 준비 중':'확인한 단계 '+saved.done.length+'개';
}
function localCard(saved){
  const item=node('details');
  const heading=node('summary');
  heading.append(node('strong',saved.title),node('small',localStatus(saved)));
  item.append(heading);
  showHistory(item,saved);
  if(saved.archived){
    item.append(action('경로 다시 저장',async()=>{
      if(await store.set(store.list().map(r=>r.id===saved.id?{...r,archived:undefined}:r)))store.render();
    }),action('보관 기록 삭제',async()=>{
      if(window.confirm('이 공고의 모든 신청·문의 기록을 삭제할까요? 복구할 수 없어요.')&&
        await store.set(store.list().filter(r=>r.id!==saved.id)))store.render();
    }));
  }
  return item;
}
function track(content,row,data,fromSaved,footer=null,requested=''){
  const inGuide=!!footer;
  const {group,steps,ids,quality}=data;
  const {grade,available,missing,reasons,noDocs}=quality;
  const guided=['A','B'].includes(grade);
  const blocked=grade==='보류';
  const closed=group.some(r=>r.dates&&r.dates[1]<todayKST());
  const first=group[0];
  const item=content.parentElement;
  const noForm=quality.noForm;
  const stored=()=>store.list().find(r=>r.id===row.id)||store.list().find(r=>ids.includes(r.id));
  const record=()=>stored()?.archived?undefined:currentRound(stored(),data);
  const initial=record();
  const wrap=node('div',null,'agency-track');
  const head=node('div',null,'agency-control');
  const progress=node('strong');
  const message=node('p',null,'agency-notice');
  message.setAttribute('role','status');
  message.tabIndex=-1;
  function saveRecord(){
    const archived=stored();
    if(archived){
      store.set(store.list().map(r=>r.id===archived.id?{...r,archived:undefined}:r));
      return true;
    }
    if(store.list().length>=100){store.toast('기관 경로는 100개까지 저장할 수 있어요.');return false;}
    store.set([{id:row.id,title:first.title.slice(0,160),steps,done:[],grade,round:roundOf(group)},...store.list()]);
    return true;
  }
  const start=iconButton('route',()=>{
    if(!record()&&!saveRecord())return;
    store.guide(record().id);
  },'button primary agency-start');
  const save=iconButton('bookmark',()=>{
    const old=record();
    if(old){
      unbookmark(old);
      if(fromSaved){store.render();return;}
    }else if(!saveRecord())return;
    if(item.closest('.watch-list')){store.render();return;}
    paint();
  },'button subtle agency-save');
  // Manual application records are independent of the preparation checklist.
  const applied=action('',()=>{
    const old=record();
    if(!old)return;
    const revised={...old,followup:undefined,submittedAt:old.submittedAt?undefined:todayKST()};
    store.set(store.list().map(r=>r.id===old.id?revised:r));
    if(inGuide&&(inquiry||requested==='inquiry'))store.render();
    else paint();
  },'button subtle record-submission');
  const actions=node('div',null,'agency-actions');
  actions.append(save,start);
  actions.hidden=inGuide;
  head.append(actions,progress);
  wrap.append(head,message);
  const contact=group.find(r=>r.desk)?.desk||first.owner||'담당 기관';
  const missingInfo=node('div',null,'agency-contact');
  const source=[...new Set(group.map(r=>r.source).filter(Boolean))].join(' · ');
  const inquiry=grade==='C'&&!closed;
  if(first.guide&&inGuide)missingInfo.append(guideInfo(first));
  if(noForm)missingInfo.append(node('p','별도 신청 없이 지원될 수 있어요. 지급 조건은 기관에 확인하세요.'));
  if(first.asOf)for(const r of group)appendOfficialLink(missingInfo,r);
  if(!first.asOf&&!available.includes('method')&&!blocked&&inGuide&&!inquiry){
    for(const r of group){
      if(r.contact)missingInfo.append(node('p','문의처 · '+r.contact));
      appendOfficialLink(missingInfo,r);
    }
  }
  if(!blocked&&!closed&&!noForm&&missing.length&&!(inGuide&&inquiry)){
    const what=missing.map(k=>k==='period'&&group.some(r=>r.period==='수시')?'이번 접수 일정':labels[k]).join(', ');
    const particle=missing.at(-1)==='papers'?'는 ':'은 ';
    missingInfo.append(node('p',what+particle+contact+'에 문의해 주세요.'));
  }
  if(!group.some(r=>r.link)&&!closed){
    const copy=action('공고 검색어 복사',async()=>{
      const query=[first.owner,first.title].filter(Boolean).join(' ');
      try{await navigator.clipboard.writeText(query);store.toast('공고 검색어를 복사했어요.');}
      catch{window.prompt('공고 검색어를 복사하세요.',query);}
    });
    missingInfo.append(copy);
  }
  if(source)missingInfo.append(node('small','출처 · '+source+(first.asOf?' · '+first.asOf+' 수집':'')+(first.owner?' · '+first.owner:'')));
  const follow=node('div',null,'agency-followup');
  function updateFollowup(){
    const old=record();
    follow.replaceChildren();
    if(!old)return;
    showHistory(follow,old);
    const change=async followup=>{
      const saved=record();
      if(!saved)return;
      await store.set(store.list().map(r=>r.id===saved.id?{...saved,followup}:r));
      if(inGuide&&(inquiry||requested==='inquiry'))store.render();
      else paint();
    };
    if(old.submittedAt){
      const result=old.followup==='result';
      follow.append(node('p',old.submittedAt+' 신청 · '+(result?'결과 확인':'결과 대기')),
        action(result?'결과 대기로 변경':'결과를 확인했어요',()=>change(result?undefined:'result')));
    }else if(noForm&&!blocked){
      if(old.followup)follow.append(action('문의 상태 초기화',()=>change(undefined)));
    }else if(!blocked&&(missing.length||old.followup)){
      const waiting=old.followup==='waiting', preparing=old.followup==='preparing';
      if(waiting||preparing)follow.append(node('p',waiting?'문의 완료 · 답변 대기':'답변 확인 · 서류 준비 중'));
      follow.append(action(waiting?'답변 확인 후 서류 준비':'문의했어요 · 답변 대기',()=>change(waiting?'preparing':'waiting')));
      if(waiting||preparing)follow.append(action('문의 상태 초기화',()=>change(undefined)));
    }
  }
  missingInfo.append(follow);
  updateFollowup();
  if(inGuide&&(inquiry||requested==='inquiry'&&!blocked&&missing.length)){
    if(initial?.followup==='preparing'||initial?.submittedAt)missingInfo.append(applied);
    applied.textContent=initial?.submittedAt?'신청 기록 취소':'기관에 신청했어요';
    applied.hidden=!initial?.submittedAt&&(noForm||group.some(r=>r.dates?.[0]>todayKST()));
    inquiryGuide(content,footer,row,data,contact,missingInfo,requested);
    return;
  }
  const acknowledge=action('자료 변경 확인',()=>{
    const old=record();
    if(!old)return;
    const revised={...old,grade,title:first.title.slice(0,160),steps,
      done:old.done.filter(k=>available.includes(k)&&old.steps[k]===steps[k])};
    store.set(store.list().map(r=>r.id===old.id?revised:r));
    paint();
  });
  wrap.append(acknowledge);
  const controls={};
  const walkthrough=inGuide&&guided&&!closed&&available.length>0;
  const nav=node('div',null,'agency-phases');
  const stage=node('div',null,'agency-stage');
  let activePhase;
  const finish=node('button','나의 경로','button primary');
  finish.type='button';
  finish.dataset.view='journeys';
  const previous=action('이전 단계',()=>{
    const keys=Object.keys(controls);
    selectStep(keys[keys.indexOf(activePhase)-1]);
  },'button subtle');
  function selectStep(key,focus=true){
    const selected=controls[key];
    if(!selected)return;
    activePhase=key;
    const keys=Object.keys(controls);
    const index=keys.indexOf(key);
    const pending=keys.filter(k=>!controls[k].done);
    for(const k of keys){
      const c=controls[k];
      if(k===key)c.tab.setAttribute('aria-current','step');
      else c.tab.removeAttribute('aria-current');
      c.tab.classList.toggle('done',!pending.includes(k));
      c.tab.setAttribute('aria-label',phases[k].title+(pending.includes(k)?'':' · 완료'));
    }
    // The map follows the open tab. Viewing a stop never marks it complete.
    if(item.isConnected){
      store.guideMap({
        id:row.id,title:first.title,category:first.field||welfareTopic(first.title),
        steps:keys.map(k=>({title:phases[k].title,short:phaseNames[k]}))
      },keys.flatMap((k,i)=>controls[k].done?[i]:[]),pending.length?index:-1);
    }
    previous.disabled=index===0;
    const checked=!pending.includes(key);
    const later=keys.slice(index+1).concat(keys.slice(0,index));
    const next=later.find(k=>pending.includes(k));
    const nextLabel=next?'다음 · '+(next==='papers'&&noDocs?'서류 안내':labels[next]):'안내 마치기';
    const advance=checked&&next?action(nextLabel,()=>selectStep(next),'button primary'):selected.check;
    selected.check.textContent=checked?'완료 표시 취소':nextLabel;
    selected.check.className=checked?'text-button agency-undo':'button primary';
    if(!checked)selected.check.setAttribute('aria-label',labels[key]+' 확인 후 '+nextLabel);
    else selected.check.removeAttribute('aria-label');
    footer.replaceChildren(previous,pending.length?advance:finish);
    const prompt=key==='papers'&&noDocs?'추가 서류가 필요한 예외에 해당하는지 살펴보세요.':key==='method'&&noForm?'별도 신청이 필요한지 아래 안내에서 예외 조건을 살펴보세요.':hints[key];
    stage.replaceChildren(selected.title,node('p',prompt,'agency-hint'),...selected.sources);
    if(key==='method'&&!noForm){
      stage.append(node('p','기관에서 신청을 마친 뒤에만 기록해 주세요.','agency-hint'),applied);
    }
    if(checked)stage.append(selected.check);
    else stage.append(node('p',next?'다음 단계로 이동하면 이 단계를 완료로 표시해요.':'안내를 마쳐도 신청은 접수되지 않아요.','agency-effect'));
    if(focus){
      selected.title.focus({preventScroll:true});
      store.scrollToStep();
    }
  }
  for(const [phase,info] of Object.entries(phases)){
    const title=node(walkthrough?'h3':'summary',info.title);
    const sources=group.map(r=>evidence(r,phase,blocked)).filter(Boolean);
    if(!sources.length||walkthrough&&!available.includes(phase))continue;
    const check=action('확인했어요',()=>{
      const old=record();
      if(!old||check.disabled)return;
      const done=old.done.includes(phase)&&old.steps[phase]===steps[phase]
        ?old.done.filter(k=>k!==phase):[...new Set([...old.done,phase])];
      const revised={...old,done,grade,title:first.title.slice(0,160),steps:{...old.steps,[phase]:steps[phase]}};
      store.set(store.list().map(r=>r.id===old.id?revised:r));
      paint(!walkthrough);
      if(walkthrough){
        const keys=Object.keys(controls);
        const following=keys.slice(keys.indexOf(phase)+1).concat(keys);
        const next=following.find(k=>!controls[k].done);
        selectStep(done.includes(phase)&&next?next:phase);
      }
    },'button');
    if(walkthrough){
      const tab=action(phaseNames[phase],()=>selectStep(phase),'agency-phase');
      nav.append(tab);
      title.tabIndex=-1;
      controls[phase]={title,check,sources,tab};
    }else{
      const item=node('details');
      item.append(title,...sources,check);
      wrap.append(item);
      controls[phase]={title,check,item};
    }
  }
  if(!walkthrough)wrap.append(applied);
  wrap.append(missingInfo);
  if(walkthrough){
    head.after(nav,footer,stage);
    nav.setAttribute('role','group');
    nav.setAttribute('aria-label','확인할 항목');
  }
  function paint(refreshStep=true){
    updateFollowup();
    const saved=record();
    const diff=Object.keys(phases).filter(k=>saved&&saved.steps[k]!==steps[k]);
    const done=(saved?.done||[]).filter(k=>available.includes(k)&&!diff.includes(k));
    const changed=saved?.grade&&saved.grade!==grade;
    acknowledge.hidden=blocked||!saved||!(changed||diff.some(k=>!guided||!available.includes(k)));
    progress.hidden=!inGuide&&(!saved||!guided||!done.length);
    progress.textContent=progress.hidden?'':'완료한 단계 '+done.length+' / '+available.length;
    applied.hidden=!saved||(!saved.submittedAt&&(closed||noForm||blocked||saved.followup!=='preparing'&&(!guided||!available.includes('method')||!inGuide&&!done.includes('method'))||
      group.some(r=>r.dates?.[0]>todayKST())));
    applied.setAttribute('aria-pressed',String(!!saved?.submittedAt));
    applied.textContent=saved?.submittedAt?'신청 기록 취소':'기관에 신청했어요';
    setSaveAction(save,saved,first.title);
    save.disabled=blocked&&!saved;
    start.hidden=inGuide||closed||(!guided&&!inquiry);
    start.lastElementChild.textContent=inquiry?'길찾기':done.length===available.length?'안내 다시 보기':done.length?'안내 이어가기':'안내 시작';
    message.textContent=closed?'신청이 마감됐어요. 다음 모집 일정을 '+contact+'에 문의해 주세요.':
      blocked?(reasons.includes('이전 연도 공고')?'지난해까지의 공고예요.':'최신 신청 조건을 확인할 수 없어요.')+' '+contact+'에 새 공고를 문의해 주세요.':
      changed||diff.length?'공고가 바뀌었어요. 변경된 항목을 다시 확인해 주세요.':
      noForm?'':
      guided&&done.length===available.length?'안내를 모두 확인했어요. 신청은 접수 기관에서 진행해 주세요.':'';
    message.hidden=!message.textContent;
    if(walkthrough&&!message.hidden)footer.after(message);
    for(const [key,{title,check}] of Object.entries(controls)){
      const checked=done.includes(key);
      title.textContent=(key==='method'&&noForm?'별도 신청 필요 여부 확인':phases[key].title)+(diff.includes(key)?' · 변경됨':checked?' · 완료':'');
      check.hidden=!saved||!guided||closed||!available.includes(key);
      check.textContent=checked?'확인 취소':'확인했어요';
      controls[key].done=checked;
      if(!walkthrough)check.setAttribute('aria-pressed',String(checked));
    }
    if(refreshStep&&walkthrough&&activePhase)selectStep(activePhase,false);
    if(fromSaved&&saved&&!inGuide){
      item.record={saved,data};
      updateStatus(item,saved,steps,quality);
      item.reorder?.();
    }
  }
  const compare=node('details',null,'agency-alternatives');
  const otherHeading=node('summary',closed?'마감된 공고 대신 다른 공고 찾기':'비슷한 공고 찾기');
  otherHeading.insertAdjacentHTML('afterbegin',store.icon('search'));
  compare.append(otherHeading);
  compare.addEventListener('toggle',async()=>{
    if(!compare.open||compare.childElementCount>1)return;
    let rows;
    try{rows=await candidates(await index());}
    catch{compare.append(node('p','다른 공고를 확인할 수 없어요. 잠시 후 다시 검색하세요.'));return;}
    if(!compare.isConnected)return;
    const options=alternatives(rows,first,ids,store.profile(),todayKST()).filter(r=>r.recommendable);
    const topic=(first.field?regional.topics:welfareTopics).find(t=>t.id===(first.field||welfareTopic(first.title)));
    const browse=action(categoryLabel(topic.name)+' 전체 보기',()=>store.browseTopic(topic.id));
    if(!options.length){
      compare.append(node('p','같은 지역에서 비슷한 공고를 찾지 못했어요.'),browse);
      return;
    }
    compare.append(node('p','같은 지역의 공고예요. 지원 대상과 접수 기간을 비교해 보세요.'));
    for(const option of options){
      const link=action(option.title+' · '+option.owner,()=>store.find(option.title));
      compare.append(link);
    }
    compare.append(browse);
  });
  item.refreshRecord=paint;
  paint();
  const next=Object.keys(controls).find(k=>initial&&initial.steps[k]!==steps[k])??
    Object.keys(controls).find(k=>!initial?.done.includes(k));
  if(walkthrough)selectStep(controls[requested]?requested:next||Object.keys(controls).at(-1),false);
  else if(!fromSaved&&controls.conditions)controls.conditions.item.open=true;
  else if(next)controls[next].item.open=true;
  content.replaceChildren(wrap);
  if(first.guide)head.after(guideInfo(first));
  else if(!blocked||closed)content.append(compare);
}

function updateStatus(item,saved,steps,{grade,available,reasons}){
  const changes=Object.keys(phases).filter(k=>saved.steps[k]!==steps[k]);
  const done=saved.done.filter(k=>available.includes(k)&&!changes.includes(k));
  const status=!changes.length&&saved.grade&&saved.grade!==grade?['안내 항목 변경']:[];
  if(saved.submittedAt)status.push(saved.submittedAt+' 신청 기록 · '+(saved.followup==='result'?'결과 확인':'결과 대기'));
  else if(saved.followup)status.push(saved.followup==='waiting'?'답변 대기':'서류 준비 중');
  if(reasons.some(reason=>reason.includes('마감')))status.push('신청 마감');
  if(changes.length)status.push('변경 · '+changes.map(k=>phases[k].title).join(', '));
  else if(!saved.submittedAt&&['A','B'].includes(grade))status.push('준비 '+done.length+'/'+available.length);
  else if(grade==='C'&&!saved.followup)status.push('문의 내용 보기');
  else if(grade==='보류'&&!status.length)status.push('최신 공고 확인');
  item.querySelector('summary small').textContent=status.join(' · ');
}
function result(row,version,fromSaved=false,existing=null){
  // Keep the live disclosure and its focus if it was opened during the fetch.
  const item=existing||node('details');
  const heading=existing?.firstElementChild||node('summary');
  if(existing){
    for(const p of existing.querySelectorAll(':scope > p'))p.remove();
    heading.replaceChildren();
  }
  const area=[row.province,row.district].filter(Boolean).join(' ');
  const category=welfareTopics.find(topic=>topic.id===welfareTopic(row.title))?.name;
  const caption=row.field?[row.owner,row.id.startsWith('yth-')?'온통청년':regional.name(row.field),...row.notes.filter(n=>/관련|연령|세/.test(n))].join(' · '):row.topic?[row.area,row.category,row.closedRounds?'지난 '+row.closedRounds+'회 종료 · 새 모집 미확인':'모집 미확인',...row.reasons].join(' · '):[categoryLabel(category),area||row.owner].filter(Boolean).join(' · ');
  heading.append(node('strong',row.title),node('small',fromSaved?localStatus(row)+' · 최신 자료 확인 중…':caption));
  if(row.topic&&row.benefit)heading.append(node('span',row.benefit,'jb-preview'));
  if(row.field&&row.target)heading.append(node('span',row.target,'jb-preview'));
  if(row.field){
    const status=row.dates?deadlineInfo(row.dates,todayKST()).label:row.rolling?'자료상 상시 · 접수 확인 필요':'모집 기간 확인 필요';
    heading.append(node('span',status,'match-reason'));
  }else if(!row.topic&&!fromSaved&&!row.featured){
    const age=row.notes?.find(note=>note.includes('연령 범위 밖'));
    const info=[age,row.related?'생활비 관련 지원':null,row.check,row.multiple?'회차별 일정':null,
      row.inquiry?(!row.dates&&!row.rolling?'모집 기간 문의':'접수처 문의'):deadlineInfo(row.dates,todayKST()).label].filter(Boolean);
    if(info.length)heading.append(node('span',info.join(' · '),'match-reason'));
  }
  if(!existing)item.append(heading);
  let loading;
  async function load(){
    const content=node('div','기관 정보 확인 중…');
    item.append(content);
    try{
      const data=await read(row.id+'?v='+version);
      if(!item.isConnected)return;
      if(fromSaved){
        heading.querySelector('strong').textContent=data.group[0].title;
        item.dataset.topic=data.group[0].guide?.topic||data.group[0].field||welfareTopic(data.group[0].title);
      }
      track(content,row,data,fromSaved);
      if(edition.addRating)edition.addRating(content,row.id);
    }catch(error){
      const missing=error.status===404&&fromSaved;
      const text=missing?'최신 목록에 없음 · 마감 여부는 담당 기관에 확인하세요.':
        error.status===409?'자료가 갱신됐어요. 새 목록에서 다시 확인하세요.':'정보를 불러오지 못했어요.';
      content.textContent=text;
      if(fromSaved){
        heading.querySelector('small').textContent=localStatus(row)+' · '+text;
        showHistory(content,row);
      }
      if(missing){
        const remove=iconButton('bookmark',()=>{
          unbookmark(row);
          store.render();
        },'button subtle agency-save');
        setSaveAction(remove,true,row.title);
        content.append(remove);
      }
      else content.append(action('다시 불러오기',()=>{listing=null;store.render();}));
    }
  }
  item.addEventListener('toggle',async()=>{
    if(!item.open)return;
    await (loading??=load());
    if(item.open&&item.isConnected)store.reveal(item);
  });
  if(fromSaved)item.load=()=>loading??=load();
  return item;
}

class DirectoryGuide extends HTMLElement {
  async show(saved,footer,requested){
    this.textContent='안내를 불러오는 중…';
    try{
      const {version}=await index();
      const data=await read(saved.id+'?v='+version);
      if(!this.isConnected)return;
      this.previousElementSibling.textContent=data.group[0].title;
      this.closest('.agency-guidance').querySelector('h1').textContent=data.quality.grade==='C'?'신청 전 확인':'신청 안내';
      const content=node('div');
      this.replaceChildren(content);
      track(content,saved,data,true,footer,requested);
      if(edition.addRating)edition.addRating(content,saved.id);
      if(!content.querySelector('.agency-phase'))store.map(groupTopics([data.group[0]]),welfareTopic(data.group[0].title));
    }catch(error){
      if(!this.isConnected)return;
      this.textContent=error.status===404?'최신 목록에서 공고를 찾지 못했어요. 저장한 기록은 유지됩니다.':'기관 자료를 불러오지 못했어요.';
      this.append(action('다시 불러오기',()=>{listing=null;store.render();}));
    }
  }
}
customElements.define('directory-guide',DirectoryGuide);

function watchButton(container,key,matches){
  const button=action('',async()=>{
    const list=store.watches();
    const active=list.some(w=>w.id===key);
    if(!active&&list.length>=8){store.toast('새 공고는 최대 8개 검색까지 추적할 수 있어요.');return;}
    const records=active?list.filter(w=>w.id!==key):[...list,watchSnapshot(key,matches,todayKST())];
    if(await store.watch(records))store.toast(active?'새 공고 알림을 껐어요.':'앱을 열면 새 공고와 접수 시작, 변경을 알려드려요.');
    paint();
  },'text-button watch-toggle');
  function paint(){
    const active=store.watches().some(w=>w.id===key);
    button.setAttribute('aria-pressed',String(active));
    button.innerHTML=store.icon(active?'check':'clock');
    button.append(document.createTextNode(active?'새 공고 알림 중':'새 공고 알림'));
  }
  paint();
  container.refreshWatch=paint;
  return button;
}

function watchList(rows,version){
  const section=node('section',null,'watch-list');
  section.append(node('h2','새 공고 알림'));
  for(const w of store.watches()){
    const {fresh,started,changed,closed,missing,snapshot,title}=watchResults(rows,w,store.profile(),todayKST());
    const block=node('details');
    const summary=node('summary');
    const groups=[['새 공고',fresh],['접수 시작',started],['내용 변경',changed],['자료상 마감',closed]].filter(([,items])=>items.length);
    summary.append(node('strong',title));
    if(missing){
      section.dataset.fresh='true';
      summary.append(node('small','목록에서 빠진 공고 '+missing+'건 · 마감 여부 확인 필요'));
    }
    if(!groups.length&&!missing)summary.append(node('small','새 공고 없음'));
    block.append(summary);
    for(const [label,items] of groups){
      section.dataset.fresh='true';
      summary.append(node('small',label+' '+items.length+'건'));
      block.append(node('h3',label),...resultBatch(items,version));
    }
    const controls=node('div',null,'watch-controls');
    if(groups.length||missing)controls.append(action('모두 읽음',()=>{
      store.watch(store.watches().map(old=>old.id===w.id?snapshot:old));
      store.render();
    }));
    controls.append(action('알림 끄기',()=>{
      store.watch(store.watches().filter(old=>old.id!==w.id));
      store.render();
    }));
    block.append(controls);
    section.append(block);
  }
  return section;
}

function prepareTogether(picks,version){
  const button=action('공고 '+picks.length+'개 저장하고 순서 보기',async()=>{
    if(button.disabled)return;
    button.disabled=true;
    try{
      const data=await Promise.all(picks.map(r=>read(r.id+'?v='+version)));
      if(!button.isConnected)return;
      const list=store.list().map(r=>r.archived&&data.some(d=>d.ids.includes(r.id))?{...r,archived:undefined}:r);
      const extra=[];
      for(const {group,steps,ids,quality} of data){
        if(quality.grade==='보류')throw Error('refresh');
        if([...list,...extra].some(saved=>ids.includes(saved.id)))continue;
        extra.push({id:group[0].id,title:group[0].title.slice(0,160),grade:quality.grade,steps,done:[],round:roundOf(group)});
      }
      if(extra.length+list.length>100){store.toast('기관 경로는 100개까지 저장할 수 있어요.');return;}
      if(!await store.set([...extra,...list]))return;
      if(button.isConnected)store.journeys();
    }catch{store.toast('공고가 바뀌었거나 연결이 끊겼어요. 새로고침 후 다시 시도하세요.');}
    finally{button.disabled=false;}
  },'button subtle prepare-together');
  button.insertAdjacentHTML('beforeend',store.icon('chevron'));
  return button;
}

function decoratePicks(list,picks,version){
  const entries=Array.from(list.children);
  picks.forEach((row,i)=>{
    const summary=entries[i].querySelector('summary');
    summary.classList.add(i?'agency-option':'agency-pick');
    if(!i)summary.prepend(node('span',row.personalMatch?'우선 추천':'목적지 관련 공고'));
    const caption=summary.querySelector('small').textContent;
    const facts=row.reasons.filter(r=>!caption.includes(r)).map(r=>/^\d/.test(r)?'지원 연령 '+r:r);
    if(row.check)facts.push(row.check+' 확인');
    const date=deadlineInfo(row.dates,todayKST()).label||(row.rolling?'자료상 상시':'');
    if(date)facts.push(date);
    if(facts.length)summary.append(node('span',facts.join(' · '),'match-reason'));
  });
  if(picks.length>1)entries[picks.length-1].after(prepareTogether(picks,version));
  if(picks.length&&entries.length>picks.length)entries[picks.length].before(node('h3','다른 공고','remaining-title'));
}

function dueSummary(plan){
  const active=plan.filter(r=>!r.blocked&&!r.data.quality.noForm);
  const urgent=active.filter(r=>r.urgent).length;
  const changed=active.filter(r=>r.changed.length).length;
  const closed=plan.filter(r=>!r.submitted&&r.days<0).length;
  return [urgent?'7일 내 마감 '+urgent+'건':'',changed?'변경 '+changed+'건':'',closed?'마감 '+closed+'건':''].filter(Boolean);
}

function nextTask(entry){
  if(entry.blocked)return entry.days<0?'신청 마감':'최신 공고 확인';
  if(entry.changed.length)return labels[entry.changed[0]]+' 변경';
  if(entry.saved.followup==='preparing'&&(!entry.next||entry.data.quality.grade==='C'))return '서류와 신청 기록 보기';
  if(entry.data.quality.grade==='C')return '기관에 문의할 내용';
  if(entry.upcoming)return '접수 일정 보기';
  if(entry.next)return phases[entry.next].title;
  return entry.data.quality.available.includes('method')?'신청 방법 다시 보기':'기관에 신청 방법 문의';
}

function orderSaved(container,items,controls){
  const records=items.map(item=>item.record).filter(Boolean);
  const plan=planNotices(records,todayKST());
  const byId=new Map(items.map(item=>[item.record?.saved.id,item]));
  const ranked=plan.filter(entry=>!entry.data.quality.noForm&&!entry.blocked&&!entry.submitted&&!entry.waiting);
  const panel=node('div',null,'application-order');
  const stats=dueSummary(plan);
  if(stats.length)panel.append(node('p',stats.join(' · '),'due-summary'));
  const first=ranked[0];
  if(first){
    const lead=node('div',null,'next-task');
    lead.append(node('small',first.urgent?first.label:'먼저 할 일'),node('strong',first.data.group[0].title));
    const label=nextTask(first);
    const step=label.includes('문의')?'inquiry':first.upcoming?'period':first.next||'method';
    const go=action(label,()=>{
      if(label==='서류와 신청 기록 보기'||first.changed.some(k=>!first.data.quality.available.includes(k))){
        const card=byId.get(first.saved.id);
        card.open=true;
        store.reveal(card);
      }else store.guide(first.saved.id,step);
    },'button primary');
    go.insertAdjacentHTML('beforeend',store.icon('chevron'));
    lead.append(go);
    panel.append(lead);
  }
  const shared=new Map();
  for(const entry of ranked){
    if(!entry.data.quality.available.includes('papers')||entry.data.quality.noDocs)continue;
    const docs=new Set(entry.data.group.flatMap(r=>(r.related||[]).map(([name])=>name)));
    for(const name of docs){
      if(!shared.has(name))shared.set(name,[]);
      shared.get(name).push(entry.data.group[0].title);
    }
  }
  const common=[...shared].filter(([,titles])=>titles.length>1);
  if(common.length){
    const block=node('details',null,'shared-documents');
    block.append(node('summary','여러 공고에 나온 서류 '+common.length+'종'));
    for(const [name,titles] of common)block.append(node('strong',name),node('p',titles.join(' · ')));
    block.append(node('small','공고마다 제출 대상과 발급일 제한을 확인하세요.'));
    panel.append(block);
  }
  if(ranked.length>1){
    const why=first.urgent?'7일 안에 마감하는 공고부터 준비하세요.':
      first.changed.length?'내용이 바뀐 공고부터 다시 확인하세요.':
      first.rank===2&&ranked.some(r=>r.data.quality.grade==='C')?'바로 준비할 수 있는 공고를 먼저 보여드려요.':
      '마감일과 변경된 조건을 반영한 순서예요.';
    panel.append(node('small',why),node('small','중복 신청이 가능한지 각 공고에서 확인하세요.'));
  }
  container.querySelector('.application-order')?.remove();
  controls.before(panel);
  let i=0;
  for(const entry of plan){
    const item=byId.get(entry.saved.id);
    const summary=item.querySelector('summary');
    updateStatus(item,entry.saved,entry.data.steps,entry.data.quality);
    const line=summary.querySelector('small');
    const status=[entry.days>=0&&!entry.submitted?entry.label:'',line.textContent];
    if(entry.data.quality.noForm)status.push('별도 신청 여부 확인');
    else if(!entry.waiting&&!entry.blocked&&!entry.submitted&&!entry.changed.length&&entry.data.quality.grade!=='C')status.push(nextTask(entry));
    line.textContent=status.filter(Boolean).join(' · ');
    if(!entry.data.quality.noForm&&!entry.waiting&&!entry.blocked&&!entry.submitted)summary.dataset.order=String(++i);
    else delete summary.dataset.order;
  }
  const ordered=plan.map(entry=>byId.get(entry.saved.id)).concat(items.filter(i=>!i.record));
  // Preserve a currently open card and its keyboard focus.
  if(!items.some(item=>item.open)){
    const after=container.querySelector('.watch-list:last-child');
    for(const item of ordered)container.insertBefore(item,after);
  }
}

class DirectorySaved extends HTMLElement {
  async connectedCallback(){
    const list=store.list().filter(r=>!r.archived);
    const archived=store.list().filter(r=>r.archived);
    this.replaceChildren();
    if(archived.length){
      const history=node('section',null,'agency-history');
      history.append(node('h2','보관한 신청·문의 기록 · '+archived.length),...archived.map(localCard));
      this.append(history);
    }
    const local=list.map(localCard);
    this.append(...local);
    const retry=()=>{listing=null;store.render();};
    try{
      const meta=await index(),{version,asOf}=meta;
      if(!this.isConnected)return;
      if(meta.state!=='ready')this.append(node('p',asOf+' 마지막 자료 · 갱신 중단으로 기록만 확인할 수 있어요.'));
      if(store.watches().length&&meta.state==='ready'){
        watched(meta).then(rows=>{
          if(!this.isConnected)return;
          const alerts=watchList(rows,version);
          if(alerts.dataset.fresh)this.prepend(alerts);
          else this.append(alerts);
        }).catch(()=>{
          if(this.isConnected)this.append(node('p','새 공고 알림을 불러오지 못했어요.'),action('알림 다시 불러오기',retry));
        });
      }
      if(!list.length)return;
      local[0].before(node('h2','신청 준비 순서 · '+list.length));
      if(sourceFreshness(asOf).days>=3)local[0].before(node('small','공고가 바뀌었을 수 있어요. 신청 전 최신 조건을 확인하세요.'));
      const items=list.map((row,i)=>result(row,version,true,local[i]));
      const controls=node('div',null,'agency-map-controls');
      local[0].before(controls);
      // Bound parallel reads and stop when the user leaves the screen.
      for(let i=0;i<items.length&&this.isConnected;i+=4)await Promise.all(items.slice(i,i+4).map(item=>item.load()));
      if(!this.isConnected)return;
      const reorder=()=>orderSaved(this,items,controls);
      for(const item of items)item.reorder=reorder;
      reorder();
      const groups=DirectoryResults.regional?meta.groups.map(g=>({...g,items:items.filter(item=>item.dataset.topic===g.id)})).filter(g=>g.items.length):groupTopics(items.filter(item=>item.dataset.topic).map(item=>({title:item.querySelector('strong').textContent})));
      if(!groups.length)return;
      const label=node('small');
      let selected='', showing=false;
      const toggle=action('',()=>draw(!showing));
      const reset=action('저장 목록 전체 보기',()=>draw(true));
      controls.append(label,toggle,reset);
      function draw(agency,topic=''){
        showing=agency;
        selected=topic;
        label.textContent=topic?'지도는 지원 분야를 보여주며 실제 위치가 아닙니다.':
          agency?'지도에서 분야를 누르면 해당 공고만 볼 수 있어요.':'저장한 경로 지도';
        toggle.textContent=agency?'저장한 경로 지도 보기':'분야별 공고 지도 보기';
        toggle.hidden=!store.hasReviewed();
        reset.hidden=!topic;
        controls.hidden=toggle.hidden&&reset.hidden;
        items.forEach(item=>{item.hidden=!!topic&&item.dataset.topic!==topic;});
        store.map(agency?groups:null,topic);
      }
      this.filter=topic=>{
        draw(true,topic===selected?'':topic);
        items.find(item=>!item.hidden)?.querySelector('summary').focus();
      };
      draw(!store.hasReviewed());
    }catch{
      this.append(node('p','기관 자료 연결 실패 · 저장 기록은 유지됩니다.'),action('다시 불러오기',retry));
    }
  }
}
customElements.define('directory-saved',DirectorySaved);
function index(){
  return listing??=read('index').catch(error=>{listing=null;throw error;});
}
// The server sees a preset number or the all-rows bucket. Free text and personal
// ranking stay on this device. A version/day change invalidates the entire batch.
async function candidates(meta,topic,term){
  if(regional.read)return meta.rows;
  const choices=Array.isArray(term)?term:[term];
  const menu=destinationTerms[topic];
  const mask=Array.isArray(menu)&&choices.every(t=>menu.includes(t))?
    choices.reduce((bits,t)=>bits|(1<<menu.indexOf(t)),0):0;
  const need=mask?0:needBucket(term);
  const bucket=mask?topic+'-'+mask:need?'need-'+need:'all-0';
  if(!pools.has(meta))pools.set(meta,new Map());
  const cache=pools.get(meta);
  if(!cache.has(bucket)){
    if(cache.size>=12)cache.delete(cache.keys().next().value);
    cache.set(bucket,(async()=>{
      const page=async(offset,total)=>{
        const data=await read('page-'+bucket+'-'+offset+'?v='+meta.version);
        if(meta.day!==data.day||meta.state!==data.state||meta.version!==data.version||
          total!=null&&data.total!==total||data.rows.length!==Math.min(800,data.total-offset))throw Error('stale page');
        return data;
      };
      const {rows,total}=await page(0);
      while(rows.length<total){
        const requests=[];
        for(let offset=rows.length;offset<total&&requests.length<4;offset+=800)requests.push(page(offset,total));
        for(const data of await Promise.all(requests))rows.push(...data.rows);
      }
      return rows;
    })().catch(error=>{cache.delete(bucket);listing=null;throw error;}));
  }
  return cache.get(bucket);
}
async function watched(meta){
  const rows=new Map();
  for(const watch of store.watches()){
    const [topic,...terms]=watch.id.split('/');
    for(const r of await candidates(meta,topic,terms))rows.set(r.id,r);
  }
  return [...rows.values()];
}
function resultBatch(rows,version){
  const list=node('div',null,'notice-list');
  const more=node('button',null,'expand-results');
  more.type='button';
  let offset=0;
  function append(){
    const batch=rows.slice(offset,offset+5).map(row=>result(row,version));
    list.append(...batch);
    if(offset)batch[0]?.firstElementChild.focus({preventScroll:true});
    offset+=batch.length;
    more.hidden=offset>=rows.length;
    more.setAttribute('aria-label',`공고 ${Math.min(5,rows.length-offset)}건 더 보기`);
  }
  append();
  more.addEventListener('click',append);
  return [list,more];
}

function topicChoices(groups){
  const nav=node('nav',null,'notice-topics');
  nav.setAttribute('aria-label','분야별 공고 보기');
  for(const group of groups){
    const button=node('button',categoryLabel(group.name));
    button.type='button';
    button.dataset.action='directory-topic';
    button.dataset.topic=group.id;
    nav.append(button);
  }
  return nav;
}

function otherTopics(rows,term,version){
  const details=node('details',null,'notice-others');
  const summary=node('summary');
  summary.append(node('strong',`다른 분야의 ‘${term}’ 공고 ${rows.length.toLocaleString('ko-KR')}건`));
  const fields=groupTopics(rows).map(g=>categoryLabel(g.name)+' '+g.items.length.toLocaleString('ko-KR')+'건');
  const breakdown=node('small');
  for(const field of fields)breakdown.append(node('span',field));
  summary.append(breakdown);
  details.append(summary);
  details.addEventListener('toggle',()=>{
    if(details.open&&details.childElementCount===1)details.append(...resultBatch(rows,version));
  });
  return details;
}

class DirectoryResults extends HTMLElement {
  static setupProfile(form){
    // Reuse the existing controls so a collapsed group still submits saved choices.
    const campus=form.querySelector('[aria-labelledby="profile-campus"]');
    const heading=campus.querySelector('h3');
    const academic=node('details',null,'agency-academic');
    const summary=node('summary','대학생 지원제도 조건');
    summary.id=heading.id;
    heading.remove();
    summary.append(node('span','선택'));
    academic.append(summary,campus);
    form.querySelector('.sheet-body').append(academic);
    form.querySelector('.dialog-intro').textContent=regional.read?'내 상황은 검색 순서에 반영돼요. 입력한 정보는 이 브라우저에만 저장돼요.':this.regional?
      '전북 청년정책을 안내해요. 거주지는 선택 사항이며 이 브라우저에만 저장돼요.':
      '입력한 정보는 이 브라우저에만 저장돼요.';
    form.querySelector('#profile-regional').firstChild.textContent='기본 정보 ';
    form.querySelector('#profile-regional span').textContent='모두 선택 사항';
  }
  static connect(callbacks){
    store=callbacks;
    let checking=false, unavailable=false;
    async function check(){
      if(document.hidden||!listing||checking||!store.canRefresh())return;
      checking=true;
      try{
        const [before,after]=await Promise.all([listing,read('version')]);
        if(regional.read&&before.version!==after.version){
          store.toast('새 자료가 있어요. 페이지를 새로고침해 주세요.');
          return;
        }
        if(!unavailable&&after.status==='degraded')
          store.toast('최신 수집 상태를 확인 중이에요. 마지막 정상 자료를 표시합니다.');
        unavailable=after.status==='degraded';
        if((before.version!==after.version||before.state!==after.state||before.day!==after.day)&&store.canRefresh()){
          listing=null;
          store.render();
          store.toast('기관 자료가 갱신됐어요. 나의 경로에서 변경 사항을 확인하세요.');
        }
      }catch{
        if(!unavailable&&document.querySelector('directory-saved,directory-results,.welcome-screen'))
          store.toast('기관 자료 갱신을 확인할 수 없어요. 마지막 수집일을 확인하세요.');
        unavailable=true;
      }finally{checking=false;}
    }
    window.addEventListener('focus',check);
    document.addEventListener('visibilitychange',check);
    setInterval(check,60000);
  }
  static restoreWatches=restoreWatches;
  static async showUpdates(welcome){
    if(!store.watches().length&&!store.list().length)return;
    try{
      const meta=await index(),{version}=meta;
      const alerts=meta.state==='ready'?watched(meta).then(rows=>
        store.watches().map(w=>watchResults(rows,w,store.profile(),todayKST()))).catch(()=>[]):Promise.resolve([]);
      let updates=[];
      const count=key=>new Set(updates.flatMap(w=>w[key].map(r=>r.id))).size;
      const records=[];
      const list=store.list().filter(r=>!r.archived);
      for(let i=0;i<list.length&&welcome.isConnected;i+=4){
        await Promise.all(list.slice(i,i+4).map(async saved=>{
          try{records.push({saved,data:await read(saved.id+'?v='+version)});}
          catch{/* Missing records are explained in 나의 경로. */}
        }));
      }
      if(!welcome.isConnected)return;
      const notices=dueSummary(planNotices(records,todayKST()));
      const update=node('button',null,'agency-updates');
      const draw=()=>{
        if(!notices.length||!welcome.isConnected)return;
        update.textContent=notices.join(' · ');
        update.type='button';
        update.dataset.view='journeys';
        update.insertAdjacentHTML('beforeend',store.icon('chevron'));
        const shortcut=welcome.querySelector('.saved-shortcut');
        if(shortcut)shortcut.prepend(update);
        else welcome.append(update);
      };
      draw();
      updates=await alerts;
      if(count('closed'))notices.push('자료상 마감 '+count('closed')+'건');
      if(updates.some(w=>w.missing))notices.push('알림 목록 변경');
      for(const [k,name] of [['started','접수 시작'],['fresh','새 공고']])if(count(k))notices.unshift(name+' '+count(k)+'건');
      if(count('changed')&&!notices.some(n=>n.startsWith('변경')))notices.push('알림 공고 변경 '+count('changed')+'건');
      draw();
    }catch{/* A failed refresh must leave the existing saved shortcut available. */}
  }
  static topicFor(term){return this.regional?undefined:destinationTopic(term);}
  static reset(){listing=null;}
  static regional=document.body.matches('[data-regional],[data-finder]')?regional:null;
  static async destinations(){
    const meta=await index();
    return this.regional?destinations(meta,store.profile()):meta.groups;
  }
  async showRegional(options){
    this.textContent='정책을 찾고 있어요…';
    this.classList.add('jb-browser');
    try{
      const meta=await index();
      if(this.isConnected)regional.show(this,meta,options,store,resultBatch);
    }catch{
      this.replaceChildren(node('p','정책 자료를 불러올 수 없어요.'),action('다시 시도',()=>{listing=null;store.render();}));
    }
  }
  static async overview(){
    const {groups,state,asOf,lastSuccess,retryAt}=await index();
    return {groups:groups.map(g=>({...g,items:{length:g.count}})),state,asOf,lastSuccess,retryAt};
  }
  static async lookup(term,profile,includeClosed,browse=false,menuTopic=''){
    const meta=await index();
    const {asOf,version,state}=meta;
    const rows=await candidates(meta,menuTopic,term);
    const matches=search(rows,term,profile,todayKST(),includeClosed,browse,menuTopic);
    return {asOf,state,version,matches,groups:groupTopics(matches)};
  }

  async show(term,profile,includeClosed,topic,onMap,browse=false,menuTopic=topic){
    const grid=this.parentElement.querySelector('#program-grid');
    const empty=grid?.querySelector('.empty-state');
    const primary=!grid||empty?.hasAttribute('data-no-match');
    if(primary&&empty)empty.hidden=true;
    this.textContent='공고를 찾고 있어요…';
    try{
      // A map filter changes the visible field, never the meaning of the original menu choice.
      const {asOf,state,version,matches:all,groups}=await DirectoryResults.lookup(term,profile,includeClosed,browse,menuTopic);
      if(!this.isConnected)return;
      const selected=groups.find(group=>group.id===topic);
      const matches=selected?.items??(topic?[]:all);
      const field=categoryLabel(welfareTopics.find(g=>g.id===topic)?.name);
      const others=term&&topic?all.filter(row=>welfareTopic(row.title)!==topic):[];
      if(!matches.length&&!others.length&&grid){
        this.remove();
        if(primary&&empty)empty.hidden=false;
        return;
      }
      const count=matches.length.toLocaleString('ko-KR')+'건';
      const title=(field&&term?field+' ':!term&&!topic?'전체 공고 ':grid?'관련 공고 ':'')+count;
      const note=node('p','공고가 바뀌었을 수 있어요. 신청 전 최신 조건을 확인하세요.');
      note.hidden=sourceFreshness(asOf).days<3;
      const picks=primary&&(term||topic)?shortlist(matches):[];
      const rest=matches.filter(row=>!picks.includes(row));
      const ordered=[...picks,...rest.filter(r=>!r.related),...rest.filter(r=>r.related)];
      const [list,more]=resultBatch(ordered,version);
      decoratePicks(list,picks,version);
      const parts=[list,more];
      const watch=topic===menuTopic&&watchKey(topic,term);
      if(primary&&watch){
        const tools=node('div',null,'notice-tools');
        if(picks.length)tools.append(node('strong',(picks.some(r=>r.personalMatch)?'추천 공고 ':'주요 공고 ')+picks.length+'건'));
        tools.append(watchButton(this,watch,matches));
        parts.unshift(tools);
      }
      if(others.length)parts.push(otherTopics(others,Array.isArray(term)?term.join(' · '):term,version));
      if(state!=='ready'){
        note.hidden=false;
        note.textContent=asOf+' 자료입니다. 갱신 상태를 확인할 때까지 추천과 새 신청 안내를 중단합니다.';
        note.append(action('다시 연결',()=>{listing=null;store.render();}));
        parts.unshift(note);
      }else parts.push(note);
      if(primary){
        const heading=this.parentElement.querySelector('.results-heading');
        if(grid){
          // Preserve the controls of the typed search view.
          heading.querySelector('strong').textContent=title;
        }else{
          heading.replaceChildren();
          if(!term&&!topic){
            heading.append(node('p','분야를 선택하면 해당 공고만 볼 수 있어요.'),topicChoices(groups));
          }
          heading.append(node('strong',title));
        }
        if(!matches.length){
          parts.unshift(node('p',others.length?'이 분야에는 해당 공고가 없어요. 다른 분야의 공고를 살펴보세요.':'공고를 찾지 못했어요. 다른 목적지를 선택해 보세요.','notice-hint'));
        }else if(!picks.length&&(term||topic)){
          const hint=node('p',null,'notice-hint');
          const unconfigured=!profile.province&&!Number.isInteger(profile.age)&&!profile.employment&&!profile.enrollment;
          hint.append(node('strong',unconfigured?'내 조건으로 공고를 좁혀 보세요.':
            matches.some(r=>r.recommendable)?'신청 대상과 일정을 먼저 살펴보세요.':'다른 지역이나 조건의 공고도 포함돼요.'),
            document.createTextNode(unconfigured?'출발지에서 거주지와 나이를 설정할 수 있어요.':'공고를 누르면 지원 조건과 신청 방법을 볼 수 있어요.'));
          parts.unshift(hint);
        }
        this.replaceChildren(...parts);
        onMap(groups,selected?.id);
      }else{
        const group=node('details');
        group.open=!!empty||!!selected;
        group.append(node('summary',title),...parts);
        this.replaceChildren(group);
        group.addEventListener('toggle',()=>{
          if(this.isConnected)onMap(group.open?groups:null,selected?.id);
        });
      }
    }catch{
      if(!this.isConnected)return;
      if(primary&&empty)empty.hidden=false;
      this.replaceChildren(node('p','기관 자료를 불러오지 못했어요.'),action('다시 불러오기',()=>{listing=null;store.render();}));
    }
  }
}
customElements.define('directory-results',DirectoryResults);
