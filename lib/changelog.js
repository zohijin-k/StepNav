// Catalog change history. Every entry is computed by comparing two published catalogs;
// nothing here is written by hand or inferred. Shared by the publishing scripts, the APIs and the browser.
export const CHANGELOG_SCHEMA_VERSION = 1;

// Fields a student relies on. Order is the display order.
export const TRACKED_FIELDS = [
  ['title','제도명'], ['category','분야'], ['publisher','담당 기관'], ['summary','요약'], ['eligibility','지원 대상'],
  ['rules','자격 판정 규칙'], ['reviewNote','추가 확인 항목'], ['benefit','제공 내용'], ['kind','제도 유형'],
  ['schedule','일정 안내'], ['opensAt','접수 시작'], ['deadline','접수 마감'], ['documents','준비 서류'],
  ['steps','신청 단계'], ['source','공식 출처'], ['apply','공식 신청처'], ['sourceSummary','출처 요약'],
  ['notice','유의 사항'], ['tags','검색어'], ['checkedAt','자료 확인일'], ['retired','공식 안내 종료']
];
const fieldLabel = Object.fromEntries(TRACKED_FIELDS);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Differences between two catalogs, in catalog vocabulary only. */
export function diffCatalogs(previous, next) {
  const before = new Map((previous?.programs ?? []).map(p => [p.id, p]));
  const after = new Map((next?.programs ?? []).map(p => [p.id, p]));
  const added = [], removed = [], retired = [], reopened = [], changed = [];
  for (const [id, program] of after) {
    const old = before.get(id);
    if (!old) { added.push({id, title:program.title}); continue; }
    if (!old.retired && program.retired) retired.push({id, title:program.title});
    if (old.retired && !program.retired) reopened.push({id, title:program.title});
    const fields = TRACKED_FIELDS.map(([field]) => field).filter(field => field !== 'retired' && !same(old[field], program[field]));
    if (fields.length) changed.push({id, title:program.title, fields});
  }
  for (const [id, program] of before) if (!after.has(id)) removed.push({id, title:program.title});
  const oldRelations = new Map((previous?.relations ?? []).map(r => [r.id, r]));
  const newRelations = new Map((next?.relations ?? []).map(r => [r.id, r]));
  const relations = {
    added:[...newRelations.keys()].filter(id => !oldRelations.has(id)).sort(),
    removed:[...oldRelations.keys()].filter(id => !newRelations.has(id)).sort(),
    changed:[...newRelations.keys()].filter(id => oldRelations.has(id) && !same(oldRelations.get(id), newRelations.get(id))).sort()
  };
  const schema = previous && previous.schemaVersion !== next.schemaVersion ? {from:previous.schemaVersion ?? null, to:next.schemaVersion} : null;
  return {
    schema, added:added.sort(byId), removed:removed.sort(byId), retired:retired.sort(byId),
    reopened:reopened.sort(byId), changed:changed.sort(byId), relations
  };
}

export function isEmptyDiff(diff) {
  return !diff.schema && !['added','removed','retired','reopened','changed'].some(key => diff[key].length) &&
    !Object.values(diff.relations).some(list => list.length);
}

const isText = value => typeof value === 'string' && value.trim().length > 0;
const isVersion = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}\.[a-f0-9]{12}$/.test(value);
const isDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const programList = value => Array.isArray(value) && value.every(item => isText(item?.id) && isText(item?.title));

/** Throws on malformed history, so the browser shows an explicit error state instead of partial data. */
export function assertChangelog(log) {
  const fail = field => { throw new TypeError(`Invalid change history: ${field}`); };
  if (log?.schemaVersion !== CHANGELOG_SCHEMA_VERSION || !Array.isArray(log.entries)) fail('schema');
  for (const entry of log.entries) {
    if (!isVersion(entry?.dataVersion) || !(entry.previousVersion === null || isVersion(entry.previousVersion)) ||
        !isDate(entry.recordedAt) || !isText(entry.basis)) fail('entry');
    const c = entry.changes;
    if (!c || !['added','removed','retired','reopened'].every(key => programList(c[key])) ||
        !Array.isArray(c.changed) || !c.changed.every(item => isText(item?.id) && Array.isArray(item.fields) && item.fields.every(f => Object.hasOwn(fieldLabel, f))) ||
        !c.relations || !['added','removed','changed'].every(key => Array.isArray(c.relations[key]))) fail('changes');
    if (entry.evidence !== undefined && !(Array.isArray(entry.evidence) && entry.evidence.every(e => isText(e?.programId) && isText(e?.note)))) fail('evidence');
    // Phase 8: optional publication time (ISO 8601 with a time zone). Entries recorded before it carry the date only.
    if (entry.publishedAt !== undefined && !(isText(entry.publishedAt) && /(Z|[+-]\d{2}:\d{2})$/.test(entry.publishedAt) && Number.isFinite(Date.parse(entry.publishedAt)))) fail('publishedAt');
  }
  return log;
}

/** Entries that touched one program, newest first, as display rows. */
export function programHistory(log, programId) {
  const rows = [];
  for (const entry of [...(log?.entries ?? [])].reverse()) {
    const c = entry.changes;
    const evidence = (entry.evidence ?? []).find(e => e.programId === programId);
    const base = {dataVersion:entry.dataVersion, date:entry.recordedAt, basis:entry.basis, ...(evidence ? {note:evidence.note, reviewedAt:evidence.reviewedAt} : {})};
    if (c.added.some(p => p.id === programId)) rows.push({...base, kind:'added', label:entry.previousVersion ? '카탈로그에 추가' : '기준 카탈로그에 수록'});
    if (c.retired.some(p => p.id === programId)) rows.push({...base, kind:'retired', label:'공식 안내 종료로 탐색에서 제외'});
    if (c.reopened.some(p => p.id === programId)) rows.push({...base, kind:'reopened', label:'공식 안내 재개'});
    const changed = c.changed.find(p => p.id === programId);
    if (changed) rows.push({...base, kind:'changed', label:`변경: ${changed.fields.map(f => fieldLabel[f]).join(', ')}`});
  }
  return rows;
}

/** One-line summary of an entry for the data history list. */
export function describeEntry(entry) {
  const c = entry.changes, parts = [];
  if (!entry.previousVersion) return `기준 카탈로그 · 제도 ${c.added.length}개 수록`;
  if (c.added.length) parts.push(`제도 ${c.added.length}개 추가`);
  // A change that only moves the check date is a reconfirmation, not a change of what students are told.
  const recheck = c.changed.filter(p => p.fields.every(f => f === 'checkedAt')).length;
  if (c.changed.length - recheck) parts.push(`제도 ${c.changed.length - recheck}개 내용 변경`);
  if (recheck) parts.push(`제도 ${recheck}개 확인일 갱신`);
  if (c.retired.length) parts.push(`제도 ${c.retired.length}개 안내 종료`);
  if (c.reopened.length) parts.push(`제도 ${c.reopened.length}개 안내 재개`);
  if (c.removed.length) parts.push(`제도 ${c.removed.length}개 삭제`);
  const r = c.relations;
  if (r.added.length || r.removed.length || r.changed.length) {
    parts.push(`제도 간 관계 ${[r.added.length && `${r.added.length}건 추가`, r.changed.length && `${r.changed.length}건 변경`, r.removed.length && `${r.removed.length}건 삭제`].filter(Boolean).join(' · ')}`);
  }
  if (c.schema) parts.push(`데이터 형식 ${c.schema.from ?? '?'}→${c.schema.to}`);
  return parts.join(' · ') || '내용 변경 없음';
}

export const fieldName = field => fieldLabel[field] || field;

/**
 * When the published data last changed (Phase 8). `at` is an ISO date-time when the entry recorded one,
 * otherwise null and only the date is known; nothing is made up for entries recorded before publication times existed.
 */
export function lastPublication(log) {
  const entry = log?.entries?.at(-1);
  return entry ? {dataVersion:entry.dataVersion, date:entry.recordedAt, at:entry.publishedAt ?? null} : null;
}

/** "2026-12-04 15:20" in Korean time for a publication time, or the date alone. */
export function formatPublication(publication) {
  if (!publication) return '';
  if (!publication.at) return publication.date;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Seoul', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'})
    .formatToParts(new Date(publication.at)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}
