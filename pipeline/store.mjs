// Catalog store (Phase 9). The running service reads the published catalog from this store instead of from the
// bundle it was built with, so a reviewed publication reaches students without a rebuild or a redeployment.
//
//   <store>/current.json              which version is live (switched last, atomically)
//   <store>/catalog/<version>.json    one immutable file per published version
//   <store>/changelog/<version>.json  the change history as it stood when that version went live
//   <store>/history.jsonl             every activation: when, which version, from which, why, by whom
//
// Activation is all-or-nothing: the version files are written and read back first, and the pointer moves only when
// they are valid. Anything that fails before that leaves the pointer — and the service — on the last good version.
//
// Phase 11 — two stores, one per edition (pipeline/editions.mjs):
//   internal  .run/published (STEPNAV_CATALOG_STORE)   everything approved; read by the operator's own service and console
//   public    .run/public    (STEPNAV_PUBLIC_STORE)    only programs whose source has a confirmed permission for external
//                                                      use; the only store a service on a public address reads
// The public store is derived from the internal one whenever the internal one is brought up to date, and its pointer
// carries edition:"public". A store never changes edition, and a reader that asks for the public edition gets nothing
// from a store that is not marked public.
import {appendFileSync, existsSync, readFileSync, readdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {assertCatalog} from '../lib/catalog.js';
import {assertChangelog} from '../lib/changelog.js';
import {todayKST} from '../lib/engine.js';
import {catalogVersion} from '../scripts/catalog-version.mjs';
import {sha} from './collector.mjs';
import {PUBLIC_BASIS, publicChangelog, publicEdition} from './editions.mjs';
import {atomicWrite, readJson} from './state.mjs';

export const STORE_SCHEMA_VERSION = 1;
export const defaultStoreRoot = () => resolve(process.env.STEPNAV_CATALOG_STORE || '.run/published');
/** Where the public edition is kept. Unset = this process keeps no public edition (the local, one-machine setup). */
export const publicStoreRoot = () => process.env.STEPNAV_PUBLIC_STORE ? resolve(process.env.STEPNAV_PUBLIC_STORE) : null;
const editionOf = pointer => pointer?.edition ?? 'internal';
const VERSION = /^\d{4}-\d{2}-\d{2}\.[a-f0-9]{12}$/;
const KEY = /^(current|(?:catalog|changelog)\/\d{4}-\d{2}-\d{2}\.[a-f0-9]{12})$/;

/** What may go live: an operational catalog whose version is the hash of its content, with a history that ends at it. */
export function assertPublishable(catalog, changelog) {
  assertCatalog(catalog);
  if (catalog.dataset !== 'operational') throw Error('Only the operational catalog can be published to the store');
  if (!VERSION.test(catalog.dataVersion) || catalogVersion(catalog) !== catalog.dataVersion) throw Error('The catalog content does not match its data version');
  assertChangelog(changelog);
  if (changelog.entries.at(-1)?.dataVersion !== catalog.dataVersion) throw Error('The change history does not end at this catalog version');
  return catalog.dataVersion;
}

export function readPointer(root) {
  const path = join(root, 'current.json');
  if (!existsSync(path)) return null;
  const pointer = readJson(path);
  if (pointer.schemaVersion !== STORE_SCHEMA_VERSION || !VERSION.test(pointer.dataVersion)) throw Error('Invalid catalog store pointer');
  return pointer;
}

export const storeHistory = root => existsSync(join(root, 'history.jsonl'))
  ? readFileSync(join(root, 'history.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];

export const storedVersions = root => existsSync(join(root, 'catalog'))
  ? readdirSync(join(root, 'catalog')).filter(name => VERSION.test(name.replace(/\.json$/, ''))).map(name => name.replace(/\.json$/, '')).sort() : [];

/**
 * Makes one catalog + history the live version. Returns {status:'activated'|'unchanged', dataVersion, previousVersion}.
 * hooks.beforeSwitch is a test seam for faults between writing the files and moving the pointer.
 */
export function activate(root, catalog, changelog, {trigger = 'publish', by = null, note = null, now = new Date().toISOString(), hooks = {}, edition = 'internal', sourceVersion = null} = {}) {
  const dataVersion = assertPublishable(catalog, changelog);
  const pointer = readPointer(root);
  // The two editions never share a folder: a misconfigured path must not put the full catalog where the public one is read.
  if (pointer && editionOf(pointer) !== edition) throw Error(`This catalog store holds the ${editionOf(pointer)} edition; the ${edition} edition needs its own folder`);
  const catalogText = JSON.stringify(catalog) + '\n', changelogText = JSON.stringify(changelog) + '\n';
  const catalogSha256 = sha(catalogText), changelogSha256 = sha(changelogText);
  if (pointer?.dataVersion === dataVersion && pointer.catalogSha256 === catalogSha256 && pointer.changelogSha256 === changelogSha256) {
    // The public edition can stay the same while the internal version it was derived from moves on; the pointer says which.
    if (edition === 'public' && pointer.sourceVersion !== sourceVersion) atomicWrite(join(root, 'current.json'), JSON.stringify({...pointer, sourceVersion}, null, 2) + '\n');
    return {status:'unchanged', dataVersion, previousVersion:pointer.previousVersion ?? null};
  }
  const catalogFile = join(root, 'catalog', dataVersion + '.json'), changelogFile = join(root, 'changelog', dataVersion + '.json');
  // A version is its content: a stored file with the same version and other bytes means the store was tampered with.
  if (existsSync(catalogFile) && sha(readFileSync(catalogFile)) !== catalogSha256) throw Error('The store already holds different content under version ' + dataVersion);
  if (!existsSync(catalogFile)) atomicWrite(catalogFile, catalogText);
  atomicWrite(changelogFile, changelogText);
  // Read back what a reader will get before anything points at it.
  assertPublishable(JSON.parse(readFileSync(catalogFile, 'utf8')), JSON.parse(readFileSync(changelogFile, 'utf8')));
  hooks.beforeSwitch?.();
  const next = {schemaVersion:STORE_SCHEMA_VERSION, dataVersion, previousVersion:pointer?.dataVersion ?? null, activatedAt:now,
    publishedAt:changelog.entries.at(-1).publishedAt ?? null, catalogSha256, changelogSha256, programs:catalog.programs.filter(program => !program.retired).length,
    ...(edition === 'public' ? {edition, sourceVersion} : {})};
  atomicWrite(join(root, 'current.json'), JSON.stringify(next, null, 2) + '\n');
  appendFileSync(join(root, 'history.jsonl'), JSON.stringify({at:now, dataVersion, previousVersion:next.previousVersion, trigger, by, ...(note ? {note} : {}),
    ...(edition === 'public' ? {edition, sourceVersion} : {})}) + '\n', {mode:0o600});
  return {status:'activated', dataVersion, previousVersion:next.previousVersion};
}

/**
 * Brings the public store to the public edition of a published catalog. Never throws: the public service keeps the
 * version it has, and the reason is returned. status: activated | unchanged | empty | failed.
 * "empty" means no published program may be provided externally; the store is left as it is and that is reported,
 * because the catalog contract has no empty catalog — the operator has to take the public service down.
 */
export function syncPublicStore({root = publicStoreRoot(), catalog, policies, trigger = 'sync', by = null, now = new Date().toISOString()} = {}) {
  if (!root) return null;
  const kept = () => { try { return readPointer(root)?.dataVersion ?? null; } catch { return null; } };
  try {
    const pointer = readPointer(root);
    if (pointer && editionOf(pointer) !== 'public') throw Error('This catalog store holds the internal edition; the public edition needs its own folder');
    const edition = publicEdition(catalog, policies);
    const counts = {programs:edition.included.length, withheld:edition.withheld.length, sourceVersion:catalog.dataVersion};
    if (!edition.catalog) return {status:'empty', keptVersion:pointer?.dataVersion ?? null, ...counts,
      error:'No published program has a confirmed permission for external use'};
    const read = name => JSON.parse(readFileSync(join(root, name, pointer.dataVersion + '.json'), 'utf8'));
    const previous = pointer ? {catalog:read('catalog'), changelog:read('changelog')} : null;
    // The same internal version with other public content means a permission record changed, not the data.
    const basis = !previous ? PUBLIC_BASIS.first : pointer.sourceVersion === catalog.dataVersion ? PUBLIC_BASIS.rights
      : (existsSync('data/catalog-changelog.json') ? readJson('data/catalog-changelog.json').entries.at(-1)?.basis : null) ?? PUBLIC_BASIS.rights;
    const changelog = publicChangelog(previous, edition.catalog, {basis, recordedAt:todayKST(new Date(now)), publishedAt:now});
    return {...activate(root, edition.catalog, changelog, {trigger, by, now, edition:'public', sourceVersion:catalog.dataVersion}), ...counts};
  } catch (error) { return {status:'failed', error:error.message, keptVersion:kept()}; }
}

/**
 * Brings the store to what the pipeline published into data/. Idempotent, so every tick can call it.
 * When a public store is configured (STEPNAV_PUBLIC_STORE or publicRoot), its edition is derived in the same step and
 * reported as `public`; a failure there never undoes the internal activation.
 */
export function syncStore({root = defaultStoreRoot(), catalogPath = 'data/catalog.json', changelogPath = 'data/catalog-changelog.json',
  publicRoot = publicStoreRoot(), registryPath = 'data/pipeline/sources.json', ...options} = {}) {
  const catalog = readJson(catalogPath);
  const result = activate(root, catalog, readJson(changelogPath), options);
  if (!publicRoot) return result;
  if (resolve(publicRoot) === resolve(root)) return {...result, public:{status:'failed', error:'The public store and the internal store are the same folder', keptVersion:null}};
  const policies = existsSync(registryPath) ? readJson(registryPath).policies ?? {} : {};
  return {...result, public:syncPublicStore({root:publicRoot, catalog, policies, trigger:options.trigger ?? 'sync', by:options.by ?? null, ...(options.now ? {now:options.now} : {})})};
}

/** Never throws: a store that cannot be updated is reported, and the service stays on the version it has. */
export function trySyncStore(options) {
  try { return syncStore(options); }
  catch (error) { return {status:'failed', error:error.message, keptVersion:(() => { try { return readPointer(options?.root ?? defaultStoreRoot())?.dataVersion ?? null; } catch { return null; } })()}; }
}

/**
 * The read side, shaped like a key-value namespace binding (`await binding.get(key)` → text or null), which is how the
 * Worker reads it on any host. Keys: current, catalog/<version>, changelog/<version>. Nothing else is readable.
 */
export function storeBinding(root = defaultStoreRoot(), {edition = null} = {}) {
  // A reader that serves the public edition reads nothing from a store that is not marked as that edition.
  const allowed = () => {
    if (!edition) return true;
    try { const pointer = readPointer(root); return Boolean(pointer) && editionOf(pointer) === edition; } catch { return false; }
  };
  return {
    async get(key) {
      if (typeof key !== 'string' || !KEY.test(key) || !allowed()) return null;
      const path = join(root, key + '.json');
      return existsSync(path) ? readFileSync(path, 'utf8') : null;
    }
  };
}

/** Store state for the operator: live version, whether it matches what data/ holds, and what could be returned to. */
export function storeStatus({root = defaultStoreRoot(), catalogPath = 'data/catalog.json'} = {}) {
  let pointer = null, error = null;
  try { pointer = readPointer(root); } catch (failure) { error = failure.message; }
  const published = existsSync(catalogPath) ? readJson(catalogPath).dataVersion : null;
  const history = storeHistory(root);
  return {root, edition:pointer ? editionOf(pointer) : null, ...(pointer?.sourceVersion ? {sourceVersion:pointer.sourceVersion} : {}),
    liveVersion:pointer?.dataVersion ?? null, activatedAt:pointer?.activatedAt ?? null, publishedAt:pointer?.publishedAt ?? null,
    previousVersion:pointer?.previousVersion ?? null, pipelineVersion:published, inSync:Boolean(pointer) && pointer.dataVersion === published,
    versionsKept:storedVersions(root), activations:history.length, lastActivations:history.slice(-10), ...(error ? {error} : {})};
}
