// StepNav operator console. Talks only to this console's own API; nothing here is part of the student-facing app.
// Everything shown is built with DOM nodes and textContent, never with markup from data.
// Works in browsers that have <dialog> (Chrome and Edge 98+, Firefox 98+, Safari 15.4+).
'use strict';

const FIELD_LABELS = {title:'제도명', target:'대상', eligibility:'자격', period:'기간', benefit:'지원 내용', documents:'제출 서류', procedure:'절차',
  department:'담당 기관', apply:'신청 방법', opensAt:'시작일', deadline:'마감일'};
const CATEGORY_LABELS = {aid:'장학·생활비', wellness:'마음·건강', learning:'학습·진로', activity:'활동·공모전', academic:'학사·학적', campus:'캠퍼스 생활'};
const TRIGGER_LABELS = {schedule:'예약 수집', manual:'운영자', rollback:'되돌리기', startup:'시작 시 동기화', sync:'동기화', publish:'발행', baseline:'기준 데이터'};
const LEVEL_LABELS = {critical:'중요 변경', standard:'일반 변경', none:'재확인'};
const DECISION_LABELS = {approved:'승인', rejected:'반려', superseded:'대체됨', revoked:'승인 취소', restored:'승인 복원', held:'보류'};
const LANE_TONES = {change:'warn', open:'ok', upcoming:'info', period:'info', closed:''};
const view = {data:null, session:{mode:'token', operator:null}, tab:'overview', filter:{status:'', format:'', unit:'', priority:'', text:''}, lane:'active',
  reviewFilter:{text:'', kind:'', page:0}, runFilter:{trigger:'', provenance:''},
  selected:new Set(), busy:false, timer:null, returnKey:null};
const $ = id => document.getElementById(id);

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (name === 'class') node.className = value;
    else if (name === 'on') for (const [event, handler] of Object.entries(value)) node.addEventListener(event, handler);
    else if (name === 'role' || name.startsWith('aria-') || name.startsWith('data-')) node.setAttribute(name, value === true ? 'true' : value);
    else if (name in node && name !== 'list') node[name] = value;
    else node.setAttribute(name, value === true ? '' : value);
  }
  for (const child of children.flat(3)) if (child !== null && child !== undefined && child !== false) node.append(child instanceof Node ? child : String(child));
  return node;
}
const when = value => {
  if (!value) return '기록 없음';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('ko-KR', {timeZone:'Asia/Seoul', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false});
};
const badge = (text, tone = '') => h('span', {class:'badge ' + tone}, text);
const small = (...text) => h('small', {}, ...text);
function link(url, text = url) {
  if (!url) return '';
  try {
    const address = new URL(url);
    if (address.protocol === 'https:' && !address.username && !address.password) return h('a', {href:address.href, target:'_blank', rel:'noopener noreferrer'}, text);
  } catch { /* A missing or invalid official link is displayed as plain text. */ }
  return '';
}
const empty = text => h('p', {class:'empty'}, text);
const readOnly = () => view.session.mode === 'accounts' && view.session.operator?.role !== 'operator';

// A table that stays a table for assistive technology when narrow screens lay its rows out as cards: the roles are
// explicit, and every cell carries its column name for the card layout.
function table(label, headings, rows) {
  const cell = (content, index) => {
    const td = content instanceof HTMLTableCellElement ? content : h('td', {}, content);
    td.setAttribute('role', 'cell');
    if (headings[index]) td.dataset.label = headings[index];
    if (td.textContent.trim() || td.children.length) {
      const cellContent = h('div', {class:'cell-content'}, [...td.childNodes]);
      td.append(cellContent);
    } else td.replaceChildren();
    return td;
  };
  return h('div', {class:'table-wrap', role:'region', 'aria-label':label},
    h('table', {role:'table', 'aria-label':label},
      h('thead', {role:'rowgroup'}, h('tr', {role:'row'}, headings.map(text => h('th', {role:'columnheader', scope:'col'}, text)))),
      h('tbody', {role:'rowgroup'}, rows.map(cells => h('tr', {role:'row'}, cells.map(cell))))));
}
// A table wider than its area scrolls inside it; it is in the tab order only while it does, so the keyboard can scroll it.
function markScrollAreas() {
  for (const area of document.querySelectorAll('.table-wrap')) {
    if (area.scrollWidth > area.clientWidth + 1) area.tabIndex = 0; else area.removeAttribute('tabindex');
  }
}

// --- sign-in and API ---------------------------------------------------------------------------------------------
function takeToken() {
  const match = location.hash.match(/^#token=([0-9a-f]{64})$/);
  if (match) {
    sessionStorage.setItem('stepnav-admin-token', match[1]);
    // The token leaves the address bar and the history entry as soon as it has been read.
    history.replaceState(null, '', location.pathname);
  }
  return sessionStorage.getItem('stepnav-admin-token');
}
async function api(path, body) {
  const token = view.session.mode === 'token' ? {Authorization:'Bearer ' + (sessionStorage.getItem('stepnav-admin-token') ?? '')} : {};
  const response = await fetch(path, {method:body ? 'POST' : 'GET', cache:'no-store', credentials:'same-origin',
    headers:{...token, ...(body ? {'Content-Type':'application/json'} : {})}, ...(body ? {body:JSON.stringify(body)} : {})});
  const result = await response.json().catch(() => ({}));
  if (response.status === 401 && path !== '/api/session') {
    sessionStorage.removeItem('stepnav-admin-token');
    view.session.operator = null;
    showGate();
    throw Error(result.detail ?? '다시 로그인해 주세요.');
  }
  if (!response.ok) throw Error(result.detail ?? '요청을 처리하지 못했습니다.');
  return result;
}
// Progress and results are announced politely; refusals and failures are announced at once.
function notify(text, bad = false) {
  const [shown, other] = bad ? [$('alert'), $('notice')] : [$('notice'), $('alert')];
  other.hidden = true; other.textContent = '';
  shown.textContent = text;
  shown.hidden = !text;
}
function reviewer() {
  if (view.session.mode === 'accounts') return view.session.operator?.displayName ?? null;
  const name = $('reviewer').value.trim();
  if (!name) { notify('검토자 이름을 먼저 입력해 주세요. 승인·반려·발행 기록에 남습니다.', true); $('reviewer').focus(); return null; }
  sessionStorage.setItem('stepnav-admin-reviewer', name);
  return name;
}
// After the view is rebuilt, focus goes back to the control the operator was on (or to the panel when it is gone).
function restoreFocus(key) {
  if (!key) return;
  const target = document.getElementById(key) ?? document.querySelector(`[data-key="${CSS.escape(key)}"]`);
  if (target && !target.disabled && !target.hidden) target.focus(); else $('panel').focus();
}
async function act(label, work) {
  if (view.busy) return;
  view.busy = true;
  const key = view.returnKey;
  notify(label + ' 중입니다…');
  try { const text = await work(); await load(true); notify(text ?? label + ' 완료'); }
  catch (error) { notify(error.message, true); }
  finally { view.busy = false; restoreFocus(key); }
}

const PROVENANCE = {live:'실수집', replay:'보관 응답 재생', fixture:'합성 검증', mixed:'재생 · 합성 혼합', unrecorded:'실행 자료 미기록'};
const FAILURE_CODES = {http:'HTTP 응답', access:'접근 제한', policy:'수집 정책', robots:'robots.txt', parse:'형식 검증', mapping:'항목 대조',
  collection:'수집 오류', timeout:'시간 초과', network:'네트워크', credentials:'인증 확인', size:'응답 크기', type:'응답 형식',
  redirect:'이동 응답', limit:'요청 제한', budget:'요청 한도', protocol:'통신 형식', 'rate-limit':'요청 빈도 제한'};
const provenance = kind => badge(PROVENANCE[kind] ?? PROVENANCE.unrecorded, kind === 'live' ? 'ok' : kind === 'unrecorded' ? '' : 'info');
const count = value => Number.isFinite(value) ? value.toLocaleString('ko-KR') : '—';
const metrics = values => h('dl', {class:'metrics'}, values.map(([label, value, note]) =>
  h('div', {}, h('dt', {}, label), h('dd', {}, value), note ? small(note) : null)));
const heading = (title, description, action) => h('header', {class:'section-head'},
  h('div', {}, h('h2', {}, title), description ? h('p', {class:'meta'}, description) : null), action);
const version = value => value ? h('code', {class:'version'}, value) : '기록 없음';
const selectFilter = (label, key, value, options, update) => h('select', {'aria-label':label, 'data-key':key,
  on:{change:event => update(event.target.value)}},
  h('option', {value:''}, label + ' 전체'), options.map(([id, name]) => h('option', {value:id, selected:value === id}, name)));
const gotoTab = (name, text) => h('button', {type:'button', class:'quiet', on:{click:() => selectTab($('tab-' + name), true)}}, text);
const environmentLabel = data => ({staging:'격리 스테이징', fixture:'합성 검증'})[data.status.registry.environment] ?? '운영 환경';

function renderSummary(data) {
  const {status, store, stale} = data;
  const staging = status.registry.environment === 'staging';
  $('summary').replaceChildren(
    badge(environmentLabel(data), 'info'),
    h('span', {}, '카탈로그 ', version(status.publishing.publishedVersion)),
    h('span', {}, '시각 기준 한국 (KST)'));
  $('count-review').textContent = count(status.review.pending);
  $('count-review').setAttribute('aria-label', `검토 대기 ${count(status.review.pending)}건`);
  const issues = stale.programs.length + stale.overdueSources.length + stale.pausedSources.length +
    (!staging && (store.error || !store.inSync) ? 1 : 0);
  $('count-health').textContent = count(issues);
  $('count-health').setAttribute('aria-label', `확인할 항목 ${count(issues)}건`);
}

const scheduleActive = source => source.collection === 'active' && !['operator-disabled','credentials-required'].includes(source.waitingReason);
function nextSchedule(sources, ops, checkedAt) {
  if (!ops?.schedulerEnabled) return '예약 수집 꺼짐';
  const eligible = sources.filter(scheduleActive);
  if (eligible.some(source => source.nextAttemptAt === 'next tick')) return '다음 예약 확인 때';
  const next = eligible.map(source => source.nextAttemptAt).filter(Boolean).sort()[0];
  if (!next) return '예약 대상 없음';
  return Date.parse(next) <= Date.parse(checkedAt) ? '다음 예약 확인 때' : when(next);
}
function failureLabel(item) {
  return [FAILURE_CODES[item.code] ?? '수집 오류', item.status].filter(Boolean).join(' ');
}
const resultLabel = outcome => ({ok:'성공', failed:'실패', 'not-found':'찾을 수 없음', 'needs-mapping':'항목 확인 필요'})[outcome] ?? '기록 없음';

function renderOverview(data) {
  const {status, sources, ops, collection, failures, history} = data;
  const active = sources.filter(scheduleActive).length;
  const stopped = sources.filter(item => item.paused || item.status === 'suspended' || item.waitingReason === 'operator-disabled').length;
  const waiting = sources.length - active - stopped;
  const last = collection.lastSuccess;
  const publication = history.publications.find(item => item.status === 'published' && !['baseline','rollback'].includes(item.trigger));
  const rollback = history.publications.find(item => item.trigger === 'rollback');
  return [
    heading('운영 현황', '등록된 출처와 카탈로그의 최신 기록입니다.'),
    metrics([
      ['현재 카탈로그', version(status.publishing.publishedVersion), status.registry.environment === 'staging'
        ? '격리된 로컬 미리보기' : data.store.inSync ? '서비스 반영 완료' : '서비스 반영 상태 점검 필요'],
      ['수집 출처', `활성 ${active} · 중단 ${stopped}`, `수집 조건 확인 대기 ${waiting}곳`],
      ['마지막 수집 성공', when(last?.at), last ? PROVENANCE[last.provenance] : null],
      ['다음 수집 가능 시각', nextSchedule(sources, ops, status.checkedAt), ops?.schedulerEnabled ? '다음 예약 확인에서 실행' : null],
      ['정책 검토 대기', `${count(status.review.pending)}건`, `검토 후 발행 대기 ${count(status.publishing.waitingToPublish)}건`]
    ]),
    h('div', {class:'overview-grid'},
      h('section', {}, heading('최근 수집 실패', '', gotoTab('health', '오류 확인')),
        failures.length ? table('최근 수집 실패', ['시각 · 실행 자료', '출처 · 결과'], failures.slice(0, 3).map(item => [
          [when(item.at), small(PROVENANCE[item.provenance])], [item.name, small(failureLabel(item))]])) : empty('기록된 수집 실패가 없습니다.')),
      h('section', {}, heading('최근 발행과 롤백', '', gotoTab('release', '발행 이력')),
        table('최근 발행과 롤백', ['구분', '시각', '카탈로그'], [
          ['발행', when(publication?.at), version(publication?.dataVersion)],
          ['롤백', when(rollback?.at), version(rollback?.dataVersion)]
        ])))
  ];
}

function sourceState(source) {
  if (source.paused) return ['자동 중단','bad'];
  if (source.status === 'suspended' || source.waitingReason === 'operator-disabled') return ['수집 중단','bad'];
  if (source.waitingReason === 'credentials-required') return ['인증 대기','warn'];
  return scheduleActive(source) ? ['활성','ok'] : ['수집 권한 확인 필요','warn'];
}
function robotsText(robots) {
  if (!robots) return 'robots.txt 조사 기록 없음';
  if (robots.allowsCollector === true) return 'robots.txt 허용';
  if (robots.allowsCollector === false) return 'robots.txt 금지';
  return robots.status === 404 ? 'robots.txt 없음' : 'robots.txt 확인 불가';
}
function renderSources(data) {
  const {filter} = view, units = [...new Set(data.sources.map(source => source.unit))];
  const formats = [...new Set(data.sources.map(source => source.format).filter(Boolean))];
  const priorities = [...new Set(data.sources.map(source => source.priority))].sort().map(value => [String(value), value + '순위']);
  const body = h('div');
  const renderRows = () => {
    const needle = filter.text.trim().toLowerCase();
    const rows = data.sources.filter(source => (!filter.status || source.status === filter.status) && (!filter.unit || source.unit === filter.unit)
      && (!filter.priority || String(source.priority) === filter.priority) && (!filter.format || source.format === filter.format)
      && (!needle || [source.name, source.owner, source.url, source.id].some(value => String(value).toLowerCase().includes(needle))))
      .sort((a, b) => a.priority - b.priority);
    body.replaceChildren(h('p', {class:'meta result-count', role:'status'}, `전체 ${count(data.sources.length)}곳 중 ${count(rows.length)}곳 표시`),
      rows.length ? table('출처별 수집 상태', ['출처 · 제공 기관', '수집 방식', '상태 · 주기', '이용허락', '마지막 실행 결과', '다음 수집 가능', '근거'], rows.map(source => {
        const result = source.lastResult;
        const latest = source.lastAttemptAt ?? result?.at;
        const failed = source.lastError || result?.outcome && result.outcome !== 'ok';
        const next = scheduleActive(source) && source.nextAttemptAt && source.nextAttemptAt !== 'next tick' ? when(source.nextAttemptAt)
          : scheduleActive(source) && data.ops?.schedulerEnabled ? '다음 예약 확인' : '—';
        return [
          [h('strong', {}, source.name), small(source.dataset?.publisher ?? source.owner ?? source.unit), link(source.url, '공식 출처')],
          [badge(source.format ?? source.methodLabel, 'info'), small(source.format ? source.methodLabel : null)],
          [badge(...sourceState(source)), small(`설정 ${source.intervalMinutes}분`), source.paused && !readOnly()
            ? h('button', {type:'button', class:'small', 'data-key':'resume:' + source.id, 'aria-label':`${source.name} 수집 재개`, on:{click:() => resumeSource(source)}}, '재개') : null],
          [badge(source.permissionConfirmed ? '수집 허용' : '수집 미확인', source.permissionConfirmed ? 'ok' : 'warn'),
            small(`외부 제공 ${source.rights.confirmed ? '확인' : '미확인'}`)],
          [result || latest ? badge(failed ? resultLabel(result?.outcome === 'ok' ? 'failed' : result?.outcome ?? 'failed') : result?.change === 'unchanged' ? '변경 없음' : resultLabel(result?.outcome), failed ? 'bad' : 'ok') : '수집 기록 없음',
            latest ? small(when(latest)) : null, result ? small(PROVENANCE[result.provenance]) : null,
            failed && source.lastSuccessAt ? small('마지막 성공 ' + when(source.lastSuccessAt)) : null,
            source.lastError?.retryAt ? small('제공자 재시도 허용 ' + when(source.lastError.retryAt)) : null],
          [next, !data.ops?.schedulerEnabled && scheduleActive(source) ? small('예약 꺼짐') : null],
          h('button', {type:'button', class:'small', 'aria-label':source.name + ' 수집 근거', 'data-key':'source:' + source.id, on:{click:() => openSource(source)}}, '상세')
        ];
      })) : empty('조건에 맞는 출처가 없습니다.'));
    markScrollAreas();
  };
  const select = (key, label, options) => selectFilter(label, 'filter:' + key, filter[key], options, value => { filter[key] = value; renderRows(); });
  const search = h('input', {type:'text', value:filter.text, placeholder:'출처 이름·기관·주소 검색', 'aria-label':'출처 검색',
    'data-key':'filter:text', on:{input:event => { filter.text = event.target.value; renderRows(); }}});
  renderRows();
  const survey = data.survey;
  return [
    heading('출처 관리', '수집 허용과 외부 제공 이용허락을 각각 확인합니다.', readOnly() ? null
      : h('button', {id:'collect', type:'button', on:{click:collectNow}}, '지금 수집')),
    h('div', {class:'tools'}, select('status', '등록 상태', [['allowed', '수집 허용'], ['needs-review', '확인 필요'], ['suspended', '수집 중단']]),
      select('format', '수집 방식', formats.map(format => [format, format])), select('unit', '기관 구분', units.map(unit => [unit, unit])),
      select('priority', '우선순위', priorities), search),
    body,
    survey ? h('details', {class:'disclosure'},
      h('summary', {}, `공식 출처 조사 · ${survey.surveyedAt}`),
      table('조사한 공공데이터', ['공공데이터', '제공 기관', '형식', '이용허락', '연동 여부', '판단 근거'], survey.datasets.map(item => [
        [item.name, small(item.id)], item.publisher ?? '', item.format ?? '', item.license ?? '', badge(item.decision === 'connected' ? '연동' : '연동 안 함', item.decision === 'connected' ? 'ok' : ''), small(item.note ?? '')]))) : null
  ];
}
function openSource(source) {
  openDialog(source.name, [
    h('p', {class:'meta'}, source.dataset?.publisher ?? source.owner ?? source.unit, ' · ', link(source.url, '공식 출처 열기')),
    metrics([['수집 방법', source.format ?? source.methodLabel], ['수집 상태', badge(...sourceState(source))],
      ['설정 주기', `${source.intervalMinutes}분`]]),
    h('h3', {}, '수집 근거'),
    h('p', {class:'meta'}, source.permissionNote ?? source.scope),
    h('p', {class:'meta'}, source.terms ?? '', ' ', link(source.policyUrl, '이용 조건')),
    h('p', {class:'meta'}, source.crawl?.robotsStatus === 200 ? 'robots.txt 허용' : robotsText(source.robots)),
    h('h3', {}, '외부 제공 이용허락'),
    h('p', {class:'meta'}, source.rights.basis ?? source.rights.reason),
    h('p', {class:'meta'}, source.rights.publicationPending ? '운영 공개 승인 대기' : ''),
    source.dataset?.coverage ? h('p', {class:'meta'}, source.dataset.coverage) : null,
    source.dataset?.limits ? h('p', {class:'meta'}, source.dataset.limits) : null,
    h('h3', {}, '우선순위와 다음 조치'),
    h('p', {class:'meta'}, `${source.priority}순위 · ${source.priorityLabel}`),
    h('p', {class:'meta'}, source.nextStep)
  ], []);
}

function resumeSource(source) {
  const by = reviewer();
  if (!by) return;
  openDialog(`수집 재개 — ${source.name}`, [h('p', {class:'meta'}, '연속 실패로 중단된 출처입니다. 원인을 확인한 뒤 재개해 주세요.'), noteField('확인한 내용')], [
    ['재개', 'primary', note => act('수집 재개', async () => { await api(`/api/sources/${source.id}/resume`, {by, note}); return `${source.name} 수집을 재개했습니다.`; })]]);
}

// --- 2. review queue ---------------------------------------------------------------------------------------------
const REVIEW_FILTERS = [
  ['new','신규 정책', item => item.kinds.includes('new')],
  ['changed','기존 정책 변경', item => item.kinds.some(kind => ['changed','deleted','reopened'].includes(kind))],
  ['duplicates','중복 가능성', item => item.duplicateCount > 0],
  ['verify','정보 확인 필요', item => item.valid !== true || item.warnings.length || item.hold || item.lane === 'period'],
  ['closed','마감 정책', item => item.lane === 'closed'],
  ['rights','이용허락 미확인', item => !item.rights.confirmed]
];
const REVIEW_PAGE_SIZE = 25;

function renderReview(data) {
  const pending = data.review.pending, {labels, counts} = data.review.lanes, precheck = data.review.precheck;
  const filter = view.reviewFilter;
  const ids = new Set(pending.map(item => item.id));
  for (const id of view.selected) if (!ids.has(id)) view.selected.delete(id);
  const seen = new Map(), names = new Map();
  for (const item of pending) {
    const occurrence = (seen.get(item.title) ?? 0) + 1;
    seen.set(item.title, occurrence);
    names.set(item.id, occurrence > 1 ? `${item.title} (${occurrence})` : item.title);
  }
  const rejectButton = h('button', {type:'button', class:'danger', id:'reject-selected', disabled:!view.selected.size, on:{click:rejectSelected}},
    `선택 반려 (${view.selected.size})`);
  const toggle = (id, input) => {
    if (input.checked && view.selected.size >= 200) {
      input.checked = false;
      notify('한 번에 반려할 수 있는 후보는 200건입니다.', true);
      return;
    }
    if (input.checked) view.selected.add(id); else view.selected.delete(id);
    rejectButton.disabled = !view.selected.size;
    rejectButton.textContent = `선택 반려 (${view.selected.size})`;
  };
  const active = pending.filter(item => item.lane !== 'closed').length;
  const choices = [['active', `마감 제외 ${count(active)}`], ...Object.keys(labels).map(lane => [lane, `${labels[lane]} ${count(counts[lane])}`]),
    ['all', `전체 ${count(pending.length)}`]];
  const body = h('div');
  const laneControl = h('select', {'aria-label':'검토 분류', 'data-key':'review:lane',
    on:{change:event => { view.lane = event.target.value; changeFilters(); }}},
    choices.map(([value, name]) => h('option', {value, selected:value === view.lane}, name)));
  function changeFilters() { filter.page = 0; renderRows(); }
  function renderRows() {
    const condition = REVIEW_FILTERS.find(([key]) => key === filter.kind)?.[2];
    const needle = filter.text.trim().toLowerCase();
    const rows = pending.filter(item => {
      const matchesLane = filter.kind === 'closed' && view.lane === 'active' || view.lane === 'all' ||
        (view.lane === 'active' ? item.lane !== 'closed' : item.lane === view.lane);
      return matchesLane && (!condition || condition(item)) &&
        (!needle || [item.title, item.department, item.sourceUrl].some(value => value?.toLowerCase().includes(needle)));
    });
    const pages = Math.max(1, Math.ceil(rows.length / REVIEW_PAGE_SIZE));
    filter.page = Math.min(filter.page, pages - 1);
    const start = filter.page * REVIEW_PAGE_SIZE;
    const page = rows.slice(start, start + REVIEW_PAGE_SIZE);
    const go = (delta, key) => {
      filter.page += delta;
      renderRows();
      const target = $(key);
      (target.disabled ? $('review-results') : target).focus();
      $('review-results').scrollIntoView({block:'nearest'});
    };
    body.replaceChildren(
      h('p', {id:'review-results', tabIndex:-1, class:'meta result-count', role:'status'}, rows.length
        ? `${count(start + 1)}–${count(start + page.length)} / ${count(rows.length)}건 · 전체 대기 ${count(pending.length)}건`
        : `조건에 맞는 후보 0건 · 전체 대기 ${count(pending.length)}건`),
      page.length ? table('검토 목록', ['선택', '후보 · 공식 출처', '분류 · 변경', '마감', '확인 근거', '검증 · 검토 사유', '검토'], page.map(item => [
        readOnly() ? '' : h('label', {class:'check'}, h('input', {type:'checkbox', checked:view.selected.has(item.id), 'data-key':'select:' + item.id,
          'aria-label':`${names.get(item.id)} 선택`, on:{change:event => toggle(item.id, event.target)}})),
        [h('strong', {}, item.title), small(item.department ?? ''), item.sourceUrl ? link(item.sourceUrl, item.format ? `${item.format} 원문` : '공식 원문') : null],
        [item.hold && badge('보류','warn'), badge(labels[item.lane] ?? item.lane, LANE_TONES[item.lane]), item.kindLabels.map(label => badge(label, label === '신규' ? 'info' : '')),
          item.duplicateCount ? badge(`중복 가능 ${item.duplicateCount}`, 'warn') : null,
          item.changedFields.length ? small(item.changedFields.map(field => FIELD_LABELS[field] ?? field).join(', ')) : null],
        [item.deadline && item.deadline !== 'Unknown' ? item.deadline : '미확인', small('수집 ' + when(item.collectedAt))],
        [badge(item.rights.confirmed ? '이용허락 확인' : '이용허락 미확인', item.rights.confirmed ? 'ok' : 'warn'),
          item.precheck ? small([item.precheck.officialStatusLabel, item.precheck.eligibilityLabel, item.precheck.suggestionLabel].filter(Boolean).join(' · ')) : null,
          item.precheck?.discrepancies ? small(`수집값과 다른 점 ${item.precheck.discrepancies}건`) : null],
        [item.valid === null ? badge('검증 전') : item.valid ? badge('검증 통과','ok') : badge(`보완 필요 ${item.errors.length}`,'bad'),
          item.review ? small(item.review.reason ?? LEVEL_LABELS[item.review.level] ?? item.review.rule) : null,
          item.warnings.length ? small(`주의 ${item.warnings.length}건`) : null],
        h('button', {type:'button', class:'small primary', 'data-key':'review:' + item.id, 'aria-label':`${names.get(item.id)} 검토`,
          on:{click:event => openCandidate(item.id, event.currentTarget)}}, readOnly() ? '보기' : '검토')
      ])) : empty(pending.length ? '검색어와 분류를 조정해 주세요.' : '대기 중인 후보가 없습니다.'),
      ...(pages > 1 ? [h('nav', {class:'pagination', 'aria-label':'검토 목록 페이지'},
        h('button', {id:'review-prev', type:'button', disabled:filter.page === 0, on:{click:() => go(-1,'review-prev')}}, '이전'),
        h('span', {}, `${filter.page + 1} / ${pages} 페이지`),
        h('button', {id:'review-next', type:'button', disabled:filter.page === pages - 1, on:{click:() => go(1,'review-next')}}, '다음'))] : []));
    markScrollAreas();
  }
  renderRows();
  return [
    heading('정책 검토', '공식 근거를 읽고 정규화된 값과 비교해 후보별로 검토합니다.'),
    h('div', {class:'tools review-tools'},
      h('input', {type:'text', value:filter.text, placeholder:'정책명·기관·출처 검색', 'aria-label':'정책 후보 검색', 'data-key':'review:text',
        on:{input:event => { filter.text = event.target.value; changeFilters(); }}}),
      laneControl, selectFilter('검토 유형', 'review:kind', filter.kind, REVIEW_FILTERS, value => { filter.kind = value; changeFilters(); }),
      h('span', {class:'grow'}), readOnly() ? null : rejectButton,
      readOnly() ? null : h('button', {type:'button', id:'revalidate', on:{click:() => { view.returnKey = 'revalidate';
        act('다시 검증', async () => { const result = await api('/api/revalidate', {}); return `검증 통과 ${result.valid}건 · 보완 필요 ${result.invalid}건`; }); }}}, '다시 검증')),
    precheck ? h('p', {class:'meta'}, `공식 자료 사전 대조 ${precheck.checkedAt} 기준 ${precheck.records}건`) : null,
    body,
    data.review.excluded.length ? h('details', {class:'disclosure'}, h('summary', {}, '제외된 공지'),
      table('제외된 공지', ['제목', '제외 사유', '출처', '시각'], data.review.excluded.map(item => [
        item.title ?? '', small(item.reason ?? ''), link(item.sourceUrl, '공식 출처'), when(item.at)]))) : null
  ];
}
function noteField(label) { return h('label', {class:'field'}, h('span', {}, label + ' (필수)'), h('textarea', {id:'dialog-note', maxLength:500, required:true})); }
function openDialog(title, content, actions) {
  const form = $('dialog-form'), dialog = $('dialog');
  const opener = document.activeElement;
  view.returnKey = opener?.dataset?.key ?? (opener?.id || null);
  const problem = h('p', {class:'problems', role:'alert', hidden:true});
  form.replaceChildren(h('h2', {id:'dialog-title', tabIndex:-1}, title), ...content.flat().filter(Boolean), problem, h('div', {class:'dialog-actions'},
    h('button', {type:'button', class:'quiet', on:{click:() => dialog.close()}}, '닫기'),
    actions.map(([label, tone, run, needsNote = true]) => h('button', {type:'button', class:tone, on:{click:() => {
      const note = $('dialog-note')?.value.trim() ?? '';
      if (needsNote && !note) { problem.textContent = '메모를 입력해 주세요. 결정 기록에 남습니다.'; problem.hidden = false; $('dialog-note')?.focus(); return; }
      dialog.close();
      run(note);
    }}}, label))));
  if (!dialog.open) dialog.showModal();
  // Reading starts at the title, not at the first button far below a long comparison.
  $('dialog-title').focus();
  dialog.scrollTop = 0;
  markScrollAreas();
}
function precheckSection(record, brief) {
  if (!record) return h('p', {class:'meta'}, '이 후보에는 공식 자료 사전 대조 기록이 없습니다.');
  const window = record.officialWindow;
  return h('section', {class:'precheck', 'aria-labelledby':'precheck-title'},
    h('h3', {id:'precheck-title'}, '공식 자료 사전 대조 — 검토 근거이며 결정이 아닙니다'),
    h('p', {}, badge(brief.officialStatusLabel, record.officialStatus === 'open' ? 'ok' : record.officialStatus === 'closed' ? '' : 'warn'), ' ',
      badge(brief.eligibilityLabel, record.eligibility === 'yes' ? 'ok' : record.eligibility === 'no' ? 'bad' : 'warn'), ' ', badge(record.verification === 'verified' ? '공식 자료로 확인' : '일부만 확인', record.verification === 'verified' ? 'ok' : 'warn')),
    window ? h('p', {class:'meta'}, `공식 기간: ${window.label}${window.from || window.to ? ` (${window.from ?? '?'} ~ ${window.to ?? '?'})` : ''}`) : null,
    record.next ? h('p', {class:'meta'}, '다음 일정: ' + record.next) : null,
    record.officialTarget ? h('p', {class:'meta'}, '공식 지원 대상: ' + record.officialTarget) : null,
    record.eligibilityNote ? h('p', {class:'meta'}, '전북대 학부생 해당 여부: ' + record.eligibilityNote) : null,
    record.discrepancies.length ? [h('p', {}, '수집값과 공식 자료가 다른 점'), h('ul', {}, record.discrepancies.map(text => h('li', {}, text)))] : h('p', {class:'meta'}, '수집값과 공식 자료가 다른 점은 찾지 못했습니다.'),
    brief.suggestionLabel ? h('p', {}, h('strong', {}, '사전 대조 의견: '), brief.suggestionLabel, record.suggestionNote ? ' — ' + record.suggestionNote : '') : null,
    h('p', {}, '근거로 읽은 공식 자료'),
    h('div', {class:'evidence'}, record.evidence.map(item => h('blockquote', {}, `“${item.quote}”`, h('br'), link(item.url, '공식 원문'), ` · 확인 ${item.fetchedAt}`))));
}
function originalComparison(item) {
  if (!Object.keys(item.original ?? {}).length) return h('p', {class:'meta'}, '공식 출처 링크에서 원문을 확인할 수 있습니다.');
  const policy = item.details.policy;
  const mappings = [
    ['plcyNo','공식 정책 ID', policy.sourceId],
    ['aplyPrdSeCd','접수 유형', policy.applicationStatus],
    ['aplyYmd','신청 기간', item.fields?.period],
    ['zipCd','적용 지역', policy.residence],
    ['jobCd','취업 조건', policy.employment]
  ];
  return table('원본 응답과 정규화 비교', ['항목', '원본 필드 · 코드', '정규화 값'], mappings
    .filter(([key]) => item.original[key])
    .map(([key, label, normalized]) => [label, [h('code', {}, key), small(item.original[key])],
      (Array.isArray(normalized) ? normalized.join(', ') : normalized) || '미확인']));
}
async function openCandidate(id, opener) {
  let item;
  try { item = await api('/api/candidates/' + id); } catch (error) { return notify(error.message, true); }
  if (view.tab !== 'review' || !opener?.isConnected) return;
  opener.focus();
  const keys = [...new Set([...Object.keys(FIELD_LABELS), ...Object.keys(item.fields ?? {}), ...Object.keys(item.before ?? {})])].filter(key => item.fields?.[key] !== undefined || item.before?.[key] !== undefined);
  const value = (text, side) => h('span', {}, h('span', {class:'side'}, side + ' '), text === undefined || text === null ? h('span', {class:'unknown'}, '—')
    : h('span', {class:text === 'Unknown' ? 'unknown' : ''}, text === 'Unknown' ? '확인되지 않음 (Unknown)' : String(text)));
  const policy = item.details?.policy;
  const oldPolicy = item.beforeDetails?.policy;
  const policyFields = {sourceId:'정책 ID', version:'자료 버전', scope:'정책 범위', serviceArea:'지역 코드', residence:'거주 조건',
    age:'연령', enrollment:'학적', employment:'취업 상태', income:'소득', housing:'주거', overlap:'중복 수혜', operator:'운영기관'};
  const displayPolicy = data => data?.min !== undefined ? `${data.min}~${data.max}세` : Array.isArray(data) ? data.join(', ') : data;
  const category = h('select', {id:'dialog-category'}, h('option', {value:''}, item.category ? `분류 결과 유지 — ${CATEGORY_LABELS[item.category] ?? item.category}` : '분야 선택'),
    view.data.categories.map(key => h('option', {value:key}, CATEGORY_LABELS[key] ?? key)));
  const scope = h('select', {id:'dialog-scope'}, h('option', {value:''}, '적용 범위 선택'),
    h('option', {value:'regional'}, '전북 청년에게 적용되는 지역 정책'), h('option', {value:'national'}, '전국 정책'));
  const decide = command => note => {
    const by = reviewer();
    if (!by) return;
    const [verb, message] = {approve:['승인','승인본 발행 대기'], reject:['반려','검토를 종료했습니다.'],
      hold:['보류','검토 메모를 기록했습니다.']}[command];
    act(verb, async () => {
      await api(`/api/candidates/${id}/decision`, {command, by, note, ...(command === 'approve' && category.value ? {category:category.value} : {}),
        ...(command === 'approve' && scope.value ? {scope:scope.value} : {})});
      return `“${item.title}” ${verb} · ${message}`;
    });
  };
  const lane = view.data.review.lanes.labels[item.lane];
  openDialog(item.title, [
    h('p', {class:'meta'}, lane ? badge(lane, LANE_TONES[item.lane]) : null, ' ', item.kindLabels.join(' · '),
      item.format ?? item.methodLabel ? ` · ${item.format ?? item.methodLabel}` : '', ' · 수집 ', when(item.collectedAt), ' · ', link(item.sourceUrl, '공식 출처'), ' ', provenance(item.provenance)),
    metrics([
      ['데이터 이용허락', badge(item.rights.confirmed ? '확인' : '미확인', item.rights.confirmed ? 'ok' : 'warn'), item.rights.basis ?? item.rights.reason],
      ['정보 검증', badge(item.valid ? '형식 검증 통과' : '확인 필요', item.valid ? 'ok' : 'warn'), item.review?.reason ?? '수집값과 공식 안내 비교'],
      ['운영 발행 승인', badge('검토 대기', 'warn'), item.rights.publicationPending ? '공개 승인 대기' : '검토 승인 후 발행 단계에서 확인']
    ]),
    h('h3', {}, '공식 자료와 정규화'),
    originalComparison(item),
    item.details?.html ? h('p', {class:'meta'}, '공공누리 제1유형 · 텍스트 · ', link(item.details.html.policyUrl, '저작권정책'), ' · 스테이징 발행 전 사실 검토 필요') : null,
    item.lane === 'closed' ? h('p', {class:'problems warn'}, '모집이 끝난 제도입니다. 승인하면 마감 상태로 게시되어 기록으로 남고, 기본 추천과 검색에는 나오지 않습니다.') : null,
    item.errors.length ? h('div', {class:'problems'}, '검증에서 보완이 필요한 항목', h('ul', {}, item.errors.map(error => h('li', {}, typeof error === 'string' ? error : error.message ?? JSON.stringify(error))))) : null,
    item.warnings.length ? h('div', {class:'problems warn'}, '주의', h('ul', {}, item.warnings.map(warning => h('li', {}, typeof warning === 'string' ? warning : warning.message ?? JSON.stringify(warning))))) : null,
    item.hold ? h('p', {class:'problems warn'}, '보류 · ', item.hold.note) : null,
    policy?.documentType === 'api-record' ? h('p', {class:'meta'}, link(policy.officialUrl === 'Unknown' ? null : policy.officialUrl, '온통청년 정책 상세'), ' · ', link(policy.termsUrl, '이용 조건')) : null,
    precheckSection(item.precheckRecord, item.precheck),
    item.matches?.length ? h('div', {class:'problems warn'}, h('strong', {}, '중복·회차 비교 대상'), h('ul', {}, item.matches.map(match =>
      h('li', {}, match.title, ' · ', {'possible-round':'모집 회차 확인','same-title':'정책명 일치','shared-link':'신청 링크 일치'}[match.signal],
        ' · ', link(match.source, '비교 출처'),
        match.differences ? h('ul', {}, Object.entries(match.differences).map(([key, values]) =>
          h('li', {}, `${FIELD_LABELS[key] ?? key} · 이번 수집 ${values.collected} / 비교 출처 ${values.other}`))) : null)))) : null,
    h('div', {class:'diff', role:'table', 'aria-label':'현재 게시값과 정규화 값 비교'},
      h('div', {class:'head', role:'row'}, h('span', {role:'columnheader'}, '항목'), h('span', {role:'columnheader'}, '현재 게시값'), h('span', {role:'columnheader'}, '이번 정규화 값')),
      keys.map(key => h('div', {class:item.before && key in (item.changes ?? {}) ? 'changed' : '', role:'row'}, h('span', {class:'name', role:'rowheader'}, FIELD_LABELS[key] ?? key, item.before && key in (item.changes ?? {}) ? ' (변경)' : ''),
        h('span', {role:'cell'}, value(item.before?.[key], '게시:')), h('span', {role:'cell'}, value(item.fields?.[key], '수집:'))))),
    policy?.documentType === 'api-record' ? h('div', {class:'diff', role:'table', 'aria-label':'이전 수집과 이번 수집의 정책 조건 비교'},
      Object.entries(policyFields).map(([key,label]) => h('div', {class:oldPolicy && JSON.stringify(oldPolicy[key]) !== JSON.stringify(policy[key]) ? 'changed' : '', role:'row'},
        h('span', {class:'name', role:'rowheader'}, label), h('span', {role:'cell'}, value(displayPolicy(oldPolicy?.[key]), '이전:')),
        h('span', {role:'cell'}, value(displayPolicy(policy[key]), '수집:'))))) : null,
    item.review ? h('p', {class:'meta'}, `사람 검토가 필요한 이유: ${item.review.reason ?? item.review.rule ?? item.review.route}`) : null,
    readOnly() ? null : h('label', {class:'field'}, h('span', {}, '분야 (승인할 때만 적용)'), category),
    !readOnly() && item.fields && policy?.scope === 'Unknown' ? h('label', {class:'field'}, h('span', {}, '공식 안내에서 확인한 적용 범위'), scope) : null,
    readOnly() ? null : noteField('검토 메모 — 원문에서 무엇을 확인했는지')
  ], readOnly() ? [] : [['보류', 'quiet', decide('hold')], ['반려', 'danger', decide('reject')], ['승인', 'primary', decide('approve')]]);
}
function rejectSelected() {
  const by = reviewer(), ids = [...view.selected];
  if (!by || !ids.length) return;
  openDialog(`선택한 후보 ${ids.length}건 반려`, [h('p', {class:'meta'}, '반려한 후보는 게시되지 않으며, 게시 중인 데이터는 바뀌지 않습니다.'), noteField('반려 사유')], [
    ['반려', 'danger', note => act('반려', async () => {
      const result = await api('/api/candidates/reject', {ids, by, note});
      view.selected.clear();
      return `반려 ${result.decided}건` + (result.failed.length ? ` · 처리하지 못한 후보 ${result.failed.length}건` : '');
    })]]);
}

function runState(run) {
  const unchanged = run.status === 'success' && run.candidates === 0 && run.unchanged > 0;
  if (unchanged) return badge('변경 없음');
  const label = {success:'성공', partial:'일부 실패', failed:'실패', idle:'대기', 'publish-failed':'발행 실패', skipped:'건너뜀'}[run.status] ?? '기록 없음';
  return badge(label, ['failed','publish-failed'].includes(run.status) ? 'bad' : run.status === 'partial' ? 'warn' : run.status === 'success' ? 'ok' : '');
}
const triggerName = run => run.trigger === 'manual' ? '수동 수집' : TRIGGER_LABELS[run.trigger] ?? '기록 없음';
const elapsed = run => Number.isFinite(run.durationMs) && (run.durationMs > 0 || run.provenance === 'live')
  ? `${(run.durationMs / 1000).toFixed(2)}초` : '—';

function renderHistory(data) {
  const {runFilter:filter} = view;
  const recent = data.collection.runs;
  const body = h('div');
  const renderRows = () => {
    const rows = recent.filter(run => (!filter.trigger || run.trigger === filter.trigger) && (!filter.provenance || run.provenance === filter.provenance));
    body.replaceChildren(h('p', {class:'meta result-count', role:'status'}, `최근 실행 ${count(recent.length)}건 중 ${count(rows.length)}건 표시`),
      rows.length ? table('수집 실행 이력', ['실행 시각', '실행 방식 · 자료', '결과', '처리 시간', '정규화', '신규 · 변경 후보', '오류', '상세'],
        rows.map((run, index) => [
          when(run.startedAt), [h('span', {}, triggerName(run)), small(PROVENANCE[run.provenance])], runState(run), elapsed(run), count(run.records),
          [`${count(run.newCandidates)} · ${count(run.changedCandidates)}`, small(`전체 후보 ${count(run.candidates)} · 동일 ${count(run.unchanged)}`)],
          run.failures ? badge(`${run.failures}건`, 'bad') : '0건',
          h('button', {type:'button', class:'small', 'data-key':'run:' + (run.id ?? index),
            'aria-label':`${when(run.startedAt)} ${triggerName(run)} 상세 ${index + 1}`, on:{click:() => openRun(run)}}, '상세')
        ])) : empty('조건에 맞는 수집 실행이 없습니다.'));
    markScrollAreas();
  };
  renderRows();
  const filterBy = (key, label, options) => selectFilter(label, 'run-filter:' + key, filter[key], options, value => { filter[key] = value; renderRows(); });
  return [
    heading('수집 실행 이력', '보관된 실행 기록입니다. 실행 자료 구분이 없는 이전 기록은 미기록으로 표시합니다.'),
    h('div', {class:'tools'}, filterBy('trigger', '실행 방식', [['manual','수동 수집'],['schedule','예약 수집']]),
      filterBy('provenance','실행 자료',Object.entries(PROVENANCE))),
    body
  ];
}
function openRun(run) {
  openDialog(`${when(run.startedAt)} 수집 실행`, [
    h('p', {class:'meta'}, triggerName(run), ' · ', provenance(run.provenance), ' · ', runState(run), ' · 처리 시간 ', elapsed(run)),
    run.results.length ? table('출처별 실행 결과', ['출처 · 실행 자료', '결과', '응답 범위', '정규화', '신규 · 변경', '요청 시도'],
      run.results.map(item => [
        [item.name, small([item.format, item.detail ? '상세' : null, PROVENANCE[item.provenance]].filter(Boolean).join(' · '))],
        [badge(resultLabel(item.outcome), item.outcome === 'ok' ? 'ok' : 'bad'), item.outcome !== 'ok' ? small(failureLabel(item)) : null],
        item.pages !== null || item.fetched !== null ? `${count(item.pages)}쪽 · ${count(item.fetched)}행` : '—', count(item.records),
        `${count(item.newCandidates)} · ${count(item.changedCandidates)}`, count(item.attempts)
      ])) : empty('출처별 실행 내역이 남아 있지 않습니다.'),
    run.errors.length ? [
      h('h3', {}, '오류와 재시도'),
      table('실행 오류', ['출처', '실패 단계', '사유', '제공자 재시도 허용'], run.errors.map(item => [
        item.name, item.stage === 'parsing' ? '정규화' : '수집', failureLabel(item), item.retryAt ? when(item.retryAt) : '기록 없음'
      ]))
    ] : null
  ].flat(), []);
}
const CHANGE_GROUPS = [['added','추가'],['changed','변경'],['retired','안내 종료'],['reopened','안내 재개'],['removed','삭제']];
function changesTable(changes, targets) {
  if (!changes) return empty('정책별 변경 기록이 없습니다.');
  const rows = CHANGE_GROUPS.flatMap(([key,label]) => changes[key].map(item => {
    const target = targets?.[item.id];
    const base = [label, item.title, item.fields?.map(field => FIELD_LABELS[field] ?? field).join(', ') ?? '—'];
    return targets ? [...base,
      target ? badge(target.rights.confirmed ? '확인' : '미확인', target.rights.confirmed ? 'ok' : 'warn') : '—',
      target ? ['검토 승인', small(when(target.reviewedAt))] : '—',
      target && (target.rights.publicationPending ? badge('승인 대기', 'warn') : target.rights.confirmed ? '공개 조건 확인' : '이용허락 확인 필요')
    ] : base;
  }));
  const columns = ['구분', '정책', '변경 항목', ...(targets ? ['외부 이용허락','정보 검토','운영 공개 승인'] : [])];
  return rows.length ? table('변경 정책', columns, rows) : empty('변경될 정책 항목이 없습니다.');
}
function releaseLabel(item) {
  if (item.status === 'failed') return '실패';
  if (item.trigger === 'rollback') return '되돌림';
  if (item.trigger === 'baseline') return '기준 데이터';
  return item.status === 'unchanged' ? '변경 없음' : '발행';
}
function renderRelease(data) {
  const {publications, decisions, versions, preview} = data.history;
  const live = data.status.publishing.publishedVersion;
  const previous = publications.find(item => item.dataVersion === live && item.previousVersion && item.previousVersion !== live && item.status === 'published')?.previousVersion;
  const queued = data.status.publishing.waitingToPublish;
  const staging = data.status.registry.environment === 'staging';
  return [
    heading('발행 · 롤백', staging ? '격리된 로컬 카탈로그입니다. 운영 서비스에는 반영되지 않습니다.' : '승인된 정책의 발행 범위와 서비스 반영 이력을 확인합니다.'),
    metrics([['현재 버전', version(live)], ['이전 버전', version(previous)], ['발행 대기', `${count(queued)}건`]]),
    h('section', {class:'release-preview'}, heading('발행 전 확인', '', readOnly() ? null
      : h('button', {id:'publish', class:'primary', type:'button', on:{click:confirmPublish}}, '승인본 발행')),
      metrics([
        ['데이터 이용허락', '출처별 확인', '외부 제공 이용허락과 공개 승인은 출처·정책 상세에 표시됩니다.'],
        ['정보 검토', `승인 후 발행 대기 ${count(queued)}건`, data.status.publishing.blocked ? `검증 차단 ${count(data.status.publishing.blocked)}건` : '후보별 검토 결정 적용'],
        ['운영 발행 승인', queued ? '발행 확인 필요' : '현재 버전 유지', '공개판 반영은 기존 외부 제공·운영 승인 조건을 적용합니다.'],
        ['대상 카탈로그', preview.targetVersion ? version(preview.targetVersion) : '계산 불가']
      ]),
      preview.targetVersion ? changesTable(preview.changes, preview.targets) : empty('발행 계획을 확인할 수 없습니다. 승인 상태와 카탈로그를 확인해 주세요.')),
    heading('발행 이력'),
    publications.length ? table('발행 이력', ['시각', '실행 결과', '대상 · 적용 버전', '이전 버전', '변경 정책', '복원'], publications.map((item, index) => [
      [when(item.at), small(item.by)], [badge(releaseLabel(item), item.status === 'failed' ? 'bad' : item.status === 'published' ? 'ok' : ''),
        item.status === 'failed' ? small('유지 ' + (item.keptVersion ?? '기록 없음')) : null],
      [version(item.dataVersion), item.dataVersion === live && item.status !== 'failed' ? small('현재 카탈로그') : null], version(item.previousVersion),
      item.changes ? h('button', {type:'button', class:'small', 'data-key':'release-detail:' + index, 'aria-label':`${when(item.at)} 변경 정책 ${index + 1}`,
        on:{click:() => openDialog('변경 정책', [h('p', {class:'meta'}, '이전 ', version(item.previousVersion), ' → ', version(item.dataVersion)), changesTable(item.changes)], [])}}, '보기') : '—',
      !readOnly() && item.status !== 'failed' && item.dataVersion && item.dataVersion !== live && versions.some(entry => entry.dataVersion === item.dataVersion)
        ? h('button', {type:'button', class:'small', 'data-key':`rollback:${index}`, 'aria-label':`${when(item.at)} 발행본 ${item.dataVersion}(으)로 되돌리기`,
          on:{click:() => rollback(item.dataVersion)}}, '되돌리기') : ''
    ])) : empty('이 카탈로그의 발행 기록이 아직 없습니다.'),
    h('details', {class:'disclosure'}, h('summary', {}, '서비스 반영 이력 (카탈로그 저장소)'),
      data.store.lastActivations.length ? table('서비스 반영 이력', ['시각', '서비스 적용 버전', '이전 버전', '계기', '실행자'], [...data.store.lastActivations].reverse().map(item => [
        when(item.at), version(item.dataVersion), version(item.previousVersion), TRIGGER_LABELS[item.trigger] ?? item.trigger, item.by ?? '—'
      ])) : empty('저장소에 적용된 버전 기록이 없습니다.')),
    h('details', {class:'disclosure'}, h('summary', {}, '승인 · 반려 이력'),
      decisions.length ? table('승인 · 반려 이력', ['시각', '후보', '결정', '검토자', '메모'], decisions.map(item => [
        when(item.at), item.title, badge(DECISION_LABELS[item.status] ?? item.status, item.status === 'approved' ? 'ok' : ''),
        [item.by, item.automatic ? small('자동 정책') : null], item.note ?? ''
      ])) : empty('결정 기록이 없습니다.'))
  ];
}
function confirmPublish() {
  const by = reviewer();
  if (!by) return;
  const {currentVersion, targetVersion, changes, targets} = view.data.history.preview;
  const mode = environmentLabel(view.data);
  if (!targetVersion) return notify('발행 계획을 먼저 확인해 주세요.', true);
  openDialog('승인본 발행', [
    h('p', {class:'meta'}, mode, ' · 기존 공개 범위 검사를 적용합니다.'),
    metrics([['현재 카탈로그', version(currentVersion)], ['발행 대상', version(targetVersion)]]),
    changesTable(changes, targets)
  ], [['발행', 'primary', () => act('발행', async () => {
    const result = await api('/api/publish', {by, expected:{currentVersion, targetVersion}});
    return (result.status === 'unchanged' ? '내용이 같아 현재 버전을 유지했습니다.' : `발행 완료 · ${result.dataVersion}`) + storeNote(result.store);
  }), false]]);
}
function rollback(to) {
  const by = reviewer();
  if (!by) return;
  const live = view.data.status.publishing.publishedVersion;
  openDialog('이전 버전으로 되돌리기', [
    h('p', {class:'meta'}, environmentLabel(view.data), ' · 복원 작업이 발행 이력에 새로 기록됩니다.'),
    metrics([['현재 버전', version(live)], ['복원 대상', version(to)]]),
    h('p', {class:'meta'}, '대상 버전 이후의 검토 승인이 취소될 수 있습니다. 학생의 진행 기록은 보존됩니다.'),
    noteField('되돌리는 사유')
  ], [['되돌리기', 'danger', note => act('되돌리기', async () => {
    const result = await api('/api/rollback', {to, by, note});
    return (result.exact ? `복원 완료 · ${result.dataVersion}` : `검토 승인 복원 · 다시 계산된 카탈로그 ${result.dataVersion}`) + storeNote(result.store);
  })]]);
}
const storeNote = store => !store ? '' : store.status === 'failed'
  ? ` · 서비스 반영 실패 · 제공 중인 버전 ${store.keptVersion ?? '이전 버전'} 유지` : ' · 서비스에 반영됨';

// --- 4. errors and old data --------------------------------------------------------------------------------------
function renderHealth(data) {
  const {stale, failures, store, ops, status} = data;
  const backup = ops?.lastBackup;
  return [
    h('h2', {}, '서비스 반영 상태'),
    status.registry.environment === 'staging' ? h('p', {class:'meta'}, '격리 스테이징은 로컬 미리보기에서 발행본을 확인합니다.')
      : store.error ? h('p', {class:'problems'}, '카탈로그 저장소를 읽지 못했습니다.')
      : store.inSync ? h('p', {class:'meta'}, `서비스는 발행본 ${store.liveVersion} 을 제공하고 있습니다. 보관 중인 버전 ${store.versionsKept.length}개.`)
      : h('p', {class:'problems warn'}, `서비스 버전(${store.liveVersion ?? '없음'})이 발행본(${store.pipelineVersion ?? '없음'})과 다릅니다. `,
        readOnly() ? null : h('button', {type:'button', class:'small', id:'sync-store', on:{click:() => { view.returnKey = 'sync-store'; act('저장소 동기화', async () => { const result = await api('/api/store/sync', {by:reviewer() ?? null}); if (result.status === 'failed') throw Error('카탈로그를 서비스에 반영하지 못했습니다.'); return '서비스에 반영했습니다.'; }); }}}, '지금 반영')),
    ops ? [h('h2', {}, '운영 프로세스'),
      h('p', {class:'meta'}, `시작 ${when(ops.startedAt)} · 구성: ${[ops.parts?.service && '학생용 서비스', ops.parts?.scheduler && '예약 수집', ops.parts?.console && '운영자 콘솔'].filter(Boolean).join(' + ') || '확인 불가'}`
        + ` · 콘솔 접근: ${ops.signIn === 'accounts' ? '운영자 계정 로그인' : '이 기기 전용 시작 토큰'}`
        + ` · 보관 처리된 실행 기록 ${status.runs.archived ?? 0}건`),
      h('p', {class:backup?.error || backup?.verified === false ? 'problems warn' : 'meta'}, backup?.error ? '예약 백업 실패' : backup ? `마지막 예약 백업 ${when(backup.at)} · ${Math.round(backup.bytes / 1024)} KB · ${backup.verified ? '검증 통과' : '검증 실패'}`
        : '이 프로세스가 만든 예약 백업이 아직 없습니다(백업 폴더를 지정하지 않았거나 첫 수집 전).')] : null,
    h('h2', {}, '수집이 밀린 출처'),
    stale.overdueSources.length || stale.pausedSources.length ? table('수집이 밀린 출처', ['출처', '상태', '마지막 성공', '주기'], [
      ...stale.pausedSources.map(item => [item.name, badge('자동 중단', 'bad'), '—', '—']),
      ...stale.overdueSources.map(item => [item.name, badge('주기보다 오래됨', 'warn'), when(item.lastSuccessAt), `${item.intervalMinutes}분`])]) : empty('수집 허용 출처가 모두 주기 안에 수집됐습니다.'),
    h('h2', {}, '수집 오류'),
    failures.length ? table('수집 오류', ['시각', '출처', '단계', '사유', '재시도'], failures.map(item => [h('td', {class:'num'}, when(item.at)), [item.name, small(PROVENANCE[item.provenance]), link(item.sourceUrl, '공식 출처')], item.stage ?? '',
      badge(failureLabel(item), 'bad'), item.retryAt ? small(`제공자 재시도 허용 ${when(item.retryAt)}`) : '기록 없음']))
      : empty('기록된 수집 오류가 없습니다.'),
    h('h2', {}, `오래된 데이터 (마지막 확인 후 ${stale.staleAfterDays}일 기준)`),
    h('p', {class:'meta'}, `가장 오래된 확인일 ${stale.oldestCheckedAt ?? '기록 없음'} · 자동 재확인이 불가능해 사람이 원문을 다시 확인해야 하는 제도 ${stale.manualRecheck}개 · 7일 넘게 대기 중인 검토 후보 ${stale.oldPending}건`),
    stale.programs.length || stale.aging.length ? table('오래된 데이터', ['제도', '마지막 확인', '지난 일수', '상태', '재확인 방법'], [...stale.programs, ...stale.aging].map(item => [
      item.title, item.checkedAt, h('td', {class:'num'}, `${item.days}일`), item.stale ? badge('기한 지남', 'bad') : badge('기한 임박', 'warn'), item.recheck === 'automatic' ? '예약 수집으로 재확인' : '사람이 원문 확인']))
      : empty('확인 기한이 지났거나 임박한 제도가 없습니다.')
  ];
}

// --- shell -------------------------------------------------------------------------------------------------------
const PANELS = {overview:renderOverview, sources:renderSources, review:renderReview, history:renderHistory, release:renderRelease, health:renderHealth};
const tabs = () => [...document.querySelectorAll('[role=tab]')];
function render() {
  if (!view.data) return;
  renderSummary(view.data);
  for (const tab of tabs()) { const selected = tab.dataset.tab === view.tab; tab.setAttribute('aria-selected', String(selected)); tab.tabIndex = selected ? 0 : -1; }
  $('panel').setAttribute('aria-labelledby', 'tab-' + view.tab);
  $('panel').replaceChildren(...PANELS[view.tab](view.data).flat(3).filter(Boolean));
  markScrollAreas();
}
function showApp() {
  const accounts = view.session.mode === 'accounts';
  $('gate').hidden = true; $('signin').hidden = true; $('app').hidden = false; $('bar-actions').hidden = false;
  $('reviewer-field').hidden = accounts; $('signout').hidden = !accounts; $('operator').hidden = !accounts;
  if (accounts) $('operator').textContent = `${view.session.operator.displayName} (${view.session.operator.role === 'operator' ? '운영자' : '조회 전용'})`;
}
/** full: the operator asked for it. Otherwise it is the periodic refresh, which never takes a control away from under the operator. */
async function load(full = false) {
  view.data = await api('/api/overview');
  showApp();
  const focused = document.activeElement, editing = $('panel').contains(focused) && focused.matches('input, select, textarea');
  if ($('dialog').open || !full && editing) return renderSummary(view.data);
  const key = focused?.dataset?.key ?? null, inPanel = $('panel').contains(focused) && focused !== $('panel');
  render();
  if (key) restoreFocus(key); else if (inPanel) $('panel').focus();
}
function showGate() {
  clearInterval(view.timer); view.timer = null;
  if ($('dialog').open) $('dialog').close();
  view.selected.clear();
  view.filter.text = view.reviewFilter.text = '';
  $('panel').replaceChildren();
  $('summary').replaceChildren();
  $('app').hidden = true; $('bar-actions').hidden = true;
  const accounts = view.session.mode === 'accounts';
  $('gate').hidden = accounts; $('signin').hidden = !accounts;
}
async function start() {
  try { view.session = {operator:null, ...await api('/api/session')}; }
  catch (error) { view.session = {mode:'token', operator:null}; }
  if (view.session.mode === 'accounts') {
    if (!view.session.operator) {
      if (view.session.ready === false) $('signin-note').textContent = '아직 운영자 계정이 없습니다. 운영 호스트에서 계정을 만든 뒤 로그인해 주세요 (operator add 명령).';
      return showGate();
    }
  } else if (!takeToken()) return showGate();
  try { await load(true); } catch (error) { if ($('app').hidden) return; return notify(error.message, true); }
  view.timer ??= setInterval(() => { if (!view.busy && !document.hidden) load().catch(error => notify(error.message, true)); }, 30000);
}

$('reviewer').value = sessionStorage.getItem('stepnav-admin-reviewer') ?? '';
$('gate-form').addEventListener('submit', event => {
  event.preventDefault();
  const value = $('gate-token').value.trim();
  if (/^[0-9a-f]{64}$/.test(value)) sessionStorage.setItem('stepnav-admin-token', value);
  $('gate-token').value = '';
  start();
});
$('signin-form').addEventListener('submit', async event => {
  event.preventDefault();
  const problem = $('signin-problem'), button = event.target.querySelector('button');
  problem.hidden = true;
  button.disabled = true;
  try {
    const result = await api('/api/session', {name:$('signin-name').value, password:$('signin-password').value});
    view.session.operator = result.operator;
    $('signin-password').value = '';
    await start();
    $('main').focus();
  } catch (error) { problem.textContent = error.message; problem.hidden = false; $('signin-password').value = ''; $('signin-password').focus(); }
  finally { button.disabled = false; }
});
$('signout').addEventListener('click', async () => {
  try { await api('/api/session/end', {}); } catch {}
  view.session.operator = null; view.data = null;
  showGate();
  $('signin-name').focus();
});
function selectTab(tab, focus = false) {
  view.tab = tab.dataset.tab;
  render();
  if (focus) tab.focus();
}
for (const tab of tabs()) {
  tab.addEventListener('click', () => selectTab(tab));
  // Arrow keys move between tabs and show the tab they land on; Tab leaves the list for the panel.
  tab.addEventListener('keydown', event => {
    const list = tabs(), index = list.indexOf(tab);
    const next = {ArrowRight:list[(index + 1) % list.length], ArrowLeft:list[(index - 1 + list.length) % list.length], Home:list[0], End:list.at(-1)}[event.key];
    if (!next) return;
    event.preventDefault();
    selectTab(next, true);
  });
}
$('dialog').addEventListener('close', () => { if (!view.busy) restoreFocus(view.returnKey); });
window.addEventListener('resize', markScrollAreas);
$('refresh').addEventListener('click', () => load(true).then(() => notify('새로 고쳤습니다.')).catch(error => notify(error.message, true)));
function collectNow() {
  view.returnKey = 'collect';
  act('수집', async () => {
    const result = await api('/api/collect', {});
    if (result.status === 'skipped') return '다른 수집이 진행 중입니다.';
    if (result.status === 'error') throw Error('수집 실행을 완료하지 못했습니다. 오류 · 점검에서 최근 기록을 확인해 주세요.');
    return `수집 실행 완료 · 출처 ${result.collected?.length ?? 0}곳 · 후보 ${result.newCandidates ?? 0}건 · 오류 ${result.failures?.length ?? 0}건`;
  });
}
start();
