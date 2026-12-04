// 1.0.0-rc.2 regression: abbreviation → official name → parent welfare purpose.
// A closed or blocked program reached by a word that only names it (“J-Point”) must offer the same
// alternatives as the same program reached by its official name or from the map (Release Gate R-16).
// Every check runs over the whole published catalog, so a later data change cannot reopen the gap unnoticed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {capturePurpose, findDestination, recommend, reroute, restorePurpose, searchKey} from '../lib/engine.js';
import {navigationRecord, restoreNavigation, transitionNavigation} from '../lib/navigation.js';
import {planWelfareRoutes, replanWelfareRoute} from '../lib/welfare-router.js';

const catalog = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url)));
const live = catalog.programs.filter(p => !p.retired);
const jpoint = catalog.programs.find(p => p.id === 'j-point');
const medical = catalog.programs.find(p => p.id === 'medical-aid');
const before = new Date('2026-12-03T10:00:00+09:00');
const afterDeadline = new Date('2026-12-07T09:00:00+09:00');
const profiles = [
  {schoolId:'jbnu'},
  {schoolId:'jbnu', enrollment:'enrolled', year:'2', major:'cs'},
  {schoolId:'jbnu', enrollment:'leave', year:'3', major:'other'},
  {schoolId:'jbnu', enrollment:'graduate'}
];
const moments = [before, afterDeadline, new Date('2026-12-25T09:00:00+09:00')];
const ids = report => report.candidates.map(p => p.id);
const fields = p => [p.title, ...p.tags, p.summary].map(searchKey);
const vocabulary = catalog.categories.flatMap(c => c.terms);
// A word only names one program when neither the word nor any welfare vocabulary inside it (“학습지원” contains “학습”)
// is mentioned by another program of the school. Derived here independently of the engine.
const namesOnly = (program, word) => {
  const parts = [word, ...vocabulary.filter(term => searchKey(word).includes(searchKey(term)))].map(searchKey);
  return !live.some(p => p.id !== program.id && p.schoolId === program.schoolId && fields(p).some(f => parts.some(part => f.includes(part))));
};

test('every search word of a program finds it, and its purpose stays in the program’s welfare category', () => {
  const categories = new Set(catalog.categories.map(c => c.id));
  let words = 0;
  for (const program of live) {
    assert(categories.has(program.category), `${program.id} has a parent welfare purpose`);
    assert.equal(findDestination(catalog, program.schoolId, program.title)?.id, program.id, `${program.title} resolves by its official name`);
    for (const word of program.tags) {
      words++;
      const found = recommend(catalog, {profile:{schoolId:program.schoolId}, destination:word, includeClosed:true, now:before});
      assert(found.some(p => p.id === program.id), `“${word}” finds ${program.id}`);
      const purpose = capturePurpose(catalog, program, {destination:word});
      assert.equal(purpose.category, program.category, `“${word}” keeps the category of ${program.id}`);
      // Only catalog vocabulary is stored, so a saved purpose survives a reload unchanged.
      assert.deepEqual(restorePurpose(catalog, program, purpose), purpose, `“${word}” is restorable for ${program.id}`);
    }
  }
  assert(words > 100, 'the published catalog was really walked');
});

test('a word that only names one program resolves to the purpose of its official name', () => {
  let checked = 0;
  for (const program of live) {
    const official = capturePurpose(catalog, program);
    assert.equal(official.sameCategory, true);
    for (const word of program.tags.filter(tag => namesOnly(program, tag))) {
      checked++;
      assert.deepEqual(capturePurpose(catalog, program, {destination:word}), official, `${program.id} · “${word}”`);
      assert.deepEqual(capturePurpose(catalog, program, {query:word}), official, `${program.id} · situation “${word}”`);
    }
  }
  assert(checked >= 40, `only ${checked} program-specific words were checked`);
});

test('an abbreviation never hides alternatives that the official name shows (whole catalog, several situations and dates)', () => {
  let compared = 0, withAlternatives = 0;
  for (const profile of profiles) for (const now of moments) for (const program of live) {
    const official = ids(reroute(catalog, program, {profile, purpose:capturePurpose(catalog, program), now}));
    for (const word of program.tags.filter(tag => namesOnly(program, tag))) {
      compared++;
      const viaWord = ids(reroute(catalog, program, {profile, purpose:capturePurpose(catalog, program, {destination:word}), now}));
      assert.deepEqual(viaWord, official, `${program.id} · “${word}” · ${now.toISOString()}`);
      if (official.length) withAlternatives++;
    }
  }
  assert(compared > 500 && withAlternatives > 100, `${compared} compared, ${withAlternatives} with alternatives`);
});

test('closed J-Point reached by its abbreviation offers the scholarship alternatives (R-16)', () => {
  const profile = profiles[1];
  const official = reroute(catalog, jpoint, {profile, purpose:capturePurpose(catalog, jpoint, {destination:jpoint.title}), now:afterDeadline});
  assert.equal(official.reason, 'closed');
  assert(official.candidates.length >= 2);
  for (const typed of ['J-Point', 'j-point', 'J-POINT', 'Ｊ-Point', 'jpoint', 'JPoint', 'J Point', 'J–Point']) {
    const search = recommend(catalog, {profile, destination:typed, includeClosed:true, now:afterDeadline});
    assert.deepEqual(search.map(p => p.id), ['j-point'], `“${typed}” finds J-Point`);
    assert.equal(search[0].eligibilityResult.status, 'closed');
    assert.equal(recommend(catalog, {profile, destination:typed, now:afterDeadline}).length, 0, 'a closed program is not offered as open');
    const purpose = capturePurpose(catalog, jpoint, {destination:typed});
    assert.deepEqual(purpose, {category:'aid', terms:['장학', 'j-point'], sameCategory:true}, typed);
    const report = reroute(catalog, jpoint, {profile, purpose, now:afterDeadline});
    assert.equal(report.reason, 'closed');
    assert.deepEqual(ids(report), ids(official), typed);
    assert(ids(report).includes('campus-scholarships'));
    for (const p of report.candidates) {
      assert.equal(p.category, 'aid');
      assert.notEqual(p.id, jpoint.id);
      assert(['matched', 'check'].includes(p.eligibilityResult.status), 'only routes that can be started');
      assert.match(p.why, /장학/);
      assert(p.ranking.some(f => f.code === 'preserved_purpose'));
    }
  }
  // The situation box reaches the same result.
  const spoken = capturePurpose(catalog, jpoint, {query:'2학년 재학생인데 J-Point 신청하고 싶어요'});
  assert.deepEqual(ids(reroute(catalog, jpoint, {profile, purpose:spoken, now:afterDeadline})), ids(official));
});

test('a purpose shared with other programs is kept exactly as the student asked', () => {
  assert.deepEqual(capturePurpose(catalog, jpoint, {destination:'장학금'}), {category:'aid', terms:['장학'], sameCategory:false});
  const mixed = capturePurpose(catalog, jpoint, {destination:'J-Point 장학금'});
  assert.equal(mixed.sameCategory, false);
  assert.deepEqual(mixed.terms, ['장학', 'j-point']);
  // No vocabulary at all: unchanged behaviour, the program's own category.
  assert.deepEqual(capturePurpose(catalog, jpoint, {destination:'하반기'}), {category:'aid', terms:[], sameCategory:false});
});

test('resolving an abbreviation does not invent alternatives for an unsupported purpose', () => {
  const leave = {schoolId:'jbnu', enrollment:'leave'};
  for (const word of ['의료공제', '병원', medical.title]) {
    const report = reroute(catalog, medical, {profile:leave, purpose:capturePurpose(catalog, medical, {destination:word}), now:before});
    assert.equal(report.reason, 'ineligible');
    assert.deepEqual(report.candidates, [], word);
  }
});

test('records saved before rc.2 with only an abbreviation are widened when used and not rewritten', () => {
  const profile = profiles[1];
  const legacy = {category:'aid', terms:['j-point', 'J-Point'], sameCategory:false};
  const copy = structuredClone(legacy);
  const report = reroute(catalog, jpoint, {profile, purpose:legacy, now:afterDeadline});
  assert.deepEqual(legacy, copy, 'the stored purpose is left as it was');
  assert.deepEqual(report.purpose, capturePurpose(catalog, jpoint));
  assert.deepEqual(ids(report), ids(reroute(catalog, jpoint, {profile, purpose:capturePurpose(catalog, jpoint), now:afterDeadline})));
  // The record itself still loads: restoring keeps known vocabulary and the confirmed steps.
  const restored = restoreNavigation(catalog, {recordVersion:3, saved:['j-point'], navigation:{'j-point':{phase:'paused', confirmed:['j-point-0'], opened:[], purpose:legacy}}});
  assert.deepEqual(restored.navigation['j-point'].confirmed, ['j-point-0']);
  assert.deepEqual(ids(reroute(catalog, jpoint, {profile, purpose:restored.navigation['j-point'].purpose, now:afterDeadline})), ids(report));
});

test('the purpose captured from an abbreviation survives the guidance state machine', () => {
  const purpose = capturePurpose(catalog, jpoint, {destination:'J-Point'});
  let record = transitionNavigation(jpoint, navigationRecord({}, jpoint), {type:'start', purpose}).record;
  record = transitionNavigation(jpoint, record, {type:'confirm', stepId:'j-point-0'}).record;
  record = transitionNavigation(jpoint, record, {type:'reroute'}, 'closed').record;
  assert.equal(record.phase, 'rerouting');
  assert.deepEqual(record.confirmed, ['j-point-0']);
  assert.deepEqual(record.purpose, purpose);
  assert(ids(reroute(catalog, jpoint, {profile:profiles[1], purpose:record.purpose, now:afterDeadline})).length >= 2);
});

test('a composite route planned from an abbreviation is replaced inside the same welfare category after the deadline', () => {
  const profile = {...profiles[1], interests:[]};
  const plan = planWelfareRoutes(catalog, {profile, goal:{destination:'J-Point'}, now:before});
  const route = plan.routes[0];
  assert.deepEqual(route.stops.map(s => s.programId), ['j-point']);
  const result = replanWelfareRoute(catalog, {profile, now:afterDeadline,
    previous:{goal:plan.goal, stops:['j-point'], planId:plan.planId, routeId:route.id, dataVersion:catalog.dataVersion, profile}});
  assert(result.replan.changes.some(change => change.programId === 'j-point' && change.code === 'deadline_passed'));
  const replacement = result.replan.replacements.find(r => r.from === 'j-point');
  assert(replacement.to.length >= 1);
  for (const id of replacement.to) assert.equal(catalog.programs.find(p => p.id === id).category, 'aid');
});
