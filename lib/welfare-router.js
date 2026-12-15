// Personalized Welfare Routing Engine.
// Pure, deterministic functions shared by the browser, the Worker and the tests.
// FastAPI carries a line-by-line port (backend/router.py) that is checked against this file.
// Integer arithmetic only, explicit tie-breakers only: the same input always yields the same plan.
import {studentFacts, evaluate, searchKey, policyScope, programInSchool, regionalProfile} from './engine.js';

export const ROUTER_VERSION = '1.1.0'; // 1.1: reviewed retirements (Welfare Data Pipeline)
const NO_DEADLINE = 99999;
const POOL_LIMIT = 8;
const FACTOR_KEYS = ['eligibility','urgency','benefit','simplicity','preference','certainty'];

export const STRATEGIES = [
  {id:'balanced', label:'균형 추천', maxStops:4, coverage:4,
    weights:{eligibility:3, urgency:2, benefit:2, simplicity:1, preference:3, certainty:2}},
  {id:'urgent', label:'마감 우선', maxStops:4, coverage:3,
    weights:{eligibility:2, urgency:6, benefit:1, simplicity:1, preference:2, certainty:1}},
  {id:'simple', label:'간편 경로', maxStops:2, coverage:0,
    weights:{eligibility:2, urgency:1, benefit:1, simplicity:6, preference:2, certainty:2}},
  {id:'certain', label:'확실성 우선', maxStops:3, coverage:2,
    weights:{eligibility:4, urgency:1, benefit:1, simplicity:1, preference:2, certainty:6}}
];
const strategyById = id => STRATEGIES.find(s => s.id === id);

export const OFFICIAL_NOTICE = '경로 완료는 StepNav 안에서 단계를 확인했다는 뜻이에요. 공식 신청 접수와 승인·선발 결과는 각 공식 서비스에서 확인해야 해요.';
const valueLabels = {
  enrollment:{enrolled:'재학', leave:'휴학', graduate:'졸업'},
  year:{1:'1학년', 2:'2학년', 3:'3학년', 4:'4학년', 5:'5학년 이상'}
};
const fieldLabels = {enrollment:'학적', year:'학년', major:'전공·모집 구분'};
const benefitLabels = {application:'선발·신청형 지원', service:'이용 서비스', guide:'정보 안내 경로'};
const changeLabels = {
  program_removed:'공식 데이터에서 제도가 빠졌어요.',
  deadline_passed:'신청 기한이 지났어요.',
  not_open:'아직 접수가 시작되지 않았어요.',
  profile_changed:'바뀐 내 상황이 공식 지원 조건과 맞지 않아요.',
  condition_changed:'공식 데이터의 지원 조건이 바뀌어 현재 상황과 맞지 않아요.',
  catalog_updated:'공식 데이터가 갱신되어 경로를 다시 계산했어요.',
  steps_changed:'공식 신청 단계가 바뀌어 일치하는 확인 기록까지만 유지했어요.',
  cycle:'선행 조건이 서로를 기다리는 순환 구조라 완료할 수 없어요.',
  deadline_unreachable:'확인된 최소 준비 기간으로는 마감 전에 완료할 수 없어요.',
  retired:'학교의 공식 안내가 종료됐어요.'
};

// ---------------------------------------------------------------- utilities
const floorDiv = (a, b) => Math.floor(a / b);
const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const uniq = values => [...new Set(values)];

function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function relationsOf(catalog) {
  return Array.isArray(catalog.relations) ? catalog.relations : [];
}

/** Progress is read from the navigation record's ordered step IDs (same rule as navigation.js). */
export function progressOf(program, record) {
  const ids = new Set(Array.isArray(record?.confirmed) ? record.confirmed : []);
  let confirmed = 0;
  for (const step of program.steps) {
    if (!ids.has(step.id)) break;
    confirmed += 1;
  }
  const total = program.steps.length;
  const started = ['active','paused','rerouting'].includes(record?.phase);
  const state = total > 0 && confirmed === total ? 'route_completed' : confirmed > 0 || started ? 'in_progress' : 'not_started';
  const next = program.steps[confirmed] ?? null;
  return {state, confirmed, total, nextStepId:next ? next.id : null, nextStepTitle:next ? next.title : null};
}

function effectImpact(effect, program) {
  const rule = (program.rules || []).find(r => r.field === effect.field);
  if (!rule) return null;
  if (rule.allowed.includes(effect.value)) return 'allowed';
  if ((rule.excluded || []).includes(effect.value)) return 'excluded';
  return 'unknown';
}

const effectText = effect => `${fieldLabels[effect.field] || effect.field} ‘${valueLabels[effect.field]?.[effect.value] || effect.value}’`;

// ---------------------------------------------------------------- graph
/** Strongly connected components of confirmed and unknown `requires` relations: every cycle in the catalog. */
export function dependencyCycles(catalog, {onlyConfirmed = false} = {}) {
  const edges = new Map();
  for (const relation of relationsOf(catalog)) {
    if (relation.type !== 'requires' || (onlyConfirmed && relation.certainty !== 'confirmed')) continue;
    if (!edges.has(relation.from)) edges.set(relation.from, []);
    edges.get(relation.from).push(relation.to);
  }
  const nodes = uniq([...edges.keys(), ...[...edges.values()].flat()]).sort(byId);
  for (const list of edges.values()) list.sort(byId);
  const index = new Map(), low = new Map(), stack = [], onStack = new Set(), cycles = [];
  let counter = 0;
  const visit = node => {
    index.set(node, counter); low.set(node, counter); counter += 1;
    stack.push(node); onStack.add(node);
    for (const next of edges.get(node) || []) {
      if (!index.has(next)) {
        visit(next);
        low.set(node, Math.min(low.get(node), low.get(next)));
      } else if (onStack.has(next)) low.set(node, Math.min(low.get(node), index.get(next)));
    }
    if (low.get(node) === index.get(node)) {
      const component = [];
      let member;
      do {
        member = stack.pop();
        onStack.delete(member);
        component.push(member);
      } while (member !== node);
      const selfLoop = (edges.get(node) || []).includes(node);
      if (component.length > 1 || selfLoop) cycles.push(component.sort(byId));
    }
  };
  for (const node of nodes) if (!index.has(node)) visit(node);
  return cycles.sort((a, b) => byId(a[0], b[0]));
}

function findCycle(nodes, edges) {
  const order = [...nodes].sort(byId);
  const state = new Map();
  for (const start of order) {
    if (state.has(start)) continue;
    const path = [];
    const walk = node => {
      state.set(node, 'open');
      path.push(node);
      for (const next of [...(edges.get(node) || [])].sort(byId)) {
        if (!nodes.has(next)) continue;
        if (state.get(next) === 'open') return path.slice(path.indexOf(next));
        if (!state.has(next)) {
          const found = walk(next);
          if (found) return found;
        }
      }
      state.set(node, 'done');
      path.pop();
      return null;
    };
    const cycle = walk(start);
    if (cycle) {
      const first = cycle.indexOf([...cycle].sort(byId)[0]);
      return [...cycle.slice(first), ...cycle.slice(0, first)];
    }
  }
  return null;
}

// ---------------------------------------------------------------- goal matching
function goalMatch(catalog, program, destination) {
  const key = searchKey(destination);
  if (!key) return null;
  const fields = [program.title, ...program.tags, program.summary].map(searchKey);
  if (fields.some(field => field.includes(key))) return {code:'direct', label:'목적이 제도명·검색어·안내 내용과 일치해요.'};
  for (const category of catalog.categories) {
    for (const term of category.terms) {
      const termKey = searchKey(term);
      if (term && key.includes(termKey) && fields.some(field => field.includes(termKey))) {
        return {code:'related', label:`안내에 ‘${term}’이 포함돼요.`};
      }
    }
  }
  return null;
}

function normalizeGoal(goal = {}) {
  return {
    destination:String(goal.destination ?? '').trim().slice(0, 180),
    targets:Array.isArray(goal.targets) ? uniq(goal.targets.filter(id => typeof id === 'string')).slice(0, 12) : [],
    category:typeof goal.category === 'string' && goal.category ? goal.category : 'all'
  };
}

function normalizePreferences(preferences = {}) {
  const focus = strategyById(preferences.focus) ? preferences.focus : 'balanced';
  const maxStops = Number.isInteger(preferences.maxStops) && preferences.maxStops >= 1 && preferences.maxStops <= 6 ? preferences.maxStops : null;
  const avoid = Array.isArray(preferences.avoid) ? uniq(preferences.avoid.filter(id => typeof id === 'string')).sort(byId) : [];
  return {focus, maxStops, avoid};
}

function profileFacts(profile = {}) {
  return {
    schoolId:profile.schoolId || '', enrollment:profile.enrollment || '', year:profile.year || '', major:profile.major || '',
    ...(profile.schoolId==='national-students'?studentFacts(profile):{}),
    interests:Array.isArray(profile.interests) ? [...profile.interests].sort(byId) : [], ...regionalProfile(profile)
  };
}

// ---------------------------------------------------------------- factors
function factorsFor(program, evaluation, relevance) {
  const unknown = evaluation.conditions.filter(c => c.state === 'unknown').length;
  const confirmed = evaluation.conditions.filter(c => c.state === 'eligible').length;
  const total = evaluation.conditions.length;
  const days = evaluation.availability === 'open' ? evaluation.deadline.days : null;
  const eligibility = evaluation.eligibility === 'eligible' ? 100 : evaluation.eligibility === 'unknown' ? Math.max(30, 70 - 10 * unknown) : 20;
  const urgency = days === null ? 10 : days <= 3 ? 100 : days <= 7 ? 80 : days <= 14 ? 60 : days <= 30 ? 40 : 25;
  const benefit = {application:80, service:60, guide:30}[program.kind] ?? 30;
  const checklist = program.steps.reduce((sum, step) => sum + step.checklist.length, 0);
  const cost = program.steps.length * 12 + checklist * 3 + (program.documents?.length || 0) * 6 + unknown * 6;
  const simplicity = Math.max(0, 100 - cost);
  const certainty = Math.max(0, (total ? floorDiv(100 * confirmed, total) : 20) - (evaluation.availability === 'unverified' ? 15 : 0));
  return {eligibility, urgency, benefit, simplicity, preference:relevance, certainty};
}

function weighted(factors, weights) {
  const total = FACTOR_KEYS.reduce((sum, key) => sum + weights[key], 0);
  return floorDiv(FACTOR_KEYS.reduce((sum, key) => sum + factors[key] * weights[key], 0), total);
}

function reasonsFor(program, candidate) {
  const {evaluation:e, match, interest} = candidate;
  const reasons = [];
  if (candidate.conditional) reasons.push({code:'conditional', label:`선행 절차를 마치고 공식 승인되면 지원 조건과 맞아요.`});
  else if (e.eligibility === 'eligible') reasons.push({code:'eligible', label:'입력한 상황이 공식 지원 조건과 맞아요.'});
  else reasons.push({code:'unknown', label:`추가 확인이 필요한 조건 ${e.missing.length}개 · 자격을 확정하지 않았어요.`});
  if (e.availability === 'open' && e.deadline.days !== null) reasons.push({code:'deadline', label:`신청 마감 ${e.deadline.label}`});
  if (match) reasons.push({code:match.code, label:match.label});
  if (interest) reasons.push({code:'interest', label:'설정한 관심 분야예요.'});
  reasons.push({code:'benefit', label:`${benefitLabels[program.kind] || '안내'} · 혜택 규모는 공식 확인 전까지 정하지 않아요.`});
  return reasons;
}

// ---------------------------------------------------------------- candidate pool
function classify(catalog, program, profile, now, progress) {
  const evaluation = evaluate(program, profile, now);
  const state = progress.state;
  if (state === 'route_completed') return {status:'done', evaluation};
  // A reviewed retirement (Welfare Data Pipeline) is reported as such, not as an ordinary deadline.
  if (program.retired) return {status:'excluded', code:'retired', evaluation};
  if (evaluation.availability === 'closed') return {status:'excluded', code:'deadline_passed', evaluation};
  if (evaluation.availability === 'upcoming') return {status:'excluded', code:'not_open', evaluation};
  if (evaluation.eligibility !== 'ineligible') return {status:'routable', evaluation};
  // An explicit mismatch can still be reachable when a confirmed status change (e.g. 복학) produces an allowed value.
  const enablers = [];
  for (const condition of evaluation.conditions.filter(c => c.state === 'ineligible')) {
    const rule = program.rules.find(r => r.field === condition.field);
    if (!rule) return {status:'excluded', code:'ineligible', evaluation};
    const options = relationsOf(catalog)
      .filter(r => r.type === 'status_effect' && r.certainty === 'confirmed' && r.field === condition.field && rule.allowed.includes(r.value))
      .map(r => ({relation:r, program:catalog.programs.find(p => p.id === r.program)}))
      .filter(option => option.program && programInSchool(option.program, profile.schoolId || program.schoolId) && option.program.id !== program.id)
      .filter(option => {
        // The enabling procedure must explicitly list the current value (e.g. 복학 is for 휴학생), not merely leave it unknown.
        const e = evaluate(option.program, profile, now);
        const own = e.conditions.find(c => c.field === condition.field);
        return own?.state === 'eligible' && e.eligibility !== 'ineligible' && !['closed','upcoming'].includes(e.availability);
      })
      .sort((a, b) => byId(a.program.id, b.program.id));
    if (!options.length) return {status:'excluded', code:'ineligible', evaluation};
    enablers.push(options[0]);
  }
  return {status:'conditional', evaluation, enablers};
}

function buildPool(catalog, input) {
  const {profile, goal, preferences, progress, now} = input;
  const schoolId = profile.schoolId || catalog.schools[0].id;
  const interests = new Set(profile.interests || []);
  const targets = new Set(goal.targets);
  const avoid = new Set(preferences.avoid);
  const excluded = [], candidates = [];
  for (const program of catalog.programs) {
    if (!programInSchool(program, schoolId)) continue;
    if (goal.category !== 'all' && program.category !== goal.category) continue;
    const match = goalMatch(catalog, program, goal.destination);
    const record = progressOf(program, progress[program.id]);
    const wanted = targets.size ? targets.has(program.id) : goal.destination ? Boolean(match)
      : goal.category !== 'all' || interests.has(program.category);
    if (!wanted) continue;
    // Retired programs leave discovery like recommend(); one already in progress stays visible with its reason.
    if (program.retired && record.state === 'not_started') continue;
    if (avoid.has(program.id)) {
      excluded.push({programId:program.id, code:'avoided', label:'경로에서 제외하도록 선택했어요.'});
      continue;
    }
    const interest = interests.has(program.category);
    const relevance = Math.min(100, (match?.code === 'direct' ? 70 : match ? 45 : 40) + (interest ? 30 : 0));
    const verdict = classify(catalog, program, profile, now, record);
    if (verdict.status === 'excluded') {
      const label = verdict.code === 'ineligible' ? verdict.evaluation.conflicts[0] || changeLabels.profile_changed : changeLabels[verdict.code];
      excluded.push({programId:program.id, code:verdict.code, label});
      continue;
    }
    candidates.push({
      program, evaluation:verdict.evaluation, match, interest, relevance, progress:record,
      done:verdict.status === 'done', conditional:verdict.status === 'conditional', enablers:verdict.enablers || [],
      factors:factorsFor(program, verdict.evaluation, relevance)
    });
  }
  const rank = c => (c.progress.state === 'not_started' ? 1 : 0);
  candidates.sort((a, b) => rank(a) - rank(b) || b.relevance - a.relevance || byId(a.program.id, b.program.id));
  for (const dropped of candidates.slice(POOL_LIMIT)) {
    excluded.push({programId:dropped.program.id, code:'pool_limit', label:'관련도가 더 높은 제도를 먼저 비교했어요.'});
  }
  return {candidates:candidates.slice(0, POOL_LIMIT), excluded};
}

// ---------------------------------------------------------------- route assembly
function prerequisiteCandidate(catalog, program, input) {
  const record = progressOf(program, input.progress[program.id]);
  const verdict = classify(catalog, program, input.profile, input.now, record);
  if (verdict.status === 'excluded' || verdict.status === 'conditional') return {blocked:verdict.code || 'ineligible', evaluation:verdict.evaluation};
  return {
    program, evaluation:verdict.evaluation, match:null, interest:false, relevance:0, progress:record,
    done:verdict.status === 'done', conditional:false, enablers:[], factors:factorsFor(program, verdict.evaluation, 0)
  };
}

function assemble(catalog, input, picked) {
  const relations = relationsOf(catalog);
  const stops = new Map(picked.map(c => [c.program.id, {...c, role:'goal', dependsOn:new Set(), warnings:[], viaRelations:new Set()}]));
  const blocked = [];
  // Close over prerequisites: confirmed `requires` relations and enabling status effects.
  const queue = [...stops.keys()].sort(byId);
  while (queue.length) {
    const id = queue.shift();
    const stop = stops.get(id);
    const needs = [
      ...relations.filter(r => r.type === 'requires' && r.to === id && r.certainty === 'confirmed').map(r => ({from:r.from, relation:r.id})),
      ...stop.enablers.map(option => ({from:option.program.id, relation:option.relation.id}))
    ];
    for (const need of needs) {
      stop.dependsOn.add(need.from);
      stop.viaRelations.add(need.relation);
      if (stops.has(need.from)) continue;
      const program = catalog.programs.find(p => p.id === need.from);
      const candidate = program && programInSchool(program, input.profile.schoolId) ? prerequisiteCandidate(catalog, program, input) : {blocked:'program_removed'};
      if (candidate.blocked) {
        blocked.push({programId:id, code:'blocked_prerequisite', label:`선행 제도 ‘${program?.title || need.from}’을 지금 진행할 수 없어요.`});
        continue;
      }
      stops.set(need.from, {...candidate, role:'prerequisite', dependsOn:new Set(), warnings:[], viaRelations:new Set()});
      queue.push(need.from);
    }
    for (const r of relations.filter(r => r.type === 'requires' && r.to === id && r.certainty === 'unknown')) {
      const from = catalog.programs.find(p => p.id === r.from);
      stop.warnings.push({code:'possible_prerequisite', certainty:'unknown', relation:r.id, label:r.note || `‘${from?.title || r.from}’이 먼저 필요한지 공식 자료로 확인되지 않았어요.`});
    }
  }
  for (const entry of blocked) stops.delete(entry.programId);

  // Ordering edges: prerequisite -> dependent, and "do before the status change" for confirmed exclusions.
  const edges = new Map([...stops.keys()].map(id => [id, new Set()]));
  for (const [id, stop] of stops) for (const from of stop.dependsOn) if (stops.has(from)) edges.get(from).add(id);
  const ids = [...stops.keys()].sort(byId);
  for (const effectId of ids) {
    const effectStop = stops.get(effectId);
    for (const effect of relations.filter(r => r.type === 'status_effect' && r.program === effectId)) {
      for (const otherId of ids) {
        if (otherId === effectId) continue;
        const other = stops.get(otherId);
        const impact = effectImpact(effect, other.program);
        if (!impact || impact === 'allowed') continue;
        const after = `‘${effectStop.program.title}’의 공식 승인으로 ${effectText(effect)} 상태가 되면`;
        if (impact === 'excluded' && effect.certainty === 'confirmed') {
          if (other.done) continue;
          if (effectStop.done) {
            other.warnings.push({code:'status_conflict', certainty:'confirmed', relation:effect.id, label:`${after} 이 제도의 공식 지원 대상이 아니에요. 내 상황을 확인해 주세요.`});
            continue;
          }
          edges.get(otherId).add(effectId);
          other.viaRelations.add(effect.id);
          other.warnings.push({code:'status_conflict', certainty:'confirmed', relation:effect.id, label:`${after} 지원 대상이 아니에요. 그 전에 진행하도록 배치했어요.`});
        } else {
          other.warnings.push({code:'status_unknown', certainty:'unknown', relation:effect.id, label:`${after} 이용 가능 여부가 공식 자료로 확인되지 않았어요.`});
        }
      }
    }
  }
  // Benefit limits and exclusivity among chosen stops.
  const routeWarnings = [];
  for (const r of relations.filter(r => (r.type === 'exclusive' || r.type === 'benefit_limit'))) {
    const present = r.programs.filter(id => stops.has(id));
    if (present.length < 2) continue;
    const titles = present.map(id => `‘${stops.get(id).program.title}’`).join('·');
    const label = r.type === 'exclusive'
      ? `${titles} 중복 수혜 제한 여부가 공식 자료로 확인되지 않았어요.`
      : `${titles}: ${r.note}`;
    routeWarnings.push({code:r.type, certainty:r.certainty, relation:r.id, programs:present, title:r.title || (r.type === 'exclusive' ? '중복 수혜 제한' : '수혜 제한'), label, source:r.source});
  }
  const mixed = [...stops.values()].filter(stop => ['regional','national'].includes(policyScope(stop.program)));
  if (mixed.length && mixed.length < stops.size) {
    routeWarnings.push({code:'cross_scope_overlap', certainty:'unknown', programs:ids,
      label:'교내외 지원을 함께 검토할 때 중복 수혜 조건은 각 공식 기관에서 확인해 주세요.'});
  }
  return {stops, edges, blocked, routeWarnings};
}

function order(stops, edges) {
  const indegree = new Map([...stops.keys()].map(id => [id, 0]));
  for (const targets of edges.values()) for (const id of targets) indegree.set(id, indegree.get(id) + 1);
  const stateRank = {route_completed:0, in_progress:1, not_started:2};
  const own = id => {
    const e = stops.get(id).evaluation;
    return e.availability === 'open' && e.deadline.days !== null ? e.deadline.days : NO_DEADLINE;
  };
  // A prerequisite inherits the earliest deadline of everything waiting for it.
  const inherited = new Map();
  const effective = (id, seen) => {
    if (inherited.has(id)) return inherited.get(id);
    if (seen.has(id)) return own(id);
    seen.add(id);
    let days = own(id);
    for (const next of edges.get(id)) days = Math.min(days, effective(next, seen));
    seen.delete(id);
    inherited.set(id, days);
    return days;
  };
  for (const id of [...stops.keys()].sort(byId)) effective(id, new Set());
  const key = id => [stateRank[stops.get(id).progress.state], inherited.get(id), id];
  const compare = (a, b) => {
    const x = key(a), y = key(b);
    return x[0] - y[0] || x[1] - y[1] || byId(x[2], y[2]);
  };
  const ready = [...stops.keys()].filter(id => indegree.get(id) === 0);
  const sequence = [];
  while (ready.length) {
    ready.sort(compare);
    const id = ready.shift();
    sequence.push(id);
    for (const next of edges.get(id)) {
      indegree.set(next, indegree.get(next) - 1);
      if (indegree.get(next) === 0) ready.push(next);
    }
  }
  if (sequence.length === stops.size) return {sequence, cycle:null};
  const rest = new Set([...stops.keys()].filter(id => !sequence.includes(id)));
  return {sequence:null, cycle:findCycle(rest, edges)};
}

function leadDaysOf(catalog, id) {
  const relation = relationsOf(catalog).find(r => r.type === 'lead_time' && r.program === id && r.certainty === 'confirmed');
  return relation ? relation.minDays : null;
}

function timeline(catalog, stops, sequence) {
  // Earliest completion in days, from confirmed minimum lead times only. Unknown durations stay unknown.
  const finish = new Map(), uncertain = new Map(), unreachable = [];
  for (const id of sequence) {
    const s = stops.get(id);
    const deps = [...s.dependsOn].filter(dep => stops.has(dep));
    const start = deps.reduce((max, dep) => Math.max(max, finish.get(dep)), 0);
    const pending = deps.filter(dep => !stops.get(dep).done);
    const lead = s.done ? 0 : leadDaysOf(catalog, id) ?? 0;
    finish.set(id, s.done ? 0 : start + lead);
    uncertain.set(id, pending.length > 0 || deps.some(dep => uncertain.get(dep)));
    const days = s.evaluation.availability === 'open' ? s.evaluation.deadline.days : null;
    if (!s.done && days !== null && finish.get(id) > days) unreachable.push(id);
  }
  return {finish, uncertain, unreachable};
}

function routeFromStops(catalog, input, strategy, assembled, sequence, tl) {
  const {stops, routeWarnings} = assembled;
  const stopList = sequence.map((id, index) => {
    const s = stops.get(id);
    const e = s.evaluation;
    const deadlineDays = e.availability === 'open' ? e.deadline.days : null;
    const warnings = [...s.warnings];
    if (tl.uncertain.get(id) && deadlineDays !== null && !s.done) {
      warnings.push({code:'timing_unknown', certainty:'unknown', label:`선행 절차의 공식 처리 기간이 확인되지 않아 마감(${e.deadline.label}) 전 완료 여부를 판단할 수 없어요.`});
    }
    const lead = leadDaysOf(catalog, id);
    return {
      order:index + 1, programId:id, title:s.program.title, category:s.program.category, kind:s.program.kind, role:s.role,
      status:s.done ? 'route_completed' : s.conditional ? 'conditional' : e.status,
      eligibility:e.eligibility, availability:e.availability,
      deadline:{days:deadlineDays, label:e.deadline.label},
      factors:s.factors, score:weighted(s.factors, strategy.weights),
      reasons:s.role === 'prerequisite'
        ? [{code:'prerequisite', label:`다음 제도를 진행하기 위한 선행 절차예요.`}, ...reasonsFor(s.program, s).slice(1)]
        : reasonsFor(s.program, s),
      warnings,
      dependsOn:[...s.dependsOn].filter(dep => stops.has(dep)).sort(byId),
      relations:[...s.viaRelations].sort(byId),
      progress:s.progress,
      official:{application:'unverified', decision:'unverified'},
      steps:s.program.steps.length,
      documents:{items:[...(s.program.documents || [])], status:s.program.documents?.length ? 'listed' : 'check_official'},
      leadDays:lead,
      earliestFinishDays:s.done ? 0 : tl.finish.get(id),
      missing:[...e.missing], conflicts:s.conditional ? [...e.conflicts] : []
    };
  });
  const goals = stopList.filter(s => s.role === 'goal');
  const factorAvg = Object.fromEntries(FACTOR_KEYS.map(key => [key, goals.length ? floorDiv(goals.reduce((sum, s) => sum + s.factors[key], 0), goals.length) : 0]));
  const prereqs = stopList.filter(s => s.role === 'prerequisite' && s.status !== 'route_completed').length;
  const unknownWarnings = stopList.reduce((sum, s) => sum + s.warnings.filter(w => w.certainty === 'unknown').length, 0)
    + routeWarnings.filter(w => w.certainty === 'unknown').length;
  const base = goals.length ? floorDiv(goals.reduce((sum, s) => sum + s.score, 0), goals.length) : 0;
  const score = Math.max(0, base + strategy.coverage * Math.max(0, goals.length - 1) - 6 * prereqs - 4 * unknownWarnings);
  const active = stopList.filter(s => s.status !== 'route_completed');
  const current = active[0] || null;
  const deadlines = active.filter(s => s.deadline.days !== null).sort((a, b) => a.deadline.days - b.deadline.days || byId(a.programId, b.programId));
  const metrics = {
    stops:stopList.length, goals:goals.length, prerequisites:stopList.length - goals.length,
    steps:stopList.reduce((sum, s) => sum + s.steps, 0),
    remainingSteps:stopList.reduce((sum, s) => sum + s.progress.total - s.progress.confirmed, 0),
    documentsListed:stopList.reduce((sum, s) => sum + s.documents.items.length, 0),
    documentsUnknown:stopList.filter(s => s.documents.status === 'check_official').length,
    unknownConditions:stopList.reduce((sum, s) => sum + s.missing.length, 0),
    unknownRelations:unknownWarnings,
    earliestDeadline:deadlines.length ? {programId:deadlines[0].programId, days:deadlines[0].deadline.days, label:deadlines[0].deadline.label} : null,
    minLeadDays:stopList.reduce((max, s) => Math.max(max, s.earliestFinishDays), 0),
    completedStops:stopList.length - active.length
  };
  const ids = stopList.map(s => s.programId);
  return {
    id:'route-' + fnv1a(ids.join('>')), strategy:strategy.id, strategies:[strategy.id], label:strategy.label,
    score, factors:factorAvg, stops:stopList, warnings:routeWarnings,
    position:{
      current:current ? current.programId : null,
      nextAction:current ? {programId:current.programId, stepId:current.progress.nextStepId, title:current.progress.nextStepTitle || current.title} : null,
      goal:goals.length ? goals[goals.length - 1].programId : ids[ids.length - 1] ?? null,
      completed:stopList.filter(s => s.status === 'route_completed').map(s => s.programId)
    },
    metrics, pros:[], cons:[], feasible:true, recommended:false
  };
}

function pickFor(strategy, pool, input, relations) {
  const limit = input.preferences.maxStops ?? strategy.maxStops;
  const scored = pool.map(c => ({c, score:weighted(c.factors, strategy.weights)}))
    .sort((a, b) => Number(b.c.progress.state !== 'not_started') - Number(a.c.progress.state !== 'not_started')
      || b.score - a.score || byId(a.c.program.id, b.c.program.id));
  const exclusive = relations.filter(r => r.type === 'exclusive' && r.certainty === 'confirmed');
  const picked = [], skipped = [];
  for (const {c} of scored) {
    const counted = picked.filter(p => !p.done).length;
    if (!c.done && counted >= limit) continue;
    const clash = exclusive.find(r => r.programs.includes(c.program.id) && picked.some(p => r.programs.includes(p.program.id)));
    if (clash) {
      skipped.push({programId:c.program.id, relation:clash.id, keptId:picked.find(p => clash.programs.includes(p.program.id)).program.id});
      continue;
    }
    picked.push(c);
  }
  return {picked, skipped};
}

function buildRoute(catalog, input, strategy, picked) {
  const assembled = assemble(catalog, input, picked);
  const excluded = assembled.blocked.map(b => ({...b}));
  let {sequence, cycle} = order(assembled.stops, assembled.edges);
  if (!sequence) {
    return {infeasible:{strategy:strategy.id, label:strategy.label, code:'cycle', programs:cycle, explanation:changeLabels.cycle}, excluded};
  }
  let tl = timeline(catalog, assembled.stops, sequence);
  if (tl.unreachable.length) {
    // Drop stops that confirmed lead times make impossible, plus anything that depended on them.
    const drop = new Set(tl.unreachable);
    let grew = true;
    while (grew) {
      grew = false;
      for (const [id, s] of assembled.stops) if (!drop.has(id) && [...s.dependsOn].some(dep => drop.has(dep))) { drop.add(id); grew = true; }
    }
    for (const id of [...drop].sort(byId)) {
      excluded.push({programId:id, code:'deadline_unreachable', label:changeLabels.deadline_unreachable});
      assembled.stops.delete(id);
      assembled.edges.delete(id);
    }
    for (const targets of assembled.edges.values()) for (const id of drop) targets.delete(id);
    sequence = sequence.filter(id => !drop.has(id));
    tl = timeline(catalog, assembled.stops, sequence);
  }
  if (!sequence.some(id => assembled.stops.get(id).role === 'goal')) return {infeasible:null, excluded, empty:true};
  return {route:routeFromStops(catalog, input, strategy, assembled, sequence, tl), excluded};
}

function annotate(routes) {
  if (!routes.length) return;
  const minRemaining = Math.min(...routes.map(r => r.metrics.remainingSteps));
  const maxGoals = Math.max(...routes.map(r => r.metrics.goals));
  const maxCertainty = Math.max(...routes.map(r => r.factors.certainty));
  const urgent = routes.map(r => r.metrics.earliestDeadline).filter(Boolean).sort((a, b) => a.days - b.days || byId(a.programId, b.programId))[0];
  for (const route of routes) {
    const pros = [], cons = [];
    const title = id => route.stops.find(s => s.programId === id)?.title;
    if (urgent) {
      const has = route.stops.some(s => s.programId === urgent.programId);
      if (has) pros.push(`마감이 가장 가까운 ‘${title(urgent.programId)}’(${urgent.label})을 놓치지 않아요.`);
      else cons.push(`마감이 가까운 제도(${urgent.label})가 이 경로에는 없어요.`);
    }
    if (route.metrics.remainingSteps === minRemaining) pros.push(`남은 단계가 가장 적어요 (${route.metrics.remainingSteps}단계).`);
    if (route.metrics.goals === maxGoals && maxGoals > 1) pros.push(`목적과 관련된 제도를 가장 많이 연결해요 (${route.metrics.goals}개).`);
    if (route.factors.certainty === maxCertainty) pros.push('공식 자료로 확인된 조건의 비율이 가장 높아요.');
    if (route.metrics.unknownConditions) cons.push(`추가 확인이 필요한 조건 ${route.metrics.unknownConditions}개가 있어요.`);
    else pros.push('모든 조건이 입력한 상황과 일치해요.');
    if (route.metrics.prerequisites) cons.push(`선행 절차 ${route.metrics.prerequisites}개의 공식 승인이 먼저 필요해요.`);
    if (route.metrics.unknownRelations) cons.push(`제도 간 관계 ${route.metrics.unknownRelations}건이 공식 자료로 확인되지 않았어요.`);
    for (const w of route.warnings.filter(w => w.certainty === 'confirmed')) cons.push(`공식 확인된 수혜 제한: ${w.title} (${w.programs.length}개 제도)`);
    if (route.metrics.documentsUnknown) cons.push(`${route.metrics.documentsUnknown}개 제도의 준비 서류는 공식 안내에서 확인해야 해요.`);
    route.pros = pros;
    route.cons = cons;
  }
}

function planInput(catalog, options) {
  const profile = {...options.profile, schoolId:options.profile?.schoolId || catalog.schools[0].id};
  const progress = options.progress && typeof options.progress === 'object' && !Array.isArray(options.progress) ? options.progress : {};
  return {profile, goal:normalizeGoal(options.goal), preferences:normalizePreferences(options.preferences), progress, now:options.now ?? new Date()};
}

function planIdFor(catalog, input) {
  const progress = Object.keys(input.progress).sort(byId)
    .map(id => catalog.programs.find(p => p.id === id))
    .filter(Boolean)
    .map(p => {
      const r = progressOf(p, input.progress[p.id]);
      return [p.id, r.confirmed, r.state];
    });
  const facts = profileFacts(input.profile);
  return 'plan-' + fnv1a(JSON.stringify({
    v:ROUTER_VERSION, d:catalog.dataVersion, p:facts, g:input.goal, f:input.preferences, r:progress, t:input.now.toISOString()
  }));
}

/**
 * Generate several composite welfare routes for one goal.
 * options: {profile, goal:{destination, targets, category}, preferences:{focus, maxStops, avoid}, progress, now}
 */
export function planWelfareRoutes(catalog, options = {}) {
  const input = planInput(catalog, options);
  const relations = relationsOf(catalog);
  const {candidates, excluded} = buildPool(catalog, input);
  const cycles = dependencyCycles(catalog);
  const inCycle = new Set(cycles.flat());
  const pool = [];
  for (const c of candidates) {
    // A goal whose prerequisite chain reaches a cycle can never be completed.
    const reach = new Set(), stack = [c.program.id];
    while (stack.length) {
      const id = stack.pop();
      for (const r of relations) if (r.type === 'requires' && r.certainty === 'confirmed' && r.to === id && !reach.has(r.from)) { reach.add(r.from); stack.push(r.from); }
    }
    if (inCycle.has(c.program.id) || [...reach].some(id => inCycle.has(id))) {
      excluded.push({programId:c.program.id, code:'cycle', label:changeLabels.cycle});
    } else pool.push(c);
  }
  const routes = [], infeasible = [], seen = new Map();
  const variants = [];
  for (const strategy of STRATEGIES) {
    const {picked, skipped} = pickFor(strategy, pool, input, relations);
    variants.push({strategy, picked, id:strategy.id});
    for (const skip of skipped) {
      const swapped = pickFor(strategy, pool.filter(c => c.program.id !== skip.keptId), input, relations).picked;
      variants.push({strategy:{...strategy, id:`${strategy.id}-alt`, label:`${strategy.label} · 대체`}, picked:swapped, id:`${strategy.id}-alt`, base:strategy});
    }
  }
  for (const variant of variants) {
    if (!variant.picked.length) continue;
    const built = buildRoute(catalog, input, variant.base ? {...variant.base, id:variant.strategy.id, label:variant.strategy.label} : variant.strategy, variant.picked);
    for (const entry of built.excluded) if (!excluded.some(e => e.programId === entry.programId && e.code === entry.code)) excluded.push(entry);
    if (built.infeasible) {
      if (!infeasible.some(i => i.code === built.infeasible.code && i.programs.join() === built.infeasible.programs.join())) infeasible.push(built.infeasible);
      continue;
    }
    if (!built.route) continue;
    const key = built.route.stops.map(s => s.programId).join('>');
    if (seen.has(key)) {
      const existing = seen.get(key);
      if (!existing.strategies.includes(variant.strategy.id)) existing.strategies.push(variant.strategy.id);
      continue;
    }
    seen.set(key, built.route);
    routes.push(built.route);
  }
  const focus = input.preferences.focus;
  const preferred = routes.find(r => r.strategies.includes(focus));
  routes.sort((a, b) => Number(b === preferred) - Number(a === preferred) || b.score - a.score || byId(a.id, b.id));
  if (routes.length) routes[0].recommended = true;
  annotate(routes);
  excluded.sort((a, b) => byId(a.programId, b.programId) || byId(a.code, b.code));
  return {
    engine:'stepnav-welfare-router', version:ROUTER_VERSION, planId:planIdFor(catalog, input),
    dataVersion:catalog.dataVersion, generatedAt:input.now.toISOString(),
    goal:input.goal, preferences:input.preferences,
    routes, infeasible, excluded, cycles,
    notice:OFFICIAL_NOTICE
  };
}

/** Snapshot to store with a chosen route; holds only catalog IDs and the rule fields that decide eligibility. */
export function journeySnapshot(catalog, plan, route, profile = {}) {
  const facts = profileFacts(profile);
  return {
    planId:plan.planId, routeId:route.id, strategy:route.strategy, dataVersion:catalog.dataVersion,
    goal:plan.goal, focus:plan.preferences.focus, stops:route.stops.map(s => s.programId),
    profile:{enrollment:facts.enrollment, year:facts.year, major:facts.major, ...(catalog.dataset==='public-demo'?studentFacts(profile):{}), ...regionalProfile(profile)}, createdAt:plan.generatedAt
  };
}

/**
 * Rebuild the remaining journey after a deadline, a rule change or a situation change.
 * Progress records are never rewritten here; they are only read and reported as preserved.
 */
export function replanWelfareRoute(catalog, options = {}) {
  const previous = options.previous || {};
  const input = planInput(catalog, {...options, goal:previous.goal});
  const stops = Array.isArray(previous.stops) ? uniq(previous.stops.filter(id => typeof id === 'string')) : [];
  const priorProfile = {...input.profile, ...(previous.profile || {})};
  const changes = [], preserved = [], keep = [], blockedIds = [];
  const catalogChanged = Boolean(previous.dataVersion) && previous.dataVersion !== catalog.dataVersion;
  if (catalogChanged) changes.push({programId:null, code:'catalog_updated', label:changeLabels.catalog_updated});
  for (const id of stops) {
    const program = catalog.programs.find(p => p.id === id);
    if (!program) {
      changes.push({programId:id, code:'program_removed', label:changeLabels.program_removed});
      blockedIds.push(id);
      continue;
    }
    const record = input.progress[id];
    const progress = progressOf(program, record);
    const recorded = Array.isArray(record?.confirmed) ? record.confirmed.length : 0;
    if (recorded > progress.confirmed) changes.push({programId:id, code:'steps_changed', label:changeLabels.steps_changed});
    if (progress.state !== 'not_started') preserved.push({programId:id, title:program.title, state:progress.state, confirmed:progress.confirmed, total:progress.total});
    if (progress.state === 'route_completed') {
      keep.push(id);
      continue;
    }
    const e = evaluate(program, input.profile, input.now);
    let code = null;
    if (program.retired) code = 'retired';
    else if (e.availability === 'closed') code = 'deadline_passed';
    else if (e.availability === 'upcoming') code = 'not_open';
    else if (e.eligibility === 'ineligible') {
      const before = evaluate(program, priorProfile, input.now);
      const facts = profileFacts(input.profile);
      const changed = ['enrollment','year','major','residence','age','employment','university','semester','discipline'].some(field => (previous.profile?.[field] ?? facts[field]) !== facts[field]);
      code = changed && before.eligibility !== 'ineligible' ? 'profile_changed' : 'condition_changed';
    }
    if (code) {
      changes.push({programId:id, code, label:code === 'profile_changed' || code === 'condition_changed' ? `${changeLabels[code]} ${e.conflicts[0] || ''}`.trim() : changeLabels[code]});
      blockedIds.push(id);
    } else keep.push(id);
  }
  // Alternatives keep the original purpose: same categories as the blocked stops, matched by the original goal.
  const replacementsPool = [];
  const blockedCategories = uniq(blockedIds.map(id => catalog.programs.find(p => p.id === id)?.category).filter(Boolean));
  for (const program of catalog.programs) {
    if (program.retired || !programInSchool(program, input.profile.schoolId) || stops.includes(program.id)) continue;
    if (!blockedCategories.includes(program.category) && !(input.goal.destination && goalMatch(catalog, program, input.goal.destination))) continue;
    replacementsPool.push(program.id);
  }
  const targets = uniq([...keep, ...replacementsPool.sort(byId), ...input.goal.targets.filter(id => !blockedIds.includes(id))]);
  const plan = planWelfareRoutes(catalog, {
    profile:input.profile, goal:{...input.goal, targets}, preferences:{...input.preferences, focus:previous.focus || input.preferences.focus},
    progress:input.progress, now:input.now
  });
  const chosen = plan.routes[0];
  const replacements = [];
  if (chosen) {
    const added = chosen.stops.filter(s => !stops.includes(s.programId)).map(s => s.programId);
    for (const id of blockedIds) {
      const category = catalog.programs.find(p => p.id === id)?.category;
      const to = added.filter(a => catalog.programs.find(p => p.id === a).category === category);
      replacements.push({from:id, to:to.length ? to : added.slice(0, 1)});
    }
  }
  const unchanged = !changes.length && chosen && chosen.stops.map(s => s.programId).join('>') === stops.join('>');
  return {
    ...plan,
    replan:{
      previousPlanId:previous.planId || null, previousRouteId:previous.routeId || null,
      required:changes.length > 0, unchanged:Boolean(unchanged),
      changes, preserved, replacements,
      label:changes.length ? `${changes.length}건의 변경으로 남은 경로를 다시 구성했어요.` : '변경 사항이 없어 기존 경로를 유지해요.'
    }
  };
}
