import {assertCatalog} from '../lib/catalog.js';
import {applicationPeriod, todayKST} from '../lib/engine.js';
import {catalogVersion} from '../scripts/catalog-version.mjs';
import {UNKNOWN, YOUTH_API} from './collector.mjs';
import {externalUseFor} from './editions.mjs';
import {officialApply} from './html.mjs';
import {validateFields, validatePeriod} from './ingest.mjs';

const TERMS = 'https://www.data.go.kr/data/15143273/openapi.do';
const NOTICE = 'https://www.youthcenter.go.kr/youthPolicy/ythPlcyTotalSearch/ythPlcyDetail/';
const SCOPES = ['national', 'regional', 'campus'];
const PAIR_DECISIONS = ['same-program-same-round', 'same-program-distinct-rounds', 'different-program'];
const FIELD_LIMITS = {title:120, publisher:120, summary:250, target:420, benefit:250, schedule:180, procedure:350};
const isText = value => typeof value === 'string' && value.trim().length > 0 && value !== UNKNOWN;
const idOf = value => value.replace(/^ontong-youth:/, '');
const pairKey = (a, b) => [idOf(a), idOf(b)].sort().join('|');

function assertReviewUrl(value) {
  const url = new URL(value);
  const pathname = decodeURIComponent(url.pathname);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash ||
      /\.(pdf|hwpx?|docx?|xlsx?|pptx?|zip|jpe?g|png|gif|webp|svg)(?:$|[;/])/i.test(pathname) ||
      /download|attach|cvplFile|;[^/]*(?:session|token|credential)/i.test(pathname) ||
      [...url.searchParams.keys()].some(key => /key|token|pass|session|credential|file/i.test(key))) {
    throw Error('Use an official HTTPS page without attachments or credentials');
  }
}

function reviewedText(value, limit) {
  return isText(value) && value.length <= limit &&
    !/[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?<!\d)\d{6}-[1-8]\d{6}(?!\d)|\b0\d{1,2}-\d{3,4}-\d{4}\b|<\/?\w/iu.test(value);
}

export function archiveIndex(archive) {
  const active = archive.proposals.filter(({fields, details, decision}) => fields && details?.policy?.documentType === 'api-record' && decision?.status !== 'superseded');
  return new Map(active.map(item => [item.details.policy.sourceId, item]));
}

function archivedPeriod(fields, status, now) {
  try { validatePeriod(fields); } catch { return 'invalid'; }
  const opensAt = fields.opensAt === UNKNOWN ? null : fields.opensAt;
  const deadline = fields.deadline === UNKNOWN ? null : fields.deadline;
  if (status === 'closed' && !opensAt && !deadline) return 'source-closed';
  if (!opensAt && !deadline && status === 'ongoing') return 'source-ongoing';
  const period = applicationPeriod({opensAt, deadline}, now).state;
  return status === 'closed' && period !== 'closed' ? 'conflict' : period === 'open' ? 'dated-unconfirmed' : period;
}

export function auditArchive({records, queue, ledger, comparisons, facts, policies, now}) {
  const use = externalUseFor(policies, YOUTH_API);
  const prior = new Map(ledger.rows.map(row => [row.id, row]));
  const reviews = new Map(comparisons.rows.map(row => [row.id, row]));
  const selected = new Map(facts.filter(fact => fact.apiId).map(fact => [fact.apiId, fact]));
  const related = new Map(facts.flatMap(fact => (fact.archiveIds ?? []).map(id => [id, fact.id])));
  const comparisonsById = new Map();
  for (const {ids, decision, source} of comparisons.pairs) {
    if (ids.length !== 2 || ids[0] === ids[1] || !ids.every(id => records.has(id)) ||
        !PAIR_DECISIONS.includes(decision)) {
      throw Error('Invalid duplicate review: ' + ids.join(', '));
    }
    assertReviewUrl(source);
    for (const [id, other] of [ids, [...ids].reverse()]) {
      if (!comparisonsById.has(id)) comparisonsById.set(id, new Map());
      const pairs = comparisonsById.get(id);
      if (pairs.has(other)) throw Error('Duplicate pair evidence: ' + pairKey(...ids));
      pairs.set(other, {decision, source});
    }
  }
  for (const review of reviews.values()) {
    if (!records.has(review.id)) throw Error('Review ID is missing from the archive: ' + review.id);
    if (!review.sources?.length || !isText(review.note) || review.scope && !SCOPES.includes(review.scope)) {
      throw Error('Invalid comparison evidence: ' + review.id);
    }
    review.sources.forEach(assertReviewUrl);
  }
  const rows = queue.rows.map(row => {
    const item = records.get(row.id);
    if (!item || item.fields.title !== row.title) throw Error('Archive and queue disagree: ' + row.id);
    const {fields, details:{policy}} = item;
    const old = prior.get(row.id);
    const review = reviews.get(row.id);
    const fact = selected.get(row.id);
    const checkedPairs = comparisonsById.get(row.id) ?? new Map();
    const duplicateMatches = row.matches.map(match => {
      const previous = old?.duplicateMatches.find(entry => entry.id === match.id)?.decision ?? UNKNOWN;
      const result = checkedPairs.get(idOf(match.id));
      return {id:match.id, signal:match.signal, decision:result?.decision ?? (PAIR_DECISIONS.includes(previous) ? previous : UNKNOWN),
        source:result?.source ?? null};
    });
    const signaled = new Set(row.matches.map(match => idOf(match.id)));
    for (const [other, result] of checkedPairs) {
      if (!signaled.has(other)) duplicateMatches.push({id:'ontong-youth:'+other, signal:'official-comparison', ...result});
    }
    let structure = 'valid';
    try { validateFields(fields); } catch { structure = 'invalid'; }
    const historicalScope = old?.verifiedFields.regionalScope;
    const scope = review?.scope ?? fact?.scope ?? (SCOPES.includes(historicalScope) ? historicalScope : UNKNOWN);
    const duplicate = duplicateMatches.some(match => match.decision === UNKNOWN) ? UNKNOWN
      : duplicateMatches.some(match => match.decision === 'same-program-same-round') ? 'same-program-same-round'
      : duplicateMatches.length ? 'resolved' : 'no-signal';
    const recruitment = review?.recruitment ?? (fact ? 'verified-active' : UNKNOWN);
    const accuracy = review?.accuracy ?? (fact ? 'verified' : UNKNOWN);
    const applicationPath = review?.applicationPath ?? (fact ? 'verified' : UNKNOWN);
    const reasons = [];
    if (!use.confirmed) reasons.push('rights');
    if (structure !== 'valid') reasons.push('structure');
    if (accuracy !== 'verified') reasons.push('accuracy');
    if (recruitment !== 'verified-active') reasons.push('recruitment');
    if (scope === UNKNOWN) reasons.push('scope');
    if (duplicate === UNKNOWN) reasons.push('duplication');
    if (applicationPath !== 'verified') reasons.push('application-path');
    return {id:row.id, title:row.title, agency:row.agency,
      work:{...old?.work, duplicate:row.matches.length > 0, scope:Boolean(row.scopeReview)}, scopeClue:row.scopeReview ?? null,
      structure, rights:use.confirmed ? 'structured-api-facts' : UNKNOWN,
      accuracy, recruitment, recordedPeriod:archivedPeriod(fields, policy.applicationStatus, now),
      scope, recordedScope:policy.scope, duplicate, duplicateMatches, applicationPath,
      recordedApplicationPath:fields.apply === UNKNOWN ? UNKNOWN : officialApply(fields.apply) !== UNKNOWN ? 'syntax-only' : 'invalid',
      operationalPublication:'pending', reasons, previousPortalComparison:old?.officialReview ?? (row.review?.note?.startsWith('제공자 데이터') ? null : row.review),
      ...(review ? {comparison:review} : {}), ...(fact ? {candidateId:fact.id} : {}),
      ...(related.has(row.id) ? {relatedCandidateId:related.get(row.id)} : {}),
    };
  });
  const chosenIds = new Set(selected.keys());
  for (const {id, candidateId, scope, recruitment, accuracy, applicationPath, duplicateMatches} of rows) {
    if (!candidateId) continue;
    if (scope !== selected.get(id).scope || recruitment !== 'verified-active' || accuracy !== 'verified' || applicationPath !== 'verified') {
      throw Error('Resolve conflicting evidence before including ' + id);
    }
    if (duplicateMatches.some(match => match.decision === UNKNOWN ||
        match.decision === 'same-program-same-round' && chosenIds.has(idOf(match.id)))) {
      throw Error('Resolve duplicate evidence before including ' + id);
    }
  }
  return rows;
}

export function reviewCatalog({seed, records, facts, policies, now}) {
  const asOf = todayKST(now);
  const use = externalUseFor(policies, YOUTH_API);
  const apiIds = facts.map(fact => fact.apiId).filter(Boolean);
  if (new Set(apiIds).size !== apiIds.length) throw Error('Each archived policy may back only one candidate');
  const programs = facts.map(fact => {
    const {id, apiId, category, scope, official, apply, opensAt = null, deadline = null, checkedAt, evidence} = fact;
    if (!evidence || evidence.accuracy !== 'verified' || evidence.scope !== 'verified' ||
        evidence.applicationPath !== 'verified' || evidence.duplicate !== 'clear' || !['window','ongoing'].includes(evidence.recruitment) ||
        evidence.rights !== (apiId ? 'structured-api-facts' : 'independently-written-facts') || !reviewedText(evidence.basis, 400) ||
        !reviewedText(evidence.recruitmentBasis, 400) || !SCOPES.includes(scope) ||
        (scope === 'regional' && !fact.residence?.length) || !isText(checkedAt) ||
        (evidence.recruitment === 'window' ? !opensAt || !deadline : opensAt !== null || deadline !== null)) {
      throw Error('Incomplete reviewed facts for ' + id);
    }
    if (apiId && (!records.has(apiId) || !use.confirmed)) throw Error('Missing archived API evidence or reuse rights for ' + id);
    if ((fact.archiveIds ?? []).some(archiveId => !records.has(archiveId))) throw Error('Unknown archive reference for ' + id);
    for (const [field, limit] of Object.entries(FIELD_LIMITS)) {
      if (!reviewedText(fact[field], limit)) throw Error(`Invalid reviewed ${field} for ${id}`);
    }
    if (!fact.tags?.every(tag => reviewedText(tag, 35))) throw Error('Invalid reviewed tags for ' + id);
    const references = [...new Set([official, ...(apiId ? [NOTICE + apiId] : []), ...(fact.references ?? [])])];
    const terms = apiId ? TERMS : (fact.terms ?? official);
    [apply, terms, ...references].forEach(assertReviewUrl);
    const {title, publisher, summary, target, benefit, schedule, procedure} = fact;
    return {
      id, schoolId:'jbnu', category, title, publisher, summary, eligibility:target, benefit, schedule, opensAt, deadline,
      source:apiId ? YOUTH_API : official, apply, kind:fact.kind ?? 'application', tags:fact.tags, rules:[], checkedAt,
      sourceSummary:apiId ? '온통청년 공공데이터(15143273)의 정책 식별 정보를 담당 기관 안내와 대조했습니다.' : '운영기관 안내에서 확인한 사실을 정리했습니다.',
      reviewNote:'공식 신청처에서 나머지 자격 조건과 접수 가능 여부를 확인해 주세요.', documents:[],
      steps:[{id:id+'-check', title:'공식 조건 확인', description:target, url:official, linkLabel:'공식 안내 열기', checklist:['세부 지원 요건 확인']},
        {id:id+'-apply', title:'공식 경로 이용', description:procedure, url:apply, linkLabel:'공식 신청 경로 열기', checklist:['공식 경로에서 접수 가능 여부 확인']}],
      policy:{scope, documentType:apiId ? 'api-record' : 'notice', agency:publisher, operator:UNKNOWN, officialUrl:official, termsUrl:terms,
        license:evidence.rights === 'structured-api-facts' ? '공공데이터포털 이용허락범위 제한 없음 · 구조화된 사실' : '운영기관 자료의 사실을 자체 작성',
        version:checkedAt, ...(apiId ? {sourceId:apiId} : {}), residence:fact.residence ?? UNKNOWN, livingArea:UNKNOWN, age:fact.age ?? UNKNOWN,
        enrollment:UNKNOWN, year:UNKNOWN, major:UNKNOWN, employment:UNKNOWN, income:UNKNOWN, housing:UNKNOWN, overlap:UNKNOWN,
        applicationMethod:procedure, applicationStatus:evidence.recruitment === 'ongoing' ? 'ongoing' : UNKNOWN},
      welfare:{fields:{title, target, eligibility:target, period:schedule, benefit, procedure, documents:UNKNOWN,
        department:publisher, apply, opensAt:opensAt ?? UNKNOWN, deadline:deadline ?? UNKNOWN}, releaseId:id+'-fact-review',
      collectedAt:checkedAt+'T00:00:00+09:00', references},
    };
  });
  const {schemaVersion, schools, categories} = seed;
  const draft = {schemaVersion, dataset:'staging', updatedAt:asOf,
    coverage:'확인된 접수 경로를 담은 StepNav 출시 검토판입니다.', schools, categories, programs, relations:[]};
  draft.dataVersion = catalogVersion(draft);
  assertCatalog(draft);
  for (const program of programs) {
    if (applicationPeriod(program, now).state !== 'open') throw Error('Candidate is no longer active: ' + program.id);
  }
  return draft;
}
