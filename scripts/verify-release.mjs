// Release gate runner. Runs every automated check on this machine, packages the release and writes
// release/stepnav-<version>/BUILD_RECORD.json with what actually ran and what it returned.
// Nothing is uploaded, deployed or pushed. A check that could not run is recorded as "not run", never as passed.
//   npm run release:verify                       build, tests, data audit, packaging
//   STEPNAV_PLAYWRIGHT_MODULE=… npm run release:verify   …plus Chromium, Firefox and WebKit journeys, audits and performance
//   --online                                     also asks the package registries for known vulnerabilities
import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {serviceVersion, sha256} from './public-files.mjs';
import {buildRelease, checkEarlierReleases} from './release.mjs';

const online = process.argv.includes('--online');
const version = serviceVersion();
// Each candidate keeps its own evidence: rc.1 → phase6 (left untouched), rc.2 → phase7.
const evidence = 'submission/evidence/phase7';
const screenshots = 'submission/ux-review/phase7';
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
if (playwright) {
  for (const engine of engines) {
    const env = {STEPNAV_BROWSER:engine};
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
  }
  if (engines.includes('chromium')) {
    const perf = run('performance', process.execPath, ['tests/perf.e2e.mjs'], {env:{STEPNAV_PERF_STRICT:'1', STEPNAV_PERF_REPORT:join(evidence, 'performance-gate.json'), ...(process.env.STEPNAV_PERF_BASELINE ? {STEPNAV_PERF_BASELINE:process.env.STEPNAV_PERF_BASELINE} : {})}});
    record('performance budgets (Chromium, emulated slow phone)', false, perf.ok ? 'passed' : 'failed', perf.output.match(/^budgets: .*$/m)?.[0] ?? 'no result', {emulation:true});
  }
} else {
  for (const name of ['browser E2E', 'release journey on the production bundle', 'final service walk-through', 'automated responsive/accessibility audit', 'performance budgets']) {
    record(name, false, 'not run', 'Playwright is not installed here (see README)');
  }
}

// 6. Package. Evidence written above is included in the evidence archive; operations archives are inspected inside buildRelease.
writeFileSync(join(evidence, 'verification-log.txt'), `StepNav ${version} release verification · ${new Date().toISOString()}\n${log.join('\n')}\n`);
let release = null, packaging = 'failed', packageSummary = '';
try {
  release = buildRelease();
  const again = buildRelease({out:join(release.dir, '.repro')});
  const stable = ['web','worker','api','source'].every(name => {
    const pick = list => list.find(a => a.file.endsWith(`-${name}.tar.gz`))?.sha256;
    return pick(release.artifacts) && pick(release.artifacts) === pick(again.artifacts);
  });
  spawnSync('rm', ['-rf', join(release.dir, '.repro')]);
  packaging = stable ? 'passed' : 'failed';
  packageSummary = `${release.artifacts.length} archives · operations archives inspected · web/worker/api/source byte-identical when packaged twice`;
} catch (error) { packageSummary = error.message; }
record('release package (separated, inspected, reproducible)', true, packaging, packageSummary);

// 6b. Earlier release candidates on this machine are still byte-for-byte what was recorded for them.
const earlier = checkEarlierReleases();
for (const item of earlier) {
  record(`earlier release preserved · ${item.version}`, item.status !== 'not run', item.status, item.summary);
}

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
  build:manifest, artifacts:release?.artifacts ?? [], earlierReleases:earlier, checks, totals,
  notVerifiedHere:[
    'physical phones and tablets (only desktop engines and emulated viewports were used)',
    'mobile Safari on iOS (desktop WebKit is a different product)',
    'screen readers and other assistive technology (the accessibility audit is an automated measurement)',
    'usability with real students',
    'whether each official page still says what was recorded (a person re-reads them; see docs/DATA_OPERATIONS.md)',
    'the hosting platform itself: TLS, compression, HTTP/2, environment binding and custom domain',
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
