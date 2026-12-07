// Validation of change candidates (Phase 8). A candidate becomes a publication target only when its structure, its
// source and its evidence are consistent. Checks read local files only.
import {existsSync} from 'node:fs';
import {FIELD_NAMES} from './adapters.mjs';
import {canonicalUrl, UNKNOWN} from './collector.mjs';
import {postIdOf} from './detect.mjs';
import {allowsDiscovered, validateFields} from './ingest.mjs';
import {BRIEFING_DETAIL, BRIEFING_TERMS} from './korea-briefing.mjs';
import {compileCatalog, reviewedChanges} from './publish.mjs';
import {readJson, readOriginal} from './state.mjs';

export const linkHostsPath = 'data/pipeline/link-hosts.json';
export const readHosts = (path = linkHostsPath) => existsSync(path) ? readJson(path).hosts : [];

/**
 * registry: loaded source registry (optional for archives created before Phase 8).
 * hosts: reviewed link hosts. seed: the manual catalog. decision: a decision to test the candidate with (dry run).
 * Returns {ok, errors:[{code, message}], warnings:[…], unknownFields:[…], at}.
 */
export function validateCandidate({state, root, seed, proposal, registry = null, hosts = [], decision = null, now = new Date().toISOString()}) {
  const errors = [], warnings = [];
  const fail = (code, message) => errors.push({code, message});
  const warn = (code, message) => warnings.push({code, message});
  const removed = proposal.status === 'removed';
  const missing = proposal.status === 'missing';
  const apiPolicy = proposal.details?.policy;

  // 1. Structure.
  if (!['present', 'closed', 'removed', 'missing'].includes(proposal.status) || !Array.isArray(proposal.kinds) || !proposal.kinds.length) fail('structure', '후보의 상태 또는 변경 종류가 올바르지 않습니다.');
  const fields = decision?.fields ?? proposal.fields;
  if (missing) fail('missing-policy', '목록에서 반복 누락됐습니다. 공식 종료·삭제 근거를 확인할 때까지 게시 버전을 유지합니다.');
  if (apiPolicy?.scope === UNKNOWN && !decision?.edit?.scope) fail('scope-unknown', '회차별 공식 안내에서 적용 범위를 확인한 뒤 입력해 주세요.');
  if (!removed && !missing) {
    try { validateFields(fields); } catch (error) { fail('fields', error.message); }
  }

  // 2. Source and evidence.
  const observation = state.observations.find(item => item.id === proposal.observationId);
  if (!observation) fail('observation', '이 후보의 공식 수집 기록이 없습니다.');
  else {
    let url = null;
    try { url = canonicalUrl(observation.sourceUrl); } catch { fail('source-scope', '출처 주소가 공식 수집 범위 밖입니다.'); }
    if (url && proposal.key && !proposal.key.startsWith(url + '\n')) fail('source-mismatch', '후보와 수집 기록의 출처가 다릅니다.');
    if (url && proposal.postId && proposal.postId !== postIdOf(url)) fail('post-mismatch', '게시물 ID가 출처 주소와 맞지 않습니다.');
    if (!observation.policyUrl || !observation.collectedAt || !Number.isFinite(Date.parse(observation.collectedAt))) fail('evidence', '수집 시각 또는 이용 조건 근거가 기록되지 않았습니다.');
    if (removed ? ![404, 410].includes(observation.status) : observation.status !== 200) fail('evidence', '수집 응답 상태가 후보의 상태와 맞지 않습니다.');
    if (!removed) {
      if (!/^[a-f0-9]{64}$/.test(observation.rawHash ?? '')) fail('original', '보관된 원문이 없습니다.');
      else try {
        const archived = readOriginal(root, observation.rawHash);
        if (observation.adapter === BRIEFING_DETAIL) {
          const facts = JSON.parse(archived);
          if (observation.evidenceKind !== 'html-facts' || !/^[a-f0-9]{64}$/.test(observation.responseHash ?? '') ||
              facts.details?.html?.license !== 'KOGL-1-text' || facts.details.html.policyUrl !== BRIEFING_TERMS ||
              JSON.stringify(facts.fields) !== JSON.stringify(proposal.fields) || JSON.stringify(facts.details) !== JSON.stringify(proposal.details)) {
            fail('html-evidence', '수집 사실과 공공누리 이용표시 기록을 확인할 수 없습니다.');
          }
        }
      } catch { fail('original', '보관된 증빙이 없거나 해시가 달라졌습니다.'); }
    }
    if (url && registry) {
      const origin = new URL(url).origin;
      const registered = registry.sources.find(source => source.url === url);
      const discovered = state.discovered?.[url];
      const parent = observation.adapter === BRIEFING_DETAIL
        ? registry.sources.find(source => discovered && source.id === observation.parentSourceId && allowsDiscovered(discovered, [source]))
        : registered ?? (discovered && registry.sources.find(source => source.kind === 'listing' && new URL(source.url).origin === origin));
      if (!parent) fail('unregistered-source', '출처 레지스트리에 없는 주소에서 수집된 후보입니다.');
      else if (parent.status !== 'allowed' || !parent.permission.confirmed) fail('permission', `출처 "${parent.id}"는 수집 허용 상태가 아닙니다(${parent.status}).`);
    }
  }

  // 3. Classification of a program the catalog does not hold yet.
  const isNew = !seed.programs.some(program => program.id === proposal.programId) &&
    !state.proposals.some(item => item.programId === proposal.programId && item.decision?.status === 'approved' && item !== proposal);
  const category = decision?.edit?.category ?? (proposal.classification?.confidence === 'high' ? proposal.classification.category : null);
  if (isNew && !removed && !missing) {
    if (proposal.classification && !proposal.classification.support && !decision?.edit?.category && !proposal.details?.html) fail('classification', '학생지원 공지로 분류되지 않았습니다.');
    if (category && !seed.categories.some(item => item.id === category)) fail('classification', '카탈로그에 없는 분야입니다: ' + category);
    if (!category) warn('category', '분야 분류의 확신이 낮습니다. 검토자가 분야를 지정해야 게시할 수 있습니다.');
  }

  // 4. Links stay on reviewed hosts.
  if (!removed && fields) {
    const links = [['source', observation?.sourceUrl],
      ['guide', proposal.details?.policy?.officialUrl === UNKNOWN ? null : proposal.details?.policy?.officialUrl], ['apply', fields.apply === UNKNOWN ? null : fields.apply],
      ...(decision?.edit?.references ?? proposal.details?.references ?? []).map(url => ['reference', url]), ...(decision?.edit?.steps ?? []).map(step => ['step', step.url])];
    for (const [role, url] of links) {
      if (!url) continue;
      let host = null;
      try { host = new URL(url).hostname; } catch {}
      if (!host || !hosts.includes(host)) fail('host', `검토되지 않은 호스트의 링크입니다 (${role}): ${url}`);
    }
  }

  // 5. Dry run: the catalog must still satisfy its contract with this candidate applied on top of everything approved.
  if (!errors.length && (removed || !isNew || category)) {
    try {
      const dry = {...proposal, decision:{status:'approved', by:'validation', note:'dry run', at:now, ...(decision ?? {}),
        ...(isNew && category && !decision?.edit?.category ? {edit:{...(decision?.edit ?? {}), category}} : {})}};
      const others = state.proposals.filter(item => item !== proposal);
      compileCatalog(seed, reviewedChanges({...state, proposals:[...others, dry]}));
    } catch (error) { fail('contract', '이 후보를 반영하면 카탈로그 계약을 위반합니다: ' + error.message); }
  }

  const unknownFields = removed || !fields ? [] : FIELD_NAMES.filter(name => fields[name] === UNKNOWN);
  if (fields && fields.deadline === UNKNOWN && !['ongoing','closed'].includes(apiPolicy?.applicationStatus)) {
    warn('deadline-unknown', '모집 기간이 확인되지 않아 Unknown으로 유지됩니다.');
  }
  if (apiPolicy?.documentType === 'api-record') {
    warn('api-conditions', '소득·주거·중복 수혜와 추가 신청 조건은 담당 기관의 회차별 공고를 확인해 주세요.');
  }
  if (proposal.matches?.length) warn('possible-duplicate', '이름 또는 신청처가 겹치는 정책을 비교하고 모집 회차를 확인해 주세요.');
  return {ok:errors.length === 0, errors, warnings, unknownFields, at:now};
}
