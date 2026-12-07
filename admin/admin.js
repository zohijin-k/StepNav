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
const view = {data:null, session:{mode:'token', operator:null}, tab:'sources', filter:{status:'', unit:'', priority:'', text:''}, lane:'active',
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
const ago = value => {
  if (!value) return '';
  const minutes = Math.round((Date.now() - Date.parse(value)) / 60000);
  if (!Number.isFinite(minutes) || minutes < 0) return '';
  return minutes < 1 ? '방금' : minutes < 60 ? `${minutes}분 전` : minutes < 1440 ? `${Math.round(minutes / 60)}시간 전` : `${Math.round(minutes / 1440)}일 전`;
};
const badge = (text, tone = '') => h('span', {class:'badge ' + tone}, text);
const small = (...text) => h('small', {}, ...text);
const link = (url, text = url) => url ? h('a', {href:url, target:'_blank', rel:'noopener noreferrer'}, text) : '';
const empty = text => h('p', {class:'empty'}, text);
const readOnly = () => view.session.mode === 'accounts' && view.session.operator?.role !== 'operator';

// A table that stays a table for assistive technology when narrow screens lay its rows out as cards: the roles are
// explicit, and every cell carries its column name for the card layout.
function table(label, headings, rows) {
  const cell = (content, index) => {
    const td = content instanceof HTMLTableCellElement ? content : h('td', {}, content);
    td.setAttribute('role', 'cell');
    if (headings[index]) td.dataset.label = headings[index];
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

// --- summary -----------------------------------------------------------------------------------------------------
function tile(label, value, note) { return h('dl', {class:'tile'}, h('dt', {}, label), h('dd', {}, value, note ? small(note) : null)); }
function renderSummary(data) {
  const {status, store, ops, stale, review} = data;
  const scheduler = !ops ? ['확인 불가', '운영 환경 밖에서 연 화면입니다']
    : !ops.schedulerEnabled ? ['꺼짐', '서비스와 콘솔만 실행 중']
    : [ops.running ? '수집 중' : `${ops.everyMinutes}분마다 확인`, `실행 ${ops.ticks}회 · 가동 ${ops.uptimeMinutes}분` + (ops.lastTick ? ` · 마지막 ${ago(ops.lastTick.at)}` : '')];
  const problems = status.runs.lastFailure ? 1 : 0;
  const counts = review.lanes.counts, toReview = counts.change + counts.open + counts.period;
  $('summary').replaceChildren(
    tile('서비스 중인 데이터 버전', store.liveVersion ?? '저장소 비어 있음', store.error ? '저장소 오류: ' + store.error
      : store.inSync ? `발행본과 일치 · 적용 ${when(store.activatedAt)}` : `발행본 ${store.pipelineVersion ?? '없음'} 과 다름 — 동기화 필요`),
    tile('수집 허용 출처', `${status.registry.active} / ${status.registry.total}`, `확인 필요 ${status.registry.byStatus['needs-review']} · 중단 ${status.registry.byStatus.suspended}`),
    tile('검토 대기', `${status.review.pending}건`, status.review.pending ? `먼저 볼 후보 ${toReview} · 마감 이력 ${counts.closed}` : '대기 중인 후보 없음'),
    tile('마지막 수집 성공', when(status.runs.lastSuccessAt), `실행 ${status.runs.total}회 · 일부 실패 ${status.runs.partial} · 실패 ${status.runs.failed}`),
    tile('예약 수집기', scheduler[0], scheduler[1]),
    tile('게시 중인 제도', `${status.publishing.livePrograms}개`, `확인 기한(${stale.staleAfterDays}일) 지남 ${stale.programs.length} · 임박 ${stale.aging.length}` + (problems ? ' · 최근 실패 기록 있음' : '')));
  const reviewCount = $('count-review'), health = $('count-health');
  reviewCount.textContent = String(toReview); reviewCount.className = 'count' + (toReview ? ' hot' : '');
  reviewCount.setAttribute('aria-label', `먼저 볼 후보 ${toReview}건`);
  const issues = stale.programs.length + stale.overdueSources.length + stale.pausedSources.length + (store.error || !store.inSync ? 1 : 0);
  health.textContent = String(issues); health.className = 'count' + (issues ? ' hot' : '');
  health.setAttribute('aria-label', `확인할 항목 ${issues}건`);
}

// --- 1. sources --------------------------------------------------------------------------------------------------
function sourceTone(source) { return source.paused ? 'bad' : source.status === 'allowed' ? (source.consecutiveFailures ? 'warn' : 'ok') : source.status === 'suspended' ? 'bad' : ''; }
function robotsText(robots) {
  if (!robots) return '조사 기록 없음';
  if (robots.allowsCollector === true) return 'robots.txt 허용';
  if (robots.allowsCollector === false) return 'robots.txt 금지';
  return robots.status === 404 ? 'robots.txt 없음 — 요청하지 않음' : 'robots.txt 확인 불가';
}
function renderSources(data) {
  const {filter} = view, units = [...new Set(data.sources.map(source => source.unit))];
  const priorities = [...new Map(data.sources.map(source => [String(source.priority), `${source.priority}순위 · ${source.priorityLabel}`])).entries()].sort();
  const body = h('div');
  const renderRows = () => {
    const needle = filter.text.trim().toLowerCase();
    const rows = data.sources.filter(source => (!filter.status || source.status === filter.status) && (!filter.unit || source.unit === filter.unit)
      && (!filter.priority || String(source.priority) === filter.priority)
      && (!needle || [source.name, source.owner, source.url, source.id].some(value => String(value).toLowerCase().includes(needle))))
      .sort((a, b) => a.priority - b.priority);
    body.replaceChildren(h('p', {class:'meta', role:'status'}, `${rows.length}개 출처 표시 · 전체 ${data.sources.length}개`), rows.length ? table('출처별 수집 상태',
      ['출처', '우선순위 · 다음 조치', '구분 · 주제', '수집 방식', '수집 상태', '이용 조건 · 수집 범위', '마지막 성공', '다음 예정', '오류'],
      rows.map(source => [
        [h('strong', {}, source.name), small(link(source.url)), small(source.id)],
        [badge(`${source.priority}순위`, source.priority === 1 ? 'ok' : source.priority <= 3 ? 'info' : ''), small(source.priorityLabel), small(source.nextStep)],
        [source.unit, small(source.topics.join(' · ') || '분류 없음')],
        [source.methodLabel, small(robotsText(source.robots))],
        [badge(source.paused ? '자동 중단' : source.statusLabel, sourceTone(source)), small(source.paused ? `연속 실패로 중단 (${when(source.paused.at)})` : source.statusReason ?? (source.status === 'allowed' ? `${source.intervalMinutes}분 주기` : ''))],
        [small(source.scope ?? ''), small(source.terms ?? ''), source.policyUrl ? small(link(source.policyUrl, '이용 조건 확인 페이지')) : null,
          source.dataset?.coverage ? small(`제공: ${source.dataset.publisher}${source.dataset.department ? ' ' + source.dataset.department : ''} · 범위: ${source.dataset.coverage}`) : null,
          source.dataset?.limits ? small(`한계: ${source.dataset.limits}`) : null],
        h('td', {class:'num'}, source.status === 'allowed' ? when(source.lastSuccessAt) : '수집하지 않음', source.overdue ? small('주기보다 오래됨') : null),
        h('td', {class:'num'}, source.status === 'allowed' ? (source.nextAttemptAt ? when(source.nextAttemptAt) : '다음 확인 때') : '—'),
        [source.consecutiveFailures ? badge(`연속 실패 ${source.consecutiveFailures}회`, 'bad') : (source.status === 'allowed' ? '없음' : '—'), source.lastError ? small(`${source.lastError.code ?? ''} ${source.lastError.message ?? ''}`) : null,
          source.paused && !readOnly() ? h('button', {type:'button', class:'small', 'data-key':'resume:' + source.id, 'aria-label':`${source.name} 수집 재개`, on:{click:() => resumeSource(source)}}, '수집 재개') : null]
      ])) : empty('조건에 맞는 출처가 없습니다.'));
    markScrollAreas();
  };
  // Choosing a filter redraws the rows only, so the control that was used keeps the focus.
  const select = (key, label, options) => h('select', {'aria-label':label, 'data-key':'filter:' + key, on:{change:event => { filter[key] = event.target.value; renderRows(); }}},
    h('option', {value:''}, label + ' 전체'), options.map(([value, name]) => h('option', {value, selected:filter[key] === value}, name)));
  const search = h('input', {type:'text', value:filter.text, placeholder:'출처 이름·주소 검색', 'aria-label':'출처 검색', 'data-key':'filter:text', on:{input:event => { filter.text = event.target.value; renderRows(); }}});
  renderRows();
  const survey = data.survey;
  return [
    h('div', {class:'tools'}, select('status', '상태', [['allowed', '수집 허용'], ['needs-review', '확인 필요'], ['suspended', '수집 중단']]), select('unit', '구분', units.map(unit => [unit, unit])),
      select('priority', '우선순위', priorities), search,
      h('span', {class:'grow'}), small('수집 허용 출처만 예약 수집기가 요청합니다. 확인 필요 출처에는 요청을 보내지 않습니다.')),
    body,
    survey ? [h('h2', {}, `공식 출처 조사 (${survey.surveyedAt})`),
      h('p', {class:'meta'}, `조사한 공식 사이트 ${survey.summary.hosts}곳(단과대 ${survey.summary.colleges} · 학과 ${survey.summary.departments} · 기관 ${survey.summary.institutes}) — robots.txt 없음 ${survey.summary.robots.missing}, 허용 ${survey.summary.robots.allows}, 금지 ${survey.summary.robots.disallows}, 접속 불가 ${survey.summary.robots.unreachable} · 공개 이용허락 표시 ${survey.summary.openLicenseMarks}건`),
      table('조사한 공공데이터', ['공공데이터', '제공 기관', '형식', '이용허락', '연동 여부', '판단 근거'], survey.datasets.map(item => [
        [item.name, small(item.id)], item.publisher ?? '', item.format ?? '', item.license ?? '', badge(item.decision === 'connected' ? '연동' : '연동 안 함', item.decision === 'connected' ? 'ok' : ''), small(item.note ?? '')]))] : null
  ];
}
function resumeSource(source) {
  const by = reviewer();
  if (!by) return;
  openDialog(`수집 재개 — ${source.name}`, [h('p', {class:'meta'}, '연속 실패로 중단된 출처입니다. 원인을 확인한 뒤 재개해 주세요.'), noteField('확인한 내용')], [
    ['재개', 'primary', note => act('수집 재개', async () => { await api(`/api/sources/${source.id}/resume`, {by, note}); return `${source.name} 수집을 재개했습니다.`; })]]);
}

// --- 2. review queue ---------------------------------------------------------------------------------------------
function renderReview(data) {
  const pending = data.review.pending, {labels, counts} = data.review.lanes, precheck = data.review.precheck;
  for (const id of [...view.selected]) if (!pending.some(item => item.id === id)) view.selected.delete(id);
  // Two candidates can carry the same title; their controls still need names that tell them apart.
  const seen = new Map(), names = new Map();
  for (const item of pending) { const count = (seen.get(item.title) ?? 0) + 1; seen.set(item.title, count); names.set(item.id, count > 1 ? `${item.title} (${count})` : item.title); }
  const rejectButton = h('button', {type:'button', class:'danger', id:'reject-selected', disabled:!view.selected.size, on:{click:rejectSelected}}, `선택한 후보 반려 (${view.selected.size})`);
  const toggle = (id, checked) => { checked ? view.selected.add(id) : view.selected.delete(id); rejectButton.disabled = !view.selected.size; rejectButton.textContent = `선택한 후보 반려 (${view.selected.size})`; };
  const active = pending.filter(item => item.lane !== 'closed').length;
  const choices = [['active', `먼저 볼 후보 ${active}`], ...Object.keys(labels).map(lane => [lane, `${labels[lane]} ${counts[lane]}`]), ['all', `전체 ${pending.length}`]];
  const body = h('div');
  const buttons = choices.map(([lane, text]) => h('button', {type:'button', 'data-key':'lane:' + lane, 'aria-pressed':String(view.lane === lane), on:{click:() => { view.lane = lane; renderRows(); }}}, text));
  const renderRows = () => {
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.key === 'lane:' + view.lane));
    const rows = pending.filter(item => view.lane === 'all' || (view.lane === 'active' ? item.lane !== 'closed' : item.lane === view.lane));
    body.replaceChildren(
      h('p', {class:'meta', role:'status'}, view.lane === 'closed' ? `마감 이력 ${rows.length}건 — 모집이 끝난 제도입니다. 승인하면 마감 상태로 게시되어 기록으로 남고, 기본 추천과 검색에는 나오지 않습니다(학생이 마감 포함을 켰을 때만 보입니다).`
        : `${rows.length}건 표시 · 검토 대기 전체 ${pending.length}건`),
      rows.length ? table('검토 목록', ['선택', '후보', '분류 · 변경', '마감', '공식 자료 사전 대조', '검증 · 검토 사유', '검토'], rows.map(item => [
        readOnly() ? '' : h('label', {class:'check'}, h('input', {type:'checkbox', checked:view.selected.has(item.id), 'data-key':'select:' + item.id, 'aria-label':`${names.get(item.id)} 선택`, on:{change:event => toggle(item.id, event.target.checked)}})),
        [h('strong', {}, item.title), small(item.department ?? ''), small(link(item.sourceUrl))],
        [item.hold && badge('보류','warn'), badge(labels[item.lane] ?? item.lane, LANE_TONES[item.lane]), ' ', item.kindLabels.map(label => badge(label, label === '신규' ? 'info' : label === '마감' || label === '삭제 후보' ? 'warn' : '')),
          item.changedFields.length ? small('바뀐 항목: ' + item.changedFields.map(field => FIELD_LABELS[field] ?? field).join(', ')) : null],
        h('td', {class:'num'}, item.deadline && item.deadline !== 'Unknown' ? item.deadline : '확인되지 않음', small('수집 ' + when(item.collectedAt))),
        item.precheck ? [badge(item.precheck.officialStatusLabel, item.precheck.officialStatus === 'open' ? 'ok' : item.precheck.officialStatus === 'closed' ? '' : 'warn'), ' ',
          badge(item.precheck.eligibilityLabel, item.precheck.eligibility === 'yes' ? 'ok' : item.precheck.eligibility === 'no' ? 'bad' : 'warn'),
          item.precheck.discrepancies ? small(`수집값과 다른 점 ${item.precheck.discrepancies}건`) : small('수집값과 다른 점 없음'),
          item.precheck.suggestionLabel ? small(item.precheck.suggestionLabel) : null] : small('대조 기록 없음'),
        [item.valid === null ? badge('검증 전') : item.valid ? badge('검증 통과', 'ok') : badge(`보완 필요 ${item.errors.length}`, 'bad'), item.review ? small(`${LEVEL_LABELS[item.review.level] ?? item.review.level ?? ''} · ${item.review.reason ?? item.review.rule ?? ''}`) : null,
          item.warnings.length ? small(`주의 ${item.warnings.length}건`) : null],
        h('button', {type:'button', class:'small primary', 'data-key':'review:' + item.id, 'aria-label':`${names.get(item.id)} 검토`, on:{click:() => openCandidate(item.id)}}, readOnly() ? '보기' : '검토')
      ])) : empty(pending.length ? '이 분류에 해당하는 후보가 없습니다.' : '검토를 기다리는 신규·변경 데이터가 없습니다.'));
    markScrollAreas();
  };
  renderRows();
  return [
    h('fieldset', {class:'lanes'}, h('legend', {}, '분류 — 보기만 바뀌며, 승인·반려는 후보마다 따로 결정합니다'), buttons),
    h('div', {class:'tools'}, readOnly() ? null : rejectButton,
      readOnly() ? null : h('button', {type:'button', id:'revalidate', on:{click:() => { view.returnKey = 'revalidate'; act('다시 검증', async () => { const result = await api('/api/revalidate', {}); return `다시 검증했습니다 — 통과 ${result.valid}건, 보완 필요 ${result.invalid}건`; }); }}}, '대기 후보 다시 검증'),
      h('span', {class:'grow'}), small('승인은 후보마다 원문과 비교한 뒤 한 건씩 진행합니다. 승인한 내용은 “승인본 발행”을 눌러야 서비스에 반영됩니다.')),
    precheck ? h('p', {class:'meta'}, `공식 자료 사전 대조: ${precheck.checkedAt} 기준 ${precheck.records}건 (등록 ${when(precheck.importedAt)}, ${precheck.by}). 검토를 돕는 근거 자료이며 승인·반려 결정이 아닙니다.`) : null,
    body,
    data.review.excluded.length ? [h('h2', {}, '복지 제도가 아니어서 제외된 공지'), table('제외된 공지', ['제목', '제외 사유', '출처', '시각'], data.review.excluded.map(item => [item.title ?? '', small(item.reason ?? ''), small(link(item.sourceUrl)), when(item.at)]))] : null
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
    h('div', {class:'evidence'}, record.evidence.map(item => h('blockquote', {}, `“${item.quote}”`, h('br'), link(item.url, new URL(item.url).hostname + ' 원문'), ` · 확인 ${item.fetchedAt}`))));
}
async function openCandidate(id) {
  // The opener is remembered before the request, while it still has the focus.
  const opener = document.activeElement;
  let item;
  try { item = await api('/api/candidates/' + id); } catch (error) { return notify(error.message, true); }
  opener?.focus?.();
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
    h('p', {class:'meta'}, lane ? badge(lane, LANE_TONES[item.lane]) : null, ' ', item.kindLabels.join(' · '), ' · 수집 ', when(item.collectedAt), ' · ', link(item.sourceUrl, '수집한 출처')),
    item.lane === 'closed' ? h('p', {class:'problems warn'}, '모집이 끝난 제도입니다. 승인하면 마감 상태로 게시되어 기록으로 남고, 기본 추천과 검색에는 나오지 않습니다.') : null,
    item.errors.length ? h('div', {class:'problems'}, '검증에서 보완이 필요한 항목', h('ul', {}, item.errors.map(error => h('li', {}, typeof error === 'string' ? error : error.message ?? JSON.stringify(error))))) : null,
    item.warnings.length ? h('div', {class:'problems warn'}, '주의', h('ul', {}, item.warnings.map(warning => h('li', {}, typeof warning === 'string' ? warning : warning.message ?? JSON.stringify(warning))))) : null,
    item.hold ? h('p', {class:'problems warn'}, '보류 · ', item.hold.note) : null,
    policy?.documentType === 'api-record' ? h('p', {class:'meta'}, link(policy.officialUrl === 'Unknown' ? null : policy.officialUrl, '온통청년 정책 상세'), ' · ', link(policy.termsUrl, '이용 조건')) : null,
    precheckSection(item.precheckRecord, item.precheck),
    item.matches?.length ? h('div', {class:'problems warn'}, '중복·회차 비교 대상', h('ul', {}, item.matches.map(match =>
      h('li', {}, match.title, ' · ', {'possible-round':'모집 회차 확인','same-title':'정책명 일치','shared-link':'신청 링크 일치'}[match.signal])))) : null,
    h('div', {class:'diff', role:'table', 'aria-label':'현재 게시 내용과 수집된 내용 비교'},
      h('div', {class:'head', role:'row'}, h('span', {role:'columnheader'}, '항목'), h('span', {role:'columnheader'}, '현재 게시 내용'), h('span', {role:'columnheader'}, '수집된 내용')),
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

// --- 3. history --------------------------------------------------------------------------------------------------
function renderHistory(data) {
  const {publications, decisions, versions} = data.history, live = data.status.publishing.publishedVersion;
  return [
    h('h2', {}, '발행 이력'),
    publications.length ? table('발행 이력', ['시각', '결과', '데이터 버전', '이전 버전', '실행', '추가 · 내림', '되돌리기'], publications.map((item, index) => [
      h('td', {class:'num'}, when(item.at)),
      [badge(item.status === 'failed' ? '실패 — 이전 데이터 유지' : item.trigger === 'rollback' ? '되돌림' : item.trigger === 'baseline' ? '기준 데이터' : item.status === 'unchanged' ? '변경 없음' : '발행', item.status === 'failed' ? 'bad' : item.status === 'unchanged' ? '' : 'ok'),
        item.error ? small(`${item.stage ?? ''} ${item.error}`) : null],
      [item.dataVersion ?? '—', item.dataVersion === live ? small('현재 게시 중') : null], item.previousVersion ?? '—',
      [TRIGGER_LABELS[item.trigger] ?? item.trigger ?? '', small(item.by ?? '')], `${item.added} · ${item.withdrawn}`,
      !readOnly() && item.status !== 'failed' && item.dataVersion && item.dataVersion !== live && versions.some(version => version.dataVersion === item.dataVersion)
        ? h('button', {type:'button', class:'small', 'data-key':`rollback:${index}`, 'aria-label':`${when(item.at)} 발행본 ${item.dataVersion}(으)로 되돌리기`, on:{click:() => rollback(item.dataVersion)}}, '이 버전으로 되돌리기') : ''
    ])) : empty('이 운영 기록에는 아직 발행 이력이 없습니다. 현재 게시본은 이전 단계에서 만든 기준 데이터입니다.'),
    h('h2', {}, '서비스 반영 이력 (카탈로그 저장소)'),
    data.store.lastActivations.length ? table('서비스 반영 이력', ['시각', '서비스에 적용된 버전', '이전 버전', '계기', '실행자'], [...data.store.lastActivations].reverse().map(item => [
      h('td', {class:'num'}, when(item.at)), item.dataVersion, item.previousVersion ?? '—', [TRIGGER_LABELS[item.trigger] ?? item.trigger, item.note ? small(item.note) : null], item.by ?? '—']))
      : empty('아직 저장소에 적용된 버전이 없습니다.'),
    h('h2', {}, '승인 · 반려 이력'),
    decisions.length ? table('승인 · 반려 이력', ['시각', '후보', '결정', '검토자', '메모'], decisions.map(item => [
      h('td', {class:'num'}, when(item.at)), item.title, badge(DECISION_LABELS[item.status] ?? item.status, item.status === 'approved' ? 'ok' : item.status === 'rejected' ? 'warn' : ''),
      [item.by, item.automatic ? small('자동 정책') : null], small(item.note ?? '')])) : empty('결정 기록이 없습니다.')
  ];
}
function rollback(to) {
  const by = reviewer();
  if (!by) return;
  openDialog(`${to} 버전으로 되돌리기`, [h('p', {class:'meta'}, '이 버전 이후의 승인은 취소되고, 되돌린 결과가 새 발행 기록으로 남습니다. 학생의 진행 기록은 지워지지 않습니다.'), noteField('되돌리는 사유')], [
    ['되돌리기', 'danger', note => act('되돌리기', async () => { const result = await api('/api/rollback', {to, by, note}); return `되돌렸습니다 — 게시 버전 ${result.dataVersion ?? to}` + storeNote(result.store); })]]);
}
const storeNote = store => !store ? '' : store.status === 'failed' ? ` · 서비스 반영 실패(${store.error}) — 서비스는 ${store.keptVersion ?? '이전 버전'} 유지` : ' · 서비스에 반영됨';

// --- 4. errors and old data --------------------------------------------------------------------------------------
function renderHealth(data) {
  const {stale, failures, store, ops, status} = data;
  const backup = ops?.lastBackup;
  return [
    h('h2', {}, '서비스 반영 상태'),
    store.error ? h('p', {class:'problems'}, '카탈로그 저장소를 읽지 못했습니다: ' + store.error)
      : store.inSync ? h('p', {class:'meta'}, `서비스는 발행본 ${store.liveVersion} 을 제공하고 있습니다. 보관 중인 버전 ${store.versionsKept.length}개.`)
      : h('p', {class:'problems warn'}, `서비스 버전(${store.liveVersion ?? '없음'})이 발행본(${store.pipelineVersion ?? '없음'})과 다릅니다. `,
        readOnly() ? null : h('button', {type:'button', class:'small', id:'sync-store', on:{click:() => { view.returnKey = 'sync-store'; act('저장소 동기화', async () => { const result = await api('/api/store/sync', {by:reviewer() ?? null}); if (result.status === 'failed') throw Error('반영하지 못했습니다: ' + result.error); return '서비스에 반영했습니다.'; }); }}}, '지금 반영')),
    ops ? [h('h2', {}, '운영 프로세스'),
      h('p', {class:'meta'}, `시작 ${when(ops.startedAt)} · 구성: ${[ops.parts?.service && '학생용 서비스', ops.parts?.scheduler && '예약 수집', ops.parts?.console && '운영자 콘솔'].filter(Boolean).join(' + ') || '확인 불가'}`
        + ` · 콘솔 접근: ${ops.signIn === 'accounts' ? '운영자 계정 로그인' : '이 기기 전용 시작 토큰'}`
        + ` · 보관 처리된 실행 기록 ${status.runs.archived ?? 0}건`),
      h('p', {class:backup?.error || backup?.verified === false ? 'problems warn' : 'meta'}, backup?.error ? `예약 백업 실패: ${backup.error}` : backup ? `마지막 예약 백업 ${when(backup.at)} · ${Math.round(backup.bytes / 1024)} KB · ${backup.verified ? '검증 통과' : '검증 실패'}`
        : '이 프로세스가 만든 예약 백업이 아직 없습니다(백업 폴더를 지정하지 않았거나 첫 수집 전).')] : null,
    h('h2', {}, '수집이 밀린 출처'),
    stale.overdueSources.length || stale.pausedSources.length ? table('수집이 밀린 출처', ['출처', '상태', '마지막 성공', '주기'], [
      ...stale.pausedSources.map(item => [item.name, badge('자동 중단', 'bad'), '—', '—']),
      ...stale.overdueSources.map(item => [item.name, badge('주기보다 오래됨', 'warn'), when(item.lastSuccessAt), `${item.intervalMinutes}분`])]) : empty('수집 허용 출처가 모두 주기 안에 수집됐습니다.'),
    h('h2', {}, '수집 오류'),
    failures.length ? table('수집 오류', ['시각', '출처', '단계', '코드', '내용'], failures.map(item => [h('td', {class:'num'}, when(item.at)), [item.sourceId ?? '', small(link(item.sourceUrl))], item.stage ?? '', badge(item.code ?? '오류', 'bad'), small(item.message ?? '')]))
      : empty('기록된 수집 오류가 없습니다.'),
    h('h2', {}, `오래된 데이터 (마지막 확인 후 ${stale.staleAfterDays}일 기준)`),
    h('p', {class:'meta'}, `가장 오래된 확인일 ${stale.oldestCheckedAt ?? '기록 없음'} · 자동 재확인이 불가능해 사람이 원문을 다시 확인해야 하는 제도 ${stale.manualRecheck}개 · 7일 넘게 대기 중인 검토 후보 ${stale.oldPending}건`),
    stale.programs.length || stale.aging.length ? table('오래된 데이터', ['제도', '마지막 확인', '지난 일수', '상태', '재확인 방법'], [...stale.programs, ...stale.aging].map(item => [
      item.title, item.checkedAt, h('td', {class:'num'}, `${item.days}일`), item.stale ? badge('기한 지남', 'bad') : badge('기한 임박', 'warn'), item.recheck === 'automatic' ? '예약 수집으로 재확인' : '사람이 원문 확인']))
      : empty('확인 기한이 지났거나 임박한 제도가 없습니다.')
  ];
}

// --- shell -------------------------------------------------------------------------------------------------------
const PANELS = {sources:renderSources, review:renderReview, history:renderHistory, health:renderHealth};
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
  $('collect').hidden = $('publish').hidden = readOnly();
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
$('collect').addEventListener('click', () => { view.returnKey = 'collect'; act('수집', async () => {
  const result = await api('/api/collect', {});
  if (result.status === 'skipped') return '다른 수집이 진행 중이어서 이번 요청은 건너뛰었습니다.';
  return `수집 완료 — 요청한 출처 ${result.collected?.length ?? 0}곳, 새 후보 ${result.newCandidates ?? 0}건, 실패 ${result.failures?.length ?? 0}건`;
}); });
$('publish').addEventListener('click', () => {
  const by = reviewer();
  if (!by) return;
  const waiting = view.data?.status.publishing.waitingToPublish ?? 0;
  openDialog('승인본 발행', [h('p', {class:'meta'}, waiting ? `승인됐지만 아직 게시되지 않은 변경 ${waiting}건을 서비스에 반영합니다.` : '발행을 기다리는 승인 건이 없습니다. 발행해도 게시 데이터가 같으면 버전은 바뀌지 않습니다.'),
    h('p', {class:'meta'}, '검증에 실패하면 아무것도 바뀌지 않고 이전 게시본이 유지됩니다. 서비스는 재빌드 없이 새 버전을 읽습니다.')], [
    ['발행', 'primary', () => act('발행', async () => { const result = await api('/api/publish', {by}); return (result.status === 'unchanged' ? '바뀐 내용이 없어 게시 버전은 그대로입니다' : `발행했습니다 — ${result.dataVersion}`) + storeNote(result.store); }), false]]);
});
start();
