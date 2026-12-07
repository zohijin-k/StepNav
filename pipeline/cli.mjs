import {existsSync, readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {parseArgs} from 'node:util';
import {join, resolve} from 'node:path';
import {adapterIds} from './adapters.mjs';
import {PASSWORD_MIN, addOperator, audit, listOperators, setDisabled, setPassword} from './auth.mjs';
import {createBackup, listBackups, restoreBackup, verifyBackup} from './backup.mjs';
import {CATEGORY_IDS} from './classifier.mjs';
import {Collector} from './collector.mjs';
import {ingest} from './ingest.mjs';
import {decide, loadPolicy} from './policy.mjs';
import {compileCatalog, reviewedChanges} from './publish.mjs';
import {findProposal as find, resolveProposal, revokeProposal, verifyOriginal as verifyStored} from './review.mjs';
import {ensureBaseline, publishRelease, rollbackTo, versions} from './publisher.mjs';
import {activeSources, addSource, describeSource, readRegistry, registryPath, registrySummary, setInterval as setSourceInterval, setStatus} from './registry.mjs';
import {resume, runScheduler} from './scheduler.mjs';
import {readState, tickOnce} from './ops.mjs';
import {editionReport} from './editions.mjs';
import {activate, publicStoreRoot, storeStatus, trySyncStore} from './store.mjs';
import {surveyRobots, surveyPath} from './survey.mjs';
import {LANES, LANE_ORDER, importPrecheck, laneOf, readPrecheck} from './triage.mjs';
import {pipelineStatus, statusText} from './status.mjs';
import {readJson, readOriginal, withState} from './state.mjs';
import {readHosts, validateCandidate} from './validate.mjs';
import {catalogVersion} from '../scripts/catalog-version.mjs';
import {manualCatalog, reviewedPath, catalogPath} from '../scripts/prepare-data.mjs';

const commands = [
  'collect [--source ID|KIND]', 'stage-kosaf-round', 'list [--all]', 'show ID', 'approve ID --by NAME --note TEXT [--edit FILE]', 'reject ID --by NAME --note TEXT',
  'hold ID --by NAME --note TEXT', 'revoke ID --by NAME --note TEXT', 'publish', 'verify',
  // Phase 8 — continuous pipeline
  'registry [list|show ID|add|status ID STATUS|interval ID MINUTES]', 'tick [--force] [--interval MINUTES] [--no-publish]',
  'schedule [--every MINUTES] [--interval MINUTES]', 'status [--json]', 'validate [ID]', 'versions', 'rollback --to VERSION --by NAME --note TEXT',
  'excluded', 'include KEY --category ID --by NAME --note TEXT', 'resume SOURCE_ID --by NAME --note TEXT', 'posts',
  // Phase 9 — live data integration
  'store [status|sync|verify]', 'survey [SOURCE_ID]',
  // Phase 10 — production readiness
  'triage [--json]', 'precheck import FILE --by NAME', 'backup [list|verify FILE] [--out DIR]', 'restore FILE [--force]',
  'operator [list|add NAME [--role operator|viewer] [--name DISPLAY]|passwd NAME|disable NAME|enable NAME]',
  // Phase 11 — pilot launch preparation
  'editions [sync] [--json]'
].join('\n  ');
const args = parseArgs({allowPositionals:true, options:{
  all:{type:'boolean'}, by:{type:'string'}, note:{type:'string'}, edit:{type:'string'},
  source:{type:'string'}, json:{type:'boolean'}, force:{type:'boolean'}, 'no-publish':{type:'boolean'},
  interval:{type:'string'}, every:{type:'string'}, to:{type:'string'}, category:{type:'string'},
  out:{type:'string'}, role:{type:'string'},
  id:{type:'string'}, name:{type:'string'}, unit:{type:'string'}, owner:{type:'string'}, url:{type:'string'}, kind:{type:'string'}, adapter:{type:'string'}
}});
const [command, id, ...rest] = args.positionals;
const options = args.values;
const root = resolve('.run/welfare');
const print = value => console.log(JSON.stringify(value, null, 2));
const number = (value, name) => {
  if (value === undefined) return null;
  const parsed = Number(value);
  if (!(parsed >= 1)) throw Error(`${name} must be a number of minutes (1 or more)`);
  return parsed;
};
// The default interval can also be set for the whole process: STEPNAV_COLLECT_INTERVAL_MINUTES=30 npm run welfare -- schedule
const intervalOverride = () => number(options.interval ?? process.env.STEPNAV_COLLECT_INTERVAL_MINUTES, '--interval');

const findProposal = state => find(state, id);
const verifyOriginal = (state, proposal) => verifyStored(state, root, proposal);

const opsDir = resolve('.run/ops');
const appVersion = () => JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
// A password is typed without echo, or piped in on one line by a provisioning script; it is never a command-line argument.
async function readPassword(label) {
  if (!process.stdin.isTTY) {
    let piped = '';
    for await (const chunk of process.stdin) piped += chunk;
    return piped.split('\n')[0].replace(/\r$/, '');
  }
  const ask = question => new Promise(done => {
    const rl = createInterface({input:process.stdin, output:process.stderr, terminal:true});
    rl.question(question, answer => { rl.close(); process.stderr.write('\n'); done(answer); });
    rl._writeToOutput = () => {};
  });
  const first = await ask(`${label} (${PASSWORD_MIN}자 이상): `);
  if (await ask('한 번 더 입력: ') !== first) throw Error('두 입력이 다릅니다.');
  return first;
}
async function operatorCommand() {
  const action = id ?? 'list', name = rest[0];
  if (action === 'list') return print(listOperators(opsDir));
  if (!name) throw Error('npm run welfare -- operator ' + action + ' NAME');
  let result;
  if (action === 'add') result = await addOperator(opsDir, {name, displayName:options.name, role:options.role ?? 'operator', password:await readPassword(`${name} 비밀번호`)});
  else if (action === 'passwd') result = await setPassword(opsDir, name, await readPassword(`${name} 새 비밀번호`));
  else if (action === 'disable' || action === 'enable') result = setDisabled(opsDir, name, action === 'disable');
  else throw Error('operator list | add NAME | passwd NAME | disable NAME | enable NAME');
  audit(opsDir, {event:'operator-' + action, name, via:'cli'});
  print(result);
}

const registryOrNull = () => existsSync(registryPath) ? readRegistry() : null;
// Phase 9: ticks run through the operations runtime, which also brings the catalog store up to date.
const lockedTick = trigger => tickOnce({root, trigger, force:Boolean(options.force), intervalOverride:intervalOverride(),
  ...(options['no-publish'] ? {publish:false} : {})});
const syncAfter = (trigger, by) => trySyncStore({trigger, by:by?.trim() || null});

function registryCommand() {
  const action = ['show', 'add', 'status', 'interval'].includes(id) ? id : 'list';
  const target = rest[0];
  switch (action) {
    case 'list': {
      const registry = readRegistry();
      const wanted = options.source ?? (id && id !== 'list' ? id : null);
      print({summary:registrySummary(registry), adapters:adapterIds(),
        sources:registry.sources.filter(source => !wanted || source.status === wanted || source.unit === wanted).map(describeSource)});
      break;
    }
    case 'show': {
      const source = readRegistry().sources.find(item => item.id === target);
      if (!source) throw Error('Unknown source: ' + target);
      print(describeSource(source));
      break;
    }
    case 'add':
      print(addSource(registryPath, {id:options.id, name:options.name, unit:options.unit, owner:options.owner, url:options.url, kind:options.kind,
        adapter:options.adapter, intervalMinutes:number(options.interval, '--interval') ?? undefined}, {by:options.by, note:options.note}));
      break;
    case 'status':
      // "allowed" is refused by the registry unless the origin has a complete, reviewed permission record.
      print(setStatus(registryPath, target, rest[1], {by:options.by, note:options.note}));
      break;
    case 'interval':
      print(setSourceInterval(registryPath, target, number(rest[1], 'MINUTES')));
      break;
  }
}

async function run(state) {
  switch (command) {
    case 'stage-kosaf-round': {
      const registry = readRegistry();
      const source = registry.sources.find(source => source.id === 'kosaf-2027-first-round');
      if (!source) throw Error('Reviewed scholarship notice is not registered');
      print(await ingest({state, root, seed:manualCatalog(), config:{...registry,sources:[source]},
        includeDiscovered:false, trigger:'manual-source-review'}));
      break;
    }
    case 'collect': {
      const registry = readRegistry();
      const sources = activeSources(registry).filter(source => !options.source || [source.id,source.kind].includes(options.source));
      if (options.source && !sources.length) throw Error('No active source for requested ID or kind');
      const config = {...registry, sources};
      const collector = new Collector({...registry.defaults, policies:registry.policies, timeoutMs:registry.defaults.timeoutSeconds * 1000});
      const report = await ingest({state, root, seed:manualCatalog(), config, collector, knownSources:registry.sources, includeDiscovered:false});
      print(report);
      if (!report.parsed) process.exitCode = 2;
      break;
    }
    case 'list':
      print(state.proposals.filter(item => options.all || !item.decision).map(item => ({
        id:item.id, programId:item.programId, title:item.fields?.title || item.before?.title,
        kinds:item.kinds, status:item.decision?.status || 'pending', createdAt:item.createdAt,
        ...(item.classification ? {category:item.classification.category, classification:item.classification.confidence} : {}),
        ...(item.policy ? {review:item.policy.level, rule:item.policy.rule} : {}),
        ...(item.validation ? {valid:item.validation.ok} : {})
      })));
      break;
    case 'show': {
      const proposal = findProposal(state);
      const observation = verifyOriginal(state, proposal);
      print({...proposal, observation, originalPath:observation.rawHash && join(root,'originals',observation.rawHash)});
      break;
    }
    case 'approve':
    case 'hold':
    case 'reject': {
      const registry = registryOrNull();
      print(resolveProposal({state, root, seed:manualCatalog(), id, command, by:options.by, note:options.note,
        edit:options.edit ? readJson(options.edit) : null, registry, policy:registry ? loadPolicy() : null, hosts:readHosts()}));
      break;
    }
    // Rollback of a published review: the approval is withdrawn with a reviewer and a reason, and the next
    // publish rebuilds the catalog without it. Nothing is deleted; the decision moves to decisionHistory.
    case 'revoke':
      print(revokeProposal({state, seed:manualCatalog(), id, by:options.by, note:options.note}));
      break;
    case 'publish': {
      // Phase 8: all-or-nothing. A failed publication leaves the three published files exactly as they were.
      const result = publishRelease({state, root, trigger:'manual', by:options.by?.trim() || null});
      if (result.status === 'failed') {
        console.error(result.error + (result.stage === 'publication' ? `\nThe published data was restored to ${result.restoredVersion ?? 'its earlier state'}.` : ''));
        process.exitCode = 1;
        break;
      }
      print({dataVersion:result.dataVersion, reviewed:result.reviewedIds.length, revoked:result.withdrawn.length, programs:result.programs,
        historyRecorded:result.historyRecorded, status:result.status, store:syncAfter('manual', options.by)});
      break;
    }
    case 'verify': {
      const originals = new Set(state.observations.map(item => item.rawHash).filter(Boolean));
      for (const hash of originals) readOriginal(root, hash);
      const reviewed = reviewedChanges(state);
      const catalog = compileCatalog(manualCatalog(),reviewed);
      const published = readJson(catalogPath);
      const publishedVersion = published.dataVersion;
      const releaseMatches = publishedVersion === catalogVersion(published) && publishedVersion === catalog.dataVersion &&
        (!reviewed.changes.length && !existsSync(reviewedPath) || JSON.stringify(readJson(reviewedPath)) === JSON.stringify(reviewed));
      print({runs:state.runs.length, observations:state.observations.length, originals:originals.size,
        reviewed:reviewed.changes.length, candidateVersion:catalog.dataVersion, publishedVersion, releaseMatches});
      if (!releaseMatches) process.exitCode = 2;
      break;
    }
    // ---------------------------------------------------------------- Phase 8
    case 'validate': {
      const registry = registryOrNull(), policy = loadPolicy(), seed = manualCatalog(), hosts = readHosts();
      const targets = id ? [findProposal(state)] : state.proposals.filter(item => !item.decision);
      print(targets.map(proposal => {
        proposal.validation = validateCandidate({state, root, seed, proposal, registry, hosts});
        if (proposal.validation.ok && !proposal.decision) proposal.policy = decide(state, proposal, policy);
        return {id:proposal.id, programId:proposal.programId, title:proposal.fields?.title ?? proposal.before?.title, kinds:proposal.kinds,
          valid:proposal.validation.ok, errors:proposal.validation.errors, warnings:proposal.validation.warnings,
          unknownFields:proposal.validation.unknownFields, ...(proposal.policy ? {review:proposal.policy} : {})};
      }));
      break;
    }
    case 'versions':
      ensureBaseline(state);
      print({published:readJson(catalogPath).dataVersion, versions:versions(state)});
      break;
    case 'rollback':
      print({...rollbackTo({state, root, target:options.to, by:options.by, note:options.note}), store:syncAfter('rollback', options.by)});
      break;
    case 'excluded':
      print(Object.values(state.excluded ?? {}).map(({identity, title, reason, sourceUrl, at}) => ({key:identity, title, reason, sourceUrl, at})));
      break;
    case 'include': {
      // A reviewer overrules the classifier for one notice; the next collection proposes it for review as usual.
      const by = options.by?.trim(), note = options.note?.trim();
      if (!by || !note) throw Error('Including a notice requires --by and --note');
      if (!CATEGORY_IDS.includes(options.category)) throw Error('--category must be one of ' + CATEGORY_IDS.join(', '));
      if (!state.excluded?.[id]) throw Error('This notice is not in the excluded list: ' + id);
      (state.overrides ||= {})[id] = {category:options.category, by, note, at:new Date().toISOString()};
      delete state.excluded[id];
      print(state.overrides[id]);
      break;
    }
    case 'resume':
      print(resume(state, id, {by:options.by, note:options.note}));
      break;
    // Phase 10: the queue by lane. Nothing is decided here.
    case 'triage': {
      const precheck = readPrecheck(root).records;
      const rows = state.proposals.filter(item => !item.decision).map(item => ({id:item.id, title:item.fields?.title ?? item.before?.title, lane:laneOf(item, {precheck:precheck[item.id] ?? null}),
        deadline:item.fields?.deadline ?? null, official:precheck[item.id]?.officialStatus ?? null, eligibility:precheck[item.id]?.eligibility ?? null, suggestion:precheck[item.id]?.suggestion ?? null}));
      const lanes = Object.fromEntries(LANE_ORDER.map(lane => [lane, {label:LANES[lane], count:rows.filter(row => row.lane === lane).length}]));
      if (options.json) print({pending:rows.length, lanes, candidates:rows});
      else console.log([`검토 대기 ${rows.length}건`, ...LANE_ORDER.map(lane => `  ${LANES[lane]}: ${lanes[lane].count}건`), '', ...LANE_ORDER.flatMap(lane => rows.filter(row => row.lane === lane)
        .map(row => `[${LANES[lane]}] ${row.title} · 마감 ${row.deadline ?? '미확인'}${row.official ? ` · 사전 대조: ${row.official}/${row.eligibility}` : ''} · ${row.id}`))].join('\n'));
      break;
    }
    case 'precheck':
      if (id !== 'import' || !rest[0]) throw Error('npm run welfare -- precheck import FILE --by NAME');
      // Evidence for the reviewer, stored beside the archive. No candidate is approved, rejected or changed by it.
      print(importPrecheck(root, state, readJson(rest[0]), {by:options.by}));
      break;
    case 'posts':
      print(Object.values(state.posts ?? {}).map(post => ({key:post.key, postId:post.postId, status:post.status, firstSeenAt:post.firstSeenAt,
        lastSeenAt:post.lastSeenAt, lastChangedAt:post.lastChangedAt, revisions:post.revisions.length, misses:post.misses})));
      break;
    default: throw Error('npm run welfare -- <command>\n  ' + commands);
  }
}

try {
  if (command === 'registry') registryCommand();
  else if (command === 'status') {
    // Read-only and lock-free: it can be asked while a tick is running.
    const report = {...pipelineStatus({state:readState(root), registry:readRegistry(), root}), store:storeStatus()};
    if (options.json) print(report); else console.log(statusText(report));
  } else if (command === 'store') {
    // The catalog store is what the running service reads. sync is idempotent; verify re-checks what is live.
    if (id === 'sync') print(trySyncStore({trigger:'manual', by:options.by?.trim() || null}));
    else if (id === 'verify') {
      const status = storeStatus();
      if (!status.liveVersion) throw Error('The catalog store has no live version; run: npm run welfare -- store sync');
      const read = name => readJson(join(status.root, name, status.liveVersion + '.json'));
      print({liveVersion:status.liveVersion, verified:activate(status.root, read('catalog'), read('changelog')).status === 'unchanged', inSync:status.inSync});
    } else print(storeStatus());
  } else if (command === 'editions') {
    // Phase 11: which published programs are in the public edition (confirmed permission for external use) and which
    // stay internal, with the reason. Read-only unless `sync`, which derives the public store from what is published.
    const publicRoot = publicStoreRoot() ?? resolve('.run/public');
    const synced = id === 'sync' ? trySyncStore({trigger:'manual', by:options.by?.trim() || null, publicRoot}) : null;
    const report = editionReport(readJson('data/catalog.json'), readJson(registryPath).policies ?? {});
    let store = null;
    try { store = existsSync(join(publicRoot, 'current.json')) ? storeStatus({root:publicRoot}) : null; } catch (error) { store = {error:error.message}; }
    const full = {...report, publicStore:{root:publicRoot, liveVersion:store?.liveVersion ?? null, edition:store?.edition ?? null, sourceVersion:store?.sourceVersion ?? null,
      inSync:Boolean(store?.liveVersion) && store.liveVersion === report.publicVersion && store.edition === 'public', ...(store?.error ? {error:store.error} : {})}, ...(synced ? {sync:synced} : {})};
    if (options.json) print(full);
    else console.log([
      `내부 검토용 카탈로그  ${report.internalVersion} · 제도 ${report.programs}개 (승인된 전체 자료)`,
      `공개용 카탈로그      ${report.publicVersion ?? '없음'} · 제도 ${report.public.length}개 (외부 제공 권한이 확인된 자료만)`,
      `공개 저장소          ${full.publicStore.root} · ${full.publicStore.liveVersion ? full.publicStore.liveVersion + (full.publicStore.inSync ? ' (일치)' : ' (다름 — editions sync 필요)') : '아직 만들지 않음'}`,
      '', '공개 대상:', ...report.public.map(item => `  ${item.id} · ${item.title} · ${item.origin}`),
      '', '내부 전용(외부 제공 권한 미확인):', ...report.internalOnly.map(item => `  ${item.id} · ${item.title} · ${item.origin}`),
      '', `제도 간 관계: 공개 ${report.relations.included} · 내부 전용 ${report.relations.withheld}`,
      ...(synced ? ['', '동기화: ' + JSON.stringify(synced.public ?? synced)] : [])].join('\n'));
  } else if (command === 'operator') await operatorCommand();
  else if (command === 'backup') {
    // Phase 10: one file with the archive, the catalog store, the published files and the operator accounts.
    const out = resolve(options.out ?? process.env.STEPNAV_BACKUP_DIR ?? '.run/backups');
    if (id === 'verify') { const check = verifyBackup(rest[0]); print(check); if (!check.ok) process.exitCode = 2; }
    else if (id === 'list') print(listBackups(out));
    else { const made = await createBackup({out, appVersion:appVersion()}); print({...made, verified:verifyBackup(made.path).ok}); }
  } else if (command === 'restore') {
    if (!id) throw Error('npm run welfare -- restore FILE [--force]');
    print(restoreBackup(id, {force:Boolean(options.force)}));
  } else if (command === 'survey') {
    // Re-reads robots.txt of registered origins (one request per origin) and reports what a collector is told today.
    const registry = readRegistry();
    const origins = [...new Set(registry.sources.filter(source => !id || source.id === id).map(source => new URL(source.url).origin))];
    if (!origins.length) throw Error('Unknown source: ' + id);
    if (!id && !options.all && origins.length > 10) throw Error(`This would request robots.txt from ${origins.length} sites; name one source or pass --all`);
    const results = {};
    for (const origin of origins) results[origin] = await surveyRobots(origin);
    print({surveyRecord:surveyPath, note:'읽기 전용 확인입니다. 수집 권한은 바뀌지 않습니다.', results});
  } else if (command === 'tick') {
    const summary = await lockedTick(options.force ? 'manual' : 'schedule');
    print(summary);
    if (summary.status === 'failed' || summary.publication?.status === 'failed') process.exitCode = 2;
  } else if (command === 'schedule') {
    const every = number(options.every, '--every') ?? Math.min(...readRegistry().sources.map(source => source.intervalMinutes), intervalOverride() ?? Infinity);
    const stop = new AbortController();
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => stop.abort());
    console.error(`StepNav scheduler: one tick every ${every} minutes. Only sources marked "allowed" with a confirmed permission are requested. Ctrl+C stops it.`);
    await runScheduler({everyMinutes:every, signal:stop.signal, tick:() => lockedTick('schedule'),
      onResult:result => console.log(JSON.stringify({at:new Date().toISOString(), status:result.status, collected:result.collected?.length ?? 0,
        newCandidates:result.newCandidates ?? 0, reviewRequired:result.reviewRequired ?? 0, publication:result.publication?.status ?? null,
        ...(result.reason ? {reason:result.reason} : {}), ...(result.error ? {error:result.error} : {})}))});
  } else if (command === 'verify') await run(readState(root));
  else await withState(root,run);
}
catch (error) { console.error(error.message); process.exitCode = 1; }
