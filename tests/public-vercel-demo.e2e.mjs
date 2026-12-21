// Keep the fictional journey isolated from the selected public release.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import test from 'node:test';
import {chromium,webkit} from 'playwright';
import {cpSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {authoredRelease,testRelease} from './demo-release-fixture.mjs';

function fixture(t) {
  const cwd=mkdtempSync(join(tmpdir(),'stepnav-disclosures-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  for(const path of ['demo','scripts','lib','package.json','vercel.json','index.html','style.css','app.js','favicon.svg'])
    cpSync(path,join(cwd,path),{recursive:true});
  return cwd;
}

test('the public Vercel demo supports the student journey on fictional data only', {timeout:60_000}, async t => {
  const cwd=fixture(t);
  authoredRelease(cwd);
  execFileSync(process.execPath,['scripts/build-vercel-demo.mjs'],{cwd});
  const preview = spawn(process.execPath, ['scripts/preview-vercel-demo.mjs'], {
    cwd, env:{STEPNAV_WEB_PORT:'0'}, stdio:['ignore', 'pipe', 'inherit'],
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
      await page.locator('#destination-button').click();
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

test('source disclosures on a disposable release fixture, without external navigation', {timeout:60000},async t=>{
  const cwd=fixture(t);
  const records=testRelease(cwd);
  execFileSync(process.execPath,['scripts/build-vercel-demo.mjs'],{cwd});
  await checkDisclosures(t,cwd,records,true);
});

test('source disclosures for every program in the local public build', {timeout:60000},async t=>{
  const {records}=JSON.parse(readFileSync('demo/release.json','utf8'));
  await checkDisclosures(t,process.cwd(),records,false);
});

async function checkDisclosures(t,cwd,records,isFixture){
  const preview=spawn(process.execPath,['scripts/preview-vercel-demo.mjs'],{cwd,env:{STEPNAV_WEB_PORT:'0'},stdio:['ignore','pipe','inherit']});
  const stopped=once(preview,'close');
  t.after(async()=>{preview.kill('SIGTERM');await stopped});
  const lines=createInterface({input:preview.stdout});
  const [ready]=await once(lines,'line',{signal:AbortSignal.timeout(10000)});
  lines.close();
  const origin=ready.match(/http:\/\/127\.0\.0\.1:\d+/)[0]+'/students.html';
  const browser=await chromium.launch({args:['--disable-background-networking']});
  t.after(()=>browser.close());
  if(!isFixture)await t.test('clicking search with suggestions open keeps the submit button in place',async t=>{
    const engines=[browser];
    if(process.env.STEPNAV_WEBKIT==='1'){
      const safari=await webkit.launch();
      t.after(()=>safari.close());
      engines.push(safari);
    }
    for(const engine of engines){
      const page=await engine.newPage({viewport:{width:1350,height:860},timezoneId:'Asia/Seoul'});
      try{
        page.setDefaultTimeout(5500);
        await page.clock.setFixedTime(new Date('2026-12-15T12:00:00+09:00'));
        await page.goto(origin);
        await page.locator('#destination-button').click();
        await page.locator('#destination-query').fill('장학금');
        await page.locator('#destination-suggestions button').first().waitFor();
        const submit=page.locator('#destination-submit');
        const before=await submit.boundingBox();
        // Exercise the WebKit focus sequence even on Chromium-only CI runners.
        await page.locator('#destination-dialog').focus();
        assert.deepEqual(await submit.boundingBox(),before);
        await page.locator('#destination-query').focus();
        await submit.click();
        await page.locator('.program-card').first().waitFor();
        assert.equal(await page.locator('#destination-dialog').isVisible(),false);
      }finally{await page.close();}
    }
  });
  for(const width of [1440,390])await t.test(String(width),async t=>{
    const page=await browser.newPage({viewport:{width,height:850},isMobile:width===390,timezoneId:'Asia/Seoul'});
    t.after(()=>page.close());
    page.setDefaultTimeout(5500);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      if(new URL(route.request().url()).origin===new URL(origin).origin)return route.continue();
      errors.push('external request');return route.abort();
    });
    // Keep the overview populated even after the release's application deadlines.
    await page.clock.setFixedTime(new Date('2026-12-15T12:00:00+09:00'));
    await page.goto(origin);
    assert.equal(await page.locator('body > p[role="status"]').count(),0);
    assert.equal(await page.locator('#welfare-app').evaluate(el=>el.getBoundingClientRect().top),0);
    assert.ok(await page.locator('#welfare-app').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight+1));
    if(!isFixture)await t.test('the overview fits without vertical scrolling',async()=>{
      await checkOverview(page,width);
    });
    if(!isFixture)await t.test('interest notices stay on this device and open the corresponding program',async()=>{
      await page.goto(origin);
      await page.locator('#notice-open').click();
      await page.locator('#notice-term').fill('영천');
      await page.locator('#notice-form button').click();
      await page.getByText('키워드를 등록했어요.').waitFor();
      assert.equal(await page.locator('.notice-row').count(),1);
      assert.match(await page.locator('.notice-row').innerText(),/SOS 장학금/);
      await page.locator('.notice-row').click();
      await page.locator('.route-header h1').filter({hasText:'SOS 장학금'}).waitFor();
      await page.goto(origin);
      await page.evaluate(()=>{
        const key='stepnav-public-sources-v1';
        const state=JSON.parse(localStorage.getItem(key));
        Object.values(state.noticeWatches)[0].seen={};
        localStorage.setItem(key,JSON.stringify(state));
      });
      await page.reload();
      await page.locator('#notice-open').click();
      assert.equal((await page.locator('#notice-count').innerText()).trim(),'1');
      await page.getByRole('button',{name:'변경 1건 확인'}).click();
      await page.getByText('변경 사항을 확인했어요.').waitFor();
      assert.equal(await page.locator('#notice-count').innerText(),'');
      assert.equal(await page.locator('.notice-row').count(),1);
      await page.getByRole('button',{name:'영천 키워드 삭제'}).click();
      await page.getByText('키워드를 삭제했어요.').waitFor();
      assert.ok(await page.locator('.notice-row').count()>1);
      await page.locator('[data-action=notice-close]').click();
      await page.goto('about:blank');
    });
    for(const row of records){
      await page.goto(origin+'#/route/'+row.id);
      await page.locator('[data-action="route-info"]:visible').first().click();
      const panel=page.locator('#route-info-dialog details').filter({hasText:'공식 자료·확인일'});
      await panel.locator('summary').click();
      const text=await panel.innerText();
      const collected=new Date(Date.parse(row.collectedAt)+9*3600000).toISOString().slice(0,10);
      for(const fact of [row.fields.title,row.rights.name,row.rights.license,'수집일 '+collected,'자료 확인일 '+row.checkedAt,'신청처 확인 필요'])
        assert.ok(text.includes(fact),text);
      assert.deepEqual(await panel.locator('a').evaluateAll(as=>as.map(a=>a.href)),[row.rights.terms,row.rights.url]);
      if(/\/fileData\.do/.test(row.rights.url)){
        assert.match(text,/자료 출처 · 공공데이터 CSV/);
        assert.equal(await page.locator('a[href*="fileData.do"]:not(.source-link)').count(),0);
      }
      const body=await page.locator('body').innerText();
      assert.match(body,/추가 확인/);
      if(isFixture&&row.sourceId==='S01')assert.match(body,/마감/);
      await page.goto('about:blank');
    }
    if(!isFixture)await t.test('map and list agree across Korean deadlines',async t=>{
      t.after(async()=>{
        await page.goto('about:blank');
        await page.clock.setFixedTime(new Date('2026-12-15T12:00:00+09:00'));
      });
      const overview=async time=>{
        await page.clock.setFixedTime(new Date(time+'+09:00'));
        await page.goto(origin+'?asOf='+time);
        await page.locator('.welcome-screen').waitFor();
      };
      const scholarship=page.locator('.map-cluster.academic');
      const count=page.locator('.results-heading strong');
      await overview('2026-12-18T23:59:59');
      assert.equal(await scholarship.innerText(),'10');
      await page.clock.setFixedTime(new Date('2026-12-19T00:00:00+09:00'));
      await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
      assert.equal(await scholarship.innerText(),'9');
      await scholarship.click();
      assert.equal(await count.innerText(),'제도 9개');
      await overview('2027-03-01T12:00:00');
      assert.equal(await scholarship.innerText(),'마감');
      assert.equal(await page.locator('.map-cluster.is-empty').count(),3);
      assert.equal(await page.locator('.map-cluster').nth(2).innerText(),'1');
      await scholarship.click();
      assert.match(await page.locator('.empty-state').innerText(),/마감된 제도 10건/);
      await page.locator('[data-action=include-closed]').click();
      assert.equal(await count.innerText(),'제도 10개');
      assert.ok(await page.locator('#include-closed').isChecked());
      if(width===390){
        const filter=page.locator('.advanced-filters');
        assert.equal(await filter.evaluate(el=>el.open),false);
        await filter.locator('summary').click();
        await page.locator('#include-closed').uncheck();
        assert.equal(await count.innerText(),'제도 0개');
        assert.ok(await page.locator('[data-action=include-closed]').isVisible());
      }
    });
    if(!isFixture)await t.test('national profile, storage and verdicts',async()=>{
      await page.goto(origin);
      await checkStudentForm(page,origin,records,width);
    });
    assert.deepEqual(errors,[]);
  });
}

async function checkOverview(page,width){
  const fits=async(selector='#panel-scroll')=>{
    const overflow=await page.locator(selector).evaluate(el=>el.scrollHeight-el.clientHeight);
    assert.ok(overflow<=1,selector+' overflowed by '+overflow+'px');
  };
  await page.locator('.welcome-screen').waitFor();
  const panelWidth=()=>page.locator('#main').evaluate(el=>el.getBoundingClientRect().width);
  const initialWidth=await panelWidth();
  const camera=()=>page.locator('.nav-camera').getAttribute('transform');
  const initialCamera=await camera();
  const districtCenters=()=>page.locator('.district-label .map-label.is-placed').evaluateAll(labels=>labels.map(label=>{
    const r=label.getBoundingClientRect();
    return [label.textContent,r.x+r.width/2,r.y+r.height/2];
  }));
  const initialLabels=await districtCenters();
  assert.equal(initialLabels.length,6);
  for(const tab of ['guide','journeys','home']){
    await page.locator('[data-view='+tab+']:visible').first().click();
    if(tab==='guide')await page.locator('.guide-empty').waitFor();
    assert.equal(await camera(),initialCamera,tab+' changed the overview camera');
    assert.equal(await panelWidth(),initialWidth);
    assert.deepEqual(await districtCenters(),initialLabels,tab+' moved district names');
  }
  assert.doesNotMatch(await page.locator('body').innerText(),/전국 대학생/);
  const centers=await page.locator('.brand > span, .panel-header button:visible svg').evaluateAll(nodes=>
    nodes.map(node=>{const box=node.getBoundingClientRect();return box.top+box.height/2;}));
  assert.ok(centers.length>=3 && Math.max(...centers)-Math.min(...centers)<=1);
  assert.equal(await page.locator('#map-background .district').count(),6);
  assert.deepEqual(await page.locator('.district-label .map-label.is-placed').allTextContents(),['생활·경제','건강·돌봄','일자리·창업','문화·여가','교육·장학','주거·교통'].map(name=>name.replace('·','\u202f·\u202f')));
  const counts=page.locator('.map-cluster .map-number:visible');
  assert.deepEqual(await counts.allTextContents(),['2','0','1','0','10','0']);
  assert.equal(await page.locator('button.map-cluster').count(),3);
  assert.ok(await page.locator('#map-background .district').evaluateAll(areas=>areas.every(area=>{
    const id=[...area.classList].find(c=>c.startsWith('district-')).slice('district-'.length);
    const block=area.getBoundingClientRect();
    const title=document.querySelector('.district-label.'+id+' .map-label').getBoundingClientRect();
    const dot=document.querySelector('.map-cluster.'+id+' .map-number').getBoundingClientRect();
    const cx=r=>(r.left+r.right)/2, cy=r=>(r.top+r.bottom)/2;
    return Math.abs(cx(title)-cx(block))<5&&Math.abs((cy(title)+cy(dot))/2-cy(block))<5;
  })));
  assert.ok(await counts.evaluateAll(nodes=>nodes.every(node=>{
    const n=node.getBoundingClientRect(), circle=node.parentElement.getBoundingClientRect();
    return Math.abs(n.left+n.right-circle.left-circle.right)<1&&Math.abs(n.top+n.bottom-circle.top-circle.bottom)<1;
  })));
  const origin=page.locator('button.map-origin');
  assert.equal(await origin.innerText(),'');
  assert.ok(await origin.locator('svg').evaluate(el=>el.getBoundingClientRect().width>=28));
  const checkCountBackground=async()=>assert.ok(await counts.evaluateAll(nodes=>
    nodes.every(n=>getComputedStyle(n.parentElement).backgroundColor==='rgb(255, 255, 255)')));
  const steps=page.locator('.first-steps');
  assert.equal(await steps.locator('li').count(),3);
  assert.deepEqual(await steps.locator('li').allInnerTexts(),['목적지 선택','경로 탐색','안내 시작']);
  assert.equal(await page.locator('#profile-summary').innerText(),'내 위치 설정');
  assert.ok(await steps.evaluate(el=>el.scrollWidth<=el.clientWidth&&parseFloat(getComputedStyle(el).letterSpacing)>0));
  const lights=page.locator('.building-lights');
  await page.emulateMedia({colorScheme:'dark'});
  await lights.waitFor();
  await checkCountBackground();
  assert.ok(await lights.locator('path').count()>0);
  if(width>=900){
    await page.locator('.theme-button').click();
    await lights.waitFor({state:'hidden'});
  }
  await page.emulateMedia({colorScheme:'light'});
  await lights.waitFor({state:'hidden'});
  await checkCountBackground();
  await fits();
  await origin.click();
  await page.locator('#profile-dialog').waitFor();
  assert.equal(await page.locator('#profile-title').innerText(),'내 위치 설정');
  await fits('#profile-dialog .sheet-body');
  await page.locator('[data-action=close-profile]').click();
  await page.locator('.browse-all').click();
  const rows=page.locator('#program-grid .program-card');
  await rows.first().waitFor();
  const total=await rows.count();
  await fits();
  if(width===390){
    const next=page.locator('[data-action=next-programs]');
    if(await next.isVisible()){
      await next.click();
      assert.ok(await rows.first().isHidden());
      await fits();
      await page.locator('[data-action=previous-programs]').click();
    }
    await page.locator('.list-toggle').click();
    await fits();
  }
  assert.equal(await panelWidth(),initialWidth);
  const visibleRows=page.locator('#program-grid .program-card:visible');
  const seen=new Set();
  for(let i=0;i<total;i++){
    for(const id of await visibleRows.evaluateAll(nodes=>nodes.map(node=>node.dataset.program))){
      assert.ok(!seen.has(id));
      seen.add(id);
    }
    const next=page.locator('[data-action=next-programs]');
    if(!await next.isVisible() || await next.isDisabled())break;
    await next.click();
    await fits();
  }
  assert.equal(seen.size,total);
  const previous=page.locator('[data-action=previous-programs]');
  if(await previous.isVisible() && await previous.isEnabled()){
    const last=await visibleRows.first().getAttribute('data-program');
    await visibleRows.first().locator('.card-title').click();
    await page.locator('[data-action=back]').click();
    await page.locator('#program-grid').waitFor();
    assert.equal(await visibleRows.first().getAttribute('data-program'),last);
    await previous.click();
  }
  if(width===390){
    await page.locator('.card-title:visible').last().click();
    await page.locator('[data-action=back]').click();
    await page.locator('.list-toggle[aria-expanded=true]').click();
    await page.locator('.map-view').waitFor();
  }
  await page.locator('.card-title:visible').first().click();
  await page.locator('.trip-plan').waitFor();
  await fits();
  assert.equal(await panelWidth(),initialWidth);
  await page.locator('[data-action=back]').click();
  await page.locator('#destination-button').click();
  const groups=page.locator('[data-action=destination-group]');
  const multi=groups.filter({has:page.locator('small',{hasText:/^([3-9]|[1-9]\d+)건$/})}).first();
  if(await multi.count()){
    await multi.click();
    const options=page.locator('[data-action=destination-choice]');
    const titles=await options.locator('span').allTextContents();
    await options.nth(1).click();
    await options.nth(3).click();
    await page.click('#destination-submit');
    await rows.first().waitFor();
    assert.equal(await rows.count(),2);
    assert.deepEqual((await rows.locator('.card-title > span').allTextContents()).sort(),[titles[1],titles[3]].sort());
    await page.click('#destination-button');
    await multi.click();
    assert.equal(await page.locator('#destination-options [aria-pressed=true]').count(),2);
    await options.first().click();
    await page.click('#destination-back');
  }
  await groups.first().click();
  await page.locator('[data-action=destination-choice][data-index="1"]').click();
  await page.locator('#destination-submit').click();
  await page.locator('.trip-plan').waitFor();
  await page.locator('[data-action=back]').click();
  await page.locator('#destination-button').click();
  const destination=page.locator('#destination-query');
  const clearSearch=page.locator('#destination-form .clear-query');
  assert.ok(await clearSearch.isHidden());
  await destination.fill('임시 검색');
  await clearSearch.click();
  assert.equal(await destination.inputValue(),'');
  assert.ok(await destination.evaluate(el=>el===document.activeElement));
  assert.ok(await clearSearch.isHidden());
  await destination.fill('없는경로XYZ');
  await destination.press('Enter');
  await page.locator('.empty-state').waitFor();
  assert.equal(await panelWidth(),initialWidth);
  assert.equal(await page.locator('#panel-scroll [data-action=clear-search]').count(),0);
  await page.locator('#clear-destination').click();
  await page.locator('.welcome-screen').waitFor();
  assert.equal(await destination.inputValue(),'');
  assert.ok(await page.locator('#destination-suggestions').isHidden());
  await page.locator('#destination-button').click();
  await destination.fill('없는경로XYZ');
  await destination.press('Enter');
  await page.locator('.empty-state').waitFor();
  const suggested=page.locator('.empty-examples button');
  assert.ok(await suggested.count());
  await suggested.first().click();
  await visibleRows.first().waitFor();
  assert.equal(await panelWidth(),initialWidth);
  assert.ok(await page.locator('#program-grid').evaluate(el=>el.scrollWidth<=el.clientWidth));
}

async function checkStudentForm(page,origin,records,width){
  const key='stepnav-public-sources-v1';
  const form=page.locator('#profile-form');
  const open=()=>page.locator('#departure-button').click();
  const value=field=>form.locator('[data-field="'+field+'"] .profile-field-value').innerText();
  const save=async()=>{
    await form.locator('[type=submit]').click();
    await page.locator('#profile-dialog').waitFor({state:'hidden'});
    await page.reload();
    await page.locator('#page-content[aria-busy=false]').waitFor();
  };
  const choose=async(field,choice)=>{
    await form.locator('[data-field="'+field+'"]').click();
    await page.locator('#profile-choice-dialog [value="'+choice+'"]').check();
    await page.locator('#profile-choice-dialog [type=submit]').click();
  };
  const seed=async profile=>{
    await page.evaluate(([key,profile])=>localStorage.setItem(key,JSON.stringify({profile})),[key,profile]);
    await page.reload();
    await open();
  };
  const stored=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)).profile,key);
  await seed({schoolId:'national-students',enrollment:'leave',year:'3',major:'cs',residence:'52110',age:24,
    employment:'employed',semester:'lost',discipline:'무효',interests:['aid']});
  assert.equal(await form.locator('[data-field=schoolId]').count(),0);
  assert.deepEqual(await form.locator('.profile-field-label').allTextContents(),
    ['학적','대학 구분','학기·과정','계열','거주 시·도','취업 상태']);
  assert.equal(await value('province'),'전북특별자치도');
  assert.equal(await form.locator('[name=district]').inputValue(),'전주시');
  assert.equal(await value('enrollment'),'휴학 중');
  assert.equal(await value('employment'),'취업·근로 중');
  const birth=form.getByLabel('생년월일');
  assert.equal(await birth.inputValue(),'');
  assert.equal(await form.locator('[name=age]').count(),0);
  assert.equal(await value('semester'),'미선택');
  assert.equal(await value('discipline'),'미선택');
  assert.equal(await form.locator('[name=interests]').count(),0);
  await save();
  const old=await stored();
  assert.deepEqual([old.year,old.major,old.semester,old.discipline],['3','cs','lost','무효']);
  assert.equal(old.age,24);
  await open();
  for(const invalid of ['20010229','20261216','200201','200112123']){
    await birth.fill(invalid);
    await form.locator('[type=submit]').click();
    assert.ok(await birth.evaluate(input=>input.validity.customError));
  }
  await birth.fill('20021216');
  assert.equal(await birth.inputValue(),'2002.12.16');
  await save();
  assert.equal((await stored()).age,undefined);
  assert.match(await page.locator('#profile-summary').textContent(),/만 23세/);
  assert.ok(!page.url().includes('2002'));
  await open();
  assert.equal(await birth.inputValue(),'2002.12.16');
  await birth.fill('2002-12-15');
  await save();
  assert.match(await page.locator('#profile-summary').textContent(),/만 24세/);
  await open();
  await birth.fill('');
  await save();
  assert.doesNotMatch(await page.locator('#profile-summary').textContent(),/세/);
  await seed({residence:'outside',year:'2',age:999,employment:'other'});
  assert.equal(await value('province'),'미선택');
  assert.equal(await value('employment'),'미선택');
  assert.ok(await form.locator('[name=district]').isDisabled());
  await save();
  assert.equal((await stored()).residence,'outside');
  assert.equal((await stored()).age,999);
  await open();
  for(const [name,count] of [['province',17],['university',8],['semester',11],['discipline',7]]){
    assert.equal(await form.locator('select[name="'+name+'"] option').count(),count+1);
  }
  await choose('enrollment','enrolled');
  await choose('university',width===390?'전문대':'4년제');
  await choose('semester',width===390?'대학 신입생':'3학기');
  await choose('discipline',width===390?'인문':'공학');
  assert.equal(await form.locator('[name=district]').getAttribute('placeholder'),'예) 전주시');
  await choose('province','경상남도');
  await form.locator('[name=district]').fill('창원시');
  if(width===390){
    await choose('province','서울특별시');
    assert.equal(await form.locator('[name=district]').inputValue(),'');
  }
  await save();
  await open();
  assert.equal(await value('semester'),width===390?'대학 신입생':'3학기');
  assert.equal(await value('province'),width===390?'서울특별시':'경상남도');
  assert.equal(await form.locator('[name=district]').inputValue(),width===390?'':'창원시');
  await form.locator('[data-action=close-profile]').click();
  const route=async title=>{
    const row=records.find(r=>r.fields.title===title);
    await page.goto(origin+'#/route/'+row.id);
    await page.locator('.route-header h1').filter({hasText:title}).waitFor();
    return row;
  };
  await route('대학생 재능봉사 캠프');
  assert.match(await page.locator('.trip-condition').innerText(),/추가 확인 필요/);
  assert.match(await page.locator('.application-meta').innerText(),/대학별/);
  assert.match(await page.locator('.notice-evidence a').getAttribute('href'),/^https:\/\/portal\.kosaf\.go\.kr\//);
  assert.match(await page.locator('.notice-evidence').innerText(),/소속 대학/);
  assert.doesNotMatch(await page.locator('.application-meta').innerText(),/12. 31/);
  await route('장학생');
  assert.equal(await page.locator('.route-header h1').innerText(),'박신양FUN장학회 장학생');
  const row=await route('도내 대학 해외교환 장학생');
  await page.locator('[data-action=route-info]:visible').first().click();
  const info=page.locator('#route-info-dialog');
  assert.match(await info.innerText(),/추가 확인 필요/);
  await info.locator('.student-evidence summary').click();
  assert.equal(await info.locator('.student-evidence p').textContent(),row.fields.eligibility);
  await info.locator('[data-action=close-route-info]').click();
  await route('대학생 재능봉사 캠프');
  await page.locator('.trip-origin').click();
  await choose('semester','박사과정');
  await save();
  assert.match(await page.locator('.trip-condition').innerText(),/추가 확인 필요/);
}
