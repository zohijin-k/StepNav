import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {readFileSync} from 'node:fs';
import {chromium,webkit} from 'playwright';

const key='stepnav-public-sources-v1';
const {records}=JSON.parse(readFileSync('demo/release.json','utf8'));
const pick=records.find(r=>r.fields.documents.includes('○')&&r.fields.deadline!=='Unknown');
const id=pick.id;
const due=Date.parse(pick.fields.deadline+'T00:00:00Z');
const start=new Date(Math.max(Date.parse(pick.fields.opensAt+'T00:00:00Z'),due-6*86400000));
const engines=process.env.STEPNAV_WEBKIT==='1'?[chromium,webkit]:[chromium];

test('saved application planner on a static site',{timeout:120000},async t=>{
  const proc=spawn(process.execPath,['scripts/preview-vercel-demo.mjs'],{env:{...process.env,STEPNAV_WEB_PORT:'0'},stdio:['ignore','pipe','inherit']});
  const stopped=once(proc,'close');
  t.after(async()=>{proc.kill('SIGTERM');await stopped;});
  const [line]=await once(createInterface({input:proc.stdout}),'line',{signal:AbortSignal.timeout(10000)});
  const origin=line.match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  for(const engine of engines){
    const b=await engine.launch();
    t.after(()=>b.close());
    for(const width of [1280,390,320])await t.test(engine.name()+' '+width,async t=>{
      const page=await b.newPage({viewport:{width,height:width===320?675:844},
        timezoneId:'America/Los_Angeles',locale:'ko-KR',isMobile:width<600,hasTouch:width<600,colorScheme:width===320?'dark':'light'});
      t.after(()=>page.close());
      page.setDefaultTimeout(4500);
      const errors=[];
      page.on('pageerror',err=>errors.push(err.message));
      await page.route('**/*',route=>{
        if(new URL(route.request().url()).origin===origin && route.request().method()==='GET') return route.continue();
        errors.push('unexpected network');return route.abort();
      });
      await page.clock.setFixedTime(start);
      await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{
        writeText:async text=>{window.copiedQuery=text;}
      }}));
      await page.goto(origin+'/students.html#/route/'+id);
      const steps=page.locator('.trip-route-list');
      await steps.locator('[data-action="copy-notice"]').click();
      assert.equal(await page.evaluate(()=>window.copiedQuery),[pick.fields.department,pick.fields.title].join(' '));
      assert.equal(await steps.locator('a.step-shortcut').count(),0);
      await steps.locator('[data-action="route-info"]').click();
      await page.locator('#route-info-dialog').waitFor();
      await page.locator('[data-action="close-route-info"]').click();
      const shot=async name=>{
        if(process.env.STEPNAV_SHOTS)await page.screenshot({path:process.env.STEPNAV_SHOTS+'/'+engine.name()+'-'+width+'-'+name+'.png'});
      };
      await page.locator('[data-action="save"]:visible').first().click();
      await page.locator('[data-action="back"]:visible').first().click();
      await page.locator('button[data-view="journeys"]:visible').first().click();
      const card=page.locator('.agenda-item[data-program="'+id+'"]');
      await card.waitFor();
      if(process.env.STEPNAV_SHOTS)await page.waitForTimeout(3200);
      await shot('initial');
      assert.match(await page.locator('.agenda-overview').innerText(),/7일 내 마감 1건/);
      const select=card.locator('[data-stage]');
      await page.locator('[data-filter="before"]').click();
      await select.selectOption('preparing');
      await card.locator('.agenda-criteria summary').click();
      assert.ok((await card.locator('.notice-query').innerText()).includes(pick.fields.title));
      assert.equal(await card.locator('.agenda-criteria a').getAttribute('href'),pick.rights.url);
      await card.locator('.agenda-criteria summary').click();
      await card.locator('.agenda-checks summary').click();
      await card.locator('input').first().check();
      await shot('checklist');
      assert.match(await card.locator('.agenda-checks summary').innerText(),/1 \//);
      assert.ok(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.agenda-item,.agenda-docs,.agenda-overview')].every(el=>el.scrollWidth<=el.clientWidth+1)));
      await page.reload();
      await card.waitFor();
      assert.equal(await select.inputValue(),'preparing');
      assert.ok(await card.locator('input').first().isChecked());
      await page.locator('.agenda-overview summary').click();
      const file=page.waitForEvent('download');
      await page.locator('[data-action="calendar"]').click();
      const reminder=await file;
      assert.match(reminder.suggestedFilename(),/\.ics$/);
      assert.match(readFileSync(await reminder.path(),'utf8'),/BEGIN:VEVENT/);
      await select.selectOption('applied');
      assert.equal(await page.locator('[data-filter="after"]').getAttribute('aria-pressed'),'true');
      await page.reload();
      await card.waitFor();
      assert.equal(await select.inputValue(),'applied');
      assert.equal(await page.locator('.agenda-overview details').count(),0);
      assert.match(await page.locator('.agenda-overview').innerText(),/결과 확인 대기 1건/);
      await page.locator('.records-panel summary').click();
      const download=page.waitForEvent('download');
      await page.locator('[data-action="export"]').click();
      const backup=readFileSync(await (await download).path(),'utf8');
      assert.equal(JSON.parse(backup).notes[id].stage,'applied');
      assert.ok(!Object.hasOwn(JSON.parse(backup),'profile'));
      assert.equal(JSON.parse(backup).snapshots[id].stage,'applied');
      await page.evaluate(key=>localStorage.removeItem(key),key);
      await page.reload();
      await page.locator('#import-file').setInputFiles({name:'saved.json',mimeType:'application/json',buffer:Buffer.from(backup)});
      await card.waitFor();
      assert.equal(await select.inputValue(),'applied');
      assert.ok(await card.locator('input').first().isChecked());
      await page.goto(origin+'/students.html#/home');
      const reminderLink=page.locator('.saved-shortcut .agenda-reminder');
      await reminderLink.waitFor();
      assert.equal(await reminderLink.locator('strong').innerText(),'저장한 경로');
      assert.ok((await reminderLink.innerText()).includes(pick.fields.title));
      assert.equal(await reminderLink.locator('.saved-status').innerText(),'결과 대기 중');
      assert.ok(await page.locator('.saved-shortcut').evaluate(el=>{
        const css=getComputedStyle(el);
        return parseFloat(css.borderTopWidth)>=1&&parseFloat(css.paddingTop)>=12&&
          parseFloat(css.marginTop)>=12&&el.scrollWidth<=el.clientWidth+1;
      }));
      await shot('welcome');
      await reminderLink.click();
      await card.waitFor();
      page.once('dialog',dialog=>dialog.dismiss());
      await page.locator('.journey-card [data-action="save"]').first().click();
      assert.equal(await select.inputValue(),'applied');
      page.once('dialog',dialog=>dialog.accept());
      await page.locator('.journey-card [data-action="save"]').first().click();
      await card.waitFor({state:'detached'});
      assert.equal(await page.evaluate(([k,id])=>JSON.parse(localStorage.getItem(k)).notes[id], [key,id]),undefined);
      const retired='welfare-0123456789abcdef';
      await page.evaluate(([key,id])=>{
        const raw=JSON.parse(localStorage.getItem(key));
        raw.saved.push(id);
        raw.snapshots[id]={title:'이전 장학금',stage:'applied'};
        localStorage.setItem(key,JSON.stringify(raw));
      },[key,retired]);
      await page.reload();
      await page.locator('.past-applications summary').click();
      assert.match(await page.locator('.past-applications').innerText(),/신청함/);
      assert.equal(await page.locator('.agenda-overview').count(),0);
      page.once('dialog',dialog=>dialog.accept());
      await page.locator('[data-action="remove-past"]').click();
      await page.locator('.past-applications').waitFor({state:'detached'});
      await page.goto(origin+'/students.html#/catalog');
      await page.locator('.advanced-filters summary').click();
      await page.locator('#due-soon').check();
      // An annual coverage period in the approved CSV must not become a December deadline.
      const annual=records.find(r=>r.fields.opensAt==='2026-01-01'&&r.fields.deadline==='2026-12-31');
      assert.ok(annual);
      assert.equal(await page.locator('#program-grid [data-program="'+annual.id+'"]').count(),0);
      const campus=records.find(r=>r.fields.title==='대학생 재능봉사 캠프');
      assert.equal(await page.locator('#program-grid [data-program="'+campus.id+'"]').count(),0);
      const expected=records.filter(({fields:f})=>f!==annual.fields&&f!==campus.fields&&Date.parse(f.opensAt)<=+start&&
        Date.parse(f.deadline)>=+start&&Date.parse(f.deadline)<=+start+14*86400000);
      assert.equal(await page.locator('#program-grid .program-card').count(),expected.length);
      await page.locator('#include-closed').check();
      assert.equal(await page.locator('#due-soon').isChecked(),false);
      await page.locator('#due-soon').check();
      assert.equal(await page.locator('#include-closed').isChecked(),false);
      await page.reload();
      await page.locator('#due-soon').waitFor();
      assert.ok(await page.locator('#due-soon').isChecked());
      await page.route('**/api/health',route=>route.fulfill({json:{service:'stepnav',status:'ok',
        dataset:'public-demo',demo:true,dataVersion:'2027-01-01.12345678abcd'}}));
      await page.evaluate(()=>window.dispatchEvent(new Event('online')));
      await page.locator('#catalog-refresh button').waitFor();
      assert.ok(await page.locator('#due-soon').isChecked());
      assert.equal(await page.locator('#program-grid .program-card').count(),expected.length);
      await page.locator('#catalog-refresh button').click();
      await page.locator('#due-soon').waitFor();
      assert.ok(await page.locator('#due-soon').isChecked());
      if(width===390){
        // WebKit used to restore the separator without deleting the month digit.
        await page.locator('#departure-button').click();
        const birth=page.locator('#profile-form [name=birthDate]');
        await birth.pressSequentially('2002');
        assert.equal(await birth.inputValue(),'2002.');
        await birth.pressSequentially('12');
        assert.equal(await birth.inputValue(),'2002.12.');
        await birth.press('Backspace');
        assert.equal(await birth.inputValue(),'2002.1');
        await birth.pressSequentially('216');
        assert.equal(await birth.inputValue(),'2002.12.16');
        await birth.evaluate(el=>el.setSelectionRange(5,7));
        await birth.pressSequentially('09');
        assert.equal(await birth.inputValue(),'2002.09.16');
        assert.equal(await birth.evaluate(el=>el.selectionStart),8);
        await birth.press('Delete');
        assert.equal(await birth.inputValue(),'2002.09.6');
        await birth.fill('2000/02/29');
        assert.equal(await birth.inputValue(),'2000.02.29');
      }
      assert.deepEqual(errors,[]);
    });
  }
});
