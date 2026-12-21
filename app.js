import {provinces, provinceName, STUDENT_FIELDS, studentFacts, REGION_OPTIONS, EMPLOYMENT_OPTIONS, POLICY_SCOPES, policyScope, programInSchool, regionalProfile, analyzeSituation, applicationPeriod, buildRoute, capturePurpose, evaluate, findDestination, nextStep, recommend, reroute, restorePurpose, searchKey, searchProfile, sourceFreshness, STALE_AFTER_DAYS, todayKST, ageFromBirthDate, welfareTopics} from './lib/engine.js';
import {assertCatalog} from './lib/catalog.js';
import {mergeTabRecords, RECORD_VERSION, activateJourney, activeJourneyOf, completedIndexes, localJourneyFields, localNavigationFields, mergeJourneys, mergeNavigation, navigationRecord, portableJourneys, portableNavigation, removeJourney, restoreJourneys, restoreNavigation, saveJourney, transitionNavigation} from './lib/navigation.js';
import {createWelfareMap,categoryLabel} from './lib/welfare-map.js';
import {OFFICIAL_NOTICE, STRATEGIES, journeySnapshot, planWelfareRoutes, progressOf, replanWelfareRoute} from './lib/welfare-router.js';
import {assertChangelog, describeEntry, diffCatalogs, formatPublication, lastPublication, programHistory} from './lib/changelog.js';
import {noticeFeed,noticeTerm,restoreNoticeWatches,agenda,calendar,documentKind,stages,noteFor,restoreNotes,snapshots,pastApplications} from './lib/planner.js';
const paths={
  store:'<path d="M4 10v11h16V10M3 9l2-6h14l2 6a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0ZM9 21v-6h6v6"/>',
  pause:'<circle cx="12" cy="12" r="9"/><path d="M10 9v6m4-6v6"/>',
  unset:'<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>',
  reset:'<path d="M3 11a9 9 0 1 1 2 7M3 4v7h7"/>',
  upload:'<path d="M12 15V3m-4 4 4-4 4 4M4 17v4h16v-4"/>',
  route:'<circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h7.5a3.5 3.5 0 0 0 0-7h-7a3.5 3.5 0 0 1 0-7H16"/>',compass:'<circle cx="12" cy="12" r="9"/><path d="m16 8-2.5 5.5L8 16l2.5-5.5z"/>',grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',wallet:'<path d="M20 8V5H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h15V8H5a1 1 0 0 1 0-2"/><path d="M20 12h-5v4h5"/>',heart:'<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/>',book:'<path d="M3 4h6a4 4 0 0 1 3 1.5A4 4 0 0 1 15 4h6v15h-6a4 4 0 0 0-3 1.5A4 4 0 0 0 9 19H3zM12 6v14"/>',ticket:'<path d="M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4zM15 5v2m0 4v2m0 4v2"/>',cap:'<path d="m2 8 10-5 10 5-10 5zM6 10v7c4 3 8 3 12 0v-7M22 8v8"/>',building:'<path d="M3 21V7l9-4 9 4v14ZM8 21v-5h8v5M7 8h1m8 0h1M7 12h1m8 0h1"/>',bookmark:'<path d="M6 4h12v17l-6-4-6 4z"/>',sliders:'<path d="M4 6h5m4 0h7M4 12h9m4 0h3M4 18h2m4 0h10M9 3v6m4 0v6m-7 0v6"/>',search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',user:'<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',check:'<path d="m5 12 4 4L19 6"/>',close:'<path d="m6 6 12 12M18 6 6 18"/>',shield:'<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6z"/><path d="m8 12 3 3 5-6"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',pin:'<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 14 0Z"/><circle cx="12" cy="10" r="2"/>',flag:'<path d="M5 21V3h14l-3 4 3 4H5"/>',external:'<path d="M14 4h6v6m0-6-8 8m6 1v6H5V6h6"/>',back:'<path d="m14 6-6 6 6 6"/>',file:'<path d="M14 3H5v18h14V8zM14 3v5h5M8 12h8m-8 4h6"/>',download:'<path d="M12 3v12m-4-4 4 4 4-4M4 17v4h16v-4"/>',print:'<path d="M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6z"/>'};
// The published catalog uses the original icon key for culture and leisure.
paths.sparkles=paths.ticket;
const icon=(name)=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]||paths.compass}</svg>`;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const $=id=>document.getElementById(id), content=$('page-content');
const storageKey='stepnav-v2';
const catalogStorageKey=()=>catalog?.dataset==='staging'?'stepnav-catalog-review-v1':storageKey;
const policyLink=p=>p.policy?.officialUrl&&p.policy.officialUrl!=='Unknown'?p.policy.officialUrl:p.source;
function referenceLabel(program, href, index){
  if(href==='https://www.korea.kr/guide/copyRight.do')return '정책브리핑 저작권정책';
  if(href==='https://www.work24.go.kr/')return '고용24 누리집';
  return program.policy?'관련 공식 공지':index===0?'학교 공지':'공식 재단 공지';
}
let catalog, storageAvailable=true, toastTimer;
const studentDemo=document.body.hasAttribute('data-student-demo');
const additionalNotices={};
const studentKeys=STUDENT_FIELDS.map(({field})=>field);
const guideEdition=studentDemo&&document.body.hasAttribute('data-regional');
const studentInputs=['schoolId','enrollment',...studentKeys,...(guideEdition?['residence']:['province','district']),'employment'];
let preservedProfile={}, unreadableRecord;

function studentProfile(raw){
  // Only legacy Jeonbuk codes identify a province. "outside" cannot identify one.
  const oldRegion=REGION_OPTIONS.find(([code])=>code===raw.residence && code!=='outside');
  const province=Object.hasOwn(raw,'province')?raw.province:oldRegion?'전북특별자치도':'';
  const district=Object.hasOwn(raw,'province')?raw.district:oldRegion&&raw.residence!=='52000'?oldRegion[1]:'';
  const {age,employment}=regionalProfile(raw);
  const profile={schoolId:'national-students',...studentFacts(raw),
    enrollment:['enrolled','leave','graduate'].includes(raw.enrollment)?raw.enrollment:'',
    province:provinceName(province,district),
    age,employment,jobSeeking:raw.jobSeeking===true,interests:[]};
  profile.district=profile.province && typeof district==='string' && /^[가-힣 ]{1,24}$/.test(district)?district.trim():'';
  if(guideEdition){
    // Convert legacy free-text addresses without assuming an unconfigured visitor lives in Jeonbuk.
    const city=profile.district.replaceAll(' ','');
    const local=REGION_OPTIONS.find(([code,name])=>code!=='52000'&&code!=='outside'&&
      (city===name.slice(0,-1)||city.startsWith(name)));
    profile.residence=profile.province==='전북특별자치도'?local?.[0]||'52000':
      (profile.province||raw.residence==='outside'?'outside':'');
  }
  return profile;
}

// Keep unmappable values out of the active profile but preserve them on unrelated saves.
function storedStudentProfile(profile){
  const stored={...profile};
  for(const key of Object.keys(preservedProfile)){
    if(!Object.hasOwn(profile,key)||profile[key]===''||profile[key]==null)stored[key]=preservedProfile[key];
  }
  return stored;
}

function setupStudentForm(form){
  if(guideEdition&&form.elements.namedItem('province')){
    form.querySelector('[data-field="province"]').dataset.field='residence';
    form.elements.namedItem('province').name='residence';
    form.elements.namedItem('district').closest('label').remove();
  }
  const options=values=>[['','미선택'],...values].map(([value,label])=>
    `<option value="${esc(value)}">${esc(label)}</option>`).join('');
  const fields=[
    ['enrollment','학적',[['enrolled','재학 중'],['leave','휴학 중'],['graduate','졸업생']]],
    ...STUDENT_FIELDS.map(({field,label,options:values})=>[field,label,values.map(([v])=>[v,v])]),
    guideEdition?['residence','현재 거주지',REGION_OPTIONS.map(([code,label])=>[code,code==='52000'?'전북 (시·군 미선택)':label])]:
      ['province','거주 시·도',provinces.map(v=>[v,v])],
    ['employment','취업 상태',EMPLOYMENT_OPTIONS]];
  for(const [field,label,values] of fields){
    const select=form.elements.namedItem(field);
    select.innerHTML=options(values);
    form.querySelector(`[data-field="${field}"] .profile-field-label`).textContent=label;
  }
}

function updateDistrict(form){
  if(guideEdition)return;
  const district=form.elements.namedItem('district');
  district.disabled=!form.elements.namedItem('province').value;
  if(district.disabled)district.value='';
}

let baseline, diskText, generation, pendingWrites=0, discardBefore=0;
let state=readLocalState(storageKey);
let view='home', routeId=null, query='', category='all', scope='all', includeClosed=false, dueSoon=false, onlyMatched=false, journeyFilter='all', expandedStep=null, returnView='catalog', destinationQuery='', selectedId=null, mapOverview=false, showAllResults=false, filterExpanded=false;
let routeMode='detail', rerouting=false;
let planGoal=null, planRouteId=null, planFocus='balanced', activePlan=null;
function readLocalState(key){
  const initial={profile:{schoolId:'jbnu',interests:[]},saved:[],navigation:{},lastRoute:null};
  try{
    const text=localStorage.getItem(key);
    diskText=text;
    generation=null;
    if(studentDemo)unreadableRecord=text;
    const raw=JSON.parse(text);
    generation=raw?.generation??null;
    // Keep the full date outside the profile used by search and journey snapshots.
    if(raw?.birthDate){
      const age=ageFromBirthDate(raw.birthDate);
      if(age==null)delete raw.birthDate;
      raw.profile={...raw.profile,age};
    }
    if(studentDemo && raw && typeof raw==='object' && !Array.isArray(raw)){
      unreadableRecord=raw.unreadableRecord;
      const original=raw.profile??{};
      const profile=studentProfile(original);
      preservedProfile=Object.fromEntries(Object.entries(original).filter(([k,v])=>!Object.hasOwn(profile,k)||
        (v!=='' && v!=null && (profile[k]===''||profile[k]==null))));
      return {...initial,...raw,profile};
    }
    if(!raw||typeof raw!=='object')return initial;
    const profile=raw.profile||{};
    return {...initial,...raw,profile:{schoolId:typeof profile.schoolId==='string'?profile.schoolId.slice(0,50):'jbnu',
      enrollment:['enrolled','leave','graduate'].includes(profile.enrollment)?profile.enrollment:'',
      year:['1','2','3','4','5'].includes(profile.year)?profile.year:'',
      major:typeof profile.major==='string'?profile.major.slice(0,50):'',
      interests:[],jobSeeking:profile.jobSeeking===true,...regionalProfile(profile)}};
  }catch{storageAvailable=false;return initial;}
}
const hasProfile=()=>Boolean(state.profile.jobSeeking||(studentDemo&&(state.profile.province||studentKeys.some(k=>state.profile[k])))||state.profile.enrollment||state.profile.year||state.profile.major||Object.keys(regionalProfile(state.profile)).length);
const effectiveProfile=()=>searchProfile(catalog,state.profile,query);
const welfareText=value=>value==='Unknown'?'공식 안내에서 확인해 주세요.':value;
const catOf=p=>catalog.categories.find(c=>c.id===p.category);
const programById=id=>catalog.programs.find(p=>p.id===id);
const currentSchool=()=>catalog.schools.find(s=>s.id===state.profile.schoolId)||catalog.schools[0];
const here=p=>Boolean(p&&programInSchool(p,currentSchool().id));
const currentPrograms=()=>catalog.programs.filter(p=>!p.retired&&here(p));
// The student overview follows the default list. Unknown dates still need review.
function overviewPrograms(){
  const programs=currentPrograms();
  if(!studentDemo)return programs;
  const now=new Date();
  return programs.filter(p=>applicationPeriod(p,now).state!=='closed');
}
const savedHere=()=>state.saved.filter(id=>here(programById(id)));
const usesPolicyScopes=()=>catalog.programs.some(p=>!p.retired&&['regional','national'].includes(policyScope(p))&&here(p));
const scopeNames={...POLICY_SCOPES,regional:'전북 지역',national:'전국'};
const scopeLabel=p=>scopeNames[policyScope(p)]??'지원 범위 확인 필요';
const eligibilityDisplay={
  eligible:['matched','조건 일치'], unknown:['check',studentDemo?'추가 확인 필요':'조건 확인 필요'], ineligible:['ineligible','조건 불일치']
};
const eligibilityDetails={eligible:'입력 조건과 맞아요',unknown:'추가 확인 필요',ineligible:'조건이 맞지 않아요'};
const availabilityLabels={open:'접수 가능',upcoming:'접수 예정',closed:'접수 마감',unverified:'일정 확인'};
const shortDate=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'numeric',day:'numeric'});
const shortTime=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function dateLabel(value){
  const timed=value.includes('T'), date=new Date(timed?value:value+'T00:00:00+09:00');
  return shortDate.format(date)+(timed?' '+shortTime.format(date):'');
}
function programSourceLine(p){
  const scopeName=studentDemo?(fileSource(p.source)?'장학재단 자료':'정책브리핑'):scopeLabel(p);
  return `<p class="program-source"><span class="policy-scope">${esc(scopeName)}</span><span>${esc(p.publisher==='Unknown'?'제공기관 확인 필요':p.publisher)}</span></p>`;
}
function applicationAvailability(p,e){
  const upcoming=e.availability==='upcoming';
  const boundary=upcoming?p.opensAt:(e.deadline.days===null?null:p.deadline);
  const label=e.availability==='closed'&&p.retired?'공식 안내 종료'
    :e.availability==='unverified'&&p.welfare?.periodKind==='campus'?'대학별 모집 일정 확인'
    :e.availability==='unverified'&&p.welfare?.periodKind==='reference'?'연간 자료 · 실제 접수 기간 확인 필요'
    :availabilityLabels[e.availability];
  return `<div class="application-meta" aria-label="접수 일정">
    <span class="availability ${e.availability}">${label}</span>
    ${boundary?`<span class="application-date">${upcoming?'시작':'마감'} ${esc(dateLabel(boundary))}</span>`:''}
  </div>`;
}
const recordFor=p=>navigationRecord(state.navigation,p);
const completedFor=p=>completedIndexes(p,recordFor(p));
const startedFor=p=>recordFor(p).phase!=='ready';
const openedFor=(p,i)=>recordFor(p).opened.includes(p.steps[i]?.id);
const planFor=p=>buildRoute(p,effectiveProfile(),completedFor(p),new Date());
const guidingRoute=p=>Boolean(p&&routeMode==='guide'&&recordFor(p).phase==='active'&&!planFor(p).gate);
const hasSearch=()=>Boolean(query||destinationQuery||rerouting);
paths.house='<path d="M3 10 12 3l9 7v11h-6v-7H9v7H3Z"/>';
paths.briefcase='<rect x="2" y="7" width="20" height="14" rx="3"/><path d="M8 7V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v3M2 12q10 4 20 0M12 13v3"/>';
paths.plus='<path d="M12 5v14M5 12h14"/>';
paths.minus='<path d="M5 12h14"/>';
paths.locate='<circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>';
paths.fit='<path d="M4 9V5q0-1 1-1h4m6 0h4q1 0 1 1v4m0 6v4q0 1-1 1h-4M9 20H5q-1 0-1-1v-4"/>';
paths.panel='<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14m7-9-2 2 2 2"/>';
paths.chevron='<path d="m9 6 6 6-6 6"/>';
paths.down='<path d="m6 9 6 6 6-6"/>';
paths.moon='<path d="M20.9 13.3A9 9 0 0 1 10.7 3.1 9 9 0 1 0 20.9 13.3Z"/>';
paths.sun='<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5"/>';

const themeMedia=window.matchMedia?.('(prefers-color-scheme: dark)');
function syncTheme(){
  const dark=document.documentElement.dataset.theme==='dark'||(!document.documentElement.dataset.theme&&themeMedia?.matches);
  const button=document.querySelector('.theme-button');
  button.dataset.icon=dark?'sun':'moon';
  button.innerHTML=icon(button.dataset.icon);
  button.setAttribute('aria-label',dark?'라이트 모드로 전환':'다크 모드로 전환');
  document.querySelector('meta[name="theme-color"]').content=dark?'#171e24':'#edf1ef';
}
function setTheme(theme){
  if(theme)document.documentElement.dataset.theme=theme;
  else delete document.documentElement.dataset.theme;
  try{if(theme)localStorage.setItem('stepnav-theme',theme);else localStorage.removeItem('stepnav-theme');}catch{}
  syncTheme();
}

function fillIcons(parent=document){parent.querySelectorAll('[data-icon]').forEach(n=>n.innerHTML=icon(n.dataset.icon));}
function intentLabel(employment){
  return employment==='employed'?'이직 준비 중':'취업 준비 중';
}
function employmentLabel({employment,jobSeeking}){
  const current=EMPLOYMENT_OPTIONS.find(([id])=>id===employment)?.[1];
  if(!jobSeeking)return current;
  return [current,intentLabel(employment)].filter(Boolean).join(' · ');
}
function profileLabel(profile=state.profile){
  if(studentDemo){
    const academic=[({enrolled:'재학 중',leave:'휴학 중',graduate:'졸업생'})[profile.enrollment],
      ...studentKeys.map(k=>profile[k])];
    const place=guideEdition?[profile.residence==='outside'?'전북 외 지역':profile.district||profile.province]:[profile.province,profile.district];
    const common=[...place,profile.age!=null?`만 ${profile.age}세`:'',
      employmentLabel(profile)];
    return (localDirectory()?[...common,...academic]:[...academic,...common]).filter(Boolean).join(' · ')||'내 위치 미설정';
  }
  return [({enrolled:'재학 중',leave:'휴학 중',graduate:'졸업생'})[profile.enrollment],profile.year?`${profile.year==='5'?'5학년 이상':`${profile.year}학년`}`:'',REGION_OPTIONS.find(([id])=>id===profile.residence)?.[1],profile.age!=null?`만 ${profile.age}세`:'',employmentLabel(profile)].filter(Boolean).join(' · ')||'내 위치 미설정';}
function profileSummary(profile){
  if(studentDemo&&profileLabel(profile)!=='내 위치 미설정')return profileLabel(profile);
  if(profile.jobSeeking||profile.enrollment||profile.year||Object.keys(regionalProfile(profile)).length)return profileLabel(profile);
  return profile.major?'전공·모집 구분 설정됨':'내 위치 미설정';
}
function normalizedState(raw){
  const navigation=restoreNavigation(catalog,raw);
  if(!catalog.schools.some(s=>s.id===raw.profile.schoolId))raw.profile.schoolId=catalog.schools[0].id;
  return {recordVersion:RECORD_VERSION,...(localDirectory()?{agency:agencyRecords(raw.agency),watches:localDirectory().restoreWatches(raw.watches)}:{}),
    birthDate:raw.birthDate,profile:raw.profile,...navigation,...restoreJourneys(catalog,raw),
    ...(studentDemo?{noticeWatches:restoreNoticeWatches(raw.noticeWatches),notes:restoreNotes(catalog,navigation.saved,raw.notes),archive:pastApplications(catalog,raw)}:{})};
}

function refreshOtherTab(){
  if(!catalog||!baseline||pendingWrites||!storageAvailable)return;
  try{
    const text=localStorage.getItem(catalogStorageKey());
    if(text===diskText)return;
    const raw=readLocalState(catalogStorageKey());
    state=normalizedState(raw);
    baseline=structuredClone(state);
    redisplayRecords();
  }catch{storageAvailable=false;}
}
function redisplayRecords(){
  updateShell();
  const results=content.querySelector('directory-results');
  if(results){
    results.querySelectorAll('details').forEach(el=>el.refreshRecord?.());
    results.refreshWatch?.();
  }
  else if(!activeSheet&&!document.activeElement?.matches('input,textarea,select'))render();
}
window.addEventListener('storage',event=>{
  if(event.key===catalogStorageKey()||event.key===null)refreshOtherTab();
});
window.addEventListener('pageshow',refreshOtherTab);

// Keep single-tab writes synchronous, including a click immediately followed by reload.
// The first contender asks the holder to release. Both then queue writes on the same lock.
let soloWriter=false;
function prepareWriter(){
  if(!navigator.locks||!window.BroadcastChannel)return;
  const key=catalogStorageKey();
  const channel=new BroadcastChannel(key+'-writers');
  let release, contested=false;
  function yieldWriter(){
    contested=true;
    soloWriter=false;
    release?.();
  }
  channel.onmessage=event=>{
    yieldWriter();
    if(event.data==='join')channel.postMessage('share');
  };
  channel.postMessage('join');
  window.addEventListener('pagehide',()=>{yieldWriter();channel.close();},{once:true});
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)yieldWriter();
  },{once:true});
  navigator.locks.request(key,{ifAvailable:true},lock=>{
    if(!lock||contested||document.hidden||pendingWrites)return;
    soloWriter=true;
    return new Promise(resolve=>{release=resolve;});
  }).catch(yieldWriter);
}

function saveState({erase=false,importing=false}={}){
  const key=catalogStorageKey(), base=baseline, next=structuredClone(state);
  baseline=next;
  const queued=pendingWrites++>0, sequence=discardBefore;
  updateShell();
  function commit(){
    const current=localStorage.getItem(key);
    if(sequence!==discardBefore&&!erase)return false;
    const concurrent=queued||current!==diskText;
    let value=next;
    if(erase){
      localStorage.removeItem(key);
      diskText=null;
      generation=null;
    }else{
      if(concurrent){
        const previous=generation, hadRecord=diskText!==null;
        const latest=normalizedState(readLocalState(key));
        if(hadRecord&&(!current||previous&&previous!==generation)){
          discardBefore++;
          // Another tab erased everything. Discard edits to that generation.
          state=latest;
          baseline=structuredClone(latest);
          redisplayRecords();
          toast('다른 탭에서 기존 기록을 지웠어요. 최신 기록을 확인하세요.');
          return false;
        }
        try{value=mergeTabRecords(base,next,latest,importing);}
        catch(error){
          if(!(error instanceof RangeError))throw error;
          discardBefore++;
          state=latest;
          baseline=structuredClone(latest);
          redisplayRecords();
          toast('다른 탭과 합치면 저장 한도를 넘어 이번 변경을 취소했어요.');
          return false;
        }
      }
      generation??=crypto.randomUUID?.()??String(Date.now());
      const record={...value,generation,...localNavigationFields(catalog,value.navigation),...localJourneyFields(value)};
      if(studentDemo){
        record.profile=storedStudentProfile(value.profile);
        record.snapshots=snapshots(catalog,value);
        record.unreadableRecord=unreadableRecord;
      }
      if(record.birthDate)record.profile={...record.profile,age:undefined};
      const text=JSON.stringify(record);
      localStorage.setItem(key,text);
      diskText=text;
      if(concurrent&&pendingWrites===1){
        state=value;
        baseline=structuredClone(value);
        redisplayRecords();
      }
    }
    storageAvailable=true;
    return true;
  }
  function failed(){
    storageAvailable=false;
    toast('브라우저 저장을 사용할 수 없어 이번 접속 중에만 기록이 유지돼요.');
    return false;
  }
  function finish(){
    pendingWrites--;
    if(!pendingWrites)refreshOtherTab();
  }
  if(navigator.locks&&!soloWriter){
    const write=navigator.locks.request(key,commit).catch(failed).finally(finish);
    // Also wake a later tab that acquired an idle lock while this page was cached.
    if(window.BroadcastChannel){
      const wake=new BroadcastChannel(key+'-writers');
      wake.postMessage('share');
      wake.close();
    }
    return write;
  }
  try{return commit();}catch{return failed();}finally{finish();}
}
// Keep the toast above the docked mobile action so it never covers the primary button.
function placeToast(){
  const dock=$('panel-mobile-action'), rect=dock&&!dock.hidden&&dock.getClientRects().length?dock.getBoundingClientRect():null;
  const lift=rect&&rect.height>0&&rect.top<window.innerHeight?Math.ceil(window.innerHeight-rect.top):0;
  $('toast').style.setProperty('--toast-lift',`${lift}px`);
}
function toast(message){placeToast();$('toast').textContent=message;$('toast').classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('visible'),2800);}
function currentTab(){
  if(view==='guide'||document.body.dataset.mode==='guide')return 'guide';
  if(view==='journeys'||(view==='route'||view==='plan')&&returnView==='journeys')return 'journeys';
  return 'home';
}
function updateShell(){
  if(!catalog)return;
  // Outdated data is announced once per screen: a route shows its own check date, every other screen the catalog's.
  const age=sourceFreshness(catalog.updatedAt,new Date()), ageNote=$('data-age');
  const showAge=!localDirectory()?.regional&&age.stale&&!content.querySelector('.freshness-note');
  if(ageNote.hidden===showAge){
    ageNote.textContent=showAge?`제도 정보를 마지막으로 확인한 지 ${age.days}일이 지났어요. 신청 전에 공식 안내에서 최신 내용을 꼭 확인해 주세요.`:'';
    ageNote.hidden=!showAge;
  }
  if(studentDemo&&!localDirectory()){
    $('notice-open').hidden=false;
    const count=Object.keys(state.noticeWatches||{}).length?noticeFeed(catalog,state.noticeWatches).count:0;
    $('notice-count').textContent=count?' '+count:'';
    if($('notice-dialog').open)renderNotices();
  }
  $('saved-count').textContent=savedHere().length+(state.agency?.filter(r=>!r.archived).length||0);
  if(!studentDemo)$('school-name').textContent=currentSchool().name;
  const configured=hasProfile();
  const situation=configured?profileSummary(state.profile):'내 위치 설정';
  $('profile-summary').textContent=situation;
  $('profile-summary').classList.toggle('is-placeholder',!configured);
  $('departure-button').setAttribute('aria-label',`출발지 · ${situation}`);
  document.querySelectorAll('button[data-view]').forEach(button=>{
    const active=button.dataset.view===currentTab();
    button.classList.toggle('active',active);
    if(active)button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  });
}
const mapApp=$('welfare-app'), panel=$('main'), panelScroll=$('panel-scroll'), sheet=$('panel-sheet');
const mobileAction=$('panel-mobile-action');
let dockedAction, dockPlaceholder;
const mobileMedia=window.matchMedia?.('(max-width: 899px)');
const mobileLayout=()=>Boolean(mobileMedia?.matches);
function setPanelCollapsed(collapsed){
  panel.hidden=collapsed;
  mapApp.classList.toggle('panel-collapsed',collapsed);
  $('panel-expand').hidden=!collapsed;
}
const map=createWelfareMap({
  guideLayout:guideEdition,
  element:$('map-surface'), art:$('map-art'), markers:$('map-markers'), icon, escape:esc,
  getFrame(box){
    const mobile=mobileLayout();
    const topPanel=$('panel-top').getBoundingClientRect();
    const toolbar=document.querySelector('.map-toolbar');
    const filtersBottom=toolbar.hidden?0:toolbar.getBoundingClientRect().bottom;
    const left=mobile?6:panel.hidden?56:panel.getBoundingClientRect().right-box.left+20;
    const overview=mobile&&studentDemo&&['explore','compare','journeys'].includes(document.body.dataset.mode);
    const top=mobile?Math.max(topPanel.bottom,filtersBottom)-box.top+(overview?2:7):Math.max(26,filtersBottom-box.top+12);
    const bottom=mobile?sheet.getBoundingClientRect().top-box.top-(overview?6:18):box.height-32;
    const obstacles=['.map-key','.map-controls'].map(selector=>document.querySelector(selector).getBoundingClientRect())
      .filter(rect=>rect.width&&rect.height)
      .map(rect=>({left:rect.left-box.left,right:rect.right-box.left,top:rect.top-box.top,bottom:rect.bottom-box.top}));
    return {x:left,y:top,width:Math.max(1,box.width-left-(mobile?53:64)),height:Math.max(1,bottom-top),mobile,obstacles};
  }
});
const sheetHeights=studentDemo
  ?{explore:42, compare:42, journeys:42, detail:58, guide:60, plan:56}
  :{explore:22, compare:42, journeys:48, detail:44, guide:43, plan:50};
let sheetPercent=sheetHeights.explore, sheetDrag, suppressSheetClick=false;
function setSheetHeight(percent){
  sheetPercent=Math.min(72,Math.max(12,percent));
  mapApp.style.setProperty('--sheet-height',`${sheetPercent}dvh`);
  mapApp.classList.toggle('compact-sheet',sheetPercent<18);
  $('sheet-handle').setAttribute('aria-expanded',String(sheetPercent>sheetHeights[document.body.dataset.mode]));
  map.updateSize();
}
const sheetHandle=$('sheet-handle');
sheetHandle.addEventListener('pointerdown',event=>{
  if(event.button!==0||!event.isPrimary)return;
  suppressSheetClick=false;
  sheetDrag={id:event.pointerId,y:event.clientY,percent:sheetPercent,moved:false};
  sheetHandle.setPointerCapture?.(event.pointerId);
});
sheetHandle.addEventListener('pointermove',event=>{
  if(!sheetDrag||sheetDrag.id!==event.pointerId)return;
  const distance=sheetDrag.y-event.clientY;
  if(!sheetDrag.moved&&Math.abs(distance)<6)return;
  sheetDrag.moved=true;
  setSheetHeight(sheetDrag.percent+100*distance/window.innerHeight);
});
for(const type of ['pointerup','pointercancel','lostpointercapture'])sheetHandle.addEventListener(type,event=>{
  if(!sheetDrag||sheetDrag.id!==event.pointerId)return;
  suppressSheetClick=sheetDrag.moved;
  sheetDrag=null;
});
sheetHandle.addEventListener('keydown',event=>{
  const change={ArrowUp:10,ArrowDown:-10,Home:12-sheetPercent,End:72-sheetPercent}[event.key];
  if(change===undefined)return;
  event.preventDefault();
  setSheetHeight(sheetPercent+change);
});
function layoutMap(){
  if(mobileLayout()){
    const top=$('panel-top').getBoundingClientRect().bottom;
    mapApp.style.setProperty('--panel-top-height',`${top+5}px`);
  }else mapApp.style.removeProperty('--panel-top-height');
  map.updateSize();
  if(studentDemo)fitProgramList();
}
window.addEventListener('resize',layoutMap);
mobileMedia?.addEventListener?.('change',()=>{
  if(mobileLayout()&&panel.hidden)setPanelCollapsed(false);
  dockMobileAction();
  layoutMap();
});
window.addEventListener('resize',placeToast);
if(window.ResizeObserver){
  // Updating the measured header can resize the sheet in the same observer cycle.
  let frame;
  const resizeObserver=new ResizeObserver(()=>{
    if(frame)return;
    frame=requestAnimationFrame(()=>{frame=null;layoutMap();});
  });
  for(const element of [$('panel-top'),sheet,$('map-surface')])resizeObserver.observe(element);
  // The dock appears, hides or changes height after renders and sheet drags; move a visible toast with it.
  new ResizeObserver(placeToast).observe(mobileAction);
}

function selectedProgram(){
  const p=programById(selectedId);
  return here(p)?p:null;
}

function alternativeRoutes(program,purpose,filters={}){
  return reroute(catalog,program,{profile:effectiveProfile(),purpose,now:new Date(),...filters});
}
function currentReroute(){
  const origin=rerouting&&programById(rerouting.fromId);
  if(!here(origin))return null;
  const result=alternativeRoutes(origin,rerouting.purpose,{category,onlyMatched});
  return recordFor(origin).routeChanged&&result.reason==='requested'
    ?{...result,label:'공식 안내가 변경돼 대안 경로를 다시 찾고 있어요.'}:result;
}
function reviewedMatches(options){
  const entries=recommend(catalog,options);
  const ids=historyEntry()?.reviewedIds;
  return ids?.length?entries.filter(item=>ids.includes(item.id)):entries;
}
function discoveryItems(){
  const items=currentReroute()?.candidates ?? reviewedMatches({
    profile:state.profile,query,destination:destinationQuery,category,scope,includeClosed,onlyMatched,now:new Date()
  });
  if(!studentDemo||!dueSoon||rerouting)return items;
  return items.filter(({eligibilityResult:e})=>e.eligibility!=='ineligible'&&e.availability==='open'&&e.deadline.days!==null&&e.deadline.days<=14)
    .sort((a,b)=>a.eligibilityResult.deadline.days-b.eligibilityResult.deadline.days);
}
// Programs hidden only because their official period is over (shown on request, never silently).
function closedMatches(){
  if(includeClosed||rerouting)return 0;
  const options={profile:state.profile,query,destination:destinationQuery,category,scope,onlyMatched,now:new Date()};
  return reviewedMatches({...options,includeClosed:true}).length-reviewedMatches(options).length;
}
function displayedItems(items=discoveryItems()){
  if(studentDemo&&(hasSearch()||category!=='all'))return items;
  return view==='home'&&!historyEntry()?.browsing&&!destinationQuery&&!showAllResults?items.slice(0,3):items;
}
function dockMobileAction(){
  if(dockedAction&&dockPlaceholder?.isConnected)dockPlaceholder.replaceWith(dockedAction);
  dockedAction=null;
  dockPlaceholder=null;
  mobileAction.replaceChildren();
  mobileAction.hidden=true;
  if(!mobileLayout()||content.querySelector('.guide-buttons'))return;
  if(view==='route'&&!dockedAction)dockedAction=content.querySelector('.trip-start .button.primary:not(:disabled), .arrival-actions .button.primary');
  if(view==='plan')dockedAction=content.querySelector('.replan-banner [data-action="accept-replan"]');
  if(!dockedAction)return;
  dockPlaceholder=document.createComment('mobile action');
  dockedAction.replaceWith(dockPlaceholder);
  mobileAction.append(dockedAction);
  mobileAction.hidden=false;
}
const destinationLabel=term=>Array.isArray(term)?term.join(' · '):term;
function updateDock(){
  $('situation-query').value=query;
  const entry=historyEntry();
  const topic=localDirectory()&&welfareTopics.find(t=>t.id===entry?.directoryTopic);
  const field=categoryLabel(localDirectory()?.regional?.name(topic?.id)||topic?.name||catalog.categories.find(c=>c.id===category)?.name);
  const term=entry?.directoryTerm;
  const summary=Array.isArray(term)&&term.length>2?term[0]+' 외 '+(term.length-1)+'개':destinationLabel(term);
  const label=destinationQuery||summary||(studentDemo&&query)||
    (entry?.reviewedIds?.length?field+' '+entry.reviewedIds.length+'개':field);
  $('destination-summary').textContent=label||'필요한 지원 선택';
  $('destination-summary').classList.toggle('is-placeholder',!label);
  $('clear-destination').hidden=!label;
  if(activeSheet!==$('destination-dialog')){
    $('destination-query').value=destinationQuery;
    $('destination-suggestions').hidden=true;
  }
  $('situation-query').removeAttribute('aria-invalid');
  $('search-error').hidden=true;
}
function showTopicMap(groups,active){
  if(!groups){renderMap();return;}
  $('map-route-key').hidden=true;
  const topics=localDirectory()?.regional?.topics;
  // Missing counts must never remove a region's name from the base map.
  const fields=topics?topics.map(t=>groups.find(g=>g.id===t.id)??t):groups;
  map.renderTopics(fields,active,topics&&view==='journeys'?'저장한 경로':undefined);
}
function showAgencyRoute(selected,completed,next){
  if(view!=='guide'||historyEntry()?.agencyId!==selected.id)return;
  const initial=!document.querySelector('.nav-waypoint[data-action="agency-step"]');
  $('map-route-key').hidden=true;
  map.render({
    programs:[selected],categories:localDirectory()?.regional?.topics??welfareTopics,visible:[],alternatives:[],selected,
    category:guideEdition?'all':undefined,
    focusedRoute:true,guiding:true,application:true,completed,next
  });
  if(initial&&guideEdition)map.showOverview();
  else if(initial||document.querySelector('.nav-waypoint.target[hidden]'))map.fit();
}
function renderMap(){
  const regional=localDirectory()?.regional;
  if(regional){
    showTopicMap(regional.topics);
    return;
  }
  const mode=document.body.dataset.mode;
  // A profile changes ranking only. Browsing without a destination cannot draw a route.
  const comparing=mode==='compare'&&hasSearch();
  const steady=studentDemo&&['explore','compare','journeys'].includes(mode)&&!comparing;
  const pinned=steady||mode==='explore'?null:selectedProgram();
  const saved=studentDemo && view==='journeys'
    ?myAgenda().filter(row=>journeyFilter==='all'||row.submitted===(journeyFilter==='after')).map(row=>row.program)
    :savedHere().map(programById);
  const routeFromSaved=view==='journeys'||view==='route'&&returnView==='journeys';
  const exploring=!routeFromSaved&&(query||destinationQuery||category!=='all'||scope!=='all'||onlyMatched||includeClosed||dueSoon);
  const visible=mode==='guide'?[]:routeFromSaved?saved.filter(p=>category==='all'||p.category===category):exploring?displayedItems():overviewPrograms();
  const requireVisible=comparing||studentDemo&&(view==='journeys'||dueSoon&&mode==='compare');
  const selected=requireVisible&&!visible.some(p=>p.id===pinned?.id)?null:pinned;
  const choices=routeFromSaved||exploring?visible:recommend(catalog,{profile:state.profile,category:selected?.category,now:new Date()});
  const limit=comparing?(studentDemo?visible.length:4):2;
  const alternatives=mode!=='guide'&&view!=='journeys'&&(selected||comparing)?choices.filter(p=>{
    return p.id!==selected?.id&&p.steps.length&&!planFor(p).gate;
  }).slice(0,limit):[];
  const completed=selected?completedFor(selected):[];
  const departure=hasProfile()?profileSummary(state.profile):'내 위치';
  const planRoute=view==='plan'?selectedPlanRoute():null;
  const key=$('map-route-key');
  if(planRoute){
    const stopsOf=route=>route.stops.map(s=>({program:programById(s.programId),done:s.status==='route_completed',current:route.position.current===s.programId,next:s.progress.confirmed,completed:completedFor(programById(s.programId))})).filter(s=>s.program);
    map.render({programs:currentPrograms(),categories:catalog.categories,category:'all',journey:{
      stops:stopsOf(planRoute),
      alternatives:activePlan.routes.filter(r=>r!==planRoute).slice(0,2).map(r=>stopsOf(r).map(s=>({...s,done:false,current:false,completed:[]})))
    }});
    key.hidden=false;
    key.firstElementChild.hidden=false;
    key.lastElementChild.hidden=activePlan.routes.length<2;
    return;
  }
  map.render({
    programs:currentPrograms(),categories:catalog.categories,visible:mode==='detail'?alternatives:visible,alternatives,selected,category,
    steady:steady||studentDemo&&comparing&&!selected, studentOverview:studentDemo&&!exploring&&!routeFromSaved,
    profile:departure, comparing, direct:studentDemo&&comparing, savedMap:view==='journeys', focusedRoute:mode==='guide'||mode==='detail',
    completed,next:selected?nextStep(selected,completed):null,guiding:guidingRoute(selected)
  });
  key.hidden=!selected&&!alternatives.length;
  key.firstElementChild.hidden=!selected;
  key.lastElementChild.hidden=!alternatives.length;
  $('map-filters').querySelectorAll('[data-category]').forEach(button=>{
    const active=button.dataset.category===category;
    button.classList.toggle('active',active);
    button.setAttribute('aria-pressed',active);
  });
}

function empty(title,description,button='전체 제도 보기',action='browse',heading='h2'){
  return `<section class="empty-state"><${heading}>${esc(title)}</${heading}><p>${esc(description)}</p><button class="button ${action==='browse'?'browse-programs':'subtle'}" data-action="${action}">${action==='browse'?icon('compass'):''}${esc(button)}</button></section>`;
}
function bookmark(p){const saved=state.saved.includes(p.id);return `<button class="bookmark-button" data-action="save" data-id="${esc(p.id)}" aria-pressed="${saved}" aria-label="${esc(p.title)} ${saved?'저장 해제':'경로 저장'}">${icon('bookmark')}</button>`;}
// Use the space left below the search controls. A compact list keeps the map visible.
function fitProgramList(direction=0){
  const grid=$('program-grid'), pager=$('program-pager');
  if(!pager||!grid||!panelScroll.clientHeight)return;
  const cards=[...grid.querySelectorAll('.program-card')];
  if(!cards.length)return;
  const style=getComputedStyle(grid);
  const columns=style.gridTemplateColumns.split(' ').length;
  const offset=grid.getBoundingClientRect().top-panelScroll.getBoundingClientRect().top+panelScroll.scrollTop;
  const extra=grid.nextElementSibling?.matches('directory-results')?44:0;
  const space=panelScroll.clientHeight-offset-extra-Math.max(44,pager.parentElement.offsetHeight)-4;
  const rowHeight=parseFloat(style.gridAutoRows);
  if(!rowHeight)return;
  const rows=Math.max(1,Math.floor(space/rowHeight));
  const size=rows*columns;
  const pages=Math.ceil(cards.length/size);
  const selected=cards.findIndex(c=>c.classList.contains('selected'));
  const index=Number(grid.dataset.start??historyEntry()?.listStart??Math.max(0,selected));
  const page=Math.min(pages-1,Math.max(0,Math.floor(index/size)+direction));
  const start=page*size;
  grid.dataset.start=String(start);
  cards.forEach((card,i)=>card.hidden=i<start||i>=start+size);
  pager.hidden=pages===1;
  pager.querySelector('span').textContent=`${page+1} / ${pages}`;
  pager.firstElementChild.disabled=page===0;
  pager.lastElementChild.disabled=page===pages-1;
}
// A nationwide dataset can still contain municipal programmes. Never infer
// residency from the dataset scope or from the viewer's own location.
function supportCaption(p){
  const residence=p.eligibility?.match(/지역거주여부([^·※]*)/)?.[1]||'';
  const area=residence.match(/(?:^|\s)([가-힣]{2,6}(?:시|군|구))에?(?=\s|$)/)?.[1];
  const provider=p.publisher!=='Unknown'?p.publisher:'';
  return [catOf(p)?.name,area||provider].filter(Boolean).join(' · ');
}
function renderNotices(){
  const entries=Object.entries(state.noticeWatches||{});
  const {items,count}=noticeFeed(catalog,state.noticeWatches);
  $('notice-list').innerHTML=`<div class="query-examples">${entries.map(([id,w])=>
    `<button data-action="notice-remove" data-id="${esc(id)}" aria-label="${esc(w.term)} 키워드 삭제">${esc(w.term)} ×</button>`).join('')}</div>
    <div class="section-heading"><h3>${entries.length?'관심':'전체'} 공고 ${items.length}건</h3>
    ${count?`<button class="text-button" data-action="notice-read">변경 ${count}건 확인</button>`:''}</div>
    ${items.map(({p,period,change})=>`<button class="notice-row" data-action="notice-route" data-id="${esc(p.id)}">
      <strong>${change?`<span>${esc(change)}</span> `:''}${esc(p.title)}</strong>
      <small>${esc(noticePeriod(p,{availability:period}))} · ${esc(welfareText(p.publisher))} · ${esc(p.checkedAt)} 확인</small>
    </button>`).join('')||'<p class="subtle-copy">현재 해당하는 공고가 없어요. 새로 등록되면 여기에 표시돼요.</p>'}`;
}
async function updateNotices(action,key){
  const input=$('notice-term'),message=$('notice-message');
  const watches={...state.noticeWatches};
  if(action==='notice-add'){
    const term=noticeTerm(input.value);
    if(!term){message.textContent='한글, 영문, 숫자로 두 글자 이상 입력하세요.';return;}
    key='term-'+searchKey(term);
    if(Object.hasOwn(watches,key)){message.textContent='이미 등록한 키워드예요.';return;}
    if(Object.keys(watches).length>=8){message.textContent='최대 8개까지 등록할 수 있어요.';return;}
    watches[key]=noticeFeed(catalog,{[key]:{term,seen:{}}}).snapshot[key];
    input.value='';
  }else if(action==='notice-remove')delete watches[key];
  state.noticeWatches=action==='notice-read'?noticeFeed(catalog,watches).snapshot:watches;
  const written=await saveState();
  message.textContent=written?(action==='notice-add'?'키워드를 등록했어요.':action==='notice-remove'?'키워드를 삭제했어요.':'변경 사항을 확인했어요.'):
    storageAvailable?'저장된 키워드를 다시 확인하세요.':'브라우저 저장이 차단돼 이번 접속 중에만 유지돼요.';
}
function noticePeriod(p,e){
  if(e.availability==='closed')return '자료상 마감';
  if(e.availability==='upcoming')return '접수 예정';
  if(p.welfare?.periodKind==='campus')return '대학별 일정';
  if(p.welfare?.periodKind==='reference')return '연간 자료';
  if(e.availability!=='open'||!p.deadline)return '기간 확인 필요';
  return '자료상 '+p.deadline.slice(5,10).replace('-','.')+' 마감';
}
function noticeEvidence(p){
  if(!studentDemo)return '';
  const link=additionalNotices[p.welfare.releaseId];
  const timing=p.welfare.periodKind==='campus'?'소속 대학의 참여 여부와 모집일을 확인하세요.':
    p.welfare.periodKind==='reference'?'연간 사업 기간과 실제 접수 기간은 다를 수 있어요.':
    p.welfare.fields.procedure!=='Unknown'?p.welfare.fields.procedure:
    '신청처는 기관 공고에서 확인하세요.';
  return `<div class="notice-evidence">
    <p>자료 확인 ${esc(p.checkedAt)} · ${esc(timing)}</p>
    ${link?`<a class="source-link" href="${esc(link.url)}" target="_blank" rel="noopener noreferrer">${esc(link.label)} ${icon('external')}</a> <small>${esc(link.day)} 확인</small>`:''}
  </div>`;
}
function canRecommend(p){
  if(studentDemo&&applicationPeriod(p).state!=='open')return false;
  const plan=planFor(p);
  return !plan.gate&&!plan.confirmed&&!recordFor(p).routeChanged;
}
function card(p,index){
  const c=catOf(p),e=p.eligibilityResult||evaluate(p,effectiveProfile(),new Date());
  const [tone,condition]=eligibilityDisplay[e.eligibility];
  const comparing=hasSearch(), active=p.id===selectedId;
  if(studentDemo){
    const primary=comparing&&index===0&&canRecommend(p);
    const period=noticePeriod(p,e);
    return `<article class="program-card card-top compact-program ${primary?'primary-candidate':''} ${active?'selected':''}" data-program="${esc(p.id)}">
      ${comparing?`<button class="candidate-index" data-action="compare-route" data-id="${esc(p.id)}" aria-label="${esc(p.title)} 지도에서 선택" aria-pressed="${active}">${index+1}</button>`:''}
      <h2><button class="card-title" data-action="${comparing?'resume-route':'route'}" ${primary?'aria-description="추천 경로"':''} data-id="${esc(p.id)}" title="${esc(p.title)}">
        <span>${esc(p.title)}</span><small>${esc(period)} · ${esc(supportCaption(p))}</small>
      </button></h2>${bookmark(p)}
    </article>`;
  }
  const reason=(destinationQuery||rerouting)&&p.why?p.why:e.conflicts[0]||e.reasons[0]||e.missing[0]||p.why;
  return `<article class="program-card ${active?'selected':''}" data-program="${esc(p.id)}">
    <div class="card-top">
      ${comparing?`<button class="candidate-index" data-action="compare-route" data-id="${esc(p.id)}" aria-label="${esc(p.title)} 지도에서 선택" aria-pressed="${active}">${index+1}</button>`:''}
      <h2><button class="card-title" data-action="route" data-id="${esc(p.id)}" aria-label="${esc(p.title)} 경로 상세">${esc(p.title)}</button></h2>
      ${bookmark(p)}
    </div>
    ${programSourceLine(p)}
    ${applicationAvailability(p,e)}
    <div class="program-meta" aria-label="자격과 정책 분야">
      <span class="status-text ${tone}">${condition}</span>
      <span class="category-name ${esc(c.id)}">${esc(categoryLabel(c.name))}</span>
      ${comparing?`<span>${p.steps.length}단계</span>`:''}
    </div>
    <p class="card-description">${esc(p.summary)}</p>
    ${reason?`<p class="match-reason">${esc(reason)}</p>`:''}
    ${comparing&&p.ranking?.length?rankGrounds(p.ranking):''}
  </article>`;
}
// Why a result is listed in this order: the engine's own ranking factors, nothing inferred here.
function rankGrounds(ranking){
  const factors=ranking.filter(f=>f.label);
  return `<details class="rank-grounds"><summary>순위 근거${icon('down')}</summary><ul>${factors.map(f=>`<li class="${f.weight>0?'plus':f.weight<0?'minus':''}"><span>${esc(f.code==='deadline'?`마감이 가까워요 (${f.label})`:f.label)}</span><span class="rank-weight">${f.weight>0?'+':''}${f.weight}</span></li>`).join('')}</ul><p>입력 조건 일치·목적 관련성·마감 임박도로 정한 순서예요. 혜택 금액은 순위에 쓰지 않아요.</p></details>`;
}
function analysisNote(){
  const profile=effectiveProfile();
  const parts=[profileLabel(profile)==='내 위치 미설정'?'':profileLabel(profile)].filter(Boolean);
  if(!parts.length)return '';
  const inferred=inferredSituation();
  return `<div class="analysis-note"><div><span>반영한 상황</span><span class="situation-chips">${parts.map(t=>esc(t)).join(' · ')}</span></div><div class="analysis-actions">${inferred?'<button class="text-button" data-action="adopt-situation">내 위치로 저장</button>':''}<button class="text-button" data-action="profile">수정</button></div></div>`;
}
// Rule fields found in the written search that differ from the saved situation.
function inferredSituation(){
  const found=analyzeSituation(query,catalog.categories).profile||{};
  const fields=(studentDemo?['enrollment']:['enrollment','year','major']).filter(k=>found[k]&&found[k]!==state.profile[k]);
  return fields.length?Object.fromEntries(fields.map(k=>[k,found[k]])):null;
}
function filters(){
  return `<div class="category-tabs" role="group" aria-label="복지 분야 필터">
    <button class="category-tab" data-action="category" data-category="all" aria-pressed="false">${icon('grid')}전체</button>
    ${catalog.categories.map(c=>`<button class="category-tab ${esc(c.id)}" data-action="category" data-category="${esc(c.id)}" aria-pressed="false">${icon(c.icon)}${esc(categoryLabel(c.name))}</button>`).join('')}
  </div>`;
}
function scopeFilters(){
  if(studentDemo||!usesPolicyScopes()||rerouting)return '';
  return `<div class="policy-scopes" role="group" aria-label="지원 범위">
    ${[['all','전체'],...Object.entries(scopeNames)].map(([id,label])=>
      `<button data-action="policy-scope" data-scope="${id}" aria-pressed="${id===scope}">${label}</button>`).join('')}
  </div>`;
}
function filterRow(){
  const count=Number(onlyMatched)+Number(includeClosed&&!rerouting)+Number(dueSoon&&!rerouting);
  const deadlineFilter=studentDemo&&!rerouting?`<label><input type="checkbox" id="due-soon" ${dueSoon?'checked':''}>14일 안에 마감하는 제도만</label>`:'';
  return `<details class="advanced-filters" ${filterExpanded?'open':''}><summary>필터${count?` (${count})`:''}${icon('down')}</summary><div class="filter-options">${deadlineFilter}<label><input type="checkbox" id="only-matched" ${onlyMatched?'checked':''}>조건이 일치하는 제도만</label>${rerouting?'':`<label><input type="checkbox" id="include-closed" ${includeClosed?'checked':''}>모집이 마감된 제도 포함</label>`}</div></details>`;
}
function resumeBanner(){
  const p=programById(state.lastRoute);
  if(!p||!here(p)||!state.saved.includes(p.id))return '';
  const plan=planFor(p);
  return `<section class="resume-banner">${icon('bookmark')}<div><strong>${esc(p.title)}</strong><small>${plan.confirmed?'모든 단계 확인 완료':plan.gate?esc(plan.gateLabel):`다음 단계 · ${esc(plan.current.title)}`}</small></div><button class="text-button" data-action="resume-route" data-id="${esc(p.id)}">${plan.confirmed||plan.gate?'경로 보기':'이어가기'}</button></section>`;
}
function availableExamples(exclude=''){
  return ['장학금','일경험','멘토링','대출','생계','장학생'].filter(term=>
    searchKey(term)!==searchKey(exclude) && recommend(catalog,{profile:state.profile,destination:term}).length
  ).slice(0,3);
}
const localDirectory=()=>studentDemo&&customElements.get('directory-results');
function agencyRecords(input,limit=100){
  const validDate=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
  const round=dates=>Array.isArray(dates)&&dates.length===2&&dates.every(validDate)&&dates[0]<=dates[1]?{round:dates}:{};
  const submitted=s=>validDate(s)&&s<=todayKST();
  const records=new Map();
  for(const raw of Array.isArray(input)?input:[]){
    if(typeof raw?.id!=='string'||!(localDirectory()?.regional&&!document.body.hasAttribute('data-finder')?/^jb26-p\d{3}-\d{2}$/:/^(?:gov|cen|loc|yth)-[a-zA-Z0-9_-]{1,100}$/).test(raw.id)||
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
async function fillTopics(welcome){
  try{
    const {groups,state:health,asOf,lastSuccess,retryAt}=await localDirectory().overview();
    if(!welcome.isConnected||!groups.length)return;
    const section=welcome.querySelector('.welcome-categories');
    section.querySelector('h2').textContent='분야별 복지 공고';
    section.querySelector('.section-heading small').textContent=groups.reduce((n,g)=>n+g.count,0).toLocaleString('ko-KR')+'건';
    section.classList.add('directory-topics');
    section.querySelector('ul').innerHTML=groups.map(group=>`
      <li><button class="${group.id}" data-action="directory-topic" data-topic="${group.id}">
        <span class="category-symbol">${icon(group.icon)}</span>
        <span><strong>${esc(categoryLabel(group.name))}</strong><small>${group.items.length.toLocaleString('ko-KR')}건</small></span>
      </button></li>`).join('');
    showTopicMap(groups);
    const stamp=v=>new Date(v).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'short'});
    const updated=lastSuccess?stamp(lastSuccess):asOf;
    if(health!=='ready'){
      const banner=document.createElement('div');
      banner.className='directory-warning';
      banner.setAttribute('role','alert');
      banner.textContent='갱신 중단 · '+updated+' 자료 열람만 가능'+(retryAt?' · 재시도 예정 '+stamp(retryAt):'');
      const retry=document.createElement('button');
      retry.className='text-button';
      retry.textContent='다시 연결';
      retry.onclick=()=>{localDirectory().reset();render();};
      banner.append(retry);
      welcome.prepend(banner);
    }else section.querySelector('.section-heading small').textContent+=' · '+updated+' 기준';
    localDirectory().showUpdates(welcome);
  }catch{
    if(!welcome.isConnected)return;
    const banner=document.createElement('div');
    banner.className='directory-warning';
    banner.setAttribute('role','alert');
    banner.textContent='기관 자료 연결 실패 · 등록된 제도만 표시합니다.';
    const retry=document.createElement('button');
    retry.textContent='다시 연결';
    retry.className='text-button';
    retry.onclick=()=>{banner.remove();fillTopics(welcome);};
    banner.append(retry);
    welcome.prepend(banner);
  }
}
function renderWelcome(){
  const programs=overviewPrograms();
  const situations=localDirectory()?['생활비','주거','취업']:studentDemo?availableExamples():['생활비가 필요해요','개인상담 받고 싶어요','팀플 장소'];
  const resume=studentDemo?'':resumeBanner();
  content.innerHTML=`<div class="page-frame welcome-screen">
    <header class="page-heading welcome-heading">
      <h1>길찾기</h1>
      ${document.body.hasAttribute('data-students')?'<a class="text-button" href="/">전국 복지</a>':''}
      <button class="text-button browse-all" data-action="all-programs">${localDirectory()?'공고 둘러보기':'전체 복지 보기'} ${icon('chevron')}</button>
      <p class="welcome-lead">${usesPolicyScopes()?'교내·전북·전국 지원제도를 찾아보세요.':'필요한 지원을 찾고 신청 순서를 확인하세요.'}</p>
    </header>
    <div class="quick-situations">
      <div class="query-examples" aria-label="검색 예시">${situations.map(s=>`<button data-action="example" data-query="${s}">${s}</button>`).join('')}</div>
    </div>
    ${firstVisit()?`<ol class="first-steps" aria-label="이용 순서">
      <li>목적지 선택</li><li>경로 탐색</li><li>안내 시작</li>
    </ol>`:''}
    ${resume}
    <button class="text-button write-situation" data-action="show-situation" aria-controls="situation-search" aria-expanded="false">상황을 문장으로 검색 ${icon('chevron')}</button>
    <section class="welcome-categories" aria-labelledby="category-title">
      <div class="section-heading"><h2 id="category-title">복지 분야</h2><small></small></div>
      <ul class="category-directory">${catalog.categories.map(c=>{
        const count=programs.filter(p=>p.category===c.id).length;
        return `<li><button class="${esc(c.id)}" data-action="browse-category" data-category="${esc(c.id)}"><span class="category-symbol">${icon(c.icon)}</span><span><strong>${esc(categoryLabel(c.name))}</strong><small>${count}개 제도</small></span></button></li>`;
      }).join('')}</ul>
    </section>
    ${plannerReminder()}
    ${!studentDemo&&hasProfile()&&!resume?`<section class="welcome-matches"><h2>추천 복지제도</h2><div class="program-grid">${displayedItems().map(card).join('')}</div></section>`:''}
  </div>`;
}
const firstVisit=()=>!hasProfile()&&!state.saved.length&&!state.agency?.length&&!state.watches?.length&&!Object.keys(state.navigation).length&&!(state.journeys||[]).length;
function renderDiscovery(){
  if(localDirectory()?.regional){
    const {directoryTopic,directoryTerm,browsing}=historyEntry()||{};
    content.innerHTML='<div class="page-frame directory-screen"><directory-results></directory-results></div>';
    content.querySelector('directory-results').showRegional({
      term:destinationQuery||query||directoryTerm||'',topic:directoryTopic,
      browse:browsing||view==='catalog',profile:state.profile
    });
    return;
  }
  if(view==='home'&&!historyEntry()?.browsing&&!hasSearch()&&category==='all'){
    renderWelcome();
    if(localDirectory())fillTopics(content.querySelector('.welcome-screen'));
    return;
  }
  if((view==='catalog'||historyEntry()?.browsing) && localDirectory() && !hasSearch() && category==='all' && !historyEntry()?.reviewed){
    const {directoryTerm='',directoryTopic,directoryOrigin=directoryTopic}=historyEntry();
    const topicName=categoryLabel(welfareTopics.find(t=>t.id===directoryTopic)?.name);
    const title=directoryTerm?destinationLabel(directoryTerm)+' 관련 공고':topicName?topicName+' 공고':'복지 공고 둘러보기';
    const heading='<div class="results-heading" tabindex="-1" aria-live="polite"></div>';
    content.innerHTML=`<div class="page-frame directory-screen">
      <header class="page-heading section-heading"><h1>${esc(title)}</h1>
        ${directoryTerm||directoryTopic?heading:''}
      </header>
      ${directoryTerm||directoryTopic?'':heading}
      <directory-results></directory-results>
    </div>`;
    const {age,province,district,employment,jobSeeking,enrollment,semester,university}=state.profile;
    content.querySelector('directory-results').show(directoryTerm,{age,province,district,employment,jobSeeking,enrollment,semester,university},false,directoryTopic,showTopicMap,!directoryTerm,directoryOrigin);
    return;
  }
  const rerouteResult=currentReroute();
  const items=rerouteResult?.candidates ?? discoveryItems();
  const limited=!studentDemo&&view==='home'&&!historyEntry()?.browsing&&!destinationQuery&&!showAllResults;
  const visible=displayedItems(items);
  if(studentDemo&&hasSearch()&&!selectedId&&visible[0]&&canRecommend(visible[0]))selectedId=visible[0].id;
  const selectedCategory=catalog.categories.find(c=>c.id===category);
  const listOpen=Boolean(historyEntry()?.listOpen);
  const listToggle=studentDemo&&(items.length||listOpen||(hasSearch()&&customElements.get('directory-results')))?
    `<button class="text-button list-toggle" data-action="toggle-list" aria-expanded="${listOpen}" aria-controls="program-grid">${listOpen?'지도 보기':'목록 펼치기'}</button>`:'';
  const matchingClosed=!items.length&&(studentDemo||query||destinationQuery)?closedMatches():0;
  let emptyResults;
  if(onlyMatched&&!hasProfile()&&!Object.keys(analyzeSituation(query,catalog.categories).profile).length){
    emptyResults=empty('비교할 상황을 알려주세요',localDirectory()?'나이와 거주 지역을 입력하면 지원 조건과 비교할 수 있어요.':studentDemo?'대학 구분, 학기·과정, 계열을 입력해 주세요.':'학적·학년을 입력하면 제도 조건과 비교할 수 있어요.','내 위치 설정','profile');
  }else if(onlyMatched||(dueSoon||includeClosed)&&!rerouteResult){
    emptyResults=empty('필터에 맞는 제도가 없어요','적용한 조건을 해제하면 다른 제도도 볼 수 있어요.','필터 초기화','clear-filters');
  }else if(rerouteResult){
    emptyResults=empty('같은 목적의 대안이 없어요','길찾기에서 다른 제도를 찾아보세요.','전체 제도 보기','browse');
  }else if(matchingClosed){
    emptyResults=empty(studentDemo?'자료상 모집 기간이 끝났어요':'접수 중인 제도가 없어요',`마감된 제도 ${matchingClosed}건이 있어요. 다음 모집은 공식 안내에서 확인해 주세요.`,'마감된 제도 보기','include-closed');
  }else if(scope!=='all'){
    emptyResults=empty('이 범위에 맞는 제도가 없어요','지원 범위를 넓혀 다시 확인해 보세요.','전체 범위 보기','all-scopes');
  }else if(query||destinationQuery){
    const examples=studentDemo?availableExamples(query||destinationQuery):['장학금','상담','생활비','공간 예약'];
    emptyResults=`<section class="empty-state" data-no-match><h2>검색 결과가 없어요</h2><p>${studentDemo?'등록된 경로에서 찾지 못했어요. 다른 검색어를 시도해 보세요.':'제도 이름보다 필요한 도움으로 검색해 보세요.'}</p><div class="query-examples empty-examples">${examples.map(q=>`<button data-action="example" data-query="${q}">${q}</button>`).join('')}</div></section>`;
  }else{
    emptyResults=empty('이 분야에 등록된 제도가 없어요','다른 분야의 학교 제도를 살펴보세요.','모든 분야 보기','clear-filters');
  }

  content.innerHTML=`<div class="page-frame discovery-screen ${hasSearch()?'is-comparing':''}">
    <header class="page-heading"><h1>${rerouting?'경로 다시 찾기':hasSearch()?'경로 비교':esc(selectedCategory?.name||'전체 복지')}</h1></header>
    ${localDirectory()&&!hasSearch()?'<p class="directory-context">제도를 선택하면 신청 순서를 지도에서 볼 수 있어요.</p>':''}
    <section class="search-dock" aria-label="제도 검색 목록">
      ${query&&!destinationQuery?analysisNote():''}
      ${rerouteResult?`<div class="analysis-note reroute-reason" role="status">
        <div><span>${esc(rerouteResult.label)}</span><span class="situation-chips">${esc(rerouteResult.purpose.terms.join(' · ')||catOf(programById(rerouting.fromId)).name)}</span></div>
        <button class="text-button" data-action="route" data-id="${esc(rerouting.fromId)}">이전 경로</button>
      </div>`:''}
      ${scopeFilters()}
      <div class="list-toolbar">
        <div class="results-heading" tabindex="-1"><div><strong>${limited&&items.length>visible.length?`추천 ${visible.length}개`:`${hasSearch()?'제도별 경로':'제도'} ${items.length}개`}</strong>${query&&!destinationQuery?'<button type="button" class="clear-query" data-action="clear-search" aria-controls="situation-query" aria-label="상황 검색 지우기" data-icon="close"></button>':''}${listToggle}${limited&&items.length>visible.length?`<span>전체 ${items.length}개 중</span>`:''}</div>${filterRow()}</div>
      </div>
      ${journeySuggestion(items)}
      <div class="program-grid" id="program-grid">${visible.length?visible.map(card).join(''):emptyResults}
        ${limited&&items.length>visible.length?`<div class="more-programs"><button class="expand-results" data-action="more-results" aria-label="다른 후보 ${items.length-visible.length}개 더 보기"></button></div>`:''}
      </div>
      ${studentDemo?`<div class="result-footer"><nav id="program-pager" aria-label="제도 목록" hidden>
        <button class="icon-button" data-action="previous-programs" aria-label="이전 목록">${icon('back')}</button>
        <span aria-live="polite"></span>
        <button class="icon-button" data-action="next-programs" aria-label="다음 목록">${icon('chevron')}</button>
      </nav>`:''}
      <details class="coverage-note"><summary>자료 범위${icon('down')}</summary><p>${esc(currentSchool().coverage||catalog.coverage)} 지원 조건과 선발 결과는 담당 기관의 공식 안내에서 확인해 주세요.</p></details>
      ${studentDemo?'</div>':''}
    </section>
  </div>`;
  // The opt-in local directory is independent of the approved map and route data.
  const term=destinationQuery||query;
  if(term && customElements.get('directory-results') && !rerouting && !onlyMatched && !dueSoon &&
      category==='all' && scope==='all'){
    const directory=document.createElement('directory-results');
    $('program-grid').after(directory);
    const {age,province,district,employment,jobSeeking,enrollment,semester,university}=state.profile;
    directory.show(term,{age,province,district,employment,jobSeeking,enrollment,semester,university},includeClosed,historyEntry()?.directoryTopic,showTopicMap);
  }
}
function myAgenda(){
  return studentDemo ? agenda(savedHere().map(programById),state.profile,state.notes) : [];
}
function plannerReminder(){
  if(!studentDemo)return '';
  const entries=myAgenda();
  const agency=localDirectory()?state.agency?.filter(r=>!r.archived)||[]:[];
  const total=entries.length+agency.length;
  if(!total)return '';
  // The preview and its status must refer to the same saved notice.
  const first=entries[0];
  const title=first?.program.title||agency[0]?.title;
  const status=first?.note.changed?'공고 변경':
    first?.scheduled?(first.deadline.days===0?'오늘 마감':first.deadline.days===1?'내일 마감':first.deadline.days+'일 후 마감'):
    first?.note.stage==='applied'?'결과 대기 중':'';
  return `<div class="saved-shortcut">
    <button class="agenda-reminder" data-view="journeys">
      ${icon('bookmark')}
      <span class="saved-preview">
        <strong>저장한 경로${total>1?' '+total+'개':''}</strong>
        <small><span>${esc(title)}</span>${status?`<span class="saved-status">${status}</span>`:''}</small>
      </span>
      ${icon('chevron')}
    </button>
  </div>`;
}
function agendaHead(rows){
  if(!rows.length)return '';
  const count=rows.filter(row=>row.scheduled).length;
  const urgent=rows.filter(row=>row.urgent).length;
  const waiting=rows.filter(row=>row.note.stage==='applied').length;
  return `<section class="agenda-overview" aria-label="신청 일정">
    <div><strong>7일 내 마감 ${urgent}건</strong><span>결과 확인 대기 ${waiting}건</span></div>
    <p>신청 상태는 내가 남긴 기록이며, 기관과 연동되지 않아요.</p>
    ${count?`<details><summary>${icon('clock')} 캘린더에 추가 · ${count}건 ${icon('down')}</summary>
      <p>자료에 기재된 신청 전 일정과 제도 이름을 담아요. 연간 참고 기간, 재검토가 필요한 자료, 조건 불일치 항목은 제외해요.</p>
      <p>마감 7일·3일·1일 전 오전 9시(한국 시간) 알림을 넣어요. 알림 지원 여부는 캘린더 앱에 따라 다르며 변경된 공고는 자동 반영되지 않아요.</p>
      <button class="button subtle" data-action="calendar">${icon('download')} 일정 파일 받기 (.ics)</button>
    </details>`:''}
  </section>`;
}
function documentRow(text,index,note){
  const kind=documentKind(text);
  if(kind==='notice'||kind==='none')return `<p>${esc(text)}</p>`;
  const hint=kind==='conditional'?'제출 조건 확인 · ':kind==='choice'?'선택 조건 확인 · ':'';
  return `<label><input type="checkbox" data-doc="${index}" ${note.checks.includes(index)?'checked':''} ${note.changed?'disabled':''}><span>${hint}${esc(text)}</span></label>`;
}
// File data is evidence about a program, never an application or result page.
function fileSource(url){
  return /^https?:\/\/(?:www\.)?data\.go\.kr\/data\/[^/]+\/fileData\.do(?:[?#]|$)/i.test(url)||/\.csv(?:[?#]|$)/i.test(url);
}
function hasApplication(p){
  return p.welfare?.fields.apply!=='Unknown'&&!fileSource(p.apply);
}
function sourceLabel(p){
  return fileSource(p.source)?'자료 출처 · 공공데이터 CSV':'자료 출처';
}
function copyNoticeButton(p,cls){
  return `<button class="${cls}" data-action="copy-notice" data-id="${esc(p.id)}" aria-label="기관명과 공고명 검색어 복사">검색어 복사</button>`;
}
function noticeQuery(p){
  return [p.publisher==='Unknown'?'':p.publisher,p.welfare?.fields.title??p.title].filter(Boolean).join(' ');
}
function agendaItem(row){
  if(!row)return '';
  const {program:p,note,deadline,availability,date,urgent,todo,documents,stale,conflicts,missing}=row;
  const search=noticeQuery(p);
  const when=availability==='unverified'?'모집 기간 미확인':availability==='closed'?'자료상 마감'
    :availability==='upcoming'?'모집 예정':deadline.label;
  return `<div class="agenda-item" data-program="${esc(p.id)}">
    <div class="agenda-date"><strong class="${urgent?'soon':''}">${esc(when)}</strong>
      ${date?`<time datetime="${esc(date)}">자료상 종료 ${esc(dateLabel(p.deadline))}</time>`:''}</div>
    <div class="agenda-stage"><label for="stage-${esc(p.id)}">내 신청 기록</label>
    <select id="stage-${esc(p.id)}" data-stage aria-label="${esc(p.title)} 신청 기록">
      ${stages.map(([k,label])=>`<option value="${k}" ${k===note.stage?'selected':''}>${label}</option>`).join('')}
    </select></div>
    <p class="agenda-todo" role="status">${esc(todo)}</p>
    ${stale?`<p class="agenda-stale">마지막 자료 확인 ${esc(p.checkedAt)} · 최신 공고를 확인하세요.</p>`:''}
    ${note.changed?`<button class="text-button" data-action="review-note" data-id="${esc(p.id)}">변경 내용 확인했어요</button>`:''}
    <details class="agenda-docs agenda-criteria"><summary>${conflicts.length?'맞지 않는 조건 확인':'신청 조건 및 출처'}${icon('down')}</summary>
      ${[...conflicts,...missing].map(t=>`<p>${esc(t)}</p>`).join('')}
      ${p.eligibility!=='Unknown'?`<p>${esc(p.eligibility)}</p>`:''}
      <p>${esc(p.checkedAt)} 확인 · 실제 접수 여부는 기관의 최신 공고에서 확인하세요.</p>
      <p class="notice-query">${esc(search)}</p>
      <div><button class="text-button" data-action="copy-notice">검색어 복사</button>
        <a href="${esc(p.source)}" target="_blank" rel="noopener noreferrer">${sourceLabel(p)} ${icon('external')}</a></div>
    </details>
    ${documents.length?`<details class="agenda-docs agenda-checks"><summary>서류 안내 ${row.documentCount?`<span>${note.checks.length} / ${row.documentCount}</span>`:''}${icon('down')}</summary>
      ${row.documentCount?'<p>해당하는 항목만 표시하세요. 실제 제출 서류는 기관 안내를 따르세요.</p>':''}
      ${documents.map((text,i)=>documentRow(text,i,note)).join('')}
    </details>`:'<p class="agenda-missing">준비서류는 기관 공고에서 확인하세요.</p>'}
  </div>`;
}
function archivedApplications(){
  const items=Object.entries(state.archive??{});
  if(!studentDemo||!items.length)return '';
  return `<details class="agenda-docs past-applications">
    <summary>이전 공고 기록 ${items.length}건 ${icon('down')}</summary>
    <p>목록에서 내려간 공고의 이름과 마지막 신청 기록입니다. 새 회차와 연결되지 않아요.</p>
    ${items.map(([id,item])=>`<div><strong>${esc(item.title)}</strong>
      <span>${stages.find(([k])=>k===item.stage)[1]}</span>
      <button class="text-button" data-action="remove-past" data-id="${esc(id)}" aria-label="${esc(item.title)} 이전 기록 삭제">삭제</button></div>`).join('')}
  </details>`;
}
function renderJourneys(){
  const rows=myAgenda();
  const byId=new Map(rows.map(row=>[row.program.id,row]));
  const all=studentDemo?rows.map(row=>row.program):savedHere().map(programById);
  const finished=all.filter(p=>nextStep(p,completedFor(p))<0);
  const active=all.filter(p=>(completedFor(p).length||startedFor(p))&&nextStep(p,completedFor(p))>=0);
  const options=studentDemo
    ?[['all','전체',all],['before','신청 전',all.filter(p=>!byId.get(p.id).submitted)],['after','신청 후',all.filter(p=>byId.get(p.id).submitted)]]
    :[['all','저장한 경로',all],['active','진행 중',active],['finished','확인 완료',finished]];
  if(!options.some(([id])=>id===journeyFilter))journeyFilter='all';
  const items=options.find(([id])=>id===journeyFilter)[2];
  const hasAgency=localDirectory()&&(state.agency?.length||state.watches?.length);
  const emptyList=!all.length
    ?empty(journeysHere().length?'제도별로 저장한 경로가 없어요':'저장한 경로가 없어요','관심 있는 제도를 북마크해 보세요.','전체 제도 보기','browse')
    :studentDemo?empty('해당하는 신청 기록이 없어요','신청 전에는 관심과 준비 중, 신청 후에는 신청함과 결과 확인이 표시돼요.','전체 보기','all-journeys')
    :empty(journeyFilter==='active'?'진행 중인 경로가 없어요':'확인을 마친 경로가 없어요','저장한 전체 경로에서 확인할 제도를 골라 보세요.','저장한 전체 경로 보기','all-journeys');
  // The guided journey first, then the most recently updated.
  const journeys=journeysHere().slice().sort((a,b)=>Number(b.id===state.activeJourney)-Number(a.id===state.activeJourney)||String(b.updatedAt).localeCompare(String(a.updatedAt)));
  content.innerHTML=`<div class="page-frame journeys-screen">
    <header class="page-heading"><h1>나의 경로</h1></header>
    ${hasAgency?'<directory-saved></directory-saved>':''}
    ${agendaHead(rows)}
    ${archivedApplications()}
    ${journeys.length?`<section class="composite-list" aria-labelledby="composite-list-title"><h2 id="composite-list-title" class="section-label">복합 경로 <span>${journeys.length}</span></h2>${journeys.map(compositeCard).join('')}</section>`:''}
    <div class="journeys-layout">
      <section ${hasAgency&&!all.length?'hidden':''} class="journeys-main" aria-label="제도별 경로">
        ${journeys.length||hasAgency?'<h2 class="section-label">제도별 경로</h2>':''}
        <div class="journey-filter-tabs" role="group" aria-label="${studentDemo?'내 신청 상태':'경로 진행 상태'}">${options.map(([id,label,list])=>`<button data-action="journey-filter" data-filter="${id}" aria-pressed="${journeyFilter===id}">${label}<span>${list.length}</span></button>`).join('')}</div>
        <div class="journey-list">${items.length?items.map(p=>{
          const steps=completedFor(p),plan=planFor(p),inProgress=active.includes(p),changed=recordFor(p).routeChanged;
          return `<article class="journey-card"><div class="card-top"><h2>${esc(p.title)}</h2>${bookmark(p)}</div>
            <p>${studentDemo&&!inProgress&&!plan.confirmed&&!plan.gate&&!changed?esc(p.publisher==='Unknown'?'담당 기관 확인 필요':p.publisher):plan.confirmed?'단계 확인 완료':plan.gate?esc(plan.gateLabel):changed?'공식 안내 변경 · 경로 확인 필요':inProgress?`진행 중 · 다음: ${esc(plan.current.title)}`:'저장됨 · 시작 전'}</p>
            ${agendaItem(byId.get(p.id))}
            <div class="journey-actions"><p class="route-progress-copy">${steps.length} / ${p.steps.length} 단계 확인</p><button class="button ${inProgress&&!plan.gate?'primary':'subtle'}" data-action="${inProgress?'resume-route':'route'}" data-id="${esc(p.id)}">${plan.confirmed?'완료 경로 보기':plan.gate?'경로 확인':changed?'변경된 경로 확인':inProgress?'안내 이어가기':'신청 방법 보기'}</button></div>
          </article>`;
        }).join(''):emptyList}</div>
      </section>
      <details class="records-panel" ${storageAvailable?'':'open'}><summary>기록 관리 ${icon('down')}</summary>${state.agency?.length?'<p>신청 기록은 이 브라우저에만 저장돼요. 기기를 바꾸거나 데이터를 지우기 전에 파일을 내보내세요.</p>':''}${storageAvailable?'':'<p>브라우저 저장소를 사용할 수 없어요. 현재 기록을 파일로 보관해 주세요.</p>'}<div class="export-actions">
        <button class="button" data-action="export">${icon('download')}내보내기</button>
        <button class="button" data-action="import">${icon('upload')}가져오기</button>
      </div><input id="import-file" type="file" accept="application/json,.json" hidden></details>
    </div>
  </div>`;
}
function journeyLabel(j){
  const goal=j.goal||{};
  if(goal.destination)return goal.destination;
  if(goal.category&&goal.category!=='all')return categoryLabel(catalog.categories.find(c=>c.id===goal.category)?.name)||'복합 경로';
  return programById(j.stops.at(-1))?.title||'복합 경로';
}
// One saved composite journey. Only the active one is guided on the map; the others keep their records and can be switched to.
function compositeCard(j){
  const stops=j.stops.map(programById).filter(Boolean),missing=j.stops.length-stops.length;
  const done=stops.filter(p=>progressOf(p,recordFor(p)).state==='route_completed').length;
  const retired=stops.filter(p=>p.retired).length;
  const isActive=j.id===state.activeJourney;
  const status=missing||retired?'공식 안내가 바뀐 제도가 있어요 · 경로 확인 필요':j.dataVersion&&j.dataVersion!==catalog.dataVersion?'저장 후 공식 데이터 갱신 · 열면 남은 경로를 다시 확인해요':`제도 ${done}/${stops.length}개 경로 완료`;
  const saved=(j.savedAt||j.createdAt||'').slice(0,10);
  return `<article class="journey-suggestion composite-card${isActive?' composite-journey':''}" aria-labelledby="composite-${esc(j.id)}">
    <div><strong id="composite-${esc(j.id)}">${icon('route')}${esc(journeyLabel(j))}${isActive?'<span class="badge active-badge">안내 중</span>':''}</strong>
    <span class="journey-chain">${stops.map(p=>esc(p.title)).join(' → ')}</span>
    <small>${esc(status)}${saved?` · 저장 ${esc(saved)}`:''} · 공식 신청·선발 결과는 각 제도에서 확인</small></div>
    <div class="composite-actions">${isActive?'<button class="button primary" data-action="open-journey">복합 경로 이어가기</button>':`<button class="button subtle" data-action="activate-journey" data-id="${esc(j.id)}">이 경로로 안내</button>`}<button class="text-button" data-action="end-journey" data-id="${esc(j.id)}" aria-label="${esc(journeyLabel(j))} 복합 경로 기록 삭제">삭제</button></div>
  </article>`;
}
function tripConditions(e){
  const [tone]=eligibilityDisplay[e.eligibility];
  return `<button class="trip-condition" data-action="route-info"><span>신청 정보 보기</span><strong class="status-text ${tone}">${eligibilityDetails[e.eligibility]}</strong>${icon('chevron')}</button>`;
}

function tripInfo(p,e){
  const checked=e.reasons.map(text=>`<li class="matched">${icon('check')}<span>${esc(text)}</span></li>`);
  const missing=e.missing.map(text=>`<li class="missing">${icon('info')}<span>${esc(text)}</span></li>`);
  const conflicts=e.conflicts.map(text=>`<li class="conflict">${icon('info')}<span>${esc(text)}</span></li>`);
  const conditions=[...checked,...missing,...conflicts];
  const result=studentDemo&&hasSearch()?discoveryItems().find(item=>item.id===p.id):null;
  return `<dialog id="route-info-dialog" class="sheet route-info-dialog" aria-labelledby="route-info-title">
    <div class="dialog-head">
      <h2 id="route-info-title" tabindex="-1">신청 정보</h2>
      <button class="icon-button" data-action="close-route-info" aria-label="신청 정보 닫기">${icon('close')}</button>
    </div>
    <div class="sheet-body">
      <section class="info-panel">
        <h2>지원 조건</h2>
        ${studentDemo&&p.welfare.periodKind==='campus'?'<p>대학별로 모집합니다. 학기·과정 정보만으로 신청 가능 여부를 판단할 수 없어요.</p>':
          studentDemo&&p.welfare.fields.target!=='Unknown'?`<p class="subtle-copy">${esc(p.summary)}</p>`:''}
        ${result?.why?`<p class="match-reason">${esc(result.why)}</p>`:''}
        ${result?.ranking?.length?rankGrounds(result.ranking):''}
        <p class="eligibility-title status-text ${({eligible:'matched',unknown:'check',ineligible:'ineligible'})[e.eligibility]}">${eligibilityDetails[e.eligibility]}</p>
        ${conditions.length?`<ul class="check-list">${conditions.join('')}</ul>`:`<p class="subtle-copy">${esc(p.eligibility)}</p>`}
        ${studentDemo&&p.eligibility!=='Unknown'?`<details class="student-evidence"><summary>추가 확인 · 자격 조건 원문</summary><p>${esc(p.eligibility)}</p></details>`:''}
        <button class="text-button" data-action="profile">내 위치 수정</button>
      </section>
      <details class="info-panel">
        <summary>제도 정보</summary>
        <dl class="facts-list"><div><dt>지원 대상</dt><dd>${esc(welfareText(p.welfare?.fields.target??p.eligibility))}</dd></div>${p.welfare?`<div><dt>자격 조건</dt><dd>${esc(welfareText(p.eligibility))}</dd></div><div><dt>신청 절차</dt><dd>${esc(welfareText(p.welfare.fields.procedure))}</dd></div>`:''}<div><dt>제공 내용</dt><dd>${esc(welfareText(p.benefit))}</dd></div><div><dt>일정</dt><dd>${esc(welfareText(p.schedule))}</dd></div><div><dt>담당 기관</dt><dd>${esc(welfareText(p.publisher))}</dd></div></dl>
      </details>
      <details class="info-panel">
        <summary>준비물</summary>
        ${p.documents?.length?`<ul class="document-list">${p.documents.map(text=>`<li>${esc(text)}</li>`).join('')}</ul>`:'<p class="subtle-copy">준비물은 공식 안내에서 확인해 주세요.</p>'}
      </details>
      <details class="info-panel">
        <summary>공식 자료·확인일·변경 이력</summary>
        ${catalog.dataset==='public-demo'&&p.rights?`<p><strong>${esc(p.title)}</strong></p>
        <p class="subtle-copy">출처 ${esc(p.rights.name)}<br>수집일 ${esc(new Date(Date.parse(p.welfare.collectedAt)+32400000).toISOString().slice(0,10))}</p>
        <p><a class="source-link" href="${esc(p.rights.terms)}" target="_blank" rel="noopener noreferrer">이용 조건 · ${esc(p.rights.license)}</a></p>
        ${p.welfare.fields.apply==='Unknown'?'<p class="status-text check">신청처 확인 필요</p>':''}
        <a class="source-link" href="${esc(p.source)}" target="_blank" rel="noopener noreferrer">${sourceLabel(p)} ${icon('external')}</a>`:`<a class="source-link" href="${esc(policyLink(p))}" target="_blank" rel="noopener noreferrer">${esc(p.publisher)} 공식 안내 ${icon('external')}</a>`}
        <p class="source-excerpt">${esc(p.sourceSummary)}</p><p class="subtle-copy">자료 확인일 ${esc(p.checkedAt)}${sourceFreshness(p.checkedAt,new Date()).stale?` <span class="status-text check">· 확인 후 ${sourceFreshness(p.checkedAt,new Date()).days}일 경과</span>`:''}</p>
        ${p.welfare?.references?.length?`<ul class="document-list">${p.welfare.references.map((href,index)=>`<li><a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${referenceLabel(p,href,index)} ${icon('external')}</a></li>`).join('')}</ul>`:''}
        ${p.policy?`<p class="subtle-copy">${esc(POLICY_SCOPES[policyScope(p)]??'지원 범위 확인 필요')} · ${p.policy.documentType==='annual-guide'?'연간 계획':p.policy.documentType==='notice'?'회차별 공고':'공식 API'} · ${esc(p.policy.license)} <a href="${esc(p.policy.termsUrl)}" target="_blank" rel="noopener noreferrer">이용 조건</a></p>`:''}
        ${p.notice?`<p class="subtle-copy">${esc(p.notice)}</p>`:''}
        <h3 class="history-heading">변경 이력</h3>
        <div id="program-history" class="data-history" data-program="${esc(p.id)}" aria-busy="true" aria-live="polite"><p class="subtle-copy">변경 이력 불러오는 중</p></div>
      </details>
      <div class="trip-tools"><button class="button subtle" data-action="share">경로 링크 복사</button><button class="button subtle" data-action="print">경로 인쇄</button></div>
      <p class="inline-feedback" id="share-status" role="status"></p>
    </div>
  </dialog>`;
}
function stopInspector(p){
  if(expandedStep===null||!p.steps[expandedStep])return '';
  const i=expandedStep,s=p.steps[i],done=completedFor(p).includes(i);
  return `<section id="stop-inspector" class="stop-inspector" aria-labelledby="stop-title">
    <header><p class="step-meta ${done?'status-text matched':''}">${i+1}번째 단계${done?' · 확인 완료':''}</p><button class="icon-button" data-action="close-inspector" aria-label="경유지 상세 닫기">${icon('close')}</button></header>
    <h2 id="stop-title" tabindex="-1">${esc(s.title)}</h2>
    <p>${esc(s.description)}</p>
    ${stepShortcut(p,s,i,'text-button')}
    ${done?`<button class="text-button" data-action="undo-step" data-step="${i}">이 단계부터 다시 확인</button>`:''}
  </section>`;
}

function stepShortcut(p,s,i,cls='step-shortcut',opened=false){
  const sourceOnly=!hasApplication(p)&&s.url===p.source;
  if(fileSource(s.url)||sourceOnly&&cls==='step-shortcut'){
    return s.id==='conditions'?`<button class="${cls}" data-action="route-info">신청 자격 보기</button>`:copyNoticeButton(p,cls);
  }
  const label=cls==='step-shortcut'?'바로가기':opened?'원문 다시 보기':!s.linkLabel||s.linkLabel==='원문 확인'?'원문 열기':s.linkLabel;
  return `<a class="${cls}" href="${esc(s.url)}" data-action="open-official" data-step="${i}" target="_blank" rel="noopener noreferrer" aria-label="${esc(s.title)} · ${esc(label)} (새 탭)"><span>${esc(label)}</span> ${icon('external')}</a>`;
}

function applicationSteps(p){
  const done=completedFor(p),next=nextStep(p,done);
  return `<ol class="navigation-steps">${p.steps.map((s,i)=>`<li class="navigation-step ${done.includes(i)?'done':''} ${i===next?'current':''}" ${i===next?'aria-current="step"':''}><button class="step-head" data-action="expand-step" data-step="${i}" aria-label="${i+1}단계 ${esc(s.title)} 설명 보기"><span class="stop-symbol">${done.includes(i)?icon('check'):i+1}</span><span class="step-title">${esc(s.title)}</span></button>${stepShortcut(p,s,i)}</li>`).join('')}</ol>`;
}
// Shown only when the source has not been re-checked within the release policy (STALE_AFTER_DAYS).
function staleNote(p){
  const f=sourceFreshness(p.checkedAt,new Date());
  return !p.retired&&f.stale?`<p class="subtle-copy route-gate freshness-note status-text check" role="note">자료 확인일(${esc(p.checkedAt)})로부터 ${f.days}일이 지났어요. 신청 전에 공식 안내에서 최신 내용을 확인해 주세요.</p>`:'';
}
function routePlan(p,plan){
  const blocked=Boolean(plan.gate),changed=recordFor(p).routeChanged;
  const alternatives=blocked||changed?alternativeRoutes(p,purposeFor(p)):null;
  const hasApply=hasApplication(p);
  return `<div class="page-frame trip-plan">
    <div class="trip-overview">
      <header class="route-header"><div><h1>${esc(p.title)}</h1>${programSourceLine(p)}${studentDemo?'':`<p>${esc(p.summary)}</p>`}</div>${bookmark(p)}</header>
      ${applicationAvailability(p,plan.evaluation)}
      ${noticeEvidence(p)}
      ${tripConditions(plan.evaluation)}
      ${blocked||changed?`<p class="subtle-copy route-gate" role="status">${esc(plan.gateLabel||'공식 안내가 변경됐어요. 새 경로의 다음 단계를 확인해 주세요.')}</p>`:''}
      ${staleNote(p)}
    </div>
    <section class="trip-route-list" aria-labelledby="application-steps-title">
      <h2 id="application-steps-title">신청 순서</h2>
      ${applicationSteps(p)}
    </section>
    <div class="trip-start">
      <button class="button primary" data-action="start-guidance" data-id="${esc(p.id)}" ${blocked?'disabled hidden':''}>${changed?'변경된 경로로 이어가기':startedFor(p)?'안내 이어가기':'단계 안내 시작'}</button>
      ${alternatives?`<button class="button ${blocked?'primary':'subtle'}" data-action="reroute">대안 경로 찾기${alternatives.candidates.length?` (${alternatives.candidates.length}개)`:''}</button>`:''}
      ${!hasApply||blocked&&fileSource(policyLink(p))?'':
        `<a class="button link-button application-shortcut" href="${esc(blocked?policyLink(p):p.apply)}" target="_blank" rel="noopener noreferrer">${blocked?'공식 안내':'공식 신청처'} ${icon('external')}</a>`}
    </div>
    <button class="trip-origin" data-action="profile"><span>출발지</span><strong>${esc(profileSummary(state.profile))}</strong><span>수정</span></button>
  </div>`;
}

function guidanceView(p,plan){
  const done=completedFor(p),next=plan.nextIndex,step=plan.current,opened=openedFor(p,next);
  const fields=p.welfare?.fields;
  const conditions=step.id==='conditions'&&fields;
  const notice=step.id==='notice'&&fields;
  const file=fileSource(step.url);
  const hint=conditions?'지원 대상에 해당하는지, 나이와 거주지 제한이 있는지 살펴보세요.':
    notice?'최신 모집 공고에서 접수 기간과 신청 방법을 찾아보세요.':step.description;
  const compact=value=>value&&value!=='Unknown'&&value.length<=160?value:'';
  const facts=conditions?[compact(fields.target),compact(fields.eligibility)]:
    notice?[compact(fields.period),step.description.includes('접수 기간과 신청 방법을 확인')?'':step.description]:[];
  const context=[...new Set(facts.filter(Boolean))].join(' · ');
  const last=next===p.steps.length-1;
  const onward=last?'안내 마치기':plan.next?.id==='notice'?'다음 · 모집 공고':'다음 단계로';
  const extra=conditions?'신청 자격과 서류 보기':'신청 정보 보기';
  return `<section class="page-frame guidance-stage" aria-label="${esc(p.title)} 안내 중">
    <div class="guide-main">
      ${journeyStrip(p)}
      <article class="guide-panel" data-official-opened="${opened}" aria-labelledby="guide-title">
        <div class="guide-progress-row">
          <p class="guide-progress">${next+1} / ${p.steps.length}단계</p>
          <div class="progress-track" aria-hidden="true">${p.steps.map((_,i)=>`<i class="${done.includes(i)?'done':i===next?'current':''}"></i>`).join('')}</div>
          <button class="guide-outline" data-action="map-overview" aria-expanded="${mapOverview}" aria-controls="guide-itinerary">전체 단계 ${icon('down')}</button>
        </div>
        <section id="guide-itinerary" class="guide-itinerary" aria-label="신청 순서" ${mapOverview?'':'hidden'}>
          <ol>${p.steps.map((item,i)=>`<li class="guide-step ${done.includes(i)?'is-done':''}" ${i===next?'aria-current="step"':''}>
            <span class="step-index">${done.includes(i)?icon('check'):i+1}</span>
            <span class="guide-step-title">${esc(item.title)}</span>
            <small>${done.includes(i)?'완료':i===next?'현재':'예정'}</small>
          </li>`).join('')}</ol>
        </section>
        <header class="guide-current" aria-live="polite" aria-atomic="true">
          <h1 id="guide-title" tabindex="-1"><span class="sr-only">${next+1}단계 </span>${esc(step.title)}</h1>
        </header>
        <div class="guide-buttons">
          ${stepShortcut(p,step,next,'button subtle',opened)}
          <button class="button primary" data-action="complete-step" data-step="${next}" aria-describedby="guide-effect">${onward} ${icon(last?'check':'chevron')}</button>
        </div>
        <p class="guide-description">${esc(hint)}</p>
        ${context?`<p class="guide-context">${esc(context)}</p>`:''}
        ${file?(conditions?'':`<p class="guide-action-label">아래 검색어를 복사해 담당 기관 홈페이지에서 검색하세요.</p><p class="notice-query">${esc(noticeQuery(p))}</p>`):
          `<p class="guide-action-label" role="status">${opened?'원문을 살펴본 뒤 여기에서 안내를 이어가세요.':'원문은 새 탭에서 열립니다.'}</p>`}
        ${file&&conditions?'':`<button class="text-button guide-info" data-action="route-info">${extra} ${icon('chevron')}</button>`}
        <p class="guide-record" id="guide-effect">${last?'안내를 마친 뒤 담당 기관에서 따로 신청해 주세요.':`다음 단계로 이동하면 이 단계를 완료로 표시해요.${!notice&&plan.next&&plan.next.id!=='notice'?' 다음은 ‘'+esc(plan.next.title)+'’입니다.':''}`}${storageAvailable?'':' 창을 닫으면 기록이 사라져요.'}</p>
      </article>
    </div>
  </section>`;
}

function arrivalView(p){
  const context=journeyContext(p);
  const canApply=hasApplication(p);
  const changed=p.retired||recordFor(p).routeChanged;
  return `<section class="page-frame arrival-stage">
    ${journeyStrip(p)}
    <div class="completion-panel">
      <h1 tabindex="-1">안내를 마쳤어요</h1>
      <p class="arrival-program">${esc(p.title)}</p>
      <p class="arrival-verification">${p.retired?'공식 안내가 종료됐어요.':changed?'공식 안내가 변경됐어요.':'StepNav에는 확인 기록만 저장됐어요. 신청은 담당 기관에서 진행해 주세요.'}</p>
      ${context?`<p class="arrival-journey">${context.next?`복합 경로의 다음 제도는 ‘${esc(context.next.title)}’이에요.`:'복합 경로의 모든 제도에서 StepNav 단계 확인을 마쳤어요. 공식 결과는 각 제도에서 확인해 주세요.'}</p>`:''}
      ${!changed&&!canApply?`<p class="arrival-help">신청처 링크가 없어요. 아래 검색어로 담당 기관의 최신 공고를 찾아보세요.</p><p class="notice-query">${esc(noticeQuery(p))}</p>`:''}
      <div class="arrival-actions">${changed?`<button class="button primary" data-action="reroute">대안 경로 찾기</button>`:`${context?.next?`<button class="button primary" data-action="journey-next" data-id="${esc(context.next.id)}">다음 제도로 이어가기</button>`:''}${canApply?`<a class="button ${context?.next?'link-button':'primary'}" href="${esc(p.apply)}" target="_blank" rel="noopener noreferrer">공식 신청처 ${icon('external')}</a>`:copyNoticeButton(p,context?.next?'button subtle':'button primary')}`}<button class="text-button" data-view="journeys">나의 경로</button></div>
    </div>
    <details class="arrival-itinerary"><summary>확인한 단계 ${icon('down')}</summary>${applicationSteps(p)}</details>
  </section>`;
}
// ---------------------------------------------------------------- composite welfare routes (Phase 4)
const stopStatus={route_completed:['경로 완료','matched'],conditional:['선행 절차 후 가능','check'],matched:['입력 조건과 맞아요','matched'],check:['추가 확인 필요','check']};
const focusOptions=[['balanced','균형 추천'],['urgent','마감 우선'],['simple','간편 경로'],['certain','확실성 우선']];
const focusDescription={balanced:'조건·기한·신청 절차를 함께 비교해요.',urgent:'접수 마감이 가까운 제도를 먼저 고려해요.',simple:'남은 신청 단계가 적은 경로를 먼저 고려해요.',certain:'공식 자료로 확인된 조건과 제도 관계에 무게를 둬요.'};
const sameGoal=(a,b)=>JSON.stringify(a||{})===JSON.stringify(b||{});
function discoveryGoal(items){
  if(destinationQuery&&scope==='all')return {destination:destinationQuery,targets:[],category};
  const targets=(items??discoveryItems()).slice(0,destinationQuery?12:8).map(p=>p.id);
  return {destination:destinationQuery,targets,category};
}
// Composite journeys belong to the school of their programs; only the current school's journeys are shown.
function journeyHere(j){
  const known=j?.stops?.map(programById).filter(Boolean)||[];
  return known.length>0&&known.every(here);
}
const activeJourney=()=>{const j=activeJourneyOf(state);return journeyHere(j)?j:null;};
const journeysHere=()=>(state.journeys||[]).filter(journeyHere);
function journeyValid(){return Boolean(activeJourney());}
function computePlan(){
  const options={profile:effectiveProfile(),preferences:{focus:planFocus},progress:state.navigation,now:new Date()};
  if(!planGoal&&journeyValid())return replanJourney(activeJourney(),options);
  if(!planGoal)return null;
  return planWelfareRoutes(catalog,{...options,goal:planGoal});
}
// A new data version alone is not a route change: when the remaining stops are the same, the
// journey quietly moves to the new version and the plan shows a short note instead of the reroute banner.
function replanJourney(journey,options){
  const plan=replanWelfareRoute(catalog,{...options,previous:journey});
  const r=plan.replan,same=plan.routes[0]?.stops.map(s=>s.programId).join('>')===journey.stops.join('>');
  if(r.required&&same&&r.changes.every(c=>c.code==='catalog_updated')){
    state={...state,journeys:state.journeys.map(j=>j.id===journey.id?{...j,dataVersion:catalog.dataVersion}:j)};
    saveState();
    plan.replan={...r,required:false,unchanged:true,catalogRefreshed:{from:journey.dataVersion,to:catalog.dataVersion},label:'공식 데이터가 갱신됐지만 남은 경로는 그대로예요.'};
  }
  return plan;
}
function selectedPlanRoute(plan=activePlan){
  if(!plan?.routes.length)return null;
  return plan.routes.find(r=>r.id===planRouteId)||plan.routes[0];
}
function journeyContext(p){
  const journey=activeJourney();
  if(!journey||!journey.stops.includes(p.id))return null;
  const stops=journey.stops.map(programById).filter(Boolean);
  const index=stops.findIndex(s=>s.id===p.id);
  const next=stops.slice(index+1).find(s=>progressOf(s,recordFor(s)).state!=='route_completed')||null;
  return {index,total:stops.length,next,goal:stops.at(-1)};
}
function journeyStrip(p){
  const context=journeyContext(p);
  if(!context)return '';
  return `<div class="journey-strip" role="note"><span class="journey-strip-count">복합 경로 ${context.index+1}/${context.total}</span><span class="journey-strip-goal">최종 목표 · ${esc(context.goal.title)}</span><button class="text-button" data-action="open-journey">전체 경로</button></div>`;
}
function journeySuggestion(items){
  if(rerouting||!hasSearch()||scope!=='all'&&!items.length)return '';
  const goal=discoveryGoal(items);
  if(!goal.destination&&!goal.targets.length)return '';
  const route=planWelfareRoutes(catalog,{profile:effectiveProfile(),goal,progress:state.navigation,now:new Date()}).routes[0];
  if(!route||route.stops.length<2)return '';
  const deadline=route.metrics.earliestDeadline;
  return `<section class="journey-suggestion" aria-labelledby="journey-suggestion-title">
    <div><strong id="journey-suggestion-title">${icon('route')}복합 경로 추천</strong>
      <span class="journey-chain">${route.stops.map(s=>esc(s.title)).join(' → ')}</span>
      <small>제도 ${route.stops.length}개 · ${route.metrics.remainingSteps}단계${deadline?` · 가장 빠른 마감 ${esc(deadline.label)}`:''}</small></div>
    <button class="button subtle" data-action="plan-journey">복합 경로 비교</button>
  </section>`;
}
function certaintyBadge(certainty){
  return `<span class="certainty-badge ${certainty}" title="${certainty==='confirmed'?'공식 자료에 명시된 관계예요.':'공식 자료에서 확정되지 않은 관계예요. 담당 부서에 확인해 주세요.'}">${certainty==='confirmed'?'공식 확인':'확인 필요'}</span>`;
}
function planStop(stop,route,last){
  const [label,tone]=stopStatus[stop.status]||[stop.status,'check'];
  const current=route.position.current===stop.programId;
  const role=stop.status==='route_completed'?'지나온 제도':current?'다음 행동':last?'최종 목표':stop.role==='prerequisite'?'선행 절차':'경유 제도';
  const docs=stop.documents.items.length?stop.documents.items.map(esc).join(', '):'공식 안내에서 확인';
  return `<li class="plan-stop ${stop.status==='route_completed'?'is-done':''} ${current?'is-current':''}" ${current?'aria-current="step"':''} data-program="${esc(stop.programId)}">
    <span class="stop-symbol">${stop.status==='route_completed'?icon('check'):stop.order}</span>
    <div class="plan-stop-body">
      <p class="plan-stop-role">${esc(role)}</p>
      <h3><button class="card-title" data-action="route" data-id="${esc(stop.programId)}">${esc(stop.title)}</button></h3>
      <p class="plan-stop-meta"><span class="status-text ${tone}">${esc(label)}</span>${usesPolicyScopes()?`<span class="policy-scope">${esc(scopeLabel(programById(stop.programId)))}</span>`:''}<span>${esc(stop.deadline.days!==null?`마감 ${stop.deadline.label}`:stop.deadline.label)}</span><span>${stop.steps}단계</span>${stop.leadDays?`<span>최소 ${stop.leadDays}일 전 예약</span>`:''}</p>
      <p class="plan-stop-progress">StepNav 확인 ${stop.progress.confirmed}/${stop.progress.total}단계 · 공식 접수·결과 미확인</p>
      ${current&&stop.progress.nextStepTitle?`<p class="plan-next-action"><span>다음 행동</span> ${esc(stop.progress.nextStepTitle)}</p>`:''}
      <ul class="plan-reasons">${stop.reasons.slice(0,3).map(r=>`<li>${esc(r.label)}</li>`).join('')}</ul>
      ${stop.warnings.length?`<ul class="plan-warnings">${stop.warnings.map(w=>`<li class="${w.certainty}">${certaintyBadge(w.certainty)}<span>${esc(w.label)}</span></li>`).join('')}</ul>`:''}
      <p class="plan-docs"><span>준비 서류</span> ${docs}</p>
    </div>
  </li>`;
}
const factorLabels=[['eligibility','입력 조건 일치'],['urgency','마감 임박도'],['benefit','신청형 제도 여부'],['simplicity','절차 간편도'],['preference','목적 관련성'],['certainty','공식 확인 비율']];
// The six route factors (0–100) and the weights of the chosen priority. "신청형 제도 여부" scores the program
// kind (application / service / guide); benefit amounts are never estimated or scored.
function routeGrounds(r){
  const strategy=STRATEGIES.find(x=>x.id===r.strategy)||STRATEGIES[0];
  return `<div class="route-grounds"><p class="route-grounds-title">점수 근거 · ${esc(strategy.label)} 가중치</p><dl>${factorLabels.map(([key,label])=>`<div><dt>${label}<small>×${strategy.weights[key]}</small></dt><dd><span class="factor-bar" style="--value:${Math.max(0,Math.min(100,r.factors[key]))}%"></span>${r.factors[key]}</dd></div>`).join('')}</dl><p>각 항목은 0–100이에요. 혜택 금액과 처리 기간은 공식 자료로 확인되지 않아 점수에 쓰지 않아요.</p></div>`;
}
function replanBanner(plan){
  const r=plan.replan;
  if(r?.catalogRefreshed)return `<p class="replan-note" role="status">${icon('info')}<span>공식 데이터가 갱신됐어요(${esc(r.catalogRefreshed.to)}). 남은 경로와 단계 기록은 그대로예요.</span></p>`;
  if(!r||!r.required)return '';
  const title=id=>programById(id)?.title||id;
  const replacements=[...new Set(r.replacements.flatMap(entry=>entry.to))];
  return `<section class="replan-banner" role="status" aria-labelledby="replan-title">
    <h2 id="replan-title">${icon('route')}경로를 다시 찾았어요</h2>
    <ul class="replan-changes">${r.changes.map(c=>`<li><strong>${esc(c.programId?title(c.programId):'공식 데이터')}</strong> ${esc(c.label)}</li>`).join('')}</ul>
    ${replacements.length?`<p class="replan-replacement"><strong>대체 제도</strong> ${replacements.map(id=>esc(title(id))).join(', ')}</p>`:''}
    ${r.preserved.length?`<p class="replan-preserved"><strong>진행 기록 유지</strong> ${r.preserved.map(x=>`${esc(x.title)} ${x.confirmed}/${x.total}단계`).join(' · ')}</p>`:''}
    ${plan.routes.length?'<button class="button primary" data-action="accept-replan">새 경로로 계속</button>':''}
  </section>`;
}
function renderPlan(){
  activePlan=computePlan();
  if(!activePlan){
    content.innerHTML=`<div class="page-frame plan-screen">${empty('목적지를 먼저 찾아 주세요','장학금·상담처럼 필요한 도움을 검색하면 여러 제도를 잇는 경로를 비교할 수 있어요.','길찾기로 이동','home','h1')}</div>`;
    return;
  }
  const route=selectedPlanRoute();
  const journeyMode=!planGoal&&journeyValid();
  const goal=activePlan.goal;
  const goalText=goal.destination||`선택한 제도 ${goal.targets.length}개`;
  const title=id=>programById(id)?.title||id;
  const excluded=activePlan.excluded.filter(e=>e.code!=='pool_limit');
  const continuing=journeyValid()&&route&&route.stops.map(s=>s.programId).join('>')===activeJourney().stops.join('>');
  const routes=activePlan.routes.map(r=>{
    const selected=r===route, deadline=r.metrics.earliestDeadline;
    return `<li><article class="plan-route-card ${selected?'selected':''} ${r.recommended?'recommended':''}" data-route="${esc(r.id)}">
      <button class="plan-route-select" data-action="start-journey" data-id="${esc(r.id)}" ${r.position.current?'':'disabled'}>
        <span class="plan-route-label">${r.recommended?`<em>추천</em>`:''}${esc(r.label)}</span>
        <span class="journey-chain">${r.stops.map(s=>esc(s.title)).join(' → ')}</span>
        <span class="plan-route-metrics">제도 ${r.stops.length}개 · 남은 ${r.metrics.remainingSteps}단계${deadline?` · 마감 ${esc(deadline.label)}`:''}</span>
        <span class="plan-go">${!r.position.current?'단계 확인 완료':selected&&continuing?'안내 이어가기':'이 경로로 안내 시작'}${icon('chevron')}</span>
      </button>
      <details class="plan-tradeoffs"><summary>장점 ${r.pros.length} · 확인할 점 ${r.cons.length}${icon('down')}</summary>
        <ul class="pros">${r.pros.map(t=>`<li>${icon('check')}<span>${esc(t)}</span></li>`).join('')}</ul>
        <ul class="cons">${r.cons.map(t=>`<li>${icon('info')}<span>${esc(t)}</span></li>`).join('')}</ul>
        <button class="text-button" data-action="select-plan-route" data-id="${esc(r.id)}" aria-pressed="${selected}">${icon('route')}지도와 신청 순서 보기</button>
        ${routeGrounds(r)}
      </details>
    </article></li>`;
  }).join('');
  const lastDone=route?.stops.filter(s=>s.status==='route_completed').at(-1);
  content.innerHTML=`<div class="page-frame plan-screen">
    <header class="page-heading"><h1>복합 경로</h1><p class="plan-goal">목적지 · ${esc(goalText)}</p></header>
    ${journeyMode?replanBanner(activePlan):''}
    ${planGoal&&journeyValid()?`<p class="plan-journey-note">진행 중인 복합 경로가 있어요. 새 경로로 안내를 시작하면 기존 단계 기록은 그대로 유지돼요. <button class="text-button" data-action="open-journey">진행 중인 경로</button></p>`:''}
    <div class="focus-tabs" role="group" aria-label="경로 우선순위">${focusOptions.map(([id,label])=>`<button data-action="plan-focus" data-focus="${id}" aria-pressed="${planFocus===id}">${label}</button>`).join('')}</div>
    <p class="focus-description">${focusDescription[planFocus]}</p>
    ${route?`<ol class="plan-routes" aria-label="경로 후보 ${activePlan.routes.length}개">${routes}</ol>
    <section class="plan-itinerary" aria-labelledby="plan-itinerary-title">
      <h2 id="plan-itinerary-title">${esc(route.label)} 경로 순서</h2>
      <dl class="plan-position">
        <div><dt>현재 위치</dt><dd>${lastDone?`${esc(lastDone.title)} 경로 완료`:'출발지 · 내 위치'}</dd></div>
        <div><dt>다음 행동</dt><dd>${route.position.nextAction?`${esc(route.position.nextAction.title)} <small>${esc(title(route.position.nextAction.programId))}</small>`:'모든 제도의 경로 확인 완료'}</dd></div>
        <div><dt>최종 목표</dt><dd>${esc(title(route.position.goal))}</dd></div>
      </dl>
      <ol class="plan-stops">${route.stops.map((stop,i)=>planStop(stop,route,i===route.stops.length-1)).join('')}</ol>
      ${route.warnings.length?`<ul class="plan-warnings route-level">${route.warnings.map(w=>`<li class="${w.certainty}">${certaintyBadge(w.certainty)}<span>${esc(w.label)} ${w.source?`<a href="${esc(w.source)}" target="_blank" rel="noopener noreferrer">근거 ${icon('external')}</a>`:''}</span></li>`).join('')}</ul>`:''}
    </section>`
    :empty('연결할 수 있는 경로가 없어요','아래 제외 사유를 확인하거나 다른 목적지를 검색해 주세요.','다시 검색하기','home')}
    ${excluded.length?`<details class="plan-excluded"><summary>경로에서 제외한 제도 ${excluded.length}개${icon('down')}</summary><ul>${excluded.map(e=>`<li><strong>${esc(title(e.programId))}</strong> ${esc(e.label)}</li>`).join('')}</ul></details>`:''}
    ${activePlan.infeasible.length?`<details class="plan-excluded"><summary>완료할 수 없는 조합 ${activePlan.infeasible.length}개${icon('down')}</summary><ul>${activePlan.infeasible.map(i=>`<li><strong>${i.programs.map(title).map(esc).join(' ↔ ')}</strong> ${esc(i.explanation)}</li>`).join('')}</ul></details>`:''}
    <p class="plan-notice">${esc(OFFICIAL_NOTICE)} 추천 순서와 점수는 공개된 조건·기한·단계 수를 비교한 결과이며 선발이나 지급을 보장하지 않아요.</p>
  </div>`;
}
function openPlan(goal){
  navigate('plan',null,{search:{planGoal:goal,planRouteId:null,planFocus}});
  map.fit();
}
function startJourney(){
  const route=selectedPlanRoute();
  if(!route)return;
  state=saveJourney(state,journeySnapshot(catalog,activePlan,route,effectiveProfile()),{now:new Date().toISOString()});
  for(const stop of route.stops)if(!state.saved.includes(stop.programId))state.saved.push(stop.programId);
  planGoal=null;
  planRouteId=null;
  saveState();
  continueJourney(route.position.current);
}
function continueJourney(id){
  const p=programById(id);
  if(!p){render();return;}
  const plan=planFor(p);
  if(plan.gate){
    toast(`${plan.gateLabel} 공식 처리 결과에 맞춰 내 상황을 바꾸면 이어갈 수 있어요.`);
    navigate('route',id);
    return;
  }
  startGuidance(id);
}

function renderRoute(plan){
  const p=programById(routeId);if(!p){content.innerHTML=`<div class="page-frame missing-route">${empty('이 경로를 찾을 수 없어요','목록에서 다른 제도를 선택해 주세요.','전체 제도 보기','browse','h1')}</div>`;return;}
  content.innerHTML=stopInspector(p)+(plan.confirmed?arrivalView(p):guidingRoute(p)?guidanceView(p,plan):routePlan(p,plan))+tripInfo(p,plan.evaluation)+`<section class="print-itinerary"><h1>${esc(p.title)}</h1><p>${esc(p.schedule)}</p><ol>${plan.steps.map(s=>`<li><h2>${esc(s.title)}</h2><p>${esc(s.description)}</p><p>${esc(s.url)}</p></li>`).join('')}</ol><p>출처 ${esc(p.source)} · 확인일 ${esc(p.checkedAt)}</p></section>`;
}

let agencyInProgress=null,lastDiscovery=null;
function openDiscoveryTab(){
  if(currentTab()==='home'||!lastDiscovery){
    navigate('home',null,{browseCategory:'all',search:{}});
    map.showOverview();
    return;
  }
  browseResults(lastDiscovery);
}
function openGuidanceTab(){
  if(currentTab()==='guide')return;
  if(agencyInProgress&&state.agency?.some(r=>r.id===agencyInProgress)){
    navigate('guide',null,{search:{agencyId:agencyInProgress}});
    return;
  }
  const last=programById(state.lastRoute);
  if(here(last)&&state.saved.includes(last.id)&&startedFor(last)&&!planFor(last).confirmed){
    if(planFor(last).gate||recordFor(last).routeChanged)navigate('route',last.id);
    else startGuidance(last.id);
    return;
  }
  navigate('guide');
}
function renderGuidanceTab(){
  const saved=state.agency?.find(r=>r.id===historyEntry()?.agencyId);
  if(saved&&localDirectory()){
    agencyInProgress=saved.id;
    content.innerHTML=`<section class="page-frame agency-guidance">
      <header class="page-heading"><h1>신청 안내</h1><button class="text-button" data-action="exit-agency">${icon('back')} 안내 나가기</button></header>
      <h2>${esc(saved.title)}</h2><directory-guide></directory-guide>
      <div class="guide-buttons agency-footer"><button class="button subtle" data-view="journeys">나의 경로</button></div>
    </section>`;
    content.querySelector('directory-guide').show(saved,content.querySelector('.agency-footer'),historyEntry()?.agencyStep);
  }else{
    content.innerHTML=`<div class="page-frame guide-empty">${empty('진행 중인 안내가 없어요','길찾기에서 지원 제도를 고르고 안내 시작을 눌러 주세요.','길찾기로 이동','home','h1')}</div>`;
  }
}
function renderMode(program,mode){
  const bar=$('route-mode-bar');
  bar.hidden=mode!=='guide'&&mode!=='detail'&&mode!=='plan';
  if(mode==='guide'){
    bar.innerHTML=`<button class="icon-button" data-action="pause-guidance" aria-label="안내 나가기">${icon('back')}</button>
      <span class="mode-route-title">${esc(program.title)}</span>
      <button class="text-button reroute-button" data-action="reroute">${icon('route')}경로 다시 찾기</button>`;
  }else if(mode==='detail'||mode==='plan'){
    bar.innerHTML=`<button class="back-button" data-action="back">${icon('back')}${returnView==='journeys'?'나의 경로':returnView==='plan'?'복합 경로':hasSearch()?'경로 비교':({home:'길찾기',catalog:'길찾기'})[returnView]||'길찾기'}</button><span>${mode==='plan'?'복합 경로':'경로 상세'}</span>`;
  }else bar.replaceChildren();
  document.querySelector('.map-toolbar').hidden=mode!=='compare'||hasSearch()||studentDemo&&category==='all';
  document.querySelector('.map-recenter').setAttribute('aria-label',mode==='guide'||content.querySelector('.agency-guidance')?'현재 신청 단계로 돌아가기':'출발지로 돌아가기');
}

function render({focus=false}={}){
  if(!catalog)return;
  if(state.birthDate)state.profile.age=ageFromBirthDate(state.birthDate);
  const program=view==='route'?programById(routeId):null;
  const plan=program?planFor(program):null;
  const guiding=guidingRoute(program);
  const mode=view==='route'?(guiding||plan?.confirmed?'guide':'detail'):view==='plan'?'plan':view==='journeys'||view==='guide'?'journeys':view==='catalog'||historyEntry()?.browsing||hasSearch()?'compare':'explore';
  const changedMode=document.body.dataset.mode!==mode||
    (view==='guide')!==(document.body.dataset.view==='guide');
  document.title=program?`${program.title} · StepNav`:`${({home:'길찾기',catalog:'길찾기',guide:'안내',journeys:'나의 경로',plan:'복합 경로'})[view]||'신청 경로'} · StepNav`;
  if(localDirectory()?.regional)document.title+=' · '+localDirectory().regional.title;
  document.body.dataset.view=view;
  document.body.dataset.guiding=String(guiding);
  document.body.dataset.mode=mode;
  document.body.dataset.searching=String(mode==='compare'&&hasSearch());
  document.body.dataset.trip=String(view==='route');
  if(view!=='plan')activePlan=null;
  if(guiding)agencyInProgress=null;
  if(view==='guide')renderGuidanceTab();
  else if(view==='journeys')renderJourneys();
  else if(view==='plan')renderPlan();
  else if(view==='route')renderRoute(plan);
  else renderDiscovery();
  fillIcons(content);
  updateShell();
  updateDock();
  renderMode(program,mode);
  dockMobileAction();
  renderMap();
  if(changedMode){
    // A regional tab switch keeps the user's map frame, including a manually resized sheet.
    const height=view==='guide'&&historyEntry()?.agencyId?65:sheetHeights[mode];
    setSheetHeight(guideEdition?sheetPercent:height);
    if(studentDemo&&['explore','compare','journeys'].includes(mode)&&!hasSearch())map.showOverview();
  }
  layoutMap();
  scheduleAvailabilityCheck();
  if(focus){
    $('main').focus({preventScroll:true});
    panelScroll.scrollTop=0;
    window.scrollTo({top:0,behavior:'instant'});
  }
}

let entrySequence=0, activeEntry, activeSheet, sheetTrigger;
let availabilityTimer, availabilityChangeAt=Infinity, lastCatalogCheck=Date.now();
function scheduleAvailabilityCheck(){
  clearTimeout(availabilityTimer);
  const now=new Date();
  availabilityChangeAt=Math.min(...currentPrograms()
    .map(p=>applicationPeriod(p,now).nextChangeAt??Infinity));
  if(state.birthDate || studentDemo){
    const midnight=Date.parse(todayKST(now)+'T00:00:00+09:00')+86_400_000;
    availabilityChangeAt=Math.min(availabilityChangeAt,midnight);
  }
  if(Number.isFinite(availabilityChangeAt)){
    availabilityTimer=setTimeout(refreshAvailability,Math.min(availabilityChangeAt-Date.now()+1,2_147_483_647));
  }
}
function refreshAvailability(){
  if(!catalog)return;
  if(Date.now()<availabilityChangeAt){
    scheduleAvailabilityCheck();
  }else if(activeSheet){
    clearTimeout(availabilityTimer);
    availabilityTimer=setTimeout(refreshAvailability,1_000);
  }else{
    render();
  }
}
window.addEventListener('focus',()=>{
  if(Date.now()>=availabilityChangeAt)refreshAvailability();
  refreshPublishedCatalog();
});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)return;
  if(Date.now()>=availabilityChangeAt)refreshAvailability();
  refreshPublishedCatalog();
});
const nextEntryId=()=>`${Date.now()}-${++entrySequence}`;
const screenHash=()=>location.hash==='#main'?'':location.hash;
const historyEntry=()=>history.state?.stepnav;
function storeEntry(patch={}){
  const previous=historyEntry();
  const entry={
    id:previous?.id||nextEntryId(),
    ...previous,
    hash:screenHash(),agencyInProgress,query,category,scope,includeClosed,dueSoon,onlyMatched,journeyFilter,showAllResults,destinationQuery,filterExpanded,expandedStep,mapOverview,
    returnView,routeMode,rerouting,selectedId,planGoal,planRouteId,planFocus,
    ...patch
  };
  history.replaceState({stepnav:entry},'');
  activeEntry=entry.id;
}
// Search and browsing are states of 길찾기. Old #/catalog links still open the list.
function browseResults({browseCategory='all',search={}}={}){
  navigate('home',null,{browseCategory,search:{...search,browsing:true}});
}
function navigate(name,id,{browseCategory=category,step=null,search=null,guidance=false}={}){
  const leaving=view;
  const hash=name==='route'?`#/route/${encodeURIComponent(id)}`:`#/${name}`;
  if(name==='plan'&&view==='plan'&&!search){panelScroll.scrollTop=0;return;}
  if(mobileLayout()&&sheetPercent<18)setSheetHeight(sheetHeights[document.body.dataset.mode]);
  if(name===view&&name!=='route'&&category===browseCategory&&!search){
    panelScroll.scrollTop=0;
    return;
  }
  const target=name==='route'?programById(id):null;
  const selectionChanged=target&&selectedId!==target.id;
  const discovery={query,destinationQuery,category:browseCategory,scope,includeClosed,dueSoon,onlyMatched,filterExpanded,showAllResults,selectedId,rerouting};
  if((view==='home'||view==='catalog')&&name!=='home'){
    const {directoryTopic,directoryTerm,directoryOrigin,reviewed,reviewedIds,listOpen,browsing}=historyEntry();
    lastDiscovery=browsing||hasSearch()||view==='catalog'||category!=='all'
      ?{browseCategory:category,search:{...discovery,category,directoryTopic,directoryTerm,directoryOrigin,reviewed,reviewedIds,listOpen}}:null;
  }
  const context=name==='route'
    ?{...discovery,...search,selectedId:id,routeMode:guidance?'guide':'detail',returnView:leaving==='route'?returnView:leaving,hasOrigin:leaving!=='route'||historyEntry()?.hasOrigin,expandedStep:step}
    :name==='guide'?{...search,hasOrigin:true,lastDiscovery}
    :name==='journeys'?{selectedId}
    :name==='plan'?{...discovery,planGoal:null,planRouteId:null,planFocus,...search,returnView:leaving==='route'||leaving==='plan'?returnView:leaving,hasOrigin:true}
    :{...(search?{category:browseCategory}:discovery),...search};
  if(target){
    selectedId=id;
  }
  if(name==='route'&&view==='route'&&routeId===id){
    if(context.routeMode==='detail')pauseRoute(target);
    ({query,destinationQuery,category,scope,includeClosed,dueSoon,onlyMatched,filterExpanded,showAllResults,routeMode,rerouting}=context);
    expandedStep=step;
    storeEntry();
    render({focus:true});
  }else{
    const next={stepnav:{id:nextEntryId(),hash,...context}};
    if(activeSheet===$('destination-dialog')||activeSheet===$('notice-dialog')){
      // Back should return to the previous results without reopening the picker.
      closeSheet({takeHistory:false,restoreFocus:false});
      history.replaceState(next,'',hash);
    }else{
      storeEntry({scroll:panelScroll.scrollTop,listStart:Number($('program-grid')?.dataset.start||0)});
      history.pushState(next,'',hash);
    }
    readHash();
  }
  if(selectionChanged||target&&leaving!=='route')map.fit();
  if(step!==null)showCheckpoint();
}
function readHash({restoreScroll=false}={}){
  const previous=view==='route'?programById(routeId):null;
  const hash=screenHash(), parts=hash.replace(/^#\/?/,'').split('/');
  const entry=historyEntry()?.hash===hash?historyEntry():{};
  view=['home','catalog','guide','journeys','route','plan'].includes(parts[0])?parts[0]:'home';
  try{routeId=view==='route'?decodeURIComponent(parts[1]||''):null;}
  catch{routeId=null;}
  const target=programById(routeId);
  ({query='',destinationQuery='',category='all',scope='all',includeClosed=false,dueSoon=false,onlyMatched=false,journeyFilter='all',showAllResults=false,filterExpanded=false,returnView='catalog',expandedStep=null,mapOverview=false,selectedId=null,rerouting=false,planGoal=null,planRouteId=null,planFocus='balanced',routeMode=target&&recordFor(target).phase==='active'?'guide':'detail'}=entry);
  if(previous&&(previous.id!==target?.id||routeMode==='detail'))pauseRoute(previous);
  if(rerouting&&!programById(rerouting.fromId))rerouting=false;
  const fromDifferentSchool=target&&!programInSchool(target,state.profile.schoolId);
  if(fromDifferentSchool){
    state.profile={schoolId:target.schoolId,interests:[],jobSeeking:state.profile.jobSeeking,...regionalProfile(state.profile)};
    saveState();
    toast('이 경로의 학교로 이동했어요.');
  }
  if(target)selectedId=target.id;
  storeEntry({id:entry.id||nextEntryId()});
  render({focus:true});
  if(restoreScroll)panelScroll.scrollTop=entry.scroll||0;
  if(entry.sheet)restoreSheet(entry);
}
function goBack(){
  if(historyEntry()?.hasOrigin)history.back();
  else navigate(returnView);
}
function openSheet(id,trigger){
  const dialog=$(id);
  if(!dialog||activeSheet===dialog)return;
  const previousTrigger=activeSheet?sheetTrigger:null;
  if(activeSheet)closeSheet({takeHistory:false,restoreFocus:false});
  sheetTrigger=previousTrigger||trigger||document.activeElement;
  const entry=historyEntry()||{};
  const next={...entry,sheet:id};
  if(entry.sheet)history.replaceState({stepnav:next},'');
  else history.pushState({stepnav:next},'');
  showSheet(dialog);
}
function showSheet(dialog){
  activeSheet=dialog;
  if(dialog.id==='destination-dialog')populateDestinations();
  if(dialog.id==='notice-dialog'){
    $('notice-message').textContent='';
    $('notice-term').value='';
    renderNotices();
  }
  dialog.showModal();
  document.body.classList.add('sheet-open');
  const heading=$(dialog.getAttribute('aria-labelledby'));
  heading?.focus({preventScroll:true});
}
function closeSheet({takeHistory=true,restoreFocus=true}={}){
  if(!activeSheet)return;
  closeProfileChoice();
  const dialog=activeSheet;
  dialog.close();
  activeSheet=null;
  document.body.classList.remove('sheet-open');
  if(restoreFocus&&sheetTrigger?.isConnected)sheetTrigger.focus({preventScroll:true});
  sheetTrigger=null;
  if(dialog.id==='destination-dialog')destinationGroups=destinationDraft=null;
  if(takeHistory&&historyEntry()?.sheet)history.back();
}
function restoreSheet(entry){
  if(entry.sheet==='profile-dialog')populateProfile();
  if(entry.sheet==='about-dialog'){renderAbout();fillDataHistory();}
  if(entry.sheet==='route-info-dialog')fillProgramHistory(programById($('program-history')?.dataset.program));
  const dialog=$(entry.sheet);
  if(dialog)showSheet(dialog);
}
function onHistoryChange(){
  if(!catalog)return;
  const entry=historyEntry();
  if(entry?.id===activeEntry&&entry.hash===screenHash()){
    if(activeSheet&&activeSheet.id===entry.sheet)return;
    closeSheet({takeHistory:false});
    if(entry.sheet)restoreSheet(entry);
    else storeEntry();
    return;
  }
  closeSheet({takeHistory:false,restoreFocus:false});
  readHash({restoreScroll:true});
}
function renderMajorOptions(schoolId,value=''){
  const config=catalog.schools.find(s=>s.id===schoolId)?.profileFields?.major;
  const select=$('profile-form').elements.namedItem('major');
  document.querySelector('[data-field="major"] .profile-field-label').textContent=config?.label||'전공·모집 구분';
  select.innerHTML=(config?.options||[['','선택 안 함']]).map(([v,label])=>`<option value="${esc(v)}">${esc(label)}</option>`).join('');
  select.value=value;
}
function updateProfileRows(){
  document.querySelectorAll('[data-action="profile-choice"]').forEach(row=>{
    const select=$('profile-form').elements.namedItem(row.dataset.field);
    const value=row.querySelector('.profile-field-value');
    const seeking=select.name==='employment'&&select.form.elements.namedItem('jobSeeking').checked;
    if(select.name==='employment'){
      const badge=$('employment-intent');
      badge.hidden=!seeking||!select.value;
      badge.textContent=badge.hidden?'':intentLabel(select.value);
    }
    value.textContent=seeking&&!select.value?intentLabel(''):select.selectedOptions[0]?.textContent||'선택 안 함';
    value.classList.toggle('is-placeholder',!select.value&&!seeking);
  });
}
function formatBirthday(value){
  const text=value.normalize('NFKC').trim();
  // Keep unexpected input invalid instead of silently saving part of a pasted value.
  if(/[^0-9./\s-]/.test(text))return text;
  const digits=text.replace(/\D/g,'');
  if(digits.length>8)return text;
  return digits.replace(/^(\d{4})(\d{2})/, '$1.$2.').replace(/^(\d{4})(?!\.)/, '$1.');
}
const birthdayInput=$('profile-form').elements.namedItem('birthDate');
birthdayInput.addEventListener('beforeinput',event=>{
  const {value,selectionStart:start,selectionEnd:end}=birthdayInput;
  if(start!==end||event.isComposing)return;
  // Delete the adjacent digit with its automatic separator, in either direction.
  const back=event.inputType==='deleteContentBackward'&&value[start-1]==='.';
  const forward=event.inputType==='deleteContentForward'&&value[start]==='.';
  if((back||forward)&&event.cancelable){
    event.preventDefault();
    birthdayInput.setRangeText('',back?Math.max(0,start-2):start,back?start:start+2,'start');
    updateBirthday(event);
    updateProfileReset();
  }
  if(event.inputType==='insertText'&&/^\d$/.test(event.data)&&/^\d{4}\.\d{2}\.\d{2}$/.test(value))
    event.preventDefault();
});
function updateBirthday(event){
  birthdayInput.setCustomValidity('');
  if(event.isComposing)return;
  const {value,selectionStart}=birthdayInput;
  const formatted=formatBirthday(value);
  if(formatted===value)return;
  const caret=formatBirthday(value.slice(0,selectionStart)).length;
  birthdayInput.value=formatted;
  birthdayInput.setSelectionRange(caret,caret);
}
birthdayInput.addEventListener('input',updateBirthday);
birthdayInput.addEventListener('compositionend',updateBirthday);
function updateProfileReset(){
  const form=$('profile-form');
  const filled=Array.from(form.elements).some(field=>
    field.name&&field.name!=='schoolId'&&!field.disabled&&
    (field.type==='checkbox'?field.checked:field.value));
  const changedSchool=!studentDemo&&form.elements.namedItem('schoolId').selectedIndex>0;
  form.querySelector('[data-action="reset-profile"]').disabled=!filled&&!changedSchool&&!form.dataset.legacyAge;
  if(filled||changedSchool)$('profile-reset-note').hidden=true;
}
function populateProfile(){
  const form=$('profile-form');
  if(!studentDemo)renderMajorOptions(state.profile.schoolId,state.profile.major);
  for(const key of studentDemo?studentInputs:['schoolId','enrollment','year','major','residence','employment'])form.elements.namedItem(key).value=state.profile[key]??'';
  form.elements.namedItem('jobSeeking').checked=state.profile.jobSeeking===true;
  const birth=form.elements.namedItem('birthDate');
  birth.value=state.birthDate?.replaceAll('-','.')??'';
  birth.setCustomValidity('');
  // A previously saved age has no exact birthday. Keep it until replaced or reset.
  if(!state.birthDate&&state.profile.age!=null)form.dataset.legacyAge=state.profile.age;
  else delete form.dataset.legacyAge;
  if(studentDemo)updateDistrict(form);
  updateProfileRows();
  $('profile-reset-note').hidden=true;
  updateProfileReset();
}
const choiceDialog=$('profile-choice-dialog');
let choiceTrigger;
function openProfileChoice(button){
  const input=$('profile-form').elements.namedItem(button.dataset.field);
  if(!input||choiceDialog.open)return;
  choiceTrigger=button;
  $('profile-choice-title').textContent=button.querySelector('.profile-field-label').textContent;
  const box=$('profile-choice-options');
  const employment=input.name==='employment';
  const symbols={employed:'briefcase',unemployed:'pause','self-employed':'store','':'unset'};
  const options=[...input.options].map(option=>
    `<label>${employment?icon(symbols[option.value]):''}<span>${esc(option.textContent)}</span>
      <input type="radio" name="choice" value="${esc(option.value)}" ${option.selected?'checked':''} required></label>`
  );
  if(employment){
    const seeking=input.form.elements.namedItem('jobSeeking').checked;
    // Keep the no-answer option available after the three work situations.
    options.push(options.shift());
    box.innerHTML=`<fieldset class="work-status"><legend>현재 근무 상태</legend>${options.join('')}</fieldset>
      <label class="job-seeking">
        <span>취업 준비 중<small id="job-seeking-hint">이직을 준비하는 경우도 포함해요.</small></span>
        <input type="checkbox" name="seeking" aria-label="취업 준비 중" aria-describedby="job-seeking-hint" ${seeking?'checked':''}>
      </label>`;
  }else box.innerHTML=options.join('');
  choiceDialog.showModal();
  const selected=choiceDialog.querySelector('input[type=radio]:checked');
  selected?.focus({preventScroll:true});
  selected?.closest('label').scrollIntoView({block:'nearest'});
}
function closeProfileChoice(){
  if(!choiceDialog.open)return;
  choiceDialog.close();
  choiceTrigger?.focus({preventScroll:true});
  choiceTrigger=null;
}
function toggleSave(id){if(!programById(id))return;const marked=state.saved.includes(id);
  if(marked && state.notes?.[id]){
    const note=state.notes[id];
    if((note.checks.length||note.stage!=='saved')&&!confirm('저장을 해제하면 이 제도의 신청 기록과 서류 표시도 지워집니다. 해제할까요?'))return;
    delete state.notes[id];
  }
  state.saved=marked?state.saved.filter(v=>v!==id):[...state.saved,id];saveState();if(storageAvailable)toast(marked?'경로 저장을 해제했어요.':'나의 경로에 저장했어요.');if(view==='journeys'||(studentDemo&&view==='home'&&!hasSearch()))render();else{document.querySelectorAll(`[data-action="save"][data-id="${id}"]`).forEach(b=>{b.setAttribute('aria-pressed',String(!marked));b.setAttribute('aria-label',`${programById(id).title} ${marked?'경로 저장':'저장 해제'}`);});}}
function resetResultFilters(){
  category='all';
  scope='all';
  onlyMatched=false;
  includeClosed=false;
  dueSoon=false;
  filterExpanded=false;
  showAllResults=false;
}
function focusResults(){
  if(mobileLayout()){
    if(!guideEdition&&historyEntry()?.directoryTerm&&sheetPercent<50)setSheetHeight(50);
    else if(sheetPercent<24)setSheetHeight(32);
  }
  panelScroll.scrollTop=0;
  content.querySelector('.results-heading')?.focus({preventScroll:true});
}
function runSearch(text){
  const firstSearch=Boolean(content.querySelector('.welcome-screen'));
  const nextQuery=text.trim().slice(0,180);
  if(!nextQuery&&firstSearch){
    $('situation-search').classList.add('is-open');
    const input=$('situation-query'), error=$('search-error');
    input.setAttribute('aria-invalid','true');
    error.hidden=false;
    error.textContent='지금 필요한 도움을 한 문장으로 적어 주세요.';
    input.focus();
    return;
  }
  if(view==='route'||view==='journeys'||view==='guide'){
    navigate('home',null,{search:{query:nextQuery,selectedId:null},browseCategory:'all'});
  }else{
    if(firstSearch)history.pushState({stepnav:{id:nextEntryId(),hash:screenHash()}},'');
    if(historyEntry()?.directoryTopic||historyEntry()?.directoryTerm||historyEntry()?.reviewedIds)storeEntry({directoryTopic:'',directoryTerm:'',directoryOrigin:'',reviewedIds:null});
    query=nextQuery;
    destinationQuery='';
    rerouting=false;
    selectedId=null;
    resetResultFilters();
    syncSearchState();
  }
  $('situation-search').classList.remove('is-open');
  if(nextQuery)map.fit();
  else map.showOverview();
  focusResults();
}
let destinationGroups,destinationDraft;
function updateDestinationDraft(group=null,choices=[]){
  // A profile confirmation should not overlap the next search action.
  $('toast').classList.remove('visible');
  destinationDraft=group?{group,choices}:null;
  const reset=$('destination-reset');
  reset.hidden=!group?.choices.length;
  reset.disabled=!choices.length;
  $('destination-submit').disabled=!group&&!$('destination-query').value.trim();
  if(!group)return;
  // An empty subset means the whole field. Never combine "all" with a subset.
  for(const option of $('destination-options').querySelectorAll('[data-action="destination-choice"]')){
    const index=Number(option.dataset.index);
    const selected=index?choices.includes(group.choices[index-1]):!choices.length;
    option.setAttribute('aria-pressed',String(selected));
  }
  const count=$('destination-count');
  if(count)count.textContent=choices.length?choices.length+'개 선택':'';
}
async function populateDestinations(){
  const box=$('destination-options');
  const loading=document.createElement('p');
  loading.textContent='지원 분야를 불러오는 중…';
  box.replaceChildren(loading);
  $('destination-title').textContent='목적지 선택';
  $('destination-back').hidden=true;
  $('destination-keyword').hidden=false;
  $('destination-query').value=destinationQuery;
  updateDestinationDraft();
  $('destination-suggestions').hidden=true;
  box.parentElement.scrollTop=0;
  let groups,notice='';
  if(localDirectory()){
    try{groups=await localDirectory().destinations();}
    catch{notice=localDirectory()?.regional?'정책 목록에 연결할 수 없어요. 다시 시도해 주세요.':'기관 자료를 불러오지 못해 등록된 제도만 표시합니다.';}
    if(!loading.isConnected||activeSheet!==$('destination-dialog'))return;
  }
  if(!groups?.length&&!localDirectory()?.regional){
    const programs=overviewPrograms();
    groups=catalog.categories.map(({id,name,icon})=>{
      const choices=programs.filter(p=>p.category===id);
      return {id,name,icon,count:choices.length,choices,reviewed:true};
    }).filter(group=>group.count);
  }
  destinationGroups=groups;
  showDestinationGroups(notice);
}
function showDestinationGroups(notice=''){
  updateDestinationDraft();
  $('destination-title').textContent='목적지 선택';
  $('destination-back').hidden=true;
  $('destination-keyword').hidden=false;
  const box=$('destination-options');
  box.innerHTML=`${notice?`<p role="status">${esc(notice)}</p>`:''}
    <ul class="category-directory">${destinationGroups.map(group=>`
      <li><button class="${esc(group.id)}" data-action="destination-group" data-id="${esc(group.id)}"
        ${group.id===(group.reviewed?category:historyEntry()?.directoryOrigin||historyEntry()?.directoryTopic)?'aria-current="true"':''}>
        <span class="category-symbol">${icon(group.icon)}</span>
        <span><strong>${esc(categoryLabel(group.name))}</strong><small>${group.count.toLocaleString('ko-KR')}건</small></span>
      </button></li>`).join('')}</ul>${destinationGroups.length?'':'현재 선택할 수 있는 제도가 없어요.'}`;
}
function showDestinationChoices(group){
  $('destination-title').textContent=categoryLabel(group.name);
  $('destination-keyword').hidden=true;
  $('destination-back').hidden=false;
  $('destination-back').dataset.id=group.id;
  const box=$('destination-options');
  const {directoryTopic,directoryOrigin,directoryTerm,reviewedIds}=historyEntry();
  const terms=Array.isArray(directoryTerm)?directoryTerm:[directoryTerm];
  const current=group.choices.filter(choice=>group.reviewed
    ?reviewedIds?.includes(choice.id)
    :group.id===(directoryOrigin||directoryTopic)&&terms.includes(choice.title));
  const option=(title,index)=>`<button type="button" data-action="destination-choice" data-id="${esc(group.id)}" data-index="${index}">
    <span>${esc(title)}</span><i class="destination-check" aria-hidden="true">${icon('check')}</i></button>`;
  const hint=group.choices.length>1?`<div class="destination-hint">여러 항목을 선택할 수 있어요<span id="destination-count" role="status"></span></div>`:'';
  box.innerHTML=option(categoryLabel(group.name)+' 전체 보기',0)+hint+
    group.choices.map(({title},i)=>option(title,i+1)).join('');
  updateDestinationDraft(group,current);
  box.parentElement.scrollTop=0;
  $('destination-title').focus({preventScroll:true});
}
function chooseDestination(group,choices){
  if(group.reviewed&&choices.length===1){
    const [choice]=choices;
    navigate('route',choice.id,{browseCategory:'all',search:{destinationQuery:choice.title,query:'',rerouting:false}});
    return;
  }
  if(group.reviewed){
    browseResults({browseCategory:group.id,search:{reviewed:true,reviewedIds:choices.length?choices.map(c=>c.id):null}});
    map.focusCategory(group.id);
  }else{
    const terms=choices.map(c=>c.title);
    browseResults({browseCategory:'all',search:{directoryTopic:group.id,directoryOrigin:terms.length?group.id:undefined,
      directoryTerm:terms.length>1?terms:terms[0]||''}});
  }
  focusResults();
}
function searchDestination(text){
  const term=text.trim().slice(0,180);
  if(!term){$('destination-query').focus();return;}
  const exact=findDestination(catalog,currentSchool().id,term);
  if(exact){
    navigate('route',exact.id,{search:{destinationQuery:term,rerouting:false,query:''},browseCategory:'all'});
    return;
  }
  const directory=localDirectory();
  const topic=directory&&directory.topicFor(term);
  if(topic&&!recommend(catalog,{profile:state.profile,destination:term,includeClosed:true}).length){
    chooseDestination({id:topic},[{title:term}]);
    return;
  }
  browseResults({search:{destinationQuery:term,selectedId:null,rerouting:false},browseCategory:'all'});
  map.fit();
  focusResults();
}
function showDestinationSuggestions(){
  if(!catalog)return;
  const input=$('destination-query'), term=input.value.trim();
  const matches=term?recommend(catalog,{profile:state.profile,destination:term,includeClosed:true,now:new Date()}):[];
  const suggestions=matches.filter(p=>searchKey(p.title)!==searchKey(term)).slice(0,2).map(p=>({value:p.title,icon:'pin'}));
  const box=$('destination-suggestions');
  box.innerHTML=suggestions.map(item=>`<button data-action="destination-suggestion" data-value="${esc(item.value)}">${icon(item.icon)}${esc(item.text||item.value)}${icon('chevron')}</button>`).join('');
  box.hidden=!suggestions.length;
}
function purposeFor(program){
  const recorded=recordFor(program).purpose;
  if(recorded)return recorded;
  if(rerouting?.purpose)return restorePurpose(catalog,program,rerouting.purpose);
  return capturePurpose(catalog,program,{query,destination:destinationQuery});
}
function applyRouteEvent(program,event,plan=planFor(program)){
  const result=transitionNavigation(program,recordFor(program),event,plan.gate);
  if(result.ok)state.navigation[program.id]=result.record;
  return result;
}
function pauseRoute(program){
  if(program&&recordFor(program).phase==='active'){
    applyRouteEvent(program,{type:'pause'});
    saveState();
  }
}
function rerouteFromCurrent(){
  const current=programById(routeId);
  if(!current)return;
  const purpose=purposeFor(current);
  const destination=destinationQuery&&searchKey(destinationQuery)!==searchKey(current.title)?destinationQuery:purpose.terms[0]||'';
  if(recordFor(current).phase!=='ready'&&recordFor(current).phase!=='completed'){
    applyRouteEvent(current,{type:'reroute',purpose});
    saveState();
  }
  browseResults({
    browseCategory:'all',
    search:{query,destinationQuery:destination,selectedId:null,rerouting:{fromId:current.id,purpose}}
  });
  map.fit();
  focusResults();
}
function exportRecords(){const record={...portableNavigation(state),...(state.agency?.length?{agency:state.agency}:{}),...(studentDemo?{notes:state.notes,snapshots:snapshots(catalog,state),archive:state.archive}:{}),journeys:portableJourneys(catalog,state)};const blob=new Blob([JSON.stringify(record,null,2)],{type:'application/json'});const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download=`stepnav-records-${todayKST()}.json`;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000);toast('내 기록을 파일로 내보냈어요.');}
async function importRecords(file){
  if(!file)return;
  const limit=studentDemo?500000:100000;
  if(file.size>limit){toast(`${limit/1000}KB 이하의 StepNav 기록 파일을 선택해 주세요.`);return;}
  try{
    const raw=JSON.parse(await file.text());
    const combined=mergeNavigation(catalog,state,raw);
    const merged=mergeJourneys(catalog,combined,raw,state.profile);
    if(studentDemo && new Blob([JSON.stringify({...pastApplications(catalog,raw),...state.archive})]).size>350000){
      toast('이전 공고 기록이 너무 많아요. 기존 기록을 별도 파일로 보관한 뒤 정리하세요.');
      return;
    }
    const agency=agencyRecords([...(state.agency||[]),...agencyRecords(raw.agency,101)],101);
    if(agency.length>100){
      toast('기관 경로는 100개까지 보관할 수 있어요.');return;
    }
    const watches=state.watches,noticeWatches=state.noticeWatches;
    state=merged.state;
    if(studentDemo)state.noticeWatches=noticeWatches;
    if(localDirectory()){state.agency=agency;state.watches=watches;}
    if(studentDemo){
      const incoming=restoreNotes(catalog,combined.saved.filter(id=>raw.saved.includes(id)),raw.notes);
      state.notes={...incoming,...state.notes};
      state.archive={...pastApplications(catalog,raw),...state.archive};
    }
    const written=await saveState({importing:true});
    render();
    if(written)toast(`저장한 경로와 진행 기록을 합쳤어요.${merged.added?` 복합 경로 ${merged.added}개를 추가했어요.`:''}`);
  }catch{toast('올바른 StepNav 기록 파일이 아니에요.');}
}
function startGuidance(id){
  const p=programById(id);
  if(!p)return;
  const plan=planFor(p);
  const result=applyRouteEvent(p,{type:startedFor(p)?'resume':'start',purpose:purposeFor(p)},plan);
  if(!result.ok){
    if(plan.gate)toast(plan.gateLabel);
    render();
    return;
  }
  const previous=programById(state.lastRoute);
  if(previous&&previous.id!==p.id&&recordFor(previous).phase==='active')applyRouteEvent(previous,{type:'pause'});
  if(!state.saved.includes(id))state.saved.push(id);
  agencyInProgress=null;
  state.lastRoute=id;
  expandedStep=null;
  mapOverview=false;
  saveState();
  if(view==='route'&&routeId===id){
    routeMode='guide';
    storeEntry();
    render({focus:true});
    content.querySelector('#guide-title')?.focus({preventScroll:true});
  }else navigate('route',id,{guidance:true});
}
function syncSearchState(){
  if(historyEntry()?.listStart)storeEntry({listStart:0});
  storeEntry();
  render();
}

function showCheckpoint(){
  if(mobileLayout()&&sheetPercent<30)setSheetHeight(32);
  panelScroll.scrollTop=0;
  $('stop-title')?.focus({preventScroll:true});
}
function expandStep(button){
  if(panel.hidden)setPanelCollapsed(false);
  const index=Number(button.dataset.step);
  if(view!=='route'){
    navigate('route',button.dataset.id,{step:index});
    return;
  }
  const p=programById(routeId);
  if(!p?.steps[index])return;
  expandedStep=index;
  storeEntry();
  render();
  showCheckpoint();
}
function openOfficial(button){
  const p=programById(routeId),index=Number(button.dataset.step);
  if(!p?.steps[index])return;
  applyRouteEvent(p,{type:'open',stepId:p.steps[index].id});
  saveState();
  const panel=content.querySelector('.guide-panel');
  if(!panel||nextStep(p,completedFor(p))!==index||panel.dataset.officialOpened==='true')return;
  panel.dataset.officialOpened='true';
  const hint=panel.querySelector('.guide-action-label');
  if(hint)hint.textContent='원문을 살펴본 뒤 여기에서 안내를 이어가세요.';
  const official=panel.querySelector('[data-action="open-official"] span');
  if(official){
    official.textContent='원문 다시 보기';
    official.parentElement.setAttribute('aria-label',p.steps[index].title+' · 원문 다시 보기 (새 탭)');
  }
}

function completeStep(index){
  const p=programById(routeId);
  if(!p||routeMode!=='guide')return;
  const plan=planFor(p);
  const result=applyRouteEvent(p,{type:'confirm',stepId:p.steps[index]?.id},plan);
  if(!result.ok){
    if(plan.gate){
      render();
      toast(plan.gateLabel);
    }
    return;
  }
  if(!state.saved.includes(p.id))state.saved.push(p.id);
  agencyInProgress=null;
  state.lastRoute=p.id;
  expandedStep=null;
  mapOverview=false;
  storeEntry();
  saveState();
  render({focus:true});
  content.querySelector('#guide-title, .completion-panel h1')?.focus({preventScroll:true});
}

function undoStep(index){
  const p=programById(routeId);
  if(!p||!applyRouteEvent(p,{type:'reopen',stepId:p.steps[index]?.id}).ok)return;
  expandedStep=null;
  mapOverview=false;
  storeEntry();
  saveState();
  render({focus:true});
  toast('이 단계부터 다시 확인할 수 있어요.');
}

// Deletes everything StepNav keeps about the student in this browser: the stored record itself (not an empty copy),
// and the search text and reroute context still held in memory and in this screen's history entry.
function eraseRecords(){
  preservedProfile={};
  unreadableRecord=undefined;
  agencyInProgress=lastDiscovery=null;
  state={recordVersion:RECORD_VERSION,profile:{schoolId:currentSchool().id,interests:[]},saved:[],navigation:{},lastRoute:null,journeys:[],activeJourney:null};
  query=destinationQuery='';
  rerouting=false;
  planGoal=null;
  planRouteId=null;
  resetResultFilters();
  selectedId=view==='route'?routeId:null;
  if(localDirectory()){state.agency=[];state.watches=[];localDirectory().regional?.clear();}
  storeEntry({directoryTopic:'',directoryTerm:'',directoryOrigin:'',reviewedIds:null});
  saveState({erase:true});
  closeSheet();
  storeEntry();
  render();
  if(storageAvailable)toast('이 브라우저의 내 위치 설정과 기록을 지웠어요.');
}
function handleAction(action,button,event){
  const {id,step}=button.dataset;
  switch(action){
    case 'theme':
      setTheme(button.dataset.icon==='moon'?'dark':'light');
      break;
    case 'profile':
      populateProfile();
      openSheet('profile-dialog',button);
      break;
    case 'profile-choice':
      openProfileChoice(button);
      break;
    case 'close-profile-choice':
      closeProfileChoice();
      break;
    case 'start-guidance':
      startGuidance(id||routeId);
      break;
    case 'resume-route': {
      if(panel.hidden)setPanelCollapsed(false);
      const p=programById(id);
      if(!p)break;
      const plan=planFor(p);
      if(plan.confirmed||plan.gate||recordFor(p).routeChanged)navigate('route',id);
      else startGuidance(id);
      break;
    }
    case 'exit-agency':
      if(historyEntry()?.hasOrigin)history.back();
      else navigate('home',null,{browseCategory:'all',search:{}});
      break;
    case 'pause-guidance':
      pauseRoute(programById(routeId));
      goBack();
      break;
    case 'back':
      goBack();
      break;
    case 'reroute':
      rerouteFromCurrent();
      break;
    case 'plan-journey':
      openPlan(discoveryGoal());
      break;
    case 'open-journey':
      if(view==='plan'&&!planGoal)break;
      navigate('plan',null,{search:{planGoal:null,planRouteId:null}});
      map.fit();
      break;
    case 'select-plan-route':
      planRouteId=id;
      storeEntry();
      render();
      map.fit();
      content.querySelector(`[data-action="select-plan-route"][data-id="${id}"]`)?.focus({preventScroll:true});
      break;
    case 'plan-focus':
      planFocus=button.dataset.focus;
      if(!planGoal&&journeyValid())planGoal=activeJourney().goal;
      planRouteId=null;
      storeEntry();
      render();
      map.fit();
      content.querySelector(`[data-action="plan-focus"][data-focus="${planFocus}"]`)?.focus({preventScroll:true});
      break;
    case 'start-journey':
      if(activePlan?.routes.some(route=>route.id===id&&route.position.current)){
        planRouteId=id;
        startJourney();
      }
      break;
    case 'accept-replan': {
      const route=selectedPlanRoute();
      if(!route)break;
      state=saveJourney(state,journeySnapshot(catalog,activePlan,route,effectiveProfile()),{now:new Date().toISOString(),replaceId:activeJourney().id});
      saveState();
      render();
      toast('새 경로로 바꿨어요. 이전 단계 기록은 그대로 남아 있어요.');
      break;
    }
    case 'journey-next':
      continueJourney(id);
      break;
    case 'journey-stop':
      if(panel.hidden)setPanelCollapsed(false);
      navigate('route',id);
      break;
    case 'end-journey':
      state=removeJourney(state,id||activeJourney()?.id);
      saveState();
      render();
      toast('복합 경로를 기록에서 삭제했어요. 제도별 단계 기록은 유지돼요.');
      content.querySelector('.composite-journey [data-action], .journey-filter-tabs button')?.focus({preventScroll:true});
      break;
    case 'activate-journey':
      state=activateJourney(state,id);
      saveState();
      navigate('plan',null,{search:{planGoal:null,planRouteId:null}});
      map.fit();
      toast('이 복합 경로로 안내를 전환했어요. 다른 경로의 기록은 그대로 보관돼요.');
      break;
    case 'notice-open':openSheet('notice-dialog',button);break;
    case 'notice-close':closeSheet();break;
    case 'notice-remove':
    case 'notice-read':updateNotices(action,id);break;
    case 'notice-route':navigate('route',id);break;
    case 'route-info':
      openSheet('route-info-dialog',button);
      fillProgramHistory(programById($('program-history')?.dataset.program));
      break;
    case 'close-route-info':
    case 'close-profile':
    case 'close-about':
      closeSheet();
      break;
    case 'close-inspector': {
      const inspected=expandedStep;
      expandedStep=null;
      storeEntry();
      render();
      content.querySelector(`[data-action="expand-step"][data-step="${inspected}"], #guide-title`)?.focus();
      break;
    }
    case 'map-overview':
      mapOverview=!mapOverview;
      storeEntry();
      $('guide-itinerary').hidden=!mapOverview;
      button.setAttribute('aria-expanded',String(mapOverview));
      panelScroll.scrollTop=0;
      break;
    case 'fit-map':
      map.showOverview();
      break;
    case 'recenter':
      map.recenter();
      break;
    case 'zoom-in':
    case 'zoom-out':
      map.zoom(action==='zoom-in'?1.28:1/1.28);
      break;
    case 'toggle-panel':
      setPanelCollapsed(!panel.hidden);
      (panel.hidden?$('panel-expand'):document.querySelector('.panel-collapse')).focus();
      map.updateSize();
      break;
    case 'toggle-sheet':
      if(!suppressSheetClick||event.detail===0){
        const initial=sheetHeights[document.body.dataset.mode]||25;
        setSheetHeight(sheetPercent>initial?initial:Math.max(58,initial+12));
      }
      suppressSheetClick=false;
      break;
    case 'open-official':
      openOfficial(button);
      break;
    case 'about':
      renderAbout();
      openSheet('about-dialog',button);
      fillDataHistory();
      break;
    case 'retry-history':
      changelog=null;
      fillProgramHistory(programById($('program-history')?.dataset.program));
      fillDataHistory();
      break;
    case 'include-closed':
      includeClosed=true;
      filterExpanded=!(studentDemo&&mobileLayout());
      syncSearchState();
      focusResults();
      break;
    case 'adopt-situation': {
      const found=inferredSituation();
      if(!found)break;
      state.profile={...state.profile,...found};
      saveState();
      render();
      toast(`${profileLabel(state.profile)}을(를) 내 위치로 저장했어요. 다음 검색부터 다시 입력하지 않아도 돼요.`);
      break;
    }
    case 'reset-profile': {
      const form=$('profile-form');
      form.reset();
      delete form.dataset.legacyAge;
      form.elements.namedItem('birthDate').setCustomValidity('');
      if(studentDemo)updateDistrict(form);
      else renderMajorOptions(form.elements.namedItem('schoolId').value);
      updateProfileRows();
      updateProfileReset();
      $('profile-reset-note').hidden=!hasProfile();
      form.querySelector('[type=submit]').focus({preventScroll:true});
      break;
    }
    case 'compare-route': {
      selectedId=id;
      const fromMap=button.classList.contains('map-marker');
      syncSearchState();
      map.fit();
      const card=[...content.querySelectorAll('.program-card')].find(row=>row.dataset.program===id);
      if(fromMap)card?.scrollIntoView({block:'nearest'});
      card?.querySelector('.candidate-index')?.focus({preventScroll:true});
      break;
    }
    case 'policy-scope':
    case 'all-scopes': {
      scope=button.dataset.scope||'all';
      selectedId=null;
      showAllResults=false;
      syncSearchState();
      map.fit();
      content.querySelector(`[data-scope="${scope}"]`)?.focus({preventScroll:true});
      break;
    }
    case 'directory-topic': {
      if(view==='journeys'){
        if(panel.hidden)setPanelCollapsed(false);
        content.querySelector('directory-saved')?.filter?.(button.dataset.topic);
        break;
      }
      if(panel.hidden)setPanelCollapsed(false);
      const directoryTopic=button.getAttribute('aria-pressed')==='true'?'':button.dataset.topic;
      browseResults({browseCategory:'all',search:{query,destinationQuery,selectedId:null,rerouting:false,directoryTopic,directoryTerm:historyEntry()?.directoryTerm,directoryOrigin:historyEntry()?.directoryOrigin??historyEntry()?.directoryTopic,includeClosed}});
      focusResults();
      break;
    }
    case 'map-cluster':
      if(!hasSearch()&&view!=='journeys')browseResults({browseCategory:button.dataset.category,search:{reviewed:true}});
      map.focusCategory(button.dataset.category);
      break;
    case 'map-destination':
      if(panel.hidden)setPanelCollapsed(false);
      if(mobileLayout()&&sheetPercent<30)setSheetHeight(32);
      if(view!=='route'||routeId!==id)navigate('route',id);
      else panel.focus({preventScroll:true});
      break;
    case 'route':
      navigate('route',id);
      break;
    case 'save':
      toggleSave(id);
      break;
    case 'toggle-list': {
      const open=button.getAttribute('aria-expanded')!=='true';
      button.setAttribute('aria-expanded',String(open));
      button.textContent=open?'지도 보기':'목록 펼치기';
      storeEntry({listOpen:open});
      panelScroll.scrollTop=0;
      layoutMap();
      break;
    }
    case 'previous-programs':
    case 'next-programs':
      fitProgramList(action==='next-programs'?1:-1);
      if(button.disabled)content.querySelector('.program-card:not([hidden]) .card-title')?.focus({preventScroll:true});
      break;
    case 'more-results': {
      const firstNewIndex=content.querySelectorAll('.program-card').length;
      showAllResults=true;
      syncSearchState();
      content.querySelectorAll('.card-title')[firstNewIndex]?.focus();
      break;
    }
    case 'all-programs':
      browseResults();
      map.showOverview();
      focusResults();
      break;
    case 'browse':
    case 'browse-category':
      browseResults({browseCategory:button.dataset.category||'all',search:{reviewed:true}});
      if(button.dataset.category)map.focusCategory(button.dataset.category);
      break;
    case 'home':
      navigate('home',null,{browseCategory:'all',search:{}});
      map.showOverview();
      break;
    case 'category': {
      const nextCategory=button.dataset.category;
      if(view!=='catalog'&&!historyEntry()?.browsing)browseResults({browseCategory:nextCategory,search:{query,destinationQuery}});
      else{
        if(category!==nextCategory)storeEntry({reviewedIds:null});
        category=nextCategory;
        syncSearchState();
        panelScroll.scrollTop=0;
      }
      map.focusCategory(nextCategory);
      $('map-filters').querySelector(`[data-category="${nextCategory}"]`)?.focus({preventScroll:true});
      break;
    }
    case 'example':
      if(studentDemo)searchDestination(button.dataset.query);
      else runSearch(button.dataset.query);
      break;
    case 'show-situation': {
      const field=$('situation-search');
      const open=field.classList.toggle('is-open');
      button.setAttribute('aria-expanded',String(open));
      if(open)$('situation-query').focus();
      layoutMap();
      break;
    }
    case 'destination':
      storeEntry({scroll:panelScroll.scrollTop,listStart:Number($('program-grid')?.dataset.start||0)});
      openSheet('destination-dialog',button);
      break;
    case 'destination-group':
      showDestinationChoices(destinationGroups.find(g=>g.id===id));
      break;
    case 'destination-back':
      showDestinationGroups();
      Array.from($('destination-options').querySelectorAll('button')).find(b=>b.dataset.id===id)?.focus();
      break;
    case 'destination-reset':
      updateDestinationDraft(destinationDraft.group);
      $('destination-submit').focus({preventScroll:true});
      break;
    case 'destination-choice': {
      const {group,choices}=destinationDraft;
      const choice=group.choices[Number(button.dataset.index)-1];
      const selected=new Set(choices);
      if(!choice)selected.clear();
      else if(selected.has(choice))selected.delete(choice);
      else selected.add(choice);
      updateDestinationDraft(group,group.choices.filter(c=>selected.has(c)));
      break;
    }
    case 'close-destination':
      closeSheet();
      break;
    case 'clear-draft':
      $('destination-query').value='';
      updateDestinationDraft();
      $('destination-query').focus();
      $('destination-suggestions').hidden=true;
      break;
    case 'destination-suggestion':
      $('destination-query').value=button.dataset.value;
      $('destination-query').focus();
      $('destination-suggestions').hidden=true;
      updateDestinationDraft();
      break;
    case 'clear-search': {
      const situation=button.getAttribute('aria-controls')==='situation-query';
      const input=$(situation?'situation-query':'destination-button');
      if(situation)input.value='';
      if(!situation||query){
        storeEntry({directoryTopic:'',directoryTerm:'',directoryOrigin:'',browsing:false,reviewed:false,reviewedIds:null,listOpen:false});
        query=destinationQuery='';
        rerouting=false;
        selectedId=null;
        resetResultFilters();
        syncSearchState();
        panelScroll.scrollTop=0;
        map.showOverview();
      }
      if(situation){
        $('situation-search').classList.add('is-open');
        content.querySelector('.write-situation')?.setAttribute('aria-expanded','true');
        layoutMap();
      }
      input.focus({preventScroll:true});
      $('destination-suggestions').hidden=true;
      break;
    }
    case 'clear-filters': {
      const selectedCategory=historyEntry()?.reviewedIds?category:'all';
      resetResultFilters();
      category=selectedCategory;
      syncSearchState();
      focusResults();
      break;
    }
    case 'journey-filter':
    case 'all-journeys':
      journeyFilter=button.dataset.filter||'all';
      syncSearchState();
      content.querySelector(`[data-filter="${journeyFilter}"]`)?.focus({preventScroll:true});
      break;
    case 'agency-step': {
      if(view!=='guide'||historyEntry()?.agencyId!==id)break;
      if(panel.hidden)setPanelCollapsed(false);
      const phase=content.querySelectorAll('directory-guide .agency-phase')[Number(step)];
      if(phase){
        if(mobileLayout()&&sheetPercent<42)setSheetHeight(60);
        phase.click();
      }
      break;
    }
    case 'expand-step':
      expandStep(button);
      break;
    case 'complete-step':
      completeStep(Number(step));
      break;
    case 'undo-step':
      undoStep(Number(step));
      break;
    case 'print':
      window.print();
      break;
    case 'share': {
      const feedback=$('share-status');
      const message='주소창에서 이 경로의 주소를 복사할 수 있어요.';
      if(!navigator.clipboard){feedback.textContent=message;break;}
      navigator.clipboard.writeText(`${location.origin}${location.pathname}#/route/${encodeURIComponent(routeId)}`)
        .then(()=>{feedback.textContent='경로 링크를 복사했어요.';}).catch(()=>{feedback.textContent=message;});
      break;
    }
    case 'remove-past':
      if(studentDemo && Object.hasOwn(state.archive??{},id) && confirm('이전 공고 기록을 삭제할까요?')){
        delete state.archive[id];
        saveState();
        render();
        (content.querySelector('.past-applications summary')??content.querySelector('.records-panel summary'))?.focus();
      }
      break;
    case 'copy-notice': {
      const text=button.closest('.agenda-criteria')?.querySelector('.notice-query');
      const query=text?.textContent || noticeQuery(programById(button.dataset.id));
      const selectText=()=>{
        if(!text){
          window.prompt('기관명과 공고명을 복사해 검색하세요.',query);
          return;
        }
        window.getSelection()?.selectAllChildren(text);
        toast('선택된 검색어를 직접 복사하세요.');
      };
      if(!navigator.clipboard)selectText();
      else navigator.clipboard.writeText(query).then(()=>toast('기관명과 공고명을 복사했어요.'),selectText);
      break;
    }
    case 'calendar': {
      const data=calendar(myAgenda());
      if(!data){render();toast('내보낼 수 있는 일정이 없어요.');break;}
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([data],{type:'text/calendar;charset=utf-8'}));
      link.download='StepNav-'+todayKST()+'.ics';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),5000);
      break;
    }
    case 'reload-catalog':
      if(storageAvailable)location.reload();
      else toast('브라우저에 저장하지 못한 기록이 있어요. 나의 경로에서 먼저 내보내세요.');
      break;
    case 'review-note':
      if(studentDemo && state.notes?.[id]?.changed){
        state.notes[id].changed=false;
        saveState(); render();
        $('stage-'+id)?.focus({preventScroll:true});
      }
      break;
    case 'export':
      exportRecords();
      break;
    case 'import':
      $('import-file')?.click();
      break;
    case 'confirm-erase':
      $('erase-confirm').hidden=false;
      button.hidden=true;
      $('erase-confirm').querySelector('button').focus();
      break;
    case 'cancel-erase':
      $('erase-confirm').hidden=true;
      document.querySelector('[data-action="confirm-erase"]').hidden=false;
      document.querySelector('[data-action="confirm-erase"]').focus();
      break;
    case 'erase-data':
      eraseRecords();
      break;
  }
}

document.addEventListener('click',event=>{
  if(event.target.closest('.skip')){
    event.preventDefault();
    $('main').focus();
    return;
  }
  const button=event.target.closest('[data-action],button[data-view]');
  if(button?.dataset.action==='theme'){
    handleAction('theme',button);
    return;
  }
  if(button?.dataset.action==='reload'){
    start();
    return;
  }
  if(button&&!button.disabled&&catalog){
    if(studentDemo&&button.dataset.view)$('situation-search').classList.remove('is-open');
    if(button.dataset.view==='home')openDiscoveryTab();
    else if(button.dataset.view==='guide')openGuidanceTab();
    else if(button.dataset.view)navigate(button.dataset.view);
    else{
      if(button.tagName==='A'&&button.dataset.action!=='open-official')event.preventDefault();
      handleAction(button.dataset.action,button,event);
    }
  }
  if(!event.target.closest('#destination-keyword'))$('destination-suggestions').hidden=true;
  if(event.target===choiceDialog){
    const rect=choiceDialog.getBoundingClientRect();
    if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)closeProfileChoice();
  }
  if(activeSheet&&event.target===activeSheet){
    const rect=activeSheet.getBoundingClientRect();
    if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)closeSheet();
  }
});
document.addEventListener('cancel',event=>{
  if(event.target===choiceDialog){
    event.preventDefault();
    closeProfileChoice();
  }
  if(event.target===activeSheet){
    event.preventDefault();
    closeSheet();
  }
},true);
document.addEventListener('submit',event=>{
  if(event.target.id==='notice-form'){
    event.preventDefault();
    if(studentDemo&&catalog)updateNotices('notice-add');
    return;
  }
  if(event.target.id==='profile-choice-form'){
    event.preventDefault();
    const select=$('profile-form').elements.namedItem(choiceTrigger.dataset.field);
    const seeking=event.target.elements.namedItem('seeking');
    const intent=select.form.elements.namedItem('jobSeeking');
    if(select.value!==event.target.elements.namedItem('choice').value||seeking&&intent.checked!==seeking.checked){
      if(seeking)intent.checked=seeking.checked;
      select.value=event.target.elements.namedItem('choice').value;
      select.dispatchEvent(new Event('change',{bubbles:true}));
    }
    closeProfileChoice();
  }
  if(event.target.id==='search-form'){
    event.preventDefault();
    if(catalog)runSearch(new FormData(event.target).get('query')||'');
  }
  if(event.target.id==='destination-form'){
    event.preventDefault();
    if(!catalog)return;
    if(destinationDraft){
      chooseDestination(destinationDraft.group,destinationDraft.choices);
    }else searchDestination(new FormData(event.target).get('destination')||'');
  }
  if(event.target.id==='profile-form'){
    event.preventDefault();
    const data=new FormData(event.target);
    const schoolId=String(data.get('schoolId'));
    if(!catalog.schools.some(s=>s.id===schoolId)){
      toast('학교를 다시 선택해 주세요.');
      document.querySelector('[data-field="schoolId"]').focus();
      return;
    }
    const changedSchool=schoolId!==state.profile.schoolId;
    const birth=event.target.elements.namedItem('birthDate');
    const birthDate=formatBirthday(birth.value).replaceAll('.','-')||undefined;
    const age=birthDate?ageFromBirthDate(birthDate):Number(event.target.dataset.legacyAge);
    if(birthDate&&age==null){
      birth.setCustomValidity('생년월일을 확인해 주세요. 예) 2003.03.01');
      birth.reportValidity();
      return;
    }
    state.birthDate=birthDate;
    if(birthDate)delete preservedProfile.age;
    const jobSeeking=data.has('jobSeeking');
    if(studentDemo){
      const input=Object.fromEntries(data);
      if(guideEdition){
        if(input.residence&&input.residence===state.profile.residence){
          input.province=state.profile.province;
          input.district=state.profile.district;
        }else{
          for(const k of ['province','district','residence'])delete preservedProfile[k];
        }
      }
      state.profile=studentProfile({...input,jobSeeking,interests:[],age});
      for(const key of studentInputs)if(state.profile[key]!==''&&state.profile[key]!=null)delete preservedProfile[key];
    }else state.profile={schoolId,jobSeeking,enrollment:String(data.get('enrollment')),year:String(data.get('year')),major:String(data.get('major')),interests:[],...regionalProfile({residence:data.get('residence'),
      age,employment:data.get('employment')})};
    saveState();
    closeSheet();
    if(changedSchool){
      query=destinationQuery='';
      rerouting=false;
      resetResultFilters();
      selectedId=null;
    }
    if(changedSchool&&view==='route'){
      // Close the sheet's history entry before switching to the new school's catalog.
      window.addEventListener('popstate',()=>browseResults({browseCategory:'all',search:{}}),{once:true});
    }else{
      render();
      if(view==='home'&&content.querySelector('.welcome-screen')){
        panelScroll.scrollTop=0;
        if(mobileLayout()&&sheetPercent<42)setSheetHeight(42);
      }
    }
    if(storageAvailable)toast('내 위치를 저장했어요.');
  }
});
document.addEventListener('input',event=>{
  if(event.target.form===$('profile-form'))updateProfileReset();
  if(event.target.id==='destination-query'){updateDestinationDraft();showDestinationSuggestions();}
  if(event.target.id==='situation-query'&&event.target.hasAttribute('aria-invalid')){
    event.target.removeAttribute('aria-invalid');
    $('search-error').hidden=true;
    $('search-error').textContent='';
  }
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&event.target.closest('#destination-keyword')&&!$('destination-suggestions').hidden){
    event.preventDefault();
    $('destination-query').focus();
    $('destination-suggestions').hidden=true;
  }
  if(event.target.matches('textarea[name="query"]')&&event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&event.keyCode!==229){
    event.preventDefault();
    event.target.form.requestSubmit();
  }
});
document.addEventListener('focusin',event=>{
  if(event.target.id==='destination-query')showDestinationSuggestions();
  // WebKit focuses the dialog itself between pointerdown and click on a button.
  // Collapsing suggestions there moves the button out from under the pointer.
  else if(event.target!==$('destination-dialog')&&!event.target.closest('#destination-keyword,#destination-submit')){
    $('destination-suggestions').hidden=true;
  }
});
document.addEventListener('change',event=>{
  const target=event.target;
  if(studentDemo && target.matches('[data-stage],[data-doc]')){
    const box=target.closest('.agenda-item');
    const id=box.dataset.program,p=programById(id);
    if(!p||!state.saved.includes(id))return;
    state.notes??={};
    const note=noteFor(p,state.notes[id]);
    if(target.hasAttribute('data-stage')){
      note.stage=target.value;
      if(journeyFilter!=='all'){
        journeyFilter=['applied','result'].includes(note.stage)?'after':'before';
        storeEntry();
      }
    }else{
      note.checks=[...box.querySelectorAll('[data-doc]:checked')].map(el=>Number(el.dataset.doc));
    }
    state.notes[id]=noteFor(p,note);
    saveState();
    if(target.hasAttribute('data-stage')){
      const open=[...box.querySelectorAll('details')].map(el=>el.open);
      render();
      const field=$('stage-'+id);
      field?.closest('.agenda-item').querySelectorAll('details').forEach((el,i)=>el.open=open[i]);
      field?.focus();
    }else{
      box.querySelector('.agenda-checks summary span').textContent=note.checks.length+' / '+box.querySelectorAll('[data-doc]').length;
      box.querySelector('.agenda-todo').textContent=myAgenda().find(row=>row.program.id===id).todo;
    }
    return;
  }
  if(studentDemo&&target.name==='province'){
    target.form.elements.namedItem('district').value='';
    updateDistrict(target.form);
  }
  if(target.name==='schoolId')renderMajorOptions(target.value);
  if(target.matches('#profile-form select')){
    updateProfileRows();
    updateProfileReset();
  }
  if(['only-matched','include-closed','due-soon'].includes(target.id)){
    if(target.id==='only-matched')onlyMatched=target.checked;
    else if(target.id==='due-soon'){
      dueSoon=target.checked;
      if(dueSoon)includeClosed=false;
    }else{
      includeClosed=target.checked;
      if(includeClosed)dueSoon=false;
    }
    filterExpanded=true;
    syncSearchState();
    $(target.id)?.focus({preventScroll:true});
  }
  if(target.id==='import-file'){
    importRecords(target.files[0]);
    target.value='';
  }
  if(target.id==='theme-setting')setTheme(target.value);
});
document.addEventListener('toggle',event=>{
  if(studentDemo&&event.target.isConnected&&event.target.matches('.advanced-filters, .coverage-note'))fitProgramList();
  if(event.target.isConnected&&event.target.matches('.advanced-filters')){
    filterExpanded=event.target.open;
    storeEntry();
  }
},true);

if('scrollRestoration' in history)history.scrollRestoration='manual';
window.addEventListener('popstate',onHistoryChange);
window.addEventListener('hashchange',onHistoryChange);
themeMedia?.addEventListener?.('change',syncTheme);
fillIcons();
syncTheme();
const retiredHere=()=>catalog.programs.filter(p=>p.retired&&here(p)).length;
function renderAbout(){
  const setting=document.documentElement.dataset.theme||'';
  $('about-content').innerHTML=`<section class="about-section">
      <h3>화면 모드</h3>
      <label class="theme-setting"><span>테마</span><select id="theme-setting"><option value="" ${!setting?'selected':''}>기기 설정 따르기</option><option value="light" ${setting==='light'?'selected':''}>라이트</option><option value="dark" ${setting==='dark'?'selected':''}>다크</option></select></label>
    </section><section class="about-section"><h3>정책 탐색과 신청</h3>
      <p>StepNav는 학교·정부기관과 별도로 운영하는 독립 정책 안내 서비스예요.</p>
      <p>교내·지역·전국 정책을 찾고 공개된 조건을 비교할 수 있어요. 신청, 접수 확인과 선발 결과 확인은 담당 기관의 공식 서비스에서 진행해 주세요.</p>
      <p>제도별 신청 정보에서 공식 자료와 확인일을 볼 수 있어요. 복지 지도는 신청 순서를 표현하는 가상 지도예요.</p>
    </section><section class="about-section"><h3>데이터 출처와 변경 이력</h3>
      <dl class="facts-list"><div><dt>데이터 버전</dt><dd>${esc(catalog.dataVersion)}</dd></div><div><dt>최종 갱신</dt><dd><span id="data-published">${esc(catalog.updatedAt)}</span>${sourceFreshness(catalog.updatedAt,new Date()).stale?` <span class="status-text check">· ${sourceFreshness(catalog.updatedAt,new Date()).days}일 경과</span>`:''}</dd></div><div><dt>수록 제도</dt><dd>${currentPrograms().length}개${retiredHere()?` · 공식 안내가 끝난 ${retiredHere()}개 제외`:''}</dd></div></dl>
      <p>제도 정보는 학교·기관 공식 안내를 확인해 정리했어요. 새 공식 공지는 검토를 거친 뒤에만 반영하고, 확인되지 않은 항목은 ‘공식 안내에서 확인’으로 남겨요. 확인일로부터 ${STALE_AFTER_DAYS}일이 지난 제도는 ‘확인 후 경과’로 표시해요.</p>
      <div id="data-history" class="data-history" aria-busy="true" aria-live="polite"><p class="subtle-copy">변경 이력 불러오는 중</p></div>
    </section><section class="about-section"><h3>개인정보와 이용 기록</h3>
      <p>내 상황, 저장한 경로, 진행 기록은 현재 브라우저에 보관돼요. 이름이나 학번을 입력할 필요는 없어요.</p>
      <p>내 상황과 검색어는 서버로 보내지 않고 이 기기에서 처리해요. 페이지 접속 시 호스팅 서버에 IP 주소와 요청 정보가 전달돼요. 공식 페이지로 이동하면 해당 기관의 개인정보 처리방침이 적용돼요.</p>
      <button class="button subtle danger-text" data-action="confirm-erase">내 기록 지우기</button>
      <div id="erase-confirm" class="erase-confirm" hidden><p>내 상황과 저장한 경로, 단계 확인 기록을 모두 지울까요?</p><div><button class="button subtle" data-action="cancel-erase">취소</button><button class="button danger" data-action="erase-data">기록 지우기</button></div></div>
    </section>`;
  localDirectory()?.regional?.about($('about-content'));
}

function showLoading(){
  content.setAttribute('aria-busy','true');
  content.innerHTML='<section class="loading-state" role="status"><span class="spinner" aria-hidden="true"></span><h1>학교 제도 불러오는 중</h1></section>';
}
// AbortSignal.timeout is missing in older mobile browsers; a request must still give up and fall back instead of hanging.
function timeoutSignal(ms){
  if(typeof AbortSignal!=='undefined'&&AbortSignal.timeout)return AbortSignal.timeout(ms);
  const controller=new AbortController();
  setTimeout(()=>controller.abort(),ms);
  return controller.signal;
}
async function fetchCatalog(url){
  const response=await fetch(url,{signal:timeoutSignal(4000)});
  if(!response.ok)throw new Error('Catalog unavailable');
  const data=await response.json();
  const localReview=data?.dataset==='staging'&&location.hostname==='127.0.0.1'&&response.headers.get('X-StepNav-Review')==='1';
  if(data?.dataset!=='operational'&&!localReview)throw new Error('Catalog is unavailable for this environment');
  const checked=assertCatalog(data);
  if(localDirectory()?.regional)return {...checked,programs:[]};
  if(!studentDemo)return checked;
  // Display-only names. Keep the release, welfare fields and version untouched.
  return {...checked,programs:checked.programs.map(p=>p.title==='장학생'&&p.publisher!=='Unknown'?
    {...p,title:p.publisher+' '+p.title}:p)};
}
// Change history is loaded on demand (about and route information) and validated like the catalog.
// A failure is shown as such; the rest of the service keeps working.
let changelog=null;
async function loadChangelog(){
  if(changelog&&!changelog.error)return changelog;
  const urls=document.body.dataset.offline==='true'?['./data/catalog-changelog.json']:['/api/changelog','./data/catalog-changelog.json'];
  for(const url of urls){
    try{
      const response=await fetch(url,{signal:timeoutSignal(4000)});
      if(!response.ok)continue;
      const log=assertChangelog(await response.json());
      if(log.entries.at(-1)?.dataVersion!==catalog.dataVersion)continue;
      return changelog={log};
    }catch{}
  }
  return changelog={error:true};
}
const historyError='<p class="inline-feedback history-error" role="status">변경 이력을 불러오지 못했어요. 자료 확인일과 공식 출처는 위에서 확인할 수 있어요. <button class="text-button" data-action="retry-history">다시 시도</button></p>';
async function fillDataHistory(){
  const box=$('data-history');
  if(!box)return;
  const {log,error}=await loadChangelog();
  if(!box.isConnected)return;
  box.setAttribute('aria-busy','false');
  if(error){box.innerHTML=historyError;return;}
  // Phase 8: the last data update is shown with its time when the publication recorded one (Korean time), else as a date.
  const published=lastPublication(log), stamp=$('data-published');
  if(stamp&&published?.at)stamp.textContent=`${formatPublication(published)} (한국 시간)`;
  box.innerHTML=`<ol class="history-list">${[...log.entries].reverse().map(e=>`<li><div><strong>${esc(formatPublication({date:e.recordedAt,at:e.publishedAt??null}))}</strong><span class="history-version">${esc(e.dataVersion)}</span></div><p>${esc(describeEntry(e))}</p><small>${esc(e.basis)}</small></li>`).join('')}</ol>`;
}
async function fillProgramHistory(p){
  const box=$('program-history');
  if(!p||!box||box.dataset.program!==p.id)return;
  const {log,error}=await loadChangelog();
  if(!box.isConnected||box.dataset.program!==p.id)return;
  box.setAttribute('aria-busy','false');
  if(error){box.innerHTML=historyError;return;}
  const rows=programHistory(log,p.id);
  box.innerHTML=rows.length?`<ol class="history-list">${rows.map(r=>`<li><div><strong>${esc(r.date)}</strong><span class="history-version">${esc(r.dataVersion)}</span></div><p>${esc(r.label)}</p>${r.note?`<small>검토 메모 · ${esc(r.note)}</small>`:`<small>${esc(r.basis)}</small>`}</li>`).join('')}</ol>`:'<p class="subtle-copy">기록된 변경이 없어요.</p>';
}
async function refreshPublishedCatalog(){
  if(catalog?.dataset==='staging')return;
  if(!catalog||activeSheet||Date.now()-lastCatalogCheck<30_000)return;
  lastCatalogCheck=Date.now();
  try{
    if(studentDemo){
      // A static build trusts only its own approved data version. Don't replace a form mid-edit.
      const res=await fetch('/api/health',{cache:'no-store',signal:timeoutSignal(4000)});
      if(!res.ok)return;
      const health=await res.json();
      if(health.service!=='stepnav'||health.dataset!=='public-demo'||health.demo!==true||
        health.status!=='ok'||!/^\d{4}-\d{2}-\d{2}\.[a-f0-9]{12}$/.test(health.dataVersion))return;
      if(health.dataVersion!==catalog.dataVersion){
        if(activeSheet||$('catalog-refresh'))return;
        const prompt=document.createElement('div');
        prompt.id='catalog-refresh';
        prompt.className='data-notice';
        prompt.setAttribute('role','status');
        prompt.innerHTML='새 자료가 있어요. <button class="text-button" data-action="reload-catalog">새로고침</button>';
        $('data-mode').after(prompt);
        layoutMap();
        return;
      }
      $('catalog-refresh')?.remove();
      if(document.body.dataset.offline!=='true')return;
    }
    const next=await fetchCatalog('/api/catalog');
    if(activeSheet)return;
    // The server answered again: leave the bundled-data mode even when the catalog itself is unchanged.
    if(document.body.dataset.offline==='true'){
      document.body.dataset.offline='false';
      $('data-mode').hidden=true;
      changelog=null;
      layoutMap();
    }
    if(next.dataVersion===catalog.dataVersion)return;
    // Phase 8: a newly published catalog replaces the one on screen. Saved routes, confirmed steps and journeys are
    // carried over (restoreNavigation keeps every confirmed step and marks only routes whose steps changed), and the
    // current search or route is worked out again from the new data.
    const school=state.profile.schoolId, here=p=>programInSchool(p,school)&&!p.retired;
    const diff=diffCatalogs({programs:catalog.programs.filter(here)},{programs:next.programs.filter(p=>programInSchool(p,school))});
    const revised=restoreNavigation(next,{...state,recordVersion:RECORD_VERSION});
    const journeys=restoreJourneys(next,{journeys:state.journeys,activeJourney:state.activeJourney});
    catalog=next;
    changelog=null;
    state={...state,...revised,...journeys};
    if(studentDemo)state.notes=restoreNotes(catalog,state.saved,state.notes);
    document.body.dataset.offline='false';
    $('data-mode').hidden=true;
    if(Object.values(state.navigation).some(record=>record.routeChanged))saveState();
    render();
    toast(catalogUpdateMessage(diff));
  }catch{}
}
function catalogUpdateMessage(diff){
  const added=diff.added.filter(p=>!programById(p.id)?.retired), ended=diff.retired.length+diff.removed.length;
  const revised=diff.changed.filter(p=>p.fields.some(f=>f!=='checkedAt')&&!diff.retired.some(r=>r.id===p.id)).length;
  const parts=[added.length===1?`새 제도 ‘${added[0].title}’`:added.length?`새 제도 ${added.length}개`:'',revised?`변경 ${revised}개`:'',ended?`안내 종료 ${ended}개`:''].filter(Boolean);
  return parts.length?`제도 정보가 갱신됐어요 · ${parts.join(' · ')}`:'제도 확인일이 갱신됐어요.';
}
// A tab that stays open still picks up new publications: the published version is checked every few minutes while
// the page is visible (and, as before, whenever the page regains focus).
const CATALOG_POLL_MS=5*60_000;
setInterval(()=>{if(!document.hidden)refreshPublishedCatalog();},CATALOG_POLL_MS);
// Back online: retry a failed first load, or check whether the server and its catalog are reachable again.
window.addEventListener('online',()=>{
  if(!catalog)start();
  else{lastCatalogCheck=0;refreshPublishedCatalog();}
});
let starting=false;
async function start(){
  if(starting)return;
  starting=true;
  try{await loadService();}
  finally{starting=false;}
}
async function loadService(){
  showLoading();
  $('data-mode').hidden=true;
  let backend=false;
  try{
    catalog=await fetchCatalog('/api/catalog');
    backend=true;
  }catch{
    try{
      catalog=await fetchCatalog('./data/catalog.json');
    }catch{
      content.innerHTML=`<div class="page-frame missing-route">${empty('학교 제도를 불러오지 못했어요','인터넷 연결을 확인한 뒤 다시 시도해 주세요.','다시 불러오기','reload','h1')}</div>`;
      content.setAttribute('aria-busy','false');
      return;
    }
  }
  if(catalog.dataset==='staging')state=readLocalState(catalogStorageKey());
  if(!catalog.schools.some(s=>s.id===state.profile.schoolId))state.profile.schoolId=catalog.schools[0].id;
  const needsMigration=state.recordVersion!==RECORD_VERSION;
  const legacyJourneyOnly=Boolean(state.journey)&&!Array.isArray(state.journeys);
  state=normalizedState(state);
  baseline=structuredClone(state);
  prepareWriter();
  if(localDirectory())localDirectory().connect({
    icon,scrollToStep:()=>{panelScroll.scrollTop=0;},profile:()=>state.profile, hasReviewed:()=>myAgenda().length>0, map:showTopicMap,guideMap:showAgencyRoute,
    browseTopic:id=>{
      browseResults({browseCategory:'all',search:{directoryTopic:id,directoryTerm:'',query:'',destinationQuery:''}});
      focusResults();
    },
    find:title=>{
      browseResults({browseCategory:'all',search:{query:'',destinationQuery:title,selectedId:null,rerouting:false,directoryTopic:'',includeClosed:false}});
      focusResults();
    },
    guide:(id,agencyStep='')=>{
      agencyInProgress=id;
      navigate('guide',null,{search:{agencyId:id,agencyStep}});
    },
    list:()=>state.agency||[], set:records=>{state.agency=records;return saveState();},
    watches:()=>state.watches||[], watch:records=>{state.watches=records;return saveState();},
    journeys:()=>navigate('journeys'),
    reveal:item=>{
      if(!guideEdition&&mobileLayout()&&sheetPercent<60)setSheetHeight(60);
      item.scrollIntoView({block:'start',behavior:'instant'});
    },
    toast, render:()=>{if(!activeSheet)render();},
    canRefresh:()=>!activeSheet&&['home','catalog','guide','journeys'].includes(view)&&
      !document.activeElement?.matches('input,textarea,select,[contenteditable]')
  });
  if(studentDemo){
    setupStudentForm($('profile-form'));
    if(localDirectory())localDirectory().setupProfile($('profile-form'));
  }
  else {
    $('profile-form').elements.namedItem('schoolId').innerHTML=catalog.schools.map(s=>`<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
    for (const [field,values] of [['residence',REGION_OPTIONS],['employment',EMPLOYMENT_OPTIONS]]) {
      $('profile-form').elements.namedItem(field).innerHTML=[['','선택 안 함'],...values].map(([id,label])=>
        `<option value="${esc(id)}">${esc(label)}</option>`).join('');
    }
    const majors=currentSchool().profileFields?.major?.options ?? [];
    if(!majors.some(([value])=>value===state.profile.major))state.profile.major='';
  }
  if((needsMigration||Object.values(state.navigation).some(record=>record.routeChanged))&&Object.keys(state.navigation).length||legacyJourneyOnly)saveState();
  document.body.dataset.offline=String(!backend);
  $('data-mode').hidden=backend;
  if(catalog.dataset==='staging'){
    $('data-mode').textContent='출시 검토판 · 운영 발행 승인 대기';
    $('data-mode').hidden=false;
  }
  $('map-filters').innerHTML=filters();
  $('departure-button').disabled=false;
  $('destination-button').disabled=false;
  for(const form of [$('destination-form'),$('search-form')]){
    for(const control of form.elements)control.disabled=false;
  }
  content.setAttribute('aria-busy','false');
  const restored=historyEntry();
  if(state.agency?.some(r=>r.id===restored?.agencyInProgress)){
    agencyInProgress=restored.agencyInProgress;
    if(restored.hash==='#/guide')lastDiscovery=restored.lastDiscovery;
  }
  readHash();
  if(selectedProgram())map.fit();
}
start();
