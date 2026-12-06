// Phase 11 — Pilot Launch preparation. The published catalog has two editions: the internal one (everything approved,
// for the operating team) and the public one (only programs whose source has a confirmed permission for external use).
// These tests cover the permission decision, the derived edition, the two stores, the public bundle, the service that
// may be opened on a network address, and the deployment files. No test reaches the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import http from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {assertCatalog} from '../lib/catalog.js';
import {assertChangelog} from '../lib/changelog.js';
import {PUBLIC_BASIS, bundledPublicEdition, editionReport, externalUseFor, publicEdition} from '../pipeline/editions.mjs';
import {startOperations} from '../pipeline/ops-server.mjs';
import {activate, assertPublishable, readPointer, storeBinding, storeHistory, syncStore} from '../pipeline/store.mjs';
import {catalogVersion} from '../scripts/catalog-version.mjs';
import {repo} from './fixtures/pipeline/harness.mjs';

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (new URL(String(url)).hostname === '127.0.0.1') return realFetch(url, init);
  throw Error('a test tried to reach the network: ' + url);
};
test.after(() => { globalThis.fetch = realFetch; });

const json = path => JSON.parse(readFileSync(join(repo, path), 'utf8'));
const scratch = t => { const dir = mkdtempSync(join(tmpdir(), 'stepnav-p11-')); t.after(() => rmSync(dir, {recursive:true, force:true})); return dir; };
const get = url => new Promise((resolve, reject) => http.get(url, res => {
  const chunks = [];
  res.on('data', chunk => chunks.push(chunk));
  res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let value = null; try { value = JSON.parse(text); } catch {} resolve({status:res.statusCode, text, json:value}); });
}).on('error', reject));
const catalog = json('data/catalog.json'), registry = json('data/pipeline/sources.json'), policies = registry.policies;
const PORTAL = 'https://www.data.go.kr', LIBRARY = 'https://dl.jbnu.ac.kr';
const confirmed = {status:'confirmed', basis:'서면 승낙(시험용 기록)', reviewedBy:'tester', reviewedAt:'2026-12-05'};
const sourcesIn = (path, extra = {}) => ({catalogPath:join(repo, 'data/catalog.json'), changelogPath:join(repo, 'data/catalog-changelog.json'), registryPath:path, ...extra});

// ================================================================ 1. The permission decision
test('1 permission: external use is confirmed only by a complete record for the exact origin', () => {
  const portal = externalUseFor(policies, PORTAL + '/data/15028252/fileData.do');
  assert.deepEqual([portal.confirmed, portal.origin, portal.reason], [true, PORTAL, null]);
  assert.match(portal.basis, /이용허락범위 제한 없음/);

  // The university's pages: its guideline asks for prior consent, and none is recorded.
  for (const url of ['https://www.jbnu.ac.kr/web/academic/scholarship/sub02.do', LIBRARY + '/webcontent/info/85', 'https://swuniv.jbnu.ac.kr/main/jbnusw']) {
    const use = externalUseFor(policies, url);
    assert.equal(use.confirmed, false, url);
    assert.match(use.reason, /사전 승낙/);
  }
  // No record at all, a record that says nothing about external use, and a malformed address are all withheld.
  assert.match(externalUseFor(policies, 'https://www.kosaf.go.kr/ko/notice.do').reason, /검토 기록이 없습니다/);
  assert.equal(externalUseFor({'https://a.example': {allowPublicCollection:true}}, 'https://a.example/x').confirmed, false, 'permission to collect is not permission to provide');
  assert.equal(externalUseFor(policies, 'not a url').confirmed, false);
  // An incomplete confirmation is not a confirmation.
  for (const missing of ['basis', 'reviewedBy', 'reviewedAt']) {
    const record = {...confirmed}; delete record[missing];
    const use = externalUseFor({'https://a.example': {externalUse:record}}, 'https://a.example/x');
    assert.deepEqual([use.confirmed, /불완전/.test(use.reason)], [false, true], missing);
  }
  // The university-wide record can never grant it: a permission is recorded for one exact origin.
  const wide = {'https://*.jbnu.ac.kr': {externalUse:confirmed}};
  assert.equal(externalUseFor(wide, LIBRARY + '/webcontent/info/85').confirmed, false);
  assert.equal(externalUseFor({...wide, [LIBRARY]: {externalUse:confirmed}}, LIBRARY + '/webcontent/info/85').confirmed, true);
});

// ================================================================ 2. The public edition of the real catalog
test('2 edition: the public edition of the published catalog holds only permission-confirmed programs and names no other', () => {
  const before = JSON.stringify(catalog);
  const edition = publicEdition(catalog, policies);
  assert.equal(JSON.stringify(catalog), before, 'the internal catalog is not changed');
  assert.equal(edition.included.length + edition.withheld.length, catalog.programs.length, 'every program is in exactly one edition');
  assert(edition.included.length >= 1 && edition.included.every(item => item.origin === PORTAL));
  assert(edition.withheld.length >= 1 && edition.withheld.every(item => /jbnu\.ac\.kr$/.test(new URL(item.origin).hostname) && item.reason));
  assert.deepEqual(edition.catalog.programs.map(program => program.id), edition.included.map(item => item.id));

  // It is a valid, publishable catalog of its own: contract, operational, version = hash of its content.
  assertCatalog(edition.catalog);
  assert.equal(catalogVersion(edition.catalog), edition.catalog.dataVersion);
  assert.notEqual(edition.catalog.dataVersion, catalog.dataVersion);
  assert.equal(edition.sourceVersion, catalog.dataVersion);

  // No withheld program — its id as a program, its title, its source — is anywhere in what would be provided.
  const text = JSON.stringify({programs:edition.catalog.programs, relations:edition.catalog.relations});
  for (const program of catalog.programs.filter(item => edition.withheld.some(held => held.id === item.id))) {
    assert.equal(text.includes(`"id":"${program.id}"`), false, program.id);
    assert.equal(text.includes(program.title), false, program.title);
    assert.equal(text.includes(program.source), false, program.source);
  }
  // A relation stays only when every program it names stays and its own source is confirmed.
  const kept = new Set(edition.included.map(item => item.id));
  for (const relation of edition.catalog.relations) {
    assert([relation.program, relation.from, relation.to, ...(relation.programs ?? [])].filter(Boolean).every(id => kept.has(id)));
    assert.equal(externalUseFor(policies, relation.source).confirmed, true);
  }
  assert.equal(edition.relations.included + edition.relations.withheld, catalog.relations.length);

  // The bundled history is computed for this edition; the internal history (which names withheld programs) is not copied.
  const bundle = bundledPublicEdition(catalog, policies);
  assertPublishable(bundle.catalog, bundle.changelog);
  assert.deepEqual([bundle.changelog.entries.length, bundle.changelog.entries[0].basis, bundle.changelog.entries[0].publishedAt], [1, PUBLIC_BASIS.first, undefined]);
  assert.deepEqual(bundle.changelog.entries[0].changes.added.map(item => item.id), edition.included.map(item => item.id));
  assert.equal(JSON.stringify(bundle), JSON.stringify(bundledPublicEdition(catalog, policies)), 'no clock in it: the same sources give the same bundle');

  const report = editionReport(catalog, policies);
  assert.deepEqual([report.programs, report.public.length, report.internalOnly.length, report.publicVersion], [catalog.programs.length, edition.included.length, edition.withheld.length, edition.catalog.dataVersion]);
});

test('2 edition: a recorded consent moves that origin\'s programs into the public edition; nothing can be marked public by hand', () => {
  const library = catalog.programs.filter(program => new URL(program.source).origin === LIBRARY).map(program => program.id);
  assert(library.length >= 1);
  const base = publicEdition(catalog, policies);
  const granted = publicEdition(catalog, {...policies, [LIBRARY]: {policyUrl:'https://www.jbnu.ac.kr/web/info/09.do', externalUse:confirmed}});
  assert.deepEqual(granted.included.map(item => item.id).sort(), [...base.included.map(item => item.id), ...library].sort());
  // A flag on the program itself changes nothing: the decision is derived from the permission records only.
  const marked = {...catalog, programs:catalog.programs.map(program => ({...program, public:true, externalUse:confirmed}))};
  marked.dataVersion = catalogVersion(marked);
  assert.deepEqual(publicEdition(marked, policies).included.map(item => item.id), base.included.map(item => item.id));
  // Nothing may be provided: there is no public edition, and a build says so instead of bundling the full catalog.
  const none = publicEdition(catalog, {});
  assert.deepEqual([none.catalog, none.included.length, none.withheld.length], [null, 0, catalog.programs.length]);
  assert.throws(() => bundledPublicEdition(catalog, {}), /no public edition to build/);
});

// ================================================================ 3. Two stores
test('3 stores: the public store is derived with the internal one, marked as public, and never shares a folder with it', t => {
  const internal = scratch(t), open = scratch(t);
  const first = syncStore({root:internal, publicRoot:open, ...sourcesIn(join(repo, 'data/pipeline/sources.json')), now:'2026-12-05T03:00:00.000Z'});
  const expected = publicEdition(catalog, policies);
  assert.deepEqual([first.status, first.dataVersion, first.public.status, first.public.dataVersion], ['activated', catalog.dataVersion, 'activated', expected.catalog.dataVersion]);
  assert.deepEqual([first.public.programs, first.public.withheld, first.public.sourceVersion], [expected.included.length, expected.withheld.length, catalog.dataVersion]);
  assert.deepEqual([readPointer(internal).edition, readPointer(open).edition, readPointer(open).sourceVersion], [undefined, 'public', catalog.dataVersion]);
  const stored = JSON.parse(readFileSync(join(open, 'catalog', expected.catalog.dataVersion + '.json'), 'utf8'));
  assert.deepEqual(stored.programs.map(program => program.id), expected.included.map(item => item.id));
  const history = JSON.parse(readFileSync(join(open, 'changelog', expected.catalog.dataVersion + '.json'), 'utf8'));
  assertPublishable(stored, history);
  assert.equal(history.entries.at(-1).basis, PUBLIC_BASIS.first);
  for (const held of expected.withheld) assert.equal(readFileSync(join(open, 'changelog', expected.catalog.dataVersion + '.json'), 'utf8').includes(held.title), false, held.title);

  // Idempotent, like the internal store.
  const again = syncStore({root:internal, publicRoot:open, ...sourcesIn(join(repo, 'data/pipeline/sources.json'))});
  assert.deepEqual([again.status, again.public.status, storeHistory(open).length], ['unchanged', 'unchanged', 1]);

  // A reader of the public edition gets nothing from a store that is not marked public.
  return (async () => {
    assert.equal(JSON.parse(await storeBinding(open, {edition:'public'}).get('current')).dataVersion, expected.catalog.dataVersion);
    assert.equal(await storeBinding(internal, {edition:'public'}).get('current'), null);
    assert.equal(await storeBinding(internal, {edition:'public'}).get('catalog/' + catalog.dataVersion), null);
    assert.equal(await storeBinding(scratch(t), {edition:'public'}).get('current'), null, 'an empty folder too');
    assert.equal(JSON.parse(await storeBinding(internal).get('current')).dataVersion, catalog.dataVersion, 'the internal reader is unchanged');

    // A store never changes edition, in either direction, and the two cannot be one folder.
    assert.throws(() => activate(open, catalog, json('data/catalog-changelog.json')), /holds the public edition/);
    const swapped = syncStore({root:scratch(t), publicRoot:internal, ...sourcesIn(join(repo, 'data/pipeline/sources.json'))});
    assert.deepEqual([swapped.public.status, /internal edition/.test(swapped.public.error)], ['failed', true]);
    const same = scratch(t);
    const one = syncStore({root:same, publicRoot:same, ...sourcesIn(join(repo, 'data/pipeline/sources.json'))});
    assert.deepEqual([one.status, one.public.status, readPointer(same).edition], ['activated', 'failed', undefined]);
  })();
});

test('3 stores: a changed permission record changes the public edition only, and is recorded as that', t => {
  const dir = scratch(t), internal = scratch(t), open = scratch(t), path = join(dir, 'sources.json');
  const write = extra => { const copy = structuredClone(registry); Object.assign(copy.policies, extra); return (import('node:fs').then(fs => fs.writeFileSync(path, JSON.stringify(copy)))); };
  return (async () => {
    await write({});
    const base = syncStore({root:internal, publicRoot:open, ...sourcesIn(path), now:'2026-12-05T03:00:00.000Z'});
    // Consent for the library's pages is recorded: its programs join the public edition; the internal store does not move.
    await write({[LIBRARY]: {policyUrl:'https://www.jbnu.ac.kr/web/info/09.do', externalUse:confirmed}});
    const granted = syncStore({root:internal, publicRoot:open, ...sourcesIn(path), now:'2026-12-06T03:00:00.000Z'});
    assert.deepEqual([granted.status, granted.public.status], ['unchanged', 'activated']);
    assert(granted.public.programs > base.public.programs);
    const log = JSON.parse(readFileSync(join(open, 'changelog', granted.public.dataVersion + '.json'), 'utf8'));
    assertChangelog(log);
    assert.deepEqual([log.entries.length, log.entries.at(-1).basis, log.entries.at(-1).previousVersion], [2, PUBLIC_BASIS.rights, base.public.dataVersion]);
    // The consent is withdrawn: the programs leave again (recorded as removed), still without touching the internal store.
    await write({});
    const withdrawn = syncStore({root:internal, publicRoot:open, ...sourcesIn(path), now:'2026-12-07T03:00:00.000Z'});
    assert.deepEqual([withdrawn.status, withdrawn.public.status, withdrawn.public.dataVersion], ['unchanged', 'activated', base.public.dataVersion]);
    assert(JSON.parse(readFileSync(join(open, 'changelog', base.public.dataVersion + '.json'), 'utf8')).entries.at(-1).changes.removed.length >= 1);
    // No program may be provided any more: reported as "empty", and the store is left as it was (there is no empty catalog).
    const none = structuredClone(registry); delete none.policies[PORTAL].externalUse;
    (await import('node:fs')).writeFileSync(path, JSON.stringify(none));
    const empty = syncStore({root:internal, publicRoot:open, ...sourcesIn(path)});
    assert.deepEqual([empty.status, empty.public.status, empty.public.keptVersion, empty.public.programs], ['unchanged', 'empty', base.public.dataVersion, 0]);
  })();
});

// ================================================================ 4. The bundle and the service
const build = edition => spawnSync(process.execPath, ['scripts/build.mjs'], {cwd:repo, encoding:'utf8', env:{...process.env, STEPNAV_BUILD_EDITION:edition}});
const publicWorker = join(repo, 'dist-public/server/index.js');

test('4 bundle: the public build carries the public edition only; the default build is the full catalog as before', () => {
  const built = build('public');
  assert.equal(built.status, 0, built.stderr);
  const manifest = json('dist-public/build-manifest.json'), expected = bundledPublicEdition(catalog, policies);
  assert.deepEqual([manifest.edition, manifest.dataVersion, manifest.programs, manifest.withheld, manifest.sourceVersion],
    ['public', expected.catalog.dataVersion, expected.included.length, expected.withheld.length, catalog.dataVersion]);
  assert.deepEqual(json('dist-public/web/data/catalog.json'), expected.catalog);
  assert.deepEqual(json('dist-public/web/data/catalog-changelog.json'), expected.changelog);
  // The Worker embeds every asset: nothing of a withheld program may be in it.
  const worker = readFileSync(publicWorker, 'utf8');
  for (const program of catalog.programs.filter(item => expected.withheld.some(held => held.id === item.id))) {
    assert.equal(worker.includes(JSON.stringify(program.title).slice(1, -1)), false, program.title);
    assert.equal(worker.includes(program.source), false, program.source);
  }
  assert.equal(build('other').status, 1);
  // The default build did not change shape: no edition key, the published version.
  if (existsSync(join(repo, 'dist/build-manifest.json'))) {
    const usual = json('dist/build-manifest.json');
    assert.deepEqual([usual.edition, usual.dataVersion, usual.programs], [undefined, catalog.dataVersion, catalog.programs.length]);
  }
});

test('4 service: on a network address the edition must be named; the public edition needs the public bundle and reads only the public store', async t => {
  assert.equal(build('public').status, 0);
  const internal = scratch(t), open = scratch(t);
  syncStore({root:internal, publicRoot:open, ...sourcesIn(join(repo, 'data/pipeline/sources.json'))});
  const expected = publicEdition(catalog, policies);
  const base = {servicePort:0, console:false, scheduler:false, storeRoot:internal, ttlSeconds:0};

  // The full catalog is never opened to a network by default.
  await assert.rejects(startOperations({...base, workerPath:join(repo, 'dist/server/index.js'), host:'0.0.0.0'}), /must name its edition/);
  await assert.rejects(startOperations({...base, workerPath:publicWorker, edition:'nobody'}), /internal or public/);
  // The public edition refuses the full bundle (its built-in catalog is served when the store cannot be read)…
  if (existsSync(join(repo, 'dist/server/index.js'))) {
    await assert.rejects(startOperations({...base, workerPath:join(repo, 'dist/server/index.js'), edition:'public', publicRoot:open}), /needs the public service bundle/);
  }
  // …and a public store that is the internal folder.
  await assert.rejects(startOperations({...base, workerPath:publicWorker, edition:'public', publicRoot:internal}), /different folders/);

  // Pointed at a store that is not marked public (a wrong path), the service reads nothing from it and serves its own
  // bundle. (Checked first: the Worker module keeps the last good version in memory, and one process loads it once.)
  const wrong = scratch(t);
  activate(wrong, catalog, json('data/catalog-changelog.json'));
  const lost = await startOperations({...base, workerPath:publicWorker, edition:'public', publicRoot:wrong});
  const fallback = (await get(lost.serviceUrl + '/api/health')).json;
  assert.deepEqual([fallback.storage, fallback.dataVersion, Boolean(fallback.catalogStoreError)], ['bundled-catalog', expected.catalog.dataVersion, true]);
  assert.deepEqual((await get(lost.serviceUrl + '/api/catalog')).json.programs.map(program => program.id), expected.included.map(item => item.id));
  await lost.stop();

  const web = await startOperations({...base, workerPath:publicWorker, edition:'public', publicRoot:open});
  t.after(() => web.stop());
  assert.equal(web.status().edition, 'public');
  const health = (await get(web.serviceUrl + '/api/health')).json;
  assert.deepEqual([health.storage, health.dataVersion, health.programs], ['catalog-store', expected.catalog.dataVersion, expected.catalog.programs.filter(p => !p.retired).length]);
  const served = (await get(web.serviceUrl + '/api/catalog')).json;
  assert.deepEqual(served.programs.map(program => program.id), expected.included.map(item => item.id));
  const page = (await get(web.serviceUrl + '/data/catalog.json')).json;
  assert.equal(page.dataVersion, expected.catalog.dataVersion);
  for (const held of expected.withheld.slice(0, 5)) assert.equal((await get(web.serviceUrl + '/api/programs/' + held.id)).status, 404, held.id);
  const history = (await get(web.serviceUrl + '/api/changelog')).text;
  for (const held of expected.withheld) assert.equal(history.includes(held.title), false, held.title);
  assert.equal((await get(web.serviceUrl + '/')).status, 200, 'the student page is served');
});

// ================================================================ 5. Deployment files
test('5 deployment: the hosted student service is the public edition; the image builds both bundles; the registry records the decisions', () => {
  const compose = readFileSync(join(repo, 'deploy/compose.yaml'), 'utf8');
  const web = compose.slice(compose.indexOf('\n  web:'), compose.indexOf('\n  ops:'));
  assert.match(web, /"--edition", "public"/);
  assert.match(web, /STEPNAV_PUBLIC_STORE: \/srv\/stepnav\/\.run\/public/);
  assert.match(web, /stepnav-data:\/srv\/stepnav:ro/, 'still read-only');
  const ops = compose.slice(compose.indexOf('\n  ops:'), compose.indexOf('\n  caddy:'));
  assert.match(ops, /STEPNAV_PUBLIC_STORE: \/srv\/stepnav\/\.run\/public/);
  assert.match(ops, /127\.0\.0\.1:\$\{STEPNAV_ADMIN_PORT:-8090\}:8090/, 'the console stays on the host\'s loopback');
  assert.match(readFileSync(join(repo, 'deploy/Dockerfile'), 'utf8'), /RUN STEPNAV_BUILD_EDITION=public node scripts\/build\.mjs/);
  assert.match(readFileSync(join(repo, '.gitignore'), 'utf8'), /^dist-public\/$/m);

  // Every origin a published program comes from has a recorded decision, and only the open-data portal is confirmed.
  const origins = [...new Set(catalog.programs.map(program => new URL(program.source).origin))];
  assert.deepEqual(origins.filter(origin => catalog.programs.some(p => new URL(p.source).origin === origin && externalUseFor(policies, p.source).confirmed)), [PORTAL]);
  for (const [origin, policy] of Object.entries(policies)) {
    assert(['confirmed', 'unconfirmed'].includes(policy.externalUse?.status) && policy.externalUse.basis && policy.externalUse.reviewedAt, origin);
  }
  assert.equal(policies['https://*.jbnu.ac.kr'].externalUse.status, 'unconfirmed');
});

test('5 deployment: the proxy publishes the student service only, and off-host copies are encrypted and verified before anything is pruned', () => {
  const caddy = readFileSync(join(repo, 'deploy/Caddyfile'), 'utf8').split('\n').filter(line => !line.trim().startsWith('#')).join('\n');
  assert.match(caddy, /^\{\$STEPNAV_SITE\} \{/m);
  assert.match(caddy, /reverse_proxy web:8080/);
  assert.match(caddy, /header Strict-Transport-Security "max-age=31536000"/);
  assert.doesNotMatch(caddy, /ops:8090|STEPNAV_OPS_SITE|includeSubDomains|preload/, 'the console is not behind the proxy');
  const compose = readFileSync(join(repo, 'deploy/compose.yaml'), 'utf8');
  const proxy = compose.slice(compose.indexOf('\n  caddy:'), compose.indexOf('\nvolumes:'));
  assert.match(proxy, /profiles: \[tls\]/);
  assert.match(proxy, /depends_on: \[web\]/);
  assert.doesNotMatch(proxy, /STEPNAV_OPS_SITE|8090/);
  assert.doesNotMatch(readFileSync(join(repo, 'deploy/stepnav.env.example'), 'utf8'), /^STEPNAV_OPS_SITE=/m);

  const backup = readFileSync(join(repo, 'deploy/offsite-backup.sh'), 'utf8'), restore = readFileSync(join(repo, 'deploy/offsite-restore.sh'), 'utf8');
  const example = readFileSync(join(repo, 'deploy/offsite.env.example'), 'utf8');
  for (const script of [backup, restore]) {
    assert.match(script, /^set -euo pipefail$/m);
    assert.match(script, /rclone\/rclone:\d+\.\d+\.\d+\}/, 'a pinned image, not latest');
    assert.doesNotMatch(script, /ACCESS_KEY_ID=|PASSWORD=./, 'no secret in the script');
  }
  // The order matters: verify the file, upload, compare with the original, and only then prune.
  const order = ['backup verify', 'rclone copy', 'rclone cryptcheck', 'rclone delete'].map(step => backup.indexOf(step));
  assert(order.every(index => index > 0) && order.every((index, i) => i === 0 || index > order[i - 1]), String(order));
  assert.match(backup, /RCLONE_CONFIG_STEPNAVOFFSITE_TYPE=crypt\$/, 'refuses a remote that is not encrypted');
  assert.match(backup, /chmod 600/);
  assert.match(backup, /stepnav-data:\/data:ro/, 'the data volume is attached read-only');
  assert.match(backup, /\$\(\(count - old\)\) -ge "\$MIN_KEEP"/, 'never prunes below the minimum');
  // The restore command is only printed for the operator (inside the message), never run by the script.
  const executed = restore.slice(0, restore.indexOf('cat <<MSG')) + restore.slice(restore.indexOf('\nMSG\n'));
  assert.doesNotMatch(executed, /cli\.mjs restore/, 'fetching never restores by itself');
  assert.match(restore, /cli\.mjs restore "\/in\/\$name" --force/);
  assert.match(example, /^RCLONE_CONFIG_STEPNAVOFFSITE_TYPE=crypt$/m);
  assert.match(example, /^RCLONE_CONFIG_STEPNAVOFFSITE_PASSWORD=$/m, 'the example carries no passphrase');
  assert.match(example, /^RCLONE_CONFIG_STEPNAVS3_SECRET_ACCESS_KEY=$/m);
  const pin = /rclone\/rclone:(\d+\.\d+\.\d+)/;
  assert.equal(new Set([backup, restore, example].map(text => text.match(pin)[1])).size, 1, 'one rclone version everywhere');
  for (const file of ['deploy/offsite-backup.sh', 'deploy/offsite-restore.sh']) {
    assert.equal(spawnSync('bash', ['-n', join(repo, file)]).status, 0, file);
  }
  const timer = readFileSync(join(repo, 'deploy/systemd/stepnav-offsite-backup.timer'), 'utf8');
  assert.match(timer, /^OnCalendar=\*-\*-\* 04:30:00 Asia\/Seoul$/m);
  assert.match(timer, /^Persistent=true$/m);
});
