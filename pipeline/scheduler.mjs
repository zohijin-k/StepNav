// Scheduled Crawler (Phase 8). One tick = collect what is due → detect changes → classify → normalize → validate →
// apply the review policy → publish what is approved. The default interval is 60 minutes per source and can be
// changed per source or for the whole registry.
//
// What a tick never does: request a source that is not `allowed` with a confirmed permission; retry around an access
// restriction (401/403/429/503, the open-data portal's CAPTCHA request, robots.txt) — such a source is left alone for a cool-down and, after
// repeated restrictions, paused until an operator resumes it; or run while another run holds the state lock.
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {todayKST} from '../lib/engine.js';
import {catalogPath} from '../scripts/prepare-data.mjs';
import {closedBetween} from './detect.mjs';
import {allowsDiscovered, ingest} from './ingest.mjs';
import {decide, detailChanges, lastApproved, reviewedBase, systemDecision} from './policy.mjs';
import {ensureBaseline, publishQueue, publishRelease} from './publisher.mjs';
import {activeSources} from './registry.mjs';
import {readJson} from './state.mjs';
import {validateCandidate} from './validate.mjs';

const minutes = value => value * 60_000;
const plus = (iso, ms) => new Date(Date.parse(iso) + ms).toISOString();

export function scheduleOf(state) {
  const schedule = state.schedule ||= {sources:{}, lastTickAt:null, lastSuccessAt:null};
  schedule.sources ||= {};
  return schedule;
}

/** Which active sources are due now, and why the others are not. intervalOverride (minutes) replaces every interval. */
export function plan(registry, state, now, {force = false, intervalOverride = null} = {}) {
  const schedule = scheduleOf(state);
  const due = [], waiting = [], inactive = [];
  for (const source of registry.sources) {
    const entry = schedule.sources[source.id];
    if (source.status !== 'allowed' || !source.permission.confirmed) {
      inactive.push({id:source.id, status:source.status, reason:source.status === 'allowed' ? source.permission.reason : source.statusReason ?? source.permission.reason});
      continue;
    }
    if (source.credentialEnv === 'STEPNAV_YOUTH_API_KEY' && process.env.STEPNAV_YOUTH_COLLECTION === 'disabled') {
      waiting.push({id:source.id, reason:'operator-disabled'});
      continue;
    }
    if (source.credentialEnv && !process.env[source.credentialEnv]?.trim()) {
      waiting.push({id:source.id, reason:'credentials-required'});
      continue;
    }
    if (entry?.paused) { waiting.push({id:source.id, reason:'paused', paused:entry.paused}); continue; }
    let next = entry?.nextAttemptAt ?? null;
    // A shorter interval set on the command line or in the registry takes effect at once, not after the old wait.
    if (next && entry.lastAttemptAt && !entry.consecutiveFailures && !entry.accessDenials) {
      next = plus(entry.lastAttemptAt, minutes(intervalOverride ?? source.intervalMinutes));
    }
    if (force && !entry?.accessDenials || !next || Date.parse(next) <= Date.parse(now)) due.push(source);
    else waiting.push({id:source.id, reason:entry.accessDenials ? 'access-cooldown' : entry.consecutiveFailures ? 'retry-backoff' : 'interval', nextAttemptAt:next});
  }
  return {due, waiting, inactive};
}

/** Updates one source's schedule from the result of its attempt. */
export function settle(entry, result, source, defaults, now, intervalOverride = null) {
  entry.lastAttemptAt = now;
  const interval = minutes(intervalOverride ?? source.intervalMinutes);
  if (result.outcome === 'ok') {
    Object.assign(entry, {lastSuccessAt:now, consecutiveFailures:0, accessDenials:0, lastError:null, nextAttemptAt:plus(now, interval)});
    return entry;
  }
  entry.lastFailureAt = now;
  entry.lastError = {code:result.code ?? (result.outcome === 'needs-mapping' ? 'mapping' : 'collection'),
    stage:result.stage ?? 'collection', ...(result.status ? {status:result.status} : {}), ...(result.retryAt ? {retryAt:result.retryAt} : {})};
  if (result.restricted) {
    // Access restriction: wait out the cool-down, never work around it. Repeated restrictions pause the source.
    entry.accessDenials = (entry.accessDenials ?? 0) + 1;
    entry.nextAttemptAt = plus(now, minutes(defaults.accessCooldownMinutes));
    if (result.status === 429 && Date.parse(result.retryAt) > Date.parse(entry.nextAttemptAt)) entry.nextAttemptAt = result.retryAt;
    if (entry.accessDenials >= defaults.maxAccessDenials) entry.paused = {reason:'access-restricted', at:now, denials:entry.accessDenials};
    return entry;
  }
  entry.consecutiveFailures = (entry.consecutiveFailures ?? 0) + 1;
  const backoff = Math.min(defaults.retryMinutes * 2 ** (entry.consecutiveFailures - 1), defaults.maxRetryMinutes);
  entry.nextAttemptAt = plus(now, minutes(backoff));
  return entry;
}

/** An operator lifts a pause after checking the source's terms again. */
export function resume(state, id, {by, note, now = new Date().toISOString()}) {
  if (!by?.trim() || !note?.trim()) throw Error('Resuming a source requires --by and --note');
  const entry = scheduleOf(state).sources[id];
  if (!entry?.paused) throw Error('This source is not paused: ' + id);
  if (entry.lastError?.status === 429 && Date.parse(entry.nextAttemptAt) > Date.parse(now)) {
    throw Error('Rate limit cooldown is active until ' + entry.nextAttemptAt);
  }
  entry.resumed = [...(entry.resumed ?? []), {...entry.paused, resumedAt:now, by, note}];
  delete entry.paused;
  Object.assign(entry, {accessDenials:0, consecutiveFailures:0, nextAttemptAt:now});
  return entry;
}

/**
 * A source that was collected again and still says what it said when its approval was given gets a reconfirmation
 * candidate once the published check date is older than policy.reconfirmAfterDays. It carries no content change.
 */
function reconfirmations(state, run, policy, now) {
  const observed = new Set(state.observations.filter(item => item.runId === run.id).map(item => item.id));
  const created = [];
  for (const [key, entry] of Object.entries(state.sources)) {
    if (!key.includes('\n') || !observed.has(entry.lastObservationId) || !entry.fields) continue;
    const programId = key.split('\n')[1];
    if (state.proposals.some(item => item.key === key && !item.decision)) continue;
    const approved = lastApproved(state, programId);
    if (!approved || approved.status === 'removed') continue;
    const confirmed = state.observations.find(item => item.id === approved.observationId)?.collectedAt;
    if (!confirmed) continue;
    const days = (Date.parse(todayKST(new Date(now))) - Date.parse(todayKST(new Date(confirmed)))) / 86_400_000;
    if (days < policy.reconfirmAfterDays) continue;
    // What the source says now is what its latest candidate recorded (an unchanged source creates no new candidate).
    const latest = state.proposals.findLast(item => item.key === key && item.fields);
    const proposal = {id:randomUUID(), key, programId, kinds:['reconfirmed'], status:entry.status, before:entry.fields, fields:entry.fields,
      changes:{}, observationId:entry.lastObservationId, createdAt:now, ...(latest?.details ? {details:latest.details} : {})};
    // Only when the current approval was given on exactly this content; any difference from it needs a person.
    const base = reviewedBase({...state, proposals:[...state.proposals, proposal]}, proposal);
    if (!base || JSON.stringify(base.fields) !== JSON.stringify(entry.fields) || detailChanges(base, proposal).length) continue;
    state.proposals.push(proposal);
    created.push(proposal);
  }
  return created;
}

/**
 * One scheduler tick. `collector` must be built from the same registry (its policies and limits).
 * Returns the run record that was appended to state.runs (or an idle summary when nothing was due).
 */
export async function runTick({state, root, registry, seed, collector, policy, hosts, now = () => new Date().toISOString(),
  trigger = 'schedule', force = false, intervalOverride = null, publish = true, hooks = {}}) {
  const startedAt = now();
  const schedule = scheduleOf(state);
  ensureBaseline(state, startedAt);
  const {due, waiting, inactive} = plan(registry, state, startedAt, {force, intervalOverride});
  // Unconfirmed sources are named in every run record, so "not collected" is never mistaken for "nothing new".
  const skipped = inactive.map(item => ({id:item.id, status:item.status}));
  const active = activeSources(registry);
  const detailParents = registry.environment === 'staging' ? due : active;
  const discoveredDue = Object.values(state.discovered ?? {}).some(item => allowsDiscovered(item, detailParents));
  let run;
  if (due.length || (discoveredDue && active.length)) {
    run = await ingest({state, root, seed, collector, now, trigger, config:{...registry, sources:due}, knownSources:registry.sources, activeSources:detailParents,
      // Staging details follow their parent's due decision, including its interval and access backoff.
      includeDiscovered:true, discoveredIntervalMinutes:registry.environment === 'staging' ? 0 : intervalOverride ?? registry.defaults.intervalMinutes});
    for (const source of due) {
      const details = run.sources.filter(item => item.parentSourceId === source.id);
      const result = details.find(item => item.restricted) ?? details.find(item => item.outcome !== 'ok') ?? run.sources.find(item => item.url === source.url);
      if (!result) continue;
      settle(schedule.sources[source.id] ||= {}, result, source, registry.defaults, run.finishedAt, intervalOverride);
    }
  } else {
    run = {id:randomUUID(), trigger, startedAt, observations:0, parsed:0, failures:[], drafts:0, unchanged:0, excluded:0, sources:[], status:'idle'};
  }
  run.skippedSources = skipped;
  run.waiting = waiting.length;

  // Detect → validate → policy. Every candidate without a decision is looked at, including ones left by earlier runs.
  const reconfirmed = run.status === 'idle' ? [] : reconfirmations(state, run, policy, now());
  const review = [], auto = [], invalid = [];
  for (const proposal of state.proposals.filter(item => !item.decision)) {
    proposal.validation = validateCandidate({state, root, seed, proposal, registry, hosts, now:now()});
    if (!proposal.validation.ok) { invalid.push(proposal.id); continue; }
    proposal.policy = decide(state, proposal, policy);
    if (proposal.hold || proposal.policy.route !== 'auto') { review.push(proposal.id); continue; }
    const decision = systemDecision(state, proposal, proposal.policy, now());
    // The system decision is validated like a person's: it must still compile into a valid catalog.
    const check = validateCandidate({state, root, seed, proposal, registry, hosts, decision, now:now()});
    if (!check.ok) { proposal.validation = check; invalid.push(proposal.id); continue; }
    proposal.decision = decision;
    auto.push(proposal.id);
  }
  Object.assign(run, {reconfirmed:reconfirmed.length, autoApproved:auto, reviewRequired:review, invalid});

  // Time alone closes a program: reported here, shown by the service from the deadline, no data change needed.
  if (existsSync(catalogPath)) run.closedSinceLastTick = closedBetween(readJson(catalogPath), schedule.lastTickAt ?? startedAt, now());

  const queue = publishQueue(state);
  if (registry.environment !== 'staging' && publish && policy.autoPublish && (queue.add.length || queue.withdraw.length) && !queue.blocked.length) {
    const result = publishRelease({state, root, now, trigger, by:null, hooks, registryEnvironment:registry.environment});
    run.publication = {status:result.status, dataVersion:result.dataVersion ?? null, ...(result.error ? {error:result.error, restoredVersion:result.restoredVersion ?? null} : {})};
    if (result.status === 'failed') {
      // Nothing of a failed publication stays live; automatic approvals of this tick are withdrawn so they are retried.
      for (const proposal of state.proposals.filter(item => auto.includes(item.id))) delete proposal.decision;
      run.status = run.status === 'idle' ? 'publish-failed' : run.status;
      run.publishFailed = true;
    }
  } else run.publication = {status:queue.blocked.length ? 'blocked' : queue.add.length || queue.withdraw.length ? 'pending' : 'none'};

  run.finishedAt = now();
  if (run.status === 'idle') {
    // Idle ticks are not kept one by one; only the latest is remembered.
    schedule.lastIdleTick = {at:run.finishedAt, waiting:waiting.length, skipped:skipped.length};
    if (run.autoApproved.length || run.publication.status !== 'none' || run.closedSinceLastTick?.length) state.runs.push(run);
  }
  schedule.lastTickAt = run.finishedAt;
  if (['success', 'partial'].includes(run.status)) schedule.lastSuccessAt = run.finishedAt;
  return run;
}

/**
 * Runs ticks until the signal aborts. `tick` performs one tick and must not throw for an ordinary skip.
 * Ticks never overlap inside this process; another process is kept out by the state lock.
 */
export async function runScheduler({tick, everyMinutes = 60, signal, sleep = delay, onResult = () => {}, maxTicks = Infinity}) {
  if (!(everyMinutes >= 1)) throw Error('The scheduler interval must be at least 1 minute');
  let count = 0;
  while (!signal?.aborted && count < maxTicks) {
    let result;
    try { result = await tick(); }
    catch (error) { result = {status:'error', error:error.message}; }
    count++;
    onResult(result);
    if (signal?.aborted || count >= maxTicks) break;
    try { await sleep(minutes(everyMinutes), undefined, {signal}); } catch { break; }
  }
  return count;
}
