// Phase 4 routing engine. Operational scenarios use the published catalog (official sources, fixed clock);
// synthetic scenarios use tests/fixtures/synthetic-catalog.json, which never ships with the service.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertCatalog} from '../lib/catalog.js';
import {dependencyCycles, journeySnapshot, planWelfareRoutes, progressOf, replanWelfareRoute, OFFICIAL_NOTICE} from '../lib/welfare-router.js';
import {catalogVersion} from '../scripts/catalog-version.mjs';

const catalog = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url)));
const synthetic = JSON.parse(readFileSync(new URL('./fixtures/synthetic-catalog.json', import.meta.url)));
const now = new Date('2026-12-03T10:00:00+09:00');
const afterJPoint = new Date('2026-12-07T09:00:00+09:00');
const enrolledCs = {schoolId:'jbnu', enrollment:'enrolled', year:'2', major:'cs', interests:['aid']};
const ids = route => route.stops.map(s => s.programId);
const stop = (route, id) => route.stops.find(s => s.programId === id);
const allStops = plan => plan.routes.flatMap(r => r.stops);

// ------------------------------------------------------------ operational data
test('composite scholarship route links several official programs and puts the nearest deadline first', () => {
  const plan = planWelfareRoutes(catalog, {profile:enrolledCs, goal:{destination:'장학금'}, now});
  assert(plan.routes.length >= 2);
  const best = plan.routes[0];
  assert.equal(best.recommended, true);
  assert(best.strategies.includes('balanced'));
  assert(best.stops.length >= 3);
  assert.equal(best.stops[0].programId, 'j-point');
  assert.equal(best.stops[0].deadline.days, 3);
  assert.equal(best.position.current, 'j-point');
  assert.equal(best.position.nextAction.stepId, 'j-point-0');
  assert.equal(best.position.goal, best.stops.at(-1).programId);
  for (const route of plan.routes) {
    assert(route.pros.length + route.cons.length > 0);
    assert.equal(route.score >= 0, true);
    for (const s of route.stops) assert(s.reasons.length && Object.keys(s.factors).length === 6);
  }
  assert.equal(new Set(plan.routes.map(ids).map(x => x.join('>'))).size, plan.routes.length);
});

test('identical input yields an identical plan, including IDs and ordering', () => {
  const options = {profile:enrolledCs, goal:{destination:'장학금'}, now};
  const a = planWelfareRoutes(catalog, options);
  const b = planWelfareRoutes(catalog, {profile:{...enrolledCs}, goal:{destination:'장학금'}, now:new Date(+now)});
  assert.deepEqual(a, b);
  assert.match(a.planId, /^plan-[0-9a-f]{8}$/);
  assert.notEqual(planWelfareRoutes(catalog, {...options, now:afterJPoint}).planId, a.planId);
  assert.deepEqual(planWelfareRoutes(catalog, {...options, profile:{...enrolledCs, interests:['aid']}}), a);
});

test('Unknown conditions stay unknown: no stop is promoted to eligible without official evidence', () => {
  const plan = planWelfareRoutes(catalog, {profile:enrolledCs, goal:{destination:'장학금'}, now});
  const campus = allStops(plan).find(s => s.programId === 'campus-scholarships');
  assert.equal(campus.eligibility, 'unknown');
  assert.equal(campus.status, 'check');
  assert(campus.missing.length > 0);
  assert(campus.factors.certainty < 100);
  assert(campus.reasons.some(r => r.code === 'unknown' && r.label.includes('확정하지 않았어요')));
  assert(campus.warnings.some(w => w.code === 'possible_prerequisite' && w.certainty === 'unknown'));
  for (const s of allStops(plan)) {
    assert.deepEqual(s.official, {application:'unverified', decision:'unverified'});
    assert(s.reasons.some(r => r.code === 'benefit' && r.label.includes('혜택 규모는 공식 확인 전까지')));
    if (s.eligibility !== 'eligible') assert.notEqual(s.status, 'matched');
  }
});

test('confirmed KOSAF tuition cap is a route warning, never a silent exclusion', () => {
  const plan = planWelfareRoutes(catalog, {profile:enrolledCs, goal:{destination:'장학금'}, now});
  const warned = plan.routes.find(r => r.warnings.some(w => w.relation === 'kosaf-tuition-cap'));
  assert(warned);
  const warning = warned.warnings.find(w => w.relation === 'kosaf-tuition-cap');
  assert.equal(warning.certainty, 'confirmed');
  assert.match(warning.source, /^https:\/\/www\.kosaf\.go\.kr\//);
  assert(warned.cons.some(text => text.includes('등록금 범위')));
  assert(warning.programs.every(id => ids(warned).includes(id)));
});

test('a confirmed status change orders conflicting programs first (의료공제 before 휴학)', () => {
  const plan = planWelfareRoutes(catalog, {
    profile:{schoolId:'jbnu', enrollment:'enrolled'}, goal:{targets:['leave-guide','medical-aid','personal-counseling']}, now
  });
  const route = plan.routes.find(r => ids(r).includes('leave-guide') && ids(r).includes('medical-aid'));
  assert(ids(route).indexOf('medical-aid') < ids(route).indexOf('leave-guide'));
  const medical = stop(route, 'medical-aid');
  assert(medical.relations.includes('leave-sets-enrollment'));
  assert(medical.warnings.some(w => w.code === 'status_conflict' && w.certainty === 'confirmed'));
  assert(!stop(route, 'personal-counseling').warnings.some(w => w.code === 'status_conflict'));
});

test('an explicit mismatch becomes a conditional goal behind its confirmed prerequisite, with timing left Unknown', () => {
  const plan = planWelfareRoutes(catalog, {profile:{schoolId:'jbnu', enrollment:'leave'}, goal:{destination:'장학금'}, now});
  const route = plan.routes.find(r => ids(r).includes('j-point'));
  assert.deepEqual(ids(route).slice(0, 2), ['return-guide', 'j-point']);
  const jpoint = stop(route, 'j-point');
  assert.equal(jpoint.status, 'conditional');
  assert.notEqual(jpoint.eligibility, 'eligible');
  assert.deepEqual(jpoint.dependsOn, ['return-guide']);
  assert.equal(stop(route, 'return-guide').role, 'prerequisite');
  assert(jpoint.warnings.some(w => w.code === 'timing_unknown' && w.certainty === 'unknown'));
  assert(route.cons.some(text => text.includes('선행 절차')));
});

test('explicit ineligibility without an official enabler is excluded with its reason', () => {
  const plan = planWelfareRoutes(catalog, {profile:{schoolId:'jbnu', enrollment:'graduate'}, goal:{destination:'상담'}, now});
  const excluded = plan.excluded.find(e => e.programId === 'personal-counseling');
  assert.equal(excluded.code, 'ineligible');
  assert(!allStops(plan).some(s => s.programId === 'personal-counseling'));
  assert(allStops(plan).some(s => s.programId === 'career-counseling'));
});

test('confirmed minimum lead times are carried into the timeline (AI 면접실 당일 예약 불가)', () => {
  const plan = planWelfareRoutes(catalog, {profile:{schoolId:'jbnu', enrollment:'enrolled'}, goal:{destination:'면접'}, now});
  const studio = allStops(plan).find(s => s.programId === 'ai-interview-studio');
  assert.equal(studio.leadDays, 1);
  assert.equal(studio.earliestFinishDays, 1);
  assert.equal(allStops(plan).find(s => s.programId === 'career-counseling').leadDays, null);
});

test('expired applications are excluded as deadline_passed; completed routes survive their deadline', () => {
  const plan = planWelfareRoutes(catalog, {profile:enrolledCs, goal:{destination:'장학금'}, now:afterJPoint});
  assert.equal(plan.excluded.find(e => e.programId === 'j-point').code, 'deadline_passed');
  const done = planWelfareRoutes(catalog, {
    profile:enrolledCs, goal:{destination:'장학금'}, now:afterJPoint,
    progress:{'j-point':{phase:'completed', confirmed:['j-point-0','j-point-1','j-point-2']}}
  });
  const route = done.routes[0];
  assert.equal(route.stops[0].programId, 'j-point');
  assert.equal(route.stops[0].status, 'route_completed');
  assert.deepEqual(route.stops[0].official, {application:'unverified', decision:'unverified'});
  assert.deepEqual(route.position.completed, ['j-point']);
  assert.notEqual(route.position.current, 'j-point');
  assert.equal(done.notice, OFFICIAL_NOTICE);
});

test('progress is read as an ordered prefix of step IDs, like the guidance state machine', () => {
  const jpoint = catalog.programs.find(p => p.id === 'j-point');
  assert.deepEqual(progressOf(jpoint, {phase:'paused', confirmed:['j-point-1']}), {state:'in_progress', confirmed:0, total:3, nextStepId:'j-point-0', nextStepTitle:jpoint.steps[0].title});
  assert.equal(progressOf(jpoint, {phase:'completed', confirmed:jpoint.steps.map(s => s.id)}).state, 'route_completed');
  assert.equal(progressOf(jpoint, undefined).state, 'not_started');
});

test('replanning after a deadline keeps the record, explains the reason and proposes a same-purpose replacement', () => {
  const plan = planWelfareRoutes(catalog, {profile:enrolledCs, goal:{destination:'장학금'}, now});
  const previous = journeySnapshot(catalog, plan, plan.routes[0], enrolledCs);
  assert.deepEqual(Object.keys(previous.profile), ['enrollment','year','major']);
  const progress = {'j-point':{phase:'paused', confirmed:['j-point-0']}};
  const frozen = structuredClone(progress);
  const result = replanWelfareRoute(catalog, {previous, profile:enrolledCs, progress, now:afterJPoint});
  assert.deepEqual(progress, frozen);
  assert.equal(result.replan.required, true);
  assert.deepEqual(result.replan.changes.map(c => [c.programId, c.code]), [['j-point', 'deadline_passed']]);
  assert.deepEqual(result.replan.preserved, [{programId:'j-point', title:'하반기 J-Point 장학금', state:'in_progress', confirmed:1, total:3}]);
  assert(!ids(result.routes[0]).includes('j-point'));
  const replacement = result.replan.replacements.find(r => r.from === 'j-point');
  assert(replacement.to.length >= 1);
  assert(replacement.to.every(id => catalog.programs.find(p => p.id === id).category === 'aid'));
  assert.equal(result.replan.previousRouteId, previous.routeId);
});

test('replanning after a situation change marks profile_changed and preserves in-progress records', () => {
  const profile = {schoolId:'jbnu', enrollment:'enrolled'};
  const plan = planWelfareRoutes(catalog, {profile, goal:{targets:['medical-aid','personal-counseling']}, now});
  const previous = journeySnapshot(catalog, plan, plan.routes[0], profile);
  const result = replanWelfareRoute(catalog, {
    previous, profile:{...profile, enrollment:'leave'}, now,
    progress:{'medical-aid':{phase:'paused', confirmed:['medical-aid-0']}}
  });
  const change = result.replan.changes.find(c => c.programId === 'medical-aid');
  assert.equal(change.code, 'profile_changed');
  assert.match(change.label, /휴학/);
  assert.equal(result.replan.preserved[0].confirmed, 1);
  assert(ids(result.routes[0]).includes('personal-counseling'));
  assert(!ids(result.routes[0]).includes('medical-aid'));
});

test('replanning detects catalog updates, changed step IDs and removed programs', () => {
  const plan = planWelfareRoutes(catalog, {profile:enrolledCs, goal:{destination:'장학금'}, now});
  const previous = journeySnapshot(catalog, plan, plan.routes[0], enrolledCs);
  const revised = structuredClone(catalog);
  const jpoint = revised.programs.find(p => p.id === 'j-point');
  jpoint.steps[1] = {...jpoint.steps[1], id:'j-point-revised'};
  revised.programs = revised.programs.filter(p => p.id !== 'external-scholarship-guide');
  revised.relations = revised.relations.map(r => r.programs ? {...r, programs:r.programs.filter(id => id !== 'external-scholarship-guide')} : r);
  revised.dataVersion = catalogVersion(revised);
  const result = replanWelfareRoute(revised, {
    previous, profile:enrolledCs, now,
    progress:{'j-point':{phase:'paused', confirmed:['j-point-0','j-point-1']}}
  });
  const codes = result.replan.changes.map(c => c.code);
  assert(codes.includes('catalog_updated'));
  assert(codes.includes('steps_changed'));
  assert.equal(result.replan.changes.find(c => c.code === 'program_removed').programId, 'external-scholarship-guide');
  assert.equal(result.replan.preserved.find(p => p.programId === 'j-point').confirmed, 1);
  assert.equal(result.dataVersion, revised.dataVersion);
});

test('replanning without changes keeps the chosen route', () => {
  const plan = planWelfareRoutes(catalog, {profile:enrolledCs, goal:{destination:'장학금'}, now});
  const previous = journeySnapshot(catalog, plan, plan.routes[0], enrolledCs);
  const result = replanWelfareRoute(catalog, {previous, profile:enrolledCs, now});
  assert.equal(result.replan.required, false);
  assert.deepEqual(result.replan.changes, []);
  assert.deepEqual(ids(result.routes[0]), previous.stops);
});

test('operational relations cite official sources and the contract rejects synthetic, cross-school and cyclic data', () => {
  assert.equal(catalog.dataset, 'operational');
  assert(catalog.relations.length >= 5);
  for (const r of catalog.relations) {
    assert.equal(new URL(r.source).protocol, 'https:');
    assert(!r.source.includes('.invalid'));
    assert(['confirmed','unknown'].includes(r.certainty));
  }
  assert(!JSON.stringify(catalog).includes('synthetic-'));
  assert.deepEqual(dependencyCycles(catalog), []);
  const injected = structuredClone(catalog);
  injected.programs.push({...structuredClone(synthetic.programs[0]), schoolId:'jbnu'});
  assert.throws(() => assertCatalog(injected), /dataset\.synthetic/);
  const cyclic = structuredClone(catalog);
  const base = {certainty:'confirmed', source:'https://www.jbnu.ac.kr/', evidence:'test', checkedAt:'2026-12-01'};
  cyclic.relations.push({...base, id:'test-a', type:'requires', from:'leave-guide', to:'return-guide'}, {...base, id:'test-b', type:'requires', from:'return-guide', to:'leave-guide'});
  assert.throws(() => assertCatalog(cyclic), /relations\.cycle/);
  const unknownTarget = structuredClone(catalog);
  unknownTarget.relations.push({...base, id:'test-c', type:'lead_time', program:'no-such-program', minDays:1});
  assert.throws(() => assertCatalog(unknownTarget), /relations\.test-c/);
});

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
