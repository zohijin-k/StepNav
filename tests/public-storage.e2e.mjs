// The progress record in a real browser (Chromium, synthetic Worker on 127.0.0.1:8242, no external request):
//   - a damaged value in localStorage does not break the page, and the next save replaces it
//   - a full storage (QuotaExceededError) is reported to the student and the session keeps working in memory
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import test from 'node:test';
import {chromium} from 'playwright';

const KEY = 'stepnav-fixture-v1';
const PORT = process.env.STEPNAV_STORAGE_E2E_PORT || '8242';

async function journey(page) {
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
}

test('progress storage survives a damaged value and a full storage in Chromium', {timeout:90_000}, async t => {
  const preview = spawn(process.execPath, ['scripts/preview.mjs'], {cwd:new URL('../', import.meta.url),
    env:{...process.env, STEPNAV_ENV:'development', STEPNAV_WORKER:'dist-fixture/server/index.js', STEPNAV_WEB_PORT:PORT}, stdio:['ignore', 'pipe', 'inherit']});
  const stopped = new Promise(resolve => preview.once('close', resolve));
  t.after(async () => { preview.kill('SIGTERM'); await stopped; });
  const lines = createInterface({input:preview.stdout});
  const ready = await Promise.race([once(lines, 'line', {signal:AbortSignal.timeout(10_000)}).then(([line]) => line),
    stopped.then(code => { throw Error('Fixture preview exited before startup (code ' + code + ')'); })]).finally(() => lines.close());
  const origin = ready.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.equal(origin, 'http://127.0.0.1:' + PORT);

  const browser = await chromium.launch({args:['--disable-background-networking']});
  t.after(() => browser.close());
  const open = async (t, init) => {
    const context = await browser.newContext({viewport:{width:1440, height:900}, locale:'ko-KR', timezoneId:'Asia/Seoul', serviceWorkers:'block'});
    t.after(() => context.close());
    const external = [];
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : (external.push(route.request().url()), route.abort()));
    if (init) await context.addInitScript(init.script, init.arg);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.setFixedTime(new Date('2026-12-07T12:00:00+09:00'));
    await page.goto(origin);
    return {page, errors, external};
  };

  await t.test('a damaged stored value', async t => {
    // Written once, before the first page load only (the flag lives in sessionStorage, which survives the reload).
    const {page, errors, external} = await open(t, {script:key => {
      if (!sessionStorage.getItem('seeded')) { localStorage.setItem(key, '{"navigation":{"synthetic-grant-b":'); sessionStorage.setItem('seeded', '1'); }
    }, arg:KEY});
    await journey(page);
    await page.reload();
    const record = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), KEY);
    assert.deepEqual(record.navigation['synthetic-grant-b'].confirmed, ['synthetic-grant-b-0'], 'the next save replaced the damaged value');
    assert.deepEqual([errors, external], [[], []]);
  });

  await t.test('a full storage', async t => {
    const {page, errors, external} = await open(t, {script:key => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, value) {
        if (name === key) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        return original.call(this, name, value);
      };
    }, arg:KEY});
    await page.locator('#departure-button').click();
    await page.locator('[data-field="enrollment"]').click();
    await page.locator('#profile-choice-dialog [value="enrolled"]').check();
    await page.locator('#profile-choice-dialog [type="submit"]').click();
    await page.locator('#profile-dialog [type="submit"]').click();
    await page.locator('#toast.visible').waitFor();
    assert.match(await page.locator('#toast').textContent(), /브라우저 저장을 사용할 수 없어 이번 접속 중에만 기록이 유지돼요/);
    // The session goes on in memory: search and the guidance still work, nothing was written, no script error.
    await page.locator('#destination-button').click();
    const search = page.locator('#destination-query');
    await search.fill('지원금');
    await search.press('Enter');
    await page.locator('.program-card').first().waitFor();
    assert.equal(await page.evaluate(key => localStorage.getItem(key), KEY), null);
    assert.deepEqual([errors, external], [[], []]);
  });
});
