// Release-candidate journey against the production bundle (dist/server/index.js) in a real browser.
// Unlike browser.e2e.mjs, no FastAPI runs here: the Worker serves the screen, the data and the API, as in production.
// Covers the whole student journey plus what a release must survive: enforced Content-Security-Policy,
// deletion of stored records, network and data-load failures with recovery, and the outdated-data notice.
// STEPNAV_BROWSER selects chromium (default), firefox or webkit. This is not a physical device or mobile Safari.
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
const port = process.env.STEPNAV_WEB_PORT || '18650';
const base = `http://127.0.0.1:${port}`;
// STEPNAV_SCREENSHOTS=dir keeps review screenshots of the release-specific states, per engine and layout.
const shots = process.env.STEPNAV_SCREENSHOTS;
const narrow = {viewport:{width:390,height:844}, hasTouch:true, deviceScaleFactor:2, ...(engine === 'firefox' ? {} : {isMobile:true})};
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

async function releaseJourney(browser,mobile) {
  const context = await browser.newContext({...(mobile ? narrow : {viewport:{width:1440,height:900}}), acceptDownloads:true});
  const label = mobile ? (engine === 'firefox' ? '390×844 narrow viewport with touch' : '390×844 touch emulation') : '1440×900 desktop';
  const errors=[], violations=[], consoleCsp=[], requests=[], external=[];
  try {
    // Official links are checked through navigation only. No institution is contacted.
    await context.route('https://**/*',route=>route.fulfill({status:200,contentType:'text/plain',body:'Official page fixture'}));
    await context.exposeBinding('__stepnavCsp',(source,detail)=>{violations.push(detail);});
    await context.addInitScript(()=>document.addEventListener('securitypolicyviolation',event=>window.__stepnavCsp(`${event.violatedDirective} ${event.blockedURI}`)));
    const watch = page => {
      page.on('pageerror',error=>errors.push(error.message));
      page.on('console',message=>{if(message.type()==='error'&&/content.security.policy|refused to/i.test(message.text()))consoleCsp.push(message.text());});
      page.on('request',request=>{
        const url=request.url();
        if(!url.startsWith(base)){if(!url.startsWith('https://'))external.push(url);return;}
        requests.push({url,method:request.method()});
      });
    };
    const page = await context.newPage();
    watch(page);
    await page.clock.install({time:new Date('2026-12-04T10:00:00+09:00')});
    const stored = () => page.evaluate(()=>localStorage.getItem('stepnav-v2'));
    const local = async () => JSON.parse(await stored());
    const action = name => page.locator(`[data-action="${name}"]:visible`).first();
    const shot = async (name, target = page) => {
      if (!shots) return;
      const dir = join(shots, engine, mobile ? 'mobile' : 'desktop');
      mkdirSync(dir, {recursive:true});
      await target.waitForTimeout(250);
      await target.screenshot({path:join(dir, name + '.png')});
    };

    // 1. First visit on the production bundle: security headers, first-visit guide, no warnings.
    const response = await page.goto(base);
    const headers = response.headers();
    assert.match(headers['content-security-policy'],/default-src 'none'.*frame-ancestors 'none'/);
    assert.equal(headers['x-frame-options'],'DENY');
    assert.equal(headers['x-content-type-options'],'nosniff');
    assert.match(headers['x-robots-tag']||'',/noindex/,'a staging preview is kept out of search indexes');
    await page.locator('.welcome-screen').waitFor();
    assert.equal(await page.locator('.first-steps').isVisible(),true);
    assert.equal(await page.locator('#data-mode').isVisible(),false);
    assert.equal(await page.locator('#data-age').isVisible(),false,'fresh data carries no outdated notice');
    assert.equal(await stored(),null,'nothing is stored before the student does something');
    await shot('01-first-visit');

    // 2. Situation → destination → route → guidance → official page → confirmation → reload.
    await page.locator('#departure-button').click();
    await page.locator('[data-field="enrollment"]').click();
    await page.locator('#profile-choice-dialog [value="enrolled"]').check();
    await page.locator('#profile-choice-dialog [type="submit"]').click();
    await page.locator('#profile-dialog [type="submit"]').click();
    await page.locator('#profile-dialog').waitFor({state:'hidden'});
    await page.locator('#destination-query').fill('장학금');
    await page.locator('#destination-query').press('Enter');
    const card = page.locator('.program-card[data-program="j-point"]');
    await card.waitFor();
    await card.locator('.card-title').click();
    await page.locator('.trip-plan').waitFor();
    assert.equal(await page.locator('.freshness-note').count(),0);
    await action('start-guidance').click();
    await page.locator('#guide-title').waitFor();
    const link = action('open-official');
    const officialUrl = await link.getAttribute('href');
    assert.equal(await link.getAttribute('rel'),'noopener noreferrer');
    const [popup] = await Promise.all([page.waitForEvent('popup'),link.click()]);
    await popup.waitForLoadState();
    assert.equal(popup.url(),officialUrl);
    assert.equal(await popup.evaluate(()=>window.opener),null,'an official page cannot reach back into StepNav');
    await popup.close();
    await action('complete-step').click();
    await page.reload();
    await page.locator('#guide-title').waitFor();
    assert.deepEqual((await local()).navigation['j-point'].confirmed,['j-point-0']);

    // 3. Composite route through the bundled router.
    await page.goto(base+'/#/home');
    await page.locator('#destination-query').fill('장학금');
    await page.locator('#destination-query').press('Enter');
    await page.locator('.journey-suggestion').waitFor();
    await action('plan-journey').click();
    await page.locator('.plan-route-card').first().waitFor();
    await action('start-journey').click();
    await page.locator('#guide-title').waitFor();
    assert.equal((await local()).journeys.length,1);

    // 4. Data provenance from the Worker API, then deletion of everything stored.
    await page.goto(base+'/#/home');
    await page.locator('.welcome-screen').waitFor();
    await action('about').click();
    await page.locator('#data-history .history-list li').first().waitFor();
    assert.match(await page.locator('#about-content').innerText(),/서버로 보내지 않고/);
    assert.notEqual(await stored(),null);
    await shot('02-about-data-and-privacy');
    await action('confirm-erase').click();
    await shot('03-erase-confirmation');
    await action('erase-data').click();
    await page.locator('#about-dialog').waitFor({state:'hidden'});
    assert.equal(await stored(),null,'the stored record is removed, not replaced by an empty one');
    await page.locator('.first-steps').waitFor();
    await shot('04-after-erase');
    await page.reload();
    await page.locator('.first-steps').waitFor();
    assert.equal(await stored(),null);
    assert.deepEqual(await page.evaluate(()=>[document.cookie,sessionStorage.length,Object.keys(localStorage).filter(key=>key!=='stepnav-theme')]),['',0,[]]);

    // 5. API failure → bundled data with a notice → recovery once the server answers again.
    await context.route('**/api/catalog',route=>route.abort());
    await page.reload();
    await page.locator('.welcome-screen').waitFor();
    assert.equal(await page.locator('#data-mode').isVisible(),true,'falling back to the bundled catalog is announced');
    await shot('05-api-failure-bundled-data');
    await context.unroute('**/api/catalog');
    await page.clock.fastForward(31_000);
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.locator('#data-mode').waitFor({state:'hidden'});

    // 6. Total data-load failure → explicit error with retry → manual retry and automatic retry when back online.
    for (const recover of ['button','online']) {
      await context.route('**/api/catalog',route=>route.abort());
      await context.route('**/data/catalog.json',route=>route.abort());
      await page.reload();
      await page.locator('[data-action="reload"]').waitFor();
      assert.match(await page.locator('#page-content').innerText(),/불러오지 못했어요/);
      if (recover==='button') await shot('06-data-load-failure-retry');
      await context.unroute('**/api/catalog');
      await context.unroute('**/data/catalog.json');
      if (recover==='button') await page.locator('[data-action="reload"]').click();
      else await page.evaluate(()=>window.dispatchEvent(new Event('online')));
      await page.locator('.welcome-screen').waitFor();
      assert.equal(await page.locator('#data-mode').isVisible(),false);
    }

    // 7. Outdated data is announced: the same bundle opened 48 days after its last check.
    const later = await context.newPage();
    watch(later);
    await later.clock.install({time:new Date('2027-01-20T10:00:00+09:00')});
    await later.goto(base+'/#/catalog');
    await later.locator('.program-card').first().waitFor();
    assert.match(await later.locator('#data-age').innerText(),/48일/);
    await later.goto(base+'/#/route/personal-counseling');
    await later.locator('.trip-plan').waitFor();
    assert.match(await later.locator('.freshness-note').innerText(),/49일.*공식 안내에서 최신 내용을 확인/s);
    assert.equal(await later.locator('#data-age').isVisible(),false,'one notice per screen');
    await shot('07-outdated-data-notice',later);
    await later.close();

    // 7b. (1.0.0-rc.2) After the deadline, a program found by its abbreviation still leads to the alternatives
    //     of its welfare purpose, and the list shows exactly what the button announced.
    const closed = await context.newPage();
    watch(closed);
    await closed.clock.install({time:new Date('2026-12-07T10:00:00+09:00')});
    await closed.goto(base+'/#/home');
    await closed.locator('.welcome-screen').waitFor();
    await closed.locator('#destination-query').fill('J-Point');
    await closed.locator('#destination-query').press('Enter');
    await closed.locator('.empty-state').waitFor();
    assert.match(await closed.locator('.empty-state').innerText(),/접수 중인 제도가 없어요/,'a closed program is not listed as open');
    await closed.locator('[data-action="include-closed"]:visible').first().click();
    await closed.locator('.program-card[data-program="j-point"] .card-title').click();
    await closed.locator('.trip-plan .route-gate').waitFor();
    assert.match(await closed.locator('.route-gate').innerText(),/마감/);
    const rerouteButton = closed.locator('[data-action="reroute"]:visible').first();
    const offered = Number((await rerouteButton.innerText()).match(/\((\d+)개\)/)?.[1]);
    assert(offered>=2,'the closed route announces its alternatives');
    await shot('08-closed-program-by-abbreviation',closed);
    await rerouteButton.click();
    await closed.locator('.reroute-reason').waitFor();
    assert.equal(await closed.locator('.empty-state').count(),0);
    assert.equal(await closed.locator('.program-card').count(),offered);
    assert.equal(await closed.locator('.program-card[data-program="j-point"]').count(),0);
    assert.match(await closed.locator('.program-card').first().locator('.match-reason').innerText(),/장학/);
    await shot('09-alternatives-after-deadline',closed);
    await closed.close();

    // 8. Privacy and policy: read-only requests, nothing about the student in any URL, no third-party request.
    assert.deepEqual(requests.filter(r=>r.method!=='GET'),[]);
    assert.deepEqual(requests.filter(r=>/enrolled|장학금|%EC%9E%A5%ED%95%99/.test(r.url)),[]);
    assert.deepEqual(external,[]);
    assert.deepEqual(errors,[]);
    assert.deepEqual([violations,consoleCsp],[[],[]],'the whole journey runs inside the Content-Security-Policy');
    // Canary: the policy is really enforced by this engine (an injected inline script must not run).
    await page.evaluate(()=>{const script=document.createElement('script');script.textContent='window.__inlineRan=true';document.head.append(script);});
    await page.waitForFunction(()=>true);
    assert.equal(await page.evaluate(()=>window.__inlineRan),undefined,'inline script injection is blocked');
    for (let i=0;i<20&&!violations.length;i++) await delay(50);
    assert.equal(violations.length>0,true,'the blocked injection is reported as a policy violation');
    console.log(`PASS ${label}: production bundle journey, CSP enforced, records erased, API/data failure recovery, outdated-data notice, closed-program alternatives by abbreviation, request privacy`);
  } finally {
    await context.close();
  }
}

let browser;
try {
  const health = await waitForServer();
  assert.equal(health.environment,'staging');
  browser = await browserType.launch(process.env.STEPNAV_CHROME ? {executablePath:process.env.STEPNAV_CHROME} : {});
  console.log(`Engine: ${engine} ${browser.version()} · StepNav ${health.version} · data ${health.dataVersion}`);
  await releaseJourney(browser,false);
  await releaseJourney(browser,true);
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
