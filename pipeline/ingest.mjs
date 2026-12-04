import {randomUUID} from 'node:crypto';
import {canonicalUrl, CollectionError, compact, sha, UNKNOWN} from './collector.mjs';
import {normalizeHtml, officialApply} from './html.mjs';
import {collectPortal, normalizePortal} from './portal.mjs';
import {archive} from './state.mjs';

const fieldNames = ['title','target','eligibility','period','benefit','documents','procedure','department','apply','opensAt','deadline'];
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

function detailRecords(source, raw, previous, type) {
  const normalized = normalizeHtml(raw, source.url, source.selector, type);
  if (!normalized.textLength) throw Error('Official page body is empty');
  const links = source.kind === 'listing' ? normalized.links : [];
  if (source.kind === 'listing' && !links.length) throw Error('No supported notice links in the official listing');
  if (source.kind === 'listing' && !source.programIds.length) return {records:[], links};
  if (source.programIds.length > 1 && source.sections?.length !== source.programIds.length) {
    if (!previous || previous.textHash !== normalized.textHash) {
      return {records:[], links, textHash:normalized.textHash, unmapped:source.programIds};
    }
    return {records:[], links, textHash:normalized.textHash};
  }

  const sections = source.sections || [{programId:source.programIds[0], selector:source.selector}];
  const records = sections.flatMap(section => {
    const item = section.selector && section.selector !== source.selector
      ? normalizeHtml(raw, source.url, section.selector, type) : normalized;
    const fields = {...item.fields};
    if (fields.title === UNKNOWN || !fieldNames.some(key => key !== 'title' && fields[key] !== UNKNOWN)) {
      if (source.kind === 'listing') return [];
      throw Error('Could not identify the title and a welfare field in the official page');
    }
    return [{programId:section.programId, identity:source.url, fields, textHash:item.textHash}];
  });
  return {records, links, textHash:normalized.textHash,
    ...(records.length ? {} : {unmapped:source.programIds})};
}

function propose(state, seed, record, observation, now) {
  const fields = record.fields && validateFields(record.fields);
  // A reviewed title/department pair also identifies the same program across multiple official sources.
  const sameProgram = program => fields && program.fields && keyText(program.fields.title) === keyText(fields.title) &&
    fields.department !== UNKNOWN && keyText(program.fields.department) === keyText(fields.department);
  const known = fields && state.proposals.find(item => item.programId && sameProgram(item));
  const original = seed.programs.find(program => program.id === record.programId ||
    (!record.programId && sameProgram({fields:baselineFields(program)})));
  const programId = record.programId || original?.id || known?.programId ||
    'welfare-' + digest(fields?.department !== UNKNOWN && fields ? [keyText(fields.department), keyText(fields.title)] : record.identity).slice(0,16);
  const key = observation.sourceUrl + '\n' + programId;
  const prior = state.sources[key];
  const approved = state.proposals.findLast(item => item.programId === programId && item.decision?.status === 'approved');
  const before = prior?.fields || approved?.fields || (original && baselineFields(original)) || null;
  const closed = Boolean(fields && fields.deadline !== UNKNOWN && endTime(fields.deadline) < Date.parse(now));
  const status = record.deleted ? 'removed' : closed ? 'closed' : 'present';
  const signature = digest([fields, status, record.textHash]);
  if (prior?.signature === signature) return;
  state.sources[key] = {fields, status, signature};
  const changes = Object.fromEntries(fieldNames.flatMap(name => {
    const old = before?.[name] || UNKNOWN;
    const current = fields?.[name] || UNKNOWN;
    return old === current ? [] : [[name, {before:old, after:current}]];
  }));
  const kinds = [];
  if (status === 'removed') kinds.push('deleted');
  else {
    if (!before || prior?.status === 'removed' || approved?.status === 'removed') kinds.push('new');
    if (Object.keys(changes).length && before) kinds.push('changed');
    if (closed && prior?.status !== 'closed') kinds.push('closed');
    if (!kinds.length) kinds.push(prior?.status === 'closed' ? 'reopened' : 'source-reviewed');
  }

  for (const pending of state.proposals) {
    if (pending.key === key && !pending.decision) pending.decision = {status:'superseded', at:now};
  }
  state.proposals.push({
    id:randomUUID(), key, programId, kinds, status, before, fields, changes,
    observationId:observation.id, createdAt:now, ...(record.textHash ? {textHash:record.textHash} : {})
  });
}

function registerLinks(state, source, staticUrls, links, now) {
  const {origin} = new URL(source.url);
  for (const {url, title} of links) {
    if (new URL(url).origin !== origin || staticUrls.has(url) || Object.hasOwn(state.discovered,url)) continue;
    if (Object.keys(state.discovered).length >= 1000) break;
    state.discovered[url] = {url, kind:'detail', programIds:[], title, discoveredAt:now};
  }
}

export async function ingest({state, root, seed, config, collector, includeDiscovered = true, now = () => new Date().toISOString()}) {
  const run = {id:randomUUID(), startedAt:now(), observations:0, parsed:0, failures:[], drafts:0};
  const before = state.proposals.length;
  const urls = new Set(config.sources.map(source => canonicalUrl(source.url)));
  const details = () => Object.values(state.discovered).filter(source => !urls.has(source.url))
    .sort((a,b) => (a.lastAttemptAt || '').localeCompare(b.lastAttemptAt || '')).slice(0,5);
  const collect = async source => {
    const sourceUrl = canonicalUrl(source.url);
    if (Object.hasOwn(state.discovered,sourceUrl)) state.discovered[sourceUrl].lastAttemptAt = now();
    let observation;
    let stage = 'collection';
    try {
      const result = source.kind === 'portal' ? await collectPortal(collector) : await collector.collect(sourceUrl);
      const {raw, status, collectedAt, type, robotsHash, policyUrl, url} = result;
      observation = {id:randomUUID(), runId:run.id, sourceUrl, url, collectedAt, status, type, robotsHash, policyUrl};
      // Soft-error HTML is kept out of the publication path, even if a server replies 200.
      if (status === 200) observation.rawHash = archive(root, raw);
      state.observations.push(observation);
      run.observations++;
      const metadata = state.sources[sourceUrl] ||= {misses:0, managedIds:[]};
      if (status !== 200) {
        metadata.misses++;
        if (source.kind === 'detail' && (status === 410 || metadata.misses >= 2)) {
          const ids = new Set([...source.programIds, ...metadata.managedIds]);
          for (const programId of ids) propose(state, seed, {programId, deleted:true}, observation, now());
        }
        run.failures.push({sourceUrl, stage, code:'http', message:'HTTP ' + status});
        return;
      }
      metadata.misses = 0;
      stage = 'parsing';
      const resultData = source.kind === 'portal' ? normalizePortal(raw, source.rows) : detailRecords(source, raw, metadata, type);
      const {records, rowCount, links = [], textHash, unmapped} = resultData;
      if (rowCount) observation.rowCount = rowCount;
      if (unmapped) run.failures.push({sourceUrl, stage, code:'mapping', message:'Source changed; configure a section for each program: ' + unmapped.join(', ')});
      const unique = new Map();
      for (const record of records) {
        validateFields(record.fields);
        const identity = record.programId || record.identity;
        if (unique.has(identity) && digest(unique.get(identity).fields) !== digest(record.fields)) {
          throw Error('Multiple different records share the same official identity: ' + identity);
        }
        unique.set(identity, record);
      }
      for (const record of unique.values()) propose(state, seed, record, observation, now());
      const observedIds = state.proposals.filter(item => item.observationId === observation.id).map(item => item.programId);
      metadata.managedIds = [...new Set([...metadata.managedIds, ...observedIds])];
      metadata.textHash = textHash;
      observation.normalized = unique.size;
      observation.discovered = links.length;
      registerLinks(state, source, urls, links, now());
      run.parsed++;
    } catch (error) {
      if (error instanceof CollectionError && error.code === 'parse') stage = 'parsing';
      run.failures.push({sourceUrl, stage, code:error.code || (stage === 'parsing' ? 'parse' : 'collection'), message:error.message});
    }
  };
  for (const source of config.sources) await collect(source);
  if (includeDiscovered) for (const source of details()) await collect(source);
  run.finishedAt = now();
  run.drafts = state.proposals.length - before;
  state.runs.push(run);
  return run;
}
