// Phase 5: composite journey records, catalog change history and the full
// pipeline → catalog → engine → router → navigation chain, on the real published files.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertCatalog} from '../lib/catalog.js';
import {assertChangelog, describeEntry, diffCatalogs, isEmptyDiff, programHistory} from '../lib/changelog.js';
import {evaluate, recommend} from '../lib/engine.js';
import {
  JOURNEY_LIMIT, activateJourney, activeJourneyOf, journeyIdOf, localJourneyFields, mergeJourneys,
  portableJourneys, removeJourney, restoreJourneys, saveJourney
} from '../lib/navigation.js';
import {journeySnapshot, planWelfareRoutes, replanWelfareRoute} from '../lib/welfare-router.js';
import {publishedCatalog} from '../scripts/prepare-data.mjs';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const catalog = read('../data/catalog.json');
const changelog = read('../data/catalog-changelog.json');
const reviewed = read('../data/pipeline/reviewed.json');
const now = new Date('2026-12-03T10:00:00+09:00');
const profile = {schoolId:'jbnu', enrollment:'enrolled', year:'2', major:'cs'};

function snapshot(goal, focus = 'balanced', at = '2026-12-03T01:00:00.000Z') {
  const plan = planWelfareRoutes(catalog, {profile, goal, preferences:{focus}, now});
  assert(plan.routes.length, `route for ${JSON.stringify(goal)}`);
  return journeySnapshot(catalog, {...plan, generatedAt:at}, plan.routes[0], profile);
}

// ---------------------------------------------------------------- composite journey records
test('a single journey stored before Phase 5 migrates as the active journey', () => {
  const legacy = snapshot({destination:'장학금'});
  const restored = restoreJourneys(catalog, {journey:legacy});
  assert.equal(restored.journeys.length, 1);
  assert.equal(restored.activeJourney, restored.journeys[0].id);
  assert.match(restored.activeJourney, /^journey-[a-f0-9]{8}$/);
  assert.deepEqual(restored.journeys[0].stops, legacy.stops);
  // Reading the same storage twice gives the same id, so a reload never duplicates the journey.
  assert.equal(restoreJourneys(catalog, {journey:legacy}).activeJourney, restored.activeJourney);
  // Storage keeps the legacy mirror for older StepNav builds.
  const fields = localJourneyFields({...restored});
  assert.deepEqual(fields.journey.stops, legacy.stops);
  // An explicit "no active journey" written by Phase 5 is respected.
  assert.equal(restoreJourneys(catalog, {journey:legacy, journeys:restored.journeys, activeJourney:null}).activeJourney, null);
});

test('several journeys are saved, switched and removed without touching each other', () => {
  const a = snapshot({destination:'장학금'});
  const b = snapshot({destination:'상담'});
  let state = {journeys:[], activeJourney:null};
  state = saveJourney(state, a, {now:'2026-12-03T01:00:00.000Z'});
  const first = state.activeJourney;
  state = saveJourney(state, b, {now:'2026-12-03T02:00:00.000Z'});
  assert.equal(state.journeys.length, 2);
  assert.notEqual(state.activeJourney, first);
  // Saving the same plan again updates the record instead of adding a copy.
  state = saveJourney(state, a, {now:'2026-12-03T03:00:00.000Z'});
  assert.equal(state.journeys.length, 2);
  assert.equal(state.activeJourney, first);
  assert.equal(state.journeys.find(j => j.id === first).savedAt, '2026-12-03T01:00:00.000Z');
  assert.equal(state.journeys.find(j => j.id === first).updatedAt, '2026-12-03T03:00:00.000Z');
  const second = state.journeys.find(j => j.id !== first).id;
  state = activateJourney(state, second);
  assert.equal(activeJourneyOf(state).id, second);
  assert.equal(activateJourney(state, 'journey-00000000'), state, 'unknown ids do not change the active journey');
  state = removeJourney(state, second);
  assert.equal(state.activeJourney, null);
  assert.deepEqual(state.journeys.map(j => j.id), [first]);
});

test('the journey limit drops the oldest record but never the one being saved', () => {
  let state = {journeys:[], activeJourney:null};
  const base = snapshot({destination:'장학금'});
  for (let i = 0; i < JOURNEY_LIMIT + 3; i += 1) {
    state = saveJourney(state, {...base, planId:`plan-${i}`, goal:{...base.goal, destination:`장학금 ${i}`}}, {now:`2026-12-03T00:00:${String(i).padStart(2, '0')}.000Z`});
  }
  assert.equal(state.journeys.length, JOURNEY_LIMIT);
  assert.deepEqual(state.journeys.map(j => j.planId), Array.from({length:JOURNEY_LIMIT}, (_, i) => `plan-${i + 3}`));
  assert.equal(activeJourneyOf(state).planId, `plan-${JOURNEY_LIMIT + 2}`);
});

test('record files carry journeys without the situation and with catalog vocabulary only', () => {
  const searched = snapshot({destination:'장학금'});
  const typed = {...snapshot({destination:'장학금'}), planId:'plan-typed', goal:{destination:'2학년 컴공 재학생 장학금 알려줘', targets:[], category:'all'}};
  let state = saveJourney({journeys:[], activeJourney:null}, searched);
  state = saveJourney(state, typed);
  const exported = portableJourneys(catalog, state);
  assert.equal(exported.length, 2);
  for (const j of exported) assert.equal(j.profile, undefined);
  assert.equal(exported.find(j => j.planId === searched.planId).goal.destination, '장학금');
  assert.equal(exported.find(j => j.planId === 'plan-typed').goal.destination, '', 'free text is not exported');
  assert(!JSON.stringify(exported).includes('"enrollment"'));

  // Importing twice adds the journeys once; the importing device's situation becomes the reference point.
  const device = {journeys:[], activeJourney:null};
  const once = mergeJourneys(catalog, device, {journeys:exported}, {enrollment:'leave', year:'3', major:''});
  assert.equal(once.added, 2);
  assert(once.state.journeys.every(j => j.profile.enrollment === 'leave' && j.profile.year === '3'));
  assert(once.state.activeJourney);
  const twice = mergeJourneys(catalog, once.state, {journeys:exported}, {});
  assert.equal(twice.added, 0);
  assert.equal(twice.state.journeys.length, 2);
  // Malformed files are ignored, not partially applied.
  assert.equal(mergeJourneys(catalog, device, {journeys:[{stops:['no-such-program']}, 'x', null]}, {}).added, 0);
  assert.equal(mergeJourneys(catalog, device, {journeys:'bad'}, {}).added, 0);
});

test('a journey saved under an older data version keeps its progress and only refreshes its version', () => {
  const current = snapshot({destination:'장학금'});
  const older = {...current, dataVersion:'2026-11-01.000000000000'};
  const firstStop = catalog.programs.find(p => p.id === current.stops[0]);
  const progress = {[firstStop.id]:{phase:'paused', confirmed:[firstStop.steps[0].id], opened:[]}};
  const plan = replanWelfareRoute(catalog, {profile, preferences:{focus:'balanced'}, progress, now, previous:older});
  assert.equal(plan.replan.required, true);
  assert.deepEqual(plan.replan.changes.map(c => c.code), ['catalog_updated']);
  assert.deepEqual(plan.routes[0].stops.map(s => s.programId), current.stops, 'same remaining stops');
  assert.equal(plan.replan.preserved.find(p => p.programId === firstStop.id)?.confirmed, 1);
});

// ---------------------------------------------------------------- change history
test('the published change history is valid, chained and ends at the live catalog version', () => {
  assertChangelog(changelog);
  const entries = changelog.entries;
  assert.equal(entries.at(-1).dataVersion, catalog.dataVersion);
  assert.equal(entries[0].previousVersion, null);
  for (let i = 1; i < entries.length; i += 1) assert.equal(entries[i].previousVersion, entries[i - 1].dataVersion);
  assert.equal(new Set(entries.map(e => e.dataVersion)).size, entries.length);
  for (const entry of entries) assert(describeEntry(entry).length > 0);
  assert.throws(() => assertChangelog({schemaVersion:1, entries:[{dataVersion:'bad'}]}), /Invalid change history/);
  assert.throws(() => assertChangelog(catalog), /Invalid change history/, 'a catalog is not mistaken for history');
});

test('the pipeline program history cites the reviewed release, and manual programs show their first listing', () => {
  const pipelineProgram = catalog.programs.find(p => p.welfare);
  const rows = programHistory(changelog, pipelineProgram.id);
  assert.equal(rows[0].kind, 'added');
  const release = reviewed.changes.find(c => c.id === pipelineProgram.welfare.releaseId);
  assert.equal(rows[0].note, release.review.note);
  const manual = programHistory(changelog, 'j-point');
  assert.equal(manual.at(-1).label, '기준 카탈로그에 수록');
});

test('diffs report field-level changes, retirement and relation changes', () => {
  const next = structuredClone(catalog);
  const program = next.programs.find(p => p.id === 'j-point');
  program.deadline = '2026-12-31';
  program.retired = true;
  next.relations = next.relations.slice(1);
  next.dataVersion = '2026-12-05.aaaaaaaaaaaa';
  const diff = diffCatalogs(catalog, next);
  assert.deepEqual(diff.retired.map(p => p.id), ['j-point']);
  assert.deepEqual(diff.changed.find(p => p.id === 'j-point').fields, ['deadline']);
  assert.equal(diff.relations.removed.length, 1);
  assert(isEmptyDiff(diffCatalogs(catalog, catalog)));
});

// ---------------------------------------------------------------- full chain
test('pipeline review → published catalog → engine → router → navigation, on the real files', () => {
  // 1. The live catalog is exactly the manual seed plus approved pipeline releases.
  const rebuilt = publishedCatalog();
  assert.equal(rebuilt.dataVersion, catalog.dataVersion);
  assert.deepEqual(rebuilt.programs.map(p => p.id), catalog.programs.map(p => p.id));
  assertCatalog(catalog);
  const fromPipeline = catalog.programs.filter(p => p.welfare);
  assert(fromPipeline.length >= 1);
  for (const p of fromPipeline) {
    assert.equal(reviewed.changes.find(c => c.id === p.welfare.releaseId)?.review.status, 'approved', `${p.id} comes from an approved release`);
  }

  // 2. Engine: the pipeline program is evaluated with its official Unknown fields preserved, not estimated.
  const program = fromPipeline[0];
  const evaluation = evaluate(program, profile, now);
  assert(['eligible', 'unknown', 'ineligible'].includes(evaluation.eligibility));
  for (const [field, value] of Object.entries(program.welfare.fields)) {
    if (value === 'Unknown') assert.equal(program.welfare.fields[field], 'Unknown', `${field} stays Unknown`);
  }
  // Its official period is over on the test date: it is listed only when closed programs are requested.
  assert.equal(evaluation.availability, 'closed');
  const ids = options => recommend(catalog, {profile, now, ...options}).map(r => r.id);
  assert(!ids({}).includes(program.id));
  assert(ids({includeClosed:true}).includes(program.id));

  // 3. Router + navigation: a route plan becomes a stored journey and survives a reload.
  const s = snapshot({destination:'장학금'});
  const state = saveJourney({journeys:[], activeJourney:null}, s);
  const stored = JSON.parse(JSON.stringify({...state, ...localJourneyFields(state)}));
  const restored = restoreJourneys(catalog, stored);
  assert.deepEqual(restored.journeys.map(j => j.stops), [s.stops]);
  assert.equal(restored.activeJourney, state.activeJourney);
});
