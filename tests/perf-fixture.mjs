// Response times on the public synthetic data, measured the way tests/perf.e2e.mjs measures the engine (20 warm-up
// calls, then N timed calls; median and p95). tests/perf.e2e.mjs needs the operating build (dist/, data/catalog.json);
// this file needs only `npm run build:fixture`. It reports numbers and asserts nothing, except with STEPNAV_PERF_STRICT=1
// (then the nodePlanMs budget of tests/perf.e2e.mjs applies).
//   1. engine cost in Node on the 9-program synthetic catalog
//   2. the synthetic Worker called in-process (no network): routing + JSON, the server-side cost of each API
//   3. the same API over HTTP on 127.0.0.1 (STEPNAV_PERF_PORT, default 8243): adds the loopback HTTP stack
// The synthetic catalog is small; these are not the operating catalog's numbers and say nothing about a real network.
//   STEPNAV_PERF_SAMPLES=200   timed calls per measurement      STEPNAV_PERF_REPORT=file.json   write the raw report
import {createServer} from 'node:http';
import {readFileSync, writeFileSync} from 'node:fs';
import {cpus, platform, release} from 'node:os';
import {pathToFileURL} from 'node:url';
import {assertCatalog} from '../lib/catalog.js';
import {evaluate, recommend} from '../lib/engine.js';
import {planWelfareRoutes} from '../lib/welfare-router.js';

const root = new URL('../', import.meta.url);
const samples = Number(process.env.STEPNAV_PERF_SAMPLES || 200);
const port = Number(process.env.STEPNAV_PERF_PORT || 8243);
const round = (value, digits = 3) => Math.round(value * 10 ** digits) / 10 ** digits;
async function time(work, count = samples) {
  for (let i = 0; i < 20; i++) await work();
  const values = [];
  for (let i = 0; i < count; i++) { const start = performance.now(); await work(); values.push(performance.now() - start); }
  values.sort((a, b) => a - b);
  return {medianMs:round(values[Math.floor(count / 2)]), p95Ms:round(values[Math.floor(count * 0.95)]), maxMs:round(values.at(-1)), samples:count};
}

const text = readFileSync(new URL('tests/fixtures/synthetic-catalog.json', root), 'utf8');
const catalog = JSON.parse(text);
const profile = {schoolId:'synthetic-univ', enrollment:'enrolled'};
const now = new Date('2026-12-03T10:00:00+09:00');
const goal = {destination:'지원금', targets:[], category:'all'};

const engine = {
  parseAndValidateCatalog:await time(() => assertCatalog(JSON.parse(text))),
  evaluateAllPrograms:await time(() => catalog.programs.forEach(program => evaluate(program, profile, now))),
  searchRanking:await time(() => recommend(catalog, {profile, destination:'지원금', now})),
  planCompositeRoutes:await time(() => planWelfareRoutes(catalog, {profile, goal, progress:{}, now}))
};
// The same nine programs copied 100 times under new ids (900 programs, same relations): how the cost grows with size.
const scaled = {...catalog, programs:Array.from({length:100}, (_, copy) => catalog.programs.map(program => ({...program, id:`${program.id}-copy${copy}`,
  steps:program.steps.map(step => ({...step, id:`${step.id}-copy${copy}`}))}))).flat()};
engine.searchRanking900 = await time(() => recommend(scaled, {profile, destination:'지원금', now}), 50);
engine.planCompositeRoutes900 = await time(() => planWelfareRoutes(scaled, {profile, goal, progress:{}, now}), 50);

const worker = (await import(pathToFileURL(new URL('dist-fixture/server/index.js', root).pathname).href)).default;
const env = {STEPNAV_ENV:'development'};
const calls = {
  'GET /api/health':() => ['/api/health'],
  'GET /api/catalog':() => ['/api/catalog'],
  'GET /api/programs?q=':() => ['/api/programs?school_id=synthetic-univ&q=' + encodeURIComponent('가상')],
  'POST /api/evaluate':() => ['/api/evaluate', {programId:'synthetic-grant-a', profile}],
  'POST /api/routes/plan':() => ['/api/routes/plan', {profile, goal:{destination:'지원금'}, now:now.toISOString()}]
};
const request = (origin, [path, body]) => new Request(origin + path, body ? {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body)} : {});
const inProcess = {};
for (const [name, call] of Object.entries(calls)) {
  inProcess[name] = await time(async () => {
    const response = await worker.fetch(request('http://127.0.0.1', call()), env, {});
    if (!response.ok) throw Error(name + ' answered ' + response.status);
    await response.arrayBuffer();
  });
}

// Over HTTP: the same handler the preview uses, on a loopback port inside the assigned range.
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const response = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, {method:req.method, headers:req.headers,
    body:['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks)}), env, {});
  const body = Buffer.from(await response.arrayBuffer());
  res.writeHead(response.status, {...Object.fromEntries(response.headers), 'content-length':String(body.length)});
  res.end(body);
});
await new Promise((done, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', done); });
const http = {};
try {
  for (const [name, call] of Object.entries(calls)) {
    http[name] = await time(async () => {
      const response = await fetch(request(`http://127.0.0.1:${port}`, call()));
      if (!response.ok) throw Error(name + ' answered ' + response.status);
      await response.arrayBuffer();
    });
  }
} finally { await new Promise(done => { server.close(done); server.closeAllConnections?.(); }); }

const report = {measuredAt:new Date().toISOString(), node:process.version, platform:`${platform()} ${release()}`, cpu:cpus()[0]?.model ?? null,
  data:{dataset:catalog.dataset, programs:catalog.programs.length, relations:catalog.relations.length}, method:'20 warm-up calls, then timed calls; median / p95 / max in ms',
  engine, workerInProcess:inProcess, workerHttpLoopback:http};
if (process.env.STEPNAV_PERF_REPORT) writeFileSync(process.env.STEPNAV_PERF_REPORT, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
if (process.env.STEPNAV_PERF_STRICT === '1' && engine.planCompositeRoutes.medianMs > 50) { console.error('planCompositeRoutes is over its 50 ms budget'); process.exitCode = 1; }
