import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {readFileSync} from 'node:fs';
import {chromium,webkit} from 'playwright';

test('public finder and regional routes use the reviewed release only',{timeout:150000},async t=>{
  const proc=spawn(process.execPath,['scripts/preview-vercel-demo.mjs'],{env:{...process.env,STEPNAV_WEB_PORT:'0'},stdio:['ignore','pipe','inherit']});
  const stopped=once(proc,'close');
  t.after(async()=>{proc.kill('SIGTERM');await stopped;});
  const [line]=await once(createInterface({input:proc.stdout}),'line',{signal:AbortSignal.timeout(10000)});
  const origin=line.match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  const {finder}=JSON.parse(readFileSync('dist/vercel/api-data/health.json'));
  const engines=process.env.STEPNAV_WEBKIT==='1'?[chromium,webkit]:[chromium];
  for(const engine of engines){
    const browser=await engine.launch();
    t.after(()=>browser.close());
    for(const width of [1280,390,320])await t.test(engine.name()+' '+width,async t=>{
      const page=await browser.newPage({viewport:{width,height:width===320?675:844},reducedMotion:'reduce',isMobile:width<600,hasTouch:width<600});
      t.after(()=>page.close());
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.on('request',req=>{
        const url=new URL(req.url());
        if(url.origin!==origin||(req.method()!=='GET'&&!(url.pathname==='/api/ratings'&&req.method()==='PUT'))||url.pathname.includes('local-directory')||decodeURIComponent(url.search).includes('면접'))errors.push(req.url());
      });
      page.setDefaultTimeout(10000);
      await page.clock.setFixedTime(new Date(finder.asOf+'T12:00:00+09:00'));
      const click=s=>page.locator(s).first().click();
      const pick=async (label,value)=>{
        const trigger=page.locator('[data-area="'+label+'"]');
        await trigger.click();
        const dialog=page.locator('dialog.area-picker[open]');
        await dialog.waitFor();
        assert.equal(await dialog.locator('button[aria-pressed="true"]').count(),1);
        assert.ok(await dialog.evaluate(el=>{
          const rect=el.getBoundingClientRect();
          return rect.left>=0&&rect.right<=innerWidth+1&&rect.bottom<=innerHeight+1&&el.scrollWidth<=el.clientWidth+1;
        }));
        await dialog.locator('button[value="'+value+'"]').click();
        await dialog.waitFor({state:'detached'});
        assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);
        if(value)assert.equal(await trigger.innerText(),value);
      };
      const query=async text=>{
        await click('#destination-button');
        await page.fill('#destination-query',text);
        await click('#destination-submit');
        await page.waitForSelector('.notice-list');
      };
      const check=async count=>{
        await page.waitForSelector('.jb-tiles button');
        assert.equal(await page.locator('button.topic-pin:visible').count(),count);
        assert.equal(await page.locator('.jb-tiles button').count(),count);
        assert.ok(await page.locator('.jb-browser').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        const sizes=await page.locator('.jb-tiles span').allTextContents();
        const total=sizes.reduce((n,s)=>n+Number(s.replace(/\D/g,'')),0);
        assert.equal(await page.locator('.finder-line strong').textContent(),total.toLocaleString('ko-KR')+'건');
        return total;
      };
      await page.goto(origin+'/');
      assert.equal(await check(6),finder.policies);
      await query('가정양육수당 지원');
      const gov=page.locator('.notice-list > details').filter({hasText:'가정양육수당 지원'}).first();
      await gov.locator('summary').first().click();
      await gov.locator('a[href="https://www.gov.kr/portal/rcvfvrSvc/dtlEx/134200005012"]').waitFor({state:'attached'});
      const rating=gov.locator('.policy-rating');
      await rating.getByText('첫 별점을 남겨 보세요').waitFor();
      assert.ok(await rating.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      const vote=async n=>rating.getByRole('button',{name:n+'점',exact:true}).click();
      await vote(4);
      await rating.getByText('내 별점 4점').waitFor();
      await rating.getByText('1건 참여 · 5건부터 평균 공개').waitFor();
      assert.ok(await rating.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await vote(5);
      await rating.getByText('내 별점 5점').waitFor();
      assert.doesNotMatch(await rating.innerText(),/평균 [0-9]/);
      const current=await page.request.get(origin+'/api/ratings?id=gov-134200005012');
      assert.deepEqual(await current.json(),{count:1,average:null,mine:0});
      await gov.locator('summary').first().click();
      await gov.locator('summary').first().click();
      await rating.locator('.filled[aria-pressed="true"]').waitFor();
      await rating.getByRole('button',{name:'내 별점 취소'}).click();
      await rating.getByText('첫 별점을 남겨 보세요').waitFor();
      await click('.finder-info button');
      await pick('시·도','전북특별자치도');
      await pick('시·군·구','전주시');
      await query('면접 정장');
      assert.match(await page.locator('.notice-list').innerText(),/전주시/);
      assert.doesNotMatch(await page.locator('.notice-list').innerText(),/정읍시|군산시/);
      await click('a[href="/youth.html"]');
      assert.equal(await check(6),finder.youth);
      await click('[data-area="시·도"]');
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.evaluate(()=>document.activeElement.value),'서울특별시');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.area-picker',{state:'detached'});
      assert.equal(await page.locator('[data-area="시·도"]').innerText(),'전국');
      await pick('시·도','경기도');
      await pick('시·군·구','수원시');
      await pick('시·도','전북특별자치도');
      assert.equal(await page.locator('[data-area="시·군·구"]').innerText(),'시·군·구 전체');
      assert.equal(await check(6),finder.jeonbuk);
      await pick('시·군·구','전주시');
      await query('면접 정장');
      const yth=page.locator('.notice-list > details').filter({hasText:'온통청년'}).first();
      await yth.locator('summary').first().click();
      await yth.locator('a[href="https://www.youthcenter.go.kr/youthPolicy/ythPlcyTotalSearch/ythPlcyDetail/20260428005400212894"]').waitFor({state:'attached'});
      assert.match(await yth.textContent(),/18~39세/);
      await yth.locator('.agency-save').click();
      await yth.locator('.agency-save[data-saved]').waitFor();
      await click('button[data-view="journeys"]:visible');
      await page.waitForSelector('directory-saved .agency-track',{state:'attached'});
      await page.reload();
      await click('directory-saved > details > summary');
      await page.waitForSelector('directory-saved .agency-track');
      assert.match(await page.locator('directory-saved').textContent(),/온통청년/);
      await click('directory-saved .agency-save');
      await page.waitForSelector('directory-saved .agency-track',{state:'detached'});
      await click('button[data-view="home"]:visible');
      await click('a[href="/jeonbuk.html"]');
      assert.equal(await check(5),finder.jeonbuk);
      if(width===320){
        const fits=()=>{
          const labels=[...document.querySelectorAll('.topic-pin strong')];
          const boxes=labels.map(l=>l.getBoundingClientRect());
          return labels.length===5 && boxes.every((a,i)=>a.width>0 && a.left>=0 && a.right<=innerWidth &&
            boxes.slice(i+1).every(b=>a.left>=b.right||a.right<=b.left||a.top>=b.bottom||a.bottom<=b.top));
        };
        await page.evaluate(async()=>{
          await document.fonts.ready;
          for(const el of document.querySelectorAll('.topic-pin strong')){
            el.style.fontSize='20px';
            el.style.letterSpacing='3px';
          }
        });
        // A previous font may already have a scale. Wait for the actual geometry instead.
        await page.waitForFunction(fits);
        assert.equal(await page.locator('button.topic-pin:visible').count(),5);
        assert.ok(await page.locator('.topic-pin.academic strong').evaluate(el=>Boolean(el.style.scale)));
        await page.setViewportSize({width:321,height:675});
        await page.waitForFunction(fits);
        assert.equal(await page.locator('button.topic-pin:visible').count(),5);
        assert.ok(await page.evaluate(fits));
        await page.setViewportSize({width,height:675});
      }
      await pick('시·군·구','전주시');
      await query('면접옷');
      await page.locator('.notice-list > details').filter({hasText:'청년 면접정장 무료대여 지원사업'}).first().locator('summary').first().click();
      await page.locator('a[href*="WLF00004287"]').first().waitFor({state:'attached'});
      await click('.agency-start');
      await page.waitForSelector('directory-guide .agency-phase');
      await click('button[data-view="journeys"]:visible');
      await page.waitForSelector('directory-saved .agency-track',{state:'attached'});
      // A user can open the local card before the fresh index has arrived.
      const gate=Promise.withResolvers();
      await page.route('**/data/finder.json',async route=>{
        await gate.promise;
        await route.continue();
      },{times:1});
      try{
        await page.reload({waitUntil:'domcontentloaded'});
        await click('directory-saved > details > summary');
        await page.waitForSelector('directory-saved > details[open]',{state:'attached'});
      }finally{gate.resolve();}
      await page.waitForSelector('directory-saved .agency-track');
      assert.match(await page.locator('directory-saved').innerText(),/면접정장/);
      await page.goto(origin+'/students.html');
      await page.waitForSelector('.welcome-screen');
      await click('.welcome-heading a[href="/"]');
      await page.waitForSelector('.jb-tiles');
      assert.deepEqual(errors,[]);
    });
  }
});
