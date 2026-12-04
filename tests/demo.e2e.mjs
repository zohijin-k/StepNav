// Final service walk-through (1.0.0-rc.2): the demo script of submission/DEMO_SCRIPT.md, performed in a real browser
// on the production bundle, from the first visit to a completed guidance, on both sides of the 2026-12-06 deadline.
//   Scenario A  2026-12-05  J-Point and the contest are still open
//   Scenario B  2026-12-08  both are closed: the closed program is found by its abbreviation and leads to alternatives
// Each scenario runs at 320×568 (the narrowest supported layout, touch emulation) and at 1440×900.
// STEPNAV_SCREENSHOTS=dir keeps one screenshot per scene: the storyboard for the demo video.
// This is a desktop browser engine with an emulated viewport. It is not a physical phone and not a user study.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root = fileURLToPath(new URL('../',import.meta.url));
const playwrightPath = process.env.STEPNAV_PLAYWRIGHT_MODULE;
const playwright = await import(playwrightPath ? pathToFileURL(resolve(playwrightPath)).href : 'playwright');
const engine = process.env.STEPNAV_BROWSER || 'chromium';
if (!['chromium','firefox','webkit'].includes(engine)) throw Error('STEPNAV_BROWSER must be chromium, firefox or webkit');
const browserType = playwright[engine] ?? playwright.default?.[engine];
const port = process.env.STEPNAV_WEB_PORT || '18660';
const base = `http://127.0.0.1:${port}`;
const shots = process.env.STEPNAV_SCREENSHOTS;
const layouts = [
  {name:'mobile-320', label:'320×568 touch emulation', mobile:true,
    context:{viewport:{width:320,height:568}, hasTouch:true, deviceScaleFactor:2, ...(engine === 'firefox' ? {} : {isMobile:true})}},
  {name:'desktop-1440', label:'1440×900 desktop', mobile:false, context:{viewport:{width:1440,height:900}}}
];
const scenarios = [
  {name:'A-before-deadline', now:'2026-12-05T14:00:00+09:00'},
  {name:'B-after-deadline', now:'2026-12-08T14:00:00+09:00'}
];
const server = spawn(process.execPath,['scripts/preview.mjs'],{
  cwd:root, env:{...process.env, STEPNAV_WEB_PORT:port, STEPNAV_ENV:'staging'}, stdio:['ignore','pipe','pipe']
});
let logs='';
for (const stream of [server.stdout,server.stderr]) stream.on('data',chunk=>{logs+=chunk;});

async function waitForServer() {
  for (let attempt=0; attempt<80; attempt++) {
    if (server.exitCode!==null) break;
    try {
      const response=await fetch(base+'/api/health',{signal:AbortSignal.timeout(500)});
      if (response.ok) return response.json();
    } catch {}
    await delay(100);
  }
  throw Error('StepNav preview did not start');
}

async function walk(browser, scenario, layout) {
  const context = await browser.newContext(layout.context);
  const errors=[], external=[], sent=[];
  try {
    // Official pages are opened through navigation only; the fixture answers instead of the institution.
    await context.route('https://**/*',route=>route.fulfill({status:200,contentType:'text/plain',body:'Official page fixture'}));
    const page = await context.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',request=>{
      const url=request.url();
      if(!url.startsWith(base)){if(!url.startsWith('https://'))external.push(url);return;}
      sent.push({url,method:request.method()});
    });
    await page.clock.install({time:new Date(scenario.now)});
    const local = () => page.evaluate(()=>JSON.parse(localStorage.getItem('stepnav-v2')));
    const action = name => page.locator(`[data-action="${name}"]:visible`).first();
    let scene = 0;
    // Every scene must fit the viewport: no horizontal scrolling of the page or of the panel.
    const check = async name => {
      scene++;
      const fits = await page.evaluate(()=>{
        const panel=document.querySelector('#panel-scroll');
        return document.documentElement.scrollWidth<=window.innerWidth+1&&(!panel||panel.scrollWidth<=panel.clientWidth+1);
      });
      assert.equal(fits,true,`${scenario.name} ${layout.name} ${name}: horizontal overflow`);
      if (!shots) return;
      const dir = join(shots, scenario.name, layout.name);
      mkdirSync(dir, {recursive:true});
      // The page clock is controlled by the test: let a transient toast (2.8 s) expire so it does not cover the scene.
      if (name !== 'after-erase') await page.clock.runFor(3000);
      await page.waitForTimeout(250);
      await page.screenshot({path:join(dir, `${String(scene).padStart(2,'0')}-${name}.png`)});
    };
    const choose = async (field, value) => {
      await page.locator(`[data-field="${field}"]`).click();
      await page.locator(`#profile-choice-dialog [value="${value}"]`).check();
      await page.locator('#profile-choice-dialog [type="submit"]').click();
    };
    const search = async text => {
      await page.goto(base+'/#/home');
      await page.locator('#destination-query').fill(text);
      await page.locator('#destination-query').press('Enter');
    };
    const guideOneStep = async () => {
      await action('start-guidance').click();
      await page.locator('#guide-title').waitFor();
      const link = action('open-official');
      const officialUrl = await link.getAttribute('href');
      assert.match(officialUrl,/^https:\/\//);
      const [popup] = await Promise.all([page.waitForEvent('popup'),link.click()]);
      await popup.waitForLoadState();
      assert.equal(popup.url(),officialUrl,'the official page opens in a new tab');
      await popup.close();
      await check('guidance-current-step');
      await action('complete-step').click();
      assert.equal(await page.locator('.nav-location').getAttribute('data-position'),'1','the position on the map follows the confirmation');
      await check('guidance-next-step');
      await page.reload();
      await page.locator('#guide-title').waitFor();
      assert.equal(await page.locator('.nav-location').getAttribute('data-position'),'1','guidance resumes where it stopped');
    };

    // 1. First visit: the virtual welfare map and the three-step guide, nothing stored.
    await page.goto(base);
    await page.locator('.welcome-screen').waitFor();
    assert.equal(await page.locator('.first-steps').isVisible(),true);
    assert.equal(await page.evaluate(()=>localStorage.getItem('stepnav-v2')),null);
    assert.equal(await page.locator('.welfare-app').evaluate(element=>getComputedStyle(element).getPropertyValue('--navigation-blue').trim().toLowerCase()),'#2864e8','brand colour');
    await check('first-visit');

    // 2. Departure: my situation, four choices, kept on this device only.
    await page.locator('#departure-button').click();
    await page.locator('#profile-dialog[open]').waitFor();
    await choose('enrollment','enrolled');
    await choose('year','2');
    await choose('major','cs');
    await page.locator('#profile-form [name="interests"][value="aid"]').check({force:true});
    await check('my-situation');
    await page.locator('#profile-dialog [type="submit"]').click();
    await page.locator('#profile-dialog').waitFor({state:'hidden'});
    assert.deepEqual((await local()).profile,{schoolId:'jbnu',enrollment:'enrolled',year:'2',major:'cs',interests:['aid']});

    // 3. Destination “장학금”: candidates with their ranking grounds.
    await search('장학금');
    await page.locator('.program-card').first().waitFor();
    const found = await page.locator('.program-card').evaluateAll(cards=>cards.map(card=>card.dataset.program));
    assert(found.length>=3);
    assert.equal(found.includes('j-point'),scenario.name.startsWith('A'),'J-Point is offered only while it is open');
    await page.locator('.rank-grounds summary').first().click();
    await check('destination-results');

    if (scenario.name.startsWith('A')) {
      // 4A. J-Point route on the map: conditions, official source, deadline. Then one guided step and a reload.
      assert.equal(found[0],'j-point','the nearest deadline that fits comes first');
      await page.locator('.program-card[data-program="j-point"] .card-title').click();
      await page.locator('.trip-plan').waitFor();
      assert.equal(await page.locator('.route-gate').count(),0);
      assert.equal(new URL(await page.locator('.application-shortcut').getAttribute('href')).hostname,'swuniv.jbnu.ac.kr');
      await check('route-on-the-map');
      await action('route-info').click();
      await page.locator('#route-info-dialog[open]').waitFor();
      await page.locator('#route-info-dialog summary',{hasText:'공식 자료'}).click();
      assert.match(await page.locator('#route-info-dialog').innerText(),/자료 확인일 2026-12-02/,'the date the official source was checked is shown');
      assert.equal(new URL(await page.locator('#route-info-dialog .source-link').getAttribute('href')).hostname,'swuniv.jbnu.ac.kr');
      await check('conditions-source-checked-date');
      await page.keyboard.press('Escape');
      await guideOneStep();
    } else {
      // 4B. The closed program found by its abbreviation leads to the alternatives of its purpose (fixed in rc.2).
      await search('J-Point');
      await page.locator('.empty-state').waitFor();
      assert.match(await page.locator('.empty-state').innerText(),/접수 중인 제도가 없어요/);
      await check('abbreviation-only-closed');
      await action('include-closed').click();
      await page.locator('.program-card[data-program="j-point"] .card-title').click();
      await page.locator('.trip-plan .route-gate').waitFor();
      assert.match(await page.locator('.route-gate').innerText(),/마감/);
      const reroute = action('reroute');
      const offered = Number((await reroute.innerText()).match(/\((\d+)개\)/)?.[1]);
      assert(offered>=2);
      await check('closed-route-offers-alternatives');
      await reroute.click();
      await page.locator('.reroute-reason').waitFor();
      assert.equal(await page.locator('.program-card').count(),offered);
      assert.match(await page.locator('.program-card').first().locator('.match-reason').innerText(),/장학/);
      await check('alternatives-after-deadline');
      // Guidance on a standing service instead.
      await search('상담');
      await page.locator('.program-card[data-program="personal-counseling"] .card-title').click();
      await page.locator('.trip-plan').waitFor();
      await check('route-on-the-map');
      await guideOneStep();
    }

    // 5. My routes: the paused route is listed and can be continued.
    await action('pause-guidance').click();
    await page.goto(base+'/#/journeys');
    await page.locator('.journeys-screen').waitFor();
    assert(await page.locator('.journey-card').count()>=1);
    await check('my-routes');

    // 6. Composite route: several programs in order, compared by strategy.
    await search('장학금');
    await page.locator('.journey-suggestion').waitFor();
    await action('plan-journey').click();
    await page.locator('.plan-route-card').first().waitFor();
    assert(await page.locator('.plan-route-card').count()>=2);
    assert.equal(await page.locator('.plan-route-card.selected .route-grounds dt').count(),6,'six score factors are shown');
    await check('composite-route-comparison');

    // 7. The situation changes to a leave of absence: the reason is shown and progress is kept.
    await page.goto(base+'/#/home');
    await page.locator('#departure-button').click();
    await page.locator('#profile-dialog[open]').waitFor();
    await choose('enrollment','leave');
    await page.locator('#profile-dialog [type="submit"]').click();
    await page.locator('#profile-dialog').waitFor({state:'hidden'});
    const blocked = scenario.name.startsWith('A') ? 'j-point' : 'medical-aid';
    if (scenario.name.startsWith('A')) {
      // The way the demo script goes: My routes lists the route as blocked, its button reads “경로 확인”.
      await page.goto(base+'/#/journeys');
      const button = page.locator('.journey-actions [data-id="j-point"]:visible').first();
      assert.equal((await button.innerText()).trim(),'경로 확인');
      await button.click();
    } else await page.goto(base+'/#/route/'+blocked);
    await page.locator('.route-gate').waitFor();
    assert.match(await page.locator('.route-gate').innerText(),/지원 조건/);
    assert.equal(await page.locator('[data-action="start-guidance"]').isEnabled(),false);
    await check('situation-changed-blocked');
    if (scenario.name.startsWith('A')) {
      const reroute = action('reroute');
      const offered = Number((await reroute.innerText()).match(/\((\d+)개\)/)?.[1]);
      assert(offered>=1);
      await reroute.click();
      await page.locator('.reroute-reason').waitFor();
      assert.match(await page.locator('.reroute-reason').innerText(),/지원 조건/);
      assert.equal(await page.locator('.program-card').count(),offered);
      assert.deepEqual((await local()).navigation['j-point'].confirmed,['j-point-0'],'the earlier confirmation is kept');
      await check('alternatives-for-new-situation');
    }

    // 8. Trust: data version, change history, privacy; then everything stored is erased.
    await page.goto(base+'/#/home');
    await page.locator('.welcome-screen').waitFor();
    await action('about').click();
    await page.locator('#data-history .history-list li').first().waitFor();
    assert.match(await page.locator('#about-content').innerText(),/서버로 보내지 않고/);
    await check('about-data-and-privacy');
    await action('confirm-erase').click();
    await action('erase-data').click();
    await page.locator('#about-dialog').waitFor({state:'hidden'});
    await page.locator('.first-steps').waitFor();
    assert.equal(await page.evaluate(()=>localStorage.getItem('stepnav-v2')),null);
    await check('after-erase');

    if (scenario.name.startsWith('A')) {
      // 9A. Optional closing scene of the script: a recruitment that closed in September, no clock change needed.
      await search('I유형');
      await page.locator('.empty-state').waitFor();
      assert.match(await page.locator('.empty-state').innerText(),/접수 중인 제도가 없어요/);
      await action('include-closed').click();
      await page.locator('.program-card .card-title').first().click();
      await page.locator('.trip-plan .route-gate').waitFor();
      assert.match(await page.locator('.trip-plan').innerText(),/2026학년도 2학기 2차 국가장학금 I유형/);
      assert.match(await page.locator('.route-gate').innerText(),/마감/);
      const reroute = action('reroute');
      const offered = Number((await reroute.innerText()).match(/\((\d+)개\)/)?.[1]);
      assert.equal(offered,5,'the script says five alternatives');
      await check('long-closed-recruitment');
      await reroute.click();
      await page.locator('.reroute-reason').waitFor();
      assert.equal(await page.locator('.program-card').count(),offered);
      await check('alternatives-for-closed-recruitment');
    }

    // Nothing about the student left the device, and nothing but StepNav was contacted.
    assert.deepEqual(sent.filter(r=>r.method!=='GET'),[]);
    assert.deepEqual(sent.filter(r=>/enrolled|leave|장학금|상담|J-Point|I유형|%EC%9E%A5%ED%95%99|%EC%83%81%EB%8B%B4|%EC%9C%A0%ED%98%95/i.test(r.url)&&!/\.(js|css|svg|json)$/.test(new URL(r.url).pathname)),[]);
    assert.deepEqual(external,[]);
    assert.deepEqual(errors,[]);
    console.log(`PASS ${scenario.name} · ${layout.label}: ${scene} scenes — first visit, situation, search, route, guidance with reload, my routes, composite comparison, changed situation, data provenance, erase`);
  } finally {
    await context.close();
  }
}

let browser;
try {
  const health = await waitForServer();
  browser = await browserType.launch(process.env.STEPNAV_CHROME ? {executablePath:process.env.STEPNAV_CHROME} : {});
  console.log(`Engine: ${engine} ${browser.version()} · StepNav ${health.version} · data ${health.dataVersion}`);
  for (const scenario of scenarios) for (const layout of layouts) await walk(browser, scenario, layout);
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
}
