// Release engineering checks (Phase 6): what is published, how it is protected, how data is audited,
// rolled back and packaged. Local files only; no test here contacts an institution.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import worker from '../dist/server/index.js';
import {STALE_AFTER_DAYS, sourceFreshness} from '../lib/engine.js';
import {assertChangelog} from '../lib/changelog.js';
import {auditData, catalogLinks} from '../scripts/data-audit.mjs';
import {PUBLIC_FILES, contentSecurityPolicy, environmentName, securityHeaders, serviceVersion, sha256} from '../scripts/public-files.mjs';
import {buildRelease, checkEarlierReleases, inspectOperationsArchive} from '../scripts/release.mjs';
import {gzip, tar, untar} from '../scripts/tar.mjs';
import {manualCatalog} from '../scripts/prepare-data.mjs';
import {sha} from '../pipeline/collector.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const json = path => JSON.parse(read(path));
const catalog = json('data/catalog.json');
const changelog = json('data/catalog-changelog.json');
const hosts = json('data/pipeline/link-hosts.json');
const sources = json('data/pipeline/sources.json');
const html = read('index.html');
const get = (path, {env, headers} = {}) => worker.fetch(new Request('https://stepnav.test' + path, {headers}), env);

test('the service version is written once and reported by the published bundle', async () => {
  const version = serviceVersion();
  assert.match(version, /^\d+\.\d+\.\d+(-rc\.\d+)?$/);
  const health = await (await get('/api/health')).json();
  assert.equal(health.version, version);
  assert.equal(health.updatedAt, catalog.updatedAt);
  assert.equal(JSON.parse(read('dist/build-manifest.json')).version, version);
  assert.match(read('backend/main.py'), /VERSION = json\.loads\(\(ROOT \/ 'package\.json'\)/);
  assert.doesNotMatch(read('backend/main.py') + read('scripts/build.mjs'), /version\s*[:=]\s*'1\.0\.0'/, 'no second hard-coded version');
});

test('one bundle serves every environment; the environment is a runtime binding and unknown values fall back to production', async () => {
  const environment = async env => (await (await get('/api/health', {env})).json()).environment;
  assert.equal(await environment(undefined), 'production');
  assert.equal(await environment({STEPNAV_ENV:'staging'}), 'staging');
  assert.equal(await environment({STEPNAV_ENV:'development'}), 'development');
  assert.equal(await environment({STEPNAV_ENV:'anything-else'}), 'production');
  assert.equal((await get('/', {env:{STEPNAV_ENV:'staging'}})).headers.get('X-Robots-Tag'), 'noindex, nofollow');
  assert.equal((await get('/')).headers.get('X-Robots-Tag'), null, 'production is indexable');
  assert.equal(environmentName('', 'staging'), 'staging');
  assert.throws(() => environmentName('prod'), /STEPNAV_ENV/);
});

test('the page declares a Content-Security-Policy that matches its only inline script', () => {
  const policy = contentSecurityPolicy(html);
  for (const directive of ["default-src 'none'", "script-src 'self' 'sha256-", "connect-src 'self'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"]) {
    assert(policy.includes(directive), directive);
  }
  assert.doesNotMatch(policy, /script-src[^;]*'unsafe-(inline|eval)'/, 'scripts are never allowed inline or through eval');
  assert.doesNotMatch(policy, /https?:|\*/, 'no third-party origin is allowed');
  assert.throws(() => contentSecurityPolicy(html.replace('localStorage.getItem', 'localStorage .getItem')), /inline script changed/);
  assert.throws(() => contentSecurityPolicy(html.replace(/<meta http-equiv[^>]+>/, '')), /must declare/);
  assert.doesNotMatch(html + read('app.js') + read('lib/welfare-map.js'), /\son[a-z]+\s*=\s*["']|javascript:|\beval\(|new Function\(/, 'no inline handlers, javascript: URLs or eval');
});

test('every published response carries the security headers, in the page and in the API', async () => {
  const expected = securityHeaders(html, {environment:'production', secure:true});
  for (const path of ['/', '/app.js', '/data/catalog.json', '/api/health', '/api/no-such-endpoint', '/no-such-file']) {
    const response = await get(path);
    for (const [name, value] of Object.entries(expected)) assert.equal(response.headers.get(name), value, `${path} ${name}`);
  }
  const post = await worker.fetch(new Request('https://stepnav.test/app.js', {method:'POST', body:'x'}));
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('Allow'), 'GET, HEAD');
  assert.equal((await worker.fetch(new Request('http://127.0.0.1/'))).headers.get('Strict-Transport-Security'), null, 'HSTS only over HTTPS');
});

test('static files revalidate with an ETag instead of being downloaded again', async () => {
  for (const file of PUBLIC_FILES) {
    const first = await get('/' + file);
    const etag = first.headers.get('ETag');
    assert.equal(etag, `"${sha256(read(file)).slice(0, 32)}"`, file);
    assert.equal(first.headers.get('Cache-Control'), 'no-cache');
    const again = await get('/' + file, {headers:{'If-None-Match':`W/${etag}, "other"`}});
    assert.equal(again.status, 304);
    assert.equal(await again.text(), '');
    assert.equal((await get('/' + file, {headers:{'If-None-Match':'"stale"'}})).status, 200);
  }
  assert.equal((await get('/api/catalog')).headers.get('Cache-Control'), 'no-store', 'API answers are never cached');
});

test('the published file list is exactly what the page loads, and nothing else is built', () => {
  const imports = [...read('app.js').matchAll(/from '\.\/(lib\/[\w-]+\.js)'/g)].map(match => match[1]);
  const preloads = [...html.matchAll(/rel="modulepreload" href="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual([...imports].sort(), PUBLIC_FILES.filter(file => file.startsWith('lib/')).sort());
  assert.deepEqual([...preloads].sort(), [...imports].sort(), 'every module is preloaded');
  const manifest = JSON.parse(read('dist/build-manifest.json'));
  assert.deepEqual(manifest.web.map(file => file.path), PUBLIC_FILES.map(file => 'web/' + file));
  for (const file of manifest.web) assert.equal(sha256(read('dist/' + file.path)), file.sha256);
  assert.equal(sha256(read('dist/server/index.js')), manifest.worker.sha256);
  assert.doesNotMatch(JSON.stringify(manifest), /\d{4}-\d{2}-\d{2}T|\/Users\//, 'the manifest holds no clock time or machine path');
});

test('source freshness compares recorded dates only and flags sources past the release policy', () => {
  assert.equal(STALE_AFTER_DAYS, 30);
  assert.deepEqual(sourceFreshness('2026-12-03', new Date('2026-12-03T00:30:00+09:00')), {checkedAt:'2026-12-03', days:0, stale:false});
  assert.equal(sourceFreshness('2026-12-03', new Date('2027-01-02T23:59:00+09:00')).stale, false, 'day 30 is still within policy');
  assert.deepEqual(sourceFreshness('2026-12-03', new Date('2027-01-03T00:00:00+09:00')), {checkedAt:'2026-12-03', days:31, stale:true});
  assert.equal(sourceFreshness('2026-12-03', new Date('2026-12-01T12:00:00+09:00')).days, 0, 'never negative');
});

test('the operational data audit passes today and reports age, closed periods and unknowns without hiding them', () => {
  const now = new Date('2026-12-04T10:00:00+09:00');
  const report = auditData({catalog, changelog, hosts, policies:sources.policies, reproduced:catalog.dataVersion, now});
  assert.equal(report.ok, true, JSON.stringify(report.errors));
  assert.equal(report.catalog.dataset, 'operational');
  assert.equal(report.freshness.stale, 0);
  assert.equal(report.links.total, catalogLinks(catalog).length);
  assert(report.unknown.programsNeedingReview > 0 && report.unknown.unconfirmedRelations === 2, 'unknown items stay counted');
  assert(report.warnings.some(w => w.code === 'closed') && report.warnings.some(w => w.code === 'closing-soon'));
  assert.match(report.links.liveCheck, /not performed/, 'link liveness is never claimed by the machine');

  const later = auditData({catalog, changelog, hosts, policies:sources.policies, reproduced:catalog.dataVersion, now:new Date('2027-01-20T10:00:00+09:00')});
  assert.equal(later.ok, true);
  assert.equal(later.warnings.find(w => w.code === 'stale').detail.length, catalog.programs.filter(p => !p.retired).length);
  const strict = auditData({catalog, changelog, hosts, policies:sources.policies, now:new Date('2027-01-20T10:00:00+09:00'), strict:true});
  assert.equal(strict.ok, false, 'a strict release audit refuses outdated data');
});

test('the audit refuses unreviewed hosts, hand-edited catalogs, test data and incomplete collection policies', () => {
  const now = new Date('2026-12-04T10:00:00+09:00');
  const codes = options => auditData({catalog, changelog, hosts, policies:sources.policies, now, ...options}).errors.map(e => e.code);
  const foreign = structuredClone(catalog);
  foreign.programs[0].steps[0].url = 'https://example.org/apply';
  assert.deepEqual(codes({catalog:foreign}), ['version', 'host']);
  const edited = structuredClone(catalog);
  edited.programs[0].summary += ' (edited)';
  assert.deepEqual(codes({catalog:edited}), ['version']);
  assert.deepEqual(codes({reproduced:'2026-12-03.000000000000'}), ['reproducible']);
  assert.deepEqual(codes({catalog:json('tests/fixtures/synthetic-catalog.json')}).slice(0, 1), ['dataset']);
  assert.deepEqual(codes({changelog:{...changelog, entries:changelog.entries.slice(0, -1)}}), ['history']);
  assert.deepEqual(codes({policies:{'https://example.org':{allowPublicCollection:true}}}), ['policy']);
  assert.deepEqual(codes({now:new Date('2026-11-30T10:00:00+09:00')}), ['checked-in-future']);
});

test('collection permission is limited to reviewed public datasets and their download paths', () => {
  const allowed = Object.entries(sources.policies).filter(([, policy]) => policy.allowPublicCollection).map(([origin]) => origin);
  assert.deepEqual(allowed, ['https://www.data.go.kr','https://www.jeonju.go.kr','https://www.youthcenter.go.kr']);
  assert.deepEqual(sources.policies['https://www.jeonju.go.kr'].paths, ['/youth/index.9is','/youth2/images/contents/guidebook.pdf']);
  assert.equal(sources.policies['https://www.jbnu.ac.kr'].allowPublicCollection, false);
  assert.match(sources.policies['https://www.jbnu.ac.kr'].reason, /승낙/);
  const current = [...new Set(catalogLinks(catalog).map(link => new URL(link.url).hostname))].sort();
  assert.deepEqual(hosts.hosts, [...current, 'www.jeonbuk.go.kr','www.jeonju.go.kr','www.youthcenter.go.kr','www.work24.go.kr','www.bokjiro.go.kr','www.gov.kr'].sort());
});

// A scratch copy of the data with an operator archive rebuilt from the published review, so the real archive is never touched.
function scratchOperator(t) {
  const dir = mkdtempSync(join(tmpdir(), 'stepnav-rollback-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  cpSync(resolve('data'), join(dir, 'data'), {recursive:true});
  const reviewed = json('data/pipeline/reviewed.json');
  const original = Buffer.from('archived official original (test stand-in)');
  const observations = [], proposals = [];
  for (const change of reviewed.changes) {
    const observation = {...change.source, rawHash:sha(original)};
    observations.push(observation);
    proposals.push({id:change.id, programId:change.programId, status:change.status, kinds:['new'], fields:change.fields,
      observationId:observation.id, createdAt:change.source.collectedAt, decision:change.review});
  }
  mkdirSync(join(dir, '.run/welfare/originals'), {recursive:true});
  writeFileSync(join(dir, '.run/welfare/originals', sha(original)), original);
  writeFileSync(join(dir, '.run/welfare/state.json'), JSON.stringify({schemaVersion:1, observations, proposals, discovered:{}, sources:{}, runs:[]}));
  const cli = (...args) => JSON.parse(execFileSync(process.execPath, [resolve('pipeline/cli.mjs'), ...args], {cwd:dir, encoding:'utf8'}));
  const file = path => JSON.parse(readFileSync(join(dir, path), 'utf8'));
  return {dir, cli, file, id:reviewed.changes[0].id, programId:reviewed.changes[0].programId};
}

test('rollback: revoking a published approval restores the previous catalog and records it in the history', t => {
  const op = scratchOperator(t);
  assert.equal(op.cli('publish').dataVersion, catalog.dataVersion, 'republishing the same reviews changes nothing');
  assert.equal(op.file('data/catalog-changelog.json').entries.length, changelog.entries.length);

  assert.throws(() => op.cli('revoke', op.id, '--by', 'tester'), /Command failed/, 'a rollback needs a reviewer and a reason');
  const revoked = op.cli('revoke', op.id, '--by', 'release-test', '--note', '공식 공지와 다른 내용이 확인돼 승인을 철회');
  assert.equal(revoked.status, 'revoked');
  const rolledBack = op.cli('publish');
  assert.deepEqual([rolledBack.revoked, rolledBack.reviewed, rolledBack.historyRecorded], [1, 0, true]);
  const previous = manualCatalog();
  assert.equal(rolledBack.dataVersion, previous.dataVersion, 'the catalog is exactly the one published before the approval');
  assert.equal(op.file('data/catalog.json').programs.some(p => p.id === op.programId), false);

  const history = assertChangelog(op.file('data/catalog-changelog.json'));
  const entry = history.entries.at(-1);
  assert.deepEqual([entry.dataVersion, entry.previousVersion], [previous.dataVersion, catalog.dataVersion]);
  assert.match(entry.basis, /철회/);
  assert.deepEqual(entry.changes.removed.map(p => p.id), [op.programId]);
  assert.equal(op.cli('verify').releaseMatches, true, 'the rolled-back release is reproducible from the operator archive');
  const state = op.file('.run/welfare/state.json').proposals[0];
  assert.equal(state.decisionHistory[0].status, 'approved', 'the withdrawn approval is kept, not deleted');

  // The same decision can be approved again; the catalog returns to the published version with a new history entry.
  op.cli('approve', op.id, '--by', 'release-test', '--note', '재확인 후 다시 승인', '--edit', (() => {
    const path = join(op.dir, 'edit.json');
    writeFileSync(path, JSON.stringify(json('data/pipeline/reviewed.json').changes[0].review.edit));
    return path;
  })());
  const restored = op.cli('publish');
  assert.equal(op.file('data/catalog.json').programs.some(p => p.id === op.programId), true);
  assert.equal(op.file('data/catalog-changelog.json').entries.at(-1).dataVersion, restored.dataVersion);
  assert.equal(op.cli('verify').releaseMatches, true);
});

test('a decision that vanished from the operator archive without a revocation still blocks publishing', t => {
  const op = scratchOperator(t);
  const path = join(op.dir, '.run/welfare/state.json');
  const state = JSON.parse(readFileSync(path, 'utf8'));
  state.proposals = [];
  writeFileSync(path, JSON.stringify(state));
  assert.throws(() => op.cli('publish'), /Command failed/);
  assert.equal(op.file('data/catalog.json').dataVersion, catalog.dataVersion, 'the published catalog is left untouched');
});

test('archives are deterministic and read back exactly', () => {
  const entries = [{name:'b/second.txt', data:'two'}, {name:'a.txt', data:Buffer.from('하나')}, {name:'deep/' + 'x'.repeat(90) + '/' + 'y'.repeat(60) + '.txt', data:''}];
  const first = gzip(tar(entries, {mtime:1_800_000_000})), second = gzip(tar([...entries].reverse(), {mtime:1_800_000_000}));
  assert.equal(sha256(first), sha256(second), 'input order and clock do not change the archive');
  assert.deepEqual(untar(first).map(e => [e.name, e.data.toString()]), [...entries].sort((a, b) => (a.name < b.name ? -1 : 1)).map(e => [e.name, e.data.toString()]));
  assert.notEqual(sha256(first), sha256(gzip(tar(entries, {mtime:1_800_000_001}))));
  assert.throws(() => tar([{name:'../escape', data:''}]), /Invalid archive path/);
  assert.throws(() => tar([{name:'a', data:''}, {name:'a', data:''}]), /Invalid archive path/);
});

test('the release package separates operations, development and evidence, and operations hold no test or private material', t => {
  const out = mkdtempSync(join(tmpdir(), 'stepnav-release-'));
  t.after(() => rmSync(out, {recursive:true, force:true}));
  const release = buildRelease({out});
  const again = buildRelease({out:join(out, 'again')});
  const byName = Object.fromEntries(release.artifacts.map(a => [a.file.replace(/^stepnav-.*?-(\w+)\.tar\.gz$/, '$1'), a]));
  assert.deepEqual(Object.keys(byName).filter(name => name !== 'evidence').sort(), ['api', 'source', 'web', 'worker']);
  assert.deepEqual(again.artifacts.map(a => a.sha256), release.artifacts.map(a => a.sha256), 'packaging twice gives byte-identical archives');
  const sums = readFileSync(join(out, 'SHA256SUMS'), 'utf8').trim().split('\n').map(line => line.split('  '));
  for (const [sum, file] of sums) assert.equal(sha256(readFileSync(join(out, file))), sum, file);

  const files = name => untar(readFileSync(join(out, byName[name].file)));
  assert.deepEqual(files('web').map(e => e.name).sort(), [...PUBLIC_FILES].sort());
  assert.deepEqual(files('worker').map(e => e.name), ['build-manifest.json', 'index.js']);
  for (const name of ['web', 'worker', 'api']) {
    assert.equal(byName[name].kind, 'operations');
    assert.deepEqual(inspectOperationsArchive(name, files(name)), []);
    const names = files(name).map(e => e.name).join('\n');
    assert.doesNotMatch(names, /tests?\/|fixtures|research-evidence|reviewed\.json|sources\.json|submission|docs\/|\.env|\.sqlite3|pipeline\//);
  }
  const shipped = JSON.parse(files('web').find(e => e.name === 'data/catalog.json').data.toString());
  assert.deepEqual([shipped.dataset, shipped.dataVersion], ['operational', catalog.dataVersion]);
  // The inspection really detects what it claims to.
  assert.equal(inspectOperationsArchive('x', [{name:'tests/fixtures/synthetic-catalog.json', data:Buffer.from(read('tests/fixtures/synthetic-catalog.json'))}]).length >= 2, true);
  assert.equal(inspectOperationsArchive('x', [{name:'data/research-evidence.json', data:Buffer.from(read('data/research-evidence.json'))}]).length >= 2, true);
  assert.equal(inspectOperationsArchive('x', [{name:'ok.json', data:Buffer.from(read('data/pipeline/reviewed.json'))}]).length >= 1, true, 'reviewer identity and operator hashes are caught by content');

  const source = files('source').map(e => e.name);
  for (const needed of ['package.json', 'CHANGELOG.md', '.env.example', 'data/research-evidence.json', 'tests/fixtures/synthetic-catalog.json', 'scripts/release.mjs', 'backend/requirements.lock']) assert(source.includes(needed), needed);
  assert.doesNotMatch(source.join('\n'), /node_modules|\.venv|\.run\/|(^|\n)tmp\/|__pycache__|ux-review|(^|\n)\.env(\n|$)|\.sqlite3|(^|\n)dist\/|(^|\n)release\//);
  if (byName.evidence) assert(files('evidence').every(e => /^submission\/(ux-review|evidence)\//.test(e.name)));
});

// ---------------------------------------------------------------- 1.0.0-rc.2: earlier candidates are kept
test('an earlier release candidate is compared with its recorded checksums and can never be rebuilt in place', t => {
  const root = mkdtempSync(join(tmpdir(), 'stepnav-history-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const dir = 'release/stepnav-0.9.0-rc.1';
  mkdirSync(join(root, dir), {recursive:true});
  mkdirSync(join(root, 'scripts'));
  const files = {'stepnav-0.9.0-rc.1-web.tar.gz':'web bytes', SHA256SUMS:'sums', 'BUILD_RECORD.json':'{}'};
  for (const [name, data] of Object.entries(files)) writeFileSync(join(root, dir, name), data);
  const history = {releases:[
    {version:'0.9.0-rc.1', directory:dir, sha256sumsFile:sha256(files.SHA256SUMS), buildRecord:sha256(files['BUILD_RECORD.json']),
      artifacts:[{file:'stepnav-0.9.0-rc.1-web.tar.gz', sha256:sha256('web bytes')}]},
    {version:'0.8.0', directory:'release/stepnav-0.8.0', sha256sumsFile:'x', buildRecord:'x', artifacts:[]}
  ]};
  writeFileSync(join(root, 'scripts/release-history.json'), JSON.stringify(history));
  assert.deepEqual(checkEarlierReleases({root}).map(r => [r.version, r.status]), [['0.9.0-rc.1', 'passed'], ['0.8.0', 'not run']], 'a folder that is not here is not reported as preserved');
  // One changed byte, then a missing file: both are failures that name the file.
  writeFileSync(join(root, dir, 'stepnav-0.9.0-rc.1-web.tar.gz'), 'web bytez');
  assert.match(checkEarlierReleases({root})[0].summary, /web\.tar\.gz differs/);
  assert.equal(checkEarlierReleases({root})[0].status, 'failed');
  rmSync(join(root, dir, 'BUILD_RECORD.json'));
  assert.match(checkEarlierReleases({root})[0].summary, /BUILD_RECORD\.json missing/);
  // Packaging under a recorded version is refused before anything is deleted.
  writeFileSync(join(root, 'package.json'), JSON.stringify({version:'0.9.0-rc.1'}));
  assert.throws(() => buildRelease({root}), /kept as it is/);
  assert(existsSync(join(root, dir, 'SHA256SUMS')), 'the earlier folder is still there');
});

test('this project records previous release candidates, builds a later version and keeps the superseded packaging script as deprecated', () => {
  const recorded = json('scripts/release-history.json').releases;
  // Phase 9 (1.2.0-rc.1) recorded 1.1.0-rc.1 as an earlier candidate, Phase 10 (1.3.0-rc.1) recorded 1.2.0-rc.1 and
  // Phase 11 (1.4.0-rc.1) recorded 1.3.0-rc.1; the two contest candidates are unchanged.
  assert.deepEqual(recorded.map(release => release.version), ['1.0.0-rc.1', '1.0.0-rc.2', '1.1.0-rc.1', '1.2.0-rc.1', '1.3.0-rc.1', '1.4.0-rc.1', '1.5.0-rc.1']);
  for (const earlier of recorded) {
    assert.equal(earlier.artifacts.length, earlier.version === '1.5.0-rc.1' ? 9 : 5);
    assert(earlier.artifacts.every(a => /^[0-9a-f]{64}$/.test(a.sha256)) && /^[0-9a-f]{64}$/.test(earlier.sha256sumsFile) && /^[0-9a-f]{64}$/.test(earlier.buildRecord));
    // Where the folder exists (the developer machine), it must be intact; elsewhere nothing is claimed.
    const status = checkEarlierReleases().find(r => r.version === earlier.version).status;
    assert(existsSync(new URL(`../${earlier.directory}`, import.meta.url)) ? status === 'passed' : status === 'not run', `${earlier.version}: ${status}`);
  }
  assert(!recorded.some(release => release.version === serviceVersion()), 'the current version is not an earlier candidate');
  // The contest candidate (1.0.0-rc.2) stays on the 1.0.0 line; the continuous data pipeline is a later line.
  assert.match(serviceVersion(), /^1\.[1-9]\d*\.\d+/);
  assert.equal(json('package.json').scripts['package:local'], 'node scripts/package-local.mjs', 'the old command still exists');
  assert.match(read('scripts/package-local.mjs'), /^\/\/ DEPRECATED since 1\.0\.0-rc\.2/);
  assert.match(read('scripts/package-local.mjs'), /console\.warn\('\[deprecated\]/);
});
