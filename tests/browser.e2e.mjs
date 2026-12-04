import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root = fileURLToPath(new URL('../',import.meta.url));
const playwrightPath = process.env.STEPNAV_PLAYWRIGHT_MODULE;
const playwright = await import(playwrightPath ? pathToFileURL(resolve(playwrightPath)).href : 'playwright');
// STEPNAV_BROWSER selects the engine: chromium (default), firefox or webkit. Desktop WebKit is not mobile Safari,
// and none of these is a physical device; the results are recorded per engine.
const engine = process.env.STEPNAV_BROWSER || 'chromium';
if (!['chromium','firefox','webkit'].includes(engine)) throw Error('STEPNAV_BROWSER must be chromium, firefox or webkit');
const browserType = playwright[engine] ?? playwright.default?.[engine];
// Firefox has no mobile emulation mode in Playwright; it runs the narrow layout with touch events only.
const narrow = {viewport:{width:390,height:844}, hasTouch:true, deviceScaleFactor:2, ...(engine === 'firefox' ? {} : {isMobile:true})};
const narrowLabel = engine === 'firefox' ? '390×844 narrow viewport with touch' : '390×844 touch emulation';
const webPort = process.env.STEPNAV_WEB_PORT || '18630';
const apiPort = process.env.STEPNAV_API_PORT || '18631';
const base = `http://127.0.0.1:${webPort}`;
const tmp = await mkdtemp(join(tmpdir(),'stepnav-e2e-'));
const server = spawn(process.execPath,['scripts/dev.mjs'],{
  cwd:root,
  env:{...process.env, STEPNAV_WEB_PORT:webPort, STEPNAV_API_PORT:apiPort, STEPNAV_CATALOG_DB:join(tmp,'catalog.sqlite3')},
  stdio:['ignore','pipe','pipe']
});
let logs='';
for (const stream of [server.stdout,server.stderr]) stream.on('data',chunk=>{logs+=chunk;});

async function waitForServer() {
  for (let attempt=0; attempt<80; attempt++) {
    if (server.exitCode!==null) break;
    try {
      const response=await fetch(base+'/api/health',{signal:AbortSignal.timeout(500)});
      if (response.ok && (await response.json()).dataVersion) return;
    } catch {}
    await delay(100);
  }
  throw Error('StepNav did not start');
}

async function verifyJourney(browser,mobile) {
  const context = await browser.newContext(mobile ? narrow : {viewport:{width:1440,height:900}});
  try {
    // Official links are checked through navigation. No external institution is contacted.
    await context.route('https://**/*',route=>route.fulfill({status:200,contentType:'text/plain',body:'Official page fixture'}));
    const page = await context.newPage();
    const errors=[], writes=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',request=>{if(request.url().startsWith(base+'/api/')&&request.method()!=='GET')writes.push(request.url());});
    await page.clock.install({time:new Date('2026-12-06T23:50:00+09:00')});
    const local = () => page.evaluate(()=>JSON.parse(localStorage.getItem('stepnav-v2')));
    const savedNav = mobile ? '.mobile-nav' : '.panel-nav';
    const action = name => page.locator(`[data-action="${name}"]:visible`).first();
    async function saveEnrollment(enrollment) {
      await page.locator('#departure-button').click();
      await page.locator('[data-field="enrollment"]').click();
      await page.locator(`#profile-choice-dialog [value="${enrollment}"]`).check();
      await page.locator('#profile-choice-dialog [type="submit"]').click();
      await page.locator('#profile-dialog [type="submit"]').click();
      await page.locator('#profile-dialog').waitFor({state:'hidden'});
    }

    await page.goto(base);
    await page.locator('.welcome-screen').waitFor();
    assert.equal(await page.locator('#data-mode').isVisible(),false);
    await saveEnrollment('enrolled');
    await page.locator('#destination-query').fill('장학금');
    await page.locator('#destination-query').press('Enter');
    const jpoint = page.locator('.program-card[data-program="j-point"]');
    await jpoint.waitFor();
    assert(await page.locator('.program-card').count() >= 2);
    await jpoint.locator('[data-action="compare-route"]').click();
    assert.equal(await page.locator('.chosen-destination').getAttribute('data-id'),'j-point');
    const marker=page.locator('.map-marker[data-action="compare-route"]:visible:not(.chosen-destination)').first();
    const otherId=await marker.getAttribute('data-id');
    await marker.click();
    assert.equal(await page.locator('.program-card.selected').getAttribute('data-program'),otherId);
    await jpoint.locator('.card-title').click();
    await page.locator('.trip-plan').waitFor();
    assert.match(await page.locator('.trip-condition').innerText(),/추가 확인 필요/);
    if (mobile) {
      // A toast must stay above the docked primary button instead of covering it. Save twice to keep state unchanged.
      for (let i=0;i<2;i++) await action('save').click();
      await page.locator('#toast.visible').waitFor();
      const [toastBox,dockBox]=await Promise.all([page.locator('#toast').boundingBox(),page.locator('#panel-mobile-action').boundingBox()]);
      assert(toastBox.y+toastBox.height<=dockBox.y,`toast ${JSON.stringify(toastBox)} overlaps docked action ${JSON.stringify(dockBox)}`);
    }

    await action('start-guidance').click();
    await page.locator('#guide-title').waitFor();
    assert.equal(await page.locator('#destination-query').isVisible(),false);
    const link=action('open-official');
    const officialUrl=await link.getAttribute('href');
    assert.equal(new URL(officialUrl).hostname,'swuniv.jbnu.ac.kr');
    const [popup]=await Promise.all([page.waitForEvent('popup'),link.click()]);
    await popup.waitForLoadState();
    assert.equal(popup.url(),officialUrl);
    await popup.close();
    assert.deepEqual((await local()).navigation['j-point'].confirmed,[]);
    await action('complete-step').click();
    assert.equal(await page.locator('.nav-location').getAttribute('data-position'),'1');

    await action('pause-guidance').click();
    await page.locator(`${savedNav} [data-view="journeys"]`).click();
    assert.equal((await local()).navigation['j-point'].phase,'paused');
    await action('resume-route').click();
    await page.reload();
    await page.locator('#guide-title').waitFor();
    assert.equal(await page.locator('.nav-location').getAttribute('data-position'),'1');
    assert.deepEqual((await local()).navigation['j-point'].confirmed,['j-point-0']);

    await page.clock.fastForward(11*60*1000);
    await page.locator('.trip-plan .route-gate').waitFor();
    assert.match(await page.locator('.route-gate').innerText(),/마감/);
    assert.equal(await page.locator('[data-action="start-guidance"]').isEnabled(),false);
    await action('reroute').click();
    assert.match(await page.locator('.reroute-reason').innerText(),/마감/);
    const candidates=page.locator('.program-card');
    assert(await candidates.count()>0);
    assert.equal(await candidates.filter({has:page.locator('[data-id="j-point"]')}).count(),0);
    assert.match(await candidates.first().locator('.match-reason').innerText(),/장학/);
    await page.reload();
    const stored=(await local()).navigation['j-point'];
    assert.equal(stored.phase,'rerouting');
    assert.deepEqual(stored.confirmed,['j-point-0']);
    assert(stored.purpose.terms.includes('장학'));

    const alternative=page.locator('.program-card[data-program="campus-scholarships"] .card-title');
    await alternative.click();
    const stepCount=await page.locator('.navigation-step').count();
    await action('start-guidance').click();
    for(let index=0; index<stepCount; index++){
      await action('complete-step').click();
    }
    await page.locator('.completion-panel').waitFor();
    assert.match(await page.locator('.arrival-verification').innerText(),/실제 신청.*승인/);
    assert.deepEqual((await local()).navigation['j-point'].confirmed,['j-point-0']);
    assert.equal((await local()).navigation['campus-scholarships'].phase,'completed');

    await page.goto(base+'/#/route/medical-aid');
    await action('start-guidance').click();
    await action('complete-step').click();
    await action('pause-guidance').click();
    await page.locator(`${savedNav} [data-view="home"]`).click();
    await saveEnrollment('leave');
    await page.goto(base+'/#/route/medical-aid');
    await page.locator('.route-gate').waitFor();
    assert.match(await page.locator('.route-gate').innerText(),/지원 조건/);
    await action('reroute').click();
    assert.match(await page.locator('.empty-state').innerText(),/대안이 없어요/);
    assert.equal((await local()).navigation['medical-aid'].confirmed.length,1);

    const live = await (await page.request.get(base+'/api/catalog')).json();
    const reviewed = live.programs.find(program=>program.welfare?.references?.length);
    assert(reviewed);
    await page.goto(base+'/#/route/'+reviewed.id);
    await page.locator('.route-gate').waitFor();
    assert.match(await page.locator('.route-gate').innerText(),/마감/);
    assert.match(await page.locator('.route-header h1').innerText(),/국가장학금/);
    assert.equal(await page.locator('.application-shortcut').getAttribute('href'),reviewed.source);
    assert.equal(await page.locator('.welfare-app').evaluate(element=>
      getComputedStyle(element).getPropertyValue('--navigation-blue').trim().toLowerCase()),'#2864e8');

    assert.deepEqual(writes,[]);
    assert.deepEqual(errors,[]);
    console.log(`PASS ${mobile?narrowLabel:'1440×900 desktop'}: search, pause/resume, deadline and eligibility rerouting, reload, checkpoints and reviewed national scholarship`);
  } finally {
    await context.close();
  }
}

// Phase 4: composite routes on the map, priority comparison, hand-off between programs and replanning.
const shots = process.env.STEPNAV_SCREENSHOTS;
async function verifyCompositeJourney(browser,mobile) {
  const context = await browser.newContext(mobile ? narrow : {viewport:{width:1440,height:900}});
  try {
    await context.route('https://**/*',route=>route.fulfill({status:200,contentType:'text/plain',body:'Official page fixture'}));
    const page = await context.newPage();
    const errors=[], writes=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',request=>{if(request.url().startsWith(base+'/api/')&&request.method()!=='GET')writes.push(request.url());});
    await page.clock.install({time:new Date('2026-12-03T10:00:00+09:00')});
    const local = () => page.evaluate(()=>JSON.parse(localStorage.getItem('stepnav-v2')));
    const action = name => page.locator(`[data-action="${name}"]:visible`).first();
    const shot = async name => { if(shots) await page.screenshot({path:join(shots,mobile?'mobile':'desktop',`${name}.png`)}); };
    const noOverflow = async () => assert.equal(await page.evaluate(()=>document.querySelector('#panel-scroll').scrollWidth<=document.querySelector('#panel-scroll').clientWidth+1),true);
    await page.goto(base);
    await page.locator('.welcome-screen').waitFor();
    await page.evaluate(()=>{localStorage.setItem('stepnav-v2',JSON.stringify({profile:{schoolId:'jbnu',enrollment:'enrolled',year:'2',major:'cs',interests:['aid']}}));});
    await page.reload();
    await page.locator('#destination-query').fill('장학금');
    await page.locator('#destination-query').press('Enter');
    await page.locator('.journey-suggestion').waitFor();
    await shot('01-suggestion');
    await action('plan-journey').click();
    await page.locator('.plan-route-card').first().waitFor();
    assert(await page.locator('.plan-route-card').count()>=2);
    const stops=await page.locator('.plan-stop').count();
    assert.equal(await page.locator('#map-markers .journey-stop').count(),stops);
    assert.equal(await page.locator('#map-markers .journey-stop.target').getAttribute('data-id'),'j-point');
    assert(await page.locator('#map-markers .journey-stop.target').isVisible());
    assert.match(await page.locator('.plan-position').innerText(),/현재 위치[\s\S]*다음 행동[\s\S]*최종 목표/);
    await noOverflow();
    await shot('02-plan');
    await page.locator('[data-action="select-plan-route"]').nth(1).click();
    assert.equal(await page.locator('[data-action="select-plan-route"]').nth(1).getAttribute('aria-pressed'),'true');
    await action('plan-focus').waitFor();
    await page.locator('[data-action="plan-focus"][data-focus="urgent"]').click();
    assert.equal(await page.locator('[data-focus="urgent"]').getAttribute('aria-pressed'),'true');
    await shot('03-compare');
    await page.locator('[data-action="plan-focus"][data-focus="balanced"]').click();
    await action('start-journey').click();
    await page.locator('#guide-title').waitFor();
    assert.match(await page.locator('.journey-strip').innerText(),/복합 경로 1\//);
    await shot('04-guidance');
    await action('complete-step').click();
    await action('pause-guidance').click();
    await page.clock.fastForward(96*60*60*1000);
    await page.goto(base+'/#/plan');
    await page.locator('.replan-banner').waitFor();
    assert.match(await page.locator('.replan-banner').innerText(),/신청 기한이 지났어요/);
    assert.match(await page.locator('.replan-preserved').innerText(),/1\/3단계/);
    await noOverflow();
    await shot('05-replan');
    await action('accept-replan').click();
    assert(!(await local()).journey.stops.includes('j-point'));
    assert.deepEqual((await local()).navigation['j-point'].confirmed,['j-point-0']);
    await action('start-journey').click();
    await page.locator('#guide-title').waitFor();
    const first=(await local()).journey.stops[0];
    const steps=await page.locator('.guide-itinerary .guide-step').count();
    for(let i=0;i<steps;i++) await action('complete-step').click();
    await page.locator('.completion-panel').waitFor();
    assert.match(await page.locator('.arrival-verification').innerText(),/승인/);
    await shot('06-handoff');
    await action('journey-next').click();
    await page.locator('#guide-title').waitFor();
    assert.match(await page.locator('.journey-strip').innerText(),/복합 경로 2\//);
    assert.equal((await local()).navigation[first].phase,'completed');
    assert.deepEqual(writes,[]);
    assert.deepEqual(errors,[]);
    console.log(`PASS ${mobile?narrowLabel:'1440×900 desktop'}: composite route map, route comparison, hand-off between programs and deadline replanning`);
  } finally {
    await context.close();
  }
}

// Phase 5: several composite journeys, switching, record export/import, data history and request privacy.
async function verifyJourneyRecords(browser,mobile) {
  const options = mobile ? {...narrow, acceptDownloads:true}
    : {viewport:{width:1440,height:900}, acceptDownloads:true};
  const context = await browser.newContext(options);
  const external=[], requests=[], errors=[];
  const situation = {schoolId:'jbnu',enrollment:'enrolled',year:'2',major:'cs',interests:['aid']};
  const watch = page => {
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',request=>{
      const url=request.url();
      if(!url.startsWith(base)){external.push(url);return;}
      requests.push({url, method:request.method(), body:request.postData()});
    });
  };
  try {
    await context.route('https://**/*',route=>route.fulfill({status:200,contentType:'text/plain',body:'Official page fixture'}));
    const page = await context.newPage();
    watch(page);
    await page.clock.install({time:new Date('2026-12-03T10:00:00+09:00')});
    const local = () => page.evaluate(()=>JSON.parse(localStorage.getItem('stepnav-v2')));
    const action = name => page.locator(`[data-action="${name}"]:visible`).first();
    await page.goto(base);
    await page.locator('.welcome-screen').waitFor();
    await page.evaluate(profile=>localStorage.setItem('stepnav-v2',JSON.stringify({profile})),situation);
    await page.reload();
    async function startFor(destination) {
      await page.goto(base+'/#/home');
      await page.locator('#destination-query').fill(destination);
      await page.locator('#destination-query').press('Enter');
      await page.locator('.journey-suggestion').waitFor();
      await action('plan-journey').click();
      await page.locator('.plan-route-card').first().waitFor();
      await action('start-journey').click();
      await page.locator('#guide-title').waitFor();
    }
    await startFor('장학금');
    const first=(await local()).activeJourney;
    await action('complete-step').click();
    await action('pause-guidance').click();
    await startFor('상담');
    const stored=await local();
    assert.equal(stored.journeys.length,2);
    assert.notEqual(stored.activeJourney,first);
    assert.deepEqual(stored.navigation['j-point'].confirmed,['j-point-0'],'the first journey keeps its progress');

    await page.goto(base+'/#/journeys');
    await page.locator('.composite-card').nth(1).waitFor();
    assert.equal(await page.locator('.composite-card').count(),2);
    assert.match(await page.locator('.composite-journey').innerText(),/안내 중/);
    // Keyboard: the switch control is reachable and operable without a pointer.
    await page.locator(`[data-action="activate-journey"][data-id="${first}"]`).focus();
    await page.keyboard.press('Enter');
    await page.locator('.plan-screen').waitFor();
    assert.equal((await local()).activeJourney,first);
    assert.equal(await page.locator('#map-markers .journey-stop.target').getAttribute('data-id'),'j-point','the map guides the switched journey where it was left');
    assert.match(await page.locator('.plan-stop.is-current .plan-stop-progress').innerText(),/1\/3단계/);

    // Data source and change history come from the API, validated in the browser.
    await page.goto(base+'/#/home');
    await page.locator('.welcome-screen').waitFor();
    await page.locator('[data-action="about"]:visible').first().click();
    await page.locator('#data-history .history-list li').first().waitFor();
    assert.equal(await page.locator('#data-history .history-list li').count(),3);
    await page.keyboard.press('Escape');

    await page.goto(base+'/#/journeys');
    await page.locator('.records-panel summary').click();
    const [download]=await Promise.all([page.waitForEvent('download'),action('export').click()]);
    const file=join(tmp,`records-${mobile?'m':'d'}.json`);
    await download.saveAs(file);
    const text=(await import('node:fs')).readFileSync(file,'utf8');
    const record=JSON.parse(text);
    assert.equal(record.journeys.length,2);
    assert(!/"profile"|"enrollment"|"major"|"interests"|"year"/.test(text),'record files carry no situation fields');

    // A second browser profile imports the file and gets both journeys with their progress.
    const other = await browser.newContext(options);
    try {
      const page2 = await other.newPage();
      watch(page2);
      await page2.clock.install({time:new Date('2026-12-03T10:00:00+09:00')});
      await page2.goto(base+'/#/journeys');
      await page2.locator('.journeys-screen').waitFor();
      if(!(await page2.locator('.records-panel').getAttribute('open')!==null)) await page2.locator('.records-panel summary').click();
      await page2.locator('#import-file').setInputFiles(file);
      await page2.locator('.composite-card').nth(1).waitFor();
      const imported=await page2.evaluate(()=>JSON.parse(localStorage.getItem('stepnav-v2')));
      assert.equal(imported.journeys.length,2);
      assert.deepEqual(imported.navigation['j-point'].confirmed,['j-point-0']);
      assert.equal(imported.profile.enrollment??'', '', 'importing does not bring the situation of the other device');
    } finally { await other.close(); }

    // Privacy: only GET requests to StepNav itself, none carrying the situation or the search text.
    assert.deepEqual(requests.filter(r=>r.method!=='GET'),[]);
    const leaks=requests.filter(r=>/enrolled|major|year=|cs\b|%EC%9E%A5%ED%95%99%EA%B8%88|%EC%83%81%EB%8B%B4|장학금|상담/.test(decodeURIComponent(r.url))&&!/\.(js|css|svg|json)$/.test(new URL(r.url).pathname));
    assert.deepEqual(leaks,[]);
    assert(requests.some(r=>r.url.endsWith('/api/changelog')));
    assert.deepEqual(external,[],'no request leaves StepNav unless an official link is opened');
    assert.deepEqual(errors,[]);
    console.log(`PASS ${mobile?narrowLabel:'1440×900 desktop'}: two composite journeys, keyboard switching, data history, record export/import and request privacy`);
  } finally {
    await context.close();
  }
}

let browser;
try {
  await waitForServer();
  const executablePath = process.env.STEPNAV_CHROME;
  browser = await browserType.launch(executablePath ? {executablePath} : {});
  console.log(`Engine: ${engine} ${browser.version()}`);
  await verifyJourney(browser,false);
  await verifyJourney(browser,true);
  await verifyCompositeJourney(browser,false);
  await verifyCompositeJourney(browser,true);
  await verifyJourneyRecords(browser,false);
  await verifyJourneyRecords(browser,true);
} catch (error) {
  process.exitCode=1;
  console.error(error);
  console.error(logs);
} finally {
  await browser?.close();
  if(server.exitCode===null){
    const closed=once(server,'close');
    server.kill('SIGTERM');
    await closed;
  }
  await rm(tmp,{recursive:true,force:true});
}
