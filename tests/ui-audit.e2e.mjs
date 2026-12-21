// Responsive and accessibility audit in a real Chromium.
// Measures, for each screen of the main journey and each viewport width:
//   - horizontal overflow of the page and of the panel
//   - touch targets (WCAG 2.5.8 minimum 24×24 CSS px; StepNav's own target is 44×44 for controls)
//   - text contrast against the effective background (WCAG 1.4.3: 4.5:1, large text 3:1)
//   - controls without an accessible name
//   - a visible focus indicator for keyboard users
// This is an automated measurement. It does not replace testing with assistive technology or real devices.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdirSync, writeFileSync} from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {focusVisible, measure} from './support/audit-measure.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const playwrightPath = process.env.STEPNAV_PLAYWRIGHT_MODULE;
const playwright = await import(playwrightPath ? pathToFileURL(resolve(playwrightPath)).href : 'playwright');
// STEPNAV_BROWSER: chromium (default), firefox or webkit. Firefox has no mobile emulation mode; it gets touch + viewport only.
const engine = process.env.STEPNAV_BROWSER || 'chromium';
if (!['chromium','firefox','webkit'].includes(engine)) throw Error('STEPNAV_BROWSER must be chromium, firefox or webkit');
const browserType = playwright[engine] ?? playwright.default?.[engine];
const webPort = process.env.STEPNAV_WEB_PORT || '18640';
const apiPort = process.env.STEPNAV_API_PORT || '18641';
const base = `http://127.0.0.1:${webPort}`;
const shots = process.env.STEPNAV_SCREENSHOTS;
const report = process.env.STEPNAV_AUDIT_REPORT;
const tmp = await mkdtemp(join(tmpdir(),'stepnav-audit-'));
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

const viewports = [
  {name:'320', width:320, height:568, mobile:true},
  {name:'390', width:390, height:844, mobile:true},
  {name:'768', width:768, height:1024, mobile:true},
  {name:'1024', width:1024, height:768, mobile:false},
  {name:'1440', width:1440, height:900, mobile:false}
];
const profile = {schoolId:'jbnu', enrollment:'enrolled', year:'2', major:'cs', interests:['aid']};
// Phase 5: two saved composite journeys built with the real router, so the journeys screen shows a list.
const {planWelfareRoutes, journeySnapshot} = await import(new URL('../lib/welfare-router.js', import.meta.url));
const {saveJourney, activateJourney} = await import(new URL('../lib/navigation.js', import.meta.url));
const catalogFile = JSON.parse((await import('node:fs')).readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
const journeyFor = destination => {
  const plan = planWelfareRoutes(catalogFile, {profile, goal:{destination}, now:new Date()});
  return journeySnapshot(catalogFile, plan, plan.routes[0], profile);
};
let savedJourneys = saveJourney({journeys:[], activeJourney:null}, journeyFor('장학금'));
savedJourneys = saveJourney(savedJourneys, journeyFor('상담'));
savedJourneys = activateJourney(savedJourneys, savedJourneys.journeys[0].id);
const leave = {schoolId:'jbnu', enrollment:'leave', year:'2', major:'', interests:[]};

// Each screen starts from a stored state and a hash; `prepare` performs the clicks that reach it.
const screens = [
  {name:'01-first-visit', seed:null, hash:'#/home', ready:'.welcome-screen'},
  {name:'02-profile', seed:null, hash:'#/home', ready:'.welcome-screen', prepare:async page=>{
    await page.locator('#departure-button').click();
    await page.locator('#profile-dialog[open]').waitFor();
  }},
  {name:'03-results', seed:{profile}, hash:'#/home', ready:'.welcome-screen', prepare:async page=>{
    await page.locator('#destination-button').click();
    await page.locator('#destination-query').fill('장학금');
    await page.locator('#destination-query').press('Enter');
    await page.locator('.program-card').first().waitFor();
  }},
  {name:'04-no-results', seed:{profile}, hash:'#/home', ready:'.welcome-screen', prepare:async page=>{
    await page.locator('#destination-button').click();
    await page.locator('#destination-query').fill('zzqq없는목적지');
    await page.locator('#destination-query').press('Enter');
    await page.locator('.empty-state').waitFor();
  }},
  {name:'05-plan', seed:{profile}, hash:'#/home', ready:'.welcome-screen', prepare:async page=>{
    await page.locator('#destination-button').click();
    await page.locator('#destination-query').fill('장학금');
    await page.locator('#destination-query').press('Enter');
    await page.locator('[data-action="plan-journey"]:visible').first().click();
    await page.locator('.plan-route-card').first().waitFor();
  }},
  {name:'06-route-detail', seed:{profile:leave}, hash:'#/route/personal-counseling', ready:'.trip-plan'},
  {name:'07-route-info', seed:{profile:leave}, hash:'#/route/personal-counseling', ready:'.trip-plan', prepare:async page=>{
    await page.locator('[data-action="route-info"]:visible').first().click();
    await page.locator('#route-info-dialog[open]').waitFor();
  }},
  {name:'08-guidance', seed:{recordVersion:3, profile:leave, saved:['personal-counseling'], lastRoute:'personal-counseling',
    navigation:{'personal-counseling':{phase:'active', confirmed:['personal-counseling-0'], opened:[]}}},
    hash:'#/route/personal-counseling', ready:'#guide-title'},
  {name:'09-completed', seed:{recordVersion:3, profile:leave, saved:['personal-counseling'], lastRoute:'personal-counseling',
    navigation:{'personal-counseling':{phase:'completed', confirmed:['personal-counseling-0','personal-counseling-1','personal-counseling-2'], opened:[]}}},
    hash:'#/route/personal-counseling', ready:'.completion-panel'},
  {name:'10-blocked', seed:{profile:leave}, hash:'#/route/medical-aid', ready:'.route-gate'},
  {name:'11-journeys', seed:{recordVersion:3, profile, saved:['personal-counseling','j-point'],
    navigation:{'personal-counseling':{phase:'paused', confirmed:['personal-counseling-0'], opened:[]}}},
    hash:'#/journeys', ready:'.journeys-screen'},
  {name:'12-catalog', seed:{profile}, hash:'#/catalog', ready:'.program-card'},
  {name:'14-journey-list', seed:{recordVersion:3, profile, ...savedJourneys}, hash:'#/journeys', ready:'.composite-card'},
  {name:'15-closed-only', seed:{profile}, hash:'#/home', ready:'.welcome-screen', prepare:async page=>{
    await page.locator('#destination-button').click();
    await page.locator('#destination-query').fill('I유형');
    await page.locator('#destination-query').press('Enter');
    await page.locator('.empty-state').waitFor();
  }},
  {name:'16-rank-grounds', seed:{profile}, hash:'#/catalog', ready:'.program-card', prepare:async page=>{
    await page.locator('#destination-button').click();
    await page.locator('#destination-query').fill('장학금');
    await page.locator('#destination-query').press('Enter');
    await page.locator('.rank-grounds summary').first().click();
  }},
  {name:'13-about', seed:{profile}, hash:'#/home', ready:'.welcome-screen', prepare:async page=>{
    await page.locator('[data-action="about"]:visible').first().click();
    await page.locator('#about-dialog[open]').waitFor();
  }}
];

const results = [];
let browser;
try {
  await waitForServer();
  const executablePath = process.env.STEPNAV_CHROME;
  browser = await browserType.launch(executablePath ? {executablePath} : {});
  console.log(`Engine: ${engine} ${browser.version()}`);
  // Canary: a page with one known defect of each kind. If the measurement stops detecting them,
  // a clean report would be meaningless, so the audit fails before looking at StepNav.
  {
    const page = await browser.newPage({viewport:{width:320, height:568}});
    await page.setContent(`<!doctype html><body style="margin:0;background:#fff">
      <p style="color:#bbb;font-size:14px">low contrast text</p>
      <button style="width:20px;height:20px;padding:0">x</button>
      <button style="width:40px;height:40px;padding:0" aria-label="below own target"></button>
      <button style="width:48px;height:48px"></button>
      <div style="width:400px;height:10px"></div></body>`);
    const canary = await page.evaluate(measure, {minTarget:24, ownTarget:44});
    await page.close();
    for (const key of ['overflow','smallTargets','belowOwnTarget','contrast','unnamed']) assert(canary[key].length > 0, `audit canary: ${key} is not detected`);
    console.log('Audit canary detected overflow, small targets, below-44 targets, low contrast and an unnamed control.');
  }
  const schemes = (process.env.STEPNAV_AUDIT_SCHEMES || 'light,dark').split(',');
  for (const scheme of schemes) for (const viewport of viewports) {
    const context = await browser.newContext({
      viewport:{width:viewport.width, height:viewport.height}, colorScheme:scheme,
      ...(viewport.mobile ? {hasTouch:true, deviceScaleFactor:2, ...(engine === 'firefox' ? {} : {isMobile:true})} : {})
    });
    await context.route('https://**/*', route => route.fulfill({status:200, contentType:'text/plain', body:'Official page fixture'}));
    try {
      for (const screen of screens) {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.clock.install({time:new Date('2026-12-03T10:00:00+09:00')});
        // Seed storage before the app's scripts run, so the first render already reflects the stored state.
        await page.addInitScript(seed => {
          if (sessionStorage.getItem('audit-seeded')) return;
          sessionStorage.setItem('audit-seeded', '1');
          localStorage.clear();
          if (seed) localStorage.setItem('stepnav-v2', JSON.stringify(seed));
        }, screen.seed);
        await page.goto(base + '/' + screen.hash);
        await page.locator(screen.ready).first().waitFor({timeout:8000});
        if (screen.prepare) await screen.prepare(page);
        await page.waitForTimeout(250);
        const findings = await page.evaluate(measure, {minTarget:24, ownTarget:44});
        findings.focus = screen.name === '01-first-visit' ? await focusVisible(page) : [];
        findings.errors = errors;
        results.push({scheme, viewport:viewport.name, screen:screen.name, ...findings});
        if (shots && (scheme === 'light' || ['320','1440'].includes(viewport.name))) {
          const dir = join(shots, scheme, viewport.name);
          mkdirSync(dir, {recursive:true});
          await page.screenshot({path:join(dir, screen.name + '.png')});
        }
        await page.close();
      }
    } finally {
      await context.close();
    }
  }
  const total = key => results.reduce((sum, r) => sum + r[key].length, 0);
  const summary = Object.fromEntries(['overflow','smallTargets','belowOwnTarget','contrast','unnamed','focus','errors'].map(key => [key, total(key)]));
  console.log(`Audited ${results.length} screen states (${screens.length} screens × ${viewports.length} widths × ${schemes.length} color schemes).`);
  console.log(JSON.stringify(summary));
  for (const key of ['overflow','smallTargets','contrast','unnamed','focus','errors']) {
    const rows = results.filter(r => r[key].length);
    if (!rows.length) continue;
    console.log(`\n${key}:`);
    const unique = new Map();
    for (const r of rows) for (const item of r[key]) {
      const k = item.replace(/\d+(\.\d+)?:1/, 'n:1').replace(/\d+×\d+/, 'w×h');
      if (!unique.has(k)) unique.set(k, `${r.scheme} ${r.viewport} ${r.screen}: ${item}`);
    }
    for (const line of [...unique.values()].slice(0, 40)) console.log('  ' + line);
  }
  if (report) writeFileSync(report, JSON.stringify({summary, results}, null, 2));
  if (process.env.STEPNAV_AUDIT_STRICT) {
    assert.equal(summary.overflow, 0, 'horizontal overflow');
    assert.equal(summary.smallTargets, 0, 'touch targets below 24×24');
    assert.equal(summary.belowOwnTarget, 0, 'controls below StepNav\'s 44×44 target');
    assert.equal(summary.contrast, 0, 'text contrast');
    assert.equal(summary.unnamed, 0, 'controls without a name');
    assert.equal(summary.focus, 0, 'focus indicator');
    assert.equal(summary.errors, 0, 'page errors');
    console.log('\nPASS strict audit: no overflow, targets below 44×44, contrast, naming, focus or page errors.');
  }
} catch (error) {
  process.exitCode = 1;
  console.error(error);
  console.error(logs.slice(-2000));
} finally {
  await browser?.close();
  if (server.exitCode === null) {
    const closed = once(server, 'close');
    server.kill('SIGTERM');
    await closed;
  }
  await rm(tmp, {recursive:true, force:true});
}
