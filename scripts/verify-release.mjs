// Release gate runner. Runs every automated check on this machine, packages the release and writes
// release/stepnav-<version>/BUILD_RECORD.json with what actually ran and what it returned.
// Nothing is uploaded, deployed or pushed. A check that could not run is recorded as "not run", never as passed.
//   npm run release:verify                       build, tests, data audit, packaging
//   STEPNAV_PLAYWRIGHT_MODULE=… npm run release:verify   …plus Chromium, Firefox and WebKit journeys, audits and performance
//   --online                                     also asks the package registries for known vulnerabilities
import {spawn, spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {serviceVersion, sha256} from './public-files.mjs';
import {buildPublicRelease, buildRelease, checkDemoCopies, checkEarlierReleases} from './release.mjs';

const online = process.argv.includes('--online');
const version = serviceVersion();
// Each candidate keeps its own evidence, and earlier folders are left untouched:
//   1.0.0-rc.1 → phase6, 1.0.0-rc.2 → phase7, 1.1.0-rc.1 (Continuous Data Pipeline) → phase8,
//   1.2.0-rc.1 (Live Data Integration) → phase9, 1.3.0-rc.1 (Production Readiness) → phase10,
//   1.4.0-rc.1 (Pilot Launch preparation) → phase11.
const evidence = 'submission/evidence/phase12';
const screenshots = 'submission/ux-review/phase12';
mkdirSync(evidence, {recursive:true});
const checks = [], log = [];
const started = Date.now();

function run(name, command, args, {env = {}, timeout = 900_000} = {}) {
  const begin = Date.now();
  const result = spawnSync(command, args, {encoding:'utf8', env:{...process.env, ...env}, timeout, maxBuffer:64 * 1024 * 1024});
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  log.push(`\n===== ${name} · ${[command, ...args].join(' ')} · exit ${result.status}${result.error ? ' · ' + result.error.message : ''}\n${output.replace(/^INFO: .*\n/gm, '').slice(-6000)}`);
  return {ok:result.status === 0, output, durationMs:Date.now() - begin};
}
function record(name, required, status, summary, extra = {}) {
  checks.push({name, required, status, summary, ...extra});
  console.log(`${status === 'passed' ? 'PASS' : status === 'failed' ? 'FAIL' : 'SKIP'}  ${name} — ${summary}`);
}
const count = (output, pattern) => Number(output.match(pattern)?.[1] ?? NaN);

// Whether a display is lit (macOS). Phase 10: every WebKit failure of this gate on record happened in a run with no
// lit display, and no run with a lit display has failed, so the gate records the state and keeps the display awake
// while browsers run. It cannot light a display that is not there (lid closed, no external screen): that is recorded.
function displayState() {
  if (process.platform !== 'darwin') return null;
  const read = (command, args) => { try { return spawnSync(command, args, {encoding:'utf8', timeout:10_000}).stdout ?? ''; } catch { return ''; } };
  const assertions = read('pmset', ['-g', 'assertions']);
  if (!assertions) return null;
  return {at:new Date().toISOString(),
    displayOn:/Prevent sleep while display is on/.test(assertions),   // powerd holds this exactly while a display is lit
    lidClosed:/"AppleClamshellState" = Yes/.test(read('ioreg', ['-r', '-k', 'AppleClamshellState', '-d', '4']))};
}
function keepDisplayAwake() {
  if (process.platform !== 'darwin' || process.env.STEPNAV_KEEP_DISPLAY === '0') return () => {};
  try {
    spawnSync('caffeinate', ['-u', '-t', '5'], {timeout:10_000});                      // lights a display that is asleep
    const hold = spawn('caffeinate', ['-d', '-i', '-w', String(process.pid)], {stdio:'ignore'});   // keeps it lit until this process ends
    hold.on('error', () => {});
    return () => { try { hold.kill(); } catch {} };
  } catch { return () => {}; }
}

// 1. Reproducible build: two clean builds must give the same manifest (same bytes for every published file).
const first = run('build (1st)', process.execPath, ['scripts/build.mjs']);
const manifestA = first.ok ? readFileSync('dist/build-manifest.json', 'utf8') : '';
const second = run('build (2nd)', process.execPath, ['scripts/build.mjs']);
const manifestB = second.ok ? readFileSync('dist/build-manifest.json', 'utf8') : '';
const manifest = manifestB ? JSON.parse(manifestB) : null;
record('reproducible build', true, first.ok && second.ok && manifestA === manifestB ? 'passed' : 'failed',
  manifest ? `two builds, identical manifest · worker sha256 ${manifest.worker.sha256.slice(0, 16)}… · ${manifest.web.length} web files` : 'build failed',
  manifest ? {manifestSha256:sha256(manifestB)} : {});

// 2. Automated tests.
const unit = run('JavaScript tests', process.execPath, ['--test', '--test-reporter=tap', ...readdirSync('tests').filter(name => name.endsWith('.test.mjs')).sort().map(name => `tests/${name}`)]);
const unitTotal = count(unit.output, /^# tests (\d+)/m), unitPass = count(unit.output, /^# pass (\d+)/m), unitFail = count(unit.output, /^# fail (\d+)/m);
record('JavaScript tests (npm test)', true, unit.ok && unitFail === 0 && unitPass === unitTotal ? 'passed' : 'failed', `${unitPass}/${unitTotal} passed`, {tests:unitTotal, passed:unitPass, durationMs:unit.durationMs});
const python = existsSync('.venv/bin/python') ? '.venv/bin/python' : 'python3';
const backend = run('Python API tests', python, ['-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_*.py']);
const backendTotal = count(backend.output, /^Ran (\d+) tests?/m);
record('Python API tests (npm run test:backend)', true, backend.ok && /^OK/m.test(backend.output) ? 'passed' : 'failed', `${backend.ok ? backendTotal : 0}/${backendTotal} passed`, {tests:backendTotal, passed:backend.ok ? backendTotal : 0, durationMs:backend.durationMs});

// 3. Operational data.
const auditPath = join(evidence, 'data-audit.json');
const audit = run('data audit', process.execPath, ['scripts/data-audit.mjs', '--strict', '--json', auditPath]);
const auditReport = existsSync(auditPath) ? JSON.parse(readFileSync(auditPath, 'utf8')) : null;
record('operational data audit (strict)', true, audit.ok ? 'passed' : 'failed',
  auditReport ? `${auditReport.catalog?.dataVersion} · ${auditReport.catalog?.live} live programs · ${auditReport.freshness?.stale} stale · ${auditReport.errors.length} errors · ${auditReport.warnings.length} warnings` : 'no report',
  auditReport ? {warnings:auditReport.warnings.map(w => w.message), unknown:auditReport.unknown} : {});
if (existsSync('.run/welfare/state.json')) {
  const verify = run('pipeline verify', process.execPath, ['pipeline/cli.mjs', 'verify']);
  let state = null;
  try { state = JSON.parse(verify.output.slice(verify.output.indexOf('{'))); } catch {}
  record('pipeline release reproducible from the operator archive', true, verify.ok && state?.releaseMatches ? 'passed' : 'failed',
    state ? `${state.runs} collection runs · ${state.originals} archived originals · ${state.reviewed} reviewed · candidate ${state.candidateVersion} = published ${state.publishedVersion}` : 'verify failed');
} else record('pipeline release reproducible from the operator archive', false, 'not run', 'operator archive (.run/welfare) is not on this machine');

// 4. Dependencies (network).
if (online) {
  const npmAudit = run('npm audit', 'npm', ['audit', '--json']);
  let meta = null;
  try { meta = JSON.parse(npmAudit.output.slice(npmAudit.output.indexOf('{'))).metadata; } catch {}
  record('npm dependency audit', false, meta ? (meta.vulnerabilities.total === 0 ? 'passed' : 'failed') : 'not run',
    meta ? `${meta.dependencies.total} packages · ${meta.vulnerabilities.total} known vulnerabilities` : 'registry not reachable');
  const pipAudit = process.env.STEPNAV_PIP_AUDIT;
  if (pipAudit) {
    const result = run('pip-audit', pipAudit, ['-r', 'backend/requirements.lock', '--no-deps', '--disable-pip']);
    record('Python dependency audit', false, result.ok ? 'passed' : 'failed', result.output.match(/No known vulnerabilities found|Found \d+ known vulnerabilit\w+ in \d+ packages?/)?.[0] ?? 'see log');
  } else record('Python dependency audit', false, 'not run', 'set STEPNAV_PIP_AUDIT to a pip-audit executable');
} else {
  record('npm dependency audit', false, 'not run', 'run with --online');
  record('Python dependency audit', false, 'not run', 'run with --online and STEPNAV_PIP_AUDIT');
}

// 5. Real browsers (only when Playwright is available). Engines are recorded one by one.
let playwright = null;
try {
  const path = process.env.STEPNAV_PLAYWRIGHT_MODULE;
  playwright = await import(path ? pathToFileURL(resolve(path)).href : 'playwright');
} catch {}
const engines = (process.env.STEPNAV_BROWSERS || 'chromium,firefox,webkit').split(',').filter(Boolean);
const display = {held:false, before:null, perEngine:{}, after:null};
if (playwright) {
  const releaseDisplay = keepDisplayAwake();
  display.held = process.platform === 'darwin' && process.env.STEPNAV_KEEP_DISPLAY !== '0';
  display.before = displayState();
  for (const engine of engines) {
    const env = {STEPNAV_BROWSER:engine};
    const lit = [displayState()];
    const journey = run(`browser E2E · ${engine}`, process.execPath, ['tests/browser.e2e.mjs'], {env});
    const passes = (journey.output.match(/^PASS /gm) ?? []).length;
    const engineVersion = journey.output.match(/^Engine: (.+)$/m)?.[1] ?? engine;
    record(`browser E2E on dev server + FastAPI · ${engine}`, engine === 'chromium', journey.ok && passes === 6 ? 'passed' : 'failed', `${passes}/6 journeys · ${engineVersion}`, {tests:6, passed:passes, engine:engineVersion});
    const rc = run(`release journey · ${engine}`, process.execPath, ['tests/release.e2e.mjs'], {env:{...env, STEPNAV_SCREENSHOTS:screenshots}});
    const rcPasses = (rc.output.match(/^PASS /gm) ?? []).length;
    record(`release journey on the production bundle · ${engine}`, engine === 'chromium', rc.ok && rcPasses === 2 ? 'passed' : 'failed', `${rcPasses}/2 journeys (desktop, narrow) · ${engineVersion}`, {tests:2, passed:rcPasses, engine:engineVersion});
    // The demo script itself, first visit to erase, before and after the 2026-12-06 deadline, at 320 px and on desktop.
    const demo = run(`final walk-through · ${engine}`, process.execPath, ['tests/demo.e2e.mjs'], {env:{...env, ...(engine === 'chromium' ? {STEPNAV_SCREENSHOTS:join(screenshots, 'demo')} : {})}});
    const demoPasses = (demo.output.match(/^PASS /gm) ?? []).length;
    record(`final service walk-through (demo script, before/after deadline, 320 px + desktop) · ${engine}`, engine === 'chromium', demo.ok && demoPasses === 4 ? 'passed' : 'failed', `${demoPasses}/4 walk-throughs · ${engineVersion}`, {tests:4, passed:demoPasses, engine:engineVersion, emulation:true});
    const a11y = run(`accessibility audit · ${engine}`, process.execPath, ['tests/ui-audit.e2e.mjs'], {env:{...env, STEPNAV_AUDIT_STRICT:'1', STEPNAV_AUDIT_REPORT:join(evidence, `audit-${engine}.json`)}});
    const states = count(a11y.output, /^Audited (\d+) screen states/m);
    record(`automated responsive/accessibility audit (strict) · ${engine}`, engine === 'chromium', a11y.ok && /^PASS strict audit/m.test(a11y.output) ? 'passed' : 'failed',
      `${states} screen states · ${a11y.output.match(/^\{"overflow".*\}$/m)?.[0] ?? 'no summary'}`, {engine:engineVersion, automatedOnly:true});
    // The operator console (Phase 10): token gate, four tabs, candidate and publish dialogs, sign-in, five widths, light and dark.
    const consoleAudit = run(`operator console audit · ${engine}`, process.execPath, ['tests/admin-audit.e2e.mjs'], {env:{...env, STEPNAV_AUDIT_STRICT:'1',
      STEPNAV_AUDIT_REPORT:join(evidence, `console-audit-${engine}.json`), ...(engine === 'chromium' ? {STEPNAV_SCREENSHOTS:join(screenshots, 'console')} : {})}});
    const consoleStates = count(consoleAudit.output, /^Audited (\d+) console states/m);
    record(`operator console responsive/accessibility audit (strict) · ${engine}`, engine === 'chromium', consoleAudit.ok && /^PASS strict console audit/m.test(consoleAudit.output) ? 'passed' : 'failed',
      `${consoleStates} console states · ${consoleAudit.output.match(/^\{"overflow".*\}$/m)?.[0] ?? 'no summary'}`, {engine:engineVersion, automatedOnly:true});
    lit.push(displayState());
    display.perEngine[engine] = lit.every(state => state === null) ? null : lit.every(state => state?.displayOn);
    // A browser check that failed while no display was lit is marked, so the failure is read with that in mind.
    if (display.perEngine[engine] === false) for (const check of checks) if (check.engine === engineVersion || check.name.endsWith(`· ${engine}`)) {
      check.displayOff = true;
      if (check.status === 'failed') check.summary += ' · no display was lit during this run (see docs/RELEASE_GATE.md, "화면이 꺼진 상태")';
    }
  }
  if (engines.includes('chromium')) {
    const perf = run('performance', process.execPath, ['tests/perf.e2e.mjs'], {env:{STEPNAV_PERF_STRICT:'1', STEPNAV_PERF_REPORT:join(evidence, 'performance-gate.json'), ...(process.env.STEPNAV_PERF_BASELINE ? {STEPNAV_PERF_BASELINE:process.env.STEPNAV_PERF_BASELINE} : {})}});
    record('performance budgets (Chromium, emulated slow phone)', false, perf.ok ? 'passed' : 'failed', perf.output.match(/^budgets: .*$/m)?.[0] ?? 'no result', {emulation:true});
  }
  display.after = displayState();
  releaseDisplay();
  if (display.before) console.log(`      display lit: before ${display.before.displayOn}, after ${display.after?.displayOn}, lid closed ${display.before.lidClosed}`);
} else {
  for (const name of ['browser E2E', 'release journey on the production bundle', 'final service walk-through', 'automated responsive/accessibility audit', 'operator console responsive/accessibility audit', 'performance budgets']) {
    record(name, false, 'not run', 'Playwright is not installed here (see README)');
  }
}

// 6. Package. Evidence written above is included in the evidence archive; operations archives are inspected inside buildRelease.
writeFileSync(join(evidence, 'verification-log.txt'), `StepNav ${version} release verification · ${new Date().toISOString()}\n${log.join('\n')}\n`);
let release = null, publicRelease = null, packaging = 'failed', packageSummary = '';
try {
  release = buildRelease();
  const again = buildRelease({out:join(release.dir, '.repro')});
  const publicBuild = run('public build', process.execPath, ['scripts/build.mjs'], {env:{STEPNAV_BUILD_EDITION:'public'}});
  if (!publicBuild.ok) throw Error('Public edition build failed');
  publicRelease = buildPublicRelease({out:join(release.dir,'public'),mtime:release.mtime});
  const publicAgain = buildPublicRelease({out:join(again.dir,'public'),mtime:again.mtime});
  if (JSON.stringify(publicAgain) !== JSON.stringify(publicRelease)) throw Error('Public package is not reproducible');
  const stable = ['web','worker','api','source'].every(name => {
    const pick = list => list.find(a => a.file.endsWith(`-${name}.tar.gz`))?.sha256;
    return pick(release.artifacts) && pick(release.artifacts) === pick(again.artifacts);
  });
  spawnSync('rm', ['-rf', join(release.dir, '.repro')]);
  packaging = stable ? 'passed' : 'failed';
  packageSummary = `${release.artifacts.length} internal, development and evidence archives · ${publicRelease.artifacts.length} public archives verified · ${publicRelease.withheld} internal programs withheld from the public package`;
} catch (error) { packageSummary = error.message; }
record('release package (separated, inspected, reproducible)', true, packaging, packageSummary);

// 6b. Earlier release candidates on this machine are still byte-for-byte what was recorded for them.
const earlier = checkEarlierReleases();
for (const item of earlier) {
  record(`earlier release preserved · ${item.version}`, item.status !== 'not run', item.status, item.summary);
}
// 6c. The contest demo is managed apart from this service: its local copies are as they were recorded, and (with
// --online) the public demo still answers as the frozen contest version. Read-only; nothing is sent to it.
const demoCopies = checkDemoCopies();
for (const item of demoCopies) record(`contest demo copy untouched · ${item.directory}`, item.status !== 'not run', item.status, item.summary);
let demoLive = null;
if (online && existsSync('scripts/demo-freeze.json')) {
  const expected = JSON.parse(readFileSync('scripts/demo-freeze.json', 'utf8')).live;
  try {
    const response = await fetch(expected.url, {signal:AbortSignal.timeout(15_000), headers:{'User-Agent':'release-gate'}});
    const health = await response.json();
    const same = ['version', 'environment', 'dataset', 'dataVersion'].every(key => health[key] === expected[key]);
    demoLive = {status:response.status, version:health.version, environment:health.environment, dataset:health.dataset, dataVersion:health.dataVersion};
    record('contest demo still serves the frozen version (public address, read-only)', false, response.ok && same ? 'passed' : 'failed',
      `${health.version} · ${health.environment} · ${health.dataset} · ${health.dataVersion}`);
  } catch (error) { record('contest demo still serves the frozen version (public address, read-only)', false, 'not run', 'not reachable: ' + error.message); }
} else record('contest demo still serves the frozen version (public address, read-only)', false, 'not run', 'run with --online');

// 7. Build record.
const required = checks.filter(check => check.required);
const gate = required.every(check => check.status === 'passed') ? (checks.some(check => check.status === 'failed') ? 'failed' : checks.some(check => check.status === 'not run') ? 'passed-with-unrun-checks' : 'passed') : 'failed';
const tool = (command, args) => (spawnSync(command, args, {encoding:'utf8'}).stdout || '').trim();
const totals = {
  javascript:unitTotal, python:backendTotal,
  browserJourneysPerEngine:12,
  enginesRun:[...new Set(checks.filter(check => check.engine && check.status === 'passed').map(check => check.engine))]
};
const buildRecord = {
  service:'stepnav', version, dataVersion:manifest?.dataVersion ?? null, recordedAt:new Date().toISOString(), durationMs:Date.now() - started,
  gate, distribution:'none — local package only; no deployment, no upload, no Git push was performed',
  toolchain:{node:process.version, npm:tool('npm', ['--version']), python:tool(python, ['--version']), platform:`${process.platform} ${process.arch}`},
  build:manifest, artifacts:release?.artifacts ?? [], publicRelease, earlierReleases:earlier, contestDemo:{copies:demoCopies, live:demoLive}, display, checks, totals,
  notVerifiedHere:[
    'physical phones and tablets (only desktop engines and emulated viewports were used)',
    'mobile Safari on iOS (desktop WebKit is a different product)',
    'screen readers and other assistive technology (the accessibility audit is an automated measurement)',
    'usability with real students (docs/PHASE11_USABILITY_TEST.md is a plan; no session was held)',
    'whether each official page still says what was recorded (a person re-reads them; see docs/DATA_OPERATIONS.md)',
    'the hosting platform itself: a server, a domain and a certificate from a public authority — the TLS proxy was run on this machine with its internal authority only, so issuance and renewal by Let\'s Encrypt were not exercised',
    'the hosted operating environment (deploy/): the container image, compose file and off-host backup scripts were run on this machine only (the storage was a local S3 stand-in), never on a server or a storage provider; the systemd units were syntax-checked, not run',
    'operator approval of the collection candidates and external permission from the university',
    'the operator console with real devices, real operators or assistive technology (automated measurement in desktop engines only)',
    'print preview'
  ]
};
if (release) {
  writeFileSync(join(release.dir, 'BUILD_RECORD.json'), JSON.stringify(buildRecord, null, 2) + '\n');
  writeFileSync(join(evidence, 'build-record.json'), JSON.stringify(buildRecord, null, 2) + '\n');
}
console.log(`\nRelease gate: ${gate.toUpperCase()} · ${checks.filter(c => c.status === 'passed').length} passed, ${checks.filter(c => c.status === 'failed').length} failed, ${checks.filter(c => c.status === 'not run').length} not run` +
  (release ? `\nRecord: ${join(release.dir, 'BUILD_RECORD.json')}` : ''));
if (gate === 'failed') process.exitCode = 1;
