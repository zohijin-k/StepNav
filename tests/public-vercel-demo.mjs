// The public Vercel demo (npm run build:vercel) is built in a clean copy that also holds decoy operating files,
// the way a working copy with the private catalog would look. Only the selected edition may reach the output.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const SOURCES = ['demo', 'lib', 'scripts', 'index.html', 'app.js', 'style.css', 'favicon.svg', 'package.json', 'vercel.json'];
const DECOY = 'DECOY-OPERATING-RECORD-5c1e';

function copy({authored=true}={}) {
  const dir = mkdtempSync(join(tmpdir(), 'stepnav-vercel-'));
  for (const item of SOURCES) cpSync(join(repo, item), join(dir, item), {recursive:true});
  if(authored) authoredRelease(dir);
  // Decoys in the places the operating copy keeps its private files.
  const operating = {schemaVersion:3, dataset:'operational', updatedAt:'2026-12-07', note:DECOY,
    programs:[{id:'jbnu-real', source:'https://www.jbnu.ac.kr/web/Board/1/detailView.do', title:DECOY}]};
  mkdirSync(join(dir, 'data/pipeline'), {recursive:true});
  for (const file of ['data/catalog.json', 'data/catalog-changelog.json', 'data/manual-programs.json',
    'data/pipeline/sources.json', 'data/pipeline/reviewed.json', 'data/research-evidence.json'])
    writeFileSync(join(dir, file), JSON.stringify(operating));
  writeFileSync(join(dir, '.env'), 'STEPNAV_SECRET=' + DECOY + '\n');
  return dir;
}
const build = dir => spawnSync(process.execPath, ['scripts/build-vercel-demo.mjs'], {cwd:dir, encoding:'utf8'});
const outputFiles = dir => readdirSync(join(dir, 'dist/vercel'), {recursive:true, withFileTypes:true})
  .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name).slice(join(dir, 'dist/vercel/').length)).sort();

test('build:vercel publishes only the fictional demo catalog, never the operating files beside it', t => {
  const dir = copy();
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const result = build(dir);
  assert.equal(result.status, 0, result.stderr);
  const files = outputFiles(dir);
  // Keep the allowlist strict when splitting browser code into modules.
  assert.equal(files.length, 37);
  assert.deepEqual(files.filter(file => file.startsWith('lib/ui/')), [
    'lib/ui/icons.js', 'lib/ui/markup.js', 'lib/ui/program.js', 'lib/ui/route-plan.js', 'lib/ui/student-form.js',
  ]);
  for (const name of ['planner','student-profile','agency-records','discovery']) assert.ok(files.includes('lib/'+name+'.js'));
  assert.ok(files.every(file => !/^(data\/(manual|research|pipeline)|\.env|backend|pipeline|tests|admin|deploy|submission)/.test(file)), files.join(' '));
  for (const file of files) {
    const text = readFileSync(join(dir, 'dist/vercel', file), 'utf8');
    assert.ok(!text.includes(DECOY), 'decoy operating data in ' + file);
    if (file.endsWith('.json') || file.endsWith('.html')) assert.doesNotMatch(text, /전북대|jbnu/i, file);
  }
  const catalog = JSON.parse(readFileSync(join(dir, 'dist/vercel/data/catalog.json'), 'utf8'));
  assert.equal(catalog.dataset, 'synthetic');
  assert.equal(catalog.demo, true);
  assert.equal(catalog.programs.length, 12);
  assert.ok(catalog.programs.every(p => p.synthetic === true && p.id.startsWith('synthetic-demo-')));
  const page = readFileSync(join(dir, 'dist/vercel/index.html'), 'utf8');
  assert.match(page, /<meta name="robots" content="noindex,nofollow">/);
  assert.match(page, /<p role="status">StepNav 공개 시연용 가상 데이터 · 실제 신청 불가<\/p>/);
  const app = readFileSync(join(dir, 'dist/vercel/app.js'), 'utf8');
  assert.match(app, /Only the public demo data can be shown/);
  assert.doesNotMatch(app, /dataset!=='operational'/);
  // Every rendered link goes through demoLink(), i.e. to the local notice page.
  assert.equal((app.match(/href="\$\{esc\((?!demoLink\()/g) || []).length, 0);
});

test('build:vercel stops when the catalog, the deploy settings or the copied code would leak beyond the demo', async t => {
  const cases = [
    ['a real institution link in the catalog', dir => {
      const file = join(dir, 'demo/catalog.mjs');
      writeFileSync(file, readFileSync(file, 'utf8').replace("const host = 'https://stepnav-demo.invalid';", "const host = 'https://www.jbnu.ac.kr';"));
    }, /Unapproved dataset or URL/],
    ['an operating dataset name', dir => {
      const file = join(dir, 'demo/catalog.mjs');
      writeFileSync(file, readFileSync(file, 'utf8').replace("dataset:'synthetic',demo:true", "dataset:'operational',demo:true"));
    }, /Invalid catalog field|Demo-only catalog required|Unapproved dataset or URL/],
    ['a different Vercel build command', dir => {
      const file = join(dir, 'vercel.json'), config = JSON.parse(readFileSync(file, 'utf8'));
      writeFileSync(file, JSON.stringify({...config, buildCommand:'npm run build'}));
    }, /vercel\.json must build this demo/],
    ['a Vercel header that no longer matches the page', dir => {
      const file = join(dir, 'vercel.json'), config = JSON.parse(readFileSync(file, 'utf8'));
      config.headers[0].headers = config.headers[0].headers.map(h => h.key === 'Content-Security-Policy' ? {...h, value:"default-src *"} : h);
      writeFileSync(file, JSON.stringify(config));
    }, /Vercel header mismatch: Content-Security-Policy/],
    ['a new external host in the app code', dir => {
      const file = join(dir, 'app.js');
      writeFileSync(file, readFileSync(file, 'utf8') + "\nconst leaked='https://www.jbnu.ac.kr/notice';\n");
    }, /Unapproved host in app\.js: www\.jbnu\.ac\.kr/],
    ['a changed catalog guard in the app', dir => {
      const file = join(dir, 'app.js');
      writeFileSync(file, readFileSync(file, 'utf8').replace("if(data?.dataset!=='operational'&&!localReview)", "if(!localReview)"));
    }, /Demo adaptation anchor missing/]
  ];
  for (const [name, change, message] of cases) {
    await t.test(name, t => {
      const dir = copy();
      t.after(() => rmSync(dir, {recursive:true, force:true}));
      change(dir);
      const result = build(dir);
      assert.notEqual(result.status, 0, name + ' was built');
      assert.match(result.stderr, message);
    });
  }
});

test('the local Vercel preview answers the static API with the demo data and the deployed headers', async t => {
  const dir = copy();
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  assert.equal(build(dir).status, 0);
  const preview = spawn(process.execPath, ['scripts/preview-vercel-demo.mjs'], {cwd:dir, env:{STEPNAV_WEB_PORT:'0'}, stdio:['ignore', 'pipe', 'inherit']});
  const stopped = new Promise(resolve => preview.once('close', resolve));
  t.after(async () => { preview.kill('SIGTERM'); await stopped; });
  const lines = createInterface({input:preview.stdout});
  const [ready] = await once(lines, 'line', {signal:AbortSignal.timeout(10_000)});
  lines.close();
  const origin = ready.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(origin);
  const get = path => fetch(origin + path, {signal:AbortSignal.timeout(5_000)});
  const config = JSON.parse(readFileSync(join(dir, 'vercel.json'), 'utf8'));
  const page = await get('/');
  assert.equal(page.status, 200);
  for (const {key, value} of config.headers[0].headers) assert.equal(page.headers.get(key), value, key);
  const health = await (await get('/api/health')).json();
  assert.deepEqual([health.dataset, health.demo, health.programs, health.environment], ['synthetic', true, 12, 'public-demo']);
  const catalog = await (await get('/api/catalog')).json();
  assert.equal(catalog.dataset, 'synthetic');
  const one = await (await get('/api/programs/synthetic-demo-scholarship')).json();
  assert.equal(one.title, '가상 생활비 장학금');
  assert.equal((await get('/data/manual-programs.json')).status, 404);
  assert.equal((await get('/.env')).status, 404);
});

import {authoredRelease,testRelease} from './demo-release-fixture.mjs';

test('the public release publishes exactly the approved programs still in scope on the review date', t=>{
  const dir=copy({authored:false});
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const result=build(dir);
  assert.equal(result.status,0,result.stderr);
  const read=file=>JSON.parse(readFileSync(join(dir,file),'utf8'));
  const {records}=read('demo/release.json');
  const approvals=read('demo/approvals.json');
  const catalog=read('dist/vercel/data/catalog.json');
  assert.equal(catalog.dataset,'public-demo');
  assert.deepEqual(catalog.programs.map(p=>p.id),records.map(r=>r.id));
  assert.deepEqual(records.map(r=>r.id).sort(),Object.keys(approvals).sort());
  for(const r of records) assert.ok(r.fields.deadline==='Unknown'||r.fields.deadline>=r.checkedAt,r.id);
  for(const file of outputFiles(dir)) assert.ok(!readFileSync(join(dir,'dist/vercel',file),'utf8').includes(DECOY),file);
  assert.ok(!outputFiles(dir).some(file=>/lab\.|data-lab/.test(file)));
  assert.doesNotMatch(readFileSync(join(dir,'dist/vercel/index.html'),'utf8'),/데이터랩|lab-link/);
});

test('a reviewed edition requires both scoped rights and separate approval for every revision', async t=>{
  for(const [name,change,error] of [
    ['one record has no rights',r=>delete r[1].rights,/source rights/],
    ['missing license basis',r=>delete r[1].rights.terms,/source rights/],
    ['similar but unreviewed URL',r=>r[1].rights.url+='1',/source rights/],
    ['different license',r=>r[0].rights.license='Unknown',/source rights/],
    ['unapproved institution in text',r=>r[1].fields.target='www.jbnu.ac.kr',/Unapproved public facts/],
    ['no source hash',r=>delete r[1].sourceHash,/source evidence/],
    ['no publication approval',(r,a)=>delete a[r[1].id],/publication approval/],
    ['stale approval',r=>r[0].fields.title+=' 수정',/publication approval/],
    ['raw CSV in record',r=>r[0].raw='NO',/source evidence/],
    ['no approved records',r=>r.splice(0),/No public release/]
  ]) await t.test(name,t=>{
    const dir=copy();
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    testRelease(dir,change);
    const result=build(dir);
    assert.notEqual(result.status,0);
    assert.match(result.stderr,error);
  });
  const dir=copy();
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  testRelease(dir);
  const result=build(dir);
  assert.equal(result.status,0,result.stderr);
  const read=f=>readFileSync(join(dir,'dist/vercel',f),'utf8');
  const catalog=JSON.parse(read('data/catalog.json'));
  assert.deepEqual(catalog.programs.map(p=>p.rights.license),['이용허락범위 제한 없음','공공누리 제1유형 · 텍스트 본문만']);
  assert.equal(catalog.dataset,'public-demo');
  assert.doesNotMatch(read('index.html'),/<body[^>]*>\s*<p role="status">/);
  for(const path of outputFiles(dir))assert.doesNotMatch(read(path),/DECOY-OPERATING|stepnav-demo\.invalid|reviewedBy|sourceHash/);
});

import {project,checkFinder} from '../scripts/finder-release.mjs';

test('finder projects only permitted facts and drops closed or uncertain dated calls',()=>{
  const normal={id:'gov-123456789012',source:'정부24',owner:'공공기관',title:'교육비 지원',period:'상시',
    link:'https://example.go.kr/',docs:'문의 010-1234-5678',target:'담당자 홍길동',method:'user@example.org',
    contact:'010-0000-1234',desk:DECOY,rule:DECOY};
  const groups=[[normal,{id:'cen-WLF00001234',source:'복지로 중앙',owner:'공공기관',title:normal.title}],
    [{...normal,id:'yth-123456',source:'온통청년'}],
    [{...normal,id:'gov-123456789013',period:'2026.5.1 ~ 2026.6.1'}],
    [{...normal,id:'gov-123456789014',period:'2026년 여름 중 별도 안내'}],
    [{...normal,id:'gov-123456789015',source:'온통청년'}]];
  const data=project({asOf:'2026-12-21',groups});
  assert.deepEqual(data.rows,[[normal.id,normal.title,normal.owner,'','','상시','','','',null,'cen-WLF00001234']]);
});

test('youth API facts keep age and region, omit credentials and exclude closed calls',()=>{
  const source={id:'yth-20261201005400210001',source:'온통청년',title:'전주 면접 지원',owner:'전북특별자치도 전주시 일자리과',
    age:[18,39],apiKeyNm:DECOY,contact:DECOY,docs:'채용 안내',method:'문의 user@example.org'};
  const local={id:'loc-WLF00001234',source:'복지로 지역',title:'지원금',owner:'전북특별자치도 전주시',province:'전북특별자치도',district:'전주시'};
  const groups=[[local],[source],[{...source,id:'yth-20261201005400210002'}],
    [{...source,id:'yth-20261201005400210003',title:'청년 수당 (접수 마감)'}],
    [{...source,id:'yth-20261201005400210004',period:'20260201 ~ 20260601'}],
    [{...source,id:'yth-20261201005400210005',age:[39,18]}]];
  const {rows}=project({asOf:'2026-12-21',groups});
  assert.equal(rows.length,2);
  assert.deepEqual(rows[1],['yth-20261201005400210002',source.title,source.owner,local.province,local.district,'','','',source.docs,null,'',source.age]);
  assert.ok(!JSON.stringify(rows).includes(DECOY));
});

test('finder release is pinned independently from the student catalog',()=>{
  const text=readFileSync(join(repo,'demo/finder.json'),'utf8');
  const summary=checkFinder(text);
  assert.ok(summary.policies>0);
  assert.deepEqual(Object.keys(summary.sources).sort(),['cen','gov','loc','yth']);
  assert.ok(Object.values(summary.sources).every(n=>n>0));
  assert.throws(()=>checkFinder(text+' '),/Unapproved finder/);
  const data=JSON.parse(text);
  data.rows[0][0]='yth-000000';
  assert.throws(()=>checkFinder(JSON.stringify(data)),/Invalid or repeated/);
});
