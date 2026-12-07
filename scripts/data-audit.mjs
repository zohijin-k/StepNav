// Operational data audit for a release. It reads local files only and sends no request to any institution.
// It checks what a machine can check (structure, provenance, reproducibility, age); whether an official page
// still says the same thing is a human review step and is reported as such, never assumed.
//   npm run data:audit [-- --strict] [--now 2027-01-10T09:00:00+09:00] [--json report.json] [--checklist recheck.md]
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {assertCatalog} from '../lib/catalog.js';
import {assertChangelog} from '../lib/changelog.js';
import {STALE_AFTER_DAYS, applicationPeriod, sourceFreshness} from '../lib/engine.js';
import {catalogVersion} from './catalog-version.mjs';
import {publishedCatalog} from './prepare-data.mjs';

const read = path => JSON.parse(readFileSync(path, 'utf8'));

export function catalogLinks(catalog) {
  const links = [];
  for (const p of catalog.programs) {
    links.push([p.id, 'source', p.source], [p.id, 'apply', p.apply]);
    for (const step of p.steps) links.push([p.id, `step ${step.id}`, step.url]);
    for (const url of p.welfare?.references ?? []) links.push([p.id, 'reference', url]);
    if (p.retirement?.source) links.push([p.id, 'retirement', p.retirement.source]);
  }
  for (const r of catalog.relations ?? []) links.push([r.id, 'relation', r.source]);
  return links.map(([owner, role, url]) => ({owner, role, url}));
}

export function auditData({catalog, changelog, hosts, policies = {}, reproduced = null, now = new Date(), strict = false, dataset = 'operational'}) {
  const errors = [], warnings = [];
  const fail = (code, message, detail) => errors.push({code, message, ...(detail ? {detail} : {})});
  const warn = (code, message, detail) => (strict && code === 'stale' ? errors : warnings).push({code, message, ...(detail ? {detail} : {})});

  try { assertCatalog(catalog); } catch (error) { fail('contract', `카탈로그 계약 위반: ${error.message}`); return {ok:false, errors, warnings}; }
  if (catalog.dataset !== dataset) fail('dataset', `카탈로그가 ${dataset} 데이터셋에 속하지 않습니다.`);
  if (catalogVersion(catalog) !== catalog.dataVersion) fail('version', '카탈로그 내용과 데이터 버전이 일치하지 않습니다. 직접 수정하지 말고 원본에서 다시 생성하세요.');
  if (reproduced && reproduced !== catalog.dataVersion) fail('reproducible', `원본 자료에서 다시 만든 버전(${reproduced})이 게시본(${catalog.dataVersion})과 다릅니다.`);
  try {
    assertChangelog(changelog);
    if (changelog.entries.at(-1)?.dataVersion !== catalog.dataVersion) fail('history', '변경 이력의 마지막 버전이 게시본과 다릅니다.');
  } catch (error) { fail('history', `변경 이력 형식 오류: ${error.message}`); }

  // Provenance: every link stays on a host a person has reviewed.
  const allowed = new Set(hosts.hosts);
  const links = catalogLinks(catalog);
  const unknownHosts = links.filter(link => !allowed.has(new URL(link.url).hostname));
  if (unknownHosts.length) fail('host', '검토되지 않은 호스트의 링크가 있습니다.', unknownHosts);
  const usedHosts = [...new Set(links.map(link => new URL(link.url).hostname))].sort();

  // Collection permission: only origins with a reviewed policy may be collected. This audit never widens it.
  for (const [origin, policy] of Object.entries(policies)) {
    if (policy.allowPublicCollection && !(policy.reviewedBy && policy.reviewedAt && policy.policyUrl && policy.paths?.length)) {
      fail('policy', `수집을 허용한 출처의 검토 기록이 불완전합니다: ${origin}`);
    }
  }
  const collectable = Object.entries(policies).filter(([, p]) => p.allowPublicCollection).map(([origin]) => origin);
  const withheld = Object.entries(policies).filter(([, p]) => !p.allowPublicCollection).map(([origin, p]) => ({origin, reason:p.reason}));

  // Freshness: only the recorded check dates are compared with today.
  const live = catalog.programs.filter(p => !p.retired);
  const freshness = live.map(p => ({id:p.id, title:p.title, ...sourceFreshness(p.checkedAt, now)}));
  const future = freshness.filter(f => Date.parse(f.checkedAt + 'T00:00:00+09:00') > +now);
  if (future.length) fail('checked-in-future', '자료 확인일이 현재보다 미래입니다.', future.map(f => f.id));
  const stale = freshness.filter(f => f.stale);
  if (stale.length) warn('stale', `확인일로부터 ${STALE_AFTER_DAYS}일이 지난 제도 ${stale.length}건. 공식 안내를 다시 확인한 뒤 갱신하세요.`, stale.map(f => ({id:f.id, checkedAt:f.checkedAt, days:f.days})));
  const catalogAge = sourceFreshness(catalog.updatedAt, now);

  // Periods: what is closed today and what closes within a week (operator attention, not an error).
  const periods = live.filter(p => p.deadline || p.opensAt).map(p => {
    const period = applicationPeriod(p, now);
    const days = period.state === 'open' && period.nextChangeAt ? Math.floor((period.nextChangeAt - now) / 86_400_000) : null;
    return {id:p.id, title:p.title, deadline:p.deadline ?? null, state:period.state, days, closed:period.state === 'closed'};
  });
  const closed = periods.filter(p => p.closed), closingSoon = periods.filter(p => !p.closed && p.days !== null && p.days <= 7);
  if (closed.length) warn('closed', `접수가 끝난 제도 ${closed.length}건이 수록돼 있습니다(화면에는 마감으로 표시). 다음 회차 공지를 확인하세요.`, closed.map(p => ({id:p.id, deadline:p.deadline})));
  if (closingSoon.length) warn('closing-soon', `7일 안에 마감되는 제도 ${closingSoon.length}건.`, closingSoon.map(p => ({id:p.id, deadline:p.deadline, days:p.days})));

  // Unknowns that the screens show as "추가 확인" / "확인 필요". Counted so they are never silently dropped.
  const unknown = {
    programsNeedingReview:live.filter(p => p.reviewNote).length,
    uncertainRuleValues:live.reduce((n, p) => n + p.rules.reduce((m, rule) => m + (rule.uncertain?.length ?? 0), 0), 0),
    pipelineUnknownFields:live.reduce((n, p) => n + Object.values(p.welfare?.fields ?? {}).filter(v => v === 'Unknown').length, 0),
    unconfirmedRelations:(catalog.relations ?? []).filter(r => r.certainty === 'unknown').length
  };

  return {
    ok:errors.length === 0, strict, checkedAt:now.toISOString(),
    catalog:{dataVersion:catalog.dataVersion, dataset:catalog.dataset, updatedAt:catalog.updatedAt, ageDays:catalogAge.days, stale:catalogAge.stale,
      programs:catalog.programs.length, live:live.length, retired:catalog.programs.length - live.length, relations:(catalog.relations ?? []).length},
    staleAfterDays:STALE_AFTER_DAYS,
    freshness:{oldestCheckedAt:freshness.map(f => f.checkedAt).sort()[0] ?? null, stale:stale.length},
    links:{total:links.length, hosts:usedHosts, liveCheck:'not performed — official pages are re-read by a person (docs/DATA_OPERATIONS.md)'},
    collection:{collectable, withheld},
    periods:{closed:closed.length, closingSoon:closingSoon.length},
    unknown, errors, warnings
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {values} = parseArgs({options:{strict:{type:'boolean'}, now:{type:'string'}, json:{type:'string'}, checklist:{type:'string'}}});
  const now = values.now ? new Date(values.now) : new Date();
  if (!Number.isFinite(+now)) throw Error('--now must be an ISO date-time');
  let reproduced = null;
  try { reproduced = publishedCatalog().dataVersion; } catch (error) { reproduced = `error: ${error.message}`; }
  const report = auditData({
    catalog:read('data/catalog.json'), changelog:read('data/catalog-changelog.json'), hosts:read('data/pipeline/link-hosts.json'),
    policies:existsSync('data/pipeline/sources.json') ? read('data/pipeline/sources.json').policies : {}, reproduced, now, strict:Boolean(values.strict)
  });
  if (values.json) writeFileSync(values.json, JSON.stringify(report, null, 2) + '\n');
  // The part a machine cannot do: a person opens each official page and confirms it still says what is recorded.
  if (values.checklist) {
    const catalog = read('data/catalog.json');
    const rows = catalog.programs.filter(p => !p.retired).map(p => {
      const f = sourceFreshness(p.checkedAt, now);
      return `| [ ] | ${p.title} | ${p.checkedAt} (${f.days}일 전${f.stale ? ', 기한 초과' : ''}) | ${p.deadline ?? '상시·일정 확인'} | ${p.source} | ${p.apply === p.source ? '(출처와 같음)' : p.apply} |`;
    });
    writeFileSync(values.checklist, `# 공식 출처 재확인 점검표\n\n생성: ${now.toISOString()} · 데이터 버전 ${catalog.dataVersion} · 재확인 기한 ${STALE_AFTER_DAYS}일\n\n` +
      `사람이 각 공식 페이지를 직접 열어 대상·기간·절차·신청처가 기록과 같은지 확인합니다. 자동으로 열거나 저장하지 않습니다.\n다르면 \`data/research-evidence.json\`을 고치거나 파이프라인 검토로 반영하고, 같으면 확인일만 갱신합니다(docs/DATA_OPERATIONS.md).\n\n` +
      `| 확인 | 제도 | 마지막 확인 | 마감 | 공식 출처 | 공식 신청처 |\n| --- | --- | --- | --- | --- | --- |\n${rows.join('\n')}\n`);
  }
  const c = report.catalog;
  console.log(`Data audit ${report.ok ? 'PASSED' : 'FAILED'} · ${c?.dataVersion ?? '-'} · ${c?.live ?? 0} live programs · updated ${c?.updatedAt ?? '-'} (${c?.ageDays ?? '?'} days ago)`);
  for (const item of report.errors) console.log(`  ERROR  [${item.code}] ${item.message}`);
  for (const item of report.warnings) console.log(`  WARN   [${item.code}] ${item.message}`);
  if (report.ok) console.log(`  links ${report.links.total} on ${report.links.hosts.length} reviewed hosts · unknown items kept visible: ${JSON.stringify(report.unknown)}`);
  if (!report.ok) process.exitCode = 1;
}
