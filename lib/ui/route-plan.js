import {STRATEGIES} from '../welfare-router.js';
import {icon} from './icons.js';
import {esc} from './markup.js';

const stopStatus={route_completed:['경로 완료','matched'],conditional:['선행 절차 후 가능','check'],matched:['입력 조건과 맞아요','matched'],check:['추가 확인 필요','check']};
export const focusOptions=[['balanced','균형 추천'],['urgent','마감 우선'],['simple','간편 경로'],['certain','확실성 우선']];
export const focusDescription={balanced:'조건·기한·신청 절차를 함께 비교해요.',urgent:'접수 마감이 가까운 제도를 먼저 고려해요.',simple:'남은 신청 단계가 적은 경로를 먼저 고려해요.',certain:'공식 자료로 확인된 조건과 제도 관계에 무게를 둬요.'};

export function certaintyBadge(certainty){
  return `<span class="certainty-badge ${certainty}" title="${certainty==='confirmed'?'공식 자료에 명시된 관계예요.':'공식 자료에서 확정되지 않은 관계예요. 담당 부서에 확인해 주세요.'}">${certainty==='confirmed'?'공식 확인':'확인 필요'}</span>`;
}
export function planStop(stop,route,last,scope,missingDocs){
  const [label,tone]=stopStatus[stop.status]||[stop.status,'check'];
  const current=route.position.current===stop.programId;
  const role=stop.status==='route_completed'?'지나온 제도':current?'다음 행동':last?'최종 목표':stop.role==='prerequisite'?'선행 절차':'경유 제도';
  const docs=stop.documents.items.length?stop.documents.items.map(esc).join(', '):esc(missingDocs);
  return `<li class="plan-stop ${stop.status==='route_completed'?'is-done':''} ${current?'is-current':''}" ${current?'aria-current="step"':''} data-program="${esc(stop.programId)}">
    <span class="stop-symbol">${stop.status==='route_completed'?icon('check'):stop.order}</span>
    <div class="plan-stop-body">
      <p class="plan-stop-role">${esc(role)}</p>
      <h3><button class="card-title" data-action="route" data-id="${esc(stop.programId)}">${esc(stop.title)}</button></h3>
      <p class="plan-stop-meta"><span class="status-text ${tone}">${esc(label)}</span>${scope?`<span class="policy-scope">${esc(scope)}</span>`:''}<span>${esc(stop.deadline.days!==null?`마감 ${stop.deadline.label}`:stop.deadline.label)}</span><span>${stop.steps}단계</span>${stop.leadDays?`<span>최소 ${stop.leadDays}일 전 예약</span>`:''}</p>
      <p class="plan-stop-progress">StepNav 확인 ${stop.progress.confirmed}/${stop.progress.total}단계 · 공식 접수·결과 미확인</p>
      ${current&&stop.progress.nextStepTitle?`<p class="plan-next-action"><span>다음 행동</span> ${esc(stop.progress.nextStepTitle)}</p>`:''}
      <ul class="plan-reasons">${stop.reasons.slice(0,3).map(r=>`<li>${esc(r.label)}</li>`).join('')}</ul>
      ${stop.warnings.length?`<ul class="plan-warnings">${stop.warnings.map(w=>`<li class="${w.certainty}">${certaintyBadge(w.certainty)}<span>${esc(w.label)}</span></li>`).join('')}</ul>`:''}
      <p class="plan-docs"><span>준비 서류</span> ${docs}</p>
    </div>
  </li>`;
}
const factorLabels=[['eligibility','입력 조건 일치'],['urgency','마감 임박도'],['benefit','신청형 제도 여부'],['simplicity','절차 간편도'],['preference','목적 관련성'],['certainty','공식 확인 비율']];
// The six route factors (0–100) and the weights of the chosen priority. "신청형 제도 여부" scores the program
// kind (application / service / guide); benefit amounts are never estimated or scored.
function routeGrounds(r){
  const strategy=STRATEGIES.find(x=>x.id===r.strategy)||STRATEGIES[0];
  return `<div class="route-grounds"><p class="route-grounds-title">점수 근거 · ${esc(strategy.label)} 가중치</p><dl>${factorLabels.map(([key,label])=>`<div><dt>${label}<small>×${strategy.weights[key]}</small></dt><dd><span class="factor-bar" style="--value:${Math.max(0,Math.min(100,r.factors[key]))}%"></span>${r.factors[key]}</dd></div>`).join('')}</dl><p>각 항목은 0–100이에요. 혜택 금액과 처리 기간은 공식 자료로 확인되지 않아 점수에 쓰지 않아요.</p></div>`;
}
export function replanBanner(plan, title){
  const r=plan.replan;
  if(r?.catalogRefreshed)return `<p class="replan-note" role="status">${icon('info')}<span>공식 데이터가 갱신됐어요(${esc(r.catalogRefreshed.to)}). 남은 경로와 단계 기록은 그대로예요.</span></p>`;
  if(!r||!r.required)return '';
  const replacements=[...new Set(r.replacements.flatMap(entry=>entry.to))];
  return `<section class="replan-banner" role="status" aria-labelledby="replan-title">
    <h2 id="replan-title">${icon('route')}경로를 다시 찾았어요</h2>
    <ul class="replan-changes">${r.changes.map(c=>`<li><strong>${esc(c.programId?title(c.programId):'공식 데이터')}</strong> ${esc(c.label)}</li>`).join('')}</ul>
    ${replacements.length?`<p class="replan-replacement"><strong>대체 제도</strong> ${replacements.map(id=>esc(title(id))).join(', ')}</p>`:''}
    ${r.preserved.length?`<p class="replan-preserved"><strong>진행 기록 유지</strong> ${r.preserved.map(x=>`${esc(x.title)} ${x.confirmed}/${x.total}단계`).join(' · ')}</p>`:''}
    ${plan.routes.length?'<button class="button primary" data-action="accept-replan">새 경로로 계속</button>':''}
  </section>`;
}

export function routeCards(routes,route,continuing){
  return routes.map(r=>{
    const selected=r===route, deadline=r.metrics.earliestDeadline;
    return `<li><article class="plan-route-card ${selected?'selected':''} ${r.recommended?'recommended':''}" data-route="${esc(r.id)}">
      <button class="plan-route-select" data-action="start-journey" data-id="${esc(r.id)}" ${r.position.current?'':'disabled'}>
        <span class="plan-route-label">${r.recommended?`<em>추천</em>`:''}${esc(r.label)}</span>
        <span class="journey-chain">${r.stops.map(s=>esc(s.title)).join(' → ')}</span>
        <span class="plan-route-metrics">제도 ${r.stops.length}개 · 남은 ${r.metrics.remainingSteps}단계${deadline?` · 마감 ${esc(deadline.label)}`:''}</span>
        <span class="plan-go">${!r.position.current?'단계 확인 완료':selected&&continuing?'안내 이어가기':'이 경로로 안내 시작'}${icon('chevron')}</span>
      </button>
      <details class="plan-tradeoffs"><summary>장점 ${r.pros.length} · 확인할 점 ${r.cons.length}${icon('down')}</summary>
        <ul class="pros">${r.pros.map(t=>`<li>${icon('check')}<span>${esc(t)}</span></li>`).join('')}</ul>
        <ul class="cons">${r.cons.map(t=>`<li>${icon('info')}<span>${esc(t)}</span></li>`).join('')}</ul>
        <button class="text-button" data-action="select-plan-route" data-id="${esc(r.id)}" aria-pressed="${selected}">${icon('route')}지도와 신청 순서 보기</button>
        ${routeGrounds(r)}
      </details>
    </article></li>`;
  }).join('');
}
