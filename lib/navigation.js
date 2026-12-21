import {studentFacts, regionalProfile, restorePurpose, sanitizeProgress} from './engine.js';

export const RECORD_VERSION = 3;
const empty = Object.freeze({phase:'ready', confirmed:Object.freeze([]), opened:Object.freeze([])});
const currentRevision = program => program.routeVersion || 'legacy';
const historyIds = ids => Array.isArray(ids)
  ? [...new Set(ids.filter(id => typeof id === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) && id.length <= 128))].slice(-200) : [];
const phases = new Set(['ready','active','paused','rerouting','completed']);

export function navigationRecord(records, program) {
  return records && Object.hasOwn(records,program.id) ? records[program.id] : empty;
}

function prefix(program, ids) {
  const checked = new Set(Array.isArray(ids) ? ids : []);
  const confirmed = [];
  for (const step of program.steps) {
    if (!checked.has(step.id)) break;
    confirmed.push(step.id);
  }
  return confirmed;
}

export function completedIndexes(program, record) {
  return prefix(program, record.confirmed).map((_, index) => index);
}

export function transitionNavigation(program, record, event, gate = null) {
  const {type, stepId, purpose} = event;
  const phase = record.phase;
  const index = program.steps.findIndex(step => step.id === stepId);
  const reject = reason => ({ok:false, reason, record});
  const accept = fields => ({ok:true, record:{...record, ...fields}});
  if (!phases.has(phase)) return reject('phase');
  switch (type) {
    case 'start':
    case 'resume': {
      if (type === 'start' ? phase !== 'ready' : !['active','paused','rerouting'].includes(phase)) return reject('phase');
      if (gate) return reject(gate);
      return accept({phase:'active', purpose:purpose ?? record.purpose, routeVersion:currentRevision(program), routeChanged:false});
    }
    case 'pause':
      return phase === 'active' ? accept({phase:'paused'}) : reject('phase');
    case 'reroute':
      if (phase === 'ready' || phase === 'completed') return accept({});
      return accept({phase:'rerouting', purpose:purpose ?? record.purpose});
    case 'open':
      if (index < 0) return reject('step');
      return accept({opened:[...new Set([...record.opened, stepId])]});
    case 'confirm': {
      if (phase !== 'active') return reject('phase');
      if (gate) return reject(gate);
      if (index < 0 || index !== record.confirmed.length) return reject('step_order');
      const confirmed = [...record.confirmed, stepId];
      return accept({confirmed, phase:confirmed.length === program.steps.length ? 'completed' : 'active'});
    }
    case 'reopen': {
      if (index < 0 || !record.confirmed.includes(stepId)) return reject('step');
      const earlier = new Set(program.steps.slice(0,index).map(step => step.id));
      return accept({
        confirmed:record.confirmed.slice(0,index),
        opened:record.opened.filter(id => earlier.has(id)),
        phase:phase === 'active' && !gate ? 'active' : 'paused'
      });
    }
    default:
      return reject('event');
  }
}

function normalizeRecord(catalog, program, raw) {
  const confirmed = prefix(program,raw.confirmed);
  const valid = new Set(program.steps.map(step => step.id));
  const opened = Array.isArray(raw.opened) ? [...new Set(raw.opened.filter(id => valid.has(id)))] : [];
  let phase = phases.has(raw.phase) ? raw.phase : 'ready';
  const routeVersion = currentRevision(program);
  const revisionChanged = (raw.routeVersion || 'legacy') !== routeVersion;
  const routeChanged = phase !== 'ready' && Boolean(raw.routeChanged || revisionChanged);
  const confirmedHistory = historyIds([...(Array.isArray(raw.confirmedHistory) ? raw.confirmedHistory : []),
    ...(Array.isArray(raw.confirmed) ? raw.confirmed.filter(id => !confirmed.includes(id)) : [])]);
  if (routeChanged && (phase !== 'completed' || confirmed.length < program.steps.length)) phase = 'rerouting';
  else if (confirmed.length === program.steps.length) phase = 'completed';
  else if (phase === 'completed' || (phase === 'ready' && confirmed.length)) phase = 'paused';
  // A revised route should not inherit an “opened” marker for the new current step.
  const checkedLinks = revisionChanged ? opened.filter(id => confirmed.includes(id)) : opened;
  return {phase, confirmed, opened:checkedLinks, routeVersion, ...(routeChanged ? {routeChanged} : {}),
    ...(confirmedHistory.length ? {confirmedHistory} : {}),
    ...(raw.purpose ? {purpose:restorePurpose(catalog,program,raw.purpose)} : {})};
}

export function restoreNavigation(catalog, raw = {}) {
  const {saved, progress} = sanitizeProgress(raw, catalog.programs);
  const versioned = raw.recordVersion === RECORD_VERSION || raw.version === RECORD_VERSION;
  const opened = sanitizeProgress({progress:raw.opened}, catalog.programs).progress;
  const started = new Set(Array.isArray(raw.started) ? raw.started : []);
  const navigation = {};
  for (const program of catalog.programs) {
    const id = program.id;
    let previous = Object.hasOwn(raw.navigation ?? {},id) ? raw.navigation[id] : undefined;
    if (!versioned) {
      const stored = raw.progress?.[id];
      const indices = program.legacyStepCount && Array.isArray(stored)
        ? stored.filter(index => Number.isInteger(index) && index >= 0 && index < program.legacyStepCount)
        : progress[id] || [];
      const legacyOpened = opened[id] || [];
      if (!indices.length && !legacyOpened.length && !started.has(id)) continue;
      previous = {
        phase:started.has(id) || indices.length ? 'active' : 'ready',
        confirmed:indices.map(index => `${id}-${index}`),
        opened:legacyOpened.map(index => `${id}-${index}`)
      };
    }
    if (previous && typeof previous === 'object' && !Array.isArray(previous)) navigation[id] = normalizeRecord(catalog,program,previous);
  }
  const lastRoute = typeof raw.lastRoute === 'string' && Object.hasOwn(navigation,raw.lastRoute) ? raw.lastRoute : null;
  return {saved, navigation, lastRoute};
}

// Indices are included in local storage for older StepNav clients. Stable IDs are authoritative.
export function localNavigationFields(catalog, navigation) {
  const progress = {}, opened = {}, started = [];
  for (const program of catalog.programs) {
    if (!Object.hasOwn(navigation,program.id)) continue;
    const record = navigation[program.id];
    progress[program.id] = completedIndexes(program,record);
    opened[program.id] = program.steps.flatMap((step,index) => record.opened.includes(step.id) ? [index] : []);
    if (record.phase !== 'ready') started.push(program.id);
  }
  return {recordVersion:RECORD_VERSION, progress, opened, started};
}

export function portableNavigation(state) {
  const navigation = Object.fromEntries(Object.entries(state.navigation)
    .filter(([,record]) => record.confirmed.length || record.confirmedHistory?.length)
    .map(([id,record]) => [id,{
      phase:record.phase === 'completed' ? 'completed' : 'paused',
      confirmed:record.confirmed, ...(record.routeVersion ? {routeVersion:record.routeVersion} : {}),
      ...(record.routeChanged ? {routeChanged:true} : {}),
      ...(record.confirmedHistory?.length ? {confirmedHistory:record.confirmedHistory} : {}),
      ...(record.purpose ? {purpose:record.purpose} : {})
    }]));
  return {version:RECORD_VERSION, saved:state.saved, navigation};
}

export function mergeNavigation(catalog, current, incoming) {
  const version = incoming?.version;
  const section = version === 2 ? incoming?.progress : incoming?.navigation;
  if (![2,RECORD_VERSION].includes(version) || !Array.isArray(incoming?.saved) ||
      !section || typeof section !== 'object' || Array.isArray(section)) throw new TypeError('Invalid StepNav record file');
  const imported = restoreNavigation(catalog,incoming);
  const saved = new Set([...current.saved,...imported.saved]);
  const navigation = {...current.navigation};
  for (const program of catalog.programs) {
    const candidate = navigationRecord(imported.navigation,program);
    const existing = navigationRecord(navigation,program);
    const confirmedHistory = historyIds([...(existing.confirmedHistory || []),...(candidate.confirmedHistory || [])]);
    const further = candidate.confirmed.length > existing.confirmed.length;
    if (!further && confirmedHistory.length === (existing.confirmedHistory || []).length) continue;
    const progress = further ? {
      confirmed:candidate.confirmed, routeVersion:candidate.routeVersion,
      phase:candidate.phase === 'completed' ? 'completed' : existing.phase === 'active' ? 'active' : candidate.phase,
      purpose:existing.purpose ?? candidate.purpose
    } : {};
    navigation[program.id] = {...existing, ...progress, ...(confirmedHistory.length ? {confirmedHistory} : {})};
    saved.add(program.id);
  }
  return {...current, navigation, saved:[...saved]};
}

// ---------------------------------------------------------------- composite journey records (Phase 5)
// Several composite journeys can be kept; one of them is active. Snapshots hold catalog IDs and the three
// rule fields the router compares (enrollment, year, major). Older storage held a single `journey`; it is
// migrated into the list, and the active snapshot keeps being mirrored to `journey` for older clients.
export const JOURNEY_LIMIT = 8;
const FOCUSES = ['balanced','urgent','simple','certain'];
const PROFILE_VALUES = {enrollment:['','enrolled','leave','graduate'], year:['','1','2','3','4','5']};
const plainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const shortText = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';

function journeyKey(snapshot) {
  return JSON.stringify([snapshot.stops, snapshot.goal?.destination ?? '', [...(snapshot.goal?.targets ?? [])].sort(), snapshot.goal?.category ?? 'all']);
}

function hashText(text) {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, '0');
}

/** A stable id for a journey: the first snapshot's plan, route and creation time. */
export function journeyIdOf(snapshot) {
  return 'journey-' + hashText([snapshot.planId, snapshot.routeId, snapshot.createdAt, snapshot.stops.join('>')].join('|'));
}

/** Validates one stored or imported snapshot. Unknown program IDs are kept so a replan can explain the removal. */
export function sanitizeJourney(catalog, raw) {
  if (!plainObject(raw) || !Array.isArray(raw.stops)) return null;
  const stops = [...new Set(raw.stops.filter(id => typeof id === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) && id.length <= 100))].slice(0, 12);
  if (!stops.some(id => catalog.programs.some(p => p.id === id))) return null;
  const goal = plainObject(raw.goal) ? raw.goal : {};
  const categories = new Set(catalog.categories.map(c => c.id));
  const majors = new Set(catalog.schools.flatMap(s => (s.profileFields?.major?.options ?? []).map(([value]) => value)));
  const profile = plainObject(raw.profile) ? raw.profile : {};
  const snapshot = {
    planId:shortText(raw.planId, 40), routeId:shortText(raw.routeId, 40), strategy:shortText(raw.strategy, 40),
    dataVersion:shortText(raw.dataVersion, 40),
    goal:{
      destination:shortText(goal.destination, 180),
      targets:Array.isArray(goal.targets) ? [...new Set(goal.targets.filter(id => typeof id === 'string' && id.length <= 100))].slice(0, 12) : [],
      category:typeof goal.category === 'string' && (goal.category === 'all' || categories.has(goal.category)) ? goal.category : 'all'
    },
    focus:FOCUSES.includes(raw.focus) ? raw.focus : 'balanced',
    stops,
    profile:{
      enrollment:PROFILE_VALUES.enrollment.includes(profile.enrollment) ? profile.enrollment : '',
      year:PROFILE_VALUES.year.includes(profile.year) ? profile.year : '',
      major:typeof profile.major === 'string' && (profile.major === '' || majors.has(profile.major)) ? profile.major : '',
      ...(catalog.dataset==='public-demo'?studentFacts(profile):{}),
      ...regionalProfile(profile)
    },
    createdAt:shortText(raw.createdAt, 40)
  };
  const id = typeof raw.id === 'string' && /^journey-[a-f0-9]{8}$/.test(raw.id) ? raw.id : journeyIdOf(snapshot);
  const savedAt = shortText(raw.savedAt, 40) || snapshot.createdAt;
  return {id, ...snapshot, savedAt, updatedAt:shortText(raw.updatedAt, 40) || savedAt};
}

/** Reads `journeys` and the legacy single `journey`. Returns the list and the active id. */
export function restoreJourneys(catalog, raw = {}) {
  const journeys = [];
  const add = value => {
    const journey = sanitizeJourney(catalog, value);
    if (!journey || journeys.some(j => j.id === journey.id || journeyKey(j) === journeyKey(journey))) return null;
    journeys.push(journey);
    return journey;
  };
  for (const value of Array.isArray(raw.journeys) ? raw.journeys : []) add(value);
  let activeJourney = typeof raw.activeJourney === 'string' && journeys.some(j => j.id === raw.activeJourney) ? raw.activeJourney : null;
  if (plainObject(raw.journey)) {
    const legacy = sanitizeJourney(catalog, raw.journey);
    const existing = legacy && journeys.find(j => j.id === legacy.id || journeyKey(j) === journeyKey(legacy));
    const migrated = existing || add(raw.journey);
    // Storage written before Phase 5 has only `journey`: that journey is the active one.
    if (migrated && raw.activeJourney === undefined) activeJourney = migrated.id;
  }
  const kept = journeys.slice(-JOURNEY_LIMIT);
  return {journeys:kept, activeJourney:kept.some(j => j.id === activeJourney) ? activeJourney : null};
}

export function activeJourneyOf(state) {
  return (state.journeys ?? []).find(j => j.id === state.activeJourney) ?? null;
}

/** Adds a snapshot (or replaces the journey with the same id) and makes it active. */
export function saveJourney(state, snapshot, {now = new Date().toISOString(), replaceId = null} = {}) {
  const journeys = [...(state.journeys ?? [])];
  const index = journeys.findIndex(j => j.id === (replaceId ?? snapshot.id) || (!replaceId && journeyKey(j) === journeyKey(snapshot)));
  const id = index >= 0 ? journeys[index].id : snapshot.id ?? journeyIdOf(snapshot);
  const journey = {...snapshot, id, savedAt:index >= 0 ? journeys[index].savedAt : now, updatedAt:now};
  if (index >= 0) journeys[index] = journey;
  else journeys.push(journey);
  // Keep the newest records; the active one is never dropped.
  while (journeys.length > JOURNEY_LIMIT) journeys.splice(journeys.findIndex(j => j.id !== id), 1);
  return {...state, journeys, activeJourney:id};
}

export function removeJourney(state, id) {
  const journeys = (state.journeys ?? []).filter(j => j.id !== id);
  const activeJourney = state.activeJourney === id ? null : state.activeJourney ?? null;
  return {...state, journeys, activeJourney};
}

export function activateJourney(state, id) {
  return (state.journeys ?? []).some(j => j.id === id) ? {...state, activeJourney:id} : state;
}

/** Fields written to local storage. `journey` mirrors the active snapshot for StepNav versions before Phase 5. */
export function localJourneyFields(state) {
  const active = activeJourneyOf(state);
  return {journeys:state.journeys ?? [], activeJourney:active ? active.id : null, journey:active};
}

/** Record-file form: no situation fields, and the destination only when it is catalog vocabulary. */
export function portableJourneys(catalog, state) {
  const known = new Set([...catalog.categories.flatMap(c => c.terms), ...catalog.programs.flatMap(p => [p.title, ...p.tags])].map(term => term.normalize('NFKC').replace(/\s+/g, '').toLowerCase()));
  const vocabulary = text => known.has(String(text).normalize('NFKC').replace(/\s+/g, '').toLowerCase()) ? text : '';
  return (state.journeys ?? []).map(j => ({
    id:j.id, planId:j.planId, routeId:j.routeId, strategy:j.strategy, dataVersion:j.dataVersion,
    goal:{...j.goal, destination:vocabulary(j.goal.destination)}, focus:j.focus, stops:j.stops,
    createdAt:j.createdAt, savedAt:j.savedAt, updatedAt:j.updatedAt
  }));
}

/**
 * Imports journeys from a record file. Exported journeys carry no situation, so the importing device's
 * current rule fields become their reference point. The active journey changes only when none is active.
 */
export function mergeJourneys(catalog, current, incoming, profile = {}) {
  const list = Array.isArray(incoming?.journeys) ? incoming.journeys : [];
  let state = {...current, journeys:[...(current.journeys ?? [])], activeJourney:current.activeJourney ?? null};
  let added = 0;
  for (const raw of list.slice(0, JOURNEY_LIMIT)) {
    const journey = sanitizeJourney(catalog, {...raw, profile});
    if (!journey || state.journeys.some(j => j.id === journey.id || journeyKey(j) === journeyKey(journey))) continue;
    if (state.journeys.length >= JOURNEY_LIMIT) break;
    state.journeys.push(journey);
    added += 1;
  }
  if (!state.activeJourney && state.journeys.length) state.activeJourney = state.journeys.at(-1).id;
  return {state, added};
}

// Three-way merge under the origin's write lock. Absence after a removal wins
// over an edit based on the old record. Imports keep an existing local entry.
const equalValue=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function patchEntries(base={},next={},latest={},importing=false){
  const out={...latest};
  for(const id of new Set([...Object.keys(base),...Object.keys(next)])){
    if(equalValue(base[id],next[id]))continue;
    if(!Object.hasOwn(next,id))delete out[id];
    else if(importing&&Object.hasOwn(latest,id))continue;
    else if(!Object.hasOwn(base,id)||Object.hasOwn(latest,id))out[id]=next[id];
  }
  return out;
}
const byId=items=>Object.fromEntries((items||[]).map(row=>[row.id,row]));
export function mergeTabRecords(base,next,latest,importing=false){
  const merged={...latest};
  for(const field of ['lastRoute','activeJourney','profile','birthDate']){
    if(!equalValue(base[field],next[field]))merged[field]=next[field];
  }
  for(const key of ['navigation','notes','archive']){
    if(next[key])merged[key]=patchEntries(base[key],next[key],latest[key],importing);
  }
  const saved=new Set(latest.saved);
  for(const id of base.saved)if(!next.saved.includes(id))saved.delete(id);
  for(const id of next.saved)if(!base.saved.includes(id))saved.add(id);
  merged.saved=[...saved];
  if(merged.notes)for(const id of Object.keys(merged.notes))if(!saved.has(id))delete merged.notes[id];
  const journeys=patchEntries(byId(base.journeys),byId(next.journeys),byId(latest.journeys),importing);
  merged.journeys=Object.values(journeys);
  if(merged.journeys.length>JOURNEY_LIMIT)throw new RangeError('journey limit');
  if(!Object.hasOwn(journeys,merged.activeJourney))merged.activeJourney=null;
  if(next.noticeWatches){
    merged.noticeWatches=patchEntries(base.noticeWatches,next.noticeWatches,latest.noticeWatches);
    if(Object.keys(merged.noticeWatches).length>8)throw new RangeError('notice watch limit');
  }
  if(next.watches){
    merged.watches=Object.values(patchEntries(byId(base.watches),byId(next.watches),byId(latest.watches)));
    if(merged.watches.length>8)throw new RangeError('watch limit');
  }
  if(next.agency){
    const before=byId(base.agency), now=byId([...(latest.agency||[])].reverse()), edits=byId(next.agency);
    for(const id of Object.keys(before))if(!edits[id]){
      const row=now[id];
      // Do not delete an application recorded in another tab after this tab loaded.
      if(row&&!equalValue(row,before[id])&&(row.submittedAt||row.history?.length||row.followup))now[id]={...row,archived:true};
      else delete now[id];
    }
    for(const change of [...next.agency].reverse()){
      const {id}=change, old=before[id], row=now[id];
      if(!old){
        if(!row)now[id]=change;
        continue;
      }
      if(!row||importing||equalValue(old,change))continue;
      if(change.archived!==old.archived)now[id]={...row,archived:change.archived};
      if(row.round?.[0]>change.round?.[1]||row.round?.[0]>old.round?.[1]&&!change.round)continue;
      const switched=change.round?.[0]>old.round?.[1]||change.history?.length>(old.history?.length||0);
      if(switched&&row.round?.[0]!==change.round?.[0]){
        const history=[...(row.history||[])];
        if(row.submittedAt)history.push({submittedAt:row.submittedAt,result:row.followup==='result',round:row.round});
        now[id]={...change,archived:now[id].archived,history};
        continue;
      }
      // Two tabs can observe the same rollover before either has saved it.
      const baseline=switched?{...old,done:[],followup:undefined,submittedAt:undefined}:old;
      const done=new Set(row.done), steps={...row.steps};
      for(const key of Object.keys(change.steps)){
        if(change.steps[key]===old.steps[key]&&change.done.includes(key)===baseline.done.includes(key))continue;
        // A stale tab cannot certify an announcement revision it never saw.
        if(steps[key]!==old.steps[key]&&steps[key]!==change.steps[key])continue;
        steps[key]=change.steps[key];
        if(change.done.includes(key))done.add(key);else done.delete(key);
      }
      now[id]={...now[id],steps,done:[...done],
        ...(!equalValue(change.round,old.round)?{round:change.round}:{}),
        ...(change.followup!==baseline.followup&&row.submittedAt===baseline.submittedAt?{followup:change.followup}:{}),
        ...(change.submittedAt!==baseline.submittedAt&&row.submittedAt===baseline.submittedAt?{submittedAt:change.submittedAt,followup:change.followup}:{}),...(change.grade!==old.grade?{grade:change.grade}:{}),
        ...(change.title!==old.title?{title:change.title}:{})};
    }
    merged.agency=Object.values(now).reverse();
    if(merged.agency.length>100)throw new RangeError('agency limit');
  }
  return merged;
}
