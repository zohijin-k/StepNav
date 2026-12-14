// Operations runtime (Phase 9). One place that runs a tick the way the operating environment runs it: under the
// state lock, with the registry's limits, followed by bringing the catalog store to what was published — so the
// scheduler, the CLI and the admin console all do exactly the same thing, and the running service picks up a
// publication without a rebuild.
import {existsSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pipelineSeed} from '../scripts/prepare-data.mjs';
import {Collector} from './collector.mjs';
import {loadPolicy} from './policy.mjs';
import {readRegistry} from './registry.mjs';
import {compactState} from './retention.mjs';
import {runTick} from './scheduler.mjs';
import {appendLog, readJson, withState} from './state.mjs';
import {defaultStoreRoot, publicStoreRoot, trySyncStore} from './store.mjs';
import {readHosts} from './validate.mjs';

export const archiveRoot = () => resolve('.run/welfare');
export const emptyState = () => ({schemaVersion:1, observations:[], proposals:[], discovered:{}, sources:{}, runs:[]});
/** The archive as it is on disk, without taking the lock (reports and the admin console read it while a tick runs). */
export const readState = (root = archiveRoot()) => existsSync(join(root, 'state.json')) ? readJson(join(root, 'state.json')) : emptyState();

export const collectorFor = (registry, options = {}) => new Collector({policies:registry.policies, timeoutMs:registry.defaults.timeoutSeconds * 1000,
  minDelaySeconds:registry.defaults.minDelaySeconds, maxRequestsPerRun:registry.defaults.maxRequestsPerRun, ...options});

export function tickSummary(run) {
  return {
    status:run.status, trigger:run.trigger, startedAt:run.startedAt, finishedAt:run.finishedAt,
    collected:run.sources.map(({id, url, ...source}) => ({source:id ?? url, ...source})),
    notCollected:{count:run.skippedSources.length, reason:'수집 권한 미확인 또는 수집 중단 상태 — 요청을 보내지 않음', sources:run.skippedSources.map(source => source.id)},
    waiting:run.waiting, newCandidates:run.drafts, unchanged:run.unchanged, excluded:run.excluded, reconfirmed:run.reconfirmed,
    autoApproved:run.autoApproved.length, reviewRequired:run.reviewRequired.length, invalid:run.invalid.length,
    closedSinceLastTick:run.closedSinceLastTick ?? [], publication:run.publication, failures:run.failures
  };
}

/**
 * Which sources did not come back "ok" in a tick: registry id (a detail page is named by the source that listed it),
 * failure category and HTTP status. Nothing else — no message text, no request address, no response body — so the
 * log line can name the source to look at without carrying a credential or anything a page said.
 */
export function failedSources(summary) {
  const named = [], details = new Map();
  for (const item of summary.collected ?? []) {
    if (!item.outcome || item.outcome === 'ok') continue;
    const code = item.code ?? item.outcome, status = Number.isInteger(item.status) ? {status:item.status} : {};
    const source = item.parentSourceId ?? item.source;
    // A detail page found on a listing has an address, not a registry id: such failures are counted, not listed.
    if (/^https?:/i.test(String(source))) { const key = code + ':' + (item.status ?? ''); details.set(key, {source:'discovered-details', code, ...status, count:(details.get(key)?.count ?? 0) + 1}); }
    else named.push({source, code, ...status});
  }
  return [...named, ...details.values()];
}

// One line per tick, including skipped ones, so the scheduler's history can be read without opening the state file.
export function logTick(root, summary, now = new Date().toISOString()) {
  const failed = failedSources(summary);
  // Phase 10: the log starts a new file past 5 MB (three older files are kept), so it cannot fill the disk of a host that stays on.
  appendLog(join(root, 'scheduler.log'), JSON.stringify({at:now, trigger:summary.trigger, startedAt:summary.startedAt, finishedAt:summary.finishedAt,
    status:summary.status, ...(summary.reason ? {reason:summary.reason} : {}),
    collected:summary.collected?.length ?? 0, failures:summary.failures?.length ?? 0, ...(failed.length ? {failedSources:failed} : {}), newCandidates:summary.newCandidates ?? 0,
    autoApproved:summary.autoApproved ?? 0, reviewRequired:summary.reviewRequired ?? 0, publication:summary.publication?.status ?? null,
    dataVersion:summary.publication?.dataVersion ?? null, ...(summary.store ? {store:summary.store.status, liveVersion:summary.store.dataVersion ?? summary.store.keptVersion ?? null} : {}),
    ...(summary.compacted?.runs ? {compactedRuns:summary.compacted.runs, compactedObservations:summary.compacted.observations} : {})}));
}

/**
 * One tick of the operating environment. Never overlaps another run (a held lock gives status "skipped"), and never
 * throws for a failed collection, publication or store update: each is reported in the summary and the service keeps
 * the last good data. collector/now/registryEnvironment are test seams (the fixture registry is never loaded otherwise).
 */
export async function tickOnce({root = archiveRoot(), storeRoot = defaultStoreRoot(), trigger = 'schedule', force = false, intervalOverride = null,
  publish = process.env.STEPNAV_AUTO_PUBLISH !== '0', collector = null, now = undefined, sync = true, registryEnvironment = 'operational', publicRoot = publicStoreRoot(),
  lastRequests = undefined} = {}) {
  let summary;
  try {
    summary = await withState(root, async state => {
      const registry = readRegistry(undefined, {environment:registryEnvironment});
      const run = await runTick({state, root, registry, seed:pipelineSeed(registryEnvironment), collector:collector ?? collectorFor(registry,{lastRequests}), policy:loadPolicy(), hosts:readHosts(),
        trigger, force, intervalOverride, publish, ...(now ? {now} : {})});
      const summary = tickSummary(run);
      // Phase 10: old run records and unreferenced observations move to monthly history files (nothing is deleted).
      const compacted = compactState(state, root, {...(now ? {now:now()} : {})});
      if (compacted.runs || compacted.observations) summary.compacted = compacted;
      return summary;
    });
  } catch (error) {
    if (error.code !== 'LOCKED') throw error;
    // Another run is in progress: this one is skipped, not queued and not forced.
    summary = {status:'skipped', trigger, reason:'another run holds the state lock', holder:error.holder};
  }
  // The store follows what data/ holds after every tick, so a store that could not be written earlier catches up.
  if (sync && registryEnvironment !== 'staging' && summary.status !== 'skipped' && existsSync('data/catalog.json')) {
    summary.store = trySyncStore({root:storeRoot, publicRoot, trigger:summary.publication?.status === 'published' ? trigger : 'sync', ...(now ? {now:now()} : {})});
  }
  logTick(root, summary, now ? now() : undefined);
  return summary;
}
