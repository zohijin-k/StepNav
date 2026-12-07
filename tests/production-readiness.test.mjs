// Phase 10 — Production Readiness. What an environment that stays on needs beyond Phase 9: recovery after a restart,
// bounded growth, operator accounts, separate processes, backup and restore, the data directory of a host, review
// triage with a pre-check record, and source priorities. Fixtures only: every "site" answers from memory and the
// global fetch refuses anything but this machine's loopback address.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync} from 'node:fs';
import http from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {recommend} from '../lib/engine.js';
import {candidateDetail, overview} from '../pipeline/admin.mjs';
import {Collector} from '../pipeline/collector.mjs';
import {PASSWORD_MIN, addOperator, createAuth, listOperators, readOperators, setDisabled, setPassword, verifyOperator} from '../pipeline/auth.mjs';
import {backupIfDue, createBackup, listBackups, restoreBackup, verifyBackup} from '../pipeline/backup.mjs';
import {tickOnce} from '../pipeline/ops.mjs';
import {startOperations} from '../pipeline/ops-server.mjs';
import {PRIORITIES, describeSource, loadRegistry, priorityOf, registrySummary} from '../pipeline/registry.mjs';
import {RETENTION, compactState, historySummary} from '../pipeline/retention.mjs';
import {LOCK_MAX_HOLD_MS, appendLog, clearAbandonedLock, lockHolder, readJson, withState} from '../pipeline/state.mjs';
import {pipelineStatus} from '../pipeline/status.mjs';
import {LANES, importPrecheck, koreaDate, laneOf, readPrecheck} from '../pipeline/triage.mjs';
import {PUBLISHED_FILES, prepareWorkspace} from '../scripts/workspace.mjs';
import {repo, scratchProject} from './fixtures/pipeline/harness.mjs';

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (new URL(String(url)).hostname === '127.0.0.1') return realFetch(url, init);
  throw Error('a test tried to reach the network: ' + url);
};
test.after(() => { globalThis.fetch = realFetch; });

const scratch = t => { const dir = mkdtempSync(join(tmpdir(), 'stepnav-p10-')); t.after(() => rmSync(dir, {recursive:true, force:true})); return dir; };
const SCHOLARSHIP = '새빛 생활비 장학금';
const PASSWORD = 'correct horse battery 7';
const request = (url, {method = 'GET', headers = {}, body} = {}) => new Promise((resolve, reject) => {
  const target = new URL(url);
  const req = http.request({host:target.hostname, port:target.port, path:target.pathname, method, headers}, res => {
    const chunks = [];
    res.on('data', chunk => chunks.push(chunk));
    res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let value = null; try { value = JSON.parse(text); } catch {} resolve({status:res.statusCode, headers:res.headers, text, json:value}); });
  });
  req.on('error', reject);
  req.end(body);
});
const worker = join(repo, 'dist/server/index.js');

// ================================================================ 1. Restart recovery
test('1 restart: a lock left by a process that is gone is cleared, a lock that is held is respected', async t => {
  const root = scratch(t), lock = join(root, 'lock');
  const leave = pid => { mkdirSync(lock, {recursive:true}); if (pid !== null) writeFileSync(join(lock, 'pid'), String(pid)); };

  // A restarted container starts again at the same pid: the lock names this process, which does not hold it.
  leave(process.pid);
  assert.deepEqual([lockHolder(root).alive, lockHolder(root).reason], [false, 'left by an earlier process with this pid']);
  assert.equal(await withState(root, state => state.schemaVersion), 1, 'the next run takes the lock over');
  assert.equal(existsSync(lock), false);

  // While this process really holds the lock, the same check says so — and a second run is refused, not forced.
  await withState(root, async () => {
    assert.deepEqual([lockHolder(root).alive, lockHolder(root).pid], [true, process.pid]);
    await assert.rejects(withState(root, () => {}), {code:'LOCKED'});
    assert.equal(clearAbandonedLock(root).cleared, false);
  });

  // Another live process (the parent of the test runner) holding it for a normal time is respected…
  leave(process.ppid);
  assert.equal(lockHolder(root).alive, true);
  assert.equal(clearAbandonedLock(root).cleared, false);
  // …but no run lasts longer than LOCK_MAX_HOLD_MS: an older lock belongs to a pid that was reused.
  const old = new Date(Date.now() - LOCK_MAX_HOLD_MS - 60_000);
  utimesSync(lock, old, old);
  assert.deepEqual([lockHolder(root).alive, lockHolder(root).reason], [false, 'held longer than any run lasts']);
  assert.equal(clearAbandonedLock(root).cleared, true);

  // A pid that no longer exists, and a lock without a pid: young is "being taken", old is abandoned.
  leave(2 ** 22 + 12345);
  assert.equal(clearAbandonedLock(root).cleared, true);
  leave(null);
  assert.equal(clearAbandonedLock(root).cleared, false, 'a lock being taken right now is left alone');
  utimesSync(lock, old, old);
  assert.equal(clearAbandonedLock(root).cleared, true);
  assert.deepEqual(clearAbandonedLock(root), {locked:false, alive:null, cleared:false});
});

test('1 restart: the operating environment clears an abandoned lock when it starts and records it', async t => {
  const project = scratchProject(t), opsDir = scratch(t);
  mkdirSync(join(project.root, 'lock'));
  writeFileSync(join(project.root, 'lock/pid'), String(process.pid));
  const ops = await startOperations({workerPath:worker, servicePort:0, adminPort:0, scheduler:false, archive:project.root, storeRoot:scratch(t), opsDir,
    collector:project.collector(), now:project.now, registryEnvironment:'fixture'});
  try {
    assert.equal(existsSync(join(project.root, 'lock')), false);
    assert.match(readFileSync(join(opsDir, 'ops.log'), 'utf8'), /"event":"lock-cleared"/);
    assert.equal((await ops.tickNow({trigger:'manual', force:true})).status, 'success', 'the first run after the restart is not skipped');
  } finally { await ops.stop(); }
});

// ================================================================ 2. Bounded growth
test('2 growth: old run records and unreferenced observations move to monthly history files; nothing is deleted', t => {
  const root = scratch(t);
  const at = index => new Date(Date.parse('2026-01-01T00:00:00Z') + index * 3_600_000).toISOString();
  const state = {schemaVersion:1, proposals:[{id:'p1', observationId:'o-5'}], sources:{a:{lastObservationId:'o-7'}}, posts:{x:{revisions:[{observationId:'o-9'}]}}, excluded:{},
    observations:Array.from({length:400}, (_, i) => ({id:'o-' + i, runId:'r-' + i, collectedAt:at(i)})),
    runs:Array.from({length:400}, (_, i) => ({id:'r-' + i, startedAt:at(i), finishedAt:at(i), status:'success'}))};
  // Nothing happens until the list is clearly longer than what is kept (so it does not run on every tick).
  const small = {...state, runs:state.runs.slice(0, RETENTION.keepRuns + RETENTION.slack), observations:[...state.observations]};
  assert.deepEqual(compactState(small, root, {now:at(400)}), {runs:0, observations:0});
  assert.equal(existsSync(join(root, 'history')), false);

  const moved = compactState(state, root, {now:at(24 * 60)});
  assert.deepEqual(moved, {runs:100, observations:97}, '100 old runs; their observations except the three something still refers to');
  assert.equal(state.runs.length, 300);
  assert.deepEqual([state.runs[0].id, state.runs.at(-1).id], ['r-100', 'r-399']);
  for (const id of ['o-5', 'o-7', 'o-9', 'o-100', 'o-399']) assert(state.observations.some(item => item.id === id), id + ' is kept');
  assert.equal(state.observations.some(item => item.id === 'o-50'), false);
  assert.deepEqual([state.retention.runs, state.retention.observations, state.retention.oldestKeptRunAt], [100, 97, at(100)]);
  const history = historySummary(root);
  assert.deepEqual([history.runs, history.observations, history.files], [100, 97, ['observations-2026-01.jsonl', 'runs-2026-01.jsonl']]);
  const line = JSON.parse(readFileSync(join(root, 'history/runs-2026-01.jsonl'), 'utf8').split('\n')[0]);
  assert.deepEqual(line, {id:'r-0', startedAt:at(0), finishedAt:at(0), status:'success'}, 'a moved record is exactly what it was');
  // Recent observations stay even when their run is old, and the totals an operator sees still count everything.
  assert.equal(compactState({...structuredClone(state), runs:[...state.runs, ...state.runs, ...state.runs]}, scratch(t), {now:at(410)}).observations, 0);
  const status = pipelineStatus({state, registry:loadRegistry(JSON.parse(readFileSync(join(repo, 'data/pipeline/sources.json'), 'utf8'))), root, now:at(400)});
  assert.deepEqual([status.runs.total, status.runs.archived], [400, 100]);
});

test('2 growth: a tick compacts under the lock, and logs start a new file instead of growing without end', async t => {
  const project = scratchProject(t), storeRoot = scratch(t);
  await withState(project.root, state => { state.runs = Array.from({length:RETENTION.keepRuns + RETENTION.slack + 5}, (_, i) => ({id:'old-' + i, startedAt:'2026-01-01T00:00:00.000Z', finishedAt:'2026-01-01T00:00:01.000Z', status:'success', sources:[], failures:[]})); });
  const summary = await tickOnce({root:project.root, storeRoot, collector:project.collector(), now:project.now, registryEnvironment:'fixture', force:true});
  assert.equal(summary.status, 'success');
  assert.deepEqual([summary.compacted.runs, project.state().runs.length], [RETENTION.slack + 6, RETENTION.keepRuns]);
  assert.equal(historySummary(project.root).runs, RETENTION.slack + 6);
  assert.match(readFileSync(join(project.root, 'scheduler.log'), 'utf8'), /"compactedRuns":56/);

  const log = join(scratch(t), 'x.log');
  for (let i = 0; i < 12; i++) appendLog(log, 'line ' + i + ' ' + 'x'.repeat(40), {maxBytes:150, keep:2});
  assert.deepEqual(readdirSync(join(log, '..')).sort(), ['x.log', 'x.log.1', 'x.log.2'], 'the newest file and two older ones');
  assert(statSync(log).size <= 200);
  assert.match(readFileSync(log, 'utf8'), /line 11/);
});

// ================================================================ 3. Operator accounts
test('3 accounts: passwords are stored as salted scrypt hashes, checked in constant shape, and can be changed or disabled', async t => {
  const opsDir = scratch(t);
  await assert.rejects(addOperator(opsDir, {name:'kim', password:'short'}), new RegExp(`${PASSWORD_MIN}자`));
  await assert.rejects(addOperator(opsDir, {name:'kim', password:'kim-kim-kim-kim'}), /계정 이름이 들어/);
  await assert.rejects(addOperator(opsDir, {name:'kim', password:'aaaaaaaaaaaaaa'}), /반복/);
  await assert.rejects(addOperator(opsDir, {name:'Kim Operator', password:PASSWORD}), /계정 이름은/);
  await assert.rejects(addOperator(opsDir, {name:'kim', role:'admin', password:PASSWORD}), /역할/);
  const added = await addOperator(opsDir, {name:'kim', displayName:'김운영', password:PASSWORD});
  assert.deepEqual([added.name, added.displayName, added.role, added.disabledAt], ['kim', '김운영', 'operator', null]);
  await assert.rejects(addOperator(opsDir, {name:'kim', password:PASSWORD}), {status:409});
  await addOperator(opsDir, {name:'viewer1', role:'viewer', password:PASSWORD + '!'});

  const text = readFileSync(join(opsDir, 'operators.json'), 'utf8'), stored = readOperators(opsDir).operators[0];
  assert.equal(text.includes(PASSWORD), false, 'the password is not in the file');
  assert.deepEqual([stored.salt.length, stored.hash.length, stored.kdf.N >= 2 ** 15], [32, 64, true]);
  assert.equal(statSync(join(opsDir, 'operators.json')).mode & 0o077, 0, 'readable by the service account only');
  assert.notEqual(stored.salt, readOperators(opsDir).operators[1].salt);
  assert.equal(JSON.stringify(listOperators(opsDir)).includes(stored.hash), false, 'listing accounts never shows a hash');

  assert.equal((await verifyOperator(opsDir, 'kim', PASSWORD)).displayName, '김운영');
  assert.equal(await verifyOperator(opsDir, 'kim', PASSWORD + 'x'), null);
  assert.equal(await verifyOperator(opsDir, 'nobody', PASSWORD), null);
  assert.equal(await verifyOperator(opsDir, 'kim', {toString:() => PASSWORD}), null);
  await setPassword(opsDir, 'kim', 'a new passphrase 42');
  assert.equal(await verifyOperator(opsDir, 'kim', PASSWORD), null);
  assert.equal((await verifyOperator(opsDir, 'kim', 'a new passphrase 42')).name, 'kim');
  setDisabled(opsDir, 'kim', true);
  assert.equal(await verifyOperator(opsDir, 'kim', 'a new passphrase 42'), null, 'a disabled account cannot sign in');
  setDisabled(opsDir, 'kim', false);
  assert.equal((await verifyOperator(opsDir, 'kim', 'a new passphrase 42')).disabledAt, null);
});

test('3 accounts: sessions expire, guessing is slowed down, and every sign-in is in the audit log', async t => {
  const opsDir = scratch(t);
  let clock = Date.parse('2026-12-05T09:00:00+09:00');
  await addOperator(opsDir, {name:'kim', password:PASSWORD});
  const auth = createAuth({opsDir, clock:() => clock});
  const {id} = await auth.signIn({name:' KIM ', password:PASSWORD, remote:'203.0.113.9'});
  assert.match(id, /^[0-9a-f]{64}$/);
  assert.equal(auth.session(id).name, 'kim');
  assert.equal(auth.session('0'.repeat(64)), null);
  clock += 29 * 60_000;
  assert.equal(auth.session(id).name, 'kim', 'use within 30 minutes keeps the session');
  clock += 29 * 60_000;
  assert.equal(auth.session(id).name, 'kim');
  clock += 31 * 60_000;
  assert.equal(auth.session(id), null, '30 idle minutes end it');
  const long = (await auth.signIn({name:'kim', password:PASSWORD})).id;
  for (let i = 0; i < 25; i++) { clock += 29 * 60_000; if (i < 24) assert(auth.session(long), `still signed in after ${i} refreshes`); }
  assert.equal(auth.session(long), null, '12 hours end it however active it was');

  // A new password or a disabled account ends the sessions that exist.
  const before = (await auth.signIn({name:'kim', password:PASSWORD})).id;
  await setPassword(opsDir, 'kim', 'a new passphrase 42');
  assert.equal(auth.session(before), null);
  const again = (await auth.signIn({name:'kim', password:'a new passphrase 42'})).id;
  setDisabled(opsDir, 'kim', true);
  assert.equal(auth.session(again), null);
  setDisabled(opsDir, 'kim', false);

  // Five wrong passwords lock the name for 15 minutes — the right password included.
  for (let i = 0; i < 5; i++) await assert.rejects(auth.signIn({name:'kim', password:'wrong guess ' + i}), {status:401, message:'계정 이름 또는 비밀번호가 맞지 않습니다.'});
  await assert.rejects(auth.signIn({name:'kim', password:'a new passphrase 42'}), error => error.status === 429 && error.retryAfter > 0 && error.retryAfter <= 900);
  await assert.rejects(auth.signIn({name:'nobody', password:'x'}), {status:401, message:'계정 이름 또는 비밀번호가 맞지 않습니다.'});
  clock += 16 * 60_000;
  assert.equal((await auth.signIn({name:'kim', password:'a new passphrase 42'})).operator.name, 'kim');
  // Many failures across names pause every sign-in for a while.
  for (let i = 0; i < 30; i++) await assert.rejects(auth.signIn({name:'guess' + i, password:'x'}), {status:401});
  await assert.rejects(auth.signIn({name:'kim', password:'a new passphrase 42'}), {status:429});

  const audit = readFileSync(join(opsDir, 'audit.log'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(audit[0], {at:'2026-12-05T00:00:00.000Z', event:'sign-in', name:'kim', role:'operator', remote:'203.0.113.9'});
  assert.deepEqual([audit.filter(item => item.event === 'sign-in-failed').length >= 35, audit.some(item => item.lockedUntil), audit.some(item => item.event === 'sign-in-refused' && item.reason === 'throttled')], [true, true, true]);
  assert.equal(JSON.stringify(audit).includes('passphrase'), false, 'no password is ever logged');
});

// ================================================================ 4. The console on a network address
test('4 hosted console: operators sign in; the token, other origins, viewers and signed-out requests are refused', async t => {
  const project = scratchProject(t), opsDir = scratch(t), storeRoot = scratch(t);
  await addOperator(opsDir, {name:'kim', displayName:'김운영', password:PASSWORD});
  await addOperator(opsDir, {name:'lee', role:'viewer', password:PASSWORD});
  const shared = {workerPath:worker, servicePort:0, adminPort:0, scheduler:false, archive:project.root, storeRoot, opsDir, ttlSeconds:0, collector:project.collector(), now:project.now, registryEnvironment:'fixture'};
  // The start token is for one machine: a console on a network address must use accounts.
  await assert.rejects(startOperations({...shared, host:'0.0.0.0'}), /needs operator accounts/);
  await assert.rejects(startOperations({...shared, accounts:true, publicOrigin:'ops.example.kr/console'}), /console origin/);
  const ORIGIN = 'https://ops.stepnav.test';
  const ops = await startOperations({...shared, accounts:true, publicOrigin:ORIGIN, trustProxy:true});
  t.after(() => ops.stop());
  assert.equal(ops.adminUrl, ORIGIN);
  assert.equal(ops.token, null);
  assert.equal(existsSync(join(opsDir, 'admin-token')), false, 'no start token exists in this mode');
  const admin = `http://127.0.0.1:${ops.adminPort}`;
  const via = {Host:'ops.stepnav.test'}, json = {'Content-Type':'application/json'};

  // Signed out: the page loads (it holds no data), the session endpoint says only how to sign in, everything else is refused.
  assert.equal((await request(admin + '/', {headers:via})).status, 200);
  assert.deepEqual((await request(admin + '/api/session', {headers:via})).json, {mode:'accounts', operator:null, ready:true});
  assert.equal((await request(admin + '/api/overview', {headers:via})).status, 401);
  assert.equal((await request(admin + '/api/overview', {headers:{...via, Authorization:'Bearer ' + '0'.repeat(64)}})).status, 401, 'a bearer token means nothing here');
  assert.equal((await request(admin + '/api/overview', {headers:{Host:'evil.example'}})).status, 403);
  // Signing in needs this console's own Origin — a form on another site cannot do it for the operator.
  const body = JSON.stringify({name:'kim', password:PASSWORD});
  assert.equal((await request(admin + '/api/session', {method:'POST', headers:{...via, ...json}, body})).status, 403, 'no Origin');
  assert.equal((await request(admin + '/api/session', {method:'POST', headers:{...via, ...json, Origin:'https://evil.example'}, body})).status, 403);
  assert.equal((await request(admin + '/api/session', {method:'POST', headers:{...via, ...json, Origin:ORIGIN}, body:JSON.stringify({name:'kim', password:'wrong'})})).status, 401);
  const signed = await request(admin + '/api/session', {method:'POST', headers:{...via, ...json, Origin:ORIGIN, 'X-Forwarded-For':'198.51.100.1, 203.0.113.7'}, body});
  assert.deepEqual([signed.status, signed.json], [200, {operator:{name:'kim', displayName:'김운영', role:'operator'}}]);
  const cookie = signed.headers['set-cookie'][0];
  assert.match(cookie, /^__Host-stepnav-ops=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=43200; Secure$/);
  assert.equal(signed.headers['strict-transport-security'], 'max-age=31536000');
  assert.equal(signed.text.includes(cookie.split(/[=;]/)[1]), false, 'the session id is only in the cookie');
  const kim = {...via, Cookie:cookie.split(';')[0]}, post = {...kim, ...json, Origin:ORIGIN};
  assert.equal((await request(admin + '/api/session', {headers:kim})).json.operator.name, 'kim');
  assert.equal((await request(admin + '/api/overview', {headers:kim})).json.ops.signIn, 'accounts');

  // A change is recorded under the signed-in account, whatever the request claims.
  assert.equal((await request(admin + '/api/collect', {method:'POST', headers:{...kim, ...json}, body:'{}'})).status, 403, 'a change without Origin is refused');
  assert.equal((await request(admin + '/api/collect', {method:'POST', headers:post, body:'{}'})).json.status, 'success');
  const candidate = (await request(admin + '/api/overview', {headers:kim})).json.review.pending.find(item => item.title === SCHOLARSHIP);
  const approved = await request(`${admin}/api/candidates/${candidate.id}/decision`, {method:'POST', headers:post, body:JSON.stringify({command:'approve', by:'다른 사람', note:'공지 원문과 대조'})});
  assert.equal(approved.status, 200);
  assert.equal(project.state().proposals.find(item => item.id === candidate.id).decision.by, '김운영');

  // A viewer reads everything and changes nothing.
  const leeIn = await request(admin + '/api/session', {method:'POST', headers:{...via, ...json, Origin:ORIGIN}, body:JSON.stringify({name:'lee', password:PASSWORD})});
  const lee = {...via, Cookie:leeIn.headers['set-cookie'][0].split(';')[0]};
  assert.equal((await request(admin + '/api/overview', {headers:lee})).status, 200);
  const refused = await request(admin + '/api/publish', {method:'POST', headers:{...lee, ...json, Origin:ORIGIN}, body:'{}'});
  assert.deepEqual([refused.status, /조회 전용/.test(refused.json.detail)], [403, true]);
  assert.equal(project.file('data/pipeline/reviewed.json').changes.some(change => change.fields?.title === SCHOLARSHIP), false, 'nothing was published by the viewer');

  // Over a loopback address (an SSH tunnel) the same console works with a cookie that is not marked Secure.
  const tunnel = await request(admin + '/api/session', {method:'POST', headers:{...json, Origin:admin}, body});
  assert.match(tunnel.headers['set-cookie'][0], /^stepnav-ops=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=43200$/);
  assert.equal(tunnel.headers['strict-transport-security'], undefined);

  // Idle sessions end; signing out ends one at once.
  const out = await request(admin + '/api/session/end', {method:'POST', headers:post, body:'{}'});
  assert.deepEqual([out.status, /Max-Age=0/.test(out.headers['set-cookie'][0])], [200, true]);
  assert.equal((await request(admin + '/api/overview', {headers:kim})).status, 401);
  project.advance(31);
  assert.equal((await request(admin + '/api/overview', {headers:lee})).status, 401, 'thirty idle minutes');

  const audit = readFileSync(join(opsDir, 'audit.log'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(audit.find(item => item.event === 'sign-in' && item.name === 'kim' && item.remote === '203.0.113.7')?.role, 'operator', 'the address the proxy saw is recorded');
  assert.deepEqual(audit.filter(item => item.event === 'change').map(item => [item.name, item.route.replace(/[0-9a-f-]{36}/, ':id'), item.ok]),
    [['kim', 'POST /api/collect', true], ['kim', 'POST /api/candidates/:id/decision', true]]);
  assert(audit.some(item => item.event === 'sign-out' && item.name === 'kim'));
});
test('4 hosted roles: the service process writes nothing, the operator process serves no student page, health reports a stuck run', async t => {
  const project = scratchProject(t), opsDir = join(scratch(t), 'ops'), storeRoot = scratch(t);
  await addOperator(opsDir, {name:'kim', password:PASSWORD});
  const shared = {workerPath:worker, servicePort:0, adminPort:0, archive:project.root, storeRoot, opsDir, ttlSeconds:0, collector:project.collector(), now:project.now, registryEnvironment:'fixture'};
  let stalled = null;
  const ops = await startOperations({...shared, service:false, accounts:true, scheduler:true, everyMinutes:5, sleep:(ms, value, {signal} = {}) => new Promise((done, fail) => signal?.addEventListener('abort', () => fail(Error('stopped')))), onStall:state => { stalled = state; }, watchdogSeconds:0.05});
  t.after(() => ops.stop());
  assert.deepEqual([ops.serviceUrl, ops.status().parts], [null, {service:false, console:true, scheduler:true}]);
  await new Promise(done => setTimeout(done, 100));
  const published = project.file('data/catalog.json').dataVersion;
  assert.equal(readJson(join(storeRoot, 'current.json')).dataVersion, published, 'the operator process brought the store up to date');

  // The student service is a separate process over the same store. It gets a folder it must never create.
  const untouched = join(scratch(t), 'never-created'), logged = [];
  const web = await startOperations({...shared, console:false, scheduler:false, opsDir:untouched, log:entry => logged.push(entry)});
  t.after(() => web.stop());
  assert.deepEqual([web.adminUrl, web.token, existsSync(untouched)], [null, null, false]);
  assert.equal(logged[0].event, 'start');
  const health = (await request(web.serviceUrl + '/api/health')).json;
  assert.deepEqual([health.storage, health.dataVersion], ['catalog-store', published]);
  assert.equal((await request(web.serviceUrl + '/healthz')).status, 404, 'the console\'s health address is not on the service');

  // The supervisor's view of the operator process.
  const port = ops.adminPort;
  const ok = await request(`http://127.0.0.1:${port}/healthz`);
  assert.deepEqual([ok.status, ok.json.ok, ok.json.scheduler, ok.json.ticks], [200, true, 'waiting', 1]);
  assert.equal(Object.keys(ok.json).some(key => /token|pid|dir|operator/i.test(key)), false, 'health says nothing an outsider could use');
  // A scheduler that has not looked for work for three intervals is reported…
  project.advance(18);
  assert.deepEqual([(await request(`http://127.0.0.1:${port}/healthz`)).status, ops.health().scheduler], [503, 'late']);
  // …and a run that never ends makes the process ask to be restarted (once).
  let release;
  const registry = project.registry();
  const stuckSite = new Collector({fetcher:() => new Promise(done => { release = done; }), wait:async () => {}, policies:registry.policies, now:() => new Date(project.now())});
  const hung = ops.tickNow({collector:stuckSite, trigger:'manual', force:true});
  await new Promise(done => setTimeout(done, 50));
  assert.equal(ops.health().scheduler, 'running');
  project.advance(31);
  await new Promise(done => setTimeout(done, 150));
  assert.deepEqual([ops.health().ok, ops.health().scheduler, stalled?.scheduler], [false, 'stuck', 'stuck']);
  assert.match(readFileSync(join(opsDir, 'ops.log'), 'utf8'), /"event":"stalled"/);
  release(new Response('', {status:503}));
  await hung;
});

// ================================================================ 5. Backup and restore
test('5 backup: one verified file restores the archive, the store, the published files and the accounts on an empty host', async t => {
  const project = scratchProject(t), storeRoot = join(project.dir, '.run/published'), opsDir = join(project.dir, '.run/ops'), out = join(project.dir, '.run/backups');
  await addOperator(opsDir, {name:'kim', password:PASSWORD});
  writeFileSync(join(opsDir, 'admin-token'), 'secret-start-token\n');
  await tickOnce({root:project.root, storeRoot, collector:project.collector(), now:project.now, registryEnvironment:'fixture', force:true});
  await project.review(project.proposalFor(SCHOLARSHIP).id);
  project.advance(60);
  const run = await tickOnce({root:project.root, storeRoot, collector:project.collector(), now:project.now, registryEnvironment:'fixture', force:true});
  assert.equal(run.publication.status, 'published');
  const where = {archive:project.root, storeRoot, opsDir, dataDir:join(project.dir, 'data')};

  const made = await createBackup({...where, out, now:project.now(), appVersion:'1.3.0-rc.1'});
  assert.match(made.path, /stepnav-backup-\d{8}T\d{6}Z-\d{4}-\d{2}-\d{2}\.[0-9a-f]{12}\.tar\.gz$/);
  assert.equal(statSync(made.path).mode & 0o077, 0);
  assert.equal(existsSync(join(project.root, 'lock')), false, 'the lock taken for the backup is released');
  const check = verifyBackup(made.path);
  assert.deepEqual([check.ok, check.problems, check.dataVersion, check.operators, check.pending > 0, check.decisions > 0], [true, [], run.publication.dataVersion, 1, true, true]);
  const names = readFileSync(made.path).length && (await import('../scripts/tar.mjs')).untar(readFileSync(made.path)).map(entry => entry.name);
  assert(names.includes('archive/state.json') && names.includes('store/current.json') && names.includes('data/pipeline/reviewed.json') && names.includes('ops/operators.json') && names.includes('ops/audit.log') === existsSync(join(opsDir, 'audit.log')));
  assert.equal(names.some(name => /admin-token|status\.json|lock/.test(name)), false, 'no token, no process state, no lock');
  assert(names.some(name => name.startsWith('archive/originals/')), 'archived originals are included');

  // A changed byte is found.
  const tampered = join(scratch(t), 'tampered.tar.gz'), {gzip, tar, untar} = await import('../scripts/tar.mjs');
  writeFileSync(tampered, gzip(tar(untar(readFileSync(made.path)).map(entry => entry.name === 'data/catalog.json' ? {...entry, data:Buffer.from(entry.data.toString().replace(SCHOLARSHIP, '바꾼 이름'))} : entry))));
  assert.deepEqual([verifyBackup(tampered).ok, verifyBackup(tampered).problems.some(problem => /changed: data\/catalog\.json/.test(problem))], [false, true]);
  assert.throws(() => restoreBackup(tampered, {archive:join(scratch(t), 'a')}), /did not verify/);

  // A new host: nothing there yet.
  const host = scratch(t), target = {archive:join(host, '.run/welfare'), storeRoot:join(host, '.run/published'), opsDir:join(host, '.run/ops'), dataDir:join(host, 'data')};
  const restored = restoreBackup(made.path, target);
  assert.deepEqual([restored.restored, restored.movedAside, restored.dataVersion], [names.length - 1, [], run.publication.dataVersion]);
  for (const [from, to] of [[project.root, target.archive], [storeRoot, target.storeRoot]]) {
    for (const name of ['state.json', 'current.json'].filter(file => existsSync(join(from, file)))) assert.deepEqual(readFileSync(join(to, name)), readFileSync(join(from, name)), name + ' is byte-identical');
  }
  for (const name of ['catalog.json', 'catalog-changelog.json', 'pipeline/reviewed.json']) assert.deepEqual(readFileSync(join(target.dataDir, name)), readFileSync(join(project.dir, 'data', name)));
  assert.equal((await verifyOperator(target.opsDir, 'kim', PASSWORD)).name, 'kim', 'the operator can sign in on the new host');
  assert.equal(statSync(join(target.archive, 'state.json')).mode & 0o077, 0);

  // An environment that already has data is never overwritten silently; with --force what is there is moved aside.
  assert.throws(() => restoreBackup(made.path, target), /already has operating data/);
  const forced = restoreBackup(made.path, {...target, force:true, now:'2026-12-06T00:00:00.000Z'});
  assert.deepEqual(forced.movedAside.map(path => path.slice(host.length)), ['/.run/welfare.replaced-20261206T000000Z', '/.run/published.replaced-20261206T000000Z']);
  assert(existsSync(join(forced.movedAside[0], 'state.json')) && existsSync(join(target.archive, 'state.json')));
  mkdirSync(join(target.archive, 'lock'));
  assert.throws(() => restoreBackup(made.path, {...target, force:true}), /stop the scheduler/);

  // The scheduled backup: one when due, the oldest files beyond `keep` removed, other files never touched.
  writeFileSync(join(out, 'notes.txt'), 'keep me');
  assert.equal(await backupIfDue({...where, out, now:project.now()}), null, 'not due: the newest is younger than a day');
  let last;
  for (let day = 1; day <= 4; day++) { project.advance(24 * 60); last = await backupIfDue({...where, out, keep:3, now:project.now()}); assert.equal(last.verified, true); }
  assert.deepEqual([listBackups(out).length, last.removed.length, existsSync(join(out, 'notes.txt')), existsSync(made.path)], [3, 1, true, false]);
  assert.equal(await backupIfDue({archive:join(scratch(t), 'none'), out:scratch(t)}), null, 'nothing to back up before the first run');
  await assert.rejects(createBackup({archive:join(scratch(t), 'none'), out:scratch(t)}), {code:'NO_ARCHIVE'});
});

// ================================================================ 6. The data directory of a host
test('6 workspace: seed data follows the release, published files are never overwritten, and a changed seed is reported', t => {
  const seed = scratch(t), dir = scratch(t);
  cpSync(join(repo, 'data'), join(seed, 'data'), {recursive:true});
  cpSync(join(repo, 'package.json'), join(seed, 'package.json'));
  assert.match(prepareWorkspace({seed, dir:seed}).skipped, /one-machine mode/);

  const first = prepareWorkspace({seed, dir, now:'2026-12-05T00:00:00.000Z'});
  assert.deepEqual([first.firstStart, first.seedChanged, first.kept, first.appVersion], [true, false, [], JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).version]);
  for (const name of [...PUBLISHED_FILES, 'data/pipeline/sources.json', 'data/research-evidence.json']) assert.deepEqual(readFileSync(join(dir, name)), readFileSync(join(seed, name)), name);
  for (const name of ['.run/welfare', '.run/published', '.run/ops', '.run/backups']) assert(existsSync(join(dir, name)));

  // A publication on the host changes the published files; a restart must leave them alone.
  for (const name of PUBLISHED_FILES) writeFileSync(join(dir, name), '{"published":"on the host"}');
  writeFileSync(join(dir, 'data/pipeline/sources.json'), '{"edited":"on the host"}');
  const second = prepareWorkspace({seed, dir, now:'2026-12-05T01:00:00.000Z'});
  assert.deepEqual([second.firstStart, second.seedChanged, second.kept], [false, false, [...PUBLISHED_FILES].sort()]);
  for (const name of PUBLISHED_FILES) assert.equal(readFileSync(join(dir, name), 'utf8'), '{"published":"on the host"}');
  assert.deepEqual(readFileSync(join(dir, 'data/pipeline/sources.json')), readFileSync(join(seed, 'data/pipeline/sources.json')), 'the registry is the release\'s, not the host\'s');

  // A new release with other seed data: reported, and the published files still stay.
  const registry = JSON.parse(readFileSync(join(seed, 'data/pipeline/sources.json'), 'utf8'));
  registry.note += ' (다음 릴리스)';
  writeFileSync(join(seed, 'data/pipeline/sources.json'), JSON.stringify(registry));
  writeFileSync(join(seed, 'data/catalog.json'), '{"published":"by the new release"}');
  const third = prepareWorkspace({seed, dir, now:'2026-12-06T00:00:00.000Z'});
  assert.deepEqual([third.seedChanged, third.previous.seedVersion, third.seedVersion !== second.seedVersion], [true, second.seedVersion, true]);
  assert.equal(readFileSync(join(dir, 'data/catalog.json'), 'utf8'), '{"published":"on the host"}', 'a release never replaces what was published on the host');
  assert.throws(() => prepareWorkspace({seed:scratch(t), dir}), /No seed data/);
});

// ================================================================ 7. Review triage and the pre-check record
test('7 triage: every undecided candidate has one lane; a lane is a view and decides nothing', async t => {
  const project = scratchProject(t);
  await project.tick();
  const pending = project.pending(), now = project.now();
  assert(pending.length >= 3);
  const lanes = () => Object.fromEntries(project.pending().map(item => [item.fields?.title ?? item.before?.title, laneOf(item, {now:project.now()})]));
  assert(Object.values(lanes()).every(lane => Object.hasOwn(LANES, lane)));
  assert.equal(lanes()[SCHOLARSHIP], 'upcoming');
  const scholarship = project.proposalFor(SCHOLARSHIP);
  assert.equal(koreaDate('2026-12-05T15:00:00.000Z'), '2026-12-06', 'a deadline is compared with the date in Korea');

  // The same candidate, later: its period has ended, so it belongs to the history lane.
  const after = new Date(Date.parse(scholarship.fields.deadline) + 1000).toISOString();
  assert.equal(laneOf(scholarship, {now:new Date(Date.parse(after) - 2000).toISOString()}), 'open', 'open until the deadline itself');
  assert.equal(laneOf(scholarship, {now:after}), 'closed');
  // A deadline given as a date counts the whole day in Korea.
  const dated = {...scholarship, fields:{...scholarship.fields, deadline:'2026-12-24'}};
  assert.deepEqual([laneOf(dated, {now:'2026-12-24T14:59:59.000Z'}), laneOf(dated, {now:'2026-12-24T15:00:01.000Z'})], ['open', 'closed']);
  assert.equal(laneOf({...scholarship, fields:{...scholarship.fields, deadline:'Unknown'}}, {now}), 'period');
  assert.equal(laneOf({...scholarship, before:{title:'x'}, kinds:['changed']}, {now:after}), 'change', 'a change to a served program comes first even when closed');
  assert.equal(laneOf({...scholarship, kinds:['deleted']}, {now}), 'change');
  assert.equal(laneOf({...scholarship, status:'closed'}, {now}), 'closed');
  // What the official page says moves a candidate between lanes — nothing else.
  assert.equal(laneOf(scholarship, {now:after, precheck:{officialStatus:'open'}}), 'open');
  assert.equal(laneOf(scholarship, {now, precheck:{officialStatus:'unknown'}}), 'period');
  assert.equal(laneOf(scholarship, {now, precheck:{officialStatus:'closed'}}), 'closed');

  const view = overview({root:project.root, storeRoot:scratch(t), registryEnvironment:'fixture', now});
  assert.equal(Object.values(view.review.lanes.counts).reduce((sum, count) => sum + count, 0), view.review.pending.length);
  assert.deepEqual([view.review.precheck, view.review.pending[0].precheck], [null, null]);
  assert.equal(project.pending().length, pending.length, 'reading lanes decided nothing');
});

test('7 pre-check: a record of comparing candidates with official pages is validated, stored beside the archive and shown — never a decision', async t => {
  const project = scratchProject(t);
  await project.tick();
  const candidate = project.proposalFor(SCHOLARSHIP), stateBefore = readFileSync(join(project.root, 'state.json'));
  const record = {officialStatus:'open', eligibility:'conditional', verification:'verified', discrepancies:['수집 기간이 공식 공고와 다릅니다.'], officialUrls:['https://www.kosaf.go.kr/ko/notice.do?mode=view&seqNo=1'],
    evidence:[{url:'https://www.kosaf.go.kr/ko/notice.do?mode=view&seqNo=1', quote:'신청 기간: 2026. 11. 24. ~ 2027. 1. 7.', fetchedAt:'2026-12-05'}], suggestion:'publish-after-fix',
    officialWindow:{label:'2027년 1학기 1차', from:'2026-11-24', to:'2027-01-07'}, eligibilityNote:'소득 구간 조건', next:'진행 중'};
  const file = records => ({schemaVersion:1, checkedAt:'2026-12-05', method:'fixture', records});
  const state = project.state();
  assert.throws(() => importPrecheck(project.root, state, file({[candidate.id]:record}), {}), /needs --by/);
  assert.throws(() => importPrecheck(project.root, state, file({'00000000-0000-4000-8000-000000000000':record}), {by:'대조 담당'}), /not an undecided candidate/);
  for (const [bad, pattern] of [[{officialStatus:'maybe'}, /officialStatus/], [{eligibility:'all'}, /eligibility/], [{officialUrls:['javascript:alert(1)']}, /web addresses/], [{officialUrls:[]}, /web addresses/], [{evidence:[]}, /evidence/],
    [{evidence:[{url:'https://a.example/', quote:'', fetchedAt:'x'}]}, /evidence/], [{suggestion:'approve'}, /suggestion/], [{discrepancies:'none'}, /discrepancies/]]) {
    assert.throws(() => importPrecheck(project.root, state, file({[candidate.id]:{...record, ...bad}}), {by:'대조 담당'}), pattern, JSON.stringify(bad));
  }
  assert.equal(existsSync(join(project.root, 'precheck.json')), false, 'a file with an invalid record stores nothing');

  const imported = importPrecheck(project.root, state, file({[candidate.id]:record}), {by:'대조 담당', now:project.now()});
  assert.deepEqual(imported, {imported:1, pendingWithout:project.pending().length - 1, checkedAt:'2026-12-05'});
  assert.deepEqual(readFileSync(join(project.root, 'state.json')), stateBefore, 'the archive state is not touched');
  assert.equal(readPrecheck(project.root).by, '대조 담당');

  const later = new Date(Date.parse(candidate.fields.deadline) + 2 * 86_400_000).toISOString();
  const view = overview({root:project.root, storeRoot:scratch(t), registryEnvironment:'fixture', now:later});
  const row = view.review.pending.find(item => item.id === candidate.id);
  assert.deepEqual([row.lane, row.precheck.officialStatusLabel, row.precheck.eligibilityLabel, row.precheck.discrepancies, row.precheck.suggestion],
    ['open', '공식 자료상 모집 중', '조건부 대상', 1, 'publish-after-fix'], 'the official page says open although the collected deadline has passed');
  assert.deepEqual(view.review.precheck, {importedAt:project.now(), by:'대조 담당', checkedAt:'2026-12-05', records:1});
  const detail = candidateDetail(candidate.id, {root:project.root, now:later});
  assert.deepEqual([detail.lane, detail.precheckRecord.evidence[0].quote, detail.decision], ['open', record.evidence[0].quote, null]);
  assert.equal(project.pending().some(item => item.id === candidate.id), true, 'still undecided');

  // Once a candidate is decided, a new import can no longer attach a record to it.
  await project.review(candidate.id);
  assert.throws(() => importPrecheck(project.root, project.state(), file({[candidate.id]:record}), {by:'대조 담당'}), /not an undecided candidate/);
});

test('7 closed programs: approving one keeps it as history — published, but not in the default recommendation', async t => {
  const project = scratchProject(t);
  await project.tick();
  const candidate = project.proposalFor(SCHOLARSHIP);
  await project.review(candidate.id);
  project.advance(60);
  assert.equal((await project.tick()).publication.status, 'published');
  const catalog = project.file('data/catalog.json'), program = catalog.programs.find(item => item.title === SCHOLARSHIP);
  const profile = {schoolId:'jbnu', enrollment:'enrolled', year:'2', major:'cs', interests:['aid']};
  const titles = options => recommend(catalog, {profile, destination:'새빛', ...options}).map(item => item.program?.title ?? item.title);
  const open = new Date(project.now()), closed = new Date(Date.parse(program.deadline.length === 10 ? program.deadline + 'T23:59:59+09:00' : program.deadline) + 60_000);
  assert.equal(titles({now:open}).includes(SCHOLARSHIP), true, 'while it is open it is recommended');
  assert.equal(titles({now:closed}).includes(SCHOLARSHIP), false, 'after the deadline the same published program is left out by default');
  assert.equal(titles({now:closed, includeClosed:true}).includes(SCHOLARSHIP), true, 'and is still there for a student who asks for closed programs');
  assert.equal(catalog.programs.some(item => item.title === SCHOLARSHIP && !item.retired), true, 'the record itself is kept');
});

// ================================================================ 8. Sources: terms and priority
test('8 sources: all 162 have a priority and a next step; only licence-confirmed sources are active; a priority grants nothing', () => {
  const config = JSON.parse(readFileSync(join(repo, 'data/pipeline/sources.json'), 'utf8')), registry = loadRegistry(config);
  const summary = registrySummary(registry);
  assert.deepEqual([summary.total, summary.active, summary.byStatus], [162, 4, {allowed:4, 'needs-review':158, suspended:0}]);
  assert.deepEqual(summary.byPriority, {1:4, 2:21, 3:10, 4:26, 5:101});
  assert.equal(Object.values(summary.byPriority).reduce((sum, count) => sum + count, 0), 162);
  for (const source of registry.sources) {
    const view = describeSource(source);
    assert(Object.hasOwn(PRIORITIES, view.priority) && view.priorityLabel && view.nextStep && view.terms && view.scope, source.id);
    // Priority 1 is exactly "collected today"; every other source is not requested, whatever its priority.
    assert.equal(view.priority === 1, source.status === 'allowed' && source.permission.confirmed, source.id);
    if (view.priority !== 1) assert.match(view.scope, /^수집하지 않음/, source.id);
    if (/jbnu\.ac\.kr$/.test(new URL(source.url).hostname)) assert.equal(source.status, 'needs-review', source.id + ' stays withheld');
  }
  assert.deepEqual(registry.sources.filter(source => source.priority === 1).map(source => new URL(source.url).hostname), ['www.data.go.kr', 'www.data.go.kr', 'www.data.go.kr', 'www.youthcenter.go.kr']);
  assert(registry.sources.filter(source => source.priority === 2).every(source => source.programIds.length > 0), 'second priority: pages behind programs that are being served');
  // Setting a priority by hand reorders the list and changes nothing else.
  const raised = structuredClone(config);
  raised.sources.find(source => source.id === 'dept-business').priority = 2;
  const again = loadRegistry(raised).sources.find(source => source.id === 'dept-business');
  assert.deepEqual([again.priority, again.status, again.permission.confirmed, priorityOf({...again, priority:undefined})], [2, 'needs-review', false, 5]);
  raised.sources[0].priority = 9;
  assert.throws(() => loadRegistry(raised), /priority/);

  // The study-abroad dataset: who provides it, what it covers, and what it cannot tell.
  const abroad = describeSource(registry.sources.find(source => source.id === 'kosaf-study-abroad-csv')).dataset;
  assert.deepEqual([abroad.id, abroad.publisher, abroad.department, abroad.checkedAt], ['15145372', '한국장학재단', '장학사업점검부', '2026-12-05']);
  assert.match(abroad.coverage, /한국장학재단이 수집해 제공/);
  assert.match(abroad.limits, /모집 기간 열과 기준 연도가 없습니다/);
  assert.equal(config.policies['https://www.data.go.kr'].recheckedAt, '2026-12-05');
});

// ================================================================ 9. Production and the contest demo stay apart
test('9 separation: nothing that builds or runs the operating service refers to the contest demo, and the image leaves it out', () => {
  const read = path => readFileSync(join(repo, path), 'utf8');
  const deployment = ['deploy/Dockerfile', 'deploy/compose.yaml', 'deploy/Caddyfile', 'deploy/stepnav.env.example', 'deploy/systemd/stepnav-ops.service', 'deploy/systemd/stepnav-web.service', 'scripts/ops.mjs', 'scripts/workspace.mjs'];
  for (const path of deployment) {
    const text = read(path).split('\n').filter(line => !/^\s*(#|\/\/)/.test(line)).join('\n');
    assert.equal(/vercel|step-nav\.vercel\.app|tmp\/|github-submission|synthetic|judging/i.test(text), false, path + ' does not touch the demo');
  }
  const ignore = read('.dockerignore').split('\n').filter(line => line && !line.startsWith('#'));
  assert.equal(ignore[0], '*', 'the image starts from nothing and lists what goes in');
  const allowed = ignore.filter(line => line.startsWith('!')).map(line => line.slice(1));
  assert.deepEqual(allowed.sort(), ['admin', 'app.js', 'data', 'favicon.svg', 'index.html', 'lib', 'package-lock.json', 'package.json', 'pipeline', 'scripts', 'style.css']);
  for (const kept of ['tmp', 'release', 'submission', 'tests', '.run', 'docs', 'backend', 'node_modules']) assert.equal(allowed.includes(kept), false, kept + ' is not in the image');
  assert.match(read('deploy/compose.yaml'), /stepnav-data:\/srv\/stepnav:ro/, 'the student service mounts the data read-only');
  assert.match(read('deploy/compose.yaml'), /127\.0\.0\.1:\$\{STEPNAV_ADMIN_PORT:-8090\}:8090/, 'the console port is published on the loopback address only');
  assert.match(read('.gitignore'), /^deploy\/stepnav\.env$/m);
});
