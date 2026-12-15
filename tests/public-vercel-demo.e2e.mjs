// The built public demo (dist/vercel) in Chromium: the student journey works on the fictional catalog,
// no request leaves the demo origin, no real school name is shown and every link opens the local notice page.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import test from 'node:test';
import {chromium} from 'playwright';

test('the public Vercel demo supports the student journey on fictional data only', {timeout:60_000}, async t => {
  const preview = spawn(process.execPath, ['scripts/preview-vercel-demo.mjs'], {
    cwd:new URL('../', import.meta.url), env:{STEPNAV_WEB_PORT:'0'}, stdio:['ignore', 'pipe', 'inherit'],
  });
  const stopped = new Promise(resolve => preview.once('close', resolve));
  t.after(async () => { preview.kill('SIGTERM'); await stopped; });
  const lines = createInterface({input:preview.stdout});
  const [ready] = await once(lines, 'line', {signal:AbortSignal.timeout(10_000)});
  lines.close();
  const origin = ready.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(origin, 'demo preview started on loopback');

  const browser = await chromium.launch({args:['--disable-background-networking']});
  t.after(() => browser.close());
  for (const {name, viewport, mobile} of [
    {name:'desktop', viewport:{width:1440, height:900}, mobile:false},
    {name:'mobile', viewport:{width:390, height:844}, mobile:true},
  ]) {
    await t.test(name, async t => {
      const context = await browser.newContext({viewport, isMobile:mobile, hasTouch:mobile, locale:'ko-KR', timezoneId:'Asia/Seoul', serviceWorkers:'block'});
      t.after(() => context.close());
      const external = [];
      await context.route('**/*', route => {
        const requested = new URL(route.request().url()).origin;
        if (requested === origin) return route.continue();
        external.push(requested);
        return route.abort();
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.clock.setFixedTime(new Date('2026-12-07T12:00:00+09:00'));
      await page.goto(origin);
      await page.locator('#departure-button').click();
      await page.locator('[data-field="enrollment"]').click();
      await page.locator('#profile-choice-dialog [value="enrolled"]').check();
      await page.locator('#profile-choice-dialog [type="submit"]').click();
      await page.locator('#profile-dialog [type="submit"]').click();
      const search = page.locator('#destination-query');
      await search.fill('장학금');
      await search.press('Enter');
      await page.locator('.program-card').first().waitFor();
      const action = name => page.locator('[data-action="' + name + '"]:visible').first();
      await action('plan-journey').click();
      await page.locator('.map-marker:visible').first().waitFor();
      await action('start-journey').click();
      await page.locator('#guide-title').waitFor();
      await action('complete-step').click();
      await page.reload();
      const record = await page.evaluate(() => JSON.parse(localStorage.getItem('stepnav-demo-v1')));
      assert.ok(Object.keys(record.navigation).every(id => id.startsWith('synthetic-demo-')));
      assert.equal(record.profile.schoolId, 'synthetic-demo-univ');
      const text = await page.locator('body').innerText();
      assert.match(text, /공개 시연용 가상 데이터 · 실제 신청 불가/);
      assert.doesNotMatch(text, /전북대/);
      const hrefs = await page.$$eval('a[href]', anchors => anchors.map(a => a.getAttribute('href')));
      assert.ok(hrefs.includes('/demo-info.html'));
      assert.deepEqual(hrefs.filter(href => !href.startsWith('#') && href !== '/demo-info.html'), []);
      assert.deepEqual(external, []);
      assert.deepEqual(errors, []);
    });
  }
});

import {execFileSync} from 'node:child_process';
import {cpSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {testRelease} from './demo-release-fixture.mjs';

test('source disclosures on a disposable release fixture, without external navigation', {timeout:60000},async t=>{
  const cwd=mkdtempSync(join(tmpdir(),'stepnav-disclosures-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  for(const path of ['demo','scripts','lib','package.json','vercel.json','index.html','style.css','app.js','favicon.svg'])
    cpSync(path,join(cwd,path),{recursive:true});
  const records=testRelease(cwd);
  execFileSync(process.execPath,['scripts/build-vercel-demo.mjs'],{cwd});
  const preview=spawn(process.execPath,['scripts/preview-vercel-demo.mjs'],{cwd,env:{STEPNAV_WEB_PORT:'0'},stdio:['ignore','pipe','inherit']});
  const stopped=once(preview,'close');
  t.after(async()=>{preview.kill('SIGTERM');await stopped});
  const lines=createInterface({input:preview.stdout});
  const [ready]=await once(lines,'line',{signal:AbortSignal.timeout(10000)});
  lines.close();
  const origin=ready.match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  const browser=await chromium.launch({args:['--disable-background-networking']});
  t.after(()=>browser.close());
  for(const width of [1440,390])await t.test(String(width),async t=>{
    const page=await browser.newPage({viewport:{width,height:850},isMobile:width===390,timezoneId:'Asia/Seoul'});
    t.after(()=>page.close());
    page.setDefaultTimeout(5500);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      if(new URL(route.request().url()).origin===origin)return route.continue();
      errors.push('external request');return route.abort();
    });
    await page.clock.setFixedTime(new Date('2026-12-15T12:00:00+09:00'));
    for(const row of records){
      await page.goto(origin+'/#/route/'+row.id);
      await page.locator('[data-action="route-info"]:visible').first().click();
      const panel=page.locator('#route-info-dialog details').filter({hasText:'공식 자료·확인일'});
      await panel.locator('summary').click();
      const text=await panel.innerText();
      for(const fact of [row.rights.name,row.rights.license,'수집일 2026-12-14','자료 확인일 2026-12-15'])
        assert.ok(text.includes(fact),text);
      assert.deepEqual(await panel.locator('a').evaluateAll(as=>as.map(a=>a.href)),[row.rights.terms,row.rights.url]);
      const body=await page.locator('body').innerText();
      assert.match(body,/추가 확인/);
      if(row.sourceId==='S01')assert.match(body,/마감/);
      await page.goto('about:blank');
    }
    assert.deepEqual(errors,[]);
  });
});
