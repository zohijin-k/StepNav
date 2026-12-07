// The operating environment (Phase 9) as one local process with three parts that share nothing but files:
//   service    the built production Worker, reading the published catalog from the catalog store (no rebuild to update)
//   scheduler  ticks of the continuous pipeline; a publication ends by moving the store to the new version
//   console    the operator console and its API, on a separate loopback port behind a token
// On one machine (Phase 9) both servers listen on 127.0.0.1 only and the console is opened with a per-start token.
// On a host that stays on (Phase 10) the same parts run as separate processes over one data volume — `service` for
// students, `scheduler` + `console` for operators — the console asks operators to sign in (pipeline/auth.mjs), and a
// reverse proxy in front adds TLS. Nothing here uploads or deploys anything.
import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {candidateDetail, consoleCollectionResult, decideCandidate, decideMany, overview, publishNow, publicStoreResult, resumeSource, revalidate, rollbackNow} from './admin.mjs';
import {createAuth} from './auth.mjs';
import {backupIfDue, listBackups, verifyBackup} from './backup.mjs';
import {archiveRoot, tickOnce} from './ops.mjs';
import {runScheduler} from './scheduler.mjs';
import {LOCK_MAX_HOLD_MS, appendLog, atomicWrite, clearAbandonedLock} from './state.mjs';
import {defaultStoreRoot, publicStoreRoot, storeBinding, trySyncStore} from './store.mjs';

const ADMIN_FILES = Object.freeze({'/':['admin/index.html', 'text/html'], '/admin.css':['admin/admin.css', 'text/css'], '/admin.js':['admin/admin.js', 'text/javascript']});
const ADMIN_HEADERS = Object.freeze({
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY', 'Referrer-Policy':'no-referrer', 'Cache-Control':'no-store', 'X-Robots-Tag':'noindex, nofollow',
  'Cross-Origin-Opener-Policy':'same-origin', 'Cross-Origin-Resource-Policy':'same-origin'
});
// The console's own files, next to this module — not the working directory and never the service's public files.
const CONSOLE_ROOT = fileURLToPath(new URL('../', import.meta.url));
const LOOPBACK = Object.freeze(['127.0.0.1', '::1', 'localhost']);
const listen = (server, port, host = '127.0.0.1') => new Promise((done, fail) => { server.once('error', fail); server.listen(port, host, () => done(server.address().port)); });
const sameText = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

/** Serves the Worker module over local HTTP with the catalog store bound to it. */
export function serviceHandler(worker, env) {
  return async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const response = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, {method:req.method, headers:req.headers,
        body:['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks)}), env, {});
      const body = Buffer.from(await response.arrayBuffer());
      res.writeHead(response.status, {...Object.fromEntries(response.headers), 'content-length':String(body.length)});
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(500, {'Content-Type':'text/plain'});
      res.end('Service error');
    }
  };
}

/**
 * The console's request handler. A request is served only when it names an address this console answers on (its own
 * loopback address, or the public origin it was started with), so a page on another origin cannot reach it through
 * DNS tricks. Every API call needs the token (one machine) or a signed-in operator (auth given); changes also need a
 * JSON body and an Origin equal to the console's own — required when operators sign in, checked when sent otherwise.
 * With operator accounts the reviewer recorded for a change is the signed-in account, whatever the request says, and
 * a viewer account can read but not change anything.
 */
export function adminHandler({token = null, port, actions, ops = () => null, fileRoot = CONSOLE_ROOT, auth = null, publicOrigin = null, health = null, trustProxy = false}) {
  const publicHost = publicOrigin ? new URL(publicOrigin).host : null;
  return async (req, res) => {
    // Over the public https origin the session cookie is Secure and host-bound; over a loopback address (an SSH tunnel) it is not.
    const secure = Boolean(publicOrigin?.startsWith('https://')) && req.headers.host === publicHost;
    const base = secure ? {...ADMIN_HEADERS, 'Strict-Transport-Security':'max-age=31536000'} : ADMIN_HEADERS;
    const send = (status, value, extra = {}) => { res.writeHead(status, {...base, 'Content-Type':'application/json; charset=utf-8', ...extra}); res.end(JSON.stringify(value)); };
    const cookieName = secure ? '__Host-stepnav-ops' : 'stepnav-ops';
    const cookie = (value, maxAge) => ({'Set-Cookie':`${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`});
    let operator = null, route = '';
    try {
      const local = [`127.0.0.1:${port()}`, `localhost:${port()}`];
      const hosts = publicHost ? [...local, publicHost] : local, origins = [...local.map(host => 'http://' + host), ...(publicOrigin ? [publicOrigin] : [])];
      if (!hosts.includes(req.headers.host)) return send(403, {detail:'이 주소로는 접근할 수 없습니다.'});
      const url = new URL(req.url, 'http://' + req.headers.host);
      // Liveness for a supervisor: says only whether this process and its scheduler are working.
      if (url.pathname === '/healthz' && health) { const state = health(); return send(state.ok ? 200 : 503, state); }
      if (!url.pathname.startsWith('/api/')) {
        const file = ADMIN_FILES[url.pathname];
        if (!file || !['GET', 'HEAD'].includes(req.method)) { res.writeHead(404, base); return res.end('Not found'); }
        res.writeHead(200, {...base, 'Content-Type':file[1] + '; charset=utf-8'});
        return res.end(req.method === 'HEAD' ? undefined : readFileSync(join(fileRoot, file[0])));
      }
      route = `${req.method} ${url.pathname}`;
      const sessionId = (req.headers.cookie ?? '').split(';').map(part => part.trim().split('=')).find(([name]) => name === cookieName)?.[1] ?? null;
      if (auth) operator = auth.session(sessionId);
      // Which way this console is opened; says nothing else to a caller that is not signed in.
      if (route === 'GET /api/session') return send(200, auth ? {mode:'accounts', operator:operator && {name:operator.name, displayName:operator.displayName, role:operator.role}, ready:auth.hasOperators()} : {mode:'token'});
      const signingIn = Boolean(auth) && route === 'POST /api/session';
      if (auth) { if (!operator && !signingIn) return send(401, {detail:'로그인이 필요합니다.'}); }
      else {
        const given = (req.headers.authorization ?? '').replace(/^Bearer /, '');
        if (!token || !given || !sameText(given, token)) return send(401, {detail:'운영자 토큰이 필요합니다.'});
      }
      let body = null;
      if (req.method === 'POST') {
        if (auth ? !origins.includes(req.headers.origin) : req.headers.origin && !origins.includes(req.headers.origin)) return send(403, {detail:'다른 출처의 요청은 받지 않습니다.'});
        if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) return send(415, {detail:'JSON 요청만 받습니다.'});
        const chunks = []; let size = 0;
        for await (const chunk of req) { size += chunk.length; if (size > 65536) return send(413, {detail:'요청이 너무 큽니다.'}); chunks.push(chunk); }
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return send(422, {detail:'올바른 JSON을 입력해 주세요.'}); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return send(422, {detail:'요청 형식을 확인해 주세요.'});
      } else if (req.method !== 'GET') return send(405, {detail:'지원하지 않는 방식입니다.'});
      if (signingIn) {
        const forwarded = trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim() : '';
        const signed = await auth.signIn({name:body.name, password:body.password, remote:forwarded || req.socket.remoteAddress || null});
        return send(200, {operator:{name:signed.operator.name, displayName:signed.operator.displayName, role:signed.operator.role}}, cookie(signed.id, signed.maxAgeSeconds));
      }
      if (auth && route === 'POST /api/session/end') { auth.signOut(sessionId); return send(200, {signedOut:true}, cookie('', 0)); }
      if (auth && req.method === 'POST') {
        if (operator.role !== 'operator') return send(403, {detail:'조회 전용 계정입니다. 변경은 운영자 계정으로 진행해 주세요.'});
        body.by = operator.displayName;
      }
      const candidate = url.pathname.match(/^\/api\/candidates\/([0-9a-f-]{36})(\/decision)?$/);
      const source = url.pathname.match(/^\/api\/sources\/([a-z0-9-]{1,80})\/resume$/);
      let result;
      if (route === 'GET /api/overview') result = actions.overview({ops:ops()});
      else if (candidate && !candidate[2] && req.method === 'GET') result = actions.candidateDetail(candidate[1]);
      else if (candidate?.[2] && req.method === 'POST') result = await actions.decideCandidate({id:candidate[1], command:body.command, by:body.by, note:body.note, category:body.category ?? null, scope:body.scope ?? null});
      else if (route === 'POST /api/candidates/reject') result = await actions.decideMany({ids:body.ids, command:'reject', by:body.by, note:body.note});
      else if (route === 'POST /api/revalidate') result = await actions.revalidate();
      else if (route === 'POST /api/collect') result = await actions.collectNow();
      else if (route === 'POST /api/publish') result = await actions.publishNow({by:body.by, expected:body.expected ?? null});
      else if (route === 'POST /api/rollback') result = await actions.rollbackNow({to:body.to, by:body.by, note:body.note});
      else if (source && req.method === 'POST') result = await actions.resumeSource({id:source[1], by:body.by, note:body.note});
      else if (route === 'POST /api/store/sync') result = actions.syncStore({by:body.by});
      else return send(404, {detail:'존재하지 않는 API입니다.'});
      if (auth && req.method === 'POST') auth.record({event:'change', name:operator.name, route, ...(body.command ? {command:body.command} : {}), ...(body.to ? {to:body.to} : {}), ok:true});
      send(200, result);
    } catch (error) {
      if (auth && operator && req.method === 'POST') auth.record({event:'change', name:operator.name, route, ok:false, status:error.code === 'LOCKED' ? 409 : error.status ?? 500});
      // Refusals carry a status and a message meant for the operator; anything else is reported without internals.
      if (error.code === 'LOCKED') return send(409, {detail:'다른 수집·검토 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.'});
      send(error.status ?? 500, {detail:error.status ? error.message : '요청을 처리하지 못했습니다.'}, error.retryAfter ? {'Retry-After':String(error.retryAfter)} : {});
    }
  };
}

/**
 * Starts the operating environment. Returns {serviceUrl, adminUrl, token, stop(), tickNow(), status(), health()}.
 * everyMinutes: how often the scheduler looks for due sources (each source keeps its own interval).
 * Phase 10 — a host that stays on:
 *   service / console   which servers this process runs (a `service`-only process never writes operating data)
 *   host                the address to listen on; anything but loopback needs operator accounts
 *   accounts            operators sign in (pipeline/auth.mjs) instead of opening the console with the start token
 *   publicOrigin        the console's address behind the reverse proxy, e.g. https://ops.example.kr
 *   onStall             called once when a run has not ended in LOCK_MAX_HOLD_MS (the runner exits so it is restarted)
 *   backup              {dir, everyHours, keep}: a verified backup after a run whenever the newest one is that old
 * Phase 11 — editions (pipeline/editions.mjs):
 *   edition             'public': the service reads only the public store and must be given the public bundle
 *                       (dist-public); 'internal': the full published catalog. A service on a network address has to
 *                       say which one it serves — the full catalog is never opened to a network by default.
 *   publicRoot          the public store; kept up to date by the operating process whenever it is set
 */
export async function startOperations({workerPath = 'dist/server/index.js', servicePort = 8080, adminPort = 8090, everyMinutes = 5, scheduler = true,
  environment = 'production', archive = archiveRoot(), storeRoot = defaultStoreRoot(), opsDir = resolve('.run/ops'), ttlSeconds = 5,
  collector = null, now = undefined, sleep = undefined, log = () => {}, registryEnvironment = 'operational',
  service:serveService = true, console:serveConsole = true, host = '127.0.0.1', accounts = false, publicOrigin = null, trustProxy = false, onStall = null,
  watchdogSeconds = 60, backup = null, appVersion = null, edition = null, publicRoot = publicStoreRoot()} = {}) {
  if (!serveService && !serveConsole && !scheduler) throw Error('Nothing to run: service, console and scheduler are all off');
  if (registryEnvironment === 'staging' && (environment !== 'staging' || serveService || edition || publicRoot || publicOrigin || !LOOPBACK.includes(host))) {
    throw Error('The staging registry requires loopback operation without service or public store');
  }
  if (serveConsole && !accounts && !LOOPBACK.includes(host)) throw Error('The start token is for one machine only; a console on a network address needs operator accounts (--accounts)');
  if (publicOrigin !== null && !/^https?:\/\/[^/]+$/.test(publicOrigin)) throw Error('The console origin must look like https://ops.example.kr');
  if (edition !== null && !['internal', 'public'].includes(edition)) throw Error('The edition must be internal or public');
  if (serveService && !LOOPBACK.includes(host) && !edition) throw Error('A service on a network address must name its edition: --edition public serves only material with a confirmed permission for external use; --edition internal opens the full catalog and is for a closed network only');
  if (edition === 'public') {
    publicRoot = resolve(publicRoot ?? '.run/public');
    if (publicRoot === resolve(storeRoot)) throw Error('The public store and the internal store must be different folders');
    if (serveService) {
      // The bundle carries a catalog of its own (served when the store cannot be read), so it has to be the public build.
      const manifestPath = join(dirname(resolve(workerPath)), '..', 'build-manifest.json');
      const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null;
      if (manifest?.edition !== 'public' || !existsSync(workerPath) || manifest.worker?.sha256 !== createHash('sha256').update(readFileSync(workerPath)).digest('hex')) {
        throw Error('The public edition needs the public service bundle; run: STEPNAV_BUILD_EDITION=public npm run build (dist-public/)');
      }
    }
  }
  if (serveService && !existsSync(workerPath)) throw Error('The service bundle is missing; run: npm run build');
  // A process that only serves students writes nothing: it can run with the data directory mounted read-only.
  const operates = serveConsole || scheduler;
  if (operates) mkdirSync(opsDir, {recursive:true, mode:0o700});
  const stamp = () => now ? now() : new Date().toISOString();
  const state = {pid:process.pid, opsDir, startedAt:stamp(), heartbeatAt:stamp(), environment, everyMinutes, schedulerEnabled:scheduler, ticks:0, lastTick:null, lastStore:null, lastBackup:null, running:false,
    runningSince:null, parts:{service:serveService, console:serveConsole, scheduler}, signIn:serveConsole ? (accounts ? 'accounts' : 'token') : null,
    edition:serveService ? (edition ?? 'internal') : null, publicStore:publicRoot ?? null};
  const record = entry => operates ? appendLog(join(opsDir, 'ops.log'), JSON.stringify({at:stamp(), ...entry})) : log({at:stamp(), ...entry});
  // After a restart the newest scheduled backup is still the last one: show it (checked again) instead of "none".
  if (operates && backup?.dir) {
    try { const newest = listBackups(backup.dir).at(-1); if (newest) state.lastBackup = {at:newest.createdAt, file:newest.path, bytes:newest.bytes, verified:verifyBackup(newest.path).ok}; }
    catch (error) { state.lastBackup = {at:stamp(), error:error.message}; }
  }
  let serviceUrl = null, adminUrl = null;
  const persist = () => { if (operates) atomicWrite(join(opsDir, 'status.json'), JSON.stringify({...state, serviceUrl, adminUrl, storeRoot}, null, 2) + '\n'); };

  if (operates) {
    // A lock left by a process that is gone (a crash, a kill, a container that was replaced) is cleared before the first run.
    const lock = clearAbandonedLock(archive);
    if (lock.cleared) record({event:'lock-cleared', holder:lock.pid ?? null, since:lock.since ?? null, reason:lock.reason ?? 'holder is not running'});
    // The store goes live with what is published before the service takes its first request.
    if (registryEnvironment !== 'staging') state.lastStore = trySyncStore({root:storeRoot, publicRoot, trigger:'startup'});
  }
  let service = null;
  if (serveService) {
    const worker = (await import(pathToFileURL(resolve(workerPath)).href)).default;
    const catalogStore = edition === 'public' ? storeBinding(publicRoot, {edition:'public'}) : storeBinding(storeRoot);
    service = createServer(serviceHandler(worker, {STEPNAV_ENV:environment, STEPNAV_CATALOG:catalogStore, STEPNAV_CATALOG_TTL_SECONDS:String(ttlSeconds)}));
    serviceUrl = `http://${host.includes(':') ? `[${host}]` : host}:${await listen(service, servicePort, host)}`;
  }

  const lastRequests = new Map();
  const tickNow = async (options = {}) => {
    Object.assign(state, {running:true, runningSince:stamp()});
    let summary;
    try { summary = await tickOnce({root:archive, storeRoot, publicRoot, registryEnvironment, lastRequests, ...(collector ? {collector} : {}), ...(now ? {now} : {}), ...options}); }
    catch (error) { summary = {status:'error', error:error.message}; }
    Object.assign(state, {running:false, runningSince:null, ticks:state.ticks + 1, heartbeatAt:stamp(), lastStore:summary.store ?? state.lastStore,
      lastTick:{at:stamp(), trigger:summary.trigger ?? options.trigger, status:summary.status, collected:summary.collected?.length ?? 0, failures:summary.failures?.length ?? 0, newCandidates:summary.newCandidates ?? 0,
        reviewRequired:summary.reviewRequired ?? 0, publication:summary.publication?.status ?? null, store:summary.store?.status ?? null, ...(summary.error ? {error:summary.error} : {})}});
    record({event:'tick', ...state.lastTick});
    if (backup && summary.status !== 'skipped') {
      // A failed backup is reported and never stops the service or the next run.
      try {
        const made = await backupIfDue({out:backup.dir, everyHours:backup.everyHours ?? 24, keep:backup.keep ?? 14, archive, storeRoot, opsDir, appVersion, now:stamp()});
        if (made) { state.lastBackup = {at:made.createdAt, file:made.path, bytes:made.bytes, verified:made.verified}; record({event:'backup', ...state.lastBackup, removed:made.removed.length}); }
      } catch (error) { state.lastBackup = {at:stamp(), error:error.message}; record({event:'backup-failed', error:error.message}); }
    }
    persist();
    log(state.lastTick);
    return summary;
  };
  // Working means: this process answers, no run is stuck, and a scheduler that is on has looked for work recently.
  const health = () => {
    const at = Date.parse(stamp());
    const stuck = state.running && at - Date.parse(state.runningSince) > LOCK_MAX_HOLD_MS;
    const quiet = scheduler && !state.running && at - Date.parse(state.lastTick?.at ?? state.startedAt) > everyMinutes * 60_000 * 3 + 120_000;
    return {ok:!stuck && !quiet, startedAt:state.startedAt, scheduler:scheduler ? (stuck ? 'stuck' : quiet ? 'late' : state.running ? 'running' : 'waiting') : 'off', lastTickAt:state.lastTick?.at ?? null, ticks:state.ticks};
  };

  let token = null, admin = null, adminPortUsed = adminPort;
  if (serveConsole) {
    const tokenFile = join(opsDir, 'admin-token');
    if (accounts) rmSync(tokenFile, {force:true});
    else { token = randomBytes(32).toString('hex'); writeFileSync(tokenFile, token + '\n', {mode:0o600}); }
    const actions = {overview, candidateDetail, decideCandidate, decideMany, revalidate, publishNow, rollbackNow, resumeSource,
      collectNow:async () => consoleCollectionResult(await tickNow({trigger:'manual', force:true})), syncStore:({by} = {}) => registryEnvironment === 'staging'
        ? {status:'failed', error:'격리 스테이징은 운영 저장소에 동기화하지 않습니다.'}
        : publicStoreResult(state.lastStore = trySyncStore({root:storeRoot, publicRoot, trigger:'manual', by:by ?? null}))};
    const scoped = Object.fromEntries(Object.entries(actions).map(([name, action]) => [name, ['collectNow', 'syncStore'].includes(name) ? action
      : (input, options) => action(input, {root:archive, storeRoot, publicRoot, registryEnvironment, ...(now ? {now:now()} : {}), ...options})]));
    scoped.overview = ({ops}) => overview({root:archive, storeRoot, ops, registryEnvironment, ...(now ? {now:now()} : {})});
    scoped.candidateDetail = id => candidateDetail(id, {root:archive, ...(now ? {now:now()} : {})});
    scoped.revalidate = () => revalidate({root:archive, registryEnvironment});
    admin = createServer(adminHandler({token, port:() => adminPortUsed, actions:scoped, health, publicOrigin, trustProxy,
      auth:accounts ? createAuth({opsDir, ...(now ? {clock:() => Date.parse(now())} : {})}) : null,
      ops:() => ({...state, serviceUrl, uptimeMinutes:Math.round((Date.parse(stamp()) - Date.parse(state.startedAt)) / 60000)})}));
    adminPortUsed = await listen(admin, adminPort, host);
    adminUrl = publicOrigin ?? `http://${LOOPBACK.includes(host) ? '127.0.0.1' : host}:${adminPortUsed}`;
  }

  const stopper = new AbortController();
  const loop = scheduler ? runScheduler({everyMinutes, signal:stopper.signal, tick:() => tickNow({trigger:'schedule'}), ...(sleep ? {sleep} : {})}) : Promise.resolve(0);
  // A run that never ends would hold the lock and stop every later one; the supervisor is asked to start this process again.
  let stalled = false;
  const watchdog = onStall && scheduler ? setInterval(() => {
    const state = health();
    if (state.scheduler !== 'stuck' || stalled) return;
    stalled = true;
    record({event:'stalled', ...state});
    onStall(state);
  }, watchdogSeconds * 1000) : null;
  watchdog?.unref();
  record({event:'start', pid:process.pid, serviceUrl, adminUrl, everyMinutes, scheduler, parts:state.parts, signIn:state.signIn, store:state.lastStore?.status ?? null});
  persist();
  return {
    serviceUrl, adminUrl, token, tickNow, health, status:() => ({...state}),
    // The port the console listens on (its public address, when it has one, does not say).
    adminPort:admin ? adminPortUsed : null,
    async stop() {
      stopper.abort();
      clearInterval(watchdog);
      const servers = [service, admin].filter(Boolean);
      await Promise.all(servers.map(server => new Promise(done => { server.close(done); server.closeAllConnections?.(); })));
      await loop.catch(() => {});
      record({event:'stop', ticks:state.ticks});
    }
  };
}
