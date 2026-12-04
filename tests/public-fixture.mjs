// Extracted unchanged synthetic cases from rc.2 welfare-router.test.mjs. No real catalog required.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertCatalog} from '../lib/catalog.js';
import {dependencyCycles, journeySnapshot, planWelfareRoutes, progressOf, replanWelfareRoute, OFFICIAL_NOTICE} from '../lib/welfare-router.js';
import {catalogVersion} from '../scripts/catalog-version.mjs';

const synthetic = JSON.parse(readFileSync(new URL('./fixtures/synthetic-catalog.json', import.meta.url)));
const now = new Date('2026-12-03T10:00:00+09:00');
const ids = route => route.stops.map(s => s.programId);
const stop = (route, id) => route.stops.find(s => s.programId === id);
const allStops = plan => plan.routes.flatMap(r => r.stops);


// ------------------------------------------------------------ synthetic verification data
const synthEnrolled = {schoolId:'synthetic-univ', enrollment:'enrolled'};

test('synthetic fixture is versioned, validated and clearly separated from operational data', () => {
  assert.equal(synthetic.dataset, 'synthetic');
  assert.equal(catalogVersion(synthetic), synthetic.dataVersion);
  assertCatalog(synthetic);
  assert(synthetic.programs.every(p => p.id.startsWith('synthetic-') && p.synthetic && new URL(p.source).hostname.endsWith('.invalid')));
  assert.throws(() => assertCatalog({...synthetic, dataset:'operational'}), /dataset\.synthetic/);
  const build = readFileSync(new URL('../scripts/build.mjs', import.meta.url), 'utf8');
  assert(!build.includes('fixtures'));
});

test('a confirmed exclusive pair never shares a route and yields an alternative route instead', () => {
  const plan = planWelfareRoutes(synthetic, {profile:synthEnrolled, goal:{destination:'지원금'}, now});
  for (const route of plan.routes) assert(!(ids(route).includes('synthetic-grant-a') && ids(route).includes('synthetic-grant-b')));
  assert(plan.routes.some(r => ids(r).includes('synthetic-grant-a')));
  const alt = plan.routes.find(r => ids(r).includes('synthetic-grant-b'));
  assert(alt.strategies.some(id => id.endsWith('-alt')));
});

test('a deadline that confirmed lead times cannot meet is reported as unreachable', () => {
  const plan = planWelfareRoutes(synthetic, {profile:synthEnrolled, goal:{targets:['synthetic-fast-grant','synthetic-grant-b']}, now});
  assert.equal(plan.excluded.find(e => e.programId === 'synthetic-fast-grant').code, 'deadline_unreachable');
  assert(!allStops(plan).some(s => s.programId === 'synthetic-fast-grant'));
  const early = planWelfareRoutes(synthetic, {profile:synthEnrolled, goal:{targets:['synthetic-fast-grant']}, now:new Date('2026-11-28T10:00:00+09:00')});
  const route = early.routes[0];
  assert.deepEqual(ids(route), ['synthetic-orientation','synthetic-fast-grant']);
  assert.equal(stop(route, 'synthetic-fast-grant').earliestFinishDays, 3);
});

test('dependency cycles are detected and their programs are reported as impossible to complete', () => {
  assert.deepEqual(dependencyCycles(synthetic), [['synthetic-loop-x','synthetic-loop-y']]);
  const plan = planWelfareRoutes(synthetic, {profile:synthEnrolled, goal:{destination:'지원금'}, now});
  assert.deepEqual(plan.cycles, [['synthetic-loop-x','synthetic-loop-y']]);
  for (const id of ['synthetic-loop-x','synthetic-loop-y']) assert.equal(plan.excluded.find(e => e.programId === id).code, 'cycle');
  assert(!allStops(plan).some(s => s.programId.startsWith('synthetic-loop')));
});

test('a contradiction between a requirement and a status change is an infeasible route, not a silent order', () => {
  const data = structuredClone(synthetic);
  data.relations.push({id:'synthetic-health-after-leave', type:'requires', from:'synthetic-leave', to:'synthetic-health', certainty:'confirmed', synthetic:true,
    source:'https://synthetic.invalid/r', evidence:'가상', checkedAt:'2026-12-01'});
  const plan = planWelfareRoutes(data, {profile:synthEnrolled, goal:{targets:['synthetic-health']}, now});
  assert.equal(plan.routes.length, 0);
  assert.equal(plan.infeasible[0].code, 'cycle');
  assert.deepEqual(plan.infeasible[0].programs, ['synthetic-health','synthetic-leave']);
});

test('unconfirmed relations are surfaced as Unknown warnings and lower the route score', () => {
  const plan = planWelfareRoutes(synthetic, {profile:synthEnrolled, goal:{targets:['synthetic-grant-b','synthetic-health']}, now});
  const route = plan.routes.find(r => ids(r).includes('synthetic-grant-b') && ids(r).includes('synthetic-health'));
  const warning = route.warnings.find(w => w.relation === 'synthetic-b-health-limit');
  assert.equal(warning.certainty, 'unknown');
  assert(route.metrics.unknownRelations >= 1);
  assert(route.cons.some(text => text.includes('확인되지 않았어요')));
});

test('synthetic data change: a removed program and a changed rule are both explained on replan', () => {
  const plan = planWelfareRoutes(synthetic, {profile:synthEnrolled, goal:{destination:'지원금'}, now});
  const route = plan.routes.find(r => ids(r).includes('synthetic-grant-a'));
  const previous = journeySnapshot(synthetic, plan, route, synthEnrolled);
  const changed = structuredClone(synthetic);
  changed.programs = changed.programs.filter(p => p.id !== 'synthetic-orientation');
  changed.relations = changed.relations.filter(r => !JSON.stringify(r).includes('synthetic-orientation'));
  changed.programs.find(p => p.id === 'synthetic-grant-a').rules[0] = {...changed.programs.find(p => p.id === 'synthetic-grant-a').rules[0], allowed:['leave'], excluded:['enrolled','graduate']};
  changed.dataVersion = catalogVersion(changed);
  const result = replanWelfareRoute(changed, {previous, profile:synthEnrolled, now, progress:{'synthetic-grant-a':{phase:'paused', confirmed:['synthetic-grant-a-0']}}});
  const byCode = Object.fromEntries(result.replan.changes.map(c => [c.programId ?? 'catalog', c.code]));
  assert.equal(byCode.catalog, 'catalog_updated');
  assert.equal(byCode['synthetic-grant-a'], 'condition_changed');
  if (previous.stops.includes('synthetic-orientation')) assert.equal(byCode['synthetic-orientation'], 'program_removed');
  assert.equal(result.replan.preserved.find(p => p.programId === 'synthetic-grant-a').confirmed, 1);
});
