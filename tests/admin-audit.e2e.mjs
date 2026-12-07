// Responsive, accessibility and keyboard audit of the operator console (Phase 10), in a real browser engine.
// The console runs here exactly as in operation — the operations server, the console's own files, its API — but on a
// scratch project with the fixture registry and the fixture site, so the real archive is never opened and no request
// leaves this machine. Two consoles are audited: one opened with the start token (one machine) and one that asks
// operators to sign in (a host that stays on).
//
// Measured per state, viewport and colour scheme: horizontal overflow, target sizes (24×24 minimum everywhere, 44×44
// on the three touch viewports), text contrast, unnamed controls, the focus indicator, page errors, text fields
// below 16 px on touch viewports (iOS zooms the page on focus), scroll areas a keyboard cannot reach, and a set of
// keyboard and structure expectations. Automated measurement only: it does not replace testing with a screen reader
// or on real devices.
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {repo, scratchProject} from './fixtures/pipeline/harness.mjs';
import {focusVisible, measure} from './support/audit-measure.mjs';

const playwrightPath = process.env.STEPNAV_PLAYWRIGHT_MODULE;
const playwright = await import(playwrightPath ? pathToFileURL(resolve(playwrightPath)).href : 'playwright');
const engine = process.env.STEPNAV_BROWSER || 'chromium';
if (!['chromium', 'firefox', 'webkit'].includes(engine)) throw Error('STEPNAV_BROWSER must be chromium, firefox or webkit');
const browserType = playwright[engine] ?? playwright.default?.[engine];
const shots = process.env.STEPNAV_SCREENSHOTS && resolve(process.env.STEPNAV_SCREENSHOTS);
const report = process.env.STEPNAV_AUDIT_REPORT && resolve(process.env.STEPNAV_AUDIT_REPORT);
// "legacy" audits only what the Phase 9 console had (no sign-in), for a before/after comparison.
const legacy = process.env.STEPNAV_ADMIN_AUDIT === 'legacy';
const PASSWORD = 'fixture-console-audit-1';

const cleanup = [];
const t = {after:fn => cleanup.unshift(fn)};
const scratch = () => { const dir = mkdtempSync(join(tmpdir(), 'stepnav-admin-audit-')); cleanup.unshift(() => rmSync(dir, {recursive:true, force:true})); return dir; };

const viewports = [
  {name:'320', width:320, height:568, mobile:true}, {name:'390', width:390, height:844, mobile:true}, {name:'768', width:768, height:1024, mobile:true},
  {name:'1024', width:1024, height:768, mobile:false}, {name:'1280', width:1280, height:800, mobile:false}, {name:'1440', width:1440, height:900, mobile:false}
];
const openTab = name => async page => { await page.locator(`[data-tab="${name}"]`).click(); await page.locator('#panel > *').first().waitFor(); };
const states = [
  {name:'01-token-gate', console:'token', open:'', ready:'#gate:not([hidden])'},
  {name:'02-sources', console:'token', ready:'#panel .table-wrap', prepare:openTab('sources')},
  {name:'00-overview', console:'token', ready:'#panel .table-wrap', prepare:openTab('overview')},
  {name:'03-review', console:'token', ready:'#panel .table-wrap', prepare:openTab('review')},
  {name:'04-candidate', console:'token', ready:'#panel .table-wrap', prepare:async page => {
    await openTab('review')(page);
    await page.locator('#panel button.primary').first().click();
    await page.locator('#dialog[open] .diff').waitFor();
  }},
  {name:'05-history', console:'token', ready:'#panel .table-wrap', prepare:openTab('history')},
  {name:'10-releases', console:'token', ready:'#panel .table-wrap', prepare:openTab('release')},
  {name:'06-health', console:'token', ready:'#panel .table-wrap', prepare:openTab('health')},
  {name:'07-publish', console:'token', ready:'#panel .table-wrap', prepare:async page => {
    await openTab('release')(page);
    await page.locator('#reviewer').fill('감사 검토자');
    await page.locator('#publish').click();
    await page.locator('#dialog[open]').waitFor();
  }},
  ...(legacy ? [] : [
    {name:'08-sign-in', console:'accounts', ready:'#signin:not([hidden])'},
    {name:'09-signed-in', console:'accounts', ready:'#signin:not([hidden])', prepare:async page => {
      await page.locator('#signin-name').fill('auditor');
      await page.locator('#signin-password').fill(PASSWORD);
      await page.locator('#signin-form button').click();
      await page.locator('#panel .table-wrap').first().waitFor();
    }}
  ])
];

// Runs in the page: what the shared measurement does not cover.
function extras({mobile}) {
  const shown = el => { const style = getComputedStyle(el), rect = el.getBoundingClientRect(); return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0; };
  const modal = document.querySelector('dialog[open]');
  const live = el => shown(el) && (!modal || modal.contains(el));
  const findings = {smallInputs:[], scrollAreas:[], structure:[]};
  if (mobile) for (const el of document.querySelectorAll('input:not([type=checkbox]):not([type=radio]), select, textarea')) {
    if (live(el) && parseFloat(getComputedStyle(el).fontSize) < 16) findings.smallInputs.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''} ${getComputedStyle(el).fontSize}`);
  }
  // An area that scrolls sideways must be reachable with the keyboard (focusable and named).
  for (const el of document.querySelectorAll('.table-wrap, .diff, #panel')) {
    if (!live(el) || el.scrollWidth <= el.clientWidth + 1) continue;
    if (el.tabIndex < 0 || !(el.getAttribute('aria-label') || el.getAttribute('aria-labelledby'))) findings.scrollAreas.push(`${el.className || el.id} ${el.scrollWidth}>${el.clientWidth} is not keyboard-scrollable`);
  }
  if (modal) {
    const rect = modal.getBoundingClientRect();
    if (rect.left < -1 || rect.top < -1 || rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1) findings.structure.push(`dialog leaves the viewport (${Math.round(rect.width)}×${Math.round(rect.height)} in ${innerWidth}×${innerHeight})`);
    if (!(modal.getAttribute('aria-labelledby') || modal.getAttribute('aria-label'))) findings.structure.push('dialog has no accessible name');
  }
  if ([...document.querySelectorAll('h1')].filter(shown).length !== 1) findings.structure.push(`${[...document.querySelectorAll('h1')].filter(shown).length} visible h1 headings (expected 1)`);
  if (!document.querySelector('meta[name="color-scheme"]')) findings.structure.push('no color-scheme declaration');
  return findings;
}

// Keyboard and structure expectations of the signed-in console. Each returns null or a description of what is wrong.
async function keyboardChecks(page) {
  const failed = [];
  const check = async (name, work) => { try { const problem = await work(); if (problem) failed.push(`${name}: ${problem}`); } catch (error) { failed.push(`${name}: ${error.message.split('\n')[0]}`); } };
  const active = () => page.evaluate(() => { const el = document.activeElement; return el ? {tag:el.tagName.toLowerCase(), id:el.id, tab:el.dataset?.tab ?? null, name:(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40), inDialog:Boolean(el.closest('dialog'))} : null; });
  await check('tabs: structure', () => page.evaluate(() => {
    const tabs = [...document.querySelectorAll('[role=tab]')], panel = document.querySelector('[role=tabpanel]');
    if (tabs.some(tab => !tab.id || !document.getElementById(tab.getAttribute('aria-controls') ?? ''))) return 'a tab has no id or does not name its panel (aria-controls)';
    const selected = tabs.find(tab => tab.getAttribute('aria-selected') === 'true');
    if (!panel || panel.getAttribute('aria-labelledby') !== selected?.id) return 'the panel is not labelled by the selected tab';
    if (tabs.filter(tab => tab.tabIndex === 0).length !== 1 || selected.tabIndex !== 0) return 'more than one tab is in the tab order (no roving tabindex)';
    return null;
  }));
  await check('tabs: arrow keys', async () => {
    await page.locator('[data-tab="sources"]').click();
    await page.locator('[data-tab="sources"]').focus();
    await page.keyboard.press('ArrowRight');
    const next = await active();
    if (next?.tab !== 'history') return 'ArrowRight does not move to the next tab';
    if (await page.locator('[data-tab="history"]').getAttribute('aria-selected') !== 'true') return 'the tab reached with an arrow key is not shown';
    await page.keyboard.press('End');
    if ((await active())?.tab !== 'health') return 'End does not move to the last tab';
    await page.keyboard.press('Home');
    return (await active())?.tab === 'overview' ? null : 'Home does not move to the first tab';
  });
  await check('filter: focus', async () => {
    await page.locator('[data-tab="sources"]').click();
    const select = page.locator('#panel select').first();
    await select.focus();
    await select.selectOption('needs-review');
    const now = await active();
    return now?.tag === 'select' ? null : `focus is lost after choosing a filter (now on ${now?.tag ?? 'nothing'})`;
  });
  await check('review: button names', async () => {
    await page.locator('[data-tab="review"]').click();
    await page.locator('#panel .table-wrap').first().waitFor();
    return page.evaluate(() => {
      const names = [...document.querySelectorAll('#panel tbody button, #panel tbody input[type=checkbox]')].map(el => (el.getAttribute('aria-label') || el.textContent || '').trim());
      const repeated = names.filter((name, index) => names.indexOf(name) !== index);
      return repeated.length ? `${repeated.length} row controls share a name (“${repeated[0]}”)` : null;
    });
  });
  await check('dialog: keyboard', async () => {
    const opener = page.locator('#panel tbody button.primary').first();
    await opener.focus();
    const before = await active();
    await page.keyboard.press('Enter');
    await page.locator('#dialog[open] .diff').waitFor({timeout:5000});
    if (!(await active())?.inDialog) return 'focus is not inside the dialog after it opens';
    await page.keyboard.press('Escape');
    await page.locator('#dialog:not([open])').waitFor({state:'attached', timeout:3000});
    const after = await active();
    return after && !after.inDialog && after.tag === 'button' && after.name === before.name ? null : `focus does not return to the control that opened the dialog (now on ${after?.tag ?? 'nothing'} “${after?.name ?? ''}”)`;
  });
  await check('errors: announced', async () => {
    await openTab('release')(page);
    await page.locator('#reviewer').fill('');
    await page.locator('#publish').click();
    await page.getByRole('alert').filter({hasText:'검토자 이름을 먼저 입력해 주세요'}).waitFor({timeout:3000});
    return null;
  });
  return failed;
}

const results = [];
let browser, exitCode = 0;
try {
  const {startOperations} = await import('../pipeline/ops-server.mjs');
  // A queue with something in every view: collected candidates, one approved and published, the rest pending.
  const project = scratchProject(t);
  await project.tick();
  await project.review(project.proposalFor('새빛 생활비 장학금').id);
  project.advance(60);
  await project.tick();
  const shared = {workerPath:join(repo, 'dist/server/index.js'), servicePort:0, adminPort:0, scheduler:false, archive:project.root, storeRoot:scratch(),
    ttlSeconds:0, collector:project.collector(), now:project.now, registryEnvironment:'fixture'};
  const consoles = {token:await startOperations({...shared, opsDir:scratch()})};
  cleanup.unshift(() => consoles.token.stop());
  if (!legacy) {
    const {addOperator} = await import('../pipeline/auth.mjs');
    const opsDir = scratch();
    await addOperator(opsDir, {name:'auditor', displayName:'감사 운영자', password:PASSWORD});
    consoles.accounts = await startOperations({...shared, service:false, accounts:true, opsDir});
    cleanup.unshift(() => consoles.accounts.stop());
  }
  const address = state => state.console === 'accounts' ? consoles.accounts.adminUrl + '/' : consoles.token.adminUrl + '/' + (state.open ?? '#token=' + consoles.token.token);

  browser = await browserType.launch(process.env.STEPNAV_CHROME ? {executablePath:process.env.STEPNAV_CHROME} : {});
  console.log(`Engine: ${engine} ${browser.version()}${legacy ? ' (legacy states only)' : ''}`);
  {
    const page = await browser.newPage({viewport:{width:320, height:568}});
    await page.setContent(`<!doctype html><body style="margin:0;background:#fff"><p style="color:#bbb;font-size:14px">low contrast text</p>
      <button style="width:20px;height:20px;padding:0">x</button><button style="width:40px;height:40px;padding:0" aria-label="below own target"></button>
      <button style="width:48px;height:48px"></button><input style="font-size:13px" aria-label="small"><div class="table-wrap" style="overflow:auto;width:200px"><div style="width:400px;height:10px"></div></div>
      <div style="width:400px;height:10px"></div></body>`);
    const canary = {...await page.evaluate(measure, {minTarget:24, ownTarget:44, scrollers:[]}), ...await page.evaluate(extras, {mobile:true})};
    await page.close();
    for (const key of ['overflow', 'smallTargets', 'belowOwnTarget', 'contrast', 'unnamed', 'smallInputs', 'scrollAreas', 'structure']) assert(canary[key].length > 0, `audit canary: ${key} is not detected`);
    console.log('Audit canary detected every kind of finding.');
  }
  const schemes = (process.env.STEPNAV_AUDIT_SCHEMES || 'light,dark').split(',');
  for (const scheme of schemes) for (const viewport of viewports) {
    const context = await browser.newContext({viewport:{width:viewport.width, height:viewport.height}, colorScheme:scheme,
      ...(viewport.mobile ? {hasTouch:true, deviceScaleFactor:2, ...(engine === 'firefox' ? {} : {isMobile:true})} : {})});
    // The console must not ask for anything outside its own origin.
    const outside = [];
    await context.route(url => !['127.0.0.1', 'localhost'].includes(url.hostname), route => { outside.push(route.request().url()); return route.abort(); });
    try {
      for (const state of states) {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(address(state));
        try { await page.locator(state.ready).first().waitFor({timeout:8000}); }
        catch (error) { throw Error(`${state.name} at ${viewport.name}: ${errors.join(' / ') || (await page.locator('#alert').textContent()) || error.message}`); }
        if (state.prepare) await state.prepare(page);
        await page.waitForTimeout(200);
        const findings = {...await page.evaluate(measure, {minTarget:24, ownTarget:44, scrollers:[]}), ...await page.evaluate(extras, {mobile:viewport.mobile})};
        // 44×44 is asked of touch viewports; with a mouse the console is a dense table tool and 24×24 applies.
        if (!viewport.mobile) findings.belowOwnTarget = [];
        findings.focus = ['02-sources', '08-sign-in'].includes(state.name) ? await focusVisible(page, 8) : [];
        findings.keyboard = state.name === '02-sources' && scheme === schemes[0] && ['390', '1024'].includes(viewport.name) ? await keyboardChecks(page) : [];
        findings.errors = [...errors, ...outside.splice(0).map(url => 'request outside the console: ' + url)];
        results.push({scheme, viewport:viewport.name, state:state.name, ...findings});
        if (shots && (scheme === 'light' || ['390', '1440'].includes(viewport.name)) && findings.keyboard.length === 0 && state.name !== '02-sources') {
          mkdirSync(join(shots, scheme, viewport.name), {recursive:true});
          await page.screenshot({path:join(shots, scheme, viewport.name, state.name + '.png'), fullPage:false});
        }
        await page.close();
      }
      if (shots && (scheme === 'light' || ['390', '1440'].includes(viewport.name))) {
        // The sources view is photographed on a fresh page (the keyboard checks leave it on another tab).
        const page = await context.newPage();
        await page.goto(address(states[1]));
        await page.locator(states[1].ready).first().waitFor({timeout:8000});
        await states[1].prepare(page);
        mkdirSync(join(shots, scheme, viewport.name), {recursive:true});
        await page.screenshot({path:join(shots, scheme, viewport.name, '02-sources.png')});
        await page.close();
      }
    } finally { await context.close(); }
  }
  const keys = ['overflow', 'smallTargets', 'belowOwnTarget', 'contrast', 'unnamed', 'focus', 'smallInputs', 'scrollAreas', 'structure', 'keyboard', 'errors'];
  const summary = Object.fromEntries(keys.map(key => [key, results.reduce((sum, row) => sum + row[key].length, 0)]));
  console.log(`Audited ${results.length} console states (${states.length} states × ${viewports.length} widths × ${schemes.length} color schemes).`);
  console.log(JSON.stringify(summary));
  for (const key of keys) {
    const unique = new Map();
    for (const row of results) for (const item of row[key]) {
      const shape = item.replace(/\d+(\.\d+)?:1/, 'n:1').replace(/\d+×\d+/g, 'w×h').replace(/\d+>\d+/, 'a>b').replace(/“[^”]*”/, '“…”');
      if (!unique.has(shape)) unique.set(shape, `${row.scheme} ${row.viewport} ${row.state}: ${item}`);
    }
    if (unique.size) console.log(`\n${key} (${unique.size} kinds):\n` + [...unique.values()].slice(0, 25).map(line => '  ' + line).join('\n'));
  }
  if (report) { mkdirSync(join(report, '..'), {recursive:true}); writeFileSync(report, JSON.stringify({engine, version:browser.version(), legacy, summary, results}, null, 2)); }
  if (process.env.STEPNAV_AUDIT_STRICT) {
    for (const key of keys) assert.equal(summary[key], 0, `operator console: ${key}`);
    console.log('\nPASS strict console audit: no overflow, small targets, contrast, naming, focus, input size, scroll, structure, keyboard or page-error findings.');
  }
} catch (error) {
  exitCode = 1;
  console.error(error);
} finally {
  await browser?.close();
  for (const step of cleanup) { try { await step(); } catch (error) { console.error('cleanup:', error.message); } }
  process.exit(exitCode);
}
