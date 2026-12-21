import {test} from 'node:test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {todayKST} from '../lib/engine.js';

async function server(t,flag){
  const root=mkdtempSync(join(tmpdir(),'lab-e2e-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const groups=['gov','yth','loc','cen'].map(k=>[{title:'PRIVATE_ANNOUNCEMENT',id:k+'-1',owner:'PRIVATE_ORG',source:k,period:'상시'}]);
  writeFileSync(join(root,'directory.json'),JSON.stringify({asOf:todayKST(),groups}));
  const child=spawn(process.execPath,['scripts/preview-vercel-demo.mjs',flag],{env:{
    PATH:process.env.PATH,STEPNAV_WEB_PORT:'0',STEPNAV_DIRECTORY_ROOT:root}});
  t.after(()=>child.kill());
  return (await once(child.stdout,'data',{signal:AbortSignal.timeout(15000)}))[0].toString().match(/http:\/\/127.0.0.1:\d+/)[0];
}
test('portable data lab uses fixtures even with an available index and no external requests',async t=>{
  const origin=await server(t,'--lab');
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:320,height:800}});
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',r=>{
    if(new URL(r.request().url()).origin===origin)return r.continue();
    errors.push('external');return r.abort();
  });
  await page.goto(origin+'/');
  await page.locator('.matrix').waitFor();
  assert.equal(await page.locator('#mode').innerText(),'모의 데이터');
  assert.equal(await page.locator('.kpis strong').first().innerText(),'15');
  await page.getByText('보유 건수',{exact:true}).click();
  await page.locator('.matrix [data-source=gov]').click();
  assert.match(await page.locator('.subpanel').innerText(),/정부24/);
  for(const name of ['크롤링 실험','정제 과정','변경 이력','처리 현황']){
    await page.getByRole('navigation').getByText(name).click();
    await page.locator('nav [aria-current]').filter({hasText:name}).waitFor();
    await page.locator('#body[aria-busy=false]').waitFor();
    assert.equal(await page.locator('#message').innerText(),'');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
    if(name==='크롤링 실험'){
      await page.getByText('수집 금지',{exact:true}).click();
      await page.getByText(/robots.txt가 상세/).waitFor();
      await page.getByText('서버 오류',{exact:true}).click();
      await page.getByText(/HTTP 503/).waitFor();
    }
  }
  assert.deepEqual(errors,[]);
  assert.equal((await fetch(origin+'/local-directory/index')).status,404);
});
test('metrics are local only, exclude individual records and reconnect without losing the display',async t=>{
  const origin=await server(t,'--directory');
  const plain=await server(t,'');
  assert.equal((await fetch(plain+'/data-lab')).status,404);
  assert.equal((await fetch(plain+'/lab-api/stats')).status,404);
  assert.equal((await fetch(origin+'/lab-api/stats')).status,403);
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.goto(plain+'/');
  const requests=[];
  page.on('request',req=>{if(req.url().includes('/lab-api/'))requests.push(req.url());});
  await page.locator('.lab-link').click();
  await page.locator('.matrix').waitFor();
  assert.equal(await page.locator('#mode').innerText(),'모의 데이터');
  assert.equal(await page.locator('.kpis strong').first().innerText(),'15');
  assert.doesNotMatch(await page.content(),/PRIVATE|jbnu|data-local/i);
  for(const name of ['크롤링 실험','정제 과정','변경 이력']){
    await page.locator('nav').getByText(name).click();
    await page.locator('#body[aria-busy=false]').waitFor();
    assert.equal(await page.locator('#message').innerText(),'');
  }
  assert.deepEqual(requests,[]);
  await page.locator('.back').click();
  await page.locator('.lab-link').waitFor();
  await page.goto(origin+'/');
  await page.locator('.lab-link').click();
  await page.locator('.matrix').waitFor();
  assert.equal(await page.locator('.kpis strong').first().innerText(),'4');
  assert.equal(await page.locator('#mode').innerText(),'로컬 색인');
  const response=await page.evaluate(async()=>await (await fetch('/lab-api/stats')).text());
  assert.doesNotMatch(response,/PRIVATE|gov-1/);
  const download=page.waitForEvent('download');
  await page.getByText('집계 저장').click();
  const file=await download;
  assert.match(file.suggestedFilename(),/^stepnav-metrics-/);
  const chunks=[];
  for await(const chunk of await file.createReadStream())chunks.push(chunk);
  assert.deepEqual(JSON.parse(Buffer.concat(chunks)),JSON.parse(response));
  await page.route('**/lab-api/stats',r=>r.abort(),{times:1});
  await page.locator('#reload').click();
  await page.getByText(/기존 집계를 표시/).waitFor();
  assert.equal(await page.locator('.kpis strong').first().innerText(),'4');
  await page.locator('#reload').click();
  await page.locator('#body[aria-busy=false]').waitFor();
  assert.equal(await page.locator('#message').innerText(),'');
});

test('single-file lab replays the four tabs without any network or private index',async t=>{
  const {offlineLab}=await import('../scripts/lab/export.mjs');
  const {pathToFileURL}=await import('node:url');
  const root=mkdtempSync(join(tmpdir(),'lab-file-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const file=join(root,'StepNav-Data-Lab.html');
  writeFileSync(file,await offlineLab());
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(!r.url().startsWith('file:'))errors.push('outside');});
  await page.goto(pathToFileURL(file).href);
  await page.locator('.matrix').waitFor();
  assert.equal(await page.locator('#mode').innerText(),'모의 데이터');
  await page.locator('nav').getByText('변경 이력').click();
  await page.getByText('3 / 4회 · 75.0%').waitFor();
  await page.locator('nav').getByText('크롤링 실험').click();
  await page.getByText('수집 금지',{exact:true}).click();
  await page.getByText(/robots.txt가 상세/).waitFor();
  await page.locator('nav').getByText('정제 과정').click();
  await page.getByText(/민원 CSV 연결/).waitFor();
  assert.deepEqual(errors,[]);
});
