// Shared by the browser and the Worker. FastAPI is checked against the same fixtures.
export const ENGINE_VERSION = '2.0.0';
const koreaDate = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul', year:'numeric', month:'2-digit', day:'2-digit'});
const dayMillis = 86_400_000;
export const REGION_OPTIONS = Object.freeze([
  ['52000','전북특별자치도 (시·군 미선택)'],
  ['52110','전주시'],['52130','군산시'],['52140','익산시'],['52180','정읍시'],
  ['52190','남원시'],['52210','김제시'],['52710','완주군'],['52720','진안군'],
  ['52730','무주군'],['52740','장수군'],['52750','임실군'],['52770','순창군'],
  ['52790','고창군'],['52800','부안군'],['outside','전북 외 지역']
]);
export const EMPLOYMENT_OPTIONS = Object.freeze([
  ['employed','취업·근로 중'], ['unemployed','미취업'], ['self-employed','자영업']
]);
export const POLICY_SCOPES = Object.freeze({campus:'교내', regional:'지역 청년정책', national:'전국 정책'});
export function policyScope(program) {
  if (program.policy) return program.policy.scope;
  if (program.source?.startsWith('https://www.data.go.kr/data/15028252/')) return 'national';
  if (/^https:\/\/[^/]+\.jbnu\.ac\.kr\//.test(program.source ?? '')) return 'campus';
  return 'Unknown';
}
export const programInSchool = (program, school) => program.schoolId === school ||
  ['regional','national'].includes(program.policy?.scope);
export function regionalProfile(profile = {}) {
  return {
    ...(REGION_OPTIONS.some(([code]) => code === profile.residence) ? {residence:profile.residence} : {}),
    ...(Number.isInteger(profile.age) && profile.age >= 0 && profile.age <= 120 ? {age:profile.age} : {}),
    ...(EMPLOYMENT_OPTIONS.some(([code]) => code === profile.employment) ? {employment:profile.employment} : {})
  };
}
const statusLabels = {
  matched:'입력 조건과 맞아요', check:'추가 확인 필요', ineligible:'조건이 맞지 않아요',
  closed:'접수 마감', upcoming:'접수 시작 전'
};

export function todayKST(now = new Date()) { return koreaDate.format(now); }

export function ageFromBirthDate(birthDate, now = new Date()) {
  if (typeof birthDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return undefined;
  const date = new Date(birthDate);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== birthDate) return undefined;
  const today = todayKST(now);
  const age = Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4))
    - (today.slice(5) < birthDate.slice(5) ? 1 : 0);
  return age >= 0 && age <= 120 ? age : undefined;
}

// Release policy: a source that has not been re-checked for this long is shown as possibly outdated.
export const STALE_AFTER_DAYS = 30;
/** Calendar days (Korea time) since an official source was last checked. Never estimated: it only compares two dates. */
export function sourceFreshness(checkedAt, now = new Date()) {
  const days = Math.max(0, Math.round((Date.parse(todayKST(now) + 'T00:00:00Z') - Date.parse(checkedAt + 'T00:00:00Z')) / 86_400_000));
  return {checkedAt, days, stale:days > STALE_AFTER_DAYS};
}

function boundary(value, end = false) {
  if (!value) return null;
  if (value.includes('T')) return Date.parse(value);
  return Date.parse(value + 'T00:00:00+09:00') + (end ? dayMillis - 1 : 0);
}

// A reference year can expire, but must never be promoted to an application deadline.
function uncertainWindow(program, now) {
  return ['reference','campus'].includes(program.welfare?.periodKind) || Boolean(program.rights &&
    (!program.opensAt || !program.deadline || !program.checkedAt || sourceFreshness(program.checkedAt,now).stale));
}

export function deadlineState(program, now = new Date()) {
  if (program.retired) return {closed:true, days:null, label:'공식 안내 종료'};
  if (program.policy?.applicationStatus === 'closed') return {closed:true, days:null, label:'접수 마감'};
  const cutoff = boundary(program.deadline, true);
  if (uncertainWindow(program,now)) {
    const closed=cutoff!==null && now.getTime()>cutoff;
    return {closed,days:null,label:closed?'자료상 종료':'접수 기간 확인 필요'};
  }
  if (cutoff === null) return {closed:false, days:null, label:program.schedule ||
    (program.policy?.applicationStatus==='ongoing'?'상시 안내':'접수 기간 확인 필요')};
  const days = Math.round((Date.parse(todayKST(new Date(cutoff))) - Date.parse(todayKST(now))) / dayMillis);
  const closed = now.getTime() > cutoff;
  return {closed, days, label:closed ? '접수 마감' : days === 0 ? '오늘 마감' : `D-${days}`};
}

export function applicationPeriod(program, now = new Date()) {
  if (program.retired || program.policy?.applicationStatus === 'closed') return {state:'closed', nextChangeAt:null};
  const start = boundary(program.opensAt);
  const end = boundary(program.deadline, true);
  const time = now.getTime();
  if (end !== null && time > end) return {state:'closed', nextChangeAt:null};
  // A known future opening is still useful even if the closing date has not been published.
  if (start !== null && time < start && !['reference','campus'].includes(program.welfare?.periodKind) &&
      !(program.rights && program.checkedAt && sourceFreshness(program.checkedAt,now).stale)) {
    return {state:'upcoming', nextChangeAt:start};
  }
  if (uncertainWindow(program,now)) return {state:'unverified', nextChangeAt:end === null ? null : end + 1};
  return {state:end !== null || start !== null || program.policy?.applicationStatus === 'ongoing' ? 'open' : 'unverified',
    nextChangeAt:end === null ? null : end + 1};
}

const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().trim();
// Spacing and hyphens are not part of a name: “J-Point”, “J Point” and “jpoint” are the same search.
export const searchKey = value => normalize(value).replace(/[\s\-\u2010-\u2015]+/g, '');
const canonical = values => [...new Set(values)];
// One entry per search key, first spelling kept (“j-point” and “jpoint” are one term).
const distinctTerms = values => values.filter((value, index) => values.findIndex(other => searchKey(other) === searchKey(value)) === index);
const profileExpressions = {
  enrollment:[
    ['leave', /휴학\s*(?:중|생|했어|했습니다)/g],
    ['graduate', /졸업생|졸업했어|졸업했습니다/g],
    ['enrolled', /재학\s*(?:중|생)/g]
  ],
  year:[['year', /[1-6]\s*학년/g]],
  major:[
    ['cs', /컴퓨터인공지능(?:학부)?|컴퓨터공학(?:과)?|컴공|컴인/g],
    ['double', /복수전공|부전공/g],
    ['fusion', /융합전공|연계전공/g]
  ]
};
const contradictory = /^(?:은|는|이|가|도|의)?\s*(?:아니|아닌|아님|될|이라면|라면|이면|예정|대상|신청|지원|받을|기준|여부|인지|장학금|제도)/;
const otherPerson = /(?:친구|가족|동생|누나|형|선배|후배|부모)(?:은|는|이|가|의)?\s*$/;

function parseProfile(value) {
  const profile = {}, ambiguous = [];
  let topic = value;
  for (const [field, patterns] of Object.entries(profileExpressions)) {
    const facts = new Set();
    let uncertain = false;
    for (const [key, pattern] of patterns) {
      for (const match of value.matchAll(pattern)) {
        const suffix=value.slice(match.index + match[0].length).trimStart();
        if (contradictory.test(suffix) || otherPerson.test(value.slice(0,match.index))) {
          uncertain = true;
          continue;
        }
        facts.add(field === 'year' ? String(Math.min(Number(match[0][0]), 5)) : key);
        topic = topic.replace(match[0], ' ');
      }
    }
    if (facts.size === 1 && !uncertain) profile[field] = [...facts][0];
    if (uncertain || facts.size > 1) ambiguous.push(field);
  }
  return {profile, ambiguous, topic:topic.trim()};
}

export function analyzeSituation(text = '', categories = []) {
  const {profile,topic} = parseProfile(normalize(text));
  const interests = categories.filter(c => c.terms.some(term => searchKey(topic).includes(searchKey(term)))).map(c => c.id);
  return {profile, interests};
}

export function searchProfile(catalog, saved = {}, query = '') {
  const explicit = parseProfile(normalize(query)).profile;
  if (catalog.dataset === 'public-demo') delete explicit.year;
  const school = catalog.schools.find(s => s.id === saved.schoolId) || catalog.schools[0];
  const majors = school.profileFields?.major?.options?.map(([id]) => id) || [];
  if (explicit.major && !majors.includes(explicit.major)) delete explicit.major;
  const observed = Object.entries(explicit).filter(([field]) => !saved[field]);
  return {...saved, ...Object.fromEntries(observed), interests:canonical([...(saved.interests || []), ...analyzeSituation(query, catalog.categories).interests])};
}

function ruleOutcome(rule, value) {
  if (!value) return ['unknown', 'missing_input', rule.question];
  if (rule.allowed.includes(value)) return ['eligible', 'allowed_value', rule.pass];
  if (rule.excluded?.includes(value)) return ['ineligible', 'excluded_value', rule.fail];
  return ['unknown', rule.uncertain?.includes(value) ? 'documented_exception' : 'unverified_value', rule.question];
}

function policyConditions(policy, profile) {
  if (!policy) return [];
  const {residence, age, employment} = regionalProfile(profile);
  const conditions = [];
  const condition = (field, matches, unknown, pass, fail) => {
    conditions.push({field, state:matches == null ? 'unknown' : matches ? 'eligible' : 'ineligible',
      code:matches == null ? 'missing_input' : matches ? 'allowed_value' : 'excluded_value',
      message:matches == null ? unknown : matches ? pass : fail});
  };
  if (Array.isArray(policy.residence)) {
    const match = policy.residence.includes(residence) || (residence?.startsWith('52') && policy.residence.includes('52000'));
    condition('residence', !residence || residence === '52000' && !match ? null : match,
      '거주 시·군을 확인해 주세요.', '공식 거주지 조건과 맞아요.', '공식 거주지 조건과 달라요.');
  }
  if (policy.age && policy.age !== 'Unknown') {
    condition('age', age == null ? null : age >= policy.age.min && age <= policy.age.max, '생년월일을 입력해 주세요.',
      '공식 연령 범위에 해당해요.', `공식 연령 범위는 만 ${policy.age.min}~${policy.age.max}세예요.`);
  }
  if (EMPLOYMENT_OPTIONS.some(([code]) => code === policy.employment)) {
    condition('employment', !employment || employment === 'self-employed' ? null : employment === policy.employment,
      '공식 취업 상태 기준을 확인해 주세요.', '공식 취업 상태 조건과 맞아요.', '공식 취업 상태 조건과 달라요.');
  }
  return conditions;
}

// Each option pairs a selectable label with one complete CSV token. The three
// cells in a published target have a fixed order, but absent cells were omitted.
export const STUDENT_FIELDS = [
  {field:'university',label:'대학 구분',manual:['특정대학'],options:[
    ['4년제','4년제(5~6년제포함)'],['전문대','전문대(2~3년제)'],['기술대학','기술대학'],
    ['원격대학','원격대학'],['학점은행제','학점은행제 대학'],['일반대학원','일반대학원'],
    ['전문대학원','전문대학원'],['해외대학','해외대학']
  ]},
  {field:'semester',label:'학기·과정',manual:['연령제한'],options:[
    ['대학 신입생','대학신입생'],...[2,3,4,5,6,7].map(n=>[n+'학기','대학'+n+'학기']),
    ['8학기 이상','대학8학기이상'],['석사 신입생','석사신입생(1학기)'],
    ['석사 2학기 이상','석사2학기이상'],['박사과정','박사과정']
  ]},
  {field:'discipline',label:'계열',manual:['특정학과'],options:
    ['공학','교육','사회','예체능','의약','인문','자연'].map(name=>[name,name+'계열'])}
];

export function studentFacts(profile) {
  return Object.fromEntries(STUDENT_FIELDS.map(({field,options})=>[
    field, options.some(([value])=>value===profile[field]) ? profile[field] : ''
  ]));
}

function studentCriterion({field,label,manual,options}, cell, value) {
  const unknown = message=>({field,state:'unknown',code:'unverified_value',message:label+' · '+message});
  const tokens = [...options.map(([,token])=>token),...manual,'제한없음','해당없음'];
  const found = new Set();
  let offset = 0;
  while (offset < cell.length) {
    const token = tokens.find(t=>cell.startsWith(t,offset));
    // A partially recognized cell is never evidence of a match or exclusion.
    if (!token) return unknown('추가 확인 필요 ('+cell+')');
    found.add(token);
    offset += token.length;
  }
  found.delete('해당없음');
  if (!found.size) return cell ? null : unknown('구분 미확인');
  if (found.has('제한없음')) return null;
  if (manual.some(t=>found.has(t))) return unknown('추가 확인 필요 ('+cell+')');
  const selected = options.find(([id])=>id===value);
  if (!selected) return {field,state:'unknown',code:'missing_input',message:label+' · 미선택'};
  const matches = found.has(selected[1]);
  const allowed = options.filter(([,token])=>found.has(token)).map(([id])=>id);
  return {field,state:matches?'eligible':'ineligible',code:matches?'allowed_value':'excluded_value',
    message:label+' · '+value+(matches?' 일치':' 불일치 (대상 '+allowed.join(', ')+')')};
}

function studentConditions(program, profile) {
  // A participating university decides its own eligibility. The CSV omits graduate programmes
  // the foundation explicitly permits, so neither acceptance nor rejection can follow from it.
  if(program.welfare.periodKind==='campus')return [{field:null,state:'unknown',code:'campus_review',
    message:'소속 대학이 사업에 참여하는지, 해당 학기에 멘토를 모집하는지 확인하세요.'}];
  const {target,eligibility} = program.welfare.fields;
  const cells = target.split(' · ');
  const conditions = [];
  if (cells.length !== STUDENT_FIELDS.length) {
    conditions.push({field:null,state:'unknown',code:'unknown_target',message:'대학 구분·학기·계열을 원문에서 추가 확인해 주세요.'});
  } else {
    STUDENT_FIELDS.forEach((definition,i)=>{
      const criterion = studentCriterion(definition,cells[i],profile[definition.field]);
      if (criterion) conditions.push(criterion);
    });
  }
  if (!conditions.length && cells.some(c=>c.includes('제한없음'))) {
    conditions.push({field:null,state:'eligible',code:'unrestricted',message:'대학 구분·학기·계열 제한 없음'});
  }
  if (eligibility !== 'Unknown') {
    conditions.push({field:null,state:'unknown',code:'official_review',message:'서술형 조건은 원문을 보고 추가 확인해 주세요.'});
  }
  return conditions;
}

export function evaluate(program, profile = {}, now = new Date()) {
  const conditions = (program.rules || []).map(rule => {
    const [state, code, message] = ruleOutcome(rule, profile[rule.field]);
    return {field:rule.field, state, code, message};
  });
  conditions.push(...policyConditions(program.policy, profile));
  const studentCSV = program.schoolId === 'national-students' && program.welfare?.fields &&
    program.rights?.url === 'https://www.data.go.kr/data/15028252/fileData.do';
  if (studentCSV) conditions.push(...studentConditions(program, profile));
  else if (program.reviewNote) conditions.push({field:null, state:'unknown', code:'official_review', message:program.reviewNote});
  const forState = state => conditions.filter(condition => condition.state === state).map(condition => condition.message);
  const reasons = forState('eligible'), missing = canonical(forState('unknown')), conflicts = forState('ineligible');
  const eligibility = conflicts.length ? 'ineligible' : missing.length || !conditions.length ? 'unknown' : 'eligible';
  const deadline = deadlineState(program, now);
  const period = applicationPeriod(program, now);
  const status = period.state === 'closed' ? 'closed' : period.state === 'upcoming' ? 'upcoming'
    : eligibility === 'eligible' ? 'matched' : eligibility === 'unknown' ? 'check' : 'ineligible';
  return {status, eligibility, availability:period.state, conditions, reasons, missing, conflicts, deadline, label:statusLabels[status]};
}

const gateLabels = {
  closed:'모집이 마감됐어요.',
  retired:'학교의 공식 안내가 종료됐어요.',
  upcoming:'아직 접수가 시작되지 않았어요.',
  ineligible:'현재 상황이 확인된 지원 조건과 달라요.',
  school:'현재 학교의 제도만 안내할 수 있어요.'
};

export function buildRoute(program, profile = {}, completed = [], now = new Date()) {
  const evaluation = evaluate(program, profile, now);
  const gate = profile.schoolId && !programInSchool(program, profile.schoolId) ? 'school'
    : program.retired ? 'retired' : ['closed','upcoming','ineligible'].includes(evaluation.status) ? evaluation.status : null;
  const current = nextStep(program, completed);
  return {
    id:program.id, steps:program.steps, nextIndex:current, current:program.steps[current] ?? null,
    next:current >= 0 ? program.steps[current + 1] ?? null : null,
    evaluation, gate, gateLabel:gate ? gateLabels[gate] : null,
    confirmed:program.steps.length > 0 && current < 0,
    officialOutcome:{application:'unverified', benefit:'unverified'}
  };
}

function purposeTerms(catalog, text) {
  const key = searchKey(text);
  return distinctTerms(catalog.categories.flatMap(c => c.terms).filter(term => term && key.includes(searchKey(term))));
}

function fieldsFor(program) {
  const provider=program.rights&&program.publisher!=='Unknown'?program.publisher:'';
  return [program.title, ...program.tags, program.summary, provider].map(searchKey);
}

function termMatch(program, terms) {
  const fields = fieldsFor(program);
  return terms.find(term => fields.some(field => field.includes(searchKey(term))));
}
// For equally relevant public notices, a dated window takes precedence over a reference year.
const byRank = (a,b) => a.priority - b.priority || b.score - a.score ||
  (a.rights&&b.rights?Number(b.eligibilityResult.availability==='open')-Number(a.eligibilityResult.availability==='open'):0) ||
  (a.id < b.id ? -1 : Number(a.id !== b.id));

export function findDestination(catalog, schoolId, text) {
  const key = searchKey(text);
  return key ? catalog.programs.find(p => !p.retired && programInSchool(p, schoolId) && searchKey(p.title) === key) : undefined;
}

/** One pure lookup for situation search, destination search and ranking. */
export function recommend(catalog, options = {}) {
  const {
    profile = {}, query = '', destination = '', category = 'all',
    includeClosed = false, onlyMatched = false, scope = 'all', now = new Date()
  } = options;
  const schoolId = profile.schoolId || catalog.schools[0].id;
  const {topic} = parseProfile(normalize(query));
  const analysis = analyzeSituation(query, catalog.categories);
  const merged = searchProfile(catalog, profile, query);
  const destKey = searchKey(destination);
  const terms = purposeTerms(catalog, destination);
  const words = topic.split(/[\s,?!。]+/).filter(word => word.length > 1 && !/^(?:인데|입니다|이에요|이고|저는|필요|궁금|찾고|싶어)/.test(word));

  const items = [];
  for (const program of catalog.programs) {
    if (program.retired || !programInSchool(program, schoolId) || (scope !== 'all' && policyScope(program) !== scope) || (category !== 'all' && program.category !== category)) continue;
    const evaluation = evaluate(program, merged, now);
    if ((!includeClosed && evaluation.availability === 'closed') || (onlyMatched && evaluation.status !== 'matched')) continue;
    const fields = fieldsFor(program);
    const direct = destKey ? fields.some(field => field.includes(destKey))
      : words.some(word => fields.some(field => field.includes(searchKey(word))));
    const relatedTerm = destKey && !direct ? termMatch(program, terms) : null;
    const related = !destKey && analysis.interests.includes(program.category);
    if (destKey && !direct && !relatedTerm) continue;
    if (!destKey && words.length && !direct && !related) continue;

    const ranking = [{code:evaluation.status, weight:{matched:50,check:30,ineligible:0,closed:-20,upcoming:-10}[evaluation.status], label:evaluation.label}];
    if (merged.interests.includes(program.category)) ranking.push({code:'interest',weight:25,label:'설정하거나 입력한 관심 분야'});
    if (direct) ranking.push({code:'direct',weight:35,label:'목적이 제도명·검색어·안내 내용과 일치해요.'});
    else if (relatedTerm) ranking.push({code:'related_term',weight:20,label:`안내에 ‘${relatedTerm}’이 포함돼요.`});
    else if (related) ranking.push({code:'related_category',weight:20,label:'입력한 목적과 같은 복지 분야예요.'});
    if (destKey && searchKey(program.title).includes(destKey)) ranking.push({code:'title',weight:10,label:'제도명에 입력한 목적이 포함돼요.'});
    if (evaluation.eligibility !== 'ineligible' && !evaluation.deadline.closed && evaluation.availability === 'open' && evaluation.deadline.days <= 7 && evaluation.deadline.days !== null) {
      ranking.push({code:'deadline',weight:8,label:evaluation.deadline.label});
    }
    items.push({
      ...program, eligibilityResult:evaluation, ranking,
      priority:['matched','check'].includes(evaluation.status) ? 0 : 1,
      score:ranking.reduce((sum, factor) => sum + factor.weight, 0),
      why:ranking.find(factor => ['direct','related_term','related_category','interest'].includes(factor.code))?.label || evaluation.label
    });
  }
  return items.sort(byRank);
}

// Words that match no other program of the school only name this program (an abbreviation such as “J-Point”).
// They say which program was meant, not what the student needs, so they cannot select an alternative.
function namesOnlyThis(catalog, program, terms) {
  return terms.length > 0 && !catalog.programs.some(p => p.id !== program.id && !p.retired && programInSchool(p, program.schoolId) && termMatch(p, terms));
}

export function capturePurpose(catalog, program, {query = '', destination = ''} = {}) {
  const requested = destination || parseProfile(normalize(query)).topic;
  const terms = purposeTerms(catalog, requested || program.title);
  // Only catalog vocabulary is kept when a trip is saved.
  const tags = program.tags.filter(tag => searchKey(requested).includes(searchKey(tag)));
  const matched = distinctTerms([...terms, ...tags]);
  const sameCategory = !requested || searchKey(requested) === searchKey(program.title);
  // Abbreviation → official name → parent welfare purpose: the same purpose as arriving by the official name.
  if (!sameCategory && namesOnlyThis(catalog, program, matched)) return capturePurpose(catalog, program);
  return {category:program.category, terms:matched.slice(0, 8), sameCategory};
}

export function restorePurpose(catalog, program, value) {
  const tags = catalog.programs.filter(p=>programInSchool(p, program.schoolId)).flatMap(p=>p.tags);
  const known = new Set([...catalog.categories.flatMap(c => c.terms), ...tags]);
  return {
    category:program.category,
    terms:Array.isArray(value?.terms) ? canonical(value.terms.filter(term => known.has(term))).slice(0, 8) : [],
    sameCategory:value?.sameCategory !== false
  };
}

export function reroute(catalog, program, {profile = {}, purpose, now = new Date(), category = 'all', onlyMatched = false} = {}) {
  const recorded = restorePurpose(catalog, program, purpose);
  // Records saved before 1.0.0-rc.2 may hold only the abbreviation the student typed.
  const scope = !recorded.sameCategory && namesOnlyThis(catalog, program, recorded.terms) ? capturePurpose(catalog, program) : recorded;
  const plan = buildRoute(program, profile, [], now);
  const routes = plan.gate === 'school' ? [] : recommend(catalog, {profile:{schoolId:program.schoolId,...profile}, category, onlyMatched, now});
  const candidates = routes
    .filter(p => p.id !== program.id && !['ineligible','closed','upcoming'].includes(p.eligibilityResult.status))
    .flatMap(p => {
      const matched = scope.terms.filter(term => termMatch(p, [term]));
      if ((scope.sameCategory || !scope.terms.length) && p.category !== scope.category) return [];
      if (scope.terms.length && !matched.length) return [];
      const reason = matched.length
        ? `‘${matched.join(' · ')}’ 관련 안내 · ${p.eligibilityResult.label}`
        : `같은 복지 분야 · ${p.eligibilityResult.label}`;
      const factor = {code:'preserved_purpose', weight:matched.length * 5, label:reason};
      return [{...p, why:reason, ranking:[...p.ranking,factor], score:p.score+factor.weight}];
    }).sort(byRank);
  return {reason:plan.gate || 'requested', label:plan.gateLabel || '다른 경로를 비교하고 있어요.', purpose:scope,candidates};
}

export function nextStep(program, completed = []) {
  return program.steps.findIndex((_, index) => !completed.includes(index));
}

export function sanitizeProgress(value, programs) {
  const ids = new Map(programs.map(p => [p.id,p]));
  const saved = Array.isArray(value?.saved) ? canonical(value.saved).filter(id => ids.has(id)) : [];
  const progress = Object.fromEntries(Object.entries(value?.progress || {}).flatMap(([id,steps]) =>
    ids.has(id) && Array.isArray(steps)
      ? [[id,canonical(steps).filter(n => Number.isInteger(n) && n >= 0 && n < ids.get(id).steps.length)]]
      : []
  ));
  return {saved, progress};
}


// Shared by the approved catalog, the local directory and the thematic map.
// Stable ids preserve existing saved interests and district coordinates.
export const welfareTopics = [
  {id:'aid', name:'생활·경제', icon:'wallet', color:'#b77825', terms:['생계','생활비','소득','금융','대출','수당','바우처']},
  {id:'wellness', name:'건강·돌봄', icon:'heart', color:'#a65d83', terms:['돌봄','육아','임신','질환','입원','치매','건강','의료','출산','검진','간병','치료','신생아','보육','병원','장애','진료','아동','양육','복지관','의약','산모','위생','보건','상담']},
  {id:'learning', name:'일자리·창업', icon:'briefcase', color:'#526fb5', terms:['일자리','취업','면접','구직','창업','인턴','일경험','근로자','취직','고용','채용','응시료','직업','직무','자활','근속','소상공인']},
  {id:'activity', name:'문화·여가', icon:'sparkles', color:'#8262ad', terms:['문화','예술','여행','관광','체육','공연','축제','공모전','스포츠','생활운동','동아리','관람','체험','여가']},
  {id:'academic', name:'교육·장학', icon:'cap', color:'#3f8793', terms:['장학','장학금','학자금','학습','교육','등록금','학교','학비','대학생','학업','학력','교복','수강료','도서관']},
  {id:'campus', name:'주거·교통', icon:'house', color:'#588341', terms:['주택','월세','전세','임대','주거','교통','이동','주차','버스','택시','차량','자동차','이사비','전입']}
];
const topicPriority = ['learning','academic','wellness','campus','activity'].map(id=>welfareTopics.find(t=>t.id===id));
export function welfareTopic(title){
  // Avoid treating parts of compound words as leisure activities.
  const text=searchKey(title).replaceAll('다문화','').replace(/공공연(?:연)?구/g,'연구').replaceAll('가치매장','매장');
  if(/운동처방|재활운동|운동치료|건강운동|신체활동|활동지원사|문화로치유|일상생활활동|봉사간병|왕진버스/.test(text))return 'wellness';
  if(/자립지원수당|보험료지원|금융지원/.test(text))return 'aid';
  if(/주거상담|청년주거|기숙사|대학생연합생활관/.test(text))return 'campus';
  if(/직무체험|행정체험|일자리체험|기술평가체험|인재육성|직무역량|취업준비|인력양성|내일배움카드|구직활동|경제활동|취업활동|창업활동/.test(text))return 'learning';
  if(/문화|공연|축제|스포츠|관람|여가|체육시설|예술|여행/.test(text)&&
      !/일자리|취업|채용|근로|장학|학자금|의료|돌봄|치료|주택|월세/.test(text))return 'activity';
  if(/생계지원|생활안정자금|긴급생계/.test(text))return 'aid';
  return topicPriority.find(topic=>topic.terms.some(term=>text.includes(term)))?.id??'aid';
}

// Stable selection codes, including historical names used by issuers.
export const provinces=['서울특별시','부산광역시','대구광역시','인천광역시','광주광역시','대전광역시','울산광역시','세종특별자치시',
  '경기도','강원특별자치도','충청북도','충청남도','전북특별자치도','전라남도','경상북도','경상남도','제주특별자치도'];
const provinceCodes=['11','26','27','28','29','30','31','36','41','51','43','44','52','46','47','48','50'];
const shortNames='서울 부산 대구 인천 광주 대전 울산 세종 경기 강원 충북 충남 전북 전남 경북 경남 제주'.split(' ');
const regionCodes=new Map(provinces.flatMap((name,i)=>[name,shortNames[i],provinceCodes[i]].map(k=>[k,provinceCodes[i]])));
export function provinceCode(value,district=''){
  if(value==='전남광주통합특별시')return !district?'29+46':district.endsWith('구')?'29':'46';
  return regionCodes.get(value)||new Map([['강원도','51'],['전라북도','52'],['제주도','50'],['42','51'],['45','52']]).get(value)||'';
}
export function provinceName(value,district){
  return provinces[provinceCodes.indexOf(provinceCode(value,district))]||'';
}
