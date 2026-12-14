// Saving and restoring a student's progress (lib/navigation.js), on the fictional catalog. The browser stores the
// record in localStorage; these are the pure functions that write it, read it back, migrate it and import it.
// tests/public-storage.e2e.mjs checks the same record in Chromium (damaged value, full storage).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JOURNEY_LIMIT, RECORD_VERSION, localJourneyFields, localNavigationFields, mergeNavigation, portableNavigation, restoreJourneys,
  restoreNavigation, saveJourney, transitionNavigation} from '../lib/navigation.js';

const catalog = JSON.parse(readFileSync(new URL('./fixtures/synthetic-catalog.json', import.meta.url)));
const program = id => catalog.programs.find(item => item.id === id);
const A = 'synthetic-grant-a';
// What the app writes: the state plus the derived index fields (app.js saveState), through JSON as localStorage does.
const stored = state => JSON.parse(JSON.stringify({...state, ...localNavigationFields(catalog, state.navigation), ...localJourneyFields(state)}));

test('6 save → restore: confirmed steps, opened links and the phase come back as they were', () => {
  let record = {phase:'ready', confirmed:[], opened:[]};
  for (const event of [{type:'start'}, {type:'open', stepId:'synthetic-grant-a-0'}, {type:'confirm', stepId:'synthetic-grant-a-0'}]) {
    const result = transitionNavigation(program(A), record, event);
    assert(result.ok, event.type);
    record = result.record;
  }
  // Steps are confirmed in order only: the second step cannot be confirmed before the first, and "reopen" drops what follows.
  assert.equal(transitionNavigation(program(A), {phase:'active', confirmed:[], opened:[]}, {type:'confirm', stepId:'synthetic-grant-a-1'}).reason, 'step_order');
  const state = {saved:[A], navigation:{[A]:record}, journeys:[], activeJourney:null};
  const back = restoreNavigation(catalog, stored(state));
  assert.deepEqual(back.navigation[A], {phase:'active', confirmed:['synthetic-grant-a-0'], opened:['synthetic-grant-a-0'], routeVersion:'legacy'});
  assert.deepEqual(back.saved, [A]);
  assert.equal(stored(state).recordVersion, RECORD_VERSION);
  // Restoring what was restored changes nothing.
  assert.deepEqual(restoreNavigation(catalog, stored({...state, ...back})), back);
});

test('6 damaged values: anything that is not a valid record is dropped or reset, never thrown, and unknown ids are ignored', () => {
  const back = restoreNavigation(catalog, {recordVersion:3, saved:[A, 'not-a-program', 5, null], lastRoute:'not-a-program',
    navigation:{[A]:{phase:'active', confirmed:['synthetic-grant-a-0'], opened:['synthetic-grant-a-1', '<script>']},
      'synthetic-grant-b':'garbage', 'synthetic-health':[1, 2], 'synthetic-leave':{phase:'hacked', confirmed:'x'}, 'not-a-program':{phase:'active'}}});
  assert.deepEqual(back.saved, [A]);
  assert.deepEqual(Object.keys(back.navigation).sort(), [A, 'synthetic-leave']);
  assert.deepEqual(back.navigation[A].opened, ['synthetic-grant-a-1'], 'an id that is not a step of the program is dropped');
  assert.deepEqual([back.navigation['synthetic-leave'].phase, back.navigation['synthetic-leave'].confirmed], ['ready', []]);
  assert.equal(back.lastRoute, null);
  for (const raw of [{}, {navigation:null}, {recordVersion:3, navigation:'x'}, {progress:'x', opened:7, started:'y'}]) {
    assert.doesNotThrow(() => restoreNavigation(catalog, raw), JSON.stringify(raw));
  }
  // Journeys: entries that are not objects, have no known program or carry a forged active id are dropped.
  assert.deepEqual(restoreJourneys(catalog, {journeys:[null, 'x', {stops:'x'}, {stops:['not-a-program']}], activeJourney:'journey-zzzzzzzz'}), {journeys:[], activeJourney:null});
});

test('6 schema versions: a version 2 record (step indexes) is migrated to step ids; a changed route keeps only the unchanged prefix', () => {
  // Version 2 kept arrays of indexes. [0, 1] is the whole route; [1] alone skips step 0, so it is history, not progress.
  const v2 = restoreNavigation(catalog, {saved:[A], progress:{[A]:[0, 1], 'synthetic-grant-b':[1]}, started:['synthetic-grant-b']});
  assert.deepEqual([v2.navigation[A].phase, v2.navigation[A].confirmed], ['completed', ['synthetic-grant-a-0', 'synthetic-grant-a-1']]);
  assert.deepEqual([v2.navigation['synthetic-grant-b'].confirmed, v2.navigation['synthetic-grant-b'].confirmedHistory], [[], ['synthetic-grant-b-1']]);

  // The catalog inserts a new required step between the two: the student must do it; what came after is kept as history.
  const changed = structuredClone(catalog), grant = changed.programs.find(item => item.id === A);
  grant.steps.splice(1, 0, {...grant.steps[0], id:'synthetic-grant-a-new'});
  grant.routeVersion = 'r2';
  const after = restoreNavigation(changed, {recordVersion:3, saved:[], navigation:{[A]:{phase:'completed', confirmed:['synthetic-grant-a-0', 'synthetic-grant-a-1'], opened:[]}}});
  assert.deepEqual(after.navigation[A], {phase:'rerouting', confirmed:['synthetic-grant-a-0'], opened:[], routeVersion:'r2', routeChanged:true, confirmedHistory:['synthetic-grant-a-1']});
  // A program removed from the catalog simply has no record any more.
  assert.equal(restoreNavigation({...catalog, programs:catalog.programs.filter(item => item.id !== A)}, stored({saved:[A], navigation:v2.navigation})).navigation[A], undefined);
});

test('6 record file: export holds no situation, import validates the file and is idempotent', () => {
  const state = {saved:[A], navigation:{[A]:{phase:'active', confirmed:['synthetic-grant-a-0'], opened:['synthetic-grant-a-0'], routeVersion:'legacy'}},
    profile:{schoolId:'synthetic-univ', enrollment:'enrolled', year:'2'}};
  const file = JSON.parse(JSON.stringify(portableNavigation(state)));
  assert.deepEqual(file, {version:RECORD_VERSION, saved:[A], navigation:{[A]:{phase:'paused', confirmed:['synthetic-grant-a-0'], routeVersion:'legacy'}}});
  assert.equal(JSON.stringify(file).includes('enrolled'), false, 'the situation is not in the file');
  for (const bad of [null, {}, {version:9, saved:[], navigation:{}}, {version:3, saved:{}, navigation:{}}, {version:3, saved:[], navigation:[]}]) {
    assert.throws(() => mergeNavigation(catalog, {saved:[], navigation:{}}, bad), /Invalid StepNav record file/, JSON.stringify(bad));
  }
  const once = mergeNavigation(catalog, {saved:[], navigation:{}}, file);
  assert.deepEqual(mergeNavigation(catalog, once, file), once, 'importing the same file twice gives the same state');
  // A shorter record never overwrites a longer one already on the device.
  const further = {saved:[], navigation:{[A]:{phase:'completed', confirmed:['synthetic-grant-a-0', 'synthetic-grant-a-1'], opened:[], routeVersion:'legacy'}}};
  assert.deepEqual(mergeNavigation(catalog, further, file).navigation[A].confirmed, ['synthetic-grant-a-0', 'synthetic-grant-a-1']);
});

test('6 bounded size: at most eight journeys are kept and the active one is never the one dropped', () => {
  let state = {journeys:[], activeJourney:null};
  for (const [index, item] of catalog.programs.entries()) {
    state = saveJourney(state, {planId:'p' + index, routeId:'r', strategy:'balanced', dataVersion:catalog.dataVersion, goal:{destination:'', targets:[], category:'all'},
      focus:'balanced', stops:[item.id], profile:{}, createdAt:'2026-12-03T00:00:00Z'}, {now:'2026-12-03T00:00:00Z'});
  }
  assert.equal(catalog.programs.length, 9);
  assert.equal(state.journeys.length, JOURNEY_LIMIT);
  assert.equal(state.activeJourney, state.journeys.at(-1).id);
  assert.equal(state.journeys.some(journey => journey.stops[0] === catalog.programs[0].id), false, 'the oldest one went');
  // Navigation ids are capped too: a record cannot grow without end however much history it carries.
  const history = Array.from({length:500}, (_, index) => 'synthetic-grant-a-old-' + index);
  const capped = restoreNavigation(catalog, {recordVersion:3, saved:[], navigation:{[A]:{phase:'paused', confirmed:[], confirmedHistory:history}}});
  assert.equal(capped.navigation[A].confirmedHistory.length, 200);
});
