import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import test from 'node:test';
import {chromium} from 'playwright';

test('the synthetic Worker supports the student journey in Chromium', {timeout:60_000}, async t => {
  const preview = spawn(process.execPath, ['scripts/preview.mjs'], {
    cwd:new URL('../', import.meta.url),
    env:{
      STEPNAV_ENV:'development',
      STEPNAV_WORKER:'dist-fixture/server/index.js',
      STEPNAV_WEB_PORT:'0',
    },
    stdio:['ignore', 'pipe', 'inherit'],
  });
  const stopped = new Promise(resolve => preview.once('close', resolve));
  t.after(async () => {
    preview.kill('SIGTERM');
    await stopped;
  });

  const lines = createInterface({input:preview.stdout});
  const ready = await Promise.race([
    once(lines, 'line', {signal:AbortSignal.timeout(10_000)}).then(([line]) => line),
    stopped.then(code => { throw Error('Fixture preview exited before startup (code ' + code + ')'); }),
  ]).finally(() => lines.close());
  const origin = ready.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(origin, 'fixture preview started on loopback');
  const health = await fetch(new URL('/api/health', origin), {signal:AbortSignal.timeout(5_000)});
  assert.equal(health.status, 200);
  const {dataset, programs} = await health.json();
  assert.equal(dataset, 'synthetic');
  assert.equal(programs, 9);

  const browser = await chromium.launch({args:['--disable-background-networking']});
  t.after(() => browser.close());
  const viewports = [
    {name:'desktop', viewport:{width:1440, height:900}, mobile:false},
    {name:'mobile', viewport:{width:390, height:844}, mobile:true},
  ];

  for (const {name, viewport, mobile} of viewports) {
    await t.test(name, async t => {
      const context = await browser.newContext({
        viewport, isMobile:mobile, hasTouch:mobile, locale:'ko-KR', timezoneId:'Asia/Seoul',
        serviceWorkers:'block',
      });
      t.after(() => context.close());
      const externalRequests = [];
      await context.route('**/*', route => {
        const requestedOrigin = new URL(route.request().url()).origin;
        if (requestedOrigin === origin) return route.continue();
        externalRequests.push(requestedOrigin);
        return route.abort();
      });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(error.message));
      await page.clock.setFixedTime(new Date('2026-12-07T12:00:00+09:00'));
      await page.goto(origin);
      await page.locator('#departure-button').click();
      await page.locator('[data-field="enrollment"]').click();
      await page.locator('#profile-choice-dialog [value="enrolled"]').check();
      await page.locator('#profile-choice-dialog [type="submit"]').click();
      await page.locator('#profile-dialog [type="submit"]').click();
      await page.locator('#destination-button').click();
      const search = page.locator('#destination-query');
      await search.fill('지원금');
      await search.press('Enter');
      await page.locator('.program-card').first().waitFor();
      await page.locator('#toast.visible').waitFor({state:'hidden'});

      const action = name => page.locator('[data-action="' + name + '"]:visible').first();
      await action('plan-journey').click();
      await page.locator('.map-marker:visible').first().waitFor();
      await action('start-journey').click();
      await page.locator('#guide-title').waitFor();
      await action('complete-step').click();
      await page.reload();
      const confirmed = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('stepnav-fixture-v1')).navigation['synthetic-grant-b'].confirmed
      );
      assert.deepEqual(confirmed, ['synthetic-grant-b-0']);
      assert.deepEqual(externalRequests, []);
      assert.deepEqual(pageErrors, []);
    });
  }
});
