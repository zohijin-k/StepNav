import {REGION_OPTIONS,EMPLOYMENT_OPTIONS} from './lib/engine.js';
import {navigationRecord,restoreNavigation,transitionNavigation,RECORD_VERSION} from './lib/navigation.js';
import {goals,destinations,optionsFor,priority,stages} from './lib/portfolio.js';

const panel = document.querySelector('#panel');
const form = document.querySelector('#profile');
const search = document.querySelector('#search');
const storage = document.querySelector('#storage');
const key = 'stepnav-local-portfolio-v1';
const escape = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const button = (action,text,style='') => `<button class="${style}" data-action="${action}">${text}</button>`;
const link = (url,text,style='') => `<a class="${style}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" href="${escape(url)}">${text} ↗</a>`;
const back = (action,text) => button(action,'← '+text,'back');
const fields = {
  residence:REGION_OPTIONS, enrollment:[['enrolled','재학 중'],['leave','휴학 중'],['graduate','졸업·비재학']],
  employment:EMPLOYMENT_OPTIONS,
  elapsed:[['early','6개월 미만'],['half','6개월 이상 ~ 1년 이내'],['over-year','12개월 초과 ~ 18개월 이내'],['later','18개월 초과']]
};
const symbols = {
  rail:'M5 15V6Q5 3 12 3T19 6V15Q19 18 16 18H8Q5 18 5 15ZM5 11H19M9 18L6 21M15 18L18 21M9 14V15M15 14V15',
  work:'M3 7H21V20H3ZM8 7V4H16V7M3 11L12 14L21 11M12 13V16',
  move:'M3 11L12 3L21 11M5 10V21H19V10M10 21V14H14V21'
};
const icon = goal => `<span class="icon ${goal}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${symbols[goal]}"/></svg></span>`;
const unknown = '공식 안내에서 확인';
const conflict = '<p class="notice">두 전입 지원금은 중복 수급할 수 없습니다. 이전 수급 이력을 확인하고 한 경로를 선택하세요.</p>';
const profile = () => Object.fromEntries(new FormData(form));
const situation = () => [...form.querySelectorAll('select')].filter(s => s.value).map(s => s.selectedOptions[0].text).join(' · ') || '현 위치 미입력';
const stage = record => stages[record.confirmed.length]?.title ?? '결과 확인 기록 완료';

async function start() {
  const response = await fetch('/policies.json',{cache:'no-store'});
  const data = await response.json();
  if (data.dataset !== 'local-portfolio' || !data.programs?.length) throw Error();
  const programs = data.programs.map(p => ({...p,routeVersion:p.checkedAt,steps:stages}));
  const find = id => programs.find(p => p.id === id);
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(key)) || {}; }
  catch { storage.textContent = '기존 기록을 읽을 수 없어 새로 시작합니다.'; }
  const state = restoreNavigation({programs,categories:[]},saved);
  const record = p => navigationRecord(state.navigation,p);
  for (const [name,options] of Object.entries(fields)) {
    const select = form.elements[name];
    select.add(new Option('미선택',''));
    for (const [value,label] of options) select.add(new Option(label,value));
    if (options.some(([value]) => value === saved.profile?.[name])) select.value = saved.profile[name];
  }
  let view = state.lastRoute ? 'guide' : 'goals';
  let goal = find(state.lastRoute)?.goal;
  if (goal) search.value = goals[goal].name;
  function save() {
    try {
      localStorage.setItem(key,JSON.stringify({...state,recordVersion:RECORD_VERSION,profile:profile()}));
    } catch { storage.textContent = '기기에 저장할 수 없습니다. 페이지를 닫으면 기록이 사라질 수 있습니다.'; }
  }
  function transition(p,type,stepId) {
    const result = transitionNavigation(p,record(p),{type,stepId});
    if (!result.ok) {
      storage.textContent = '진행 기록을 변경하지 못했습니다. 내 진행 기록에서 현재 단계를 다시 확인해 주세요.';
      return;
    }
    state.navigation[p.id] = result.record;
    save();
  }
  function show(next,focus=true) {
    view = next;
    const last = find(state.lastRoute);
    document.querySelector('#resume').innerHTML = last && view === 'goals' && record(last).phase !== 'completed'
      ? button('choose:'+last.id,'이어보기 · '+escape(last.title)+'<br>'+stage(record(last)),'resume') : '';
    if (view === 'goals') {
      const matches = destinations(programs,search.value);
      panel.innerHTML = `<p class="kicker">목적지 선택</p><h2>어떤 도움이 필요한가요?</h2>
        <p class="muted">목표를 선택하면 내 상황에 맞춰 확인할 순서를 안내합니다.</p>
        <div class="list">${matches.map(id => {
          const paths = programs.filter(p => p.goal === id);
          return button('goal:'+id,icon(id)+`<span><strong>${goals[id].name}</strong>
            <small>${paths.map(p=>escape(p.title)).join(' · ')}</small></span><b>${paths.length}개 경로 ›</b>`,'destination-card');
        }).join('') || '<p>일치하는 목적지가 없습니다. 다른 목표나 정책명을 검색해 주세요.</p>'}</div>`;
    } else if (view === 'compare') {
      const options = optionsFor(programs,goal,profile());
      const multiple = options.length > 1;
      panel.innerHTML = back('home','목적지 선택')+`<h2>${goals[goal].name}</h2><p class="context">${situation()}</p>
        <h3>${multiple ? '경로 '+options.length+'개 비교' : '경로 1개'}</h3>
        ${multiple && goal === 'move' ? conflict : ''}
        ${multiple ? '<nav class="overview" aria-label="경로별 확인 순서">'+options.map(({program:p,key,label}) =>
          `<a href="#${p.id}">${escape(p.title)} <span class="badge ${key}">${label}</span></a>`).join('')+'</nav>' : ''}
        <div class="choices">${options.map(({program:p,key,label,reason}) => `
          <article class="choice" id="${p.id}" tabindex="-1">
            ${multiple ? '<span class="badge '+key+'">'+label+'</span>' : ''}
            <h3>${escape(p.title)}</h3>
            <p class="reason">${reason}</p>
            <p class="period">검토 당시 신청 기간 · ${escape(p.schedule)}</p>
            <details><summary>자격 · 지원 내용 · 준비서류</summary>${facts(p,false)}</details>
            <p class="source">${link(p.notice,p.source)} · ${p.checkedAt} 확인<br>현재 접수 여부 · ${unknown}</p>
            ${button('choose:'+p.id,record(p).phase === 'ready' ? '이 경로 선택 →' : '이 경로 이어보기 →','primary')}
          </article>`).join('')}</div>`;
    } else if (view === 'guide') {
      guide(last);
    } else {
      const tracked = programs.filter(p => record(p).phase !== 'ready');
      panel.innerHTML = back('home','목적지 선택')+'<h2>내 진행 기록</h2><p>직접 체크한 기록입니다. 기관의 접수·선발 결과와 연동되지 않습니다.</p>'+
        (tracked.map(p => button('choose:'+p.id,escape(p.title)+'<small>'+stage(record(p))+'</small>','resume')).join('') || '<p>아직 선택한 경로가 없습니다.</p>')+
        button('clear','내 상황과 기록 모두 지우기','back');
    }
    if (focus) {
      panel.focus({preventScroll:true});
      panel.scrollIntoView({block:'start'});
    }
  }
  function facts(p,full=true) {
    const documents = p.goal === 'rail' ? '재학·재직 및 정기권 이용 내역 증빙. 세부 서류는 '+unknown : unknown;
    const rows = [['지원 대상·자격',p.eligibility],['지원 내용',p.benefit],['준비서류',documents]];
    if (full) rows.push(['검토 당시 신청 기간',p.schedule],['현재 접수 여부',unknown]);
    return '<dl>'+rows.map(([label,value]) => '<dt>'+label+'</dt><dd>'+escape(value)+'</dd>').join('')+'</dl>'+
      (full ? `<p class="source">${escape(p.publisher)} · ${link(p.notice,p.source)}<br>자료 확인일 ${p.checkedAt} · 실시간 정보 아님</p>` : '');
  }
  function guide(p) {
    const r = record(p);
    const i = r.confirmed.length;
    const step = stages[i];
    const advice = priority(p,profile());
    const wait = advice.key === 'wait' && i < 2;
    const opened = r.opened.includes('apply');
    const task = [advice.reason,escape(p.procedure),'신청한 기관의 공식 서비스 또는 안내받은 방법으로 결과를 확인하세요.'][i];
    const header = back('compare',goals[p.goal].name)+`<h2>${escape(p.title)}</h2>
      <p class="context">현 위치 · ${situation()} · ${stage(r)}</p>
      ${p.goal === 'move' ? '<small>두 전입 지원금은 중복 수급할 수 없습니다.</small>' : ''}
      <ol>${stages.map((s,n) => `<li class="${n<i?'done':n===i?'active':''}" ${n===i?'aria-current="step"':''}><b>${n<i?'✓':n+1}</b>${s.title}</li>`).join('')}</ol>`;
    if (r.phase === 'rerouting') {
      panel.innerHTML = header + `<article class="task">
        <h3 role="status">정책 정보가 바뀌었어요</h3>
        <p>이전에 체크한 단계는 그대로예요. ${escape(p.checkedAt)}에 검토한 내용을 확인하고 현재 단계부터 이어가세요.</p>
        ${facts(p)}
        <p>신청 방법 · ${escape(p.procedure)}</p>
        <div class="actions">${button('resume','변경 내용 확인 후 이어가기','primary')}</div>
      </article>`;
      return;
    }
    panel.innerHTML = header + `
      <article class="task">
        <p class="kicker">${step ? '지금 할 일' : '내 진행 기록'}</p>
        <h3>${wait ? advice.label : stage(r)}</h3>
        <p>${wait ? advice.reason : task ?? '결과를 확인했다고 직접 기록했습니다.'}</p>
        ${i===0 && !wait ? '<p>'+escape(p.procedure)+'</p>' : ''}
        <p>현재 접수 여부 · ${unknown}</p>
        ${i >= 2 ? '<p>내가 기록한 신청 여부 · 신청함</p>' : ''}
        ${opened && i===1 ? '<p class="notice">신청처를 열었습니다. 실제로 신청했다면 아래에 기록하세요.</p>' : ''}
        <div class="actions">${link(p.apply,opened?'공식 신청처 다시 열기':'공식 신청처 열기','official')}
        ${step && !wait ? button('confirm:'+step.id,step.action,'primary') : ''}</div>
        <p class="next">${wait ? '다음 행동 · 6개월 경과 후 현 위치를 수정하세요.' : stages[i+1] ? '다음 행동 · '+stages[i+1].title : step ? '다음 행동 · 확인 후 이곳에 직접 기록하세요.' : '모든 단계를 기록했습니다.'}</p>
        <small>직접 체크한 진행 기록입니다. 기관의 신청 접수나 승인 결과를 뜻하지 않습니다.</small>
        ${i ? button('undo','이전 체크 취소','back') : ''}
      </article>
      <h3>신청 전 확인 사항</h3>${facts(p)}
      <p>신청 방법 · ${escape(p.procedure)}</p>`;
    panel.querySelector('.official').addEventListener('click',() => {
      transition(p,'open','apply');
      // Keep the anchor alive through the browser's default new-tab action.
      setTimeout(() => { if (view === 'guide' && state.lastRoute === p.id) show('guide',false); },0);
    });
  }
  function choose(p) {
    if (location.hash) history.replaceState(null,'',location.pathname);
    goal = p.goal;
    search.value = goals[goal].name;
    state.lastRoute = p.id;
    const phase = record(p).phase;
    if (phase === 'ready') transition(p,'start');
    else if (phase === 'paused') transition(p,'resume');
    else save();
    show('guide');
  }
  function results(focus) {
    const matches = destinations(programs,search.value);
    goal = matches.length === 1 ? matches[0] : null;
    show(goal ? 'compare' : 'goals',focus);
  }
  function home() { search.value=''; show('goals'); }
  document.querySelector('#home').onclick = event => { event.preventDefault(); home(); };
  document.querySelector('#history').onclick = () => show('history');
  form.onsubmit = event => {event.preventDefault();results(true);};
  form.onchange = event => { if (event.target !== search) { save(); show(view,false); } };
  search.oninput = () => results(false);
  document.addEventListener('click',event => {
    const control = event.target.closest('button[data-action]');
    if (!control) return;
    const [action,id] = control.dataset.action.split(':');
    const p = find(state.lastRoute);
    switch (action) {
      case 'home': home(); break;
      case 'goal': goal=id; search.value=goals[id].name; show('compare'); break;
      case 'compare': show('compare'); break;
      case 'choose': choose(find(id)); break;
      case 'resume': transition(p,'resume'); show('guide'); break;
      case 'confirm': transition(p,'confirm',id); show('guide'); break;
      case 'undo':
        transition(p,'reopen',record(p).confirmed.at(-1));
        if (record(p).phase === 'paused') transition(p,'resume');
        show('guide'); break;
      case 'clear':
        if (confirm('이 브라우저의 StepNav 포트폴리오 기록을 모두 지울까요?')) {
          localStorage.removeItem(key); location.reload();
        }
    }
  });
  show(view,Boolean(state.lastRoute));
}

start().catch(() => {panel.textContent='승인된 정책을 불러올 수 없습니다. 로컬 빌드와 저장 기록을 확인해 주세요.';});
