// Run the same browser journey against local Vercel preview or the actual HTTPS deployment.
// STEPNAV_DEMO_URL=https://... STEPNAV_PLAYWRIGHT_MODULE=... npm run test:vercel
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {once} from 'node:events';
const playwright=await import(process.env.STEPNAV_PLAYWRIGHT_MODULE?pathToFileURL(resolve(process.env.STEPNAV_PLAYWRIGHT_MODULE)).href:'playwright');
const base=process.env.STEPNAV_DEMO_URL?.replace(/\/$/,'')||'http://127.0.0.1:18700';
const local=!process.env.STEPNAV_DEMO_URL;
const server=local?spawn(process.execPath,['scripts/preview-vercel-demo.mjs'],{stdio:['ignore','pipe','pipe']}):null;
if(server)server.stdout.on('data',chunk=>process.stdout.write(chunk));
let browser;
try{
 let health;
 for(let i=0;i<60;i++){
  try{let r=await fetch(base+'/api/health');if(r.ok){health=await r.json();break;}}catch{}
  await delay(100);
 }
 assert.equal(health?.version,'1.0.0-rc.2');assert.equal(health.dataset,'synthetic');assert.equal(health.demo,true);
 const paths=['/api/catalog','/api/changelog','/api/schools','/api/programs','/api/programs/synthetic-demo-scholarship','/api/health'];
 for(const path of paths){const r=await fetch(base+path);assert.equal(r.status,200,path);assert.match(r.headers.get('content-type'),/application\/json/);assert.match(r.headers.get('cache-control')||'',/no-store/);await r.json();}
 const catalog=await(await fetch(base+'/api/catalog')).json();assert.equal(catalog.demo,true);assert(catalog.programs.every(p=>p.synthetic&&p.title.startsWith('가상 ')));
 const history=await(await fetch(base+'/api/changelog')).json();assert.equal(history.entries.at(-1).dataVersion,catalog.dataVersion);
 const home=await fetch(base);assert.equal(home.status,200);assert.match(home.headers.get('content-security-policy')||'',/default-src 'none'/);assert.equal(home.headers.get('x-content-type-options'),'nosniff');assert.match(home.headers.get('x-robots-tag')||'',/noindex/);
 for(const path of ['/data/research-evidence.json','/backend/main.py','/data/pipeline/reviewed.json'])assert.equal((await fetch(base+path)).status,404,path);
 browser=await playwright.chromium.launch();
 for(const mobile of [false,true]){
  const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},deviceScaleFactor:mobile?2:1,isMobile:mobile,hasTouch:mobile,timezoneId:'Asia/Seoul',locale:'ko-KR'});
  const page=await ctx.newPage(); const errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>requests.push({method:r.method(),url:r.url()}));
  const action=n=>page.locator('[data-action="'+n+'"]:visible').first();
  const nav=n=>page.locator('[data-view="'+n+'"]:visible').first();
  const local=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('stepnav-demo-v1')));
  const fits=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1&&document.querySelector('#panel-scroll').scrollWidth<=document.querySelector('#panel-scroll').clientWidth+1);
  const choose=async(field,value)=>{await page.locator('[data-field="'+field+'"]').click();await page.locator('#profile-choice-dialog [value="'+value+'"]').check();await page.locator('#profile-choice-dialog [type="submit"]').click();};
  const check=async()=>assert(await fits(),'horizontal overflow');
  try{
   await page.goto(base);await page.locator('.welcome-screen').waitFor();assert.match(await page.locator('.welcome-lead').innerText(),/심사용 가상 데이터/);
   assert.match(await page.locator('#school-name').innerText(),/가상.*시연/);assert(await page.locator('#data-mode').isHidden());assert.equal(await local(),null);await check();
   await page.locator('#departure-button').click();await choose('enrollment','enrolled');await choose('year','2');await choose('major','cs');await page.locator('#profile-form [name="interests"][value="aid"]').check({force:true});
   await page.locator('#profile-dialog [type="submit"]').click();await page.locator('#profile-dialog').waitFor({state:'hidden'});assert.equal((await local()).profile.schoolId,'synthetic-demo-univ');assert.equal((await local()).profile.year,'2');
   await page.locator('#destination-query').fill('장학금');await page.locator('#destination-query').press('Enter');await page.locator('.program-card').first().waitFor();
   assert(await page.locator('.program-card').count()>=3);assert(await page.locator('.program-card[data-program="synthetic-demo-scholarship"]').count());await check();
   await action('plan-journey').click();await page.locator('.plan-route-card').first().waitFor();assert(await page.locator('.plan-route-card').count()>=2);
   const routes=new Set();
   for(const focus of ['balanced','urgent','simple','certain']){
    await page.locator('[data-action="plan-focus"][data-focus="'+focus+'"]').click();const selected=page.locator('.plan-route-card.selected');await selected.waitFor();routes.add(await selected.getAttribute('data-route'));assert.equal(await selected.locator('.route-grounds dt').count(),6);await check();
   }assert(routes.size>=2);
   await action('back').click();await page.locator('.program-card[data-program="synthetic-demo-scholarship"] .card-title').click();await page.locator('.trip-plan').waitFor();await check();
   await action('route-info').click();await page.locator('#route-info-dialog[open]').waitFor();assert.match(await page.locator('#route-info-dialog').innerText(),/시연 조건/);
   await action('close-route-info').click();await page.locator('#route-info-dialog').waitFor({state:'hidden'});
   await action('start-guidance').click();await page.locator('#guide-title').waitFor();
   const link=action('open-official');assert.equal(await link.getAttribute('href'),'/demo-info.html');
   const [popup]=await Promise.all([page.waitForEvent('popup'),link.click()]);await popup.waitForURL(base+'/demo-info.html',{timeout:15000});await popup.waitForLoadState();assert.equal(new URL(popup.url()).origin,new URL(base).origin);assert.match(await popup.locator('body').innerText(),/실제 신청처가 아닙니다/);await popup.close();
   await action('complete-step').click();assert.equal(await page.locator('.nav-location').getAttribute('data-position'),'1');await check();
   await page.reload();await page.locator('#guide-title').waitFor();assert.equal(await page.locator('.nav-location').getAttribute('data-position'),'1');
   await action('pause-guidance').click();if(!await nav('journeys').count())await action('back').click();await nav('journeys').click();await page.locator('.journey-card').first().waitFor();assert.match(await page.locator('.journey-card').first().innerText(),/1\s*\//);await check();
   await action('resume-route').click();await page.locator('#guide-title').waitFor();assert.equal(await page.locator('.nav-location').getAttribute('data-position'),'1');
   await action('pause-guidance').click();if(!await nav('catalog').count())await action('back').click();await nav('catalog').click();await page.locator('.program-card').first().waitFor();await check();
   await page.locator('.map-toolbar [data-category="wellness"]:visible').first().click();assert.match(await page.locator('.page-content, #page-content').first().innerText(),/마음·건강/);
   await nav('home').click();await page.locator('.welcome-screen').waitFor();await action('about').click();await page.locator('#data-history .history-list li').first().waitFor();assert.match(await page.locator('#about-content').innerText(),/가상 예시/);
   await action('confirm-erase').click();await action('erase-data').click();await page.locator('#about-dialog').waitFor({state:'hidden'});assert.equal(await local(),null);
   assert.deepEqual(errors,[]);
   assert(requests.every(r=>r.url.startsWith(base)&&r.method==='GET'));
   assert(requests.every(r=>!decodeURIComponent(r.url).includes('장학금')));
   console.log('PASS',mobile?'390×844 mobile emulation':'1440×900 desktop','profile, search, four strategies, route details, safe local demo link, guidance, save/reload/resume, explore, history, erase, request privacy');
  }finally{await ctx.close();}
 }
 console.log('PASS',local?'local preview':'actual HTTPS',health.version,health.dataVersion,paths.length,'API routes, security headers, data isolation');
}finally{await browser?.close();if(server&&server.exitCode===null){const close=once(server,'close');server.kill('SIGTERM');await close;}}
