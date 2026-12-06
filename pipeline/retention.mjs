// Retention of the operator archive (Phase 10). An environment that stays on collects every hour, and every run
// record names all the sources that were not requested; left alone, state.json would grow by tens of megabytes a
// year and be rewritten whole on every tick. Compaction moves old run records and the observations nothing refers to
// any more out of state.json into append-only monthly files next to it. Nothing is deleted:
//   <archive>/history/runs-YYYY-MM.jsonl            run records, one per line, as they were
//   <archive>/history/observations-YYYY-MM.jsonl    observations, one per line, as they were
// Candidates, decisions, publications, the schedule and the archived originals are never touched.
import {appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';

export const RETENTION = Object.freeze({keepRuns:300, slack:50, keepObservationDays:30});
const month = value => (/^\d{4}-\d{2}/.exec(String(value ?? ''))?.[0]) ?? 'undated';

/**
 * Compacts in place. Returns {runs, observations} moved (0 when nothing was due). `slack` keeps this from running on
 * every tick: nothing happens until the run list is that much longer than keepRuns.
 */
export function compactState(state, root, {keepRuns = RETENTION.keepRuns, slack = RETENTION.slack, keepObservationDays = RETENTION.keepObservationDays,
  now = new Date().toISOString()} = {}) {
  const runs = state.runs ?? [];
  if (!(keepRuns >= 1) || runs.length <= keepRuns + slack) return {runs:0, observations:0};
  const oldRuns = runs.slice(0, runs.length - keepRuns), keptRuns = runs.slice(-keepRuns);
  const keptRunIds = new Set(keptRuns.map(run => run.id));
  // An observation stays while anything can still ask for it: a candidate (decided or not), the latest state of a
  // source, a post revision, a run that is kept, or simply being recent.
  const referenced = new Set([
    ...state.proposals.map(item => item.observationId),
    ...Object.values(state.sources ?? {}).map(entry => entry?.lastObservationId),
    ...Object.values(state.posts ?? {}).flatMap(post => (post.revisions ?? []).map(revision => revision.observationId)),
    ...Object.values(state.excluded ?? {}).map(entry => entry?.observationId)
  ].filter(Boolean));
  const cutoff = Date.parse(now) - keepObservationDays * 86_400_000;
  const keepObservation = item => referenced.has(item.id) || keptRunIds.has(item.runId) || !(Date.parse(item.collectedAt) < cutoff);
  const oldObservations = state.observations.filter(item => !keepObservation(item));

  const dir = join(root, 'history');
  mkdirSync(dir, {recursive:true, mode:0o700});
  // Written before state.json drops them, so a crash in between can only leave a record in both places.
  const write = (kind, items, dateOf) => {
    const groups = new Map();
    for (const item of items) { const key = month(dateOf(item)); groups.set(key, [...(groups.get(key) ?? []), item]); }
    for (const [key, list] of groups) appendFileSync(join(dir, `${kind}-${key}.jsonl`), list.map(item => JSON.stringify(item)).join('\n') + '\n', {mode:0o600});
  };
  write('runs', oldRuns, run => run.finishedAt ?? run.startedAt);
  write('observations', oldObservations, item => item.collectedAt);

  state.runs = keptRuns;
  if (oldObservations.length) { const gone = new Set(oldObservations.map(item => item.id)); state.observations = state.observations.filter(item => !gone.has(item.id)); }
  const record = state.retention ||= {runs:0, observations:0};
  Object.assign(record, {runs:record.runs + oldRuns.length, observations:record.observations + oldObservations.length, lastCompactedAt:now,
    oldestKeptRunAt:keptRuns[0]?.startedAt ?? null});
  return {runs:oldRuns.length, observations:oldObservations.length};
}

/** What the monthly files hold, for reports: {runs, observations, files}. Reads the files; nothing is changed. */
export function historySummary(root) {
  const dir = join(root, 'history');
  if (!existsSync(dir)) return {runs:0, observations:0, files:[]};
  const files = readdirSync(dir).filter(name => /^(runs|observations)-(\d{4}-\d{2}|undated)\.jsonl$/.test(name)).sort();
  const lines = name => readFileSync(join(dir, name), 'utf8').split('\n').filter(Boolean).length;
  return {
    runs:files.filter(name => name.startsWith('runs-')).reduce((sum, name) => sum + lines(name), 0),
    observations:files.filter(name => name.startsWith('observations-')).reduce((sum, name) => sum + lines(name), 0),
    files
  };
}
