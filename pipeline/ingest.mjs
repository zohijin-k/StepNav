import {randomUUID} from 'node:crypto';
import {canonicalUrl, CollectionError, sha, UNKNOWN} from './collector.mjs';
import {adapterFor, FIELD_NAMES} from './adapters.mjs';
import {classify} from './classifier.mjs';
import {clearMisses, diffFields, postIdOf, postKey, trackMiss, trackPost} from './detect.mjs';
import {officialApply} from './html.mjs';
import {archive} from './state.mjs';
import {flagMissingYouth, policyMatches} from './youth-review.mjs';
import {BRIEFING_ADAPTER, BRIEFING_DETAIL, BRIEFING_NOTICE_PATH} from './korea-briefing.mjs';

const fieldNames = FIELD_NAMES;
// Deletion policy of the manual `collect` command before Phase 8; the source registry sets the values used in operation.
const LEGACY_DELETION = {minMisses:2, minHours:0};
const digest = value => sha(JSON.stringify(value));
const validDate = value => {
  const day = value.slice(0, 10);
  const date = new Date(day);
  return Number.isFinite(+date) && date.toISOString().startsWith(day) &&
    (day === value || /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d[+-]\d{2}:\d{2}$/.test(value) && Number.isFinite(Date.parse(value)));
};
const endTime = value => Date.parse(value.includes('T') ? value : value + 'T23:59:59.999+09:00');

export function validateFields(fields) {
  if (!fields || Object.keys(fields).length !== fieldNames.length ||
      fieldNames.some(name => typeof fields[name] !== 'string' || !fields[name].trim() || fields[name].length > 12000)) {
    throw Error('Missing or invalid normalized fields');
  }
  if (fields.title === UNKNOWN) throw Error('The official program title is missing');
  if (fields.apply !== UNKNOWN && officialApply(fields.apply) === UNKNOWN) throw Error('Invalid official application link');
  validatePeriod(fields);
  return fields;
}

export function validatePeriod({opensAt, deadline}) {
  for (const date of [opensAt, deadline]) {
    if (date !== UNKNOWN && !validDate(date)) throw Error('Invalid application period: ' + date);
  }
  if (opensAt !== UNKNOWN && deadline !== UNKNOWN &&
      Date.parse(opensAt.includes('T') ? opensAt : opensAt + 'T00:00:00+09:00') > endTime(deadline)) {
    throw Error('Application period starts after the deadline');
  }
}

export function baselineFields(program) {
  return {
    title:program.title, target:UNKNOWN, eligibility:program.eligibility, period:program.schedule,
    benefit:program.benefit, documents:program.documents?.join(' · ') || UNKNOWN, procedure:UNKNOWN,
    department:program.publisher, apply:program.apply, opensAt:program.opensAt || UNKNOWN, deadline:program.deadline || UNKNOWN
  };
}

function programIdFor(state, sourceUrl, {programId, identity}) {
  if (programId) return programId;
  const key = sourceUrl + '\n' + identity;
  if (state.identities?.[key]) return state.identities[key];
  const legacy = state.identities?.[identity];
  const legacyKey = sourceUrl + '\n' + legacy;
  if (legacy && (state.sources[legacyKey] || state.proposals.some(item => item.key === legacyKey))) return legacy;
  return 'welfare-' + digest([sourceUrl, identity]).slice(0,16);
}

function propose(state, seed, record, observation, now) {
  const fields = record.fields && validateFields(record.fields);
  const policy = record.details?.policy;
  const scope = policy?.scope;
  // An explicit registry mapping or an existing identity can retain a catalog ID. Similar titles are review leads.
  const programId = programIdFor(state, observation.sourceUrl, record);
  const original = seed.programs.find(program => program.id === programId);
  const key = observation.sourceUrl + '\n' + programId;
  const prior = state.sources[key];
  const previous = scope && state.proposals.findLast(item => item.key === key && item.fields);
  const approved = state.proposals.findLast(item => item.programId === programId && item.decision?.status === 'approved');
  // A notice that disappears before it was ever published needs no deletion review: its open candidates are closed.
  if (record.deleted && !original && !(approved && approved.status !== 'removed')) {
    for (const pending of state.proposals) {
      if (pending.key === key && !pending.decision) pending.decision = {status:'superseded', at:now, reason:'source-removed'};
    }
    delete state.sources[key];
    return 'withdrawn';
  }
  // Phase 8: a program the catalog has never held is classified. A notice that is not student support is kept out of
  // the review queue and the catalog; it is listed under `excluded` with the rule that decided it, and an operator can
  // overrule that. Sources an operator mapped or selected by hand are never dropped by the classifier.
  let classification;
  if (fields && !original && !approved) {
    const override = state.overrides?.[record.identity];
    classification = override
      ? {support:true, category:override.category, confidence:'high', reason:'operator-override', by:override.by, note:override.note}
      : record.category ? {support:true, category:record.category, confidence:'high', reason:'official-source-category'} : classify(fields);
    if (!classification.support && !record.programId && !record.curated) {
      const signature = digest([fields, record.textHash]);
      const excluded = state.excluded ||= {};
      if (excluded[record.identity]?.signature !== signature) {
        excluded[record.identity] = {identity:record.identity, title:fields.title, sourceUrl:observation.sourceUrl, reason:classification.reason,
          scores:classification.scores, at:now, signature, observationId:observation.id};
      }
      for (const pending of state.proposals) {
        if (pending.key === key && !pending.decision) pending.decision = {status:'superseded', at:now};
      }
      delete state.sources[key];
      return 'excluded';
    }
    if (state.excluded?.[record.identity]) delete state.excluded[record.identity];
  }
  if (fields && !record.programId && record.identity) (state.identities ||= {})[observation.sourceUrl + '\n' + record.identity] = programId;
  const before = prior?.fields || approved?.fields || (original && baselineFields(original)) || null;
  const closed = Boolean(fields && (policy?.applicationStatus === 'closed' || fields.deadline !== UNKNOWN && endTime(fields.deadline) < Date.parse(now)));
  const status = record.deleted ? 'removed' : closed ? 'closed' : 'present';
  const signature = digest([fields, status, record.textHash, ...(scope ? [record.details] : [])]);
  if (prior?.signature === signature) {
    // Seen again, nothing changed: no duplicate proposal. The time is kept so the source can be reconfirmed.
    Object.assign(prior, {lastSeenAt:now, lastObservationId:observation.id});
    if (record.matches) {
      const existing = state.proposals.findLast(item => item.key === key && !item.decision);
      if (existing && (existing.matches?.length || record.matches.length)) existing.matches = record.matches;
    }
    return 'unchanged';
  }
  state.sources[key] = {fields, status, signature, lastSeenAt:now, lastObservationId:observation.id};
  const changes = diffFields(before, fields, fieldNames);
  const kinds = [];
  if (status === 'removed') kinds.push('deleted');
  else {
    if (!before || prior?.status === 'removed' || approved?.status === 'removed') kinds.push('new');
    if (before && (Object.keys(changes).length ||
        previous && JSON.stringify(previous.details) !== JSON.stringify(record.details))) kinds.push('changed');
    if (closed && prior?.status !== 'closed') kinds.push('closed');
    if (!kinds.length) kinds.push(prior?.status === 'closed' ? 'reopened' : 'source-reviewed');
  }

  for (const pending of state.proposals) {
    if (pending.key === key && !pending.decision) pending.decision = {status:'superseded', at:now};
  }
  state.proposals.push({
    id:randomUUID(), key, programId, kinds, status, before, fields, changes,
    ...(record.identity ? {identity:record.identity} : {}),
    observationId:observation.id, createdAt:now, ...(record.textHash ? {textHash:record.textHash} : {}),
    ...(postIdOf(observation.sourceUrl) ? {postId:postIdOf(observation.sourceUrl)} : {}),
    ...(record.segment ? {segment:true} : {}), ...(record.details ? {details:record.details} : {}),
    ...(previous?.details ? {beforeDetails:previous.details} : {}),
    ...(record.matches?.length ? {matches:record.matches} : {}),
    ...(classification ? {classification} : {})
  });
  return 'proposed';
}

function registerLinks(state, source, staticUrls, links, now) {
  const {origin} = new URL(source.url);
  const known = new Set([...staticUrls, ...Object.keys(state.discovered)].map(postKey));
  for (const {url, title, adapter} of links) {
    if (new URL(url).origin !== origin || staticUrls.has(url) || Object.hasOwn(state.discovered,url)) continue;
    // The same post listed under another address (menu or paging parameters) is not collected twice.
    if (known.has(postKey(url))) continue;
    known.add(postKey(url));
    if (Object.keys(state.discovered).length >= 1000) break;
    state.discovered[url] = {url, kind:'detail', programIds:[], title, discoveredAt:now,
      ...(adapter ? {adapter, parentSourceId:source.id, method:source.method} : {})};
  }
}

export function allowsDiscovered(source, active) {
  if (source.adapter !== BRIEFING_DETAIL) return active.some(parent => new URL(parent.url).origin === new URL(source.url).origin);
  const url = new URL(source.url);
  return url.pathname === BRIEFING_NOTICE_PATH && active.some(parent => parent.id === source.parentSourceId &&
    parent.adapter === BRIEFING_ADAPTER && new URL(parent.url).origin === url.origin && parent.board.noticeIds.includes(url.searchParams.get('newsId')));
}

export async function ingest({state, root, seed, config, collector, includeDiscovered = true, now = () => new Date().toISOString(),
  trigger = 'manual', knownSources = config.sources, activeSources = config.sources, discoveredIntervalMinutes = 0}) {
  const run = {id:randomUUID(), trigger, startedAt:now(), observations:0, parsed:0, failures:[], drafts:0, unchanged:0, excluded:0, sources:[]};
  run.provenance = config.environment === 'fixture' ? 'fixture' : collector.provenance ?? 'unrecorded';
  const before = state.proposals.length;
  const deletion = {...LEGACY_DELETION, ...(config.deletion ?? {})};
  const urls = new Set(knownSources.map(source => canonicalUrl(source.url)));
  const details = () => Object.values(state.discovered).filter(source => !urls.has(source.url))
    .filter(source => source.adapter !== BRIEFING_DETAIL || allowsDiscovered(source, activeSources) &&
      !run.sources.some(result => result.id === source.parentSourceId && result.restricted))
    .filter(source => !discoveredIntervalMinutes || !source.lastAttemptAt ||
      Date.parse(now()) - Date.parse(source.lastAttemptAt) >= discoveredIntervalMinutes * 60_000)
    .sort((a,b) => (a.lastAttemptAt || '').localeCompare(b.lastAttemptAt || '')).slice(0,5);
  const collect = async source => {
    const sourceUrl = canonicalUrl(source.url);
    if (Object.hasOwn(state.discovered,sourceUrl)) state.discovered[sourceUrl].lastAttemptAt = now();
    const startedAt = now();
    const result = {url:sourceUrl, startedAt, method:source.method, adapter:source.adapter, ...(source.id ? {id:source.id} : {}),
      ...(source.parentSourceId ? {parentSourceId:source.parentSourceId} : {}), outcome:'failed'};
    const provenance = collector.provenanceFor?.(source);
    if (provenance) result.provenance = provenance;
    run.sources.push(result);
    let observation;
    let stage = 'collection';
    try {
      const adapter = adapterFor(source);
      const response = await adapter.collect(collector, source, sourceUrl);
      const {raw, status, collectedAt, type, robotsHash, policyUrl, url} = response;
      const minimal = [BRIEFING_ADAPTER, BRIEFING_DETAIL].includes(adapter.id);
      observation = {id:randomUUID(), runId:run.id, sourceUrl, url, collectedAt, status, type, robotsHash, policyUrl,
        ...(source.method ? {method:source.method, adapter:adapter.id} : {}), ...(source.parentSourceId ? {parentSourceId:source.parentSourceId} : {})};
      // Soft-error HTML is kept out of the publication path, even if a server replies 200.
      if (Number.isInteger(response.attempts)) result.attempts = response.attempts;
      if (status === 200 && !minimal) observation.rawHash = archive(root, raw);
      if (minimal && raw) Object.assign(observation, {responseHash:sha(raw), bytes:raw.length, attempts:response.attempts});
      state.observations.push(observation);
      run.observations++;
      const metadata = state.sources[sourceUrl] ||= {misses:0, managedIds:[]};
      if (status !== 200) {
        // Only an explicit "not found" from the site reaches this point (404/410). Whether that is enough to propose
        // a deletion is decided by the registry's deletion policy: repeated misses over a minimum period, or 410 Gone.
        const miss = trackMiss(state, metadata, {url:sourceUrl, status, now:now(), policy:deletion});
        if (source.kind === 'detail' && miss.candidate) {
          const ids = new Set([...source.programIds, ...metadata.managedIds]);
          result.withdrawn = 0;
          for (const programId of ids) if (propose(state, seed, {programId, deleted:true}, observation, now()) === 'withdrawn') result.withdrawn++;
        }
        run.failures.push({sourceUrl, stage, code:'http', message:'HTTP ' + status});
        Object.assign(result, {outcome:'not-found', code:'http', status, misses:miss.misses, deletionCandidate:miss.candidate});
        return;
      }
      if (response.coverage) {
        observation.coverage = response.coverage;
        observation.robotsStatus = response.robotsStatus ?? 200;
      }
      stage = 'parsing';
      const resultData = adapter.parse(raw, source, {previous:metadata, type, response});
      const {records, rowCount, links = [], textHash, unmapped, evidence, crawl} = resultData;
      if (rowCount) observation.rowCount = rowCount;
      if (unmapped) run.failures.push({sourceUrl, stage, code:'mapping', message:'Source changed; configure a section for each program: ' + unmapped.join(', ')});
      const unique = new Map();
      for (const record of records) {
        validateFields(record.fields);
        const identity = record.programId || record.identity;
        if (unique.has(identity) && digest(unique.get(identity)) !== digest(record)) {
          throw Error('Multiple different records share the same official identity: ' + identity);
        }
        unique.set(identity, record);
      }
      if (minimal) {
        observation.rawHash = archive(root, JSON.stringify(evidence));
        observation.evidenceKind = 'html-facts';
      }
      clearMisses(metadata);
      const recordsWithIds = [...unique.values()].map(record => ({...record, programId:programIdFor(state,sourceUrl,record)}));
      const matches = policyMatches(recordsWithIds,state,seed,baselineFields,sourceUrl);
      const outcomes = {proposed:0, unchanged:0, excluded:0, withdrawn:0};
      const proposalStart = state.proposals.length;
      for (const record of unique.values()) {
        const outcome = propose(state, seed, {...record, matches:matches.get(record.identity)}, observation, now());
        if (outcome in outcomes) outcomes[outcome]++;
      }
      const observedIds = state.proposals.filter(item => item.observationId === observation.id).map(item => item.programId);
      if (response.coverage) {
        const programIds = recordsWithIds.map(record => record.programId);
        response.coverage.possibleDuplicates = [...matches.values()].filter(list => list.length).length;
        response.coverage.missing = flagMissingYouth(state,metadata,observation,programIds,deletion,now(),randomUUID);
      }
      metadata.managedIds = [...new Set([...metadata.managedIds, ...observedIds])];
      metadata.textHash = textHash;
      metadata.lastSuccessAt = now();
      observation.normalized = unique.size;
      observation.discovered = links.length;
      // Post identity and content history: the same post is one entry, and each content change is a kept revision.
      observation.change = trackPost(state, {url:sourceUrl, contentHash:textHash ?? observation.rawHash, rawHash:observation.rawHash, observationId:observation.id, now:now()});
      registerLinks(state, source, urls, links, now());
      run.parsed++;
      run.unchanged += outcomes.unchanged;
      run.excluded += outcomes.excluded;
      const proposals = state.proposals.slice(proposalStart);
      Object.assign(result, {outcome:unmapped ? 'needs-mapping' : 'ok', change:observation.change, records:unique.size, ...outcomes,
        newCandidates:proposals.filter(item => item.kinds.includes('new')).length,
        changedCandidates:proposals.filter(item => item.kinds.includes('changed')).length,
        ...(crawl ? {crawl} : {}), ...(adapter.id === BRIEFING_DETAIL ? {possibleDuplicates:[...matches.values()].filter(list => list.length).length} : {}),
        ...(response.coverage ? {coverage:response.coverage} : {})});
    } catch (error) {
      if (error instanceof CollectionError && error.code === 'parse') stage = 'parsing';
      const code = error.code || (stage === 'parsing' ? 'parse' : 'collection');
      run.failures.push({sourceUrl, stage, code, message:error.message, ...(error.status ? {status:error.status} : {}),
        ...(error.retryAt ? {retryAt:error.retryAt} : {})});
      // A failed request or an unreadable page is a temporary condition of the source, never evidence about the post.
      Object.assign(result, {outcome:'failed', stage, code, ...(error.status ? {status:error.status} : {}), ...(error.retryAt ? {retryAt:error.retryAt} : {}),
        restricted:Boolean(error.restricted || ['access', 'robots', 'policy'].includes(code))});
    } finally {
      result.finishedAt = now();
      result.durationMs = Date.parse(result.finishedAt) - Date.parse(startedAt);
    }
  };
  for (const source of config.sources) await collect(source);
  if (includeDiscovered) for (const source of details()) await collect(source);
  run.finishedAt = now();
  run.drafts = state.proposals.length - before;
  run.status = !run.sources.length ? 'idle' : !run.failures.length ? 'success' : run.parsed ? 'partial' : 'failed';
  state.runs.push(run);
  return run;
}
