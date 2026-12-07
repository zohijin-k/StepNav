// Editions (Phase 11). The published catalog is the INTERNAL edition: everything a reviewer approved, for the operating
// team. The PUBLIC edition is the part of it that may be provided outside the team: only programs whose official source
// has a recorded, confirmed permission for external use. Nothing here approves, rejects or publishes a candidate, and
// the decision is always derived from the permission records — a program cannot be marked public by hand.
//
//   policies[origin].externalUse = {status:'confirmed', basis, reviewedBy, reviewedAt}   in data/pipeline/sources.json
//
// The source permission and any additional production publication approval are independent. The university-wide
// record (https://*.jbnu.ac.kr) can never grant permission: it is recorded for one exact origin, as for collection.
import {assertCatalog} from '../lib/catalog.js';
import {CHANGELOG_SCHEMA_VERSION, assertChangelog, diffCatalogs, isEmptyDiff} from '../lib/changelog.js';
import {catalogVersion} from '../scripts/catalog-version.mjs';
import {YOUTH_API} from './collector.mjs';

export const EDITIONS = Object.freeze(['internal', 'public']);
const UNIVERSITY_WIDE = 'https://*.jbnu.ac.kr';
const isText = value => typeof value === 'string' && value.trim().length > 0;
export const PUBLIC_BASIS = Object.freeze({
  first:'외부 제공 권한이 확인된 자료만 수록한 공개용 자료',
  rights:'외부 제공 권한 기록이 바뀌어 공개 대상을 다시 정리'
});

/** Reports the recorded source rights independently of the additional production publication approval. */
export function externalUseFor(policies, url) {
  let origin, hostname, pathname;
  try { ({origin, hostname, pathname} = new URL(url)); } catch { return {origin:null, confirmed:false, basis:null, reason:'출처 주소가 올바르지 않습니다.', publicationPending:false}; }
  const exact = policies?.[origin];
  const shared = !exact && /(^|\.)jbnu\.ac\.kr$/.test(hostname) ? policies?.[UNIVERSITY_WIDE] : null;
  const policy = exact ?? shared ?? null;
  const record = exact?.externalUse;
  const complete = Boolean(record?.status === 'confirmed' && isText(record.basis) && isText(record.reviewedBy) && isText(record.reviewedAt));
  const publicationPending = record?.releaseApproved === false || origin + pathname === YOUTH_API && record?.releaseApproved !== true;
  const confirmed = complete && (!record.paths || record.paths.includes(pathname)) && (!record.urls || record.urls.includes(url));
  const reason = confirmed ? null
    : !policy ? '이 출처의 이용 조건 검토 기록이 없습니다.'
    : complete ? '이 자료에 적용되는 외부 제공 권한 경로가 없습니다.'
    : record?.status === 'confirmed' ? '외부 제공 확인 기록이 불완전합니다(basis·reviewedBy·reviewedAt).'
    : (exact?.externalUse?.basis || policy.externalUse?.basis || policy.reason || '외부 제공 권한이 확인되지 않았습니다.');
  return {origin, confirmed, basis:confirmed ? record.basis : null, reviewedAt:confirmed ? record.reviewedAt : null, reason, publicationPending};
}

const relationPrograms = relation => [relation.program, relation.from, relation.to, ...(Array.isArray(relation.programs) ? relation.programs : [])].filter(isText);
const mayPublish = use => use.confirmed && !use.publicationPending;

/**
 * The public edition of a published catalog. Returns {catalog, included, withheld}; catalog is null when no program
 * may be provided (the catalog contract has no empty catalog, so there is nothing to publish).
 * A relation stays only when every program it names stays and its own source is confirmed too.
 */
export function publicEdition(catalog, policies) {
  assertCatalog(catalog);
  if (catalog.dataset === 'staging') throw Error('A staging catalog cannot enter the public edition');
  const included = [], withheld = [];
  for (const program of catalog.programs) {
    const use = externalUseFor(policies, program.source);
    const row = {id:program.id, title:program.title, publisher:program.publisher, origin:use.origin, retired:Boolean(program.retired)};
    if (mayPublish(use)) included.push({...row, basis:use.basis});
    else if (use.confirmed) withheld.push({...row, basis:use.basis, reason:new URL(program.source).origin + new URL(program.source).pathname === YOUTH_API
      ? '온통청년 데이터의 공개 발행 승인 대기 중입니다.' : '공개 발행 승인 대기 중입니다.'});
    else withheld.push({...row, reason:use.reason});
  }
  const keep = new Set(included.map(item => item.id));
  const relations = (catalog.relations ?? []).filter(relation =>
    relationPrograms(relation).every(id => keep.has(id)) && relationPrograms(relation).length > 0 && mayPublish(externalUseFor(policies, relation.source)));
  const summary = {included, withheld, relations:{included:relations.length, withheld:(catalog.relations ?? []).length - relations.length}, sourceVersion:catalog.dataVersion};
  if (!included.length) return {catalog:null, ...summary};
  const edition = {...catalog, programs:catalog.programs.filter(program => keep.has(program.id)), relations};
  edition.dataVersion = catalogVersion(edition);
  return {catalog:assertCatalog(edition), ...summary};
}

/**
 * The public edition's own change history: one more entry computed from the previous public catalog, never copied from
 * the internal history (which names withheld programs). previous = {catalog, changelog} of the live public version, or null.
 */
export function publicChangelog(previous, next, {basis, recordedAt, publishedAt = null} = {}) {
  const log = previous?.changelog ? assertChangelog(structuredClone(previous.changelog)) : {schemaVersion:CHANGELOG_SCHEMA_VERSION, entries:[]};
  if (log.entries.at(-1)?.dataVersion === next.dataVersion) return log;
  const changes = diffCatalogs(previous?.catalog ?? null, next);
  if (previous?.catalog && isEmptyDiff(changes) && previous.catalog.dataVersion === next.dataVersion) return log;
  log.entries.push({dataVersion:next.dataVersion, previousVersion:previous?.catalog?.dataVersion ?? null, recordedAt:recordedAt ?? next.updatedAt,
    ...(publishedAt ? {publishedAt} : {}), basis:basis ?? PUBLIC_BASIS.first, changes});
  return assertChangelog(log);
}

/** What a build bundles for the public service: the edition and a one-entry history, with no clock or machine in it. */
export function bundledPublicEdition(catalog, policies) {
  const edition = publicEdition(catalog, policies);
  if (!edition.catalog) throw Error('No published program has a confirmed permission for external use; there is no public edition to build');
  return {...edition, changelog:publicChangelog(null, edition.catalog, {basis:PUBLIC_BASIS.first, recordedAt:edition.catalog.updatedAt})};
}

/** Rows for the operator: every published program with the edition it belongs to and the reason. */
export function editionReport(catalog, policies) {
  const {included, withheld, relations, catalog:edition} = publicEdition(catalog, policies);
  return {internalVersion:catalog.dataVersion, publicVersion:edition?.dataVersion ?? null, programs:catalog.programs.length,
    public:included, internalOnly:withheld, relations};
}
