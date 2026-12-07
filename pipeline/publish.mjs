import {assertCatalog} from '../lib/catalog.js';
import {todayKST} from '../lib/engine.js';
import {catalogVersion} from '../scripts/catalog-version.mjs';
import {UNKNOWN, sha} from './collector.mjs';
import {officialApply} from './html.mjs';
import {baselineFields, validateFields} from './ingest.mjs';
import {reviewedOrigin} from './policy.mjs';
import {BRIEFING_DETAIL} from './korea-briefing.mjs';

const fingerprint = value => sha(JSON.stringify(value)).slice(0,16);
const publicText = value => value === UNKNOWN ? '공식 안내에서 확인해 주세요.' : value;

export function reviewedChanges(state) {
  const changes = state.proposals.filter(proposal => proposal.decision?.status === 'approved')
    .sort((a,b) => a.decision.at.localeCompare(b.decision.at) || a.id.localeCompare(b.id));
  return {
    schemaVersion:1,
    changes:changes.map(proposal => {
      // Phase 8: what the classifier and the normalizer recorded for this candidate travels with the release. A
      // system decision re-publishes a review, so it carries what that reviewed candidate recorded, not its own.
      const {classification, details} = reviewedOrigin(state, proposal);
      return {
        id:proposal.id, programId:proposal.programId, status:proposal.status,
        fields:proposal.decision.fields ?? proposal.fields,
        source:state.observations.find(item => item.id === proposal.observationId),
        review:proposal.decision,
        ...(classification ? {classification} : {}), ...(details ? {details} : {})
      };
    })
  };
}

function routeContent(program) {
  return [Boolean(program.retired), program.apply, program.opensAt || null, program.deadline, program.rules, program.reviewNote,
    program.welfare?.fields.target ?? UNKNOWN, program.eligibility, program.documents,
    program.welfare?.fields.procedure ?? UNKNOWN, program.steps, ...(program.policy ? [program.policy.residence, program.policy.age, program.policy.employment] : [])];
}

function compileProgram(current, entry) {
  if (entry.status === 'removed') {
    if (!current) throw Error('Cannot retire an unpublished program: ' + entry.programId);
    return {...current, retired:true, routeVersion:fingerprint([routeContent(current), 'removed']),
      retirement:{source:entry.source.sourceUrl, checkedAt:todayKST(new Date(entry.source.collectedAt))}};
  }

  const fields = validateFields(entry.fields);
  const edit = entry.review.edit || {};
  const baseline = current?.welfare?.fields || (current && baselineFields(current));
  // A reviewer's category wins; a new program may otherwise take the classifier's category only when it was clear.
  const category = edit.category ?? current?.category ??
    (entry.classification?.support && entry.classification.confidence === 'high' ? entry.classification.category : undefined);
  if (!category) throw Error('New programs require a reviewed category');
  const source = entry.source.sourceUrl;
  const guide = entry.details?.policy?.officialUrl;
  const officialGuide = guide && guide !== UNKNOWN ? guide : source;
  const apply = fields.apply === UNKNOWN ? officialGuide : fields.apply;
  if (edit.steps?.some(step => step.url !== source && officialApply(step.url) === UNKNOWN)) {
    throw Error('A reviewed step must point to an official URL');
  }
  const extractedPolicy = entry.details?.policy;
  const policy = edit.scope && extractedPolicy?.scope === UNKNOWN ? {...extractedPolicy, scope:edit.scope} : extractedPolicy;
  const routeChanged = !current || policy?.officialUrl !== current.policy?.officialUrl || fields.procedure !== baseline.procedure || fields.apply !== baseline.apply;
  // Phase 8: steps the official notice itself lists in order, and a prerequisite it states, become route steps.
  // They are used only where a reviewer wrote no steps; text is the notice's own, nothing is added to it.
  const listed = Array.isArray(entry.details?.steps) && entry.details.steps.length >= 2 ? entry.details.steps : null;
  const prerequisite = entry.details?.prerequisites && entry.details.prerequisites !== UNKNOWN ? entry.details.prerequisites : null;
  const brief = text => text.length > 34 ? text.slice(0, 33) + '…' : text;
  const stated = listed && [
    ...(prerequisite ? [{title:'선행 조건 확인', description:prerequisite, url:source, linkLabel:'공식 안내 확인', checklist:['선행 조건 충족 여부 확인']}] : []),
    ...listed.map((text, index) => {
      const last = index === listed.length - 1 && fields.apply !== UNKNOWN;
      return {title:brief(text), description:text, url:last ? apply : officialGuide, linkLabel:last ? '공식 신청처 열기' : '공식 안내 확인',
        checklist:[`공식 안내의 ${index + 1}번째 단계 확인`]};
    })
  ];
  const prepared = edit.steps ?? (!routeChanged && current ? current.steps : stated ?? [{
    title:'공식 안내에서 자격과 신청 절차 확인',
    description:fields.procedure === UNKNOWN ? '담당 기관의 공지에서 신청 방법과 접수 가능 여부를 확인하세요.' : fields.procedure,
    url:officialGuide, linkLabel:'공식 안내 확인', checklist:['공식 자격과 신청 기간 확인']
  }, ...(fields.apply === UNKNOWN ? [] : [{
    title:'공식 신청처에서 접수 내역 확인',
    description:'공식 신청처에서 안내에 따라 신청하고 접수 내역을 확인하세요.',
    url:apply, linkLabel:'공식 신청처 열기', checklist:['공식 신청처에서 접수 내역 확인']
  }])]);
  const steps = prepared.map((step, index) => {
    const {id, ...content} = step;
    const prior = current?.steps[index];
    const stepId = prior && fingerprint(content) === fingerprint(Object.fromEntries(Object.entries(prior).filter(([key]) => key !== 'id')))
      ? prior.id : entry.programId + '-' + fingerprint([index,content]).slice(0,12);
    return {id:stepId, ...content};
  });
  const eligibilityChanged = !baseline || ['target','eligibility'].some(name => fields[name] !== baseline[name]);
  const reviewNote = edit.reviewNote ?? (eligibilityChanged
    ? '공식 자료의 지원 자격과 예외 사항을 확인해 주세요.' : current?.reviewNote ?? null);
  const updated = {
    ...current, id:entry.programId, schoolId:current?.schoolId || 'jbnu', category,
    title:fields.title, summary:edit.summary ?? current?.summary ?? publicText(fields.benefit),
    publisher:fields.department, benefit:fields.benefit, eligibility:fields.eligibility,
    source, apply, kind:edit.kind ?? current?.kind ?? 'application',
    schedule:fields.period, opensAt:fields.opensAt === UNKNOWN ? null : fields.opensAt,
    deadline:fields.deadline === UNKNOWN ? null : fields.deadline,
    tags:edit.tags ?? entry.details?.tags ?? current?.tags ?? [],
    ...(policy ? {policy} : {}),
    rules:edit.rules ?? entry.details?.rules ?? (eligibilityChanged ? [] : current?.rules ?? []),
    reviewNote, checkedAt:todayKST(new Date(entry.source.collectedAt)),
    sourceSummary:edit.sourceSummary ?? (policy?.documentType === 'annual-guide'
      ? '전주시 연간 안내서의 계획입니다. 확정된 접수 일정은 회차별 공고를 확인해 주세요.'
      : '공식 자료의 지원 대상과 신청 기간을 확인해 주세요.'),
    documents:fields.documents === UNKNOWN ? [] : [fields.documents],
    steps, welfare:{fields, releaseId:entry.id, collectedAt:entry.source.collectedAt,
      ...((edit.references ?? entry.details?.references) ? {references:edit.references ?? entry.details.references} : {}),
      ...(entry.details ? {details:{steps:entry.details.steps, prerequisites:entry.details.prerequisites, amount:entry.details.amount}} : {})},
  };
  delete updated.retired;
  delete updated.retirement;
  if (current?.notice && !edit.notice) delete updated.notice;
  if (edit.notice) updated.notice = edit.notice;
  const revision = fingerprint(routeContent(updated));
  if (!current || revision !== fingerprint(routeContent(current))) {
    updated.routeVersion = revision;
    if (current && !current.routeVersion) updated.legacyStepCount = current.steps.length;
  }
  return updated;
}

export function compileCatalog(seed, reviewed) {
  if (reviewed.schemaVersion !== 1 || !Array.isArray(reviewed.changes)) throw Error('Invalid reviewed welfare release');
  const programs = new Map(seed.programs.map(program => [program.id, program]));
  let updatedAt = seed.updatedAt;
  for (const entry of reviewed.changes) {
    const {review, source} = entry;
    if ((source?.adapter === BRIEFING_DETAIL || entry.details?.html) && seed.dataset !== 'staging') {
      throw Error('HTML crawl approvals are limited to staging');
    }
    if (!review?.by || !review.note || review.status !== 'approved' || !source?.collectedAt ||
        !source.sourceUrl || !['present','closed','removed'].includes(entry.status) ||
        (entry.status === 'removed' ? ![404,410].includes(source.status) : source.status !== 200 || !/^[a-f0-9]{64}$/.test(source.rawHash))) {
      throw Error('Release has unreviewed or incomplete evidence: ' + entry.id);
    }
    const program = compileProgram(programs.get(entry.programId), entry);
    programs.set(entry.programId, program);
    updatedAt = [updatedAt,todayKST(new Date(review.at)),program.checkedAt].sort().at(-1);
  }
  const catalog = {...seed, updatedAt, programs:[...programs.values()]};
  catalog.dataVersion = catalogVersion(catalog);
  return assertCatalog(catalog);
}
