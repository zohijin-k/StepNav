// Source Registry (Phase 8). One file, data/pipeline/sources.json, lists every official source with its owner unit,
// collection type, interval, terms of use and collection status. Only a source whose status is `allowed` AND whose
// origin carries a complete, reviewed permission record may be collected by the scheduler; everything else stays
// registered but inactive. Nothing here sends a request.
import {canonicalUrl, policyCovers} from './collector.mjs';
import {validSelect} from './portal.mjs';
import {readJson, writeJson} from './state.mjs';
import {BRIEFING_ADAPTER, BRIEFING_DETAIL, validBriefingSource} from './korea-briefing.mjs';

export const REGISTRY_SCHEMA_VERSION = 2;
export const registryPath = 'data/pipeline/sources.json';
export const UNITS = Object.freeze({
  headquarters:'본부', college:'단과대', department:'학과', project:'사업단', institute:'부속·지원기관', public:'공공기관'
});
export const STATUSES = Object.freeze({allowed:'수집 허용', 'needs-review':'확인 필요', suspended:'수집 중단'});
// `site` (Phase 9): an official site found in the university's directory whose notice-board address has not been
// confirmed. It is listed so the gap is visible; it has no parser and can never be marked as collectable.
export const KINDS = Object.freeze(['detail', 'listing', 'portal', 'site', 'manual']);
export const ENVIRONMENTS = Object.freeze(['operational', 'fixture', 'staging']);
// Phase 9: what a source is about and how it would be collected. Both are descriptions for the operator; neither
// changes whether a source may be collected.
export const TOPICS = Object.freeze({notice:'공지사항', scholarship:'장학금', counseling:'상담', career:'진로·취업', learning:'학습 지원', life:'생활·복지'});
export const METHODS = Object.freeze({'open-data-file':'공개 데이터(파일)', 'open-api':'공식 API', 'board-html':'웹 게시판', 'page-html':'안내 페이지', rss:'RSS'});
const DEFAULT_METHODS = {detail:'page-html', listing:'board-html', portal:'open-data-file', site:'board-html'};
// A record under this key describes the terms of every university site that has no record of its own. It can only
// withhold: a permission is always recorded for one exact origin.
export const UNIVERSITY_WIDE = 'https://*.jbnu.ac.kr';
export const DEFAULTS = Object.freeze({
  intervalMinutes:60, timeoutSeconds:15, minDelaySeconds:2, retryMinutes:15, maxRetryMinutes:360,
  accessCooldownMinutes:1440, maxRequestsPerRun:30, maxAccessDenials:3
});
// Legacy behaviour of the manual `collect` command; the registry file sets the stricter values used in operation.
export const LEGACY_DELETION = Object.freeze({minMisses:2, minHours:0});
// Phase 10: the order in which sources are worth an operator's attention. 1 is collected today; 2–5 are not collected
// and are ordered by how directly a permission would improve what students are served. A registry entry may set its
// own `priority`; otherwise it follows from what the entry already says. A priority never makes a source collectable.
export const PRIORITIES = Object.freeze({
  1:'수집 중 — 이용허락이 확인된 공개 데이터',
  2:'승낙 요청 1순위 — 게시 중인 제도의 원문 출처',
  3:'승낙 요청 2순위 — 공지 주소가 확인된 출처',
  4:'주소 확인 필요 — 단과대·지원기관 사이트',
  5:'후순위 — 학과 사이트'
});
const NEXT_STEPS = Object.freeze({
  1:'예약 수집을 유지합니다. 수집할 때마다 이용허락 표시·제공기관·형식을 다시 확인하고, 하나라도 바뀌면 멈춥니다.',
  2:'게시 중인 제도의 근거 페이지입니다. 운영 기관에 수집 승낙을 요청할 첫 대상이며, 승낙 증빙을 기록하기 전에는 요청을 보내지 않습니다.',
  3:'공지 주소는 확인됐습니다. 수집 승낙을 받은 뒤에만 수집 대상이 됩니다.',
  4:'공지 게시판 주소를 사람이 확인한 뒤 승낙 요청 대상에 올립니다.',
  5:'단과대·본부 출처의 승낙 범위가 정해진 뒤 검토합니다. 공지 게시판 주소도 확인되지 않았습니다.'
});
export function priorityOf(source) {
  if (Number.isInteger(source.priority)) return source.priority;
  if (source.status === 'allowed' && source.permission?.confirmed) return 1;
  if (source.programIds?.length) return 2;
  if (source.kind !== 'site') return 3;
  return source.unit === 'department' ? 5 : 4;
}
const DEFAULT_ADAPTERS = {detail:'html-detail', listing:'html-listing', portal:'kosaf-portal-csv', site:'unassigned'};
const isId = value => typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
const isText = value => typeof value === 'string' && value.trim().length > 0;
const positive = (value, max) => Number.isFinite(value) && value > 0 && value <= max;

/** True when a person has recorded, for this origin, a complete permission that covers the path. */
export function permissionFor(policies, url) {
  const {origin, hostname} = new URL(url);
  const shared = /(^|\.)jbnu\.ac\.kr$/.test(hostname) ? policies?.[UNIVERSITY_WIDE] : null;
  const policy = policies?.[origin] ?? (shared ? {...shared, allowPublicCollection:false} : undefined);
  const complete = Boolean(policy?.allowPublicCollection === true && isText(policy.reviewedBy) && isText(policy.reviewedAt) &&
    isText(policy.policyUrl) && Array.isArray(policy.paths) && policy.paths.length);
  const covered = complete && policyCovers(policy, url);
  return {origin, policy:policy ?? null, complete, covered, confirmed:complete && covered,
    reason:!policy ? '이 출처의 이용 조건 검토 기록이 없습니다.' : !policy.allowPublicCollection ? (policy.reason || '수집 허용이 기록되지 않았습니다.')
      : !complete ? '수집 허용 기록이 불완전합니다(policyUrl·reviewedBy·reviewedAt·paths).' : !covered ? '허용된 경로 밖의 주소입니다.' : null};
}

const slug = url => {
  const {hostname, pathname, search} = new URL(url);
  return (hostname.replace(/\.(jbnu\.ac\.kr|go\.kr|test)$/, '') + pathname + search).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
};

/**
 * Normalizes the registry file. Files written before Phase 8 (no schemaVersion, no ids or statuses) are read with
 * derived values and are never treated as more permissive than their policy record.
 */
export function loadRegistry(config, {environment = 'operational', urlScope = canonicalUrl} = {}) {
  const errors = [];
  if (!config || typeof config !== 'object' || !Array.isArray(config.sources)) throw Error('Invalid source registry: sources missing');
  if (config.schemaVersion !== undefined && config.schemaVersion !== REGISTRY_SCHEMA_VERSION) throw Error('Unsupported source registry schema');
  const declared = config.environment ?? 'operational';
  if (!ENVIRONMENTS.includes(declared)) throw Error('Invalid source registry environment');
  // Real sources and test fixtures never share a run: each caller states which one it expects.
  if (declared !== environment) throw Error(`This registry is marked "${declared}"; the ${environment} pipeline does not load it`);
  const defaults = {...DEFAULTS, ...(config.defaults ?? {})};
  for (const [key, max] of [['intervalMinutes', 10080], ['timeoutSeconds', 120], ['minDelaySeconds', 600], ['retryMinutes', 1440],
    ['maxRetryMinutes', 10080], ['accessCooldownMinutes', 43200], ['maxRequestsPerRun', 500], ['maxAccessDenials', 20]]) {
    if (!positive(defaults[key], max)) errors.push(`defaults.${key}`);
  }
  if (defaults.intervalMinutes < 5) errors.push('defaults.intervalMinutes must be at least 5 minutes');
  const deletion = {...LEGACY_DELETION, ...(config.deletion ?? {})};
  if (!(Number.isInteger(deletion.minMisses) && deletion.minMisses >= 2 && deletion.minHours >= 0)) errors.push('deletion');
  const policies = config.policies ?? {};
  if (policies[UNIVERSITY_WIDE]?.allowPublicCollection) errors.push(`policies["${UNIVERSITY_WIDE}"] cannot grant a permission; record it for one exact origin`);
  const ids = new Set(), urls = new Set();
  const sources = config.sources.map((raw, index) => {
    let url;
    try { url = urlScope(raw.url); } catch (error) { errors.push(`sources[${index}].url: ${error.message}`); url = String(raw.url); }
    const id = raw.id ?? slug(url);
    const permission = url.startsWith('https://') ? permissionFor(policies, url) : {confirmed:false, reason:'invalid URL'};
    const status = raw.status ?? (permission.confirmed ? 'allowed' : 'needs-review');
    const source = {
      ...raw, id, url, name:raw.name ?? id, unit:raw.unit ?? (new URL(url).hostname.endsWith('.go.kr') ? 'public' : 'headquarters'),
      adapter:raw.adapter ?? DEFAULT_ADAPTERS[raw.kind], status, programIds:raw.programIds ?? [],
      method:raw.method ?? DEFAULT_METHODS[raw.kind], topics:raw.topics ?? [],
      intervalMinutes:raw.intervalMinutes ?? defaults.intervalMinutes, permission
    };
    if (!isId(id) || ids.has(id)) errors.push(`sources[${index}].id`);
    if (urls.has(url)) errors.push(`sources[${index}].url duplicated`);
    ids.add(id); urls.add(url);
    if (!isText(source.name)) errors.push(`${id}.name`);
    if (!Object.hasOwn(UNITS, source.unit)) errors.push(`${id}.unit`);
    if (!KINDS.includes(source.kind) || !isText(source.adapter)) errors.push(`${id}.kind/adapter`);
    if (!Object.hasOwn(STATUSES, status)) errors.push(`${id}.status`);
    if (!positive(source.intervalMinutes, 10080) || source.intervalMinutes < 5) errors.push(`${id}.intervalMinutes`);
    if (!Array.isArray(source.programIds) || source.programIds.some(value => !isText(value))) errors.push(`${id}.programIds`);
    if (raw.priority !== undefined && !Object.hasOwn(PRIORITIES, raw.priority)) errors.push(`${id}.priority`);
    source.priority = priorityOf(source);
    if (!Object.hasOwn(METHODS, source.method)) errors.push(`${id}.method`);
    if (!Array.isArray(source.topics) || source.topics.some(topic => !Object.hasOwn(TOPICS, topic))) errors.push(`${id}.topics`);
    if (raw.select !== undefined && (source.kind !== 'portal' || !validSelect(raw.select))) errors.push(`${id}.select`);
    if (source.adapter === BRIEFING_DETAIL || source.adapter === BRIEFING_ADAPTER &&
        (!['staging','fixture'].includes(declared) || !validBriefingSource(source))) errors.push(`${id}.board`);
    if (raw.dataset !== undefined && (source.kind !== 'portal' || !/^\d{5,10}$/.test(raw.dataset?.id ?? '') || !isText(raw.dataset.publisher) ||
      !url.endsWith(`/data/${raw.dataset.id}/fileData.do`))) errors.push(`${id}.dataset`);
    // The rule of this phase: an unconfirmed permission can never be marked as collectable.
    if (status === 'allowed' && ['site','manual'].includes(source.kind)) errors.push(`${id}: a site without a confirmed board address cannot be collected`);
    if (status === 'allowed' && !permission.confirmed) errors.push(`${id}: status "allowed" without a confirmed collection permission (${permission.reason})`);
    return source;
  });
  if (errors.length) throw Error('Invalid source registry:\n  ' + errors.join('\n  '));
  return {schemaVersion:REGISTRY_SCHEMA_VERSION, environment:declared, defaults, deletion, sources, policies};
}

export const readRegistry = (path = registryPath, options) => loadRegistry(readJson(path), options);
/** Sources the scheduler may request: allowed status and a confirmed permission, both. */
export const activeSources = registry => registry.sources.filter(source => source.status === 'allowed' && source.permission.confirmed);

export function registrySummary(registry) {
  const count = (list, key) => Object.fromEntries(Object.keys(key).map(name => [name, list.filter(item => item === name).length]));
  return {
    environment:registry.environment, total:registry.sources.length, active:activeSources(registry).length,
    byStatus:count(registry.sources.map(source => source.status), STATUSES),
    byUnit:count(registry.sources.map(source => source.unit), UNITS),
    byTopic:Object.fromEntries(Object.keys(TOPICS).map(topic => [topic, registry.sources.filter(source => source.topics.includes(topic)).length])),
    byMethod:count(registry.sources.map(source => source.method), METHODS),
    byPriority:Object.fromEntries(Object.keys(PRIORITIES).map(level => [level, registry.sources.filter(source => source.priority === Number(level)).length])),
    defaultIntervalMinutes:registry.defaults.intervalMinutes
  };
}

export const describeSource = source => ({
  id:source.id, name:source.name, unit:UNITS[source.unit], owner:source.owner ?? null, url:source.url, kind:source.kind, adapter:source.adapter,
  intervalMinutes:source.intervalMinutes, status:source.status, statusLabel:STATUSES[source.status],
  ...(source.credentialEnv ? {credentialEnv:source.credentialEnv, credentialConfigured:Boolean(process.env[source.credentialEnv]?.trim())} : {}),
  permissionConfirmed:source.permission.confirmed, permissionNote:source.permission.confirmed ? null : source.permission.reason,
  terms:source.terms ?? source.permission.policy?.terms ?? null, policyUrl:source.policyUrl ?? source.permission.policy?.policyUrl ?? null,
  priority:source.priority, priorityLabel:PRIORITIES[source.priority], nextStep:NEXT_STEPS[source.priority],
  method:source.method, methodLabel:METHODS[source.method], topics:source.topics.map(topic => TOPICS[topic]),
  // 수집 가능 범위: what may be taken from this source today.
  scope:source.permission.confirmed ? (source.scope ?? source.permission.policy.scope ?? '허용 기록에 적힌 경로의 공개 자료') : '수집하지 않음 — 사람이 열람해 확인한 사실과 링크만 기록',
  ...(source.dataset ? {dataset:source.dataset} : {}), ...(source.select ? {select:source.select} : {}),
  ...(source.statusReason ? {statusReason:source.statusReason} : {}), programIds:source.programIds
});

// ---------------------------------------------------------------- edits (operator commands). Every change is validated before it is written.
function edit(path, change, options) {
  const config = readJson(path);
  change(config);
  loadRegistry(config, options);
  writeJson(path, config);
  return config;
}

export function addSource(path, {id, name, unit, owner, url, kind, adapter, intervalMinutes, topics, method}, {by, note, now = new Date().toISOString(), ...options} = {}) {
  if (!isText(by) || !isText(note)) throw Error('Registry changes require --by and --note');
  let added;
  edit(path, config => {
    // A new source always starts as "확인 필요": it becomes collectable only through setStatus, after the permission record exists.
    added = {id, name, unit, ...(owner ? {owner} : {}), url, kind, adapter:adapter ?? DEFAULT_ADAPTERS[kind], status:'needs-review',
      statusReason:'새로 등록한 출처: 이용 조건과 수집 권한을 확인하기 전입니다.',
      ...(intervalMinutes ? {intervalMinutes} : {}), ...(topics?.length ? {topics} : {}), ...(method ? {method} : {}), programIds:[], history:[{at:now, by, note, status:'needs-review'}]};
    config.sources.push(added);
  }, options);
  return added;
}

export function setStatus(path, id, status, {by, note, now = new Date().toISOString(), ...options} = {}) {
  if (!isText(by) || !isText(note)) throw Error('Registry changes require --by and --note');
  if (!Object.hasOwn(STATUSES, status)) throw Error('Status must be one of ' + Object.keys(STATUSES).join(', '));
  let changed;
  edit(path, config => {
    changed = config.sources.find(source => (source.id ?? slug(source.url)) === id);
    if (!changed) throw Error('Unknown source: ' + id);
    changed.status = status;
    if (status === 'allowed') delete changed.statusReason; else changed.statusReason = note;
    changed.history = [...(changed.history ?? []), {at:now, by, note, status}];
  }, options);
  return changed;
}

export function setInterval(path, id, minutes, options) {
  let changed;
  edit(path, config => {
    changed = config.sources.find(source => (source.id ?? slug(source.url)) === id);
    if (!changed) throw Error('Unknown source: ' + id);
    changed.intervalMinutes = minutes;
  }, options);
  return changed;
}
