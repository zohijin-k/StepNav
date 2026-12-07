// Operations report (Phase 8): what ran, what succeeded, what waits for a person and what is published.
// Read-only. It reports what the records say; a source that was never collected is shown as never collected.
import {existsSync} from 'node:fs';
import {catalogPath, reviewedPath} from '../scripts/prepare-data.mjs';
import {publishQueue} from './publisher.mjs';
import {STATUSES, UNITS, activeSources, registrySummary} from './registry.mjs';
import {plan} from './scheduler.mjs';
import {lockHolder, readJson} from './state.mjs';

export function pipelineStatus({state, registry, root, now = new Date().toISOString()}) {
  const schedule = state.schedule ?? {sources:{}};
  const runs = state.runs ?? [];
  const lastRun = runs.at(-1) ?? null;
  const lastSuccess = runs.findLast(run => run.status ? ['success', 'partial'].includes(run.status) : run.parsed > 0) ?? null;
  const lastFailure = runs.findLast(run => run.failures?.length) ?? null;
  const pending = state.proposals.filter(item => !item.decision);
  const publications = state.publications ?? [];
  const lastPublication = publications.findLast(item => item.status === 'published') ?? null;
  const lastFailedPublication = publications.findLast(item => item.status === 'failed') ?? null;
  const catalog = existsSync(catalogPath) ? readJson(catalogPath) : null;
  const queue = publishQueue(state);
  const {due, waiting} = plan(registry, structuredClone(state), now);
  const waitingById = new Map(waiting.map(entry => [entry.id, entry]));
  const lock = lockHolder(root);
  return {
    checkedAt:now,
    registry:registrySummary(registry),
    scheduler:{
      running:lock.locked && lock.alive === true ? {pid:lock.pid, since:lock.since} : null,
      staleLock:lock.locked && lock.alive === false,
      lastTickAt:schedule.lastTickAt ?? null, lastSuccessAt:schedule.lastSuccessAt ?? lastSuccess?.finishedAt ?? null,
      dueNow:due.map(source => source.id), waiting
    },
    runs:{
      // Phase 10: runs moved to the monthly history files still count; the breakdown below covers the runs kept in state.json.
      total:runs.length + (state.retention?.runs ?? 0), archived:state.retention?.runs ?? 0,
      succeeded:runs.filter(run => run.status ? run.status === 'success' : !run.failures?.length).length,
      partial:runs.filter(run => run.status === 'partial' || !run.status && run.failures?.length && run.parsed).length,
      failed:runs.filter(run => run.status === 'failed' || !run.status && run.failures?.length && !run.parsed).length,
      last:lastRun && {id:lastRun.id, trigger:lastRun.trigger ?? 'manual', startedAt:lastRun.startedAt, finishedAt:lastRun.finishedAt,
        status:lastRun.status ?? (lastRun.failures?.length ? (lastRun.parsed ? 'partial' : 'failed') : 'success'),
        sources:lastRun.sources?.length ?? lastRun.observations, parsed:lastRun.parsed, drafts:lastRun.drafts, failures:lastRun.failures?.length ?? 0},
      lastSuccessAt:lastSuccess?.finishedAt ?? null,
      recent:runs.slice(-20).reverse().map(run => ({
        startedAt:run.startedAt, finishedAt:run.finishedAt, trigger:run.trigger ?? 'manual',
        status:run.status ?? (run.failures?.length ? (run.parsed ? 'partial' : 'failed') : 'success'),
        durationMs:Date.parse(run.finishedAt) - Date.parse(run.startedAt), sources:run.sources?.length ?? run.observations,
        candidates:run.drafts, unchanged:run.unchanged ?? 0, failures:run.failures?.length ?? 0
      })),
      lastFailure:lastFailure && {at:lastFailure.finishedAt, failures:lastFailure.failures.map(({sourceUrl, stage, code, message}) => ({sourceUrl, stage, code, message}))}
    },
    sources:registry.sources.map(source => {
      const entry = schedule.sources?.[source.id] ?? {};
      const active = source.status === 'allowed' && source.permission.confirmed;
      const wait = waitingById.get(source.id);
      return {
        id:source.id, name:source.name, unit:UNITS[source.unit], status:source.status, statusLabel:STATUSES[source.status],
        // Stated explicitly so a registered-but-unconfirmed source is never read as "collected".
        collection:active ? (entry.paused ? 'paused' : 'active') : 'not collected — permission unconfirmed or collection stopped',
        waitingReason:wait?.reason ?? null,
        intervalMinutes:source.intervalMinutes, lastAttemptAt:entry.lastAttemptAt ?? null, lastSuccessAt:entry.lastSuccessAt ?? null,
        lastFailureAt:entry.lastFailureAt ?? null, lastError:entry.lastError ?? null, consecutiveFailures:entry.consecutiveFailures ?? 0,
        nextAttemptAt:active ? wait ? wait.nextAttemptAt ?? null : 'next tick' : null, ...(entry.paused ? {paused:entry.paused} : {})
      };
    }),
    review:{
      pending:pending.length,
      critical:pending.filter(item => item.policy?.level === 'critical').length,
      invalid:pending.filter(item => item.validation && !item.validation.ok).length,
      oldestPendingAt:pending.map(item => item.createdAt).sort()[0] ?? null,
      excludedNotices:Object.keys(state.excluded ?? {}).length
    },
    publishing:{
      publishedVersion:catalog?.dataVersion ?? null, catalogUpdatedAt:catalog?.updatedAt ?? null,
      livePrograms:catalog ? catalog.programs.filter(program => !program.retired).length : 0,
      reviewedReleases:existsSync(reviewedPath) ? readJson(reviewedPath).changes.length : 0,
      lastPublishedAt:lastPublication?.at ?? null, lastPublicationTrigger:lastPublication?.trigger ?? null,
      versionsRecorded:publications.filter(item => item.status !== 'failed').length,
      waitingToPublish:queue.add.length + queue.withdraw.length, blocked:queue.blocked.length,
      lastFailure:lastFailedPublication && {at:lastFailedPublication.at, stage:lastFailedPublication.stage, error:lastFailedPublication.error,
        keptVersion:lastFailedPublication.restoredVersion ?? lastFailedPublication.previousVersion ?? null}
    },
    posts:{tracked:Object.keys(state.posts ?? {}).length, discovered:Object.keys(state.discovered ?? {}).length},
    notCollected:registry.sources.filter(source => !activeSources(registry).includes(source)).map(source => source.id)
  };
}

export function statusText(report) {
  const s = report.scheduler, p = report.publishing, r = report.review;
  const lines = [
    `StepNav 데이터 파이프라인 상태 · ${report.checkedAt}`,
    `출처   전체 ${report.registry.total} · 수집 허용 ${report.registry.byStatus.allowed} · 확인 필요 ${report.registry.byStatus['needs-review']} · 수집 중단 ${report.registry.byStatus.suspended} · 실제 수집 대상 ${report.registry.active}`,
    `수집   마지막 실행 ${report.runs.last ? `${report.runs.last.finishedAt} (${report.runs.last.status}, ${report.runs.last.trigger})` : '없음'} · 마지막 성공 ${report.runs.lastSuccessAt ?? '없음'} · 누적 ${report.runs.total}회 (성공 ${report.runs.succeeded}, 일부 실패 ${report.runs.partial}, 실패 ${report.runs.failed})`,
    `예약   ${s.running ? `실행 중 (pid ${s.running.pid})` : '대기'} · 마지막 틱 ${s.lastTickAt ?? '없음'} · 지금 수집할 출처 ${s.dueNow.length}`,
    `검토   대기 ${r.pending}건 (중요 ${r.critical}, 검증 실패 ${r.invalid}) · 학생지원 아님으로 제외 ${r.excludedNotices}건`,
    `발행   버전 ${p.publishedVersion ?? '-'} · 제도 ${p.livePrograms}개 · 마지막 발행 ${p.lastPublishedAt ?? '기록 없음'} · 발행 대기 ${p.waitingToPublish}건${p.lastFailure ? ` · 마지막 발행 실패 ${p.lastFailure.at} (유지된 버전 ${p.lastFailure.keptVersion ?? '-'})` : ''}`,
    `미수집 ${report.notCollected.length}개 출처는 수집 권한 미확인 또는 중단 상태라 요청을 보내지 않았습니다.`
  ];
  return lines.join('\n');
}
