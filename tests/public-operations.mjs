// Recovery and operating records of the pipeline, on fictional data only (no operating data, no network).
//   8  backup → damage → restore, run as a drill on a temporary staging project
//   4  the catalog store: a fault before the pointer moves leaves the last good version live
//   9  the minimum operating records: one scheduler line per tick that names failing sources, one ops line per event,
//      a health answer that says nothing an outsider could use, and no token or key in any of them
// Servers listen on 127.0.0.1 inside 8200–8299 only; the global fetch refuses every other address.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {CHANGELOG_SCHEMA_VERSION} from '../lib/changelog.js';
import {createBackup, restoreBackup, verifyBackup} from '../pipeline/backup.mjs';
import {failedSources, tickOnce} from '../pipeline/ops.mjs';
import {startOperations} from '../pipeline/ops-server.mjs';
import {readOriginal} from '../pipeline/state.mjs';
import {activate, readPointer, storeBinding, storeHistory} from '../pipeline/store.mjs';
import {buildEntry} from '../scripts/catalog-changelog.mjs';
import {catalogVersion} from '../scripts/catalog-version.mjs';
import {gzip, tar, untar} from '../scripts/tar.mjs';
import {PROJECT, repo} from './fixtures/pipeline/harness.mjs';
import {syntheticProject} from './fixtures/pipeline/synthetic-project.mjs';

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (new URL(String(url)).hostname === '127.0.0.1') return realFetch(url, init);
  throw Error('a test tried to reach the network: ' + url);
};
test.after(() => { globalThis.fetch = realFetch; });

const SCHOLARSHIP = '새빛 생활비 장학금', COUNSELING = '겨울방학 개인 심리상담';
const KEPT = ['data/catalog.json', 'data/catalog-changelog.json', 'data/pipeline/reviewed.json', '.run/welfare/state.json'];
const scratch = t => { const dir = mkdtempSync(join(tmpdir(), 'stepnav-ops-')); t.after(() => rmSync(dir, {recursive:true, force:true})); return dir; };
const lines = path => readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line));

// ================================================================ 8. Backup and restore drill
test('8 recovery drill: a verified backup brings a damaged working copy back byte for byte, and the pipeline carries on from it', async t => {
  const project = syntheticProject(t);
  const where = {archive:project.root, storeRoot:project.path('.run/published'), opsDir:project.path('.run/ops'), dataDir:project.path('data')};
  await project.tick();
  await project.review(project.proposalFor(SCHOLARSHIP).id);
  project.advance(5);
  const v1 = (await project.publish()).dataVersion;
  const good = Object.fromEntries(KEPT.map(path => [path, project.bytes(path)]));

  // 1. Back up and check the file before anything goes wrong.
  const made = await createBackup({...where, out:project.path('.run/backups'), now:project.now(), appVersion:'drill'});
  const check = verifyBackup(made.path);
  assert.deepEqual([check.ok, check.dataVersion, check.decisions, check.pending], [true, v1, 1, 3]);
  assert.equal(existsSync(join(project.root, 'lock')), false, 'the lock taken for the backup is released');

  // 2. Damage: a half-written catalog, an empty archive state, the archived originals gone.
  writeFileSync(project.path('data/catalog.json'), '{"programs":[');
  writeFileSync(join(project.root, 'state.json'), '');
  rmSync(join(project.root, 'originals'), {recursive:true});
  await assert.rejects(project.tick(), SyntaxError, 'the pipeline refuses to run on a damaged archive instead of starting a new one');
  assert.equal(existsSync(join(project.root, 'lock')), false, 'a run that failed to start leaves no lock behind');

  // 3. A damaged backup is refused before anything in the working copy is touched.
  const bytes = readFileSync(made.path), truncated = join(scratch(t), 'truncated.tar.gz'), tampered = join(scratch(t), 'tampered.tar.gz');
  writeFileSync(truncated, bytes.subarray(0, Math.floor(bytes.length / 2)));
  writeFileSync(tampered, gzip(tar(untar(bytes).map(entry => entry.name === 'archive/state.json' ? {...entry, data:Buffer.from(entry.data.toString().replace(SCHOLARSHIP, '바꾼 이름'))} : entry))));
  assert.throws(() => restoreBackup(truncated, {...where, force:true}));
  assert.throws(() => restoreBackup(tampered, {...where, force:true}), /did not verify[\s\S]*changed: archive\/state\.json/);
  assert.equal(readFileSync(project.path('data/catalog.json'), 'utf8'), '{"programs":[', 'a refused restore changed nothing');
  assert.equal(readdirSync(project.dir, {recursive:true}).some(name => String(name).includes('.replaced-')), false);

  // 4. Restore. Without --force an environment that has data is never overwritten; with it, what is there is moved aside.
  assert.throws(() => restoreBackup(made.path, where), /already has operating data/);
  const restored = restoreBackup(made.path, {...where, force:true, now:'2026-12-05T00:00:00.000Z'});
  assert.deepEqual([restored.dataVersion, restored.movedAside.map(path => path.slice(project.dir.length))], [v1, ['/.run/welfare.replaced-20261205T000000Z']]);
  for (const path of KEPT) assert(project.bytes(path).equals(good[path]), path + ' is byte-identical to the backup');
  assert.equal(readFileSync(project.path('data/.replaced-20261205T000000Z/catalog.json'), 'utf8'), '{"programs":[', 'the damaged file is kept aside, not deleted');
  for (const observation of project.state().observations) assert.doesNotThrow(() => readOriginal(project.root, observation.rawHash), 'every archived original is back and matches its hash');

  // 5. The pipeline carries on: the same notices are "unchanged", a new approval publishes, and a rollback still reaches v1.
  project.advance(60);
  const run = await project.tick();
  assert.deepEqual([run.status, run.drafts, run.unchanged], ['success', 0, 4]);
  await project.review(project.proposalFor(COUNSELING).id);
  project.advance(5);
  const v2 = await project.publish();
  assert.deepEqual([v2.status, v2.previousVersion], ['published', v1]);
  project.advance(5);
  assert.deepEqual(await project.rollback(v1, {note:'복구 연습 후 되돌림'}), {target:v1, dataVersion:v1, exact:true, revoked:1, restored:0});
  assert(project.bytes('data/catalog.json').equals(good['data/catalog.json']));
});

// ================================================================ 4. The store the service reads
/** An operating-shaped catalog made from the fictional one: ids renamed, no dependency cycle (the contract forbids one). */
function operatingShaped(mutate = () => {}) {
  const catalog = JSON.parse(readFileSync(join(repo, 'tests/fixtures/synthetic-catalog.json'), 'utf8').replaceAll('synthetic-', 'demo-'));
  catalog.dataset = 'operational';
  catalog.programs = catalog.programs.filter(program => !program.id.startsWith('demo-loop'));
  catalog.relations = catalog.relations.filter(relation => !relation.id.startsWith('demo-loop'));
  for (const item of [...catalog.programs, ...catalog.relations]) delete item.synthetic;
  mutate(catalog);
  catalog.dataVersion = catalogVersion(catalog);
  return catalog;
}
const historyFor = (previous, catalog, at) => ({schemaVersion:CHANGELOG_SCHEMA_VERSION,
  entries:[...(previous?.entries ?? []), buildEntry(previous?.catalog ?? null, catalog, {basis:'테스트 발행', recordedAt:at.slice(0, 10), publishedAt:at})]});

test('4 store: a fault before the pointer moves keeps the last good version live; a version file is never replaced by other content', async t => {
  const root = scratch(t), binding = storeBinding(root);
  const v1 = operatingShaped(), h1 = historyFor(null, v1, '2026-12-04T00:00:00.000Z');
  assert.equal(activate(root, v1, h1, {trigger:'publish', by:'테스트', now:'2026-12-04T00:00:00.000Z'}).status, 'activated');
  const v2 = operatingShaped(catalog => { catalog.programs[0].title = '바뀐 제도명'; });
  const h2 = historyFor({...h1, catalog:v1}, v2, '2026-12-05T00:00:00.000Z');

  assert.throws(() => activate(root, v2, h2, {now:'2026-12-05T00:00:00.000Z', hooks:{beforeSwitch() { throw Error('disk full'); }}}), /disk full/);
  assert.equal(readPointer(root).dataVersion, v1.dataVersion, 'the service still reads v1');
  assert.equal(JSON.parse(await binding.get('current')).dataVersion, v1.dataVersion);
  assert.equal(storeHistory(root).length, 1, 'a switch that did not happen is not in the activation history');

  // Nothing that fails the contract can go live: a catalog whose content no longer matches its version, a test catalog.
  assert.throws(() => activate(root, {...v2, dataVersion:v1.dataVersion}, h2), /does not match its data version|does not end at this catalog version/);
  assert.throws(() => activate(root, JSON.parse(readFileSync(join(repo, 'tests/fixtures/synthetic-catalog.json'), 'utf8')), h1), /dataset\.synthetic|Only the operational catalog/);
  // A stored version is its content: other bytes under the same name mean tampering, and the switch is refused.
  writeFileSync(join(root, 'catalog', v1.dataVersion + '.json'), '{}');
  writeFileSync(join(root, 'current.json'), JSON.stringify({...readPointer(root), dataVersion:'2026-01-01.000000000000'}));
  assert.throws(() => activate(root, v1, h1), /different content under version/);
  // The read side answers only the three key shapes, and a public reader reads nothing from an internal store.
  assert.equal(await binding.get('../state'), null);
  assert.equal(await binding.get('catalog/../../etc/passwd'), null);
  assert.equal(await storeBinding(root, {edition:'public'}).get('current'), null);
});

// ================================================================ 9. Minimum operating records
test('9 logs: each tick leaves one line naming the sources that failed, by id and category only', async t => {
  const project = syntheticProject(t);
  const collector = project.collector();
  const tick = () => tickOnce({root:project.root, collector, now:project.now, registryEnvironment:'staging', force:true});
  await tick();
  project.site.set(PROJECT, {status:503});
  project.advance(60);
  const summary = await tick();
  // 503 is an access restriction: the host is left alone for the rest of the run, so the four detail pages found on
  // the listing are not requested either. They are counted under one entry, not listed by address.
  const expected = [{source:'fixture-project-notice', code:'http', status:503}, {source:'discovered-details', code:'access', count:4}];
  assert.deepEqual(failedSources(summary), expected);
  const [first, second] = lines(join(project.root, 'scheduler.log'));
  assert.deepEqual([first.status, first.failures, first.failedSources, first.newCandidates], ['success', 0, undefined, 4]);
  assert.deepEqual([second.status, second.failedSources], ['partial', expected]);
  const text = readFileSync(join(project.root, 'scheduler.log'), 'utf8');
  assert.equal(/https?:|unavailable|<html/i.test(text), false, 'no address, response body or page text in the log');
});

test('9 logs: the console process records start, ticks and stop; health and logs carry no token', async t => {
  const project = syntheticProject(t);
  const opsDir = project.path('.run/ops');
  const ops = await startOperations({environment:'staging', registryEnvironment:'staging', service:false, scheduler:false, adminPort:8241,
    archive:project.root, opsDir, collector:project.collector(), now:project.now, publicRoot:null});
  let stopped = false;
  t.after(async () => { if (!stopped) await ops.stop(); });
  assert.equal(ops.adminUrl, 'http://127.0.0.1:8241');
  assert.match(ops.token, /^[0-9a-f]{64}$/);

  project.site.set(PROJECT, {error:'ECONNRESET'});
  const summary = await ops.tickNow({trigger:'manual', force:true});
  assert.equal(summary.status, 'partial');
  const health = await (await fetch('http://127.0.0.1:8241/healthz', {headers:{Host:'127.0.0.1:8241'}})).json();
  assert.deepEqual(Object.keys(health).sort(), ['lastTickAt', 'ok', 'scheduler', 'startedAt', 'ticks']);
  assert.deepEqual([health.ok, health.scheduler, health.ticks], [true, 'off', 1]);
  // Without the token the API answers nothing.
  assert.equal((await fetch('http://127.0.0.1:8241/api/overview')).status, 401);
  await ops.stop();
  stopped = true;

  const events = lines(join(opsDir, 'ops.log'));
  assert.deepEqual(events.map(event => event.event), ['start', 'tick', 'stop']);
  const tickEvent = events[1];
  assert.deepEqual([tickEvent.trigger, tickEvent.status, tickEvent.failures, tickEvent.newCandidates], ['manual', 'partial', 1, 3]);
  const written = ['ops.log', 'status.json'].map(name => readFileSync(join(opsDir, name), 'utf8')).join('\n') + readFileSync(join(project.root, 'scheduler.log'), 'utf8');
  assert.equal(written.includes(ops.token), false, 'the start token is only in its own file');
  assert.equal(readFileSync(join(opsDir, 'admin-token'), 'utf8').trim(), ops.token);
});


test('staging restarts with an abandoned lock and keeps the management API private', async t=>{
  const project=syntheticProject(t);
  const opsDir=project.path('.run/ops');
  const lock=join(project.root,'lock');
  mkdirSync(lock,{recursive:true});
  writeFileSync(join(lock,'pid'),String(process.pid));
  const options={environment:'staging',registryEnvironment:'staging',service:false,scheduler:false,adminPort:8242,
    archive:project.root,opsDir,collector:project.collector(),now:project.now,publicRoot:null};
  for(let run=0;run<2;run++){
    const consoleServer=await startOperations(options);
    try{
      assert.equal(existsSync(lock),false);
      assert.equal((await fetch(consoleServer.adminUrl+'/api/overview')).status,401);
      const tick=await consoleServer.tickNow({trigger:'manual',force:true});
      assert.equal(tick.status,'success');
      assert.equal(project.state().runs.length,run+1);
    }finally{await consoleServer.stop();}
  }
  assert.equal(lines(join(opsDir,'ops.log')).filter(r=>r.event==='lock-cleared').length,1);
});

test('systemd services separate production paths, startup and read-only restrictions',()=>{
  for(const role of ['web','ops']){
    const unit=readFileSync('deploy/systemd/stepnav-'+role+'.service','utf8');
    assert.ok(!unit.includes('\\n'));
    assert.match(unit,/^ExecStart=.*--host 127\.0\.0\.1 --role /m);
    assert.match(unit,/^ProtectSystem=strict$/m);
    if(role==='web'){
      assert.match(unit,/^ReadOnlyPaths=\/srv\/stepnav$/m);
      assert.match(unit,/^InaccessiblePaths=.*directory\.json$/m);
      assert.doesNotMatch(unit,/^EnvironmentFile=/m);
    }else{
      assert.match(unit,/^EnvironmentFile=\/etc\/stepnav\/ops\.env$/m);
      assert.match(unit,/^ReadWritePaths=\/srv\/stepnav$/m);
      assert.match(unit,/^ExecStartPre=\/usr\/bin\/node .*workspace\.mjs$/m);
    }
  }
});

import {prepareWorkspace} from '../scripts/workspace.mjs';
import {probe,transition} from '../scripts/monitor.mjs';

test('missing operating inputs do not partially populate a host',t=>{
  const seed=scratch(t),dir=scratch(t);
  mkdirSync(join(seed,'data/pipeline'),{recursive:true});
  writeFileSync(join(seed,'data/pipeline/sources.json'),'{}');
  assert.throws(()=>prepareWorkspace({seed,dir}),/catalog.json.*catalog-changelog.json.*reviewed.json/);
  assert.deepEqual(readdirSync(dir),[]);
});

test('local monitor reports outages, stale workers and recovery without echoing bodies',async()=>{
  const check=(data,kind='directory')=>probe(kind,18720,async(url,init)=>{
    assert.equal(new URL(url).hostname,'127.0.0.1');
    assert.equal(init.redirect,'error');
    return Response.json(data);
  });
  const ok={status:'ok',state:'ready',scheduler:'due'};
  assert.equal(await check(ok),'ok');
  assert.equal(await check({...ok,scheduler:'unknown'}),'scheduler-unconfirmed');
  assert.equal(await check({ok:true},'ops'),'ok');
  assert.equal(await check(ok,'web'),'wrong-edition');
  const web={...ok,service:'stepnav',environment:'production',dataset:'operational',programs:1,storage:'catalog-store'};
  assert.equal(await check(web,'web'),'ok');
  assert.equal(await check({...web,catalogStoreError:'private'},'web'),'store-unavailable');
  const status=await probe('directory',18720,async()=>{throw Error('private');});
  assert.equal(status,'unreachable');
  assert.doesNotMatch(JSON.stringify(transition('directory','ok',status)),/private/);
  assert.equal(transition('directory',status,status),null);
  assert.equal(transition('directory',status,'ok').event,'recovery');
});
