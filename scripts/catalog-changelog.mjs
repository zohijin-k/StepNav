// Appends one computed entry to data/catalog-changelog.json whenever a new catalog version is published.
import {existsSync, readFileSync} from 'node:fs';
import {CHANGELOG_SCHEMA_VERSION, assertChangelog, diffCatalogs, isEmptyDiff} from '../lib/changelog.js';
import {todayKST} from '../lib/engine.js';
import {writeJson} from '../pipeline/state.mjs';

export const changelogPath = 'data/catalog-changelog.json';
const reviewedPath = 'data/pipeline/reviewed.json';

export function readChangelog(path = changelogPath) {
  return existsSync(path) ? assertChangelog(JSON.parse(readFileSync(path, 'utf8'))) : {schemaVersion:CHANGELOG_SCHEMA_VERSION, entries:[]};
}

/** Reviewer notes of the pipeline releases that produced the programs in this entry. */
function reviewEvidence(catalog, ids, reviewed) {
  const releases = new Map((reviewed?.changes ?? []).map(change => [change.id, change]));
  return catalog.programs.filter(p => ids.has(p.id) && p.welfare?.releaseId && releases.has(p.welfare.releaseId)).map(p => {
    const release = releases.get(p.welfare.releaseId);
    return {programId:p.id, releaseId:release.id, reviewedAt:release.review.at, note:release.review.note, source:release.source.sourceUrl};
  });
}

export function buildEntry(previous, next, {basis, recordedAt = todayKST(), reviewed = null, publishedAt = null} = {}) {
  const changes = diffCatalogs(previous, next);
  if (previous?.dataVersion === next.dataVersion && isEmptyDiff(changes)) return null;
  const ids = new Set([...changes.added, ...changes.changed, ...changes.retired, ...changes.reopened].map(p => p.id));
  const evidence = reviewEvidence(next, ids, reviewed);
  return {
    dataVersion:next.dataVersion, previousVersion:previous?.dataVersion ?? null, recordedAt,
    // Phase 8: the moment this version was published, shown to students as the last data update time.
    ...(publishedAt ? {publishedAt} : {}), basis,
    changes, ...(evidence.length ? {evidence} : {})
  };
}

export function appendChangelog(path, previous, next, {source = 'prepare-data', recordedAt, publishedAt = new Date().toISOString()} = {}) {
  if (previous?.dataVersion === next.dataVersion) return null;
  const log = readChangelog(path);
  // Only the latest entry is compared: a rollback returns to an earlier version and is recorded as a new entry.
  if (log.entries.at(-1)?.dataVersion === next.dataVersion) return null;
  const reviewed = existsSync(reviewedPath) ? JSON.parse(readFileSync(reviewedPath, 'utf8')) : null;
  const restored = log.entries.some(entry => entry.dataVersion === next.dataVersion);
  const basis = source === 'pipeline-revoke' ? '검토 승인을 철회해 이전 검토본으로 되돌림'
    : restored ? '이전에 게시한 자료로 되돌림'
    : source === 'pipeline-reconfirm' ? '공식 출처를 다시 수집해 내용이 같음을 확인(확인일 갱신)'
    : source === 'pipeline-publish' ? '공식 공지 수집 후 검토 승인된 내용 반영' : '공식 안내 조사 자료로 다시 정리';
  const entry = buildEntry(previous, next, {basis, recordedAt: recordedAt ?? todayKST(new Date(publishedAt)), reviewed, publishedAt});
  if (!entry) return null;
  log.entries.push(entry);
  writeJson(path, assertChangelog(log));
  return entry;
}
