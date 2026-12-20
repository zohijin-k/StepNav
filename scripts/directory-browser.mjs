import {search,groupTopics,alternatives} from './directory-search.js';
import {todayKST,sourceFreshness,welfareTopic} from './lib/engine.js';

let listing;
async function read(path){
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
  period:{title:'접수 시기 확인',keys:[['period','신청 기간']]},
  conditions:{title:'지원 조건 확인',keys:[['target','지원 대상'],['rule','선정 기준']]},
  papers:{title:'제출 서류 확인',keys:[['docs','서류 안내']]},
  method:{title:'신청 방법 확인',keys:[['method','신청 방법'],['desk','접수 기관']]}
};
const grades={A:'A · 네 항목 근거 있음',B:'B · 일부 확인 필요',C:'C · 기관 문의용',보류:'보류 · 원문 재확인'};
const labels={period:'일정',conditions:'대상 조건',papers:'제출 서류',method:'신청처·방법'};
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
  section.append(node('h4',data.source+' · '+data.id.split('-').slice(1).join('-')));
  if(phase==='period'&&data.dates&&!data.period)section.append(node('p',data.dates.join(' ~ ')));
  if(phase==='conditions'&&data.age)section.append(node('p',data.age.join('~')+'세 · 기준일 확인 필요'));
  for(const [field,label] of keys){
    if(data[field])section.append(node('strong',label),node('p',data[field]));
  }
  if(phase==='papers'&&data.related?.length){
    const related=node('details');
    related.append(node('summary','제출 전 · 관련 서류 발급 방법'),
      node('p','제출 대상과 발급일 제한을 먼저 확인한 뒤, 필요한 서류만 준비하세요.'));
    for(const [title,method] of data.related)related.append(node('p',title+' · '+(method||'발급 방법 확인 필요')));
    related.append(node('small','행정안전부 민원안내 2025.12 · 제출 필요 여부는 공고 확인'));
    section.append(related);
  }
  if(phase==='method'&&data.link&&!blocked){
    const url=new URL(data.link);
    if(url.protocol==='https:'&&/\.(go|gov)\.kr$/.test(url.hostname)&&!url.username&&!url.password){
      const link=node('a',(data.source?.startsWith('복지로')?'복지로 상세 안내':url.hostname+' 안내')+' ↗');
      link.href=url.href;
      link.target='_blank';
      link.rel='noopener noreferrer';
      section.append(link);
    }
  }
  return section.childElementCount>1?section:null;
}
function track(content,row,data,fromSaved){
  const {group,steps,ids,quality}=data;
  const {grade,available,missing,noDocs,reasons}=quality;
  const guided=['A','B'].includes(grade);
  const blocked=grade==='보류';
  const closed=group.some(r=>r.dates&&r.dates[1]<todayKST());
  const first=group[0];
  const item=content.parentElement;
  const noForm=group.some(r=>/신청(?:절차)?(?:가)?(?:불필요|필요없|없음)/.test(
    ((r.method||'')+' '+(r.period||'')).replace(/\s/g,'')));
  const record=()=>store.list().find(r=>r.id===row.id)||store.list().find(r=>ids.includes(r.id));
  const initial=record();
  const wrap=node('div',null,'agency-track');
  const head=node('div',null,'agency-control');
  const progress=node('strong');
  const message=node('p',null,'agency-notice');
  message.setAttribute('role','status');
  const save=action('',()=>{
    const old=record();
    if(old){
      store.set(store.list().filter(r=>r.id!==old.id));
      if(fromSaved){store.render();return;}
    }else{
      if(store.list().length>=100){store.toast('기관 경로는 100개까지 저장할 수 있어요.');return;}
      store.set([{id:row.id,title:first.title.slice(0,160),steps,done:[],grade},...store.list()]);
    }
    paint();
  });
  head.append(progress,save);
  wrap.append(head,message);
  if(first.owner)wrap.append(node('small','문의할 기관 · '+first.owner));
  if(!guided||missing.length){
    wrap.append(node('small',group.map(r=>(r.source||'출처 미상')+' · '+r.id).join(' / ')));
    const copy=action('기관명과 사업명 복사',async()=>{
      const query=[first.owner,first.title].filter(Boolean).join(' ');
      try{await navigator.clipboard.writeText(query);store.toast('공고 검색어를 복사했어요.');}
      catch{window.prompt('공고 검색어를 복사하세요.',query);}
    });
    wrap.append(copy);
  }
  if(reasons.length&&!closed)wrap.append(node('p',reasons.join(' · '),'agency-notice'));
  if(missing.length)wrap.append(node('p','기관에 확인할 항목 · '+missing.map(k=>labels[k]).join(', '),'agency-notice'));
  if(noDocs)wrap.append(node('p','원문에 서류 없음 또는 해당 없음으로 표기됐어요. 예외를 확인하세요.','agency-notice'));
  const acknowledge=action('자료 변경 확인',()=>{
    const old=record();
    if(!old)return;
    const revised={...old,grade,title:first.title.slice(0,160),steps,
      done:old.done.filter(k=>available.includes(k)&&old.steps[k]===steps[k])};
    store.set(store.list().map(r=>r===old?revised:r));
    paint();
  });
  wrap.append(acknowledge);
  const controls={};
  for(const [phase,info] of Object.entries(phases)){
    const item=node('details');
    const title=node('summary',info.title);
    const sources=group.map(r=>evidence(r,phase,blocked)).filter(Boolean);
    if(!sources.length)continue;
    const check=action('확인했어요',()=>{
      const old=record();
      if(!old||check.disabled)return;
      const done=old.done.includes(phase)&&old.steps[phase]===steps[phase]
        ?old.done.filter(k=>k!==phase):[...new Set([...old.done,phase])];
      const revised={...old,done,grade,title:first.title.slice(0,160),steps:{...old.steps,[phase]:steps[phase]}};
      store.set(store.list().map(r=>r===old?revised:r));
      paint();
    },'button');
    item.append(title);
    item.append(...sources);
    item.append(check);
    wrap.append(item);
    controls[phase]={title,check,item};
  }
  function paint(){
    const saved=record();
    const diff=Object.keys(phases).filter(k=>saved&&saved.steps[k]!==steps[k]);
    const done=(saved?.done||[]).filter(k=>available.includes(k)&&!diff.includes(k));
    const changed=saved?.grade&&saved.grade!==grade;
    acknowledge.hidden=blocked||!saved||!(changed||diff.some(k=>!guided||!available.includes(k)));
    progress.textContent=grades[grade]+(saved&&guided?' · '+done.length+'/'+available.length:'');
    save.textContent=saved?'저장 해제':'나의 경로에 저장';
    save.disabled=blocked&&!saved;
    message.textContent=closed?'자료상 마감 · 다음 회차는 기관에서 확인하세요.':
      blocked?'확인 기록을 보류합니다. 담당 기관에 최신 공고를 문의하세요.':
      changed?'안내 등급 변경 · '+saved.grade+' → '+grade+' · 근거를 다시 확인하세요.':
      diff.length?'공고 변경 · 다시 확인해 주세요.':
      !guided?'참고용으로 저장할 수 있어요. 기관에 사업명과 함께 문의하세요.':
      noForm?'별도 신청이 필요 없다는 안내가 있어요. 예외 조건을 확인하세요.':
      done.length===available.length?'표시된 항목을 확인했어요. 누락된 정보와 실제 접수 여부는 기관에 확인하세요.':
      saved?'확인한 단계는 이 브라우저에 저장됩니다.':'기관 자료를 바탕으로 정리한 확인 순서입니다.';
    for(const [key,{title,check}] of Object.entries(controls)){
      const checked=done.includes(key);
      title.textContent=(key==='method'&&noForm?'별도 신청 필요 여부 확인':phases[key].title)+(diff.includes(key)?' · 변경됨':checked?' · 완료':'');
      check.hidden=!saved||!guided||!available.includes(key);
      check.textContent=checked?'확인 취소':'확인했어요';
      check.setAttribute('aria-pressed',String(checked));
    }
    if(fromSaved&&saved)updateStatus(content.parentElement,saved,steps,quality);
  }
  const compare=node('details',null,'agency-alternatives');
  compare.append(node('summary',closed?'마감 후 다른 공고 찾기':'조건이 다르면 다른 공고 찾기'));
  compare.addEventListener('toggle',async()=>{
    if(!compare.open||compare.childElementCount>1)return;
    let rows;
    try{({rows}=await index());}
    catch{compare.append(node('p','다른 공고를 확인할 수 없어요. 잠시 후 다시 검색하세요.'));return;}
    if(!compare.isConnected)return;
    const options=alternatives(rows,first,ids,store.profile(),todayKST());
    if(!options.length){
      compare.append(node('p','같은 지역·용도의 다른 공고를 확인하지 못했어요. 담당 기관에 다음 회차나 대체 사업을 문의하세요.'));
      return;
    }
    compare.append(node('small','같은 지역·용도의 공고입니다. 같은 사업일 수 있어요. 대상과 기간을 비교하세요.'));
    for(const option of options){
      const link=action(option.title+' · '+option.owner,()=>store.find(option.title));
      compare.append(link);
    }
  });
  if(!blocked||closed)item.append(compare);
  item.refreshRecord=paint;
  paint();
  const next=Object.keys(controls).find(k=>initial&&initial.steps[k]!==steps[k])??
    Object.keys(controls).find(k=>!initial?.done.includes(k));
  if(next)controls[next].item.open=true;
  content.replaceChildren(wrap);
}

function updateStatus(item,saved,steps,{grade,available,reasons}){
  const changes=Object.keys(phases).filter(k=>saved.steps[k]!==steps[k]);
  const done=saved.done.filter(k=>available.includes(k)&&!changes.includes(k));
  const status=[saved.grade&&saved.grade!==grade?'등급 변경 '+saved.grade+' → '+grade:grades[grade],...reasons];
  if(changes.length)status.push('변경 · '+changes.map(k=>phases[k].title).join(', '));
  else if(['A','B'].includes(grade))status.push('준비 '+done.length+'/'+available.length);
  item.querySelector('summary small').textContent=status.join(' · ');
}
function result(row,version,fromSaved=false){
  const item=node('details');
  const heading=node('summary');
  heading.append(node('strong',row.title),node('small',fromSaved?'최신 자료 확인 중…':[grades[row.grade],row.owner,...row.notes].filter(Boolean).join(' · ')));
  item.append(heading);
  let loading;
  async function load(){
    const content=node('div','기관 정보 확인 중…');
    item.append(content);
    try{
      const data=await read(row.id+'?v='+version);
      if(!item.isConnected)return;
      if(fromSaved){
        heading.querySelector('strong').textContent=data.group[0].title;
        item.dataset.topic=welfareTopic(data.group[0].title);
      }
      track(content,row,data,fromSaved);
    }catch(error){
      const missing=error.status===404&&fromSaved;
      const text=missing?'최신 목록에 없음 · 마감 여부는 담당 기관에 확인하세요.':
        error.status===409?'자료가 갱신됐어요. 새 목록에서 다시 확인하세요.':'정보를 불러오지 못했어요.';
      content.textContent=text;
      if(fromSaved)heading.querySelector('small').textContent=text;
      if(missing)content.append(action('저장 해제',()=>{store.set(store.list().filter(r=>r.id!==row.id));store.render();}));
      else content.append(action('다시 불러오기',()=>{listing=null;store.render();}));
    }
  }
  item.addEventListener('toggle',()=>{if(item.open)loading??=load();});
  if(fromSaved)item.load=()=>loading??=load();
  return item;
}

class DirectorySaved extends HTMLElement {
  async connectedCallback(){
    const list=store.list();
    if(!list.length)return;
    this.replaceChildren(node('h2','기관 신청 준비 · '+list.length));
    try{
      const {version,asOf}=await index();
      if(!this.isConnected)return;
      this.append(node('small',asOf+' 수집'+(sourceFreshness(asOf).days>=3?' · 오래된 자료':'')+' · 실제 접수 여부는 기관에서 확인하세요.'));
      const items=list.map(row=>result(row,version,true));
      const controls=node('div',null,'agency-map-controls');
      this.append(controls,...items);
      // Bound parallel reads and stop when the user leaves the screen.
      for(let i=0;i<items.length&&this.isConnected;i+=4)await Promise.all(items.slice(i,i+4).map(item=>item.load()));
      if(!this.isConnected)return;
      const groups=groupTopics(items.filter(item=>item.dataset.topic).map(item=>({title:item.querySelector('strong').textContent})));
      if(!groups.length)return;
      const label=node('small');
      let selected='', showing=false;
      const toggle=action('',()=>draw(!showing));
      const reset=action('저장 목록 전체 보기',()=>draw(true));
      controls.append(label,toggle,reset);
      function draw(agency,topic=''){
        showing=agency;
        selected=topic;
        label.textContent=agency?'저장한 기관 자료의 분야 도식 · 실제 위치가 아닙니다.':'검토된 경로 지도';
        toggle.textContent=agency?'검토된 경로 지도 보기':'기관 자료 지도 보기';
        toggle.hidden=!store.hasReviewed();
        reset.hidden=!topic;
        items.forEach(item=>{item.hidden=!!topic&&item.dataset.topic!==topic;});
        store.map(agency?groups:null,topic);
      }
      this.filter=topic=>{
        draw(true,topic===selected?'':topic);
        items.find(item=>!item.hidden)?.querySelector('summary').focus();
      };
      draw(!store.hasReviewed());
    }catch{
      this.append(node('p','기관 자료 연결 실패 · 저장 기록은 유지됩니다.'),action('다시 불러오기',store.render));
    }
  }
}
customElements.define('directory-saved',DirectorySaved);
function index(){
  return listing??=read('index').catch(error=>{listing=null;throw error;});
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
    form.querySelector('.interests-field').after(academic);
    form.querySelector('.dialog-intro').textContent=
      '아는 항목만 선택하세요. 거주지·나이·취업 상태를 기관 자료 정렬에 참고해요. 입력 내용은 이 브라우저에만 저장돼요.';
    form.querySelector('#profile-regional').firstChild.textContent='거주지와 생활 상황 ';
    form.elements.namedItem('birthDate').placeholder='예) 1985.04.15';
  }
  static connect(callbacks){
    store=callbacks;
    let checking=false, unavailable=false;
    async function check(){
      if(document.hidden||!listing||checking||!store.canRefresh())return;
      checking=true;
      try{
        const [before,after]=await Promise.all([listing,read('version')]);
        if(!unavailable&&after.status==='degraded')
          store.toast('최신 수집 상태를 확인 중이에요. 마지막 정상 자료를 표시합니다.');
        unavailable=after.status==='degraded';
        if((before.version!==after.version||before.state!==after.state||before.day!==after.day)&&store.canRefresh()){
          listing=null;
          store.render();
          store.toast('기관 자료가 갱신됐어요. 나의 경로에서 변경 사항을 확인하세요.');
        }
      }catch{
        if(!unavailable&&document.querySelector('directory-saved,directory-results'))
          store.toast('기관 자료 갱신을 확인할 수 없어요. 마지막 수집일을 확인하세요.');
        unavailable=true;
      }finally{checking=false;}
    }
    window.addEventListener('focus',check);
    document.addEventListener('visibilitychange',check);
    setInterval(check,60000);
  }
  static async lookup(term,profile,includeClosed,browse=false){
    const {asOf,rows,version}=await index();
    const matches=search(rows,term,profile,todayKST(),includeClosed,browse);
    return {asOf,version,matches,groups:groupTopics(matches)};
  }

  async show(term,profile,includeClosed,topic,onMap,browse=false){
    const grid=this.parentElement.querySelector('#program-grid');
    const empty=grid?.querySelector('.empty-state');
    const noMatch=browse||empty?.hasAttribute('data-no-match');
    if(noMatch&&empty)empty.hidden=true;
    this.textContent='기관 자료 검색 중…';
    try{
      const {asOf,version,matches:all,groups}=await DirectoryResults.lookup(term,profile,includeClosed,browse);
      if(!this.isConnected)return;
      const selected=groups.find(group=>group.id===topic);
      const matches=selected?.items??all;
      if(!matches.length){
        if(browse){this.textContent='표시할 기관 자료가 없어요.';return;}
        this.remove();
        if(noMatch&&empty)empty.hidden=false;
        return;
      }
      const group=node('details');
      const title=(selected?selected.name+' ':'기관 자료 ')+matches.length.toLocaleString('ko-KR')+'건';
      const heading=node('summary',title);
      group.open=!!empty||!!selected;
      const note=node('p',asOf+' 수집'+(sourceFreshness(asOf).days>=3?' · 오래된 자료':'')+' · 신청 자격과 접수 여부는 기관에서 확인하세요.');
      if(selected){
        const reset=node('button','전체 '+all.length.toLocaleString('ko-KR')+'건 보기','text-button');
        reset.type='button';
        reset.dataset.action='directory-topic';
        reset.dataset.topic='';
        note.prepend(reset);
      }
      const list=node('div');
      group.append(heading,note,list);
      const more=node('button','더 보기','text-button');
      more.type='button';
      let offset=0;
      function append(){
        const batch=matches.slice(offset,offset+5).map(row=>result(row,version));
        list.append(...batch);
        if(offset)batch[0]?.firstElementChild.focus({preventScroll:true});
        offset+=batch.length;
        more.hidden=offset>=matches.length;
      }
      append();
      more.addEventListener('click',append);
      group.append(more);
      if(noMatch){
        const count=this.parentElement.querySelector('.results-heading strong');
        count.setAttribute('aria-live','polite');
        count.textContent=title;
        this.replaceChildren(note,list,more);
        onMap(groups,selected?.id);
      }else{
        this.replaceChildren(group);
        group.addEventListener('toggle',()=>{
          if(this.isConnected)onMap(group.open?groups:null,selected?.id);
        });
      }
    } catch {
      if(noMatch&&empty)empty.hidden=false;
      this.textContent='기관 자료를 불러오지 못했어요. 등록된 경로만 표시합니다.';
    }
  }
}
customElements.define('directory-results',DirectoryResults);
