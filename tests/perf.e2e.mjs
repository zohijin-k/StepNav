// Performance measurement of the production bundle. Numbers are measured, never estimated.
//   1. shipped sizes (raw / gzip / brotli) from the built files
//   2. engine cost in Node (catalog validation, search ranking, composite route planning)
//   3. Chromium against the Worker preview: first load, repeat visit, and interactions (search, map, route planning)
//      on a desktop profile and on two emulated mobile profiles (CPU and network throttling).
// Throttled Chromium is an emulation of a slow phone, not a measurement on a physical device.
//   STEPNAV_PERF_REPORT=file.json   write the raw measurements
//   STEPNAV_PERF_BASELINE=path      another Worker module (e.g. the previous release) measured the same way
//   STEPNAV_PERF_STRICT=1           fail when a budget below is exceeded
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {brotliCompressSync, constants, gzipSync} from 'node:zlib';
import {assertCatalog} from '../lib/catalog.js';
import {evaluate, recommend} from '../lib/engine.js';
import {planWelfareRoutes} from '../lib/welfare-router.js';
import {PUBLIC_FILES} from '../scripts/public-files.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const runs = Number(process.env.STEPNAV_PERF_RUNS || 5);
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const round = (value, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;

// Budgets for the release gate. They sit well above today's measurements; a regression past them is a defect.
const BUDGETS = {
  firstLoadTransferKB:160,          // compressed bytes for the first visit, all requests
  slowPhoneReadyMs:6000,            // screen usable on the slowest emulated profile
  slowPhoneSearchMs:400,            // search → results on the slowest emulated profile
  slowPhonePlanMs:600,              // composite route comparison on the slowest emulated profile
  nodePlanMs:50                     // one composite plan in Node
};

// ---------------------------------------------------------------- 1. shipped sizes
function sizes() {
  const rows = PUBLIC_FILES.map(file => {
    const body = readFileSync(resolve(root, 'dist/web', file));
    return {file, raw:body.length, gzip:gzipSync(body).length,
      brotli:brotliCompressSync(body, {params:{[constants.BROTLI_PARAM_QUALITY]:5}}).length};
  });
  const sum = (list, key) => list.reduce((n, row) => n + row[key], 0);
  const total = list => ({raw:sum(list, 'raw'), gzip:sum(list, 'gzip'), brotli:sum(list, 'brotli')});
  const worker = readFileSync(resolve(root, 'dist/server/index.js'));
  return {files:rows, total:total(rows), code:total(rows.filter(row => !row.file.startsWith('data/'))), data:total(rows.filter(row => row.file.startsWith('data/'))),
    worker:{raw:worker.length, gzip:gzipSync(worker).length}};
}

// ---------------------------------------------------------------- 2. engine cost in Node
function engineCost() {
  const text = readFileSync(resolve(root, 'data/catalog.json'), 'utf8');
  const catalog = JSON.parse(text);
  const profile = {schoolId:'jbnu', enrollment:'enrolled', year:'2', major:'cs', interests:['aid']};
  const now = new Date('2026-12-04T10:00:00+09:00');
  const time = (work, count = 200) => {
    for (let i = 0; i < 20; i++) work();
    const samples = [];
    for (let i = 0; i < count; i++) { const start = performance.now(); work(); samples.push(performance.now() - start); }
    samples.sort((a, b) => a - b);
    return {medianMs:round(samples[Math.floor(count / 2)], 3), p95Ms:round(samples[Math.floor(count * 0.95)], 3), samples:count};
  };
  return {
    parseAndValidateCatalog:time(() => assertCatalog(JSON.parse(text))),
    evaluateAllPrograms:time(() => catalog.programs.forEach(p => evaluate(p, profile, now))),
    searchRanking:time(() => recommend(catalog, {profile, destination:'장학금', now})),
    planCompositeRoutes:time(() => planWelfareRoutes(catalog, {profile, goal:{destination:'장학금', targets:[], category:'all'}, progress:{}, now})),
    planFourStrategies:time(() => ['balanced','urgent','simple','certain'].forEach(focus => planWelfareRoutes(catalog, {profile, goal:{destination:'장학금', targets:[], category:'all'}, preferences:{focus}, progress:{}, now})), 100)
  };
}

// ---------------------------------------------------------------- 3. browser
const profiles = [
  {id:'desktop', label:'데스크톱 1440×900 · 제한 없음', context:{viewport:{width:1440, height:900}}, cpu:1, network:null},
  {id:'mobile-mid', label:'모바일 390×844 · CPU 4배 감속 · Fast 4G(9Mbps/60ms)', context:{viewport:{width:390, height:844}, isMobile:true, hasTouch:true, deviceScaleFactor:2},
    cpu:4, network:{latency:60, downloadThroughput:9e6 / 8, uploadThroughput:1.5e6 / 8}},
  {id:'mobile-low', label:'저사양 모바일 320×568 · CPU 6배 감속 · Slow 4G(1.6Mbps/150ms)', context:{viewport:{width:320, height:568}, isMobile:true, hasTouch:true, deviceScaleFactor:2},
    cpu:6, network:{latency:150, downloadThroughput:1.6e6 / 8, uploadThroughput:0.75e6 / 8}}
];

async function startPreview(port, workerPath) {
  const server = spawn(process.execPath, ['scripts/preview.mjs'], {cwd:root, stdio:['ignore','pipe','pipe'],
    env:{...process.env, STEPNAV_WEB_PORT:String(port), STEPNAV_ENV:'staging', ...(workerPath ? {STEPNAV_WORKER:resolve(workerPath)} : {})}});
  const base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 80; attempt++) {
    try { if ((await fetch(base + '/api/health', {signal:AbortSignal.timeout(500)})).ok) return {base, server}; } catch {}
    await delay(100);
  }
  server.kill('SIGTERM');
  throw Error('Preview did not start');
}
async function stop(server) {
  if (server.exitCode !== null) return;
  const closed = once(server, 'close');
  server.kill('SIGTERM');
  await closed;
}

async function loadOnce(browser, base, profile) {
  {
    const context = await browser.newContext(profile.context);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    if (profile.network) await cdp.send('Network.emulateNetworkConditions', {offline:false, ...profile.network});
    if (profile.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', {rate:profile.cpu});
    let transferred = 0, requests = 0, notModified = 0;
    cdp.on('Network.loadingFinished', event => { transferred += event.encodedDataLength; });
    cdp.on('Network.responseReceived', event => { requests++; if (event.response.status === 304) notModified++; });
    await page.addInitScript(() => {
      window.__longTasks = 0;
      try { new PerformanceObserver(list => { for (const entry of list.getEntries()) window.__longTasks += entry.duration; }).observe({type:'longtask', buffered:true}); } catch {}
      new MutationObserver((_, observer) => {
        if (document.querySelector('.welcome-screen')) { window.__ready = performance.now(); observer.disconnect(); }
      }).observe(document, {childList:true, subtree:true});
    });
    const collect = async () => {
      await page.waitForFunction(() => window.__ready);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      return page.evaluate(() => ({
        ready:window.__ready,
        fcp:performance.getEntriesByType('paint').find(entry => entry.name === 'first-contentful-paint')?.startTime ?? null,
        domContentLoaded:performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd,
        longTasks:window.__longTasks
      }));
    };
    await page.goto(base, {waitUntil:'load'});
    const first = {...(await collect()), transferred, requests};
    transferred = 0; requests = 0; notModified = 0;
    await page.reload({waitUntil:'load'});
    const repeat = {...(await collect()), transferred, requests, notModified};
    await context.close();
    return {first, repeat};
  }
}
const summary = list => Object.fromEntries(Object.keys(list[0]).map(key => [key, list.every(item => item[key] === null) ? null : round(median(list.map(item => item[key] ?? 0)), key === 'requests' || key === 'notModified' ? 0 : 1)]));

async function measureInteractions(browser, base, profile) {
  const context = await browser.newContext(profile.context);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await page.goto(base);
  await page.locator('.welcome-screen').waitFor();
  await page.evaluate(() => localStorage.setItem('stepnav-v2', JSON.stringify({profile:{schoolId:'jbnu', enrollment:'enrolled', year:'2', major:'cs', interests:['aid']}})));
  await page.reload();
  await page.locator('.welcome-screen').waitFor();
  if (profile.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', {rate:profile.cpu});
  // Each interaction is timed inside the page from the input event to the frame after the screen has changed.
  // The actions are named (not passed as code) because the page's Content-Security-Policy forbids eval.
  const timed = (name, done) => page.evaluate(async ([action, doneSelector]) => {
    const actions = {
      search() { const form = document.getElementById('destination-form'); form.elements.namedItem('destination').value = '장학금'; form.requestSubmit(); },
      catalog() { document.querySelector('button[data-action="all-programs"]').click(); },
      zoom() { document.querySelector('[data-action="zoom-in"]').click(); },
      fit() { document.querySelector('[data-action="fit-map"]').click(); },
      route() { document.querySelector('.card-title[data-id="personal-counseling"]').click(); },
      plan() { document.querySelector('[data-action="plan-journey"]').click(); }
    };
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await frame();
    const start = performance.now();
    actions[action]();
    for (let i = 0; i < 600 && doneSelector && !document.querySelector(doneSelector); i++) await new Promise(resolve => setTimeout(resolve, 5));
    await frame();
    return performance.now() - start;
  }, [name, done]);
  const result = {};
  const repeat = async (name, prepare, action, done) => {
    const samples = [];
    for (let i = 0; i < runs; i++) { await prepare?.(); samples.push(await timed(action, done)); }
    result[name] = round(median(samples));
  };
  const home = async () => { await page.goto(base + '/#/home'); await page.locator('.welcome-screen').waitFor(); };
  await repeat('searchToResultsMs', home, 'search', '.program-card');
  await repeat('openCatalogAllProgramsMs', home, 'catalog', '.program-card');
  await repeat('mapZoomMs', null, 'zoom', null);
  await repeat('mapFitAllMs', null, 'fit', null);
  await repeat('openRouteDetailMs', async () => { await page.goto(base + '/#/catalog'); await page.locator('.program-card').first().waitFor(); }, 'route', '.trip-plan');
  await repeat('compositePlanMs', async () => {
    await page.goto(base + '/#/home');
    await page.locator('#destination-button').click();
    await page.locator('#destination-query').fill('장학금');
    await page.locator('#destination-query').press('Enter');
    await page.locator('.journey-suggestion').waitFor();
  }, 'plan', '.plan-route-card');
  // The router alone, in the page, under the same CPU throttle.
  result.routerInPageMs = round(await page.evaluate(async () => {
    const [{planWelfareRoutes}, catalog] = await Promise.all([import('/lib/welfare-router.js'), fetch('/data/catalog.json').then(r => r.json())]);
    const options = {profile:{schoolId:'jbnu', enrollment:'enrolled', year:'2', major:'cs', interests:['aid']}, goal:{destination:'장학금', targets:[], category:'all'}, progress:{}, now:new Date()};
    const samples = [];
    for (let i = 0; i < 25; i++) { const start = performance.now(); planWelfareRoutes(catalog, options); samples.push(performance.now() - start); }
    return samples.sort((a, b) => a - b)[12];
  }), 2);
  result.mapMarkers = await page.evaluate(() => document.querySelectorAll('#map-markers > *').length);
  result.domNodes = await page.evaluate(() => document.querySelectorAll('*').length);
  await context.close();
  return result;
}

const playwrightPath = process.env.STEPNAV_PLAYWRIGHT_MODULE;
const {chromium} = await import(playwrightPath ? pathToFileURL(resolve(playwrightPath)).href : 'playwright');
const report = {measuredAt:new Date().toISOString(), node:process.version, runsPerMeasurement:runs, note:'Chromium CPU/network throttling emulates slow phones; it is not a physical-device measurement.',
  sizes:sizes(), engine:engineCost(), browser:{}, budgets:BUDGETS};
let browser, servers = [];
try {
  browser = await chromium.launch(process.env.STEPNAV_CHROME ? {executablePath:process.env.STEPNAV_CHROME} : {});
  report.chromium = browser.version();
  // STEPNAV_PERF_BASELINE: a Worker module path, or several as name=path,name=path. All targets are measured
  // interleaved (one load each per round, after a discarded warm-up) so that order and warm-up do not favour one.
  const extra = (process.env.STEPNAV_PERF_BASELINE || '').split(',').filter(Boolean).map((item, index) => item.includes('=') ? item.split('=') : [index ? `baseline${index + 1}` : 'baseline', item]);
  const targets = [];
  for (const [index, [name, workerPath]] of [['release', null], ...extra].entries()) {
    const {base, server} = await startPreview(18660 + index, workerPath);
    servers.push(server);
    targets.push({name, base});
    report.browser[name] = {};
  }
  for (const profile of profiles) {
    const samples = Object.fromEntries(targets.map(target => [target.name, []]));
    for (const target of targets) await loadOnce(browser, target.base, profile);
    for (let run = 0; run < runs; run++) for (const target of targets) samples[target.name].push(await loadOnce(browser, target.base, profile));
    for (const target of targets) {
      const load = {first:summary(samples[target.name].map(sample => sample.first)), repeat:summary(samples[target.name].map(sample => sample.repeat))};
      const interactions = await measureInteractions(browser, target.base, profile);
      report.browser[target.name][profile.id] = {label:profile.label, ...load, ...(interactions ? {interactions} : {})};
      console.log(`${target.name} · ${profile.label}\n  first load: ready ${load.first.ready}ms · FCP ${load.first.fcp}ms · ${round(load.first.transferred / 1024)}KB in ${load.first.requests} requests · long tasks ${load.first.longTasks}ms` +
        `\n  repeat visit: ready ${load.repeat.ready}ms · ${round(load.repeat.transferred / 1024)}KB · ${load.repeat.notModified} × 304` +
        (interactions ? `\n  interactions: ${JSON.stringify(interactions)}` : ''));
    }
  }
  const slow = report.browser.release['mobile-low'];
  report.results = {
    firstLoadTransferKB:round(slow.first.transferred / 1024), slowPhoneReadyMs:slow.first.ready, slowPhoneSearchMs:slow.interactions.searchToResultsMs,
    slowPhonePlanMs:slow.interactions.compositePlanMs, nodePlanMs:report.engine.planCompositeRoutes.medianMs
  };
  report.withinBudget = Object.fromEntries(Object.entries(BUDGETS).map(([key, limit]) => [key, report.results[key] <= limit]));
  const s = report.sizes;
  console.log(`sizes: code ${round(s.code.raw / 1024)}KB raw / ${round(s.code.gzip / 1024)}KB gzip · data ${round(s.data.raw / 1024)}KB raw / ${round(s.data.gzip / 1024)}KB gzip · worker ${round(s.worker.raw / 1024)}KB raw / ${round(s.worker.gzip / 1024)}KB gzip`);
  console.log(`engine (Node): ${Object.entries(report.engine).map(([key, value]) => `${key} ${value.medianMs}ms`).join(' · ')}`);
  console.log(`budgets: ${Object.entries(BUDGETS).map(([key, limit]) => `${key} ${report.results[key]}/${limit} ${report.withinBudget[key] ? 'ok' : 'EXCEEDED'}`).join(' · ')}`);
  if (process.env.STEPNAV_PERF_REPORT) writeFileSync(process.env.STEPNAV_PERF_REPORT, JSON.stringify(report, null, 2) + '\n');
  if (process.env.STEPNAV_PERF_STRICT === '1') assert.deepEqual(Object.entries(report.withinBudget).filter(([, ok]) => !ok), [], 'performance budget exceeded');
} catch (error) {
  process.exitCode = 1;
  console.error(error);
} finally {
  await browser?.close();
  for (const server of servers) await stop(server);
}
