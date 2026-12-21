// Correctness of search ranking and composite route planning on inputs small enough to work out by hand.
// The expected numbers below are computed from the rules in docs/ARCHITECTURE.md ("탐색과 우선순위",
// "후보 풀과 6개 평가 요인", "순서, 기한, 완료 불가능 감지"), not copied from a run. Fictional catalog only.
import test from 'node:test';
import {diagramRoute} from '../lib/welfare-map.js';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {evaluate, recommend} from '../lib/engine.js';
import {dependencyCycles, planWelfareRoutes} from '../lib/welfare-router.js';

const synthetic = JSON.parse(readFileSync(new URL('./fixtures/synthetic-catalog.json', import.meta.url)));
const enrolled = {schoolId:'synthetic-univ', enrollment:'enrolled'};
const at = value => new Date(value);
const NOW = at('2026-12-03T10:00:00+09:00');

// ---------------------------------------------------------------- search ranking (lib/engine.js recommend)
test('5 ranking: scores are the documented sums, eligible and "check" come before ineligible, and ties fall back to the id', () => {
  // Every fictional program except leave/return carries the tag "지원금", so all of them match the destination directly (+35).
  // grant-a:  enrollment rule matches → matched 50; closes 2026-12-05, two days away → deadline +8     = 93
  // health:   enrollment rule matches → matched 50; no deadline                                         = 85
  // fast-grant: no rules → "check" 30 (nothing could be confirmed); closes 12-04 → +8                   = 73
  // grant-b, loop-x, loop-y, orientation: "check" 30, no deadline within 7 days                         = 65 each
  const ranked = recommend(synthetic, {profile:enrolled, destination:'지원금', now:NOW});
  assert.deepEqual(ranked.map(item => [item.id, item.score]), [
    ['synthetic-grant-a', 93], ['synthetic-health', 85], ['synthetic-fast-grant', 73],
    // The four-way tie at 65 is ordered by id, so the same input always gives the same list.
    ['synthetic-grant-b', 65], ['synthetic-loop-x', 65], ['synthetic-loop-y', 65], ['synthetic-orientation', 65]
  ]);
  assert.deepEqual(ranked[0].ranking.map(factor => [factor.code, factor.weight]), [['matched', 50], ['direct', 35], ['deadline', 8]]);

  // On leave the enrollment rule excludes grant-a and health: 0 + 35 (no urgency bonus for excluded programs) — and they move behind every eligible/check item.
  const leave = recommend(synthetic, {profile:{...enrolled, enrollment:'leave'}, destination:'지원금', now:NOW});
  assert.deepEqual(leave.slice(-2).map(item => [item.id, item.priority, item.score]), [['synthetic-grant-a', 1, 35], ['synthetic-health', 1, 35]]);
  assert.equal(leave.find(item=>item.id==='synthetic-grant-a').ranking.some(f=>f.code==='deadline'),false);

  // A closed program is left out unless asked for; after the deadline grant-a is "closed": -20 + 35 = 15.
  const later = at('2026-12-06T10:00:00+09:00');
  assert.equal(recommend(synthetic, {profile:enrolled, destination:'지원금', now:later}).some(item => item.id === 'synthetic-grant-a'), false);
  assert.equal(recommend(synthetic, {profile:enrolled, destination:'지원금', now:later, includeClosed:true}).find(item => item.id === 'synthetic-grant-a').score, 15);
});

test('5 ranking boundaries: no programs, no match, and a deadline counted to the end of its Korean day', () => {
  assert.deepEqual(recommend({...synthetic, programs:[]}, {profile:enrolled, destination:'지원금', now:NOW}), []);
  assert.deepEqual(recommend(synthetic, {profile:enrolled, destination:'존재하지 않는 목적', now:NOW}), []);
  const grantA = synthetic.programs.find(program => program.id === 'synthetic-grant-a');
  // A date-only deadline (2026-12-05) is open until 23:59:59 KST that day and closed one second later.
  assert.equal(evaluate(grantA, enrolled, at('2026-12-05T23:59:59+09:00')).availability, 'open');
  assert.equal(evaluate(grantA, enrolled, at('2026-12-06T00:00:00+09:00')).availability, 'closed');
  // No answer for the rule's field is "check", never "matched"; an explicit conflict is "ineligible".
  assert.deepEqual(['', 'enrolled', 'graduate'].map(value => evaluate(grantA, {enrollment:value}, NOW).eligibility), ['unknown', 'eligible', 'ineligible']);
});

// ---------------------------------------------------------------- composite routes (lib/welfare-router.js)
test('5 routes: the six factors and the weighted score of a stop are the documented integers', () => {
  const plan = planWelfareRoutes(synthetic, {profile:enrolled, goal:{targets:['synthetic-grant-b', 'synthetic-health']}, now:NOW});
  const stop = id => plan.routes[0].stops.find(item => item.programId === id);
  // grant-b: no rules → eligibility 70 (unknown, 0 open questions); open with 17 days left → urgency 40; application → 80;
  // 2 steps × 12 + 2 checklist items × 3 = 30 → simplicity 70; named as a target → preference 40; no rules → certainty 20.
  // balanced weights 3·2·2·1·3·2 (sum 13): (210 + 80 + 160 + 70 + 120 + 40) / 13 = 680 / 13 = 52.3 → 52
  assert.deepEqual(stop('synthetic-grant-b').factors, {eligibility:70, urgency:40, benefit:80, simplicity:70, preference:40, certainty:20});
  assert.equal(stop('synthetic-grant-b').score, 52);
  // health: rule matches → 100; no deadline → 10; service → 60; simplicity 70; preference 40; 1 of 1 condition confirmed
  // but no application period → 100 − 15 = 85.  (300 + 20 + 120 + 70 + 120 + 170) / 13 = 800 / 13 = 61.5 → 61
  assert.deepEqual(stop('synthetic-health').factors, {eligibility:100, urgency:10, benefit:60, simplicity:70, preference:40, certainty:85});
  assert.equal(stop('synthetic-health').score, 61);
  // The order is not the score: with no dependency between them, the earlier deadline goes first (grant-b D-17).
  assert.deepEqual(plan.routes[0].stops.map(item => item.programId), ['synthetic-grant-b', 'synthetic-health']);
});

test('5 routes: a prerequisite with a confirmed lead time is reachable exactly up to the deadline, not one day later', () => {
  // orientation (3 days) must come before fast-grant (closes 2026-12-04). From 12-01 there are 3 days: 3 ≤ 3 is reachable.
  for (const time of ['2026-12-01T00:00:00+09:00', '2026-12-01T23:59:00+09:00']) {
    const plan = planWelfareRoutes(synthetic, {profile:enrolled, goal:{targets:['synthetic-fast-grant']}, now:at(time)});
    assert.deepEqual(plan.routes[0].stops.map(item => [item.programId, item.role, item.earliestFinishDays]),
      [['synthetic-orientation', 'prerequisite', 3], ['synthetic-fast-grant', 'goal', 3]], time);
  }
  // From 12-02 two days remain: 3 > 2, so the goal is excluded with its reason and no route pretends to reach it.
  const late = planWelfareRoutes(synthetic, {profile:enrolled, goal:{targets:['synthetic-fast-grant']}, now:at('2026-12-02T00:00:00+09:00')});
  assert.deepEqual([late.routes.length, late.excluded.map(item => [item.programId, item.code])], [0, [['synthetic-fast-grant', 'deadline_unreachable']]]);
});

test('5 routes boundaries: an empty catalog and a goal that matches nothing give no route, and the same input gives the same plan', () => {
  const empty = planWelfareRoutes({...synthetic, programs:[], relations:[]}, {profile:enrolled, goal:{destination:'지원금'}, now:NOW});
  assert.deepEqual([empty.routes, empty.excluded, empty.cycles], [[], [], []]);
  const nothing = planWelfareRoutes(synthetic, {profile:enrolled, goal:{destination:'존재하지 않는 목적'}, now:NOW});
  assert.deepEqual([nothing.routes.length, nothing.excluded.length], [0, 0]);
  const input = {profile:enrolled, goal:{destination:'지원금'}, now:NOW};
  assert.deepEqual(planWelfareRoutes(synthetic, input), planWelfareRoutes(structuredClone(synthetic), structuredClone(input)), 'no clock, no randomness');
});

test('5 cycles: Tarjan SCC finds self-loops and longer cycles, ignores acyclic chains, and can skip unconfirmed edges', () => {
  const requires = (from, to, certainty = 'confirmed') => ({id:`${from}-${to}`, type:'requires', from, to, certainty});
  const cycles = relations => dependencyCycles({relations});
  assert.deepEqual(cycles([]), []);
  assert.deepEqual(cycles([requires('a', 'b'), requires('b', 'c'), requires('a', 'c')]), [], 'a chain with a shortcut edge is not a cycle');
  assert.deepEqual(cycles([requires('a', 'a')]), [['a']], 'a program that requires itself');
  assert.deepEqual(cycles([requires('c', 'a'), requires('a', 'b'), requires('b', 'c'), requires('c', 'd')]), [['a', 'b', 'c']], 'd hangs off the cycle but is not in it');
  assert.deepEqual(cycles([requires('a', 'b'), requires('b', 'a'), requires('x', 'y'), requires('y', 'x')]), [['a', 'b'], ['x', 'y']]);
  const mixed = [requires('a', 'b'), requires('b', 'a', 'unknown')];
  assert.deepEqual([dependencyCycles({relations:mixed}), dependencyCycles({relations:mixed}, {onlyConfirmed:true})], [[['a', 'b']], []]);
});

test('the dashed route to the eastern scholarship pin ends at the junction without a return spur',()=>{
  const end={x:1071,y:803};
  const {road,sections}=diagramRoute({x:876,y:534},end,0);
  assert.equal(sections.length,1);
  assert.deepEqual(road.at(-1),end);
  assert.equal(Math.max(...road.map(point=>point.x)),end.x);
  assert.match(sections[0],/L1071\.00 803\.00$/);
});

test('map takes the shorter approach and keeps checkpoints evenly spaced on the rounded line',()=>{
  const start={x:876,y:534},end={x:1210,y:390};
  const {road,checkpoints,sections}=diagramRoute(start,end,3);
  assert.deepEqual(road,[start,{x:966,y:534},{x:1020,y:493},{x:1054,y:452},
    {x:1054,y:390},{x:1121,y:390},end]);
  assert.deepEqual(diagramRoute(end,start,3).road,road.slice().reverse());
  const distance=(a,b)=>Math.hypot(b.x-a.x,b.y-a.y);
  const length=line=>line.slice(1).reduce((sum,p,i)=>sum+distance(line[i],p),0);
  assert.ok(length(road)<length([start,{x:876,y:487},{x:984,y:487},...road.slice(2)]));
  assert.equal(checkpoints.length,3);
  assert.equal(sections.length,4);
  const stops=[start,...checkpoints,end];
  const lengths=sections.map((path,i)=>{
    const line=path.slice(1).split('L').map(pair=>{
      const [x,y]=pair.split(' ').map(Number);
      return {x,y};
    });
    assert.ok(distance(line[0],stops[i])<.01);
    assert.ok(distance(line.at(-1),stops[i+1])<.01);
    return length(line);
  });
  assert.ok(Math.max(...lengths)-Math.min(...lengths)<.1);
  const west=diagramRoute(start,{x:350,y:382},2);
  assert.ok(west.road.every(p=>p.x>=350));
});
