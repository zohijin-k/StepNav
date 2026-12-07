import {randomUUID} from 'node:crypto';
import {canonicalUrl, CollectionError, compact, sha, UNKNOWN} from './collector.mjs';
import {adapterFor, FIELD_NAMES} from './adapters.mjs';
import {classify} from './classifier.mjs';
import {clearMisses, diffFields, postIdOf, postKey, trackMiss, trackPost} from './detect.mjs';
import {officialApply} from './html.mjs';
import {archive} from './state.mjs';
import {flagMissingYouth, youthMatches} from './youth-review.mjs';

const fieldNames = FIELD_NAMES;
// Deletion policy of the manual `collect` command before Phase 8; the source registry sets the values used in operation.
const LEGACY_DELETION = {minMisses:2, minHours:0};
const digest = value => sha(JSON.stringify(value));
const keyText = value => compact(value).normalize('NFKC').toLowerCase().replace(/\s/g,'');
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
  for (const date of [fields.opensAt, fields.deadline]) {
    if (date !== UNKNOWN && !validDate(date)) throw Error('Invalid application period: ' + date);
  }
  if (fields.opensAt !== UNKNOWN && fields.deadline !== UNKNOWN &&
      Date.parse(fields.opensAt.includes('T') ? fields.opensAt : fields.opensAt + 'T00:00:00+09:00') > endTime(fields.deadline)) {
    throw Error('Application period starts after the deadline');
  }
  return fields;
}

export function baselineFields(program) {
  return {
    title:program.title, target:UNKNOWN, eligibility:program.eligibility, period:program.schedule,
    benefit:program.benefit, documents:program.documents?.join(' · ') || UNKNOWN, procedure:UNKNOWN,
    department:program.publisher, apply:program.apply, opensAt:program.opensAt || UNKNOWN, deadline:program.deadline || UNKNOWN
  };
}

function propose(state, seed, record, observation, now) {
  const fields = record.fields && validateFields(record.fields);
  // A reviewed title/department pair also identifies the same program across multiple official sources.
  const policy = record.details?.policy;
  const scope = policy?.scope;
  const sameProgram = program => fields && program.fields && keyText(program.fields.title) === keyText(fields.title) &&
    fields.department !== UNKNOWN && keyText(program.fields.department) === keyText(fields.department) &&
    (!scope || scope === program.details?.policy?.scope &&
      policy.documentType === program.details.policy.documentType && policy.sourceId === program.details.policy.sourceId);
  const known = fields && state.proposals.find(item => item.programId && sameProgram(item));
  const original = seed.programs.find(program => program.id === record.programId ||
    (!record.programId && sameProgram({fields:baselineFields(program), details:{policy:program.policy}})));
  // The same post (or the same program inside a post) stays the same program when its department or wording changes.
  const tracked = !record.programId && record.identity ? state.identities?.[record.identity] : null;
  const programId = record.programId || tracked || original?.id || known?.programId ||
    'welfare-' + digest(policy?.sourceId ? record.identity : fields?.department !== UNKNOWN && fields ? [keyText(fields.department), keyText(fields.title), ...(scope ? [scope, record.details.policy.documentType] : [])] : record.identity).slice(0,16);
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
    if (!classification.support && !record.programId && !record.curated && !known) {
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
  if (fields && !record.programId && record.identity) (state.identities ||= {})[record.identity] = programId;
  const before = prior?.fields || approved?.fields || (original && baselineFields(original)) || null;
  const closed = Boolean(fields && (policy?.applicationStatus === 'closed' || fields.deadline !== UNKNOWN && endTime(fields.deadline) < Date.parse(now)));
  const status = record.deleted ? 'removed' : closed ? 'closed' : 'present';
  const signature = digest([fields, status, record.textHash, ...(scope ? [record.details] : [])]);
  if (prior?.signature === signature) {
    // Seen again, nothing changed: no duplicate proposal. The time is kept so the source can be reconfirmed.
    Object.assign(prior, {lastSeenAt:now, lastObservationId:observation.id});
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
  for (const {url, title} of links) {
    if (new URL(url).origin !== origin || staticUrls.has(url) || Object.hasOwn(state.discovered,url)) continue;
    // The same post listed under another address (menu or paging parameters) is not collected twice.
    if (known.has(postKey(url))) continue;
    known.add(postKey(url));
    if (Object.keys(state.discovered).length >= 1000) break;
    state.discovered[url] = {url, kind:'detail', programIds:[], title, discoveredAt:now};
  }
}

export async function ingest({state, root, seed, config, collector, includeDiscovered = true, now = () => new Date().toISOString(),
  trigger = 'manual', knownSources = config.sources, discoveredIntervalMinutes = 0}) {
  const run = {id:randomUUID(), trigger, startedAt:now(), observations:0, parsed:0, failures:[], drafts:0, unchanged:0, excluded:0, sources:[]};
  const before = state.proposals.length;
  const deletion = {...LEGACY_DELETION, ...(config.deletion ?? {})};
  const urls = new Set(knownSources.map(source => canonicalUrl(source.url)));
  const details = () => Object.values(state.discovered).filter(source => !urls.has(source.url))
    .filter(source => !discoveredIntervalMinutes || !source.lastAttemptAt ||
      Date.parse(now()) - Date.parse(source.lastAttemptAt) >= discoveredIntervalMinutes * 60_000)
    .sort((a,b) => (a.lastAttemptAt || '').localeCompare(b.lastAttemptAt || '')).slice(0,5);
  const collect = async source => {
    const sourceUrl = canonicalUrl(source.url);
    if (Object.hasOwn(state.discovered,sourceUrl)) state.discovered[sourceUrl].lastAttemptAt = now();
    const result = {url:sourceUrl, ...(source.id ? {id:source.id} : {}), outcome:'failed'};
    run.sources.push(result);
    let observation;
    let stage = 'collection';
    try {
      const adapter = adapterFor(source);
      const response = await adapter.collect(collector, source, sourceUrl);
      const {raw, status, collectedAt, type, robotsHash, policyUrl, url} = response;
      observation = {id:randomUUID(), runId:run.id, sourceUrl, url, collectedAt, status, type, robotsHash, policyUrl};
      // Soft-error HTML is kept out of the publication path, even if a server replies 200.
      if (status === 200) observation.rawHash = archive(root, raw);
      state.observations.push(observation);
      run.observations++;
      const metadata = state.sources[sourceUrl] ||= {misses:0, managedIds:[]};
      if (status !== 200) {
        // Only an explicit "not found" from the site reaches this point (404/410). Whether that is enough to propose
        // a deletion is decided by the registry's deletion policy: repeated misses over a minimum period, or 410 Gone.
        const miss = trackMiss(state, metadata, {url:sourceUrl, status, now:now(), policy:deletion});
        if (source.kind === 'detail' && miss.candidate) {
          const ids = new Set([...source.programIds, ...metadata.managedIds]);
          for (const programId of ids) propose(state, seed, {programId, deleted:true}, observation, now());
        }
        run.failures.push({sourceUrl, stage, code:'http', message:'HTTP ' + status});
        Object.assign(result, {outcome:'not-found', code:'http', status, misses:miss.misses, deletionCandidate:miss.candidate});
        return;
      }
      clearMisses(metadata);
      if (response.coverage) {
        observation.coverage = response.coverage;
        observation.robotsStatus = response.robotsStatus ?? 200;
      }
      stage = 'parsing';
      const resultData = adapter.parse(raw, source, {previous:metadata, type});
      const {records, rowCount, links = [], textHash, unmapped} = resultData;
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
      const matches = response.coverage ? youthMatches([...unique.values()],state,seed,baselineFields) : null;
      const outcomes = {proposed:0, unchanged:0, excluded:0};
      for (const record of unique.values()) {
        const outcome = propose(state, seed, matches ? {...record, matches:matches.get(record.identity)} : record, observation, now());
        if (outcome in outcomes) outcomes[outcome]++;
      }
      const observedIds = state.proposals.filter(item => item.observationId === observation.id).map(item => item.programId);
      if (matches) {
        const programIds = [...unique.keys()].map(identity => state.identities[identity]).filter(Boolean);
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
      Object.assign(result, {outcome:unmapped ? 'needs-mapping' : 'ok', change:observation.change, records:unique.size, ...outcomes,
        ...(response.coverage ? {coverage:response.coverage} : {})});
    } catch (error) {
      if (error instanceof CollectionError && error.code === 'parse') stage = 'parsing';
      const code = error.code || (stage === 'parsing' ? 'parse' : 'collection');
      run.failures.push({sourceUrl, stage, code, message:error.message});
      // A failed request or an unreadable page is a temporary condition of the source, never evidence about the post.
      Object.assign(result, {outcome:'failed', stage, code, ...(error.status ? {status:error.status} : {}),
        restricted:Boolean(error.restricted || ['access', 'robots', 'policy'].includes(code))});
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
