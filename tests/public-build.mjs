import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import worker from '../dist-fixture/server/index.js';
import {bundledPublicEdition, publicEdition} from '../pipeline/editions.mjs';
import {PUBLIC_FILES, sha256} from '../scripts/public-files.mjs';

const built = new URL('../dist-fixture/', import.meta.url);
const fixture = JSON.parse(readFileSync(new URL('./fixtures/synthetic-catalog.json', import.meta.url)));
const manifest = JSON.parse(readFileSync(new URL('build-manifest.json', built)));
const env = {STEPNAV_ENV:'development'};
const fixtureFetch = (path, init, bindings = env) =>
  worker.fetch(new Request('http://127.0.0.1' + path, init), bindings);

test('the fixture bundle contains only the expected assets and matches the source catalog', async () => {
  assert.equal(manifest.edition, 'fixture');
  assert.equal(manifest.dataset, 'synthetic');
  const files = readdirSync(built, {recursive:true, withFileTypes:true}).filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name).slice(fileURLToPath(built).length)).sort();
  assert.deepEqual(files, ['build-manifest.json', 'server/index.js', ...PUBLIC_FILES.map(path => 'web/' + path)].sort());
  for (const item of [...manifest.web, manifest.worker]) {
    const bytes = readFileSync(new URL(item.path, built));
    assert.equal(sha256(bytes), item.sha256);
    assert.equal(bytes.length, item.bytes);
  }
  const health = await fixtureFetch('/api/health');
  const status = await health.json();
  const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version;
  assert.equal(status.version, version);
  assert.equal(status.dataset, 'synthetic');
  assert.equal(health.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepEqual(await (await fixtureFetch('/api/catalog')).json(), fixture);
  assert.deepEqual(await (await fixtureFetch('/data/catalog.json')).json(), fixture);
  assert.equal((await (await fixtureFetch('/api/changelog')).json()).entries[0].dataVersion, fixture.dataVersion);
  assert.match(await (await fixtureFetch('/')).text(), /로컬 검증용 가상 데이터/);
  for (const path of ['/admin/index.html', '/data/pipeline/sources.json', '/.env', '/tests/fixtures/synthetic-catalog.json']) {
    assert.equal((await fixtureFetch(path)).status, 404);
  }
});

test('the Worker evaluates and plans with fixture data and the same engine as the browser', async () => {
  const request = (path, body) => fixtureFetch(path, {method:'POST', body:JSON.stringify(body)});
  const profile = {schoolId:'synthetic-univ', enrollment:'enrolled'};
  const evaluation = await request('/api/evaluate', {programId:'synthetic-grant-a', profile});
  assert.equal(evaluation.status, 200);
  assert.equal((await evaluation.json()).eligibility, 'eligible');
  const route = await request('/api/routes/plan', {
    profile, goal:{targets:['synthetic-fast-grant']}, now:'2026-11-28T10:00:00+09:00'
  });
  assert.equal(route.status, 200);
  assert.deepEqual((await route.json()).routes[0].stops.map(stop => stop.programId),
    ['synthetic-orientation', 'synthetic-fast-grant']);
});

test('fixture preview rejects external and production requests and refuses a catalog binding', async () => {
  assert.equal((await worker.fetch(new Request('https://example.invalid/'), env)).status, 403);
  assert.equal((await fixtureFetch('/', undefined, {STEPNAV_ENV:'production'})).status, 403);
  assert.equal((await fixtureFetch('/', undefined, {...env, STEPNAV_CATALOG:{get:() => assert.fail()}})).status, 403);
});

test('operational builds reject the synthetic catalog', t => {
  const dir = mkdtempSync(join(tmpdir(), 'stepnav-build-check-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  for (const path of ['scripts', 'lib', 'pipeline', 'package.json', 'index.html', 'style.css', 'app.js', 'favicon.svg']) {
    cpSync(new URL('../' + path, import.meta.url), join(dir, path), {recursive:true});
  }
  mkdirSync(join(dir, 'data/pipeline'), {recursive:true});
  writeFileSync(join(dir, 'data/pipeline/sources.json'), JSON.stringify({policies:{}}));
  for (const path of ['catalog.json', 'catalog-changelog.json']) {
    cpSync(new URL('web/data/' + path, built), join(dir, 'data', path));
  }
  for (const edition of ['internal', 'public']) {
    const failure = spawnSync(process.execPath, ['scripts/build.mjs'], {
      cwd:dir, env:{...process.env, STEPNAV_BUILD_EDITION:edition}, encoding:'utf8'
    });
    assert.equal(failure.status, 1);
    assert.match(failure.stderr, /Catalog dataset does not match|no public edition to build/);
  }
  assert.equal(execFileSync(process.execPath, ['--check', 'scripts/build.mjs'], {cwd:dir}).length, 0);
});

test('the public edition requires complete path-level permission and drops withheld programs from its history', () => {
  const program = fixture.programs[0];
  const source = 'https://catalog.example.test';
  const candidate = structuredClone(fixture);
  candidate.programs = [
    {...program, id:'synthetic-permitted', source:source + '/allowed'},
    {...program, id:'synthetic-withheld', title:'Fixture withheld from the public edition', source:source + '/withheld'}
  ];
  candidate.relations = [];
  const record = {status:'confirmed', basis:'Fixture only', reviewedBy:'fixture', reviewedAt:fixture.updatedAt, paths:['/allowed']};
  assert.equal(publicEdition(candidate, {[source]:{allowPublicCollection:true}}).catalog, null);
  assert.equal(publicEdition(candidate, {[source]:{externalUse:{...record, reviewedBy:''}}}).catalog, null);
  const result = bundledPublicEdition(candidate, {[source]:{externalUse:record}});
  assert.deepEqual(result.catalog.programs.map(item => item.id), ['synthetic-permitted']);
  assert.deepEqual(result.withheld.map(item => item.id), ['synthetic-withheld']);
  assert.doesNotMatch(JSON.stringify(result.changelog), /synthetic-withheld|Fixture withheld/);
});
