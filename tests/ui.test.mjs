// DOM interaction tests; these do not claim browser layout/screenshot coverage.
import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM,VirtualConsole} from 'jsdom';
import {readFileSync} from 'node:fs';
import * as engine from '../lib/engine.js';
import * as navigation from '../lib/navigation.js';
import * as router from '../lib/welfare-router.js';
import {assertCatalog} from '../lib/catalog.js';
import * as changelogLib from '../lib/changelog.js';
const fixedNow = new Date('2026-12-03T01:00:00+09:00');
const catalog=JSON.parse(readFileSync(new URL('../data/catalog.json',import.meta.url)));
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const mapCode=readFileSync(new URL('../lib/welfare-map.js',import.meta.url),'utf8').replace('export function','function');
const code=readFileSync(new URL('../app.js',import.meta.url),'utf8').replace(/^import .*?;\n/gm,'');
async function setup(seed,hash='home',failApi=false,data=catalog){
  const errors=[];
  const vc=new VirtualConsole();
  vc.on('jsdomError',error=>errors.push(error));
  const dom=new JSDOM(html,{url:`https://stepnav.test/#/${hash}`,runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:vc});
  const w=dom.window;
  let time=+fixedNow;
  const NativeDate=w.Date;
  w.Date=class extends NativeDate {
    constructor(...args){super(...(args.length?args:[time]));}
    static now(){return time;}
  };
  Object.assign(w,engine,navigation,router,changelogLib,{assertCatalog});
  w.fetch=async url=>{
    if(failApi&&url==='/api/catalog')throw Error('API unavailable');
    return {ok:true,json:async()=>data};
  };
  w.__scrollCalls=[];
  w.scrollTo=options=>w.__scrollCalls.push(options);
  w.HTMLElement.prototype.scrollIntoView=()=>{};
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;};
  w.print=()=>{};
  if(seed)w.localStorage.setItem('stepnav-v2',JSON.stringify(seed));
  w.HTMLElement.prototype.getBoundingClientRect=function(){
    const size=this.id==='main'?{width:400,height:750}:{width:1400,height:850};
    return {...size,top:0,left:0,bottom:size.height,right:size.width};
  };
  w.eval(mapCode+'\n'+code);
  await tick();
  return {dom,w,doc:w.document,errors,setNow:value=>{time=+new Date(value);},close:()=>dom.window.close()};
}
const tick=()=>new Promise(resolve=>setTimeout(resolve,15));
function click(t,selector){const el=t.doc.querySelector(selector);assert(el,`missing ${selector}`);el.click();return el;}
function submitProfile(t,values){click(t,'[data-action="profile"]');const f=t.doc.getElementById('profile-form');for(const[k,v]of Object.entries(values)){if(k==='interests'){f.querySelectorAll('[name="interests"]').forEach(n=>n.checked=v.includes(n.value));}else f.elements.namedItem(k).value=v;}f.dispatchEvent(new t.w.Event('submit',{bubbles:true,cancelable:true}));}
test('first visit asks for a situation before showing destinations',async()=>{const t=await setup();try{assert(t.doc.querySelector('.welcome-screen'));assert.equal(t.doc.querySelectorAll('.program-card').length,0);assert(t.doc.querySelector('textarea[name="query"]'));assert.equal(t.doc.querySelector('.welcome-screen h1').textContent,'길찾기');assert.equal(t.doc.querySelector('#search-form button[type="submit"]').getAttribute('aria-label'),'상황 검색');assert.equal(t.doc.querySelectorAll('.query-examples button').length,3);assert.equal(t.errors.length,0);}finally{t.close();}});
test('profile modal saves local settings and updates departure',async()=>{const t=await setup();try{submitProfile(t,{enrollment:'leave',year:'2',interests:['wellness']});assert.equal(t.doc.getElementById('profile-dialog').open,false);assert(t.doc.getElementById('profile-summary').textContent.includes('휴학'));const record=JSON.parse(t.w.localStorage.getItem('stepnav-v2'));assert.equal(record.profile.enrollment,'leave');assert.deepEqual(record.profile.interests,['wellness']);}finally{t.close();}});
test('a scholarship situation search does not match all students indiscriminately',async()=>{const t=await setup();try{const f=t.doc.getElementById('search-form');f.elements.namedItem('query').value='2학년 재학생 장학금';f.dispatchEvent(new t.w.Event('submit',{bubbles:true,cancelable:true}));const cards=[...t.doc.querySelectorAll('.program-card')];assert(cards.length>=2);assert(cards.every(c=>c.querySelector('.category-name').textContent==='장학·생활비'));assert(t.doc.querySelector('.analysis-note').textContent.includes('2학년'));}finally{t.close();}});
test('saving a destination updates bookmark state and persists',async()=>{const t=await setup(null,'catalog');try{click(t,'[data-action="save"][data-id="j-point"]');assert.equal(t.doc.getElementById('saved-count').textContent,'1');assert.equal(t.doc.querySelector('[data-action="save"][data-id="j-point"]').getAttribute('aria-pressed'),'true');assert.deepEqual(JSON.parse(t.w.localStorage.getItem('stepnav-v2')).saved,['j-point']);}finally{t.close();}});
test('route has origin, three stops and official destination',async()=>{const t=await setup(null,'route/personal-counseling');try{assert.equal(t.doc.querySelectorAll('.navigation-step').length,3);assert(t.doc.querySelector('.trip-origin'));assert(t.doc.querySelector('.application-shortcut').href.startsWith('https://'));assert(t.doc.querySelector('.trip-route-list').textContent.includes('이용 안내'));assert(t.doc.querySelector('[data-action="start-guidance"]'));assert.equal(t.errors.length,0);}finally{t.close();}});
test('completing a stop moves current guidance and auto saves',async()=>{const t=await setup({profile:{schoolId:'jbnu',enrollment:'leave',interests:[]}},'route/personal-counseling');try{click(t,'[data-action="start-guidance"]');click(t,'[data-action="complete-step"][data-step="0"]');assert(t.doc.querySelector('.guide-step[aria-current="step"] .guide-step-title').textContent.includes('상담 신청'));const s=JSON.parse(t.w.localStorage.getItem('stepnav-v2'));assert.deepEqual(s.progress['personal-counseling'],[0]);assert(s.saved.includes('personal-counseling'));}finally{t.close();}});
test('all stops can complete, and completion is distinct from official acceptance',async()=>{const t=await setup({profile:{schoolId:'jbnu',enrollment:'leave',interests:[]}},'route/personal-counseling');try{click(t,'[data-action="start-guidance"]');for(const i of[0,1,2])click(t,`[data-action="complete-step"][data-step="${i}"]`);assert(t.doc.querySelector('.completion-panel').textContent.includes('실제 신청'));assert.equal(t.doc.querySelectorAll('.arrival-itinerary .navigation-step.done').length,3);}finally{t.close();}});
test('undoing a stop clears later completion to preserve route order',async()=>{const t=await setup({profile:{schoolId:'jbnu',enrollment:'leave',interests:[]},saved:['personal-counseling'],progress:{'personal-counseling':[0,1,2]}},'route/personal-counseling');try{click(t,'[data-action="expand-step"][data-step="1"]');click(t,'[data-action="undo-step"][data-step="1"]');assert.deepEqual(JSON.parse(t.w.localStorage.getItem('stepnav-v2')).progress['personal-counseling'],[0]);}finally{t.close();}});
test('ineligible medical profile shows conflict and blocks completion',async()=>{const t=await setup({profile:{schoolId:'jbnu',enrollment:'leave',interests:[]}},'route/medical-aid');try{assert(t.doc.querySelector('.conflict').textContent.includes('휴학'));assert(t.doc.querySelector('[data-action="start-guidance"]').disabled);assert.equal(t.doc.querySelector('.guidance-stage'),null);}finally{t.close();}});
test('records and next stop survive a fresh page',async()=>{const t=await setup({profile:{schoolId:'jbnu',enrollment:'leave',interests:[]},saved:['personal-counseling'],progress:{'personal-counseling':[0]},lastRoute:'personal-counseling'});try{assert(t.doc.querySelector('.resume-banner'));click(t,'.resume-banner [data-action="resume-route"]');await tick();assert(t.doc.querySelector('.guide-step[aria-current="step"] .guide-step-title').textContent.includes('상담 신청'));}finally{t.close();}});
test('journeys show saved routes and completed step counts',async()=>{const t=await setup({profile:{schoolId:'jbnu',interests:[]},saved:['personal-counseling'],progress:{'personal-counseling':[0]}},'journeys');try{assert.equal(t.doc.querySelectorAll('.journey-card').length,1);assert(t.doc.querySelector('.route-progress-copy').textContent.includes('1 / 3'));}finally{t.close();}});
test('empty searches provide a working reset',async()=>{const t=await setup();try{const f=t.doc.getElementById('search-form');f.elements.namedItem('query').value='zzzxxyy112233';f.dispatchEvent(new t.w.Event('submit',{bubbles:true,cancelable:true}));assert.equal(t.doc.querySelectorAll('.program-card').length,0);click(t,'[data-action="clear-search"]');assert(t.doc.querySelector('.welcome-screen'));assert.equal(t.doc.activeElement.id,'situation-query');}finally{t.close();}});
test('a search cannot inject markup',async()=>{const t=await setup();try{const f=t.doc.getElementById('search-form');f.elements.namedItem('query').value='<img src=x onerror=alert(1)>';f.dispatchEvent(new t.w.Event('submit',{bubbles:true,cancelable:true}));assert.equal(t.doc.querySelectorAll('img').length,0);}finally{t.close();}});
test('server failure preserves core experience with clearly labeled bundled data',async()=>{const t=await setup(null,'home',true);try{assert(t.doc.querySelector('.welcome-screen'));click(t,'[data-action="browse"]');await tick();assert.equal(t.doc.querySelectorAll('.program-card').length,engine.recommend(catalog,{now:fixedNow}).length);assert(t.doc.getElementById('data-mode').textContent.includes('기본 데이터'));}finally{t.close();}});
test('missing route has a recoverable empty state',async()=>{const t=await setup(null,'route/no-such-route');try{assert(t.doc.querySelector('.empty-state').textContent.includes('찾을 수'));assert(t.doc.querySelector('[data-action="browse"]'));}finally{t.close();}});

test('adding school data populates school and major selectors without screen changes',async()=>{const second={id:'sample',name:'테스트대학교',shortName:'테스트대',logoText:'T',profileFields:{major:{label:'학과 구분',options:[['','선택 안 함'],['design','디자인학과']]}}};const data={...catalog,schools:[...catalog.schools,second],programs:[...catalog.programs,{...catalog.programs[0],id:'sample-program',schoolId:'sample',rules:[]}]};const t=await setup({profile:{schoolId:'sample',enrollment:'enrolled',interests:[]}},'home',false,data);try{assert.equal(t.doc.getElementById('school-name').textContent,'테스트대학교');assert.equal(t.doc.querySelectorAll('.program-card').length,1);click(t,'[data-action="profile"]');assert.equal(t.doc.querySelectorAll('[name="schoolId"] option').length,2);assert(t.doc.querySelector('[name="major"]').textContent.includes('디자인학과'));}finally{t.close();}});

test('selecting a result opens its route in the map panel and Back restores the list',{timeout:3000},async()=>{
  const t=await setup(null,'catalog');
  try{
    const background=t.doc.getElementById('map-background').firstElementChild;
    click(t,'.card-title[data-id="personal-counseling"]');
    assert.match(t.doc.querySelector('.route-header').textContent,/개인상담/);
    assert.equal(t.doc.querySelector('.chosen-destination').dataset.id,'personal-counseling');
    assert.equal(t.doc.querySelectorAll('.primary-route[data-step]').length,3);
    assert.equal(t.doc.querySelectorAll('.primary-route[data-arrival]').length,1);
    assert(t.doc.querySelector('.alternative-route'));
    assert.equal(t.doc.getElementById('map-background').firstElementChild,background);
    const popped = new Promise(resolve => t.w.addEventListener('popstate', resolve, {once:true}));
    click(t,'[data-action="back"]');
    await popped;
    assert(t.doc.querySelector('.program-card.selected[data-program="personal-counseling"]'));
  }finally{t.close();}
});
test('supporting destination details are collapsed while the current action stays visible',async()=>{const t=await setup(null,'route/j-point');try{const panels=[...t.doc.querySelectorAll('details.info-panel')];assert.equal(panels.length,3);assert(panels.every(p=>!p.open));assert(t.doc.querySelector('[data-action="start-guidance"]'));assert.equal(t.doc.querySelectorAll('.eyebrow').length,0);}finally{t.close();}});

test('clicking non-control content does not navigate or mark the body as a menu',async()=>{const t=await setup(null,'route/personal-counseling');try{t.doc.querySelector('.route-header p').click();await tick();assert(t.w.location.hash.includes('/route/personal-counseling'));assert.equal(t.doc.body.getAttribute('aria-current'),null);}finally{t.close();}});

test('guidance starts explicitly, saves the route and survives refresh',async()=>{const t=await setup(null,'route/personal-counseling');let saved;try{assert(t.doc.querySelector('.trip-plan'));assert.equal(t.doc.querySelector('.guidance-stage'),null);click(t,'[data-action="start-guidance"]');assert(t.doc.querySelector('.guidance-stage'));assert.equal(t.doc.body.dataset.guiding,'true');saved=JSON.parse(t.w.localStorage.getItem('stepnav-v2'));assert(saved.started.includes('personal-counseling'));assert(saved.saved.includes('personal-counseling'));}finally{t.close();}const fresh=await setup(saved,'route/personal-counseling');try{assert(fresh.doc.querySelector('.guidance-stage'));assert(fresh.doc.querySelector('.guide-current').textContent.includes('3'));}finally{fresh.close();}});
test('confirming a stage moves the location, active waypoint and remaining count together',async()=>{const t=await setup(null,'route/personal-counseling');try{click(t,'[data-action="start-guidance"]');assert.equal(t.doc.querySelector('.nav-location').dataset.position,'0');click(t,'[data-action="complete-step"][data-step="0"]');assert.equal(t.doc.querySelector('.nav-location').dataset.position,'1');assert(t.doc.querySelector('.guide-current h1').textContent.includes('상담 신청'));assert(t.doc.querySelector('.guide-remaining').textContent.startsWith('2'));assert.equal(t.doc.querySelectorAll('.nav-waypoint.passed').length,1);}finally{t.close();}});
test('opening the official page makes confirmation the next primary action without completing anything',async()=>{const t=await setup(null,'route/personal-counseling');try{click(t,'[data-action="start-guidance"]');const a=t.doc.querySelector('[data-action="open-official"]');a.addEventListener('click',e=>e.preventDefault());a.click();await tick();assert(t.doc.querySelector('[data-action="complete-step"]').classList.contains('primary'));assert.equal(t.doc.querySelector('.nav-location').dataset.position,'0');const record=JSON.parse(t.w.localStorage.getItem('stepnav-v2'));assert.deepEqual(record.progress['personal-counseling']||[],[]);}finally{t.close();}});
test('inspecting a future stop cannot skip the current action',async()=>{const t=await setup(null,'route/personal-counseling');try{click(t,'[data-action="start-guidance"]');click(t,'.nav-waypoint[data-step="2"]');assert(t.doc.querySelector('.stop-inspector').textContent.includes('3번째'));assert.equal(t.doc.querySelector('[data-action="complete-step"]').dataset.step,'0');assert.equal(t.doc.querySelector('.nav-location').dataset.position,'0');click(t,'[data-action="close-inspector"]');assert.equal(t.doc.querySelector('.stop-inspector'),null);}finally{t.close();}});
test('route overview and recenter have distinct camera states',async()=>{const t=await setup(null,'route/personal-counseling');try{click(t,'[data-action="start-guidance"]');click(t,'[data-action="recenter"]');const focused=t.doc.querySelector('.nav-camera').getAttribute('transform');click(t,'[data-action="map-overview"]');assert.notEqual(t.doc.querySelector('.nav-camera').getAttribute('transform'),focused);assert.equal(t.doc.querySelector('[data-action="map-overview"]').getAttribute('aria-pressed'),'true');click(t,'[data-action="recenter"]');assert.equal(t.doc.querySelector('.nav-camera').getAttribute('transform'),focused);}finally{t.close();}});
test('conditions stay on demand and close without losing guidance progress',async()=>{const t=await setup(null,'route/personal-counseling');try{click(t,'[data-action="start-guidance"]');click(t,'[data-action="route-info"]');assert(t.doc.getElementById('route-info-dialog').open);click(t,'[data-action="close-route-info"]');assert.equal(t.doc.getElementById('route-info-dialog').open,false);assert(t.doc.querySelector('.guidance-stage'));}finally{t.close();}});


test('a written situation shows three ranked options with reasons and keeps the context when expanded',async()=>{const t=await setup();try{const f=t.doc.getElementById('search-form');f.elements.namedItem('query').value='2학년 재학생 장학금';f.dispatchEvent(new t.w.Event('submit',{bubbles:true,cancelable:true}));const expected=engine.recommend(catalog,{profile:{schoolId:'jbnu',interests:[]},query:'2학년 재학생 장학금',now:fixedNow});assert.equal(t.doc.querySelectorAll('.program-card').length,3);assert.deepEqual([...t.doc.querySelectorAll('.program-card')].map(c=>c.dataset.program),expected.slice(0,3).map(p=>p.id));assert.equal(t.doc.querySelectorAll('.match-reason').length,3);assert(t.doc.querySelector('.situation-chips').textContent.includes('2학년'));assert.equal(t.doc.activeElement.className,'results-heading');assert.equal(t.doc.querySelector('.advanced-filters').open,false);click(t,'[data-action="more-results"]');assert.equal(t.doc.querySelectorAll('.program-card').length,expected.length);assert.equal(t.doc.getElementById('situation-query').value,'2학년 재학생 장학금');assert.equal(t.doc.querySelector('[data-action="more-results"]'),null);}finally{t.close();}});
test('browsing all destinations remains available without providing a profile',async()=>{const t=await setup();try{click(t,'[data-action="browse"]');await tick();assert.equal(t.doc.querySelectorAll('.program-card').length,engine.recommend(catalog,{now:fixedNow}).length);assert.equal(t.doc.querySelectorAll('.map-destination').length,catalog.programs.length);assert.equal(t.doc.querySelector('.advanced-filters').open,false);assert(t.doc.querySelector('.card-title'));}finally{t.close();}});
test('every planning step and its detail have the corresponding official shortcut',async()=>{const t=await setup(null,'route/personal-counseling');try{const p=catalog.programs.find(p=>p.id==='personal-counseling');const links=[...t.doc.querySelectorAll('.trip-route-list .step-shortcut')];assert.deepEqual(links.map(a=>a.href),p.steps.map(s=>s.url));assert(links.every(a=>a.target==='_blank'&&a.rel.includes('noopener')));click(t,'.step-head[data-step="1"]');const link=t.doc.querySelector('.stop-inspector a');assert.equal(link.href,p.steps[1].url);assert.equal(t.doc.querySelector('[data-action="complete-step"]'),null);link.addEventListener('click',e=>e.preventDefault());link.click();await tick();assert.equal(t.doc.querySelector('.guidance-stage'),null);assert.deepEqual(JSON.parse(t.w.localStorage.getItem('stepnav-v2')).progress['personal-counseling']||[],[]);}finally{t.close();}});
test('each confirmation advances the official link as well as the instruction',async()=>{const t=await setup(null,'route/personal-counseling');try{const p=catalog.programs.find(p=>p.id==='personal-counseling');click(t,'[data-action="start-guidance"]');assert.equal(t.doc.querySelector('.guide-actions a').href,p.steps[0].url);click(t,'[data-action="complete-step"][data-step="0"]');assert.equal(t.doc.querySelector('.guide-actions a').href,p.steps[1].url);assert(t.doc.querySelector('.guide-actions a').classList.contains('primary'));assert.equal(t.doc.querySelector('[data-action="complete-step"]').classList.contains('primary'),false);assert(t.doc.querySelector('.guide-actions a').textContent.includes(p.steps[1].linkLabel));}finally{t.close();}});

test('quick situations never silently add a year or enrollment status',async()=>{const t=await setup();try{for(const b of t.doc.querySelectorAll('.query-examples button'))assert.equal(b.dataset.query,b.textContent);click(t,'[data-query="생활비가 필요해요"]');assert.equal(t.doc.getElementById('situation-query').value,'생활비가 필요해요');assert(!t.doc.querySelector('.situation-chips').textContent.includes('2학년'));assert(!t.doc.querySelector('.situation-chips').textContent.includes('재학 중'));}finally{t.close();}});

test('starting and advancing guidance resets old scroll and focuses the new instruction',async()=>{const t=await setup(null,'route/personal-counseling');try{t.w.__scrollCalls=[];click(t,'[data-action="start-guidance"]');assert.equal(t.w.__scrollCalls.at(-1).top,0);click(t,'[data-action="map-overview"]');assert.equal(t.doc.getElementById('guide-itinerary').hidden,false);t.w.__scrollCalls=[];click(t,'[data-action="complete-step"][data-step="0"]');assert.equal(t.w.__scrollCalls.at(-1).top,0);assert.equal(t.doc.activeElement.id,'guide-title');assert(t.doc.activeElement.textContent.includes('상담 신청'));assert.equal(t.doc.getElementById('guide-itinerary').hidden,true);}finally{t.close();}});
test('last J-Point stage has a readable ordered overview with all official links',async()=>{const t=await setup({profile:{schoolId:'jbnu',enrollment:'enrolled',year:'2',major:'cs',interests:[]},saved:['j-point'],started:['j-point'],progress:{'j-point':[0,1]}},'route/j-point');try{assert(t.doc.querySelector('#guide-title'));assert.equal(t.doc.querySelector('[data-action="complete-step"]').dataset.step,'2');click(t,'[data-action="map-overview"]');const rows=[...t.doc.querySelectorAll('.guide-step')];assert.equal(rows.length,3);assert.equal(rows[2].getAttribute('aria-current'),'step');assert(rows.every(row=>row.querySelector('h3')&&row.querySelector('p')&&row.querySelector('a[href]')));assert.equal(t.doc.getElementById('guide-itinerary').hidden,false);assert.equal(t.doc.querySelector('.guidance-canvas'),null);}finally{t.close();}});

test('guidance explicitly labels the first action and distinguishes opened pages from completed stages',async()=>{const t=await setup(null,'route/personal-counseling');try{click(t,'[data-action="start-guidance"]');assert(t.doc.querySelector('.guide-actions a').classList.contains('primary'));assert.equal(t.doc.querySelector('.guide-action-label').textContent,'');assert.equal(t.doc.querySelector('.guide-panel').dataset.officialOpened,'false');const link=t.doc.querySelector('.guide-actions a');link.addEventListener('click',e=>e.preventDefault());link.click();await tick();assert.equal(t.doc.querySelector('.guide-panel').dataset.officialOpened,'true');assert(t.doc.querySelector('.guide-action-label').textContent.includes('페이지를 열었어요'));assert(t.doc.querySelector('.guide-actions a').classList.contains('link-button'));assert.equal(t.doc.querySelector('[data-action="complete-step"]').classList.contains('primary'),true);assert.deepEqual(JSON.parse(t.w.localStorage.getItem('stepnav-v2')).progress['personal-counseling']||[],[]);}finally{t.close();}});

test('blank situation input offers an inline recovery and clears on editing',async()=>{
  const t=await setup();
  try{
    click(t,'#search-form [type="submit"]');
    const field=t.doc.getElementById('situation-query');
    const error=t.doc.getElementById('search-error');
    assert.equal(field.getAttribute('aria-invalid'),'true');
    assert.equal(error.hidden,false);
    assert.equal(t.doc.activeElement,field);
    field.value='상담';
    field.dispatchEvent(new t.w.Event('input',{bubbles:true}));
    assert.equal(field.hasAttribute('aria-invalid'),false);
    assert.equal(error.hidden,true);
  }finally{t.close();}
});

test('browser Back closes a sheet, restores the search, and returns to the welcome screen',async()=>{
  const t=await setup();
  try{
    click(t,'[data-query="개인상담 받고 싶어요"]');
    const card=t.doc.querySelector('.program-card[data-program="personal-counseling"]');
    assert(card,'the counseling example includes the personal counseling route');
    card.querySelector('.card-title').click();
    click(t,'[data-action="route-info"]');
    t.w.history.back();
    await tick();
    assert.equal(t.doc.getElementById('route-info-dialog').open,false);
    assert(t.doc.querySelector('.trip-plan'));
    t.w.history.back();
    await tick();
    assert.equal(t.doc.getElementById('situation-query').value,'개인상담 받고 싶어요');
    assert(t.doc.querySelector('.program-card[data-program="personal-counseling"]'));
    t.w.history.back();
    await tick();
    assert(t.doc.querySelector('.welcome-screen'));
  }finally{t.close();}
});

test('a campus space example takes students to the group study room',async()=>{
  const t=await setup();
  try{
    click(t,'[data-query="팀플 장소"]');
    assert.equal(t.doc.querySelector('.program-card')?.dataset.program,'library-group-room');
  }finally{t.close();}
});


test('destination search and map filters use the same catalog and preserve the selected route',async()=>{
  const t=await setup();
  try{
    const form=t.doc.getElementById('destination-form');
    form.elements.namedItem('destination').value='행복드림 개인상담';
    form.dispatchEvent(new t.w.Event('submit',{bubbles:true,cancelable:true}));
    assert.equal(t.doc.querySelector('.chosen-destination').dataset.id,'personal-counseling');
    click(t,'[data-action="zoom-in"]');
    const camera=t.doc.querySelector('.nav-camera').getAttribute('transform');
    click(t,'.panel-nav [data-view="journeys"]');
    assert.equal(t.doc.querySelector('.chosen-destination').dataset.id,'personal-counseling');
    assert.equal(t.doc.querySelector('.nav-camera').getAttribute('transform'),camera);
    click(t,'#map-filters [data-category="aid"]');
    assert([...t.doc.querySelectorAll('.program-card .category-name')].every(node=>node.classList.contains('aid')));
    assert([...t.doc.querySelectorAll('.map-destination:not(.chosen-destination)')].every(node=>node.classList.contains('aid')));
  }finally{t.close();}
});

test('purpose search links comparison markers and list choices without changing saved guidance',async()=>{
  const t=await setup({
    profile:{schoolId:'jbnu',enrollment:'enrolled',interests:[]},
    saved:['personal-counseling'],started:['personal-counseling'],
    progress:{'personal-counseling':[0]},lastRoute:'personal-counseling'
  });
  try{
    const form=t.doc.getElementById('destination-form');
    form.elements.namedItem('destination').value='장학금';
    form.dispatchEvent(new t.w.Event('submit',{bubbles:true,cancelable:true}));
    const results=[...t.doc.querySelectorAll('.program-card')].map(card=>card.dataset.program);
    assert(results.length>1);
    click(t,`.program-card [data-action="compare-route"][data-id="${results[0]}"]`);
    assert.equal(t.doc.querySelector('.chosen-destination').dataset.id,results[0]);
    click(t,`.map-marker[data-action="compare-route"][data-id="${results[1]}"]`);
    assert.equal(t.doc.querySelector('.program-card.selected').dataset.program,results[1]);
    click(t,`.card-title[data-id="${results[1]}"]`);
    assert(t.doc.querySelector('.trip-plan'));
    const record=JSON.parse(t.w.localStorage.getItem('stepnav-v2'));
    assert.equal(record.lastRoute,'personal-counseling');
    assert.deepEqual(record.progress['personal-counseling'],[0]);
  }finally{t.close();}
});

test('rerouting keeps the saved progress and returning to a preview requires resuming explicitly',async()=>{
  const t=await setup({profile:{schoolId:'jbnu',enrollment:'leave',interests:[]}},'route/personal-counseling');
  try{
    click(t,'[data-action="start-guidance"]');
    click(t,'[data-action="complete-step"][data-step="0"]');
    click(t,'[data-action="reroute"]');
    assert.equal(t.doc.body.dataset.mode,'compare');
    assert.equal(t.doc.querySelector('.chosen-destination'),null);
    click(t,'.reroute-reason [data-id="personal-counseling"]');
    assert.equal(t.doc.body.dataset.mode,'detail');
    assert.equal(t.doc.querySelector('.guidance-stage'),null);
    click(t,'[data-action="start-guidance"]');
    assert.equal(t.doc.querySelector('.nav-location').dataset.position,'1');
    assert.notEqual(t.doc.querySelector('.nav-location').dataset.x,t.doc.querySelector('.map-origin').dataset.x);
  }finally{t.close();}
});

test('a changed saved profile blocks guidance and explains rerouting without deleting progress',async()=>{
  const t=await setup({profile:{schoolId:'jbnu',enrollment:'enrolled',interests:[]}},'route/medical-aid');
  try{
    click(t,'[data-action="start-guidance"]');
    click(t,'[data-action="complete-step"][data-step="0"]');
    click(t,'[data-action="pause-guidance"]');
    await tick();
    submitProfile(t,{enrollment:'leave'});
    await tick();
    t.w.location.hash='#/route/medical-aid';
    await tick();
    assert(t.doc.querySelector('.route-gate').textContent.includes('지원 조건'));
    assert(t.doc.querySelector('[data-action="start-guidance"]').disabled);
    click(t,'[data-action="reroute"]');
    assert.match(t.doc.querySelector('.reroute-reason').textContent,/지원 조건/);
    assert.match(t.doc.querySelector('.empty-state').textContent,/대안이 없어요/);
    const state=JSON.parse(t.w.localStorage.getItem('stepnav-v2'));
    assert.equal(state.navigation['medical-aid'].phase,'rerouting');
    assert.deepEqual(state.progress['medical-aid'],[0]);
  }finally{t.close();}
});

test('expiry is checked again when confirming a previously visible step',async()=>{
  const t=await setup({profile:{schoolId:'jbnu',enrollment:'enrolled',year:'2',major:'cs',interests:[]}},'route/j-point');
  try{
    click(t,'[data-action="start-guidance"]');
    t.setNow('2026-12-07T00:00:00+09:00');
    click(t,'[data-action="complete-step"]');
    assert.equal(t.doc.querySelector('.guidance-stage'),null);
    assert.match(t.doc.querySelector('.route-gate').textContent,/마감/);
    assert.deepEqual(JSON.parse(t.w.localStorage.getItem('stepnav-v2')).progress['j-point'],[]);
  }finally{t.close();}
});

// ---------------------------------------------------------------- Phase 4: composite welfare routes
const csProfile={profile:{schoolId:'jbnu',enrollment:'enrolled',year:'2',major:'cs',interests:['aid']}};
function searchFor(t,text){const f=t.doc.getElementById('destination-form');f.elements.namedItem('destination').value=text;f.dispatchEvent(new t.w.Event('submit',{bubbles:true,cancelable:true}));}
const stored=t=>JSON.parse(t.w.localStorage.getItem('stepnav-v2'));
test('a destination search suggests a composite route and the plan view separates position, next action and goal',async()=>{const t=await setup(csProfile);try{
  searchFor(t,'장학금');
  const suggestion=t.doc.querySelector('.journey-suggestion');
  assert(suggestion,'composite suggestion');
  assert.match(suggestion.querySelector('.journey-chain').textContent,/J-Point.*→/);
  assert(t.doc.querySelectorAll('.program-card').length>=2);
  click(t,'[data-action="plan-journey"]');
  assert.equal(t.w.location.hash,'#/plan');
  assert.equal(t.doc.body.dataset.mode,'plan');
  const cards=t.doc.querySelectorAll('.plan-route-card');
  assert(cards.length>=2);
  assert.equal(cards[0].querySelector('[aria-pressed]').getAttribute('aria-pressed'),'true');
  assert(cards[0].querySelector('.plan-route-label em').textContent.includes('추천'));
  const position=t.doc.querySelector('.plan-position').textContent;
  for(const label of ['현재 위치','다음 행동','최종 목표'])assert(position.includes(label));
  assert(position.includes('출발지'));
  assert(t.doc.querySelector('.plan-stop.is-current').textContent.includes('J-Point'));
  assert(t.doc.querySelector('.plan-stop').textContent.includes('공식 접수·결과 미확인'));
  assert(t.doc.querySelector('.plan-warnings .certainty-badge.confirmed'));
  assert(t.doc.querySelector('.plan-notice').textContent.includes('공식 신청 접수와 승인'));
  const stops=t.doc.querySelectorAll('.plan-stop').length;
  assert.equal(t.doc.querySelectorAll('#map-markers .journey-stop').length,stops);
  assert.equal(t.doc.querySelector('#map-markers .journey-stop.target').dataset.id,'j-point');
  assert(t.doc.querySelector('#map-markers .journey-goal'));
  assert(t.doc.querySelectorAll('#map-routes .journey-leg').length===stops);
  assert(t.doc.querySelectorAll('#map-routes .journey-alternative').length>0);
  assert.equal(t.errors.length,0);
}finally{t.close();}});
test('comparing route candidates and priorities updates the itinerary and the map',async()=>{const t=await setup(csProfile);try{
  searchFor(t,'장학금');click(t,'[data-action="plan-journey"]');
  const second=t.doc.querySelectorAll('[data-action="select-plan-route"]')[1];
  const id=second.dataset.id;second.click();
  assert.equal(t.doc.querySelector(`[data-action="select-plan-route"][data-id="${id}"]`).getAttribute('aria-pressed'),'true');
  assert.equal(t.doc.querySelectorAll('#map-markers .journey-stop').length,t.doc.querySelectorAll('.plan-stop').length);
  click(t,'[data-action="plan-focus"][data-focus="simple"]');
  assert.equal(t.doc.querySelector('[data-focus="simple"]').getAttribute('aria-pressed'),'true');
  assert(t.doc.querySelector('.plan-route-card').textContent.includes('간편 경로'));
  assert.equal(t.doc.querySelectorAll('.plan-stop').length,2);
}finally{t.close();}});
test('starting a composite route guides the first program and hands over to the next one',async()=>{const t=await setup(csProfile);try{
  searchFor(t,'장학금');click(t,'[data-action="plan-journey"]');click(t,'[data-action="start-journey"]');
  assert.equal(t.w.location.hash,'#/route/j-point');
  assert(t.doc.querySelector('.guidance-stage'));
  assert.match(t.doc.querySelector('.journey-strip').textContent,/복합 경로 1\/\d/);
  const journey=stored(t).journey;
  assert.equal(journey.stops[0],'j-point');
  assert.deepEqual(Object.keys(journey.profile),['enrollment','year','major']);
  assert(!JSON.stringify(journey).includes('interests'));
  for(const i of[0,1,2])click(t,`[data-action="complete-step"][data-step="${i}"]`);
  assert(t.doc.querySelector('.completion-panel .arrival-verification').textContent.includes('승인'));
  const next=t.doc.querySelector('[data-action="journey-next"]');
  assert.equal(next.dataset.id,journey.stops[1]);
  next.click();
  assert.equal(t.w.location.hash,`#/route/${journey.stops[1]}`);
  assert.match(t.doc.querySelector('.journey-strip').textContent,/복합 경로 2\//);
  assert.equal(stored(t).navigation['j-point'].phase,'completed');
}finally{t.close();}});
test('a passed deadline triggers a replan that keeps progress and explains the replacement',async()=>{const t=await setup(csProfile);try{
  searchFor(t,'장학금');click(t,'[data-action="plan-journey"]');click(t,'[data-action="start-journey"]');
  click(t,'[data-action="complete-step"][data-step="0"]');
  click(t,'[data-action="pause-guidance"]');
  t.setNow('2026-12-07T09:00:00+09:00');
  t.w.location.hash='#/journeys';await tick();
  assert(t.doc.querySelector('.composite-journey'));
  click(t,'.composite-journey [data-action="open-journey"]');
  const banner=t.doc.querySelector('.replan-banner');
  assert(banner,'replan banner');
  assert(banner.textContent.includes('신청 기한이 지났어요'));
  assert(banner.querySelector('.replan-preserved').textContent.includes('1/3단계'));
  assert(!t.doc.querySelector('.plan-stop[data-program="j-point"]'));
  click(t,'[data-action="accept-replan"]');
  assert(!stored(t).journey.stops.includes('j-point'));
  assert.deepEqual(stored(t).navigation['j-point'].confirmed,['j-point-0']);
  assert.equal(t.doc.querySelector('.replan-banner'),null);
}finally{t.close();}});
test('a changed situation reroutes a composite journey with the reason',async()=>{
  const previous={planId:'plan-x',routeId:'route-x',strategy:'balanced',dataVersion:catalog.dataVersion,goal:{destination:'',targets:['medical-aid','personal-counseling'],category:'all'},focus:'balanced',stops:['medical-aid','personal-counseling'],profile:{enrollment:'enrolled',year:'',major:''},createdAt:''};
  const t=await setup({profile:{schoolId:'jbnu',enrollment:'leave',interests:[]},journey:previous,navigation:{'medical-aid':{phase:'paused',confirmed:['medical-aid-0'],opened:[]}},recordVersion:3},'plan');
  try{
    const banner=t.doc.querySelector('.replan-banner');
    assert(banner.textContent.includes('바뀐 내 상황'));
    assert(banner.textContent.includes('휴학'));
    assert(t.doc.querySelector('.plan-stop[data-program="personal-counseling"]'));
    assert.equal(stored(t)?.navigation?.['medical-aid']?.confirmed?.length??1,1);
  }finally{t.close();}
});
test('ending a composite journey keeps the per-program records',async()=>{const t=await setup(csProfile);try{
  searchFor(t,'장학금');click(t,'[data-action="plan-journey"]');click(t,'[data-action="start-journey"]');
  click(t,'[data-action="complete-step"][data-step="0"]');
  click(t,'[data-action="pause-guidance"]');
  t.w.location.hash='#/journeys';await tick();
  click(t,'[data-action="end-journey"]');
  assert.equal(stored(t).journey,null);
  assert.deepEqual(stored(t).navigation['j-point'].confirmed,['j-point-0']);
  assert.equal(t.doc.querySelector('.composite-journey'),null);
}finally{t.close();}});
test('verification-only synthetic data is never displayed by the service',async()=>{
  const synthetic=JSON.parse(readFileSync(new URL('./fixtures/synthetic-catalog.json',import.meta.url)));
  const t=await setup(null,'home',false,synthetic);
  try{assert(t.doc.querySelector('.missing-route').textContent.includes('불러오지 못했어요'));assert(!t.doc.body.textContent.includes('가상대학교'));}finally{t.close();}
});


// Phase 3 (Welfare Data Pipeline), ported unchanged in Phase 5.
test('a published route revision opens the rerouting preview and preserves earlier confirmations',async()=>{
  const data=structuredClone(catalog);
  const program=data.programs.find(item=>item.id==='personal-counseling');
  const [first,second]=program.steps;
  program.routeVersion='1234567890abcdef';
  program.steps[1]={...second,id:'personal-counseling-new',title:'갱신된 공식 신청'};
  const t=await setup({recordVersion:3,profile:{schoolId:'jbnu',enrollment:'leave',interests:[]},
    saved:[program.id],lastRoute:program.id,navigation:{[program.id]:{phase:'active',confirmed:[first.id,second.id]}}},
  'route/personal-counseling',false,data);
  try{
    assert.match(t.doc.querySelector('.route-gate').textContent,/공식 안내가 변경/);
    assert(t.doc.querySelector('.trip-start [data-action="reroute"]'));
    assert.equal(t.doc.querySelector('.guidance-stage'),null);
    click(t,'[data-action="start-guidance"]');
    assert.match(t.doc.querySelector('#guide-title').textContent,/갱신된 공식 신청/);
    const record=JSON.parse(t.w.localStorage.getItem('stepnav-v2')).navigation[program.id];
    assert.deepEqual(record.confirmed,[first.id]);
    assert.deepEqual(record.confirmedHistory,[second.id]);
  }finally{t.close();}
});

// ---------------------------------------------------------------- Phase 5: journey records, data history, exception states
const changelogData=JSON.parse(readFileSync(new URL('../data/catalog-changelog.json',import.meta.url)));
function journeyFor(destination){
  const plan=router.planWelfareRoutes(catalog,{profile:csProfile.profile,goal:{destination},now:fixedNow});
  return router.journeySnapshot(catalog,plan,plan.routes[0],csProfile.profile);
}
function twoJourneys(){
  let s={journeys:[],activeJourney:null};
  s=navigation.saveJourney(s,journeyFor('장학금'),{now:'2026-12-02T01:00:00.000Z'});
  s=navigation.saveJourney(s,journeyFor('상담'),{now:'2026-12-02T02:00:00.000Z'});
  return navigation.activateJourney(s,s.journeys[0].id);
}
// The harness fetch answers every URL with the catalog; these tests serve the real history file.
function serveHistory(t,{fail=false}={}){const base=t.w.fetch;t.w.fetch=async url=>String(url).includes('changelog')?(fail?{ok:false,json:async()=>({})}:{ok:true,json:async()=>changelogData}):base(url);}
test('several composite journeys are listed; one is guided and the others can be switched to or deleted',async()=>{
  const saved=twoJourneys();
  const t=await setup({...csProfile,...saved,recordVersion:3},'journeys');
  try{
    assert.equal(t.doc.querySelectorAll('.composite-card').length,2);
    assert.equal(t.doc.querySelectorAll('.composite-journey').length,1);
    assert(t.doc.querySelector('.composite-journey').textContent.includes('안내 중'));
    const other=saved.journeys[1];
    click(t,`[data-action="activate-journey"][data-id="${other.id}"]`);
    assert.equal(stored(t).activeJourney,other.id);
    assert.deepEqual(stored(t).journey.stops,other.stops,'legacy mirror follows the active journey');
    assert(t.doc.querySelector('.plan-screen'));
    t.w.location.hash='#/journeys';await tick();
    click(t,`[data-action="end-journey"][data-id="${saved.journeys[0].id}"]`);
    assert.deepEqual(stored(t).journeys.map(j=>j.id),[other.id]);
    assert.equal(stored(t).activeJourney,other.id);
  }finally{t.close();}
});
test('a single composite journey stored by Phase 4 is migrated into the journey list',async()=>{
  const legacy=journeyFor('장학금');
  const t=await setup({...csProfile,journey:legacy,recordVersion:3},'journeys');
  try{
    const s=stored(t);
    assert.equal(s.journeys.length,1);
    assert.equal(s.activeJourney,s.journeys[0].id);
    assert.deepEqual(s.journey.stops,legacy.stops);
    assert(t.doc.querySelector('.composite-journey [data-action="open-journey"]'));
  }finally{t.close();}
});
test('record files include composite journeys without the situation, and importing restores them',async()=>{
  const saved=twoJourneys();
  const t=await setup({...csProfile,...saved,recordVersion:3},'journeys');
  let blob;
  try{
    t.w.URL.createObjectURL=b=>{blob=b;return 'blob:stepnav';};
    t.w.URL.revokeObjectURL=()=>{};
    click(t,'[data-action="export"]');
  }finally{t.close();}
  const text=await blob.text(),record=JSON.parse(text);
  assert.equal(record.journeys.length,2);
  assert(!/"profile"|"enrollment"|"major"|"interests"/.test(text),'no situation fields in the record file');
  const u=await setup({profile:{schoolId:'jbnu',enrollment:'leave',interests:[]}},'journeys');
  try{
    const input=u.doc.getElementById('import-file');
    Object.defineProperty(input,'files',{value:[new u.w.File([text],'records.json',{type:'application/json'})]});
    input.dispatchEvent(new u.w.Event('change',{bubbles:true}));
    await tick();
    const s=stored(u);
    assert.equal(s.journeys.length,2);
    assert(s.journeys.every(j=>j.profile.enrollment==='leave'),'imported journeys use this device situation');
    assert(u.doc.getElementById('toast').textContent.includes('복합 경로 2개'));
    assert.equal(u.doc.querySelectorAll('.composite-card').length,2);
  }finally{u.close();}
});
test('a data update that leaves the route unchanged keeps the journey without a reroute prompt',async()=>{
  const j={...journeyFor('장학금'),dataVersion:'2026-11-01.000000000000'};
  const t=await setup({...csProfile,journey:j,recordVersion:3},'plan');
  try{
    assert.equal(t.doc.querySelector('.replan-banner'),null);
    assert(t.doc.querySelector('.replan-note').textContent.includes(catalog.dataVersion));
    assert.equal(stored(t).journeys[0].dataVersion,catalog.dataVersion);
  }finally{t.close();}
});
test('about shows the data version and the computed change history; a failed load says so',async()=>{
  const t=await setup(csProfile);
  try{
    serveHistory(t);
    click(t,'.panel-footer [data-action="about"]');await tick();
    const about=t.doc.getElementById('about-content').textContent;
    assert(about.includes(catalog.dataVersion));
    assert.equal(t.doc.querySelectorAll('#data-history .history-list li').length,changelogData.entries.length);
    assert(t.doc.querySelector('#data-history').textContent.includes('검토 승인된 내용 반영'));
  }finally{t.close();}
  const u=await setup(csProfile);
  try{
    click(u,'.panel-footer [data-action="about"]');await tick();
    assert(u.doc.querySelector('#data-history .history-error'),'history that fails validation is not shown');
    serveHistory(u);
    click(u,'[data-action="retry-history"]');await tick();
    assert(u.doc.querySelector('#data-history .history-list'));
  }finally{u.close();}
});
test('route information lists the program change history with the reviewer note and keeps Unknown fields unestimated',async()=>{
  const pipeline=catalog.programs.find(p=>p.welfare);
  const t=await setup(csProfile,`route/${pipeline.id}`);
  try{
    serveHistory(t);
    click(t,'[data-action="route-info"]');await tick();
    const history=t.doc.getElementById('program-history').textContent;
    assert(history.includes('카탈로그에 추가'));
    assert(history.includes('검토 메모'));
    const dialog=t.doc.getElementById('route-info-dialog').textContent;
    assert(!/원\b|만원|\d+일 소요/.test(dialog),'no estimated amounts or durations');
  }finally{t.close();}
});
test('search results explain their order, and a written situation can be kept without typing it again',async()=>{
  const t=await setup();
  try{
    const f=t.doc.getElementById('search-form');f.elements.namedItem('query').value='2학년 재학생 장학금';f.dispatchEvent(new t.w.Event('submit',{bubbles:true,cancelable:true}));
    const grounds=t.doc.querySelector('.program-card .rank-grounds');
    assert(grounds,'ranking grounds');
    assert(grounds.textContent.includes('혜택 금액은 순위에 쓰지 않아요'));
    click(t,'[data-action="adopt-situation"]');
    assert.equal(stored(t).profile.year,'2');
    assert.equal(stored(t).profile.enrollment??'','','only fields found in the sentence are saved');
    assert.equal(t.doc.querySelector('[data-action="adopt-situation"]'),null,'nothing left to save');
  }finally{t.close();}
});
test('route comparison shows the six score factors and never scores benefit amounts',async()=>{const t=await setup(csProfile);try{
  searchFor(t,'장학금');click(t,'[data-action="plan-journey"]');
  const grounds=t.doc.querySelector('.plan-route-card.selected .route-grounds');
  assert.equal(grounds.querySelectorAll('dt').length,6);
  assert(grounds.textContent.includes('혜택 금액과 처리 기간은'));
  for(const b of t.doc.querySelectorAll('.certainty-badge'))assert(['공식 확인','확인 필요'].includes(b.textContent));
}finally{t.close();}});
test('when only closed programs match, the empty state says so and offers to show them',async()=>{const t=await setup(csProfile);try{
  searchFor(t,'I유형');
  const state=t.doc.querySelector('.empty-state');
  assert(state.textContent.includes('접수 중인 제도가 없어요'));
  click(t,'[data-action="include-closed"]');
  assert.equal(t.doc.querySelectorAll('.program-card').length,1);
  assert(t.doc.querySelector('.program-card').textContent.includes('접수 마감')||t.doc.querySelector('.program-card').textContent.includes('마감'));
}finally{t.close();}});
test('a search with no match suggests purposes instead of a dead end',async()=>{const t=await setup(csProfile);try{
  searchFor(t,'존재하지않는제도명');
  assert(t.doc.querySelector('.empty-state').textContent.includes('검색 결과가 없어요'));
  assert(t.doc.querySelectorAll('.empty-examples button').length>=3);
}finally{t.close();}});
test('first visit shows the three-step guide, and it disappears once a situation is set',async()=>{const t=await setup();try{
  assert.equal(t.doc.querySelectorAll('.first-steps li').length,3);
  submitProfile(t,{enrollment:'enrolled',year:'2'});
  t.w.location.hash='#/home';await tick();
  assert.equal(t.doc.querySelector('.first-steps'),null);
}finally{t.close();}});

// ---------------------------------------------------------------- release candidate (Phase 6)
const searchDestination=(t,text)=>{const f=t.doc.getElementById('destination-form');f.elements.namedItem('destination').value=text;f.dispatchEvent(new t.w.Event('submit',{bubbles:true,cancelable:true}));};
test('erasing records removes the stored record and the search context; only the display theme stays',async()=>{
  const t=await setup({profile:{schoolId:'jbnu',enrollment:'leave',year:'2',interests:['aid']},saved:['personal-counseling'],progress:{'personal-counseling':[0]},lastRoute:'personal-counseling'},'catalog');
  try{
    t.w.localStorage.setItem('stepnav-theme','dark');
    searchDestination(t,'생활비');
    assert.equal(t.w.history.state.stepnav.destinationQuery,'생활비');
    click(t,'[data-action="about"]');
    click(t,'[data-action="confirm-erase"]');
    click(t,'[data-action="erase-data"]');
    await tick();
    assert.equal(t.w.localStorage.getItem('stepnav-v2'),null,'the record is deleted, not overwritten with an empty one');
    assert.equal(t.w.localStorage.getItem('stepnav-theme'),'dark');
    assert.equal(t.doc.getElementById('about-dialog').open,false);
    assert.equal(t.doc.getElementById('saved-count').textContent,'0');
    assert.equal(t.doc.getElementById('profile-summary').textContent,'내 상황 설정');
    assert.equal(t.doc.getElementById('destination-query').value,'');
    assert.equal(t.w.history.state.stepnav.destinationQuery,'','the search text leaves this screen\'s history entry too');
    click(t,'button[data-view="journeys"]');
    assert(t.doc.querySelector('.journeys-screen .empty-state'));
    assert.equal(t.w.localStorage.getItem('stepnav-v2'),null,'browsing afterwards writes nothing back');
    click(t,'button[data-view="catalog"]');
    click(t,'[data-action="save"][data-id="j-point"]');
    const record=JSON.parse(t.w.localStorage.getItem('stepnav-v2'));
    assert.deepEqual([record.saved,record.profile.enrollment??'',Object.keys(record.navigation)],[['j-point'],'',[]],'the service keeps working and nothing erased comes back');
    assert.equal(t.errors.length,0);
  }finally{t.close();}
});
test('when the browser refuses to store records the student is told and the visit keeps working',async()=>{
  const t=await setup(null,'catalog');
  try{
    t.w.Storage.prototype.setItem=()=>{throw new t.w.DOMException('The quota has been exceeded.','QuotaExceededError');};
    click(t,'[data-action="save"][data-id="j-point"]');
    assert.match(t.doc.getElementById('toast').textContent,/이번 접속 중에만 기록이 유지돼요/);
    assert.equal(t.w.localStorage.getItem('stepnav-v2'),null);
    assert.equal(t.doc.getElementById('saved-count').textContent,'1','the record stays in memory for this visit');
    click(t,'button[data-view="journeys"]');
    const panel=t.doc.querySelector('.records-panel');
    assert.equal(panel.open,true,'record management opens by itself');
    assert.match(panel.textContent,/브라우저 저장소를 사용할 수 없어요. 현재 기록을 파일로 보관해 주세요/);
    assert(t.doc.querySelector('.journeys-screen [data-program="j-point"], .journeys-screen [data-id="j-point"]'),'the saved route is still listed');
    assert.equal(t.errors.length,0);
  }finally{t.close();}
});
test('damaged stored records never stop the service from starting',async()=>{
  const seeds=[[],'text',42,{profile:'x'},{profile:{schoolId:5,interests:'aid',enrollment:{},year:9,major:[]}},
    {saved:'abc',navigation:[1,2],journeys:{},activeJourney:5,lastRoute:{}},
    {saved:[null,7,'no-such-id','j-point'],navigation:{'j-point':null,'personal-counseling':{phase:'weird',confirmed:'x',opened:5},'no-such-id':{phase:'active'}},lastRoute:'no-such-id'},
    {journeys:[null,{stops:'x'},{id:1,stops:[null]},{id:'journey-x',stops:['no-such-id']}],activeJourney:'journey-x',journey:'x'},
    {recordVersion:99,progress:{'j-point':'all'},saved:{}}];
  for(const seed of seeds){
    const t=await setup(seed);
    try{
      assert(t.doc.querySelector('.welcome-screen'),`starts with ${JSON.stringify(seed)}`);
      for(const view of ['journeys','catalog','home'])click(t,`button[data-view="${view}"]`);
      click(t,'[data-action="about"]');
      assert.deepEqual(t.errors.map(e=>e.message),[],JSON.stringify(seed));
    }finally{t.close();}
  }
});
test('sources past the freshness policy are marked on the route, in its information and in the data notice',async()=>{
  const t=await setup(null,'route/personal-counseling');
  try{
    assert.equal(t.doc.getElementById('data-age').hidden,true);
    assert.equal(t.doc.querySelector('.freshness-note'),null);
    assert.doesNotMatch(t.doc.getElementById('route-info-dialog').textContent,/경과/);
    t.setNow('2027-01-20T10:00:00+09:00');
    click(t,'button[data-view="catalog"]');
    assert.equal(t.doc.getElementById('data-age').hidden,false);
    assert.match(t.doc.getElementById('data-age').textContent,/48일이 지났어요.*공식 안내/);
    click(t,'.card-title[data-id="personal-counseling"]');
    assert.match(t.doc.querySelector('.freshness-note').textContent,/2026-12-02.*49일/);
    assert.equal(t.doc.getElementById('data-age').hidden,true,'a route shows its own check date instead of repeating the general notice');
    click(t,'[data-action="start-guidance"]');
    assert.equal(t.doc.querySelector('.freshness-note'),null);
    assert.equal(t.doc.getElementById('data-age').hidden,false,'guidance keeps the notice visible');
    click(t,'[data-action="pause-guidance"]');
    await tick();
    if(!t.doc.querySelector('.trip-plan')){click(t,'button[data-view="catalog"]');click(t,'.card-title[data-id="personal-counseling"]');}
    assert.match(t.doc.getElementById('route-info-dialog').textContent,/자료 확인일 2026-12-02 · 확인 후 49일 경과/);
    click(t,'[data-action="about"]');
    assert.match(t.doc.getElementById('about-content').textContent,/2026-12-03 · 48일 경과/);
    assert.match(t.doc.getElementById('about-content').textContent,/30일이 지난 제도/);
    t.setNow('2026-12-10T10:00:00+09:00');
    click(t,'[data-action="close-about"]');
    click(t,'button[data-view="home"]');
    assert.equal(t.doc.getElementById('data-age').hidden,true,'the notice disappears once the data is current again');
    assert.equal(t.errors.length,0);
  }finally{t.close();}
});
test('bundled-data mode ends as soon as the server answers again, even with an unchanged catalog',async()=>{
  const t=await setup(null,'home',true);
  try{
    assert.equal(t.doc.getElementById('data-mode').hidden,false);
    assert.equal(t.doc.body.dataset.offline,'true');
    const signals=[];
    delete t.w.AbortSignal.timeout;
    t.w.fetch=async(url,options)=>{signals.push(options?.signal);return {ok:true,json:async()=>catalog};};
    t.setNow(+fixedNow+31_000);
    t.w.dispatchEvent(new t.w.Event('focus'));
    await tick();
    assert.equal(t.doc.getElementById('data-mode').hidden,true);
    assert.equal(t.doc.body.dataset.offline,'false');
    assert.equal(signals.length,1);
    assert.equal(signals[0].aborted,false,'requests keep a timeout on browsers without AbortSignal.timeout');
    assert.equal(t.errors.length,0);
  }finally{t.close();}
});
test('when no catalog can be loaded the error offers a retry, and coming back online retries by itself',async()=>{
  const t=await setup(null,'home',false,{dataset:'operational',broken:true});
  try{
    assert.match(t.doc.getElementById('page-content').textContent,/학교 제도를 불러오지 못했어요/);
    assert(t.doc.querySelector('[data-action="reload"]'));
    assert.equal(t.doc.getElementById('page-content').getAttribute('aria-busy'),'false');
    click(t,'[data-action="reload"]');
    await tick();
    assert(t.doc.querySelector('[data-action="reload"]'),'a failed retry shows the same recoverable state');
    t.w.fetch=async()=>({ok:true,json:async()=>catalog});
    t.w.dispatchEvent(new t.w.Event('online'));
    await tick();
    assert(t.doc.querySelector('.welcome-screen'));
    assert.equal(t.doc.getElementById('data-mode').hidden,true);
    assert.equal(t.errors.length,0);
  }finally{t.close();}
});
test('a catalog that is not operational data is never shown, whichever source returns it',async()=>{
  const t=await setup(null,'home',false,{...catalog,dataset:'synthetic'});
  try{
    assert.equal(t.doc.querySelector('.welcome-screen'),null);
    assert(t.doc.querySelector('[data-action="reload"]'));
  }finally{t.close();}
});

// ---------------------------------------------------------------- 1.0.0-rc.2: abbreviation → official name → welfare purpose
test('a closed program found by its abbreviation still offers the alternatives of its welfare purpose',async()=>{const t=await setup(csProfile);try{
  t.setNow('2026-12-07T09:00:00+09:00');
  searchFor(t,'J-Point');
  assert(t.doc.querySelector('.empty-state').textContent.includes('접수 중인 제도가 없어요'),'a closed program is not listed as open');
  click(t,'[data-action="include-closed"]');
  assert.deepEqual([...t.doc.querySelectorAll('.program-card')].map(card=>card.dataset.program),['j-point']);
  click(t,'.card-title[data-id="j-point"]');
  assert.match(t.doc.querySelector('.route-gate').textContent,/마감/);
  assert(t.doc.querySelector('[data-action="start-guidance"]').disabled);
  const button=t.doc.querySelector('.trip-start [data-action="reroute"]');
  const offered=Number(button.textContent.match(/\((\d+)개\)/)?.[1]);
  assert(offered>=2,`the button announces alternatives: ${button.textContent}`);
  button.click();
  assert.match(t.doc.querySelector('.reroute-reason').textContent,/마감/);
  assert.match(t.doc.querySelector('.reroute-reason .situation-chips').textContent,/장학/);
  assert.equal(t.doc.querySelector('.empty-state'),null);
  const cards=[...t.doc.querySelectorAll('.program-card')];
  assert.equal(cards.length,offered,'the list shows what the button announced');
  assert(cards.every(card=>card.dataset.program!=='j-point'&&card.querySelector('.category-name').textContent==='장학·생활비'));
  assert(cards.some(card=>card.dataset.program==='campus-scholarships'));
  // The same result as arriving by the official name.
  const official=engine.reroute(catalog,catalog.programs[0],{profile:csProfile.profile,purpose:engine.capturePurpose(catalog,catalog.programs[0]),now:new Date('2026-12-07T09:00:00+09:00')});
  assert.deepEqual(cards.map(card=>card.dataset.program),official.candidates.map(p=>p.id));
  assert.equal(t.errors.length,0);
}finally{t.close();}});
test('an abbreviation typed without its hyphen finds the program in the destination box',async()=>{const t=await setup(csProfile);try{
  for(const typed of['jpoint','J Point']){
    searchFor(t,typed);
    assert(t.doc.querySelector('.program-card[data-program="j-point"]'),typed);
    assert.equal(t.doc.querySelector('.empty-state'),null,typed);
  }
}finally{t.close();}});
