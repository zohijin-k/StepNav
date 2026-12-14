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
