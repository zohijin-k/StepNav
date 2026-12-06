// Operator accounts for a console that is reachable over a network (Phase 10). On one machine the console keeps its
// per-start token (Phase 9); a host that stays on needs named operators who sign in, so that a decision is recorded
// under the account that made it and access can be taken away from one person without restarting anything.
//
//   <ops>/operators.json   accounts: name, role, scrypt hash and salt (never the password), when created or disabled
//   <ops>/audit.log        one line per sign-in, refusal, sign-out and change made through the console
//
// Sessions live in memory only: a restart signs everyone out, and nothing that could be replayed is on disk.
import {randomBytes, scrypt, timingSafeEqual} from 'node:crypto';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {appendLog, atomicWrite, readJson} from './state.mjs';

export const ROLES = Object.freeze(['operator', 'viewer']);
export const PASSWORD_MIN = 12;
const NAME = /^[a-z0-9][a-z0-9._-]{1,31}$/;
// N=2^15, r=8, p=1 needs about 32 MB for one check; maxmem is raised to allow it.
const KDF = Object.freeze({N:32768, r:8, p:1, keylen:32});
const derive = (password, salt, params = KDF) => new Promise((done, fail) => scrypt(String(password).normalize('NFKC'), salt, params.keylen,
  {N:params.N, r:params.r, p:params.p, maxmem:256 * params.N * params.r}, (error, key) => error ? fail(error) : done(key)));
const refuse = (message, status = 400) => Object.assign(Error(message), {status});

export const operatorsPath = opsDir => join(opsDir, 'operators.json');
export function readOperators(opsDir) {
  const path = operatorsPath(opsDir);
  if (!existsSync(path)) return {schemaVersion:1, operators:[]};
  const file = readJson(path);
  if (file.schemaVersion !== 1 || !Array.isArray(file.operators)) throw Error('Invalid operators file');
  return file;
}
const save = (opsDir, file) => atomicWrite(operatorsPath(opsDir), JSON.stringify(file, null, 2) + '\n');
const describe = ({name, displayName, role, createdAt, passwordChangedAt, disabledAt}) => ({name, displayName, role, createdAt, passwordChangedAt, disabledAt:disabledAt ?? null});
export const listOperators = opsDir => readOperators(opsDir).operators.map(describe);

function checkPassword(password, name) {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN || password.length > 200) throw refuse(`비밀번호는 ${PASSWORD_MIN}자 이상이어야 합니다.`);
  if (password.toLowerCase().includes(name) || new Set(password).size < 5) throw refuse('계정 이름이 들어 있거나 같은 글자가 반복되는 비밀번호는 쓸 수 없습니다.');
}
async function hashed(password) {
  const salt = randomBytes(16);
  return {salt:salt.toString('hex'), hash:(await derive(password, salt)).toString('hex'), kdf:{...KDF}};
}

/** Adds an account. displayName is what decisions are recorded under (the reviewer's name). */
export async function addOperator(opsDir, {name, displayName, role = 'operator', password}, {now = new Date().toISOString()} = {}) {
  if (typeof name !== 'string' || !NAME.test(name)) throw refuse('계정 이름은 영문 소문자·숫자·.-_ 2~32자여야 합니다.');
  if (!ROLES.includes(role)) throw refuse('역할은 operator 또는 viewer 입니다.');
  displayName = typeof displayName === 'string' && displayName.trim() ? displayName.trim().slice(0, 80) : name;
  checkPassword(password, name);
  const file = readOperators(opsDir);
  if (file.operators.some(item => item.name === name)) throw refuse('이미 있는 계정입니다: ' + name, 409);
  const entry = {name, displayName, role, ...await hashed(password), createdAt:now, passwordChangedAt:now, disabledAt:null};
  file.operators.push(entry);
  save(opsDir, file);
  return describe(entry);
}

export async function setPassword(opsDir, name, password, {now = new Date().toISOString()} = {}) {
  const file = readOperators(opsDir), entry = file.operators.find(item => item.name === name);
  if (!entry) throw refuse('없는 계정입니다: ' + name, 404);
  checkPassword(password, name);
  Object.assign(entry, await hashed(password), {passwordChangedAt:now});
  save(opsDir, file);
  return describe(entry);
}

export function setDisabled(opsDir, name, disabled, {now = new Date().toISOString()} = {}) {
  const file = readOperators(opsDir), entry = file.operators.find(item => item.name === name);
  if (!entry) throw refuse('없는 계정입니다: ' + name, 404);
  entry.disabledAt = disabled ? (entry.disabledAt ?? now) : null;
  save(opsDir, file);
  return describe(entry);
}

// A sign-in for a name that does not exist costs the same derivation as a real one, so timing does not tell them apart.
const DUMMY_SALT = randomBytes(16);
/** The account when the name and password match and it is not disabled; otherwise null. */
export async function verifyOperator(opsDir, name, password) {
  const entry = typeof name === 'string' ? readOperators(opsDir).operators.find(item => item.name === name) : null;
  if (typeof password !== 'string' || password.length > 200) password = '';
  const key = await derive(password, entry ? Buffer.from(entry.salt, 'hex') : DUMMY_SALT, entry?.kdf ?? KDF);
  if (!entry || entry.disabledAt) return null;
  const expected = Buffer.from(entry.hash, 'hex');
  return key.length === expected.length && timingSafeEqual(key, expected) ? describe(entry) : null;
}

export const audit = (opsDir, entry, now = new Date().toISOString()) => appendLog(join(opsDir, 'audit.log'), JSON.stringify({at:now, ...entry}));

/**
 * Sign-in state for one console process: sessions, and the limits that slow guessing down.
 *   idle 30 min, absolute 12 h; five wrong passwords lock that name for 15 min; 30 failures in 5 min pause all sign-ins.
 * An account disabled or given a new password loses its sessions at the next request (the file is re-read).
 */
export function createAuth({opsDir, clock = () => Date.now(), idleMs = 30 * 60_000, absoluteMs = 12 * 3_600_000, maxFailures = 5, lockMs = 15 * 60_000,
  burst = 30, burstMs = 5 * 60_000, maxSessions = 50} = {}) {
  const sessions = new Map(), failures = new Map(), recent = [];
  const stamp = () => new Date(clock()).toISOString();
  const record = entry => audit(opsDir, entry, stamp());
  const lockedUntil = name => { const entry = failures.get(name); return entry && entry.count >= maxFailures && entry.until > clock() ? entry.until : 0; };
  return {
    hasOperators:() => readOperators(opsDir).operators.some(item => !item.disabledAt),
    record,
    /** {operator, id} on success; throws 401/429 otherwise. The same message for a wrong name and a wrong password. */
    async signIn({name, password, remote = null}) {
      name = typeof name === 'string' ? name.trim().toLowerCase().slice(0, 64) : '';
      while (recent.length && recent[0] < clock() - burstMs) recent.shift();
      const until = lockedUntil(name);
      if (until || recent.length >= burst) {
        record({event:'sign-in-refused', name, reason:until ? 'locked' : 'throttled', remote});
        throw Object.assign(refuse('로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.', 429), {retryAfter:Math.ceil(((until || recent[0] + burstMs) - clock()) / 1000)});
      }
      const operator = await verifyOperator(opsDir, name, password);
      if (!operator) {
        recent.push(clock());
        const entry = failures.get(name) ?? {count:0, until:0};
        entry.count++; entry.until = clock() + lockMs;
        failures.set(name, entry);
        if (failures.size > 1000) failures.delete(failures.keys().next().value);
        record({event:'sign-in-failed', name, remote, ...(entry.count >= maxFailures ? {lockedUntil:new Date(entry.until).toISOString()} : {})});
        throw refuse('계정 이름 또는 비밀번호가 맞지 않습니다.', 401);
      }
      failures.delete(name);
      for (const [id, session] of sessions) if (session.expiresAt <= clock() || session.seenAt + idleMs <= clock()) sessions.delete(id);
      if (sessions.size >= maxSessions) sessions.delete(sessions.keys().next().value);
      const id = randomBytes(32).toString('hex');
      sessions.set(id, {name:operator.name, passwordChangedAt:operator.passwordChangedAt, createdAt:clock(), seenAt:clock(), expiresAt:clock() + absoluteMs});
      record({event:'sign-in', name:operator.name, role:operator.role, remote});
      return {id, operator, maxAgeSeconds:Math.floor(absoluteMs / 1000)};
    },
    /** The signed-in account for a session id, or null. Extends the idle time. */
    session(id) {
      const session = typeof id === 'string' ? sessions.get(id) : null;
      if (!session) return null;
      const entry = readOperators(opsDir).operators.find(item => item.name === session.name);
      if (session.expiresAt <= clock() || session.seenAt + idleMs <= clock() || !entry || entry.disabledAt || entry.passwordChangedAt !== session.passwordChangedAt) { sessions.delete(id); return null; }
      session.seenAt = clock();
      return describe(entry);
    },
    signOut(id) {
      const session = sessions.get(id);
      if (!session) return false;
      sessions.delete(id);
      record({event:'sign-out', name:session.name});
      return true;
    },
    activeSessions:() => sessions.size
  };
}
