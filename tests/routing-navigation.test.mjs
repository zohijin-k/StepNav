import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertCatalog} from '../lib/catalog.js';
import {buildRoute, capturePurpose, recommend, reroute, searchProfile} from '../lib/engine.js';
import {completedIndexes, mergeNavigation, navigationRecord, portableNavigation, restoreNavigation, transitionNavigation} from '../lib/navigation.js';
import {catalogVersion} from '../scripts/catalog-version.mjs';

const catalog = JSON.parse(readFileSync(new URL('../data/catalog.json',import.meta.url)));
const jpoint = catalog.programs.find(p=>p.id==='j-point');
const medical = catalog.programs.find(p=>p.id==='medical-aid');
const before = new Date('2026-12-03T10:00:00+09:00');
const expired = new Date('2026-12-07T00:00:00+09:00');
const profile = {schoolId:'jbnu',enrollment:'enrolled',major:'cs',year:'2'};

test('catalog long-lived step IDs, explicit rules and content version are validated',()=>{
  assert.equal(assertCatalog(catalog).dataVersion,catalogVersion(catalog));
  const broken=structuredClone(catalog);
  broken.programs[0].steps[1].id=broken.programs[0].steps[0].id;
  assert.throws(()=>assertCatalog(broken),/steps\.id/);
  const rule=structuredClone(catalog);
  rule.programs[0].rules[0].excluded.push('enrolled');
  assert.throws(()=>assertCatalog(rule),/rules\.enrollment/);
  const dates=structuredClone(catalog);
  dates.programs[0].opensAt='2026-12-07';
  assert.throws(()=>assertCatalog(dates),/period/);
  dates.programs[0].opensAt='2026-02-30';
  assert.throws(()=>assertCatalog(dates),/period/);
  const source=structuredClone(catalog);
  source.programs[0].steps[0].url='http://test.invalid/';
  assert.throws(()=>assertCatalog(source),/steps/);
  assert.notEqual(catalogVersion(dates),catalog.dataVersion);
});

test('saved facts take precedence and school-specific extracted major codes are checked',()=>{
  assert.equal(searchProfile(catalog,profile,'저는 휴학 중이에요').enrollment,'enrolled');
  assert.equal(searchProfile(catalog,{schoolId:'jbnu',enrollment:''},'저는 휴학 중이에요').enrollment,'leave');
  const extended={...catalog,schools:[...catalog.schools,{id:'other',profileFields:{major:{options:[['different','다른 구분']]}}}]};
  assert.equal(searchProfile(extended,{schoolId:'other'},'컴공 2학년 재학생인데 장학금').major,undefined);
});

test('destination search exposes deterministic ranking evidence and compiles only registered steps',()=>{
  const opts={profile,destination:'장학금',now:before};
  const results=recommend(catalog,opts);
  assert(results.length>1);
  assert.deepEqual(recommend(catalog,{...opts}).map(p=>p.id),results.map(p=>p.id));
  for(const p of results){
    assert.equal(p.score,p.ranking.reduce((sum,factor)=>sum+factor.weight,0));
    assert(p.ranking.some(factor=>['direct','related_term'].includes(factor.code)));
    assert.equal(p.schoolId,profile.schoolId);
    assert.deepEqual(buildRoute(p,profile,[],before).steps,catalog.programs.find(record=>record.id===p.id).steps);
  }
  assert.equal(recommend(catalog,{profile,destination:'zzx-no-such-route',now:before}).length,0);
  const includingClosed=recommend(catalog,{...opts,includeClosed:true,now:expired});
  assert.equal(includingClosed.filter(p=>!p.welfare).at(-1).id,jpoint.id);
  const firstClosed=includingClosed.findIndex(p=>p.eligibilityResult.status==='closed');
  assert(includingClosed.slice(firstClosed).every(p=>p.eligibilityResult.status==='closed'));
});

test('expiry produces same-intent available alternatives with attributable ranking factors',()=>{
  const purpose=capturePurpose(catalog,jpoint,{destination:'장학금'});
  const report=reroute(catalog,jpoint,{profile,purpose,now:expired});
  assert.equal(report.reason,'closed');
  assert(report.candidates.some(p=>p.id==='campus-scholarships'));
  assert(report.candidates.every(p=>p.id!==jpoint.id && p.schoolId===profile.schoolId));
  for(const p of report.candidates) {
    assert.match(p.why,/장학.*추가 확인 필요/);
    assert(!buildRoute(p,profile,[],expired).gate);
    assert(p.ranking.some(f=>f.code==='preserved_purpose'));
  }
});

test('condition mismatch gives a grounded no-alternative result when the purpose is unsupported',()=>{
  const purpose=capturePurpose(catalog,medical);
  const report=reroute(catalog,medical,{profile:{...profile,enrollment:'leave'},purpose,now:before});
  assert.equal(report.reason,'ineligible');
  assert.deepEqual(report.candidates,[]);
  assert.deepEqual(reroute(catalog,jpoint,{profile:{schoolId:'different'},now:before}).candidates,[]);
});

test('state machine validates phase, gate and next step then preserves progress across rerouting',()=>{
  const step=jpoint.steps.map(s=>s.id), empty=navigationRecord({},jpoint);
  assert.equal(transitionNavigation(jpoint,empty,{type:'confirm',stepId:step[0]}).reason,'phase');
  assert.equal(transitionNavigation(jpoint,empty,{type:'start'},'closed').reason,'closed');
  let record=transitionNavigation(jpoint,empty,{type:'start'}).record;
  assert.equal(transitionNavigation(jpoint,record,{type:'confirm',stepId:step[1]}).reason,'step_order');
  record=transitionNavigation(jpoint,record,{type:'open',stepId:step[0]}).record;
  assert.deepEqual(record.confirmed,[]);
  record=transitionNavigation(jpoint,record,{type:'confirm',stepId:step[0]}).record;
  assert.equal(transitionNavigation(jpoint,record,{type:'confirm',stepId:step[1]},'ineligible').reason,'ineligible');
  record=transitionNavigation(jpoint,record,{type:'reroute'}).record;
  assert.equal(record.phase,'rerouting');
  assert.deepEqual(record.confirmed,[step[0]]);
  assert.equal(transitionNavigation(jpoint,record,{type:'resume'},'closed').reason,'closed');
  record=transitionNavigation(jpoint,record,{type:'resume'}).record;
  for(const id of step.slice(1)) record=transitionNavigation(jpoint,record,{type:'confirm',stepId:id}).record;
  assert.equal(record.phase,'completed');
  const plan=buildRoute(jpoint,profile,completedIndexes(jpoint,record),before);
  assert.equal(plan.nextIndex,-1);
  assert.deepEqual(plan.officialOutcome,{application:'unverified',benefit:'unverified'});
  record=transitionNavigation(jpoint,record,{type:'reopen',stepId:step[1]}).record;
  assert.equal(record.phase,'paused');
  assert.deepEqual(record.confirmed,[step[0]]);
});

test('v2 migration and v3 restoration keep only existing ordered checkpoints',()=>{
  const legacy={saved:[jpoint.id],progress:{[jpoint.id]:[1,0,99]},started:[jpoint.id],lastRoute:jpoint.id};
  const migrated=restoreNavigation(catalog,legacy);
  assert.deepEqual(migrated.navigation[jpoint.id].confirmed,jpoint.steps.slice(0,2).map(s=>s.id));
  const revised=structuredClone(catalog);
  revised.programs[0].steps.splice(1,0,{...jpoint.steps[1],id:'different-step'});
  const restored=restoreNavigation(revised,{...migrated,recordVersion:3});
  assert.deepEqual(restored.navigation[jpoint.id].confirmed,[jpoint.steps[0].id]);
  assert.deepEqual(restoreNavigation(revised,legacy).navigation[jpoint.id].confirmed,[jpoint.steps[0].id]);
  assert.equal(buildRoute(revised.programs[0],profile,completedIndexes(revised.programs[0],restored.navigation[jpoint.id]),before).current.id,'different-step');
});

test('portable records omit profile and link history and merge idempotently by valid prefix',()=>{
  const local={profile,...restoreNavigation(catalog,{
    saved:[jpoint.id],progress:{[jpoint.id]:[0]},opened:{[jpoint.id]:[0]},lastRoute:jpoint.id
  })};
  const file=portableNavigation(local);
  assert.deepEqual(Object.keys(file),['version','saved','navigation']);
  assert.equal(file.navigation[jpoint.id].phase,'paused');
  assert(!JSON.stringify(file).includes('enrollment'));
  assert(!JSON.stringify(file).includes('opened'));
  const merged=mergeNavigation(catalog,{...local,navigation:{}},file);
  assert.deepEqual(mergeNavigation(catalog,merged,file),merged);
  assert.deepEqual(merged.navigation[jpoint.id].confirmed,[jpoint.steps[0].id]);
  assert.throws(()=>mergeNavigation(catalog,local,{version:3,saved:[],navigation:[]}));
});
