// Review-queue triage (Phase 10). A queue of 70 candidates is not one list: most are programs whose application
// period has already ended, and a reviewer should see first what students can still apply for. Triage sorts every
// undecided candidate into one lane. It decides nothing — a lane is a view, and approving or rejecting is still one
// named decision per candidate.
//
//   change   a change to a program that is being served now (edit, closing, removal)
//   open     can be applied for today
//   period   the application period is not known, so "open or closed" cannot be told from the collected data
//   closed   the application period has ended: kept as history, never part of the default recommendation
//
// A pre-check is a record of comparing a candidate with the official page, made before review and stored beside the
// archive (<archive>/precheck.json). It is evidence for the reviewer, not a decision: it can move a candidate to
// another lane (the official page says applications are open although the collected dates have passed) and it is
// shown with the candidate, but nothing is approved, rejected or published because of it.
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {applicationPeriod} from '../lib/engine.js';
import {atomicWrite, readJson} from './state.mjs';

export const LANES = Object.freeze({change:'기존 제도의 변경', open:'지금 신청 가능', upcoming:'접수 시작 전', period:'모집 기간 확인 필요', closed:'마감 이력'});
export const LANE_ORDER = Object.freeze(Object.keys(LANES));
export const PRECHECK_SCHEMA_VERSION = 1;
export const OFFICIAL_STATUSES = Object.freeze({open:'공식 자료상 모집 중', closed:'공식 자료상 마감', unknown:'공식 자료로 모집 여부 확인 불가'});
export const ELIGIBILITY = Object.freeze({yes:'전북대 학부생 대상', conditional:'조건부 대상', no:'전북대 학부생 대상 아님', unknown:'대상 여부 미확인'});
// What the pre-check suggests the reviewer consider. Suggestions only; none of them is carried out.
export const SUGGESTIONS = Object.freeze({
  'publish-after-fix':'발행 후보 — 모집 중, 수집값 보완 후 승인 검토', 'history':'이력 발행 후보 — 마감 상태로 승인하면 기본 추천에서 제외',
  'history-after-fix':'이력 발행 후보 — 수집값이 공식 자료와 달라 보완 필요', 'exclude':'반려 후보 — 전북대 학부생 대상 아님', 'hold':'보류 — 공식 자료로 확인되지 않은 항목이 있음'
});
const isDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
/** Today's date in Korea, which is what a deadline is compared with. */
export const koreaDate = (now = new Date().toISOString()) => new Date(Date.parse(now) + 9 * 3_600_000).toISOString().slice(0, 10);

/** The lane of one undecided candidate. `precheck` is that candidate's pre-check record, when there is one. */
export function laneOf(proposal, {now = new Date().toISOString(), precheck = null} = {}) {
  const date = name => {
    const value = proposal.fields?.[name];
    return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
  };
  // A candidate with a `before` describes a program that is published: whatever it says, the live data is affected.
  if (proposal.before || proposal.kinds?.includes('deleted')) return 'change';
  if (precheck?.officialStatus === 'open') return 'open';
  // The same rule the student app uses to call a program closed.
  const {state} = applicationPeriod({opensAt:date('opensAt'), deadline:date('deadline'), policy:proposal.details?.policy}, new Date(now));
  if (state === 'closed' || proposal.status === 'closed' || proposal.kinds?.includes('closed') || precheck?.officialStatus === 'closed') return 'closed';
  if (state === 'unverified' || precheck?.officialStatus === 'unknown' ||
      (!date('deadline') && proposal.details?.policy?.applicationStatus !== 'ongoing')) return 'period';
  return state;
}

export const precheckPath = root => join(root, 'precheck.json');
/** {importedAt, by, checkedAt, method, records:{<candidate id>: record}} — empty when nothing was imported. */
export function readPrecheck(root) {
  const path = precheckPath(root);
  if (!existsSync(path)) return {records:{}};
  const file = readJson(path);
  if (file.schemaVersion !== PRECHECK_SCHEMA_VERSION || !file.records || typeof file.records !== 'object') throw Error('Invalid pre-check file');
  return file;
}

const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
function checkRecord(id, record) {
  const errors = [];
  const bad = message => errors.push(`${id}: ${message}`);
  if (!record || typeof record !== 'object') return [`${id}: not an object`];
  if (!Object.hasOwn(OFFICIAL_STATUSES, record.officialStatus)) bad('officialStatus');
  if (!Object.hasOwn(ELIGIBILITY, record.eligibility)) bad('eligibility');
  if (!['verified', 'partly'].includes(record.verification)) bad('verification');
  if (record.suggestion !== undefined && !Object.hasOwn(SUGGESTIONS, record.suggestion)) bad('suggestion');
  for (const key of ['eligibilityNote', 'next', 'officialTarget', 'suggestionNote', 'notes']) if (record[key] != null && !text(record[key], 2000)) bad(key);
  if (record.officialWindow != null && !(typeof record.officialWindow === 'object' && text(record.officialWindow.label, 200))) bad('officialWindow');
  if (!Array.isArray(record.discrepancies) || record.discrepancies.some(item => !text(item, 1000))) bad('discrepancies');
  // Web addresses only. Some official sites (a regional scholarship foundation, for one) still answer only over http.
  const web = value => { try { return ['https:', 'http:'].includes(new URL(value).protocol); } catch { return false; } };
  if (!Array.isArray(record.officialUrls) || !record.officialUrls.length || record.officialUrls.some(url => !web(url))) bad('officialUrls must be web addresses');
  if (!Array.isArray(record.evidence) || !record.evidence.length || record.evidence.some(item => !web(item?.url) || !text(item.quote, 1200) || !text(item.fetchedAt, 40))) bad('evidence needs url, quote and fetchedAt');
  return errors;
}

/**
 * Stores a pre-check file beside the archive. Every record must name an undecided candidate of this archive and
 * carry at least one official web address and one quoted passage; a file with any invalid record is refused whole.
 */
export function importPrecheck(root, state, file, {by, now = new Date().toISOString()} = {}) {
  if (!text(by, 80)) throw Error('A pre-check import needs --by');
  if (file?.schemaVersion !== PRECHECK_SCHEMA_VERSION || !file.records || typeof file.records !== 'object' || !isDate(file.checkedAt)) throw Error('Invalid pre-check file');
  const pending = new Map(state.proposals.filter(item => !item.decision).map(item => [item.id, item]));
  const errors = [];
  for (const [id, record] of Object.entries(file.records)) {
    if (!pending.has(id)) errors.push(`${id}: not an undecided candidate of this archive`);
    else errors.push(...checkRecord(id, record));
  }
  if (errors.length) throw Error('Invalid pre-check file:\n  ' + errors.slice(0, 20).join('\n  '));
  const stored = {schemaVersion:PRECHECK_SCHEMA_VERSION, importedAt:now, by:by.trim(), checkedAt:file.checkedAt, method:file.method ?? null, records:file.records};
  atomicWrite(precheckPath(root), JSON.stringify(stored, null, 2) + '\n');
  return {imported:Object.keys(file.records).length, pendingWithout:[...pending.keys()].filter(id => !file.records[id]).length, checkedAt:file.checkedAt};
}

/** The short form shown in the queue; the whole record is shown with the candidate. */
export const precheckBrief = record => record ? {officialStatus:record.officialStatus, officialStatusLabel:OFFICIAL_STATUSES[record.officialStatus],
  eligibility:record.eligibility, eligibilityLabel:ELIGIBILITY[record.eligibility], verification:record.verification, discrepancies:record.discrepancies.length,
  suggestion:record.suggestion ?? null, suggestionLabel:record.suggestion ? SUGGESTIONS[record.suggestion] : null} : null;

/** Counts per lane for a list of rows that carry `lane`. */
export const laneCounts = rows => Object.fromEntries(LANE_ORDER.map(lane => [lane, rows.filter(row => row.lane === lane).length]));
