// Review policy (Phase 8). Decides, for one validated change candidate, whether a person must approve it.
//   review  — anything that changes what a student is told about who may apply, when, how, with which documents or
//             for what benefit; every new program; every deletion. These wait for `approve --by --note`.
//   auto    — the official source was collected again and says the same as when its current approval was given
//             (reconfirmation), so only the check date moves. Optionally also changes limited to the minor fields.
// The automatic path never writes collected text into the catalog by itself: it re-publishes the fields and the review
// edits of the last approved release and changes only what the rule names.
import {existsSync} from 'node:fs';
import {FIELD_NAMES} from './adapters.mjs';
import {diffFields} from './detect.mjs';
import {readJson} from './state.mjs';

export const POLICY_VERSION = 1;
export const policyPath = 'data/pipeline/publish-policy.json';
export const SYSTEM_REVIEWER = 'system:publish-policy';
export const DEFAULT_POLICY = Object.freeze({
  schemaVersion:POLICY_VERSION,
  criticalFields:['title','target','eligibility','period','opensAt','deadline','procedure','apply','documents','benefit'],
  minorFields:['department'],
  auto:{reconfirm:true, minor:false},
  reconfirmAfterDays:7,
  autoPublish:true
});

export function loadPolicy(path = policyPath) {
  const policy = {...DEFAULT_POLICY, ...(existsSync(path) ? readJson(path) : {})};
  policy.auto = {...DEFAULT_POLICY.auto, ...(policy.auto ?? {})};
  const fields = [...policy.criticalFields, ...policy.minorFields];
  if (policy.schemaVersion !== POLICY_VERSION || fields.some(name => !FIELD_NAMES.includes(name)) ||
      new Set(fields).size !== fields.length || !(policy.reconfirmAfterDays >= 1)) throw Error('Invalid publish policy');
  // A field that is in neither list is treated as critical: forgetting a field can only make the policy stricter.
  policy.criticalFields = [...new Set([...policy.criticalFields, ...FIELD_NAMES.filter(name => !policy.minorFields.includes(name))])];
  return policy;
}

/**
 * The collected state of this source/program pair that the current approval was given on. A rejected candidate is
 * not a baseline: rejecting says "do not publish this", not "the source now agrees with what is published".
 */
export function reviewedBase(state, proposal) {
  const index = state.proposals.indexOf(proposal);
  return state.proposals.slice(0, index < 0 ? undefined : index)
    .findLast(item => item.key === proposal.key && item.decision?.status === 'approved' && item.fields) ?? null;
}
// What the normalizer read beyond the eleven fields and what the catalog shows from it: the ordered application
// steps, a stated prerequisite and a stated amount. "Not stated" is one value, however it was recorded.
const DETAIL_NAMES = ['steps', 'prerequisites', 'amount', 'policy', 'tags', 'references', 'rules'];
const stated = value => value == null || value === 'Unknown' || (Array.isArray(value) && !value.length) ? null : value;
export function detailChanges(base, proposal) {
  return DETAIL_NAMES.filter(name => JSON.stringify(stated(base?.details?.[name])) !== JSON.stringify(stated(proposal?.details?.[name])))
    .map(name => 'details.' + name);
}
/** The reviewed candidate a chain of system decisions goes back to (a system decision re-publishes that review). */
export function reviewedOrigin(state, proposal) {
  let origin = proposal;
  const seen = new Set();
  while (origin.decision?.policy?.basedOn && !seen.has(origin.id)) {
    seen.add(origin.id);
    const basis = state.proposals.find(item => item.id === origin.decision.policy.basedOn);
    if (!basis) break;
    origin = basis;
  }
  return origin;
}
export const lastApproved = (state, programId, before) => {
  const list = before ? state.proposals.slice(0, state.proposals.indexOf(before)) : state.proposals;
  return list.findLast(item => item.programId === programId && item.decision?.status === 'approved') ?? null;
};

/** {route:'auto'|'review', level:'critical'|'standard'|'none', rule, fields, reason} */
export function decide(state, proposal, policy) {
  const verdict = (route, level, rule, reason, fields = []) => ({route, level, rule, reason, fields, policyVersion:POLICY_VERSION});
  if (proposal.status === 'removed' || proposal.kinds.includes('deleted')) return verdict('review', 'critical', 'deletion', '공식 안내가 사라진 제도는 사람이 확인한 뒤에만 탐색에서 제외합니다.');
  if (proposal.details?.policy?.documentType === 'api-record') return verdict('review', 'critical', 'api-review', '온통청년 자료는 정책별 적용 범위와 회차를 사람이 확인합니다.');
  if (proposal.details?.html) return verdict('review', 'critical', 'html-review', '공식 웹 게시물의 이용표시, 지원 사실과 접수 경로를 검토자가 대조합니다.');
  const approved = lastApproved(state, proposal.programId, proposal);
  if (!approved || approved.status === 'removed') return verdict('review', 'critical', 'new-program', '새 제도는 대상·기간·절차 전체를 검토한 뒤에만 게시합니다.');
  const base = reviewedBase(state, proposal);
  if (!base) return verdict('review', 'critical', 'no-reviewed-baseline', '이 출처에서 승인된 이전 수집 내용이 없어 비교할 수 없습니다.');
  const changed = Object.keys(diffFields(base.fields, proposal.fields, FIELD_NAMES));
  // Steps, a prerequisite or an amount that read differently are procedure/eligibility/benefit changes, always critical.
  const critical = [...changed.filter(name => policy.criticalFields.includes(name)), ...detailChanges(base, proposal)];
  if (critical.length) return verdict('review', 'critical', 'critical-fields', '자격·기한·신청 절차에 해당하는 항목이 바뀌었습니다.', critical);
  if (!changed.length) {
    return policy.auto.reconfirm ? verdict('auto', 'none', 'reconfirm', '공식 출처를 다시 수집했고 승인 당시 수집 내용과 같습니다. 확인일만 갱신합니다.')
      : verdict('review', 'standard', 'reconfirm', '재확인 자동 반영이 꺼져 있습니다.');
  }
  return policy.auto.minor ? verdict('auto', 'standard', 'minor-fields', '검토 정책이 경미하다고 정한 항목만 바뀌었습니다.', changed)
    : verdict('review', 'standard', 'minor-fields', '경미한 항목만 바뀌었지만 자동 반영이 꺼져 있습니다.', changed);
}

/**
 * The decision the pipeline records for an `auto` verdict. It carries the fields and the review edits of the last
 * approved release, so summaries, steps, rules, notes and references a reviewer wrote are kept exactly.
 */
export function systemDecision(state, proposal, verdict, now) {
  if (verdict.route !== 'auto') throw Error('Only an automatic verdict can be recorded by the system');
  const approved = lastApproved(state, proposal.programId, proposal);
  const fields = {...(approved.decision.fields ?? approved.fields)};
  for (const name of verdict.rule === 'minor-fields' ? verdict.fields : []) fields[name] = proposal.fields[name];
  return {
    status:'approved', by:SYSTEM_REVIEWER, at:now, fields,
    note:verdict.rule === 'reconfirm' ? '자동 재확인: 공식 출처를 다시 수집해 승인 당시 수집 내용과 같음을 확인했습니다. 내용 변경 없음.'
      : `자동 반영: 검토 정책의 경미한 항목(${verdict.fields.join(', ')})만 변경됐습니다.`,
    ...(approved.decision.edit ? {edit:approved.decision.edit} : {}),
    policy:{rule:verdict.rule, fields:verdict.fields, version:POLICY_VERSION, basedOn:approved.id}
  };
}
