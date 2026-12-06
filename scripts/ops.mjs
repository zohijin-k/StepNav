// Starts StepNav's operating environment. Nothing here uploads or deploys anything.
//
// On this machine (Phase 9) — everything in one process, 127.0.0.1 only, console opened with a per-start token:
//   npm run build && npm run ops
//   npm run ops -- --every 5 --port 8080 --admin-port 8090      scheduler looks for due sources every 5 minutes
//   npm run ops -- --no-scheduler                               service and console only
//
// On a host that stays on (Phase 10) — two processes over one data directory, started by a supervisor that restarts
// them (deploy/compose.yaml, deploy/systemd/). The working directory is the data directory; the code is elsewhere:
//   node /app/scripts/ops.mjs --role service --host 0.0.0.0                       students' service only
//   node /app/scripts/ops.mjs --role ops --host 0.0.0.0 --accounts --origin https://ops.example.kr
//                                                                                scheduler + operator console
// The same settings can come from the environment: STEPNAV_OPS_ROLE, STEPNAV_BIND, STEPNAV_OPS_ACCOUNTS=1,
// STEPNAV_OPS_ORIGIN, STEPNAV_TRUST_PROXY=1, STEPNAV_WORKER (path of the built service bundle), and for the scheduled
// backup STEPNAV_BACKUP_DIR (a folder; unset = no scheduled backup), STEPNAV_BACKUP_HOURS (24), STEPNAV_BACKUP_KEEP (14).
//
// Editions (Phase 11): --edition public (STEPNAV_EDITION) serves only material with a confirmed permission for external
// use — the public bundle (dist-public/, built with STEPNAV_BUILD_EDITION=public) reading the public store
// (STEPNAV_PUBLIC_STORE, default .run/public). A service on a network address must name its edition. Without the
// option the local setup is what it was: the full published catalog on 127.0.0.1, which is the internal review copy.
//
// The service reads the published catalog from the catalog store (.run/published), so a publication made by the
// scheduler, the console or the CLI is served without rebuilding. Ctrl+C (or SIGTERM) stops everything.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';
import {startOperations} from '../pipeline/ops-server.mjs';
import {environmentName} from './public-files.mjs';

const {values} = parseArgs({options:{port:{type:'string'}, 'admin-port':{type:'string'}, every:{type:'string'}, 'no-scheduler':{type:'boolean'},
  role:{type:'string'}, host:{type:'string'}, accounts:{type:'boolean'}, origin:{type:'string'}, worker:{type:'string'}, edition:{type:'string'}}});
const number = (value, fallback, name) => {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) throw Error(`${name} must be a positive whole number`);
  return parsed;
};
const on = value => ['1', 'true', 'yes'].includes(String(value ?? '').toLowerCase());
try {
  const role = values.role ?? process.env.STEPNAV_OPS_ROLE ?? 'all';
  if (!['all', 'service', 'ops'].includes(role)) throw Error('--role must be all, service or ops');
  const edition = values.edition || process.env.STEPNAV_EDITION || null;
  if (edition !== null && !['internal', 'public'].includes(edition)) throw Error('--edition must be internal or public');
  // Every place that brings the catalog store up to date (ticks, the console, a publication) then keeps the public one too.
  if (edition === 'public' && !process.env.STEPNAV_PUBLIC_STORE) process.env.STEPNAV_PUBLIC_STORE = resolve('.run/public');
  const bundle = edition === 'public' ? 'dist-public' : 'dist';
  const scheduler = role !== 'service' && !values['no-scheduler'];
  const accounts = Boolean(values.accounts) || on(process.env.STEPNAV_OPS_ACCOUNTS);
  // Next to this script when the working directory is a data directory without a build of its own.
  const worker = values.worker ?? process.env.STEPNAV_WORKER ?? (role === 'all' ? `${bundle}/server/index.js` : fileURLToPath(new URL(`../${bundle}/server/index.js`, import.meta.url)));
  const operations = await startOperations({
    workerPath:worker, service:role !== 'ops', console:role !== 'service', scheduler, edition,
    ...(process.env.STEPNAV_PUBLIC_STORE ? {publicRoot:resolve(process.env.STEPNAV_PUBLIC_STORE)} : {}),
    host:values.host ?? process.env.STEPNAV_BIND ?? '127.0.0.1', accounts, publicOrigin:values.origin || process.env.STEPNAV_OPS_ORIGIN || null, trustProxy:on(process.env.STEPNAV_TRUST_PROXY),
    servicePort:number(values.port ?? process.env.STEPNAV_WEB_PORT, 8080, '--port'), adminPort:number(values['admin-port'] ?? process.env.STEPNAV_ADMIN_PORT, 8090, '--admin-port'),
    everyMinutes:number(values.every ?? process.env.STEPNAV_TICK_MINUTES, 5, '--every'),
    environment:environmentName(process.env.STEPNAV_ENV, 'production'),
    appVersion:JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
    backup:role !== 'service' && process.env.STEPNAV_BACKUP_DIR ? {dir:resolve(process.env.STEPNAV_BACKUP_DIR),
      everyHours:number(process.env.STEPNAV_BACKUP_HOURS, 24, 'STEPNAV_BACKUP_HOURS'), keep:number(process.env.STEPNAV_BACKUP_KEEP, 14, 'STEPNAV_BACKUP_KEEP')} : null,
    log:tick => console.log(JSON.stringify(tick)),
    // A run that never ends is not waited for: the process exits and the supervisor starts a new one, which clears the lock.
    onStall:state => { console.error(JSON.stringify({event:'stalled', ...state})); process.exit(70); }
  });
  console.error([
    role === 'all' && !accounts ? `StepNav 운영 환경 (이 기기 전용, 127.0.0.1)` : `StepNav 운영 환경 (역할: ${role})`,
    operations.serviceUrl ? `  서비스      ${operations.serviceUrl}  (${edition === 'public' ? '공개용 카탈로그: 외부 제공 권한이 확인된 자료만' : '내부 검토용 카탈로그: 승인된 전체 자료'})` : null,
    // The token travels in the fragment, which browsers do not send to a server or write to its log.
    operations.adminUrl ? `  운영자 콘솔  ${operations.adminUrl}${operations.token ? '/#token=' + operations.token : ' (운영자 계정으로 로그인)'}` : null,
    role === 'service' ? null : `  예약 수집    ${scheduler ? '켜짐 — 수집 허용 출처만 요청합니다' : '꺼짐'}`,
    `  Ctrl+C로 중지합니다.`].filter(Boolean).join('\n'));
  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    // A run in progress is given time to finish; a supervisor's own timeout ends the wait.
    await operations.stop();
    process.exit(0);
  });
  // Anything unexpected ends the process instead of leaving it half-working; the supervisor restarts it.
  for (const event of ['uncaughtException', 'unhandledRejection']) process.on(event, error => {
    console.error(JSON.stringify({event, message:error?.message ?? String(error)}));
    process.exit(1);
  });
} catch (error) { console.error(error.message); process.exitCode = 1; }
