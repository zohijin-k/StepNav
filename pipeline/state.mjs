import {randomUUID} from 'node:crypto';
import {appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {sha} from './collector.mjs';

export const readJson = path => JSON.parse(readFileSync(path, 'utf8'));

export function atomicWrite(path, data) {
  mkdirSync(dirname(path), {recursive:true});
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, data, {flag:'wx', mode:0o600});
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, {force:true});
  }
}

export const writeJson = (path, data) => atomicWrite(path, JSON.stringify(data, null, 2) + '\n');

// Locks this process holds right now. A lock that names this process's pid but is not in this set was left by an
// earlier process that had the same pid (a restarted container starts again at the same pid), so it is not held.
const held = new Set();
// No run holds the lock anywhere near this long (a tick is bounded by the registry's request limits and timeouts).
export const LOCK_MAX_HOLD_MS = 1_800_000;

export async function withState(root, work) {
  mkdirSync(root, {recursive:true, mode:0o700});
  const lock = join(root, 'lock');
  const path = join(root, 'state.json');
  try { mkdirSync(lock); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    // Phase 8: two runs never overlap. A lock whose process is gone (crash, kill, power loss) is reclaimed once;
    // a lock held by a live process is respected and the caller skips its run.
    const holder = lockHolder(root);
    if (holder.alive !== false) throw Object.assign(Error('Another welfare process holds the state lock: ' + lock), {code:'LOCKED', holder});
    rmSync(lock, {recursive:true, force:true});
    mkdirSync(lock);
  }
  held.add(lock);
  try {
    writeFileSync(join(lock,'pid'), String(process.pid));
    const state = existsSync(path) ? readJson(path) : {
      schemaVersion:1, observations:[], proposals:[], discovered:{}, sources:{}, runs:[]
    };
    if (state.schemaVersion !== 1) throw Error('Unsupported welfare state schema');
    const result = await work(state);
    writeJson(path, state);
    return result;
  } finally {
    held.delete(lock);
    rmSync(lock, {recursive:true, force:true});
  }
}

/**
 * Who holds the lock. alive: true (running), false (the process is gone, or the lock was abandoned), null (no lock).
 * Phase 10: a lock is also abandoned when it names this process's own pid without this process holding it (the
 * holder was an earlier process with the same pid — what a restarted container looks like), or when it is older than
 * any run can last (the pid was reused by an unrelated process).
 */
export function lockHolder(root, {abandonedAfterMs = 600_000, maxHoldMs = LOCK_MAX_HOLD_MS} = {}) {
  const lock = join(root, 'lock');
  if (!existsSync(lock)) return {locked:false, alive:null};
  let pid = null, since = null;
  try { since = statSync(lock).mtime.toISOString(); } catch {}
  try { pid = Number(readFileSync(join(lock, 'pid'), 'utf8')); } catch {}
  const age = since ? Date.now() - Date.parse(since) : 0;
  if (!Number.isInteger(pid) || pid <= 0) {
    // No pid yet: either the holder is between two statements, or it died there. Only an old lock counts as abandoned.
    return {locked:true, pid:null, since, alive:since && age > abandonedAfterMs ? false : true};
  }
  if (pid === process.pid && !held.has(lock)) return {locked:true, pid, since, alive:false, reason:'left by an earlier process with this pid'};
  let alive = true;
  try { process.kill(pid, 0); } catch (error) { alive = error.code === 'EPERM'; }
  if (alive && age > maxHoldMs) return {locked:true, pid, since, alive:false, reason:'held longer than any run lasts'};
  return {locked:true, pid, since, alive};
}

/** Removes a lock no live run holds. Returns what was found; a lock held by a live run is left alone. */
export function clearAbandonedLock(root, options) {
  const holder = lockHolder(root, options);
  if (holder.locked && holder.alive === false) rmSync(join(root, 'lock'), {recursive:true, force:true});
  return {...holder, cleared:holder.locked && holder.alive === false};
}

/** Appends one line to a log and starts a new file when it has grown past maxBytes (keeping `keep` older files). */
export function appendLog(path, line, {maxBytes = 5_000_000, keep = 3} = {}) {
  mkdirSync(dirname(path), {recursive:true, mode:0o700});
  try {
    if (statSync(path).size > maxBytes) {
      for (let index = keep - 1; index >= 1; index--) if (existsSync(`${path}.${index}`)) renameSync(`${path}.${index}`, `${path}.${index + 1}`);
      renameSync(path, path + '.1');
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  appendFileSync(path, line.endsWith('\n') ? line : line + '\n', {mode:0o600});
}

export function archive(root, raw) {
  const hash = sha(raw);
  const path = join(root, 'originals', hash);
  if (!existsSync(path)) atomicWrite(path, raw);
  return hash;
}

export function readOriginal(root, hash) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw Error('Invalid original hash');
  const raw = readFileSync(join(root, 'originals', hash));
  if (sha(raw) !== hash) throw Error('Archived original has changed: ' + hash);
  return raw;
}
