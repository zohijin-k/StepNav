// Backup and restore of the operating data (Phase 10). Everything an operating environment cannot rebuild from the
// code is in four places, and one archive holds all of them:
//   archive/    the operator archive (.run/welfare): candidates, decisions, runs, originals, history files, pre-check
//   store/      the catalog store (.run/published): every published version and which one is live
//   data/       the three published files the pipeline writes (catalog, change history, reviewed changes)
//   ops/        operator accounts and the audit log (never the start token or a session)
// A backup is taken under the state lock, so it is never a half-written archive. It is a plain tar.gz with a
// manifest of checksums; `verify` re-reads it, and `restore` writes it into an environment that has no operating
// data yet (or, when forced, after moving what is there aside — nothing is deleted by a restore).
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {assertCatalog} from '../lib/catalog.js';
import {catalogVersion} from '../scripts/catalog-version.mjs';
import {gzip, tar, untar} from '../scripts/tar.mjs';
import {atomicWrite, withState} from './state.mjs';

export const BACKUP_SCHEMA_VERSION = 1;
const NAME = /^stepnav-backup-(\d{8}T\d{6}Z)-[0-9a-f.-]+\.tar\.gz$/;
const DATA_FILES = Object.freeze(['catalog.json', 'catalog-changelog.json', 'pipeline/reviewed.json']);
const OPS_FILES = /^(operators\.json|audit\.log(\.\d+)?)$/;
const sha256 = data => createHash('sha256').update(data).digest('hex');

function walk(dir, skip = () => false, prefix = '') {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, {withFileTypes:true}).flatMap(entry => {
    const name = prefix + entry.name;
    if (skip(name) || entry.name.endsWith('.tmp')) return [];
    return entry.isDirectory() ? walk(join(dir, entry.name), skip, name + '/') : entry.isFile() ? [name] : [];
  });
}

const places = ({archive = resolve('.run/welfare'), storeRoot = resolve('.run/published'), opsDir = resolve('.run/ops'), dataDir = resolve('data')} = {}) => ({archive, store:storeRoot, ops:opsDir, data:dataDir});

/** Writes one backup file into `out` and returns {path, files, bytes, sha256, dataVersion}. */
export async function createBackup({out = resolve('.run/backups'), now = new Date().toISOString(), appVersion = null, ...where} = {}) {
  const dirs = places(where);
  if (!existsSync(join(dirs.archive, 'state.json'))) throw Object.assign(Error('There is no operator archive to back up yet'), {code:'NO_ARCHIVE'});
  const entries = await withState(dirs.archive, () => [
    ...walk(dirs.archive, name => name === 'lock' || name.startsWith('lock/')).map(name => ['archive/' + name, join(dirs.archive, name)]),
    ...walk(dirs.store).map(name => ['store/' + name, join(dirs.store, name)]),
    ...DATA_FILES.filter(name => existsSync(join(dirs.data, name))).map(name => ['data/' + name, join(dirs.data, name)]),
    ...walk(dirs.ops, name => !OPS_FILES.test(name)).map(name => ['ops/' + name, join(dirs.ops, name)])
  ].map(([name, path]) => ({name, data:readFileSync(path)})));
  const catalog = entries.find(entry => entry.name === 'data/catalog.json');
  const dataVersion = catalog ? JSON.parse(catalog.data).dataVersion ?? null : null;
  const manifest = {schemaVersion:BACKUP_SCHEMA_VERSION, createdAt:now, appVersion, dataVersion,
    files:entries.map(entry => ({path:entry.name, bytes:entry.data.length, sha256:sha256(entry.data)}))};
  const archive = gzip(tar([{name:'manifest.json', data:JSON.stringify(manifest, null, 2) + '\n'}, ...entries], {mtime:Math.floor(Date.parse(now) / 1000)}));
  mkdirSync(out, {recursive:true, mode:0o700});
  const path = join(out, `stepnav-backup-${now.replace(/[-:]/g, '').replace(/\.\d+/, '')}-${dataVersion ?? 'no-data'}.tar.gz`);
  atomicWrite(path, archive);
  return {path, files:entries.length, bytes:archive.length, sha256:sha256(archive), dataVersion, createdAt:now};
}

function open(path) {
  const entries = untar(readFileSync(path));
  const manifestEntry = entries.find(entry => entry.name === 'manifest.json');
  if (!manifestEntry) throw Error('Not a StepNav backup: manifest.json is missing');
  const manifest = JSON.parse(manifestEntry.data.toString('utf8'));
  if (manifest.schemaVersion !== BACKUP_SCHEMA_VERSION || !Array.isArray(manifest.files)) throw Error('Unsupported backup format');
  const files = new Map(entries.filter(entry => entry.name !== 'manifest.json').map(entry => [entry.name, entry.data]));
  return {manifest, files};
}

/** Re-reads a backup: every file matches its checksum, the archive state parses, and the published catalog is what its version says. */
export function verifyBackup(path) {
  const {manifest, files} = open(path);
  const problems = [];
  for (const file of manifest.files) {
    const data = files.get(file.path);
    if (!/^(archive|store|data|ops)\/[^\0]+$/.test(file.path) || file.path.split('/').includes('..')) problems.push('unexpected path: ' + file.path);
    else if (!data) problems.push('missing: ' + file.path);
    else if (data.length !== file.bytes || sha256(data) !== file.sha256) problems.push('changed: ' + file.path);
  }
  for (const name of files.keys()) if (!manifest.files.some(file => file.path === name)) problems.push('not in the manifest: ' + name);
  let candidates = null, pending = null, decisions = null;
  try {
    const state = JSON.parse(files.get('archive/state.json').toString('utf8'));
    candidates = state.proposals.length; pending = state.proposals.filter(item => !item.decision).length; decisions = candidates - pending;
    const originals = new Set(state.observations.map(item => item.rawHash).filter(Boolean));
    for (const hash of originals) if (!files.has('archive/originals/' + hash)) problems.push('original missing: ' + hash);
  } catch { problems.push('archive/state.json cannot be read'); }
  if (files.has('data/catalog.json')) {
    try {
      const catalog = JSON.parse(files.get('data/catalog.json').toString('utf8'));
      assertCatalog(catalog);
      if (catalogVersion(catalog) !== catalog.dataVersion || catalog.dataVersion !== manifest.dataVersion) problems.push('the published catalog does not match its data version');
    } catch (error) { problems.push('data/catalog.json: ' + error.message); }
  }
  return {ok:!problems.length, problems, createdAt:manifest.createdAt, appVersion:manifest.appVersion, dataVersion:manifest.dataVersion, files:manifest.files.length,
    candidates, pending, decisions, operators:files.has('ops/operators.json') ? JSON.parse(files.get('ops/operators.json').toString('utf8')).operators.length : 0};
}

/**
 * Writes a verified backup into this environment. Refuses when operating data is already here unless `force` is
 * given; with `force`, what is here is first moved to "<dir>.replaced-<time>" beside it. Start the processes after
 * a restore, not before: nothing here stops a scheduler that is running.
 */
export function restoreBackup(path, {force = false, now = new Date().toISOString(), ...where} = {}) {
  const check = verifyBackup(path);
  if (!check.ok) throw Error('The backup did not verify:\n  ' + check.problems.slice(0, 10).join('\n  '));
  const dirs = places(where), {manifest, files} = open(path);
  const occupied = [existsSync(join(dirs.archive, 'state.json')) && dirs.archive, existsSync(join(dirs.store, 'current.json')) && dirs.store].filter(Boolean);
  if (existsSync(join(dirs.archive, 'lock'))) throw Error('The operator archive is locked: stop the scheduler before restoring');
  if (occupied.length && !force) throw Error('This environment already has operating data (' + occupied.join(', ') + '); pass --force to move it aside and restore');
  const stamp = now.replace(/[-:]/g, '').replace(/\.\d+/, ''), moved = [];
  for (const dir of occupied) { renameSync(dir, `${dir}.replaced-${stamp}`); moved.push(`${dir}.replaced-${stamp}`); }
  for (const [name, data] of files) {
    const [place, ...rest] = name.split('/');
    const target = join(dirs[place], ...rest);
    if (place === 'data' && existsSync(target) && force) { mkdirSync(join(dirs.data, '.replaced-' + stamp, dirname(rest.join('/'))), {recursive:true}); renameSync(target, join(dirs.data, '.replaced-' + stamp, ...rest)); }
    mkdirSync(dirname(target), {recursive:true, mode:place === 'data' ? 0o755 : 0o700});
    writeFileSync(target, data, {mode:place === 'data' ? 0o644 : 0o600});
  }
  return {restored:files.size, from:manifest.createdAt, dataVersion:manifest.dataVersion, movedAside:moved, candidates:check.candidates, pending:check.pending};
}

export const listBackups = dir => existsSync(dir) ? readdirSync(dir).filter(name => NAME.test(name)).sort().map(name => ({name, path:join(dir, name), bytes:statSync(join(dir, name)).size,
  createdAt:name.match(NAME)[1].replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, '$1-$2-$3T$4:$5:$6Z')})) : [];

/**
 * The scheduled backup: one when the newest is older than everyHours, then only the newest `keep` backup files stay
 * in the folder (files with other names are never touched). Returns null when none was due.
 */
export async function backupIfDue({out = resolve('.run/backups'), everyHours = 24, keep = 14, now = new Date().toISOString(), ...options} = {}) {
  if (!existsSync(join(places(options).archive, 'state.json'))) return null;
  const existing = listBackups(out), newest = existing.at(-1);
  if (newest && Date.parse(now) - Date.parse(newest.createdAt) < everyHours * 3_600_000) return null;
  const made = await createBackup({out, now, ...options});
  const check = verifyBackup(made.path);
  const removed = check.ok && keep >= 1 ? listBackups(out).slice(0, -keep).map(item => { rmSync(item.path, {force:true}); return item.name; }) : [];
  return {...made, verified:check.ok, problems:check.problems, removed};
}
