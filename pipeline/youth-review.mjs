import {UNKNOWN, compact} from './collector.mjs';

const titleKey = value => compact(value).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const programTitle = value => titleKey(compact(value).replace(/20\d{2}\s*년(?:도)?|[0-9]+\s*(?:학기|차|회차|회)(?![가-힣])/g, ' ').replace(/\s+(?:지원(?:사업)?|사업)$/, ''));
function officialNoticeKey(link) {
  try {
    const url = new URL(link);
    const path = url.pathname.replace(/\.[^/.]+$/, '');
    if (path !== '/' && (url.search || /\d|detail|notice|view/i.test(path))) {
      url.hash = '';
      url.searchParams.sort();
      return url.href;
    }
  } catch {}
  return null;
}

function comparisonFields(candidate) {
  const {fields, policy} = candidate;
  const round = compact(fields.title).match(/20\d{2}\s*년(?:도)?|[0-9]+\s*(?:학기|차|회차|회)(?![가-힣])/g)?.map(titleKey).join(',') ?? '';
  return {...candidate, title:titleKey(fields.title), baseTitle:programTitle(fields.title), round,
    agency:fields.department === UNKNOWN ? '' : titleKey(fields.department), notice:officialNoticeKey(fields.apply),
    residence:policy?.scope === 'regional' && Array.isArray(policy.residence) ? policy.residence : []};
}

function compare(current, candidate) {
  const sameTitle = current.title === candidate.title;
  const sameBase = current.baseTitle.length > 4 && current.baseTitle === candidate.baseTitle;
  const sharedLink = current.notice && current.notice === candidate.notice;
  const sameAgency = current.agency && current.agency === candidate.agency;
  if (!sharedLink && !((sameTitle || sameBase) && (sameAgency || current.residence.some(code => candidate.residence.includes(code))))) return null;
  const differentRounds = current.round && candidate.round && current.round !== candidate.round;
  const differences = Object.fromEntries(['target','eligibility','opensAt','deadline','benefit'].flatMap(field => {
    const collected = current.fields[field], other = candidate.fields[field];
    return collected && other && collected !== UNKNOWN && other !== UNKNOWN && collected !== other
      ? [[field, {collected, other}]] : [];
  }));
  const signal = differences.opensAt || differences.deadline || differentRounds ? 'possible-round'
    : sameTitle || sameBase ? 'same-title' : 'shared-link';
  return {id:candidate.id, title:candidate.fields.title, source:candidate.source, signal,
    ...(Object.keys(differences).length ? {differences} : {})};
}

// Title, agency, district and official notice links provide comparison leads without linking catalog IDs.
export function policyMatches(records, state, seed, baselineFields, source) {
  if (!records.length) return new Map();
  const latest = new Map();
  for (const item of state.proposals) {
    if (item.fields && !['rejected','superseded','revoked'].includes(item.decision?.status)) latest.set(item.key,item);
  }
  const previous = [...latest.values()].map(item => comparisonFields({id:item.programId, identity:item.identity,
    fields:item.fields, policy:item.details?.policy, source:item.key.split('\n')[0]}));
  const baseline = seed.programs.map(item => comparisonFields({id:item.id, fields:baselineFields(item), policy:item.policy, source:item.source}));
  const incoming = records.map(item => comparisonFields({id:item.programId ?? item.identity,
    identity:item.identity, fields:item.fields, policy:item.details?.policy, source}));
  const known = [...baseline, ...previous, ...incoming];
  return new Map(incoming.map(item => {
    const matches = new Map();
    for (const candidate of known) {
      if (candidate.id === item.id || candidate.source === item.source && candidate.identity &&
          candidate.identity === item.identity) continue;
      const match = compare(item,candidate);
      if (match) matches.set(match.id,match);
    }
    return [item.identity,[...matches.values()].slice(0,12)];
  }));
}

export function flagMissingYouth(state, metadata, observation, programIds, deletion, now, makeId) {
  const observed = new Set(programIds);
  const review = metadata.missingPolicies ||= {};
  for (const programId of observed) {
    const past = review[programId];
    if (!past) continue;
    const candidate = state.proposals.find(item => item.id === past.candidateId);
    if (candidate && !candidate.decision) candidate.decision = {status:'superseded', at:now, reason:'source-returned'};
    delete review[programId];
  }
  for (const programId of metadata.managedIds) {
    if (observed.has(programId)) continue;
    const key = observation.sourceUrl + '\n' + programId;
    const last = state.proposals.findLast(item => item.key === key && item.fields);
    if (!last) continue;
    const missing = review[programId] ||= {firstMissingAt:now, misses:0};
    missing.misses++;
    if (missing.candidateId || missing.misses < deletion.minMisses ||
        Date.parse(now) - Date.parse(missing.firstMissingAt) < deletion.minHours * 3_600_000) continue;
    const candidate = {id:makeId(), key, programId, kinds:['deleted'], status:'missing', before:last.fields, fields:null,
      changes:{}, details:last.details, observationId:observation.id, createdAt:now};
    state.proposals.push(candidate);
    missing.candidateId = candidate.id;
  }
  return Object.keys(review).length;
}
