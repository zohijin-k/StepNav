import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chromium,webkit} from 'playwright';
import {openGuide} from '../scripts/jeonbuk-guide.mjs';

test('local edition has one inquiry route per entry and independent historical notices',()=>{
  const {lookup}=openGuide(process.env.STEPNAV_GUIDE_ROOT,process.env.STEPNAV_DIRECTORY_ROOT);
  const {version,rows}=JSON.parse(lookup('summary')[1]);
  const counts={past:0,related:0,sources:0};
  for(const row of rows){
    const data=JSON.parse(lookup(row.id,version)[1]);
    const [r]=data.group;
    assert.equal(r.id,row.id);
    assert.equal(data.quality.grade,'C');
    assert.ok(!r.dates&&!r.link&&data.quality.missing.includes('period'));
    counts.past+=r.guide.past.length;
    counts.related+=Number(r.guide.candidates.length>0);
    counts.sources+=r.guide.candidates.length;
  }
  assert.equal(rows.length,418);
  assert.equal(counts.past,2);
  console.log(counts);
});
for(const [engine,width,height] of [[chromium,390,844],[webkit,1240,820]]){
  test(engine.name()+' local navigation, linked sources, follow-up and restore',{timeout:50000},async t=>{
    const child=spawn(process.execPath,['scripts/preview-vercel-demo.mjs','--jeonbuk'],
      {env:{...process.env,STEPNAV_WEB_PORT:'0'}});
    t.after(()=>child.kill());
    const origin=(await once(child.stdout,'data'))[0].toString().match(/http:\/\/127.0.0.1:\d+/)[0];
    for(const path of ['/local-directory/index','/local-directory/guide.pdf'])assert.equal((await fetch(origin+path)).status,403);
    for(const path of ['/data-lab','/policies.json','/lab-api/metrics','/output/pdf/jeonbuk-youth-2026/policies.json'])assert.equal((await fetch(origin+path)).status,404);
    const browser=await engine.launch();
    t.after(()=>browser.close());
    const page=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'});
    page.setDefaultTimeout(7000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const click=s=>page.locator(s).first().click();
    const count=()=>page.locator('.jb-bar strong').textContent();
    await page.goto(origin);
    assert.equal(await count(),'418건');
    assert.equal(await page.locator('[data-action="show-situation"]').count(),0);
    assert.equal(await page.locator('.jb-tiles button').count(),5);
    const areas=await page.locator('#map-background [data-district]').evaluateAll(nodes=>nodes.map(n=>n.dataset.district));
    assert.deepEqual(areas,['aid','learning','activity','academic','campus']);
    const names=['금융·복지·문화','일자리','참여·기반','교육·직업훈련','주거'];
    const settleLayout=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const positions=selector=>page.locator(selector).evaluateAll(nodes=>nodes.map(node=>{
      const {x,y}=node.getBoundingClientRect();
      return [Math.round(x),Math.round(y)];
    }));
    const homePositions=new Map();
    async function checkMapText(route=false){
      const selector=route?'.district-label .map-label':'.topic-pin strong';
      await page.waitForFunction(({selector,names})=>{
        const nodes=[...document.querySelectorAll(selector)];
        const boxes=nodes.map(n=>n.getBoundingClientRect());
        const obstacles=[...document.querySelectorAll('.map-controls,#panel-top,#panel-sheet,.waypoint-pin,.destination-dot,.origin-dot,.map-label.is-placed:not(.district-label *)')]
          .map(n=>n.getBoundingClientRect()).filter(r=>r.width&&r.height);
        return nodes.length===names.length&&nodes.every((node,i)=>{
          const box=boxes[i],style=getComputedStyle(node);
          return node.textContent.replace(/\s/g,'')===names[i]&&style.visibility==='visible'&&
            box.width>0&&box.height>0&&box.left>=0&&box.top>=0&&box.right<=innerWidth&&box.bottom<=innerHeight&&
            [...boxes.slice(i+1),...obstacles].every(r=>box.right<=r.left||box.left>=r.right||box.bottom<=r.top||box.top>=r.bottom);
        });
      },{selector,names});
      await settleLayout();
      const expected=homePositions.get(page.viewportSize().width+'x'+page.viewportSize().height);
      assert.deepEqual(await positions(selector),expected,'field positions changed on '+await page.locator('body').getAttribute('data-view'));
    }
    async function checkLabels(){
      await page.waitForFunction(()=>{
        const pins=[...document.querySelectorAll('button.topic-pin:not([hidden])')];
        const bounds=document.querySelector('.map-controls').getBoundingClientRect();
        const frame=document.querySelector('#panel-sheet').getBoundingClientRect();
        const top=document.querySelector('#panel-top').getBoundingClientRect();
        const boxes=pins.map(n=>n.getBoundingClientRect());
        const apart=(a,b)=>a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top;
        return pins.length===5&&pins.every((pin,i)=>{
          const name=pin.querySelector('strong'),digits=pin.querySelector('.map-number');
          const box=boxes[i];
          return parseFloat(getComputedStyle(name).fontSize)>=(innerWidth<900?16:20)&&
            parseFloat(getComputedStyle(digits).fontSize)>=(innerWidth<900?16:18)&&
            box.left>=0&&box.right<=innerWidth&&box.width>=name.scrollWidth-1&&
            [top,frame,bounds,...boxes.slice(i+1)].every(other=>apart(box,other));
        });
      });
    }
    for(const size of [{width:320,height:568},{width:320,height:640},{width:375,height:812},{width:900,height:720},{width,height}]){
      await page.setViewportSize(size);
      await page.waitForFunction(()=>document.querySelectorAll('.topic-pin:not([hidden])').length===5);
      assert.deepEqual(await page.locator('.topic-pin').evaluateAll(nodes=>nodes.map(n=>n.dataset.topic)),areas);
      assert.deepEqual(await page.locator('.jb-tiles button').evaluateAll(nodes=>nodes.map(n=>n.dataset.topic)),areas);
      await page.waitForFunction(()=>{
        const frame=document.querySelector('#panel-scroll').getBoundingClientRect();
        const boxes=Array.from(document.querySelectorAll('.jb-tiles button'),n=>n.getBoundingClientRect());
        return boxes.length===5&&boxes.every(b=>b.height>=44&&b.left>=frame.left&&b.right<=frame.right&&b.bottom<=frame.bottom+1)&&
          boxes[0].top===boxes[1].top&&boxes[2].top===boxes[3].top&&boxes[3].top===boxes[4].top&&boxes[1].bottom<boxes[2].top;
      });
      await checkLabels();
      await settleLayout();
      homePositions.set(size.width+'x'+size.height,await positions('.topic-pin strong'));
      for(const mode of ['zoom-in','fit-map','zoom-out','fit-map']){
        const control=page.locator(`[data-action="${mode}"]`).first();
        if(!await control.isVisible())continue;
        await control.click();
        await checkLabels();
      }
    }
    for(const tab of ['guide','journeys']){
      await click(`button[data-view="${tab}"]:visible`);
      await page.waitForSelector(`body[data-view="${tab}"]`);
      await checkMapText();
      assert.equal(await page.locator('.topic-pin .map-number').count(),0);
      await page.reload();
      await page.waitForSelector(`body[data-view="${tab}"]`);
      await checkMapText();
    }
    await click('button[data-view="home"]:visible');
    await checkLabels();
    assert.equal(await page.locator('.jb-bar option').count(),16);
    const pick=area=>page.selectOption('.jb-bar select',area);
    const changeResidence=async code=>{
      await click('#departure-button');
      assert.equal(await page.locator('#profile-form [name=province], #profile-form [name=district]').count(),0);
      await click('[data-field=residence]');
      assert.equal(await page.locator('#profile-choice-options input[type=radio]').count(),17);
      await page.locator('#profile-choice-options input[value="'+code+'"]').check();
      await click('#profile-choice-form [type=submit]');
      await click('#profile-form [type=submit]');
      await page.waitForSelector('#profile-dialog',{state:'hidden'});
      await page.waitForSelector('.jb-tiles');
    };
    await changeResidence('52000');
    assert.equal(await count(),'418건');
    assert.match(await page.locator('#profile-summary').textContent(),/전북특별자치도/);
    await changeResidence('52110');
    assert.equal(await count(),'164건');
    assert.match(await page.locator('#profile-summary').textContent(),/전주시/);
    await pick('군산시');
    assert.equal(await count(),'147건');
    assert.match(await page.locator('#profile-summary').textContent(),/전주시/);
    await page.reload();
    assert.equal(await count(),'164건');
    await changeResidence('outside');
    assert.equal(await count(),'418건');
    await page.reload();
    await page.waitForSelector('.jb-tiles');
    assert.match(await page.locator('#profile-summary').textContent(),/전북 외 지역/);
    await changeResidence('');
    assert.equal(await count(),'418건');
    assert.match(await page.locator('#profile-summary').textContent(),/내 상황 설정/);
    const check=await page.evaluate(async()=>{
      const meta=await (await fetch('/local-directory/index')).json();
      const {matchGuide}=await import('/jeonbuk-ui.js');
      return meta.areas.every(area=>{
        const scoped=matchGuide(meta.rows,area,'',{});
        return scoped.every(r=>r.area===area||r.area==='전북 공통')&&
          scoped.length===129+meta.rows.filter(r=>r.area===area).length;
      });
    });
    assert.ok(check);
    await pick('전북 공통');
    assert.equal(await count(),'129건');
    await pick('전주시');
    assert.equal(await count(),'164건');
    for(const theme of ['light','dark']){
      await page.emulateMedia({colorScheme:theme});
      const sections=await page.locator('.topic-pin').evaluateAll(pins=>pins.map(pin=>{
        const id=pin.dataset.topic;
        const outline=document.querySelector(`[data-outline="${id}"]`);
        const shape=document.querySelector(`[data-district="${id}"]`);
        const icon=pin.querySelector('svg');
        const tile=document.querySelector(`.jb-tiles [data-topic="${id}"]`);
        return {fill:getComputedStyle(shape).fill,edge:getComputedStyle(outline).stroke,
          sameShape:outline.getAttribute('d')===shape.getAttribute('d'),
          sameIcon:icon.isEqualNode(tile.querySelector('svg'))&&icon.getBoundingClientRect().width>0};
      }));
      assert.equal(new Set(sections.map(s=>s.fill)).size,5);
      assert.equal(new Set(sections.map(s=>s.edge)).size,5);
      assert.ok(sections.every(s=>s.sameShape&&s.sameIcon));
      const badge=page.locator('.topic-pin.campus span');
      const original=await badge.evaluate(el=>getComputedStyle(el).backgroundColor);
      await click('.topic-pin.campus');
      await page.waitForSelector('.topic-pin.campus[aria-pressed="true"]');
      assert.equal(await page.locator('.district.is-selected').count(),1);
      assert.ok(await page.locator('.guide-outline.campus.is-selected').evaluate(el=>parseFloat(getComputedStyle(el).strokeWidth)>=3));
      assert.notEqual(await badge.evaluate(el=>getComputedStyle(el).backgroundColor),original);
      await click('.jb-bar button');
      await page.waitForSelector('.jb-tiles');
      assert.equal(await page.locator('.district.is-selected').count(),0);
    }
    await page.emulateMedia({colorScheme:'light'});
    await click('.topic-pin.campus');
    await page.waitForSelector('.notice-list');
    assert.ok((await page.locator('.notice-list summary small').allTextContents()).every(s=>/^(전주시|전북 공통) · 주거/.test(s)));
    await click('.jb-bar button');
    await click('.jb-goals button');
    await page.waitForSelector('.notice-list');
    const card=page.locator('.notice-list details').filter({hasText:'취업 지원 패키지'}).first();
    await card.locator('summary').first().click();
    await card.locator('.jb-info').waitFor();
    assert.equal(await card.locator('.jb-info a[href^="https://www.jb2030.or.kr/"]').count(),2);
    const source=card.locator('a[href*="guide.pdf"]');
    assert.match(await source.getAttribute('href'),/#page=23$/);
    assert.equal(await page.evaluate(async()=> (await fetch('/local-directory/guide.pdf',{method:'HEAD'})).headers.get('content-type')),'application/pdf');
    await checkMapText();
    await card.locator('.agency-start').click();
    await page.waitForSelector('.nav-waypoint.target .map-label.is-placed');
    assert.ok(await page.locator('.nav-waypoint.target .map-label').evaluate(el=>parseFloat(getComputedStyle(el).fontSize)>=15));
    await checkMapText(true);
    await click('[data-action="recenter"]');
    await page.waitForSelector('.nav-waypoint.target .map-label.is-placed');
    await click('[data-action="fit-map"]');
    await checkMapText(true);
    await click('.agency-footer .primary');
    await page.getByText('담당 기관에 문의하기',{exact:true}).first().waitFor();
    const follow=text=>page.getByRole('button',{name:text,exact:true}).first().click();
    await follow('문의했어요 · 답변 대기');
    await follow('답변 확인 후 서류 준비');
    await follow('기관에 신청했어요');
    await follow('결과를 확인했어요');
    await click('[data-view="journeys"]:visible');
    await page.waitForSelector('directory-saved summary');
    await page.waitForSelector('button.topic-pin.learning');
    await checkMapText();
    assert.deepEqual(await page.locator('.topic-pin .map-number').allTextContents(),['1']);
    await click('button.topic-pin.learning');
    await page.waitForSelector('.topic-pin.learning[aria-pressed="true"]');
    await checkMapText();
    await page.reload();
    await page.waitForSelector('directory-saved .jb-info',{state:'attached'});
    await page.waitForSelector('button.topic-pin.learning');
    await checkMapText();
    assert.match(await page.locator('directory-saved').textContent(),/결과 확인/);
    await click('[data-view="home"]:visible');
    await click('#destination-button');
    await page.fill('#destination-query','전주에서 월세가 필요해요');
    await click('#destination-submit');
    await page.waitForSelector('.notice-list');
    assert.equal(await page.inputValue('.jb-bar select'),'전주시');
    await pick('군산시');
    await page.waitForFunction(()=>document.querySelector('.jb-bar select')?.value==='군산시'&&!document.querySelector('.jb-browser h1')?.textContent.includes('전주'));
    await click('.jb-bar button');
    await click('#destination-button');
    await page.fill('#destination-query','전주에서 취업 준비 중인데 면접 정장이 필요해요');
    await click('#destination-submit');
    await page.waitForSelector('.notice-list summary');
    assert.match(await page.locator('.notice-list').textContent(),/취업 지원 패키지/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    for(const topic of areas){
      await page.goto(origin+'/');
      await click('button.topic-pin.'+topic);
      await click('.notice-list summary');
      await click('.agency-start');
      await page.waitForSelector('.agency-stage');
      for(const size of [{width:320,height:568},{width,height}]){
        await page.setViewportSize(size);
        await page.waitForSelector('.nav-waypoint.target .map-label.is-placed');
        await checkMapText(true);
      }
    }
    await page.goto(origin+'/');
    await click('#destination-button');
    await page.fill('#destination-query','해외취업알선');
    await click('#destination-submit');
    await click('.notice-list summary');
    await click('.agency-start');
    await page.waitForSelector('.agency-phase:nth-child(4)');
    await page.setViewportSize({width:320,height:568});
    for(const step of await page.locator('directory-guide .agency-phase').all()){
      await step.click();
      await page.waitForSelector('.nav-waypoint.target .map-label.is-placed');
      await checkMapText(true);
    }
    assert.deepEqual(errors,[]);
  });
}
