// Operator console API (Phase 9). Everything the console shows or does goes through here, and every change it makes
// is the same function the CLI calls, under the same state lock, with the same rule that a decision needs a named
// reviewer and a note. The console is served on its own loopback port with its own token; no user-facing file or
// route of the service refers to it.
import {existsSync} from 'node:fs';
import {STALE_AFTER_DAYS, sourceFreshness} from '../lib/engine.js';
import {catalogPath, manualCatalog} from '../scripts/prepare-data.mjs';
import {CATEGORY_IDS} from './classifier.mjs';
import {archiveRoot, readState, tickOnce} from './ops.mjs';
import {decide, loadPolicy} from './policy.mjs';
import {publishRelease, rollbackTo, versions} from './publisher.mjs';
import {describeSource, readRegistry} from './registry.mjs';
import {resolveProposal} from './review.mjs';
import {resume} from './scheduler.mjs';
import {readJson, withState} from './state.mjs';
import {pipelineStatus} from './status.mjs';
import {defaultStoreRoot, publicStoreRoot, storeStatus, trySyncStore} from './store.mjs';
import {surveyPath} from './survey.mjs';
import {LANES, laneCounts, laneOf, precheckBrief, readPrecheck} from './triage.mjs';
import {readHosts, validateCandidate} from './validate.mjs';

const KIND_LABELS = {new:'신규', changed:'수정', closed:'마감', deleted:'삭제 후보', reopened:'재개', reconfirmed:'재확인', 'source-reviewed':'출처 확인'};
const hours = (from, to) => (Date.parse(to) - Date.parse(from)) / 3_600_000;
const titleOf = proposal => proposal.fields?.title ?? proposal.before?.title ?? proposal.programId;

function candidateRow(state, proposal, {now, precheck = null} = {}) {
  const observation = state.observations.find(item => item.id === proposal.observationId);
  return {
    id:proposal.id, programId:proposal.programId, title:titleOf(proposal), department:proposal.fields?.department ?? proposal.before?.department ?? null,
    kinds:proposal.kinds, kindLabels:proposal.kinds.map(kind => KIND_LABELS[kind] ?? kind), status:proposal.status, createdAt:proposal.createdAt, hold:proposal.hold ?? null,
    sourceUrl:observation?.sourceUrl ?? null, collectedAt:observation?.collectedAt ?? null,
    changedFields:Object.keys(proposal.changes ?? {}), category:proposal.classification?.category ?? null, categoryConfidence:proposal.classification?.confidence ?? null,
    review:proposal.policy ? {route:proposal.policy.route, level:proposal.policy.level, rule:proposal.policy.rule, reason:proposal.policy.reason ?? null} : null,
    valid:proposal.validation ? proposal.validation.ok : null, errors:proposal.validation?.errors ?? [], warnings:proposal.validation?.warnings ?? [],
    deadline:proposal.fields?.deadline ?? null, opensAt:proposal.fields?.opensAt ?? null,
    // Phase 10: which part of the queue this belongs to, and what the pre-check against the official page found.
    lane:proposal.decision ? null : laneOf(proposal, {now, precheck}), precheck:precheckBrief(precheck)
  };
}

/** Everything the console's four views need, read without the lock so it can be shown while a tick is running. */
export function overview({root = archiveRoot(), storeRoot = defaultStoreRoot(), now = new Date().toISOString(), ops = null, registryEnvironment = 'operational'} = {}) {
  const state = readState(root);
  const registry = readRegistry(undefined, {environment:registryEnvironment});
  const status = pipelineStatus({state, registry, root, now});
  const survey = existsSync(surveyPath) ? readJson(surveyPath) : null;
  const catalog = existsSync(catalogPath) ? readJson(catalogPath) : null;
  const schedule = new Map(status.sources.map(item => [item.id, item]));

  // 1. Collection state per source, with what the survey recorded about its site.
  const sources = registry.sources.map(source => {
    const run = schedule.get(source.id), origin = new URL(source.url).origin;
    // The main site and the open-data portal were checked as the survey's starting points, not as listed sites.
    const site = survey?.origins?.[origin] ?? (origin === survey?.directory?.origin ? survey.directory : origin === survey?.openData?.portal ? survey.openData : null);
    const active = source.status === 'allowed' && source.permission.confirmed;
    const overdue = active && !run.paused && (!run.lastSuccessAt || hours(run.lastSuccessAt, now) > source.intervalMinutes * 3 / 60);
    return {...describeSource(source), collection:run.collection, lastAttemptAt:run.lastAttemptAt, lastSuccessAt:run.lastSuccessAt, lastFailureAt:run.lastFailureAt,
      lastError:run.lastError, consecutiveFailures:run.consecutiveFailures, nextAttemptAt:run.nextAttemptAt, paused:run.paused ?? null, overdue,
      robots:site?.robots ? {status:site.robots.status ?? null, allowsCollector:site.robots.allowsCollector ?? (origin === survey?.openData?.portal && site.robots.status === 200 ? true : null),
        checkedAt:site.robots.checkedAt ?? survey.surveyedAt ?? null} : null};
  });

  // 2. Review queue: undecided candidates, newest first, with what changed and why a person is needed.
  const precheck = readPrecheck(root);
  const pending = state.proposals.filter(item => !item.decision).map(item => candidateRow(state, item, {now, precheck:precheck.records[item.id] ?? null}))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  // 3. Decisions and publications, as recorded.
  const decisions = state.proposals.flatMap(item => [...(item.decisionHistory ?? []), ...(item.decision ? [item.decision] : [])]
    .filter(decision => decision.by).map(decision => ({candidateId:item.id, title:titleOf(item), status:decision.status, by:decision.by, note:decision.note ?? null, at:decision.at,
      automatic:String(decision.by).startsWith('system:')}))).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100);
  const publications = (state.publications ?? []).map(item => ({at:item.at, status:item.status, trigger:item.trigger, by:item.by, dataVersion:item.dataVersion ?? item.attemptedVersion ?? null,
    previousVersion:item.previousVersion ?? null, reviewed:item.reviewedIds?.length ?? null, added:item.added?.length ?? 0, withdrawn:item.withdrawn?.length ?? 0,
    ...(item.error ? {error:item.error, stage:item.stage, keptVersion:item.restoredVersion ?? item.previousVersion ?? null} : {})})).reverse().slice(0, 50);

  // 4. Errors and data that is getting old.
  const failures = (state.runs ?? []).flatMap(run => (run.failures ?? []).map(failure => ({at:run.finishedAt ?? run.startedAt, trigger:run.trigger ?? 'manual',
    sourceUrl:failure.sourceUrl, sourceId:registry.sources.find(source => source.url === failure.sourceUrl)?.id ?? null, stage:failure.stage, code:failure.code, message:failure.message})))
    .reverse().slice(0, 50);
  const live = catalog ? catalog.programs.filter(program => !program.retired) : [];
  const collected = new Set(registry.sources.filter(source => source.status === 'allowed' && source.permission.confirmed).map(source => source.url));
  const programs = live.map(program => ({id:program.id, title:program.title, checkedAt:program.checkedAt, ...sourceFreshness(program.checkedAt, new Date(now)),
    // Only a program whose source is collected can be reconfirmed automatically; the others need a person to re-read the page.
    recheck:collected.has(program.source) ? 'automatic' : 'manual'})).sort((a, b) => b.days - a.days);
  const stale = {
    staleAfterDays:STALE_AFTER_DAYS,
    programs:programs.filter(item => item.stale), aging:programs.filter(item => !item.stale && item.days >= STALE_AFTER_DAYS - 9),
    oldestCheckedAt:programs[0]?.checkedAt ?? null, manualRecheck:programs.filter(item => item.recheck === 'manual').length,
    overdueSources:sources.filter(item => item.overdue).map(item => ({id:item.id, name:item.name, lastSuccessAt:item.lastSuccessAt, intervalMinutes:item.intervalMinutes})),
    pausedSources:sources.filter(item => item.paused).map(item => ({id:item.id, name:item.name, paused:item.paused})),
    oldPending:pending.filter(item => hours(item.createdAt, now) > 24 * 7).length
  };

  return {generatedAt:now, status, store:storeStatus({root:storeRoot}), ops, categories:CATEGORY_IDS,
    survey:survey ? {surveyedAt:survey.surveyedAt, summary:survey.summary, datasets:survey.openData?.datasets ?? []} : null,
    sources, review:{pending, lanes:{labels:LANES, counts:laneCounts(pending)},
      precheck:precheck.importedAt ? {importedAt:precheck.importedAt, by:precheck.by, checkedAt:precheck.checkedAt, records:pending.filter(item => item.precheck).length} : null,
      excluded:Object.values(state.excluded ?? {}).map(({identity, title, reason, sourceUrl, at}) => ({key:identity, title, reason, sourceUrl, at})).slice(-50)},
    history:{decisions, publications, versions:versions(state).reverse().slice(0, 30)}, failures, stale};
}

/** One candidate with before/after values, so a reviewer decides on what the source actually said. */
export function candidateDetail(id, {root = archiveRoot(), now = new Date().toISOString()} = {}) {
  const state = readState(root);
  const proposal = state.proposals.find(item => item.id === id);
  if (!proposal) throw Object.assign(Error('Unknown candidate'), {status:404});
  const observation = state.observations.find(item => item.id === proposal.observationId) ?? null;
  const precheck = readPrecheck(root).records[id] ?? null;
  return {...candidateRow(state, proposal, {now, precheck}), precheckRecord:precheck, fields:proposal.fields ?? null, before:proposal.before ?? null, changes:proposal.changes ?? {}, details:proposal.details ?? null, beforeDetails:proposal.beforeDetails ?? null, matches:proposal.matches ?? [],
    classification:proposal.classification ?? null, decision:proposal.decision ?? null, decisionHistory:proposal.decisionHistory ?? [],
    observation:observation && {sourceUrl:observation.sourceUrl, collectedAt:observation.collectedAt, status:observation.status, rawHash:observation.rawHash ?? null,
      policyUrl:observation.policyUrl ?? null, rowCount:observation.rowCount ?? null}};
}

const refuse = (message, status = 400) => Object.assign(Error(message), {status});
const text = (value, name, max = 500) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw refuse(`${name}을(를) 입력해 주세요.`);
  return value.trim();
};

/** Approve or reject one candidate. The reviewer and the note are required, exactly as on the command line. */
export async function decideCandidate({id, command, by, note, category = null, scope = null}, {root = archiveRoot(), now, registryEnvironment = 'operational'} = {}) {
  if (!['approve', 'reject', 'hold'].includes(command)) throw refuse('Unknown decision');
  by = text(by, '검토자 이름', 80); note = text(note, '검토 메모');
  if (category !== null && !CATEGORY_IDS.includes(category)) throw refuse('분야를 확인해 주세요.');
  const edit = command === 'approve' && (category || scope) ? {...(category ? {category} : {}), ...(scope ? {scope} : {})} : null;
  return withState(root, state => {
    const registry = readRegistry(undefined, {environment:registryEnvironment});
    try {
      return resolveProposal({state, root, seed:manualCatalog(), id, command, by, note, edit,
        registry, policy:loadPolicy(), hosts:readHosts(), ...(now ? {now} : {})});
    } catch (error) { throw refuse(error.message, /Unknown proposal/.test(error.message) ? 404 : 409); }
  });
}

/** Several candidates, one decision each, one lock. Used for "reject the selected ones"; each still records by and note. */
export async function decideMany({ids, command, by, note}, options = {}) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 200 || ids.some(id => typeof id !== 'string')) throw refuse('후보를 선택해 주세요.');
  if (command !== 'reject') throw refuse('여러 후보를 한 번에 승인할 수 없습니다. 승인은 후보마다 내용을 확인하고 진행합니다.');
  by = text(by, '검토자 이름', 80); note = text(note, '검토 메모');
  const root = options.root ?? archiveRoot();
  return withState(root, state => {
    const done = [], failed = [];
    for (const id of ids) {
      try { resolveProposal({state, root, seed:manualCatalog(), id, command, by, note, ...(options.now ? {now:options.now} : {})}); done.push(id); }
      catch (error) { failed.push({id, error:error.message}); }
    }
    return {decided:done.length, failed};
  });
}

/** Re-validates the undecided candidates so the queue shows current validation and review routing. */
export async function revalidate({root = archiveRoot(), registryEnvironment = 'operational'} = {}) {
  return withState(root, state => {
    const registry = readRegistry(undefined, {environment:registryEnvironment}), policy = loadPolicy(), seed = manualCatalog(), hosts = readHosts();
    let valid = 0, invalid = 0;
    for (const proposal of state.proposals.filter(item => !item.decision)) {
      proposal.validation = validateCandidate({state, root, seed, proposal, registry, hosts});
      if (proposal.validation.ok) { proposal.policy = decide(state, proposal, policy); valid++; } else invalid++;
    }
    return {valid, invalid};
  });
}

export async function publishNow({by}, {root = archiveRoot(), storeRoot = defaultStoreRoot(), publicRoot = publicStoreRoot(), now} = {}) {
  by = text(by, '발행자 이름', 80);
  const clock = now ? {now:() => now} : {};
  const result = await withState(root, state => publishRelease({state, root, trigger:'manual', by, ...clock}));
  if (result.status === 'failed') throw refuse(`발행하지 못했습니다. 게시 데이터는 ${result.restoredVersion ?? result.previousVersion ?? '이전 상태'} 그대로입니다: ${result.error}`, 409);
  return {status:result.status, dataVersion:result.dataVersion, added:result.added.length, withdrawn:result.withdrawn.length, store:trySyncStore({root:storeRoot, publicRoot, trigger:'manual', by, ...(now ? {now} : {})})};
}

export async function rollbackNow({to, by, note}, {root = archiveRoot(), storeRoot = defaultStoreRoot(), publicRoot = publicStoreRoot(), now} = {}) {
  by = text(by, '실행자 이름', 80); note = text(note, '사유'); to = text(to, '되돌릴 버전', 40);
  let result;
  try { result = await withState(root, state => rollbackTo({state, root, target:to, by, note, ...(now ? {now:() => now} : {})})); }
  catch (error) { throw refuse(error.message, 409); }
  return {...result, store:trySyncStore({root:storeRoot, publicRoot, trigger:'rollback', by, note, ...(now ? {now} : {})})};
}

export async function resumeSource({id, by, note}, {root = archiveRoot(), now} = {}) {
  by = text(by, '실행자 이름', 80); note = text(note, '확인 내용');
  try { return await withState(root, state => resume(state, id, {by, note, ...(now ? {now} : {})})); }
  catch (error) { throw refuse(error.message, 409); }
}

/** "Collect now": one forced tick, the same as `npm run welfare -- tick --force`. */
export const collectNow = (options = {}) => tickOnce({trigger:'manual', force:true, ...options});
