import {assertCatalog} from '../lib/catalog.js';
import {todayKST} from '../lib/engine.js';
import {catalogVersion} from '../scripts/catalog-version.mjs';
import {UNKNOWN, sha} from './collector.mjs';
import {officialApply} from './html.mjs';
import {baselineFields, validateFields} from './ingest.mjs';

const fingerprint = value => sha(JSON.stringify(value)).slice(0,16);
const publicText = value => value === UNKNOWN ? '공식 안내에서 확인해 주세요.' : value;

export function reviewedChanges(state) {
  const changes = state.proposals.filter(proposal => proposal.decision?.status === 'approved')
    .sort((a,b) => a.decision.at.localeCompare(b.decision.at) || a.id.localeCompare(b.id));
  return {
    schemaVersion:1,
    changes:changes.map(proposal => ({
      id:proposal.id, programId:proposal.programId, status:proposal.status,
      fields:proposal.decision.fields ?? proposal.fields,
      source:state.observations.find(item => item.id === proposal.observationId),
      review:proposal.decision
    }))
  };
}

function routeContent(program) {
  return [Boolean(program.retired), program.apply, program.opensAt || null, program.deadline, program.rules, program.reviewNote,
    program.welfare?.fields.target ?? UNKNOWN, program.eligibility, program.documents,
    program.welfare?.fields.procedure ?? UNKNOWN, program.steps];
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
  const category = edit.category ?? current?.category;
  if (!category) throw Error('New programs require a reviewed category');
  const source = entry.source.sourceUrl;
  const apply = fields.apply === UNKNOWN ? source : fields.apply;
  if (edit.steps?.some(step => step.url !== source && officialApply(step.url) === UNKNOWN)) {
    throw Error('A reviewed step must point to an official URL');
  }
  const routeChanged = !current || fields.procedure !== baseline.procedure || fields.apply !== baseline.apply;
  const prepared = edit.steps ?? (!routeChanged && current ? current.steps : [{
    title:'공식 안내에서 자격과 신청 절차 확인',
    description:fields.procedure === UNKNOWN ? '담당 기관의 공지에서 신청 방법과 접수 가능 여부를 확인하세요.' : fields.procedure,
    url:source, linkLabel:'공식 안내 확인', checklist:['공식 자격과 신청 기간 확인']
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
    tags:edit.tags ?? current?.tags ?? [],
    rules:edit.rules ?? (eligibilityChanged ? [] : current?.rules ?? []),
    reviewNote, checkedAt:todayKST(new Date(entry.source.collectedAt)),
    sourceSummary:edit.sourceSummary ?? '공식 자료의 지원 대상과 신청 기간을 확인해 주세요.',
    documents:fields.documents === UNKNOWN ? [] : [fields.documents],
    steps, welfare:{fields, releaseId:entry.id, collectedAt:entry.source.collectedAt,
      ...(edit.references ? {references:edit.references} : {})},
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
