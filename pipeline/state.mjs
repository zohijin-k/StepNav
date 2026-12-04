import {randomUUID} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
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

export async function withState(root, work) {
  mkdirSync(root, {recursive:true, mode:0o700});
  const lock = join(root, 'lock');
  const path = join(root, 'state.json');
  try { mkdirSync(lock); }
  catch (error) {
    if (error.code === 'EEXIST') throw Error('Another welfare process holds the state lock: ' + lock);
    throw error;
  }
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
    rmSync(lock, {recursive:true, force:true});
  }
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
