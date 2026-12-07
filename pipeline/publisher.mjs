// Publishing (Phase 8): validated, approved candidates → catalog, as one all-or-nothing step, with a version record
// for every publication and a way back to an earlier version. The catalog rename is the final visibility switch.
import {randomUUID} from 'node:crypto';
import {existsSync, readFileSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {diffCatalogs} from '../lib/changelog.js';
import {appendChangelog, changelogPath} from '../scripts/catalog-changelog.mjs';
import {auditData, catalogLinks} from '../scripts/data-audit.mjs';
import {catalogPath, pipelineSeed, reviewedPath} from '../scripts/prepare-data.mjs';
import {SYSTEM_REVIEWER} from './policy.mjs';
import {compileCatalog, reviewedChanges} from './publish.mjs';
import {registryPath} from './registry.mjs';
import {atomicWrite, readJson, readOriginal, writeJson} from './state.mjs';
import {linkHostsPath, readHosts} from './validate.mjs';

const publishedIds = () => existsSync(reviewedPath) ? readJson(reviewedPath).changes.map(entry => entry.id) : [];

/** The version that was live before Phase 8 kept publication records becomes the first record, so it can be returned to. */
export function ensureBaseline(state, now = new Date().toISOString()) {
  state.publications ||= [];
  if (state.publications.length || !existsSync(catalogPath)) return;
  state.publications.push({id:randomUUID(), at:now, trigger:'baseline', by:null, status:'published', dataVersion:readJson(catalogPath).dataVersion,
    previousVersion:null, reviewedIds:publishedIds(), note:'발행 기록을 남기기 전에 게시돼 있던 버전'});
}

/** Approved candidates that are not in the published review file yet, and published ones whose approval was withdrawn. */
export function publishQueue(state) {
  const live = new Set(publishedIds());
  const approved = state.proposals.filter(proposal => proposal.decision?.status === 'approved');
  return {
    add:approved.filter(proposal => !live.has(proposal.id)),
    withdraw:[...live].filter(id => !approved.some(proposal => proposal.id === id)),
    blocked:approved.filter(proposal => !live.has(proposal.id) && proposal.validation && !proposal.validation.ok)
  };
}

// Compile the same reviewed inputs for the console preview and the eventual publication.
export function publicationDraft(state, registryEnvironment, previous) {
  const dataset = registryEnvironment === 'staging' ? 'staging' : 'operational';
  if (previous && previous.dataset !== dataset || dataset === 'staging' && (!previous ||
      !existsSync(registryPath) || readJson(registryPath).environment !== 'staging')) throw Error('The catalog and registry must belong to the publication environment');
  const seed = pipelineSeed(registryEnvironment);
  const queue = publishQueue(state);
  if (queue.blocked.length) throw Error('Approved candidates failed validation and are not publication targets: ' + queue.blocked.map(item => item.id).join(', '));
  const revoked = new Set(state.proposals.filter(item => item.decision?.status === 'revoked').map(item => item.id));
  if (queue.withdraw.some(id => !revoked.has(id))) throw Error('Published decisions are missing from this state; restore the operator archive before publishing');
  const reviewed = reviewedChanges(state);
  return {seed, queue, reviewed, catalog:compileCatalog(seed, reviewed)};
}

/**
 * Publishes the approved state. Returns {status:'published'|'unchanged'|'failed', dataVersion, …}; it does not throw
 * for a failed publication, so the caller can record the failure. hooks.beforeCatalogSwitch is a test seam for I/O faults.
 */
export function publishRelease({state, root, now = () => new Date().toISOString(), trigger = 'manual', by = null, hooks = {}, registryEnvironment = 'operational', expected = null}) {
  ensureBaseline(state, now());
  const record = {id:randomUUID(), at:now(), trigger, by};
  const fail = (error, extra = {}) => {
    const failed = {...record, status:'failed', error:error.message, ...extra};
    state.publications.push(failed);
    return failed;
  };
  const previous = existsSync(catalogPath) ? readJson(catalogPath) : null;
  const dataset = registryEnvironment === 'staging' ? 'staging' : 'operational';
  record.previousVersion = previous?.dataVersion ?? null;
  let reviewed, catalog, queue, seed;
  // Everything that can be checked without touching a published file is checked first.
  try {
    ({seed, queue, reviewed, catalog} = publicationDraft(state, registryEnvironment, previous));
    if (expected && (expected.currentVersion !== record.previousVersion || expected.targetVersion !== catalog.dataVersion)) {
      throw Object.assign(Error('발행 대상이 변경되었습니다. 발행 화면을 새로 고치고 변경 내용을 다시 확인해 주세요.'), {code:'STALE_PREVIEW'});
    }
    for (const proposal of state.proposals.filter(item => item.decision?.status === 'approved')) {
      const observation = state.observations.find(item => item.id === proposal.observationId);
      if (!observation) throw Error('Missing official observation');
      if (observation.rawHash) readOriginal(root, observation.rawHash);
    }
    const hosts = new Set(readHosts());
    const stray = catalogLinks(catalog).filter(link => !hosts.has(new URL(link.url).hostname));
    if (stray.length) throw Error('Links on hosts that were not reviewed: ' + [...new Set(stray.map(link => new URL(link.url).hostname))].join(', '));
  } catch (error) {
    if (error.code === 'STALE_PREVIEW') throw error;
    return fail(error, {stage:'validation'});
  }

  const files = [reviewedPath, changelogPath];
  const backup = files.map(path => [path, existsSync(path) ? readFileSync(path) : null]);
  const reconfirmOnly = queue.add.length > 0 && !queue.withdraw.length &&
    queue.add.every(item => item.decision.by === SYSTEM_REVIEWER && item.decision.policy?.rule === 'reconfirm');
  const source = queue.withdraw.length ? 'pipeline-revoke' : reconfirmOnly ? 'pipeline-reconfirm' : 'pipeline-publish';
  const snapshot = join(root, 'catalogs', catalog.dataVersion + '.json');
  let createdSnapshot = false;
  try {
    writeJson(reviewedPath, reviewed);
    const history = appendChangelog(changelogPath, previous, catalog, {source, publishedAt:record.at});
    hooks.beforeCatalogSwitch?.();
    // Audit the candidate against its prepared review and history before the catalog becomes readable.
    const report = auditData({
      catalog, changelog:readJson(changelogPath), hosts:readJson(linkHostsPath),
      policies:existsSync(registryPath) ? readJson(registryPath).policies : {},
      reproduced:compileCatalog(seed, readJson(reviewedPath)).dataVersion, now:new Date(record.at), dataset
    });
    if (!report.ok) throw Error('Published data failed its audit: ' + report.errors.map(item => `[${item.code}] ${item.message}`).join(' '));
    const result = {...record, status:previous?.dataVersion === catalog.dataVersion ? 'unchanged' : 'published', dataVersion:catalog.dataVersion,
      reviewedIds:reviewed.changes.map(entry => entry.id), added:queue.add.map(item => item.id), withdrawn:queue.withdraw,
      changes:diffCatalogs(previous, catalog), source, programs:catalog.programs.filter(program => !program.retired).length, historyRecorded:Boolean(history)};
    if (!existsSync(snapshot)) {
      atomicWrite(snapshot, JSON.stringify({catalog, reviewed}) + '\n');
      createdSnapshot = true;
    }
    if (result.status === 'published') writeJson(catalogPath, catalog);
    state.publications.push(result);
    return result;
  } catch (error) {
    if (createdSnapshot) rmSync(snapshot);
    for (const [path, data] of backup) {
      if (data === null) rmSync(path, {force:true}); else atomicWrite(path, data);
    }
    return fail(error, {stage:'publication', attemptedVersion:catalog.dataVersion, restoredVersion:record.previousVersion});
  }
}

export const versions = state => (state.publications ?? []).filter(item => item.status !== 'failed')
  .map(({id, at, trigger, by, status, dataVersion, previousVersion, reviewedIds}) => ({id, at, trigger, by, status, dataVersion, previousVersion, reviewed:reviewedIds?.length ?? 0}));

/**
 * Returns the published data to an earlier recorded version: approvals given after it are revoked, approvals it
 * contained that were revoked since are restored, and the result is published as a new history entry.
 * Throws (and changes nothing that is saved) when the version is not recorded or cannot be rebuilt.
 */
export function rollbackTo({state, root, target, by, note, now = () => new Date().toISOString(), hooks, registryEnvironment = 'operational'}) {
  if (!by?.trim() || !note?.trim()) throw Error('Rollback requires --by and --note');
  ensureBaseline(state, now());
  const publication = state.publications.findLast(item => item.dataVersion === target && item.status !== 'failed' && item.reviewedIds);
  if (!publication) throw Error('No published version is recorded with that data version: ' + target);
  const wanted = new Set(publication.reviewedIds);
  const approved = state.proposals.filter(item => item.decision?.status === 'approved');
  const revoke = approved.filter(item => !wanted.has(item.id));
  const restore = [...wanted].filter(id => !approved.some(item => item.id === id)).map(id => {
    const proposal = state.proposals.find(item => item.id === id);
    const earlier = proposal?.decisionHistory?.findLast(item => item.status === 'approved');
    if (proposal?.decision?.status !== 'revoked' || !earlier) throw Error('The approval of that version cannot be restored: ' + id);
    return [proposal, earlier];
  });
  if (!revoke.length && !restore.length) throw Error('The approved state already matches that version');
  const at = now();
  for (const proposal of revoke) {
    proposal.decisionHistory = [...(proposal.decisionHistory ?? []), proposal.decision];
    proposal.decision = {status:'revoked', by, note, at, rollbackTo:target};
  }
  for (const [proposal, earlier] of restore) {
    proposal.decisionHistory = [...(proposal.decisionHistory ?? []), proposal.decision, {status:'restored', by, note, at, rollbackTo:target}];
    proposal.decision = earlier;
  }
  const result = publishRelease({state, root, now, trigger:'rollback', by, hooks, registryEnvironment});
  if (result.status === 'failed') throw Error('Rollback was not published; the data on disk is unchanged: ' + result.error);
  // The manual research data may have changed since that version; in that case the reviews are restored but the
  // version differs, and that is reported instead of being presented as an exact return.
  return {target, dataVersion:result.dataVersion, exact:result.dataVersion === target, revoked:revoke.length, restored:restore.length};
}
