// Use the local approved snapshot. Intercept before any external traffic is sent.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {chromium} from 'playwright';

const read = file => JSON.parse(readFileSync(file));
const archive = process.env.STEPNAV_CAPTURE_ROOT || '..';
const {candidates} = read(archive+'/tmp/catalog-followup/review-final/review-ledger.json');
const {approved} = read('.run/portfolio-approval.json');
const rows = approved.map(id => candidates.find(c => c.apiId === id));
const queries = ['통학비 절감','취업 준비 지원','익산 전입 정착비 지원','익산시 전입세대 전입장려금'];
const items = ['iksan-commuter-rail-aid','national-employment-support','iksan-student-relocation-aid','iksan-household-relocation-aid'];
const clean = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const shot = (page,name) => page.screenshot({path:'.run/'+name+'.png',fullPage:true});

test('실제 승인 자료의 목표별 내비게이션', {timeout:90000}, async t => {
  const server = spawn(process.execPath,['scripts/preview-portfolio.mjs'],{env:{...process.env,STEPNAV_WEB_PORT:'0'},stdio:['ignore','pipe','inherit']});
  const stopped = once(server,'exit');
  t.after(async () => { server.kill(); await stopped; });
  const lines = createInterface({input:server.stdout});
  const [line] = await once(lines,'line',{signal:AbortSignal.timeout(10000)});
  const origin = line.match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  lines.close();
  const browser = await chromium.launch({args:['--disable-background-networking']});
  t.after(() => browser.close());
  for (const [device,width,height] of [['desktop',1440,900],['mobile',390,844]]) {
    const settings = {viewport:{width,height},isMobile:width<500,hasTouch:width<500,locale:'ko-KR',serviceWorkers:'block'};
    await t.test(device,async t => {
      const context = await browser.newContext(settings);
      t.after(() => context.close());
      const requests = [], errors = [];
      await context.route('**/*',route => {
        const url = route.request().url();
        if (new URL(url).origin === origin) return route.continue();
        requests.push(url);
        return route.fulfill({contentType:'text/plain',body:'External navigation intercepted locally.'});
      });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      page.on('pageerror',e => errors.push(e.message));
      await page.goto(origin);
      const panel = page.locator('#panel');
      const select = (name,value) => page.locator('select[name="'+name+'"]').selectOption(value);
      await select('residence','52140');
      await select('enrollment','enrolled');
      await select('employment','unemployed');
      await select('elapsed','early');
      assert.equal(await page.locator('.destination-card').count(),3);
      await shot(page,device+'-start');
      const search = page.locator('#search');
      await search.fill('일치하지않는검색어');
      assert.equal(await page.locator('.choice,.destination-card').count(),0);
      for (const [index,id] of items.entries()) {
        const p = rows.find(p => p.id === id);
        await t.test(p.title, async () => {
          await search.fill(p.title);
          assert.ok((await panel.innerText()).includes(p.title));
          await search.fill(queries[index]);
          await search.press('Enter');
          const choice = page.locator('.choice').filter({hasText:p.title});
          assert.equal(await page.locator('.choice').count(),index < 2 ? 1 : 2);
          assert.ok(await clean(page));
          await choice.locator('summary').click();
          assert.ok((await choice.innerText()).includes(p.target));
          assert.ok((await choice.innerText()).includes(p.schedule));
          assert.match(await choice.innerText(),/준비서류[\s\S]*현재 접수 여부 · 공식 안내에서 확인/);
          assert.match(await choice.innerText(),/온통청년 Open API[\s\S]*2026-12-07/);
          await choice.locator('summary').click();
          if (index === 2) {
            assert.match(await panel.locator('.notice').innerText(),/중복 수급할 수 없습니다/);
            const labels = async () => page.locator('.choice .badge').allTextContents();
            assert.deepEqual(await labels(),['지금 확인할 경로','기다려야 할 경로']);
            await shot(page,device+'-before');
            await page.locator('.choice').filter({hasText:'기다려야 할 경로'}).locator('button').click();
            assert.match(await panel.locator('.task').innerText(),/6개월 경과 후 현 위치를 수정/);
            assert.equal(await panel.locator('[data-action="confirm:prepare"]').count(),0);
            await panel.locator('[data-action="compare"]').click();
            await select('elapsed','half');
            assert.deepEqual(await labels(),['지금 확인할 경로','지금 확인할 경로']);
            assert.doesNotMatch(await panel.innerText(),/신청 가능|자격 충족/);
            await select('enrollment','graduate');
            assert.equal(await choice.locator('.badge').innerText(),'추가 확인이 필요한 경로');
            await select('enrollment','enrolled');
            await shot(page,device+'-after');
          }
          await choice.locator('button').click();
          assert.match(await panel.innerText(),/지금 할 일[\s\S]*다음 행동/);
          assert.ok(await clean(page));
          await page.locator('[data-action="confirm:prepare"]').click();
          assert.equal(await page.locator('.official').getAttribute('href'),p.apply);
          const popup = context.waitForEvent('page');
          await page.locator('.official').click();
          const external = await popup;
          await external.waitForLoadState();
          assert.equal(external.url(),p.apply);
          assert.equal(await external.evaluate(() => window.opener === null),true);
          await external.close();
          await page.reload();
          await page.locator('[data-action="confirm:apply"]').waitFor();
          assert.equal(await panel.locator('h2').innerText(),p.title);
          assert.equal(await page.locator('[name="elapsed"]').inputValue(),index < 2 ? 'early' : 'half');
          assert.equal(await page.locator('[name="enrollment"]').inputValue(),'enrolled');
          assert.equal(await panel.locator('.done').count(),1);
          assert.match(await panel.innerText(),/신청처를 열었습니다/);
          if (index === 3) await shot(page,device+'-return');
          await page.locator('[data-action="confirm:apply"]').click();
          await page.reload();
          await page.locator('[data-action="confirm:result"]').click();
          assert.match(await panel.innerText(),/직접 체크한 진행 기록/);
          await page.locator('[data-action="undo"]').click();
          assert.equal(await panel.locator('.done').count(),2);
          await page.locator('[data-action="confirm:result"]').click();
          await page.reload();
          await page.getByText('모든 단계를 기록했습니다.',{exact:true}).waitFor();
          assert.equal(await panel.locator('li.done').count(),3);
          if (index === 3) await shot(page,device+'-complete');
        });
      }
      assert.deepEqual(requests, items.map(id => rows.find(p => p.id === id).apply));
      assert.deepEqual(errors,[]);
      await page.locator('#history').click();
      assert.equal(await panel.locator('.resume').count(),4);
      for (const path of ['/.env','/data/catalog.json','/admin','/policies.json.bak','/demo-info.html']) {
        assert.equal((await context.request.get(origin+path)).status(),404);
      }
    });
    for (const id of items) {
      const policy = rows.find(p => p.id === id);
      await t.test(device+' · '+policy.title+' 검토일 변경 후 체크 유지 및 완료',async t => {
        const context = await browser.newContext(settings);
        t.after(() => context.close());
        await context.route('**/*',route => new URL(route.request().url()).origin === origin
          ? route.continue() : route.abort());
        const page = await context.newPage();
        page.setDefaultTimeout(5000);
        await verifyReviewChange(page,origin,device,policy);
      });
    }
  }
});

async function verifyReviewChange(page,origin,device,policy) {
  const confirm = step => page.locator('[data-action="confirm:'+step+'"]');
  const resume = page.getByRole('button',{name:'변경 내용 확인 후 이어가기',exact:true});
  const done = page.locator('#panel li.done');
  await page.goto(origin);
  await page.locator('[name="residence"]').selectOption('52140');
  await page.locator('[name="enrollment"]').selectOption('enrolled');
  await page.locator('[name="employment"]').selectOption('unemployed');
  await page.locator('[name="elapsed"]').selectOption('half');
  await page.locator('#search').fill(policy.title);
  await page.locator('.choice').filter({hasText:policy.title}).locator('button').click();
  await confirm('prepare').click();
  // Cover both an application still to record and one already checked by the user.
  const applied = policy.id === 'iksan-household-relocation-aid';
  if (applied) await confirm('apply').click();
  const previous = await done.allTextContents();
  assert.equal(previous.length,applied ? 2 : 1);

  // Only the test page sees a new review date. No change to the approved artifacts.
  const revised = read('dist/portfolio/policies.json');
  const program = revised.programs.find(p => p.id === policy.id);
  assert.equal(program.checkedAt,policy.checkedAt);
  program.checkedAt = '2026-12-08';
  await page.route(origin+'/policies.json',route => route.fulfill({json:revised}));
  await page.reload();
  await page.locator('#panel .task').waitFor();
  assert.equal(await page.locator('#panel [role="status"]').innerText(),'정책 정보가 바뀌었어요');
  assert.equal(await page.locator('#panel h2').innerText(),policy.title);
  assert.match(await page.locator('.task').innerText(),/2026-12-08/);
  assert.deepEqual(await done.allTextContents(),previous);
  assert.equal(await page.locator('[data-action^="confirm:"],[data-action="undo"]').count(),0);
  assert.ok(await resume.isVisible());
  assert.ok(await clean(page));
  if (policy.id === 'national-employment-support') await shot(page,device+'-review-change');

  // Selecting the route again must not acknowledge the change.
  await page.locator('#history').click();
  await page.locator('#panel .resume').click();
  await resume.waitFor();
  await page.reload();
  await resume.click();
  assert.deepEqual(await done.allTextContents(),previous);
  await page.reload();
  await confirm(applied ? 'result' : 'apply').waitFor();
  assert.equal(await resume.count(),0);
  assert.deepEqual(await done.allTextContents(),previous);
  if (!applied) await confirm('apply').click();
  assert.equal(await done.count(),2);
  await confirm('result').click();
  await page.reload();
  await page.getByText('모든 단계를 기록했습니다.',{exact:true}).waitFor();
  assert.equal(await done.count(),3);
  assert.equal(await resume.count(),0);
}
