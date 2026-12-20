import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,writeFileSync,renameSync,mkdirSync,symlinkSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {chromium} from 'playwright';
import {todayKST} from '../lib/engine.js';

test('agency changes only invalidate affected confirmations; missing and restored records survive',async t=>{
  const temp=mkdtempSync(join(tmpdir(),'agency-preview-'));
  t.after(()=>rmSync(temp,{recursive:true,force:true}));
  for(const name of ['dist','scripts','vercel.json'])symlinkSync(resolve(name),join(temp,name));
  mkdirSync(join(temp,'.run'));
  const rows=['gov','loc','cen','yth'].map(key=>[{id:key+'-1',title:'시험 자료',source:key,owner:'모의 기관'}]);
  const program={id:'gov-2',title:'전주 면접옷 시범대여',owner:'전주시',source:'정부24',docs:'기존 안내',method:'주민센터 방문',period:'상시 신청',target:'취업 준비자'};
  function update(record){
    const path=join(temp,'.run/directory.json');
    writeFileSync(path+'.tmp',JSON.stringify({asOf:todayKST(),groups:record?[...rows,[record]]:rows}));
    renameSync(path+'.tmp',path);
  }
  update(program);
  const child=spawn(process.execPath,['scripts/preview-vercel-demo.mjs','--directory'],
    {cwd:temp,env:{STEPNAV_WEB_PORT:'0'}});
  t.after(()=>child.kill());
  const origin=(await once(child.stdout,'data'))[0].toString().match(/http:\/\/127.0.0.1:\d+/)[0];
  assert.equal((await fetch(origin+'/local-directory/index')).status,403);
  assert.equal((await fetch(origin+'/api/directory-health')).status,200);
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
  page.setDefaultTimeout(6000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin);
  await page.locator('.topic-pin').first().waitFor();
  await t.test('general settings come first and collapsed academic choices survive a regional edit',async()=>{
    const form=page.locator('#profile-form');
    const open=()=>page.locator('#departure-button').click();
    const save=async()=>{
      await form.locator('[type=submit]').click();
      await page.locator('#profile-dialog').waitFor({state:'hidden'});
      await page.reload();
      await page.locator('.topic-pin').first().waitFor();
    };
    const choose=async(field,value)=>{
      await form.locator('[data-field="'+field+'"]').click();
      await page.locator('#profile-choice-dialog [value="'+value+'"]').check();
      await page.locator('#profile-choice-dialog [type=submit]').click();
    };
    await open();
    assert.deepEqual(await form.locator('[data-field]:visible .profile-field-label').allTextContents(),['거주 시·도','취업 상태']);
    assert.ok(await form.locator('#interest-options').isVisible());
    await choose('province','전북특별자치도');
    await form.locator('[name=district]').fill('전주시');
    await choose('employment','employed');
    await save();
    assert.equal(await page.locator('#profile-summary').textContent(),'전북특별자치도 · 전주시 · 취업·근로 중');
    await open();
    await form.locator('.agency-academic summary').click();
    await choose('enrollment','leave');
    await save();
    await open();
    assert.ok(await form.locator('[data-field=enrollment]').isHidden());
    await form.locator('[name=district]').fill('익산시');
    await save();
    assert.equal(await page.locator('#profile-summary').textContent(),'전북특별자치도 · 익산시 · 취업·근로 중 · 휴학 중');
  });
  await page.locator('#destination-query').fill('전주 면접옷');
  await page.locator('#destination-query').press('Enter');
  await page.getByText(program.title,{exact:true}).first().click();
  await page.getByText('나의 경로에 저장',{exact:true}).click();
  const steps=page.locator('.agency-track > details');
  for(const i of [0,2]){
    if(i)await steps.nth(i).locator('summary').click();
    await steps.nth(i).locator('button').click();
  }
  await page.locator('[data-view=journeys]:visible').first().click();
  const saved=page.locator('directory-saved > details > summary');
  await page.getByText(/준비 2\/4/).waitFor();
  const updateScreen=async record=>{
    update(record);
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  };
  await updateScreen({...program,docs:'바뀐 안내'});
  await page.getByText(/변경 · 제출 서류 확인/).waitFor();
  await saved.click();
  assert.match(await steps.first().innerText(),/접수 시기 확인 · 완료/);
  assert.match(await steps.nth(2).innerText(),/제출 서류 확인 · 변경됨/);
  await steps.nth(2).locator('button').click();
  await page.getByText(/준비 2\/4/).waitFor();
  await updateScreen({...program,docs:undefined});
  await saved.getByText(/등급 변경 A → B.*제출 서류 확인/).waitFor();
  await saved.click();
  assert.equal(await steps.count(),3);
  await page.getByText('자료 변경 확인',{exact:true}).click();
  await saved.getByText(/준비 1\/3/).waitFor();
  await updateScreen({...program,docs:'바뀐 안내'});
  await saved.getByText(/등급 변경 B → A/).waitFor();
  await saved.click();
  await steps.nth(2).locator('button').click();
  await updateScreen(null);
  await saved.getByText(/최신 목록에 없음/).waitFor();
  await updateScreen({...program,docs:'바뀐 안내',dates:['2000-01-01','2000-01-02']});
  await saved.getByText('자료상 마감').waitFor();
  await updateScreen({...program,docs:'바뀐 안내'});
  await page.getByText(/준비 2\/4/).waitFor();
  await page.reload();
  await page.getByText(/준비 2\/4/).waitFor();
  assert.deepEqual(errors,[]);
});

test('two tabs save distinct rounds, check separate steps, import and remove without resurrection',async t=>{
  const temp=mkdtempSync(join(tmpdir(),'agency-tabs-'));
  t.after(()=>rmSync(temp,{recursive:true,force:true}));
  for(const name of ['dist','scripts','vercel.json'])symlinkSync(resolve(name),join(temp,name));
  mkdirSync(join(temp,'.run'));
  const groups=['gov','loc','cen','yth'].map((key,i)=>[{id:key+'-1',title:i<2?'면접 정장 '+(i+1)+'차':'기타',
    source:key,owner:'전주시',period:'상시',docs:'등본',target:'대학생',method:'주민센터 방문'}]);
  writeFileSync(join(temp,'.run/directory.json'),JSON.stringify({asOf:todayKST(),groups}));
  const child=spawn(process.execPath,['scripts/preview-vercel-demo.mjs','--directory'],{cwd:temp,env:{STEPNAV_WEB_PORT:'0'}});
  t.after(()=>child.kill());
  const origin=(await once(child.stdout,'data'))[0].toString().match(/http:\/\/127.0.0.1:\d+/)[0];
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const context=await browser.newContext({reducedMotion:'reduce'});
  context.setDefaultTimeout(6000);
  const key='stepnav-public-sources-v1', errors=[];
  const [a,b]=await Promise.all([context.newPage(),context.newPage()]);
  const data=()=>a.evaluate(k=>JSON.parse(localStorage.getItem(k))?.agency,key);
  const rows=p=>p.locator('directory-results .agency-track');
  for(const p of [a,b]){
    p.on('pageerror',e=>errors.push(e.message));
    await p.goto(origin);
    await p.locator('.topic-pin').first().waitFor();
    const q=p.locator('#destination-query');
    await q.fill('전주 면접 옷');
    await q.press('Enter');
    for(const i of [1,2])await p.getByText('면접 정장 '+i+'차',{exact:true}).first().click();
    await rows(p).nth(1).waitFor();
  }
  // Hold the same write lock until both tabs have queued their edits.
  async function race(left,right){
    await a.evaluate(k=>new Promise(start=>navigator.locks.request(k,()=>new Promise(resolve=>{
      window.unlock=resolve;start();
    }))),key);
    try{await Promise.all([left(),right()]);}
    finally{await a.evaluate(()=>window.unlock());}
    await a.evaluate(k=>navigator.locks.request(k,()=>{}),key);
  }
  const save=(p,i)=>rows(p).nth(i).locator('.agency-control button').click();
  await race(()=>save(a,0),()=>save(b,1));
  assert.deepEqual((await data()).map(r=>r.id).sort(),['gov-1','loc-1']);
  await rows(b).first().getByText('저장 해제').waitFor();
  await a.locator('.agency-alternatives summary').first().click();
  await a.locator('.agency-alternatives button').first().waitFor();
  const check=(p,i)=>rows(p).first().locator('details').nth(i).locator('button').click();
  await rows(b).first().locator('details').nth(2).locator('summary').click();
  await race(()=>check(a,0),()=>check(b,2));
  assert.deepEqual((await data()).find(r=>r.id==='gov-1').done.sort(),['papers','period']);
  const backup=await data();
  await race(()=>save(a,0),()=>check(b,2));
  assert.deepEqual((await data()).map(r=>r.id),['loc-1']);
  await a.locator('[data-view=journeys]:visible').first().click();
  const pin=a.locator('.topic-pin');
  await pin.waitFor();
  await pin.click();
  assert.match(await a.locator('directory-saved').innerText(),/실제 위치가 아닙니다/);
  await a.getByText('저장 목록 전체 보기').click();
  await a.reload();
  await a.locator('directory-saved > details').waitFor();
  assert.equal(await a.locator('directory-saved > details').count(),1);
  const imported={version:3,saved:[],navigation:{},journeys:[],agency:backup.map(r=>({...r,done:['method']}))};
  await a.locator('#import-file').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(imported))});
  await a.getByText(/기관 신청 준비 · 2/).waitFor();
  assert.deepEqual((await data()).find(r=>r.id==='loc-1').done,[]);
  await b.evaluate(k=>localStorage.removeItem(k),key);
  await a.locator('directory-saved').waitFor({state:'detached'});
  assert.equal(await data(),undefined);
  assert.deepEqual(errors,[]);
});
