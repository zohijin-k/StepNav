"""Python port of lib/welfare-router.js for the FastAPI service.

The JavaScript file is the reference implementation. tests/test_api.py runs both on the same
inputs and requires identical JSON, so any change must be made in both files.
Integer arithmetic and explicit tie-breakers keep the two implementations in step.
"""
from datetime import timezone
import json
import re
import unicodedata

ROUTER_VERSION = '1.1.0'  # 1.1: reviewed retirements (Welfare Data Pipeline)
NO_DEADLINE = 99999
POOL_LIMIT = 8
FACTOR_KEYS = ['eligibility', 'urgency', 'benefit', 'simplicity', 'preference', 'certainty']

STRATEGIES = [
    {'id': 'balanced', 'label': '균형 추천', 'maxStops': 4, 'coverage': 4,
     'weights': {'eligibility': 3, 'urgency': 2, 'benefit': 2, 'simplicity': 1, 'preference': 3, 'certainty': 2}},
    {'id': 'urgent', 'label': '마감 우선', 'maxStops': 4, 'coverage': 3,
     'weights': {'eligibility': 2, 'urgency': 6, 'benefit': 1, 'simplicity': 1, 'preference': 2, 'certainty': 1}},
    {'id': 'simple', 'label': '간편 경로', 'maxStops': 2, 'coverage': 0,
     'weights': {'eligibility': 2, 'urgency': 1, 'benefit': 1, 'simplicity': 6, 'preference': 2, 'certainty': 2}},
    {'id': 'certain', 'label': '확실성 우선', 'maxStops': 3, 'coverage': 2,
     'weights': {'eligibility': 4, 'urgency': 1, 'benefit': 1, 'simplicity': 1, 'preference': 2, 'certainty': 6}},
]
STRATEGY_IDS = [s['id'] for s in STRATEGIES]

OFFICIAL_NOTICE = '경로 완료는 StepNav 안에서 단계를 확인했다는 뜻이에요. 공식 신청 접수와 승인·선발 결과는 각 공식 서비스에서 확인해야 해요.'
VALUE_LABELS = {
    'enrollment': {'enrolled': '재학', 'leave': '휴학', 'graduate': '졸업'},
    'year': {'1': '1학년', '2': '2학년', '3': '3학년', '4': '4학년', '5': '5학년 이상'},
}
FIELD_LABELS = {'enrollment': '학적', 'year': '학년', 'major': '전공·모집 구분'}
BENEFIT_LABELS = {'application': '선발·신청형 지원', 'service': '이용 서비스', 'guide': '정보 안내 경로'}
CHANGE_LABELS = {
    'program_removed': '공식 데이터에서 제도가 빠졌어요.',
    'deadline_passed': '신청 기한이 지났어요.',
    'not_open': '아직 접수가 시작되지 않았어요.',
    'profile_changed': '바뀐 내 상황이 공식 지원 조건과 맞지 않아요.',
    'condition_changed': '공식 데이터의 지원 조건이 바뀌어 현재 상황과 맞지 않아요.',
    'catalog_updated': '공식 데이터가 갱신되어 경로를 다시 계산했어요.',
    'steps_changed': '공식 신청 단계가 바뀌어 일치하는 확인 기록까지만 유지했어요.',
    'cycle': '선행 조건이 서로를 기다리는 순환 구조라 완료할 수 없어요.',
    'deadline_unreachable': '확인된 최소 준비 기간으로는 마감 전에 완료할 수 없어요.',
    'retired': '학교의 공식 안내가 종료됐어요.',
}


def _evaluate(program, profile, now):
    from backend.main import evaluate  # late import: main imports this module
    return evaluate(program, profile, now)


def search_key(value):
    text = unicodedata.normalize('NFKC', str(value if value is not None else '')).lower().strip()
    # Same rule as lib/engine.js: spacing and hyphens are not part of a name.
    return re.sub(r'[\s\-\u2010-\u2015]+', '', text)


def uniq(values):
    return list(dict.fromkeys(values))


def fnv1a(text):
    value = 0x811c9dc5
    for byte in text.encode('utf-8'):
        value ^= byte
        value = (value * 0x01000193) & 0xffffffff
    return f'{value:08x}'


def iso(now):
    utc = now.astimezone(timezone.utc)
    return utc.strftime('%Y-%m-%dT%H:%M:%S.') + f'{utc.microsecond // 1000:03d}Z'


def relations_of(catalog):
    value = catalog.get('relations')
    return value if isinstance(value, list) else []


def find_program(catalog, program_id):
    return next((p for p in catalog['programs'] if p['id'] == program_id), None)


def progress_of(program, record):
    ids = set(record.get('confirmed') or []) if isinstance(record, dict) and isinstance(record.get('confirmed'), list) else set()
    confirmed = 0
    for step in program['steps']:
        if step['id'] not in ids:
            break
        confirmed += 1
    total = len(program['steps'])
    started = isinstance(record, dict) and record.get('phase') in ('active', 'paused', 'rerouting')
    if total > 0 and confirmed == total:
        state = 'route_completed'
    elif confirmed > 0 or started:
        state = 'in_progress'
    else:
        state = 'not_started'
    nxt = program['steps'][confirmed] if confirmed < total else None
    return {'state': state, 'confirmed': confirmed, 'total': total,
            'nextStepId': nxt['id'] if nxt else None, 'nextStepTitle': nxt['title'] if nxt else None}


def effect_impact(effect, program):
    rule = next((r for r in program.get('rules') or [] if r['field'] == effect['field']), None)
    if rule is None:
        return None
    if effect['value'] in rule['allowed']:
        return 'allowed'
    if effect['value'] in (rule.get('excluded') or []):
        return 'excluded'
    return 'unknown'


def effect_text(effect):
    label = VALUE_LABELS.get(effect['field'], {}).get(effect['value'], effect['value'])
    return f"{FIELD_LABELS.get(effect['field'], effect['field'])} ‘{label}’"


# ------------------------------------------------------------------ graph
def dependency_cycles(catalog, only_confirmed=False):
    edges = {}
    for relation in relations_of(catalog):
        if relation['type'] != 'requires' or (only_confirmed and relation['certainty'] != 'confirmed'):
            continue
        edges.setdefault(relation['from'], []).append(relation['to'])
    nodes = sorted(uniq(list(edges.keys()) + [t for targets in edges.values() for t in targets]))
    for targets in edges.values():
        targets.sort()
    index, low, stack, on_stack, cycles = {}, {}, [], set(), []
    counter = [0]

    def visit(node):
        index[node] = low[node] = counter[0]
        counter[0] += 1
        stack.append(node)
        on_stack.add(node)
        for nxt in edges.get(node, []):
            if nxt not in index:
                visit(nxt)
                low[node] = min(low[node], low[nxt])
            elif nxt in on_stack:
                low[node] = min(low[node], index[nxt])
        if low[node] == index[node]:
            component = []
            while True:
                member = stack.pop()
                on_stack.discard(member)
                component.append(member)
                if member == node:
                    break
            if len(component) > 1 or node in edges.get(node, []):
                cycles.append(sorted(component))

    for node in nodes:
        if node not in index:
            visit(node)
    return sorted(cycles, key=lambda c: c[0])


def find_cycle(nodes, edges):
    state = {}
    for start in sorted(nodes):
        if start in state:
            continue
        path = []

        def walk(node):
            state[node] = 'open'
            path.append(node)
            for nxt in sorted(edges.get(node, [])):
                if nxt not in nodes:
                    continue
                if state.get(nxt) == 'open':
                    return path[path.index(nxt):]
                if nxt not in state:
                    found = walk(nxt)
                    if found:
                        return found
            state[node] = 'done'
            path.pop()
            return None

        cycle = walk(start)
        if cycle:
            first = cycle.index(sorted(cycle)[0])
            return cycle[first:] + cycle[:first]
    return None


# ------------------------------------------------------------------ goal matching
def goal_match(catalog, program, destination):
    key = search_key(destination)
    if not key:
        return None
    fields = [search_key(v) for v in [program['title'], *program['tags'], program['summary']]]
    if any(key in field for field in fields):
        return {'code': 'direct', 'label': '목적이 제도명·검색어·안내 내용과 일치해요.'}
    for category in catalog['categories']:
        for term in category['terms']:
            term_key = search_key(term)
            if term and term_key in key and any(term_key in field for field in fields):
                return {'code': 'related', 'label': f'안내에 ‘{term}’이 포함돼요.'}
    return None


def normalize_goal(goal):
    goal = goal or {}
    destination = str(goal.get('destination') or '').strip()[:180]
    targets = goal.get('targets')
    targets = uniq([t for t in targets if isinstance(t, str)])[:12] if isinstance(targets, list) else []
    category = goal.get('category')
    return {'destination': destination, 'targets': targets,
            'category': category if isinstance(category, str) and category else 'all'}


def normalize_preferences(preferences):
    preferences = preferences or {}
    focus = preferences.get('focus') if preferences.get('focus') in STRATEGY_IDS else 'balanced'
    max_stops = preferences.get('maxStops')
    if not (isinstance(max_stops, int) and not isinstance(max_stops, bool) and 1 <= max_stops <= 6):
        max_stops = None
    avoid = preferences.get('avoid')
    avoid = sorted(uniq([a for a in avoid if isinstance(a, str)])) if isinstance(avoid, list) else []
    return {'focus': focus, 'maxStops': max_stops, 'avoid': avoid}


RESIDENCE_CODES = ('52000','52110','52130','52140','52180','52190','52210','52710','52720',
                   '52730','52740','52750','52770','52790','52800','outside')
EMPLOYMENT_CODES = ('employed','unemployed','self-employed')

def regional_profile(profile):
    facts = {}
    if profile.get('residence') in RESIDENCE_CODES:
        facts['residence'] = profile['residence']
    age = profile.get('age')
    if type(age) is int and 0 <= age <= 120:
        facts['age'] = age
    if profile.get('employment') in EMPLOYMENT_CODES:
        facts['employment'] = profile['employment']
    return facts

def program_in_school(program, school_id):
    return program['schoolId'] == school_id or program.get('policy', {}).get('scope') in ('regional','national')

def policy_scope(program):
    if program.get('policy'):
        return program['policy']['scope']
    if program.get('source', '').startswith('https://www.data.go.kr/data/15028252/'):
        return 'national'
    return 'Unknown'

def profile_facts(profile):
    profile = profile or {}
    interests = profile.get('interests')
    return {'schoolId': profile.get('schoolId') or '', 'enrollment': profile.get('enrollment') or '',
            'year': profile.get('year') or '', 'major': profile.get('major') or '',
            'interests': sorted(interests) if isinstance(interests, list) else [], **regional_profile(profile)}


# ------------------------------------------------------------------ factors
def factors_for(program, evaluation, relevance):
    unknown = sum(1 for c in evaluation['conditions'] if c['state'] == 'unknown')
    confirmed = sum(1 for c in evaluation['conditions'] if c['state'] == 'eligible')
    total = len(evaluation['conditions'])
    days = evaluation['deadline']['days'] if evaluation['availability'] == 'open' else None
    eligibility = 100 if evaluation['eligibility'] == 'eligible' else max(30, 70 - 10 * unknown) if evaluation['eligibility'] == 'unknown' else 20
    if days is None:
        urgency = 10
    elif days <= 3:
        urgency = 100
    elif days <= 7:
        urgency = 80
    elif days <= 14:
        urgency = 60
    elif days <= 30:
        urgency = 40
    else:
        urgency = 25
    benefit = {'application': 80, 'service': 60, 'guide': 30}.get(program['kind'], 30)
    checklist = sum(len(step['checklist']) for step in program['steps'])
    cost = len(program['steps']) * 12 + checklist * 3 + len(program.get('documents') or []) * 6 + unknown * 6
    simplicity = max(0, 100 - cost)
    certainty = max(0, ((100 * confirmed) // total if total else 20) - (15 if evaluation['availability'] == 'unverified' else 0))
    return {'eligibility': eligibility, 'urgency': urgency, 'benefit': benefit, 'simplicity': simplicity,
            'preference': relevance, 'certainty': certainty}


def weighted(factors, weights):
    total = sum(weights[k] for k in FACTOR_KEYS)
    return sum(factors[k] * weights[k] for k in FACTOR_KEYS) // total


def reasons_for(program, candidate):
    e = candidate['evaluation']
    reasons = []
    if candidate['conditional']:
        reasons.append({'code': 'conditional', 'label': '선행 절차를 마치고 공식 승인되면 지원 조건과 맞아요.'})
    elif e['eligibility'] == 'eligible':
        reasons.append({'code': 'eligible', 'label': '입력한 상황이 공식 지원 조건과 맞아요.'})
    else:
        reasons.append({'code': 'unknown', 'label': f"추가 확인이 필요한 조건 {len(e['missing'])}개 · 자격을 확정하지 않았어요."})
    if e['availability'] == 'open' and e['deadline']['days'] is not None:
        reasons.append({'code': 'deadline', 'label': f"신청 마감 {e['deadline']['label']}"})
    if candidate['match']:
        reasons.append({'code': candidate['match']['code'], 'label': candidate['match']['label']})
    if candidate['interest']:
        reasons.append({'code': 'interest', 'label': '설정한 관심 분야예요.'})
    reasons.append({'code': 'benefit', 'label': f"{BENEFIT_LABELS.get(program['kind'], '안내')} · 혜택 규모는 공식 확인 전까지 정하지 않아요."})
    return reasons


# ------------------------------------------------------------------ candidate pool
def classify(catalog, program, profile, now, progress):
    evaluation = _evaluate(program, profile, now)
    if progress['state'] == 'route_completed':
        return {'status': 'done', 'evaluation': evaluation}
    if program.get('retired'):
        return {'status': 'excluded', 'code': 'retired', 'evaluation': evaluation}
    if evaluation['availability'] == 'closed':
        return {'status': 'excluded', 'code': 'deadline_passed', 'evaluation': evaluation}
    if evaluation['availability'] == 'upcoming':
        return {'status': 'excluded', 'code': 'not_open', 'evaluation': evaluation}
    if evaluation['eligibility'] != 'ineligible':
        return {'status': 'routable', 'evaluation': evaluation}
    enablers = []
    for condition in [c for c in evaluation['conditions'] if c['state'] == 'ineligible']:
        rule = next((r for r in program['rules'] if r['field'] == condition['field']), None)
        if rule is None:
            return {'status': 'excluded', 'code': 'ineligible', 'evaluation': evaluation}
        options = []
        for r in relations_of(catalog):
            if not (r['type'] == 'status_effect' and r['certainty'] == 'confirmed' and r['field'] == condition['field'] and r['value'] in rule['allowed']):
                continue
            other = find_program(catalog, r['program'])
            if not other or not program_in_school(other, profile.get('schoolId') or program['schoolId']) or other['id'] == program['id']:
                continue
            e = _evaluate(other, profile, now)
            own = next((c for c in e['conditions'] if c['field'] == condition['field']), None)
            if own and own['state'] == 'eligible' and e['eligibility'] != 'ineligible' and e['availability'] not in ('closed', 'upcoming'):
                options.append({'relation': r, 'program': other})
        options.sort(key=lambda o: o['program']['id'])
        if not options:
            return {'status': 'excluded', 'code': 'ineligible', 'evaluation': evaluation}
        enablers.append(options[0])
    return {'status': 'conditional', 'evaluation': evaluation, 'enablers': enablers}


def candidate(program, verdict, match, interest, relevance, record):
    return {'program': program, 'evaluation': verdict['evaluation'], 'match': match, 'interest': interest,
            'relevance': relevance, 'progress': record, 'done': verdict['status'] == 'done',
            'conditional': verdict['status'] == 'conditional', 'enablers': verdict.get('enablers') or [],
            'factors': factors_for(program, verdict['evaluation'], relevance)}


def build_pool(catalog, inp):
    profile, goal, preferences, progress, now = inp['profile'], inp['goal'], inp['preferences'], inp['progress'], inp['now']
    school_id = profile.get('schoolId') or catalog['schools'][0]['id']
    interests = set(profile.get('interests') or [])
    targets = set(goal['targets'])
    avoid = set(preferences['avoid'])
    excluded, candidates = [], []
    for program in catalog['programs']:
        if not program_in_school(program, school_id):
            continue
        if goal['category'] != 'all' and program['category'] != goal['category']:
            continue
        match = goal_match(catalog, program, goal['destination'])
        record = progress_of(program, progress.get(program['id']))
        if targets:
            wanted = program['id'] in targets
        elif goal['destination']:
            wanted = bool(match)
        else:
            wanted = goal['category'] != 'all' or program['category'] in interests
        if not wanted:
            continue
        if program.get('retired') and record['state'] == 'not_started':
            continue
        if program['id'] in avoid:
            excluded.append({'programId': program['id'], 'code': 'avoided', 'label': '경로에서 제외하도록 선택했어요.'})
            continue
        interest = program['category'] in interests
        relevance = min(100, (70 if match and match['code'] == 'direct' else 45 if match else 40) + (30 if interest else 0))
        verdict = classify(catalog, program, profile, now, record)
        if verdict['status'] == 'excluded':
            if verdict['code'] == 'ineligible':
                conflicts = verdict['evaluation']['conflicts']
                label = conflicts[0] if conflicts else CHANGE_LABELS['profile_changed']
            else:
                label = CHANGE_LABELS[verdict['code']]
            excluded.append({'programId': program['id'], 'code': verdict['code'], 'label': label})
            continue
        candidates.append(candidate(program, verdict, match, interest, relevance, record))
    candidates.sort(key=lambda c: (1 if c['progress']['state'] == 'not_started' else 0, -c['relevance'], c['program']['id']))
    for dropped in candidates[POOL_LIMIT:]:
        excluded.append({'programId': dropped['program']['id'], 'code': 'pool_limit', 'label': '관련도가 더 높은 제도를 먼저 비교했어요.'})
    return candidates[:POOL_LIMIT], excluded


# ------------------------------------------------------------------ route assembly
def prerequisite_candidate(catalog, program, inp):
    record = progress_of(program, inp['progress'].get(program['id']))
    verdict = classify(catalog, program, inp['profile'], inp['now'], record)
    if verdict['status'] in ('excluded', 'conditional'):
        return {'blocked': verdict.get('code') or 'ineligible'}
    return candidate(program, verdict, None, False, 0, record)


def new_stop(c, role):
    return {**c, 'role': role, 'dependsOn': [], 'warnings': [], 'viaRelations': []}


def add_unique(values, value):
    if value not in values:
        values.append(value)


def assemble(catalog, inp, picked):
    relations = relations_of(catalog)
    stops = {c['program']['id']: new_stop(c, 'goal') for c in picked}
    blocked = []
    queue = sorted(stops.keys())
    while queue:
        sid = queue.pop(0)
        stop = stops[sid]
        needs = [{'from': r['from'], 'relation': r['id']} for r in relations
                 if r['type'] == 'requires' and r['to'] == sid and r['certainty'] == 'confirmed']
        needs += [{'from': o['program']['id'], 'relation': o['relation']['id']} for o in stop['enablers']]
        for need in needs:
            add_unique(stop['dependsOn'], need['from'])
            add_unique(stop['viaRelations'], need['relation'])
            if need['from'] in stops:
                continue
            program = find_program(catalog, need['from'])
            cand = prerequisite_candidate(catalog, program, inp) if program and program_in_school(program, inp['profile']['schoolId']) else {'blocked': 'program_removed'}
            if 'blocked' in cand:
                title = program['title'] if program else need['from']
                blocked.append({'programId': sid, 'code': 'blocked_prerequisite', 'label': f'선행 제도 ‘{title}’을 지금 진행할 수 없어요.'})
                continue
            stops[need['from']] = new_stop(cand, 'prerequisite')
            queue.append(need['from'])
        for r in relations:
            if r['type'] == 'requires' and r['to'] == sid and r['certainty'] == 'unknown':
                source = find_program(catalog, r['from'])
                label = r.get('note') or f"‘{source['title'] if source else r['from']}’이 먼저 필요한지 공식 자료로 확인되지 않았어요."
                stop['warnings'].append({'code': 'possible_prerequisite', 'certainty': 'unknown', 'relation': r['id'], 'label': label})
    for entry in blocked:
        stops.pop(entry['programId'], None)

    edges = {sid: [] for sid in stops}
    for sid, stop in stops.items():
        for source in stop['dependsOn']:
            if source in stops:
                add_unique(edges[source], sid)
    ids = sorted(stops.keys())
    for effect_id in ids:
        effect_stop = stops[effect_id]
        for effect in [r for r in relations if r['type'] == 'status_effect' and r['program'] == effect_id]:
            for other_id in ids:
                if other_id == effect_id:
                    continue
                other = stops[other_id]
                impact = effect_impact(effect, other['program'])
                if not impact or impact == 'allowed':
                    continue
                after = f"‘{effect_stop['program']['title']}’의 공식 승인으로 {effect_text(effect)} 상태가 되면"
                if impact == 'excluded' and effect['certainty'] == 'confirmed':
                    if other['done']:
                        continue
                    if effect_stop['done']:
                        other['warnings'].append({'code': 'status_conflict', 'certainty': 'confirmed', 'relation': effect['id'], 'label': f'{after} 이 제도의 공식 지원 대상이 아니에요. 내 상황을 확인해 주세요.'})
                        continue
                    add_unique(edges[other_id], effect_id)
                    add_unique(other['viaRelations'], effect['id'])
                    other['warnings'].append({'code': 'status_conflict', 'certainty': 'confirmed', 'relation': effect['id'], 'label': f'{after} 지원 대상이 아니에요. 그 전에 진행하도록 배치했어요.'})
                else:
                    other['warnings'].append({'code': 'status_unknown', 'certainty': 'unknown', 'relation': effect['id'], 'label': f'{after} 이용 가능 여부가 공식 자료로 확인되지 않았어요.'})
    route_warnings = []
    for r in relations:
        if r['type'] not in ('exclusive', 'benefit_limit'):
            continue
        present = [pid for pid in r['programs'] if pid in stops]
        if len(present) < 2:
            continue
        titles = '·'.join(f"‘{stops[pid]['program']['title']}’" for pid in present)
        label = f'{titles} 중복 수혜 제한 여부가 공식 자료로 확인되지 않았어요.' if r['type'] == 'exclusive' else f"{titles}: {r['note']}"
        title = r.get('title') or ('중복 수혜 제한' if r['type'] == 'exclusive' else '수혜 제한')
        route_warnings.append({'code': r['type'], 'certainty': r['certainty'], 'relation': r['id'], 'programs': present,
                               'title': title, 'label': label, 'source': r['source']})
    off_campus = sum(policy_scope(stop['program']) in ('regional','national') for stop in stops.values())
    if 0 < off_campus < len(stops):
        route_warnings.append({'code':'cross_scope_overlap','certainty':'unknown','programs':ids,
                               'label':'교내외 지원을 함께 검토할 때 중복 수혜 조건은 각 공식 기관에서 확인해 주세요.'})
    return {'stops': stops, 'edges': edges, 'blocked': blocked, 'routeWarnings': route_warnings}


def order(stops, edges):
    indegree = {sid: 0 for sid in stops}
    for targets in edges.values():
        for sid in targets:
            indegree[sid] += 1
    rank = {'route_completed': 0, 'in_progress': 1, 'not_started': 2}

    def own(sid):
        e = stops[sid]['evaluation']
        return e['deadline']['days'] if e['availability'] == 'open' and e['deadline']['days'] is not None else NO_DEADLINE

    inherited = {}

    def effective(sid, seen):
        if sid in inherited:
            return inherited[sid]
        if sid in seen:
            return own(sid)
        seen.add(sid)
        days = own(sid)
        for nxt in edges[sid]:
            days = min(days, effective(nxt, seen))
        seen.discard(sid)
        inherited[sid] = days
        return days

    for sid in sorted(stops.keys()):
        effective(sid, set())
    ready = [sid for sid in stops if indegree[sid] == 0]
    sequence = []
    while ready:
        ready.sort(key=lambda sid: (rank[stops[sid]['progress']['state']], inherited[sid], sid))
        sid = ready.pop(0)
        sequence.append(sid)
        for nxt in edges[sid]:
            indegree[nxt] -= 1
            if indegree[nxt] == 0:
                ready.append(nxt)
    if len(sequence) == len(stops):
        return sequence, None
    rest = {sid for sid in stops if sid not in sequence}
    return None, find_cycle(rest, edges)


def lead_days_of(catalog, sid):
    relation = next((r for r in relations_of(catalog) if r['type'] == 'lead_time' and r['program'] == sid and r['certainty'] == 'confirmed'), None)
    return relation['minDays'] if relation else None


def timeline(catalog, stops, sequence):
    finish, uncertain, unreachable = {}, {}, []
    for sid in sequence:
        s = stops[sid]
        deps = [d for d in s['dependsOn'] if d in stops]
        start = max([finish[d] for d in deps], default=0)
        pending = [d for d in deps if not stops[d]['done']]
        lead = 0 if s['done'] else (lead_days_of(catalog, sid) or 0)
        finish[sid] = 0 if s['done'] else start + lead
        uncertain[sid] = len(pending) > 0 or any(uncertain[d] for d in deps)
        days = s['evaluation']['deadline']['days'] if s['evaluation']['availability'] == 'open' else None
        if not s['done'] and days is not None and finish[sid] > days:
            unreachable.append(sid)
    return {'finish': finish, 'uncertain': uncertain, 'unreachable': unreachable}


def route_from_stops(catalog, strategy, assembled, sequence, tl):
    stops, route_warnings = assembled['stops'], assembled['routeWarnings']
    stop_list = []
    for index, sid in enumerate(sequence):
        s = stops[sid]
        e = s['evaluation']
        deadline_days = e['deadline']['days'] if e['availability'] == 'open' else None
        warnings = list(s['warnings'])
        if tl['uncertain'][sid] and deadline_days is not None and not s['done']:
            warnings.append({'code': 'timing_unknown', 'certainty': 'unknown',
                             'label': f"선행 절차의 공식 처리 기간이 확인되지 않아 마감({e['deadline']['label']}) 전 완료 여부를 판단할 수 없어요."})
        reasons = reasons_for(s['program'], s)
        if s['role'] == 'prerequisite':
            reasons = [{'code': 'prerequisite', 'label': '다음 제도를 진행하기 위한 선행 절차예요.'}] + reasons[1:]
        documents = list(s['program'].get('documents') or [])
        stop_list.append({
            'order': index + 1, 'programId': sid, 'title': s['program']['title'], 'category': s['program']['category'],
            'kind': s['program']['kind'], 'role': s['role'],
            'status': 'route_completed' if s['done'] else 'conditional' if s['conditional'] else e['status'],
            'eligibility': e['eligibility'], 'availability': e['availability'],
            'deadline': {'days': deadline_days, 'label': e['deadline']['label']},
            'factors': s['factors'], 'score': weighted(s['factors'], strategy['weights']),
            'reasons': reasons, 'warnings': warnings,
            'dependsOn': sorted(d for d in s['dependsOn'] if d in stops),
            'relations': sorted(s['viaRelations']),
            'progress': s['progress'],
            'official': {'application': 'unverified', 'decision': 'unverified'},
            'steps': len(s['program']['steps']),
            'documents': {'items': documents, 'status': 'listed' if documents else 'check_official'},
            'leadDays': lead_days_of(catalog, sid),
            'earliestFinishDays': 0 if s['done'] else tl['finish'][sid],
            'missing': list(e['missing']), 'conflicts': list(e['conflicts']) if s['conditional'] else [],
        })
    goals = [s for s in stop_list if s['role'] == 'goal']
    factor_avg = {k: (sum(s['factors'][k] for s in goals) // len(goals) if goals else 0) for k in FACTOR_KEYS}
    prereqs = sum(1 for s in stop_list if s['role'] == 'prerequisite' and s['status'] != 'route_completed')
    unknown_warnings = sum(sum(1 for w in s['warnings'] if w['certainty'] == 'unknown') for s in stop_list) \
        + sum(1 for w in route_warnings if w['certainty'] == 'unknown')
    base = sum(s['score'] for s in goals) // len(goals) if goals else 0
    score = max(0, base + strategy['coverage'] * max(0, len(goals) - 1) - 6 * prereqs - 4 * unknown_warnings)
    active = [s for s in stop_list if s['status'] != 'route_completed']
    current = active[0] if active else None
    deadlines = sorted([s for s in active if s['deadline']['days'] is not None], key=lambda s: (s['deadline']['days'], s['programId']))
    metrics = {
        'stops': len(stop_list), 'goals': len(goals), 'prerequisites': len(stop_list) - len(goals),
        'steps': sum(s['steps'] for s in stop_list),
        'remainingSteps': sum(s['progress']['total'] - s['progress']['confirmed'] for s in stop_list),
        'documentsListed': sum(len(s['documents']['items']) for s in stop_list),
        'documentsUnknown': sum(1 for s in stop_list if s['documents']['status'] == 'check_official'),
        'unknownConditions': sum(len(s['missing']) for s in stop_list),
        'unknownRelations': unknown_warnings,
        'earliestDeadline': {'programId': deadlines[0]['programId'], 'days': deadlines[0]['deadline']['days'], 'label': deadlines[0]['deadline']['label']} if deadlines else None,
        'minLeadDays': max([s['earliestFinishDays'] for s in stop_list], default=0),
        'completedStops': len(stop_list) - len(active),
    }
    ids = [s['programId'] for s in stop_list]
    return {
        'id': 'route-' + fnv1a('>'.join(ids)), 'strategy': strategy['id'], 'strategies': [strategy['id']], 'label': strategy['label'],
        'score': score, 'factors': factor_avg, 'stops': stop_list, 'warnings': route_warnings,
        'position': {
            'current': current['programId'] if current else None,
            'nextAction': {'programId': current['programId'], 'stepId': current['progress']['nextStepId'],
                           'title': current['progress']['nextStepTitle'] or current['title']} if current else None,
            'goal': goals[-1]['programId'] if goals else (ids[-1] if ids else None),
            'completed': [s['programId'] for s in stop_list if s['status'] == 'route_completed'],
        },
        'metrics': metrics, 'pros': [], 'cons': [], 'feasible': True, 'recommended': False,
    }


def pick_for(strategy, pool, inp, relations):
    limit = inp['preferences']['maxStops'] or strategy['maxStops']
    scored = sorted(pool, key=lambda c: (0 if c['progress']['state'] != 'not_started' else 1, -weighted(c['factors'], strategy['weights']), c['program']['id']))
    exclusive = [r for r in relations if r['type'] == 'exclusive' and r['certainty'] == 'confirmed']
    picked, skipped = [], []
    for c in scored:
        counted = sum(1 for p in picked if not p['done'])
        if not c['done'] and counted >= limit:
            continue
        clash = next((r for r in exclusive if c['program']['id'] in r['programs'] and any(p['program']['id'] in r['programs'] for p in picked)), None)
        if clash:
            kept = next(p for p in picked if p['program']['id'] in clash['programs'])
            skipped.append({'programId': c['program']['id'], 'relation': clash['id'], 'keptId': kept['program']['id']})
            continue
        picked.append(c)
    return picked, skipped


def build_route(catalog, inp, strategy, picked):
    assembled = assemble(catalog, inp, picked)
    excluded = [dict(b) for b in assembled['blocked']]
    sequence, cycle = order(assembled['stops'], assembled['edges'])
    if sequence is None:
        return {'infeasible': {'strategy': strategy['id'], 'label': strategy['label'], 'code': 'cycle', 'programs': cycle,
                               'explanation': CHANGE_LABELS['cycle']}, 'excluded': excluded}
    tl = timeline(catalog, assembled['stops'], sequence)
    if tl['unreachable']:
        drop = set(tl['unreachable'])
        grew = True
        while grew:
            grew = False
            for sid, s in assembled['stops'].items():
                if sid not in drop and any(d in drop for d in s['dependsOn']):
                    drop.add(sid)
                    grew = True
        for sid in sorted(drop):
            excluded.append({'programId': sid, 'code': 'deadline_unreachable', 'label': CHANGE_LABELS['deadline_unreachable']})
            assembled['stops'].pop(sid, None)
            assembled['edges'].pop(sid, None)
        for targets in assembled['edges'].values():
            targets[:] = [t for t in targets if t not in drop]
        sequence = [sid for sid in sequence if sid not in drop]
        tl = timeline(catalog, assembled['stops'], sequence)
    if not any(assembled['stops'][sid]['role'] == 'goal' for sid in sequence):
        return {'infeasible': None, 'excluded': excluded, 'empty': True}
    return {'route': route_from_stops(catalog, strategy, assembled, sequence, tl), 'excluded': excluded}


def annotate(routes):
    if not routes:
        return
    min_remaining = min(r['metrics']['remainingSteps'] for r in routes)
    max_goals = max(r['metrics']['goals'] for r in routes)
    max_certainty = max(r['factors']['certainty'] for r in routes)
    deadlines = sorted([r['metrics']['earliestDeadline'] for r in routes if r['metrics']['earliestDeadline']], key=lambda d: (d['days'], d['programId']))
    urgent = deadlines[0] if deadlines else None
    for route in routes:
        pros, cons = [], []
        if urgent:
            stop = next((s for s in route['stops'] if s['programId'] == urgent['programId']), None)
            if stop:
                pros.append(f"마감이 가장 가까운 ‘{stop['title']}’({urgent['label']})을 놓치지 않아요.")
            else:
                cons.append(f"마감이 가까운 제도({urgent['label']})가 이 경로에는 없어요.")
        m = route['metrics']
        if m['remainingSteps'] == min_remaining:
            pros.append(f"남은 단계가 가장 적어요 ({m['remainingSteps']}단계).")
        if m['goals'] == max_goals and max_goals > 1:
            pros.append(f"목적과 관련된 제도를 가장 많이 연결해요 ({m['goals']}개).")
        if route['factors']['certainty'] == max_certainty:
            pros.append('공식 자료로 확인된 조건의 비율이 가장 높아요.')
        if m['unknownConditions']:
            cons.append(f"추가 확인이 필요한 조건 {m['unknownConditions']}개가 있어요.")
        else:
            pros.append('모든 조건이 입력한 상황과 일치해요.')
        if m['prerequisites']:
            cons.append(f"선행 절차 {m['prerequisites']}개의 공식 승인이 먼저 필요해요.")
        if m['unknownRelations']:
            cons.append(f"제도 간 관계 {m['unknownRelations']}건이 공식 자료로 확인되지 않았어요.")
        for w in route['warnings']:
            if w['certainty'] == 'confirmed':
                cons.append(f"공식 확인된 수혜 제한: {w['title']} ({len(w['programs'])}개 제도)")
        if m['documentsUnknown']:
            cons.append(f"{m['documentsUnknown']}개 제도의 준비 서류는 공식 안내에서 확인해야 해요.")
        route['pros'], route['cons'] = pros, cons


def plan_input(catalog, options):
    profile = dict(options.get('profile') or {})
    profile['schoolId'] = profile.get('schoolId') or catalog['schools'][0]['id']
    progress = options.get('progress')
    return {'profile': profile, 'goal': normalize_goal(options.get('goal')),
            'preferences': normalize_preferences(options.get('preferences')),
            'progress': progress if isinstance(progress, dict) else {}, 'now': options['now']}


def plan_id_for(catalog, inp):
    progress = []
    for pid in sorted(inp['progress'].keys()):
        program = find_program(catalog, pid)
        if program:
            r = progress_of(program, inp['progress'][pid])
            progress.append([pid, r['confirmed'], r['state']])
    payload = {'v': ROUTER_VERSION, 'd': catalog['dataVersion'], 'p': profile_facts(inp['profile']), 'g': inp['goal'],
               'f': inp['preferences'], 'r': progress, 't': iso(inp['now'])}
    return 'plan-' + fnv1a(json.dumps(payload, ensure_ascii=False, separators=(',', ':')))


def plan_welfare_routes(catalog, options):
    inp = plan_input(catalog, options)
    relations = relations_of(catalog)
    candidates, excluded = build_pool(catalog, inp)
    cycles = dependency_cycles(catalog)
    in_cycle = {sid for c in cycles for sid in c}
    pool = []
    for c in candidates:
        reach, stack = set(), [c['program']['id']]
        while stack:
            sid = stack.pop()
            for r in relations:
                if r['type'] == 'requires' and r['certainty'] == 'confirmed' and r['to'] == sid and r['from'] not in reach:
                    reach.add(r['from'])
                    stack.append(r['from'])
        if c['program']['id'] in in_cycle or any(sid in in_cycle for sid in reach):
            excluded.append({'programId': c['program']['id'], 'code': 'cycle', 'label': CHANGE_LABELS['cycle']})
        else:
            pool.append(c)
    routes, infeasible, seen, variants = [], [], {}, []
    for strategy in STRATEGIES:
        picked, skipped = pick_for(strategy, pool, inp, relations)
        variants.append({'strategy': strategy, 'picked': picked})
        for skip in skipped:
            swapped, _ = pick_for(strategy, [c for c in pool if c['program']['id'] != skip['keptId']], inp, relations)
            variants.append({'strategy': {**strategy, 'id': f"{strategy['id']}-alt", 'label': f"{strategy['label']} · 대체"}, 'picked': swapped})
    for variant in variants:
        if not variant['picked']:
            continue
        built = build_route(catalog, inp, variant['strategy'], variant['picked'])
        for entry in built['excluded']:
            if not any(e['programId'] == entry['programId'] and e['code'] == entry['code'] for e in excluded):
                excluded.append(entry)
        if built.get('infeasible'):
            item = built['infeasible']
            if not any(i['code'] == item['code'] and i['programs'] == item['programs'] for i in infeasible):
                infeasible.append(item)
            continue
        if not built.get('route'):
            continue
        route = built['route']
        key = '>'.join(s['programId'] for s in route['stops'])
        if key in seen:
            if variant['strategy']['id'] not in seen[key]['strategies']:
                seen[key]['strategies'].append(variant['strategy']['id'])
            continue
        seen[key] = route
        routes.append(route)
    focus = inp['preferences']['focus']
    preferred = next((r for r in routes if focus in r['strategies']), None)
    routes.sort(key=lambda r: (0 if r is preferred else 1, -r['score'], r['id']))
    if routes:
        routes[0]['recommended'] = True
    annotate(routes)
    excluded.sort(key=lambda e: (e['programId'], e['code']))
    return {
        'engine': 'stepnav-welfare-router', 'version': ROUTER_VERSION, 'planId': plan_id_for(catalog, inp),
        'dataVersion': catalog['dataVersion'], 'generatedAt': iso(inp['now']),
        'goal': inp['goal'], 'preferences': inp['preferences'],
        'routes': routes, 'infeasible': infeasible, 'excluded': excluded, 'cycles': cycles,
        'notice': OFFICIAL_NOTICE,
    }


def replan_welfare_route(catalog, options):
    previous = options.get('previous') or {}
    inp = plan_input(catalog, {**options, 'goal': previous.get('goal')})
    stops = uniq([s for s in previous.get('stops') or [] if isinstance(s, str)])
    prior_profile = {**inp['profile'], **(previous.get('profile') or {})}
    changes, preserved, keep, blocked_ids = [], [], [], []
    if previous.get('dataVersion') and previous['dataVersion'] != catalog['dataVersion']:
        changes.append({'programId': None, 'code': 'catalog_updated', 'label': CHANGE_LABELS['catalog_updated']})
    for sid in stops:
        program = find_program(catalog, sid)
        if not program:
            changes.append({'programId': sid, 'code': 'program_removed', 'label': CHANGE_LABELS['program_removed']})
            blocked_ids.append(sid)
            continue
        record = inp['progress'].get(sid)
        progress = progress_of(program, record)
        recorded = len(record['confirmed']) if isinstance(record, dict) and isinstance(record.get('confirmed'), list) else 0
        if recorded > progress['confirmed']:
            changes.append({'programId': sid, 'code': 'steps_changed', 'label': CHANGE_LABELS['steps_changed']})
        if progress['state'] != 'not_started':
            preserved.append({'programId': sid, 'title': program['title'], 'state': progress['state'],
                              'confirmed': progress['confirmed'], 'total': progress['total']})
        if progress['state'] == 'route_completed':
            keep.append(sid)
            continue
        e = _evaluate(program, inp['profile'], inp['now'])
        code = None
        if program.get('retired'):
            code = 'retired'
        elif e['availability'] == 'closed':
            code = 'deadline_passed'
        elif e['availability'] == 'upcoming':
            code = 'not_open'
        elif e['eligibility'] == 'ineligible':
            before = _evaluate(program, prior_profile, inp['now'])
            facts = profile_facts(inp['profile'])
            prev_profile = previous.get('profile') or {}
            changed = any((prev_profile.get(f) if prev_profile.get(f) is not None else facts.get(f)) != facts.get(f) for f in ('enrollment', 'year', 'major', 'residence', 'age', 'employment'))
            code = 'profile_changed' if changed and before['eligibility'] != 'ineligible' else 'condition_changed'
        if code:
            if code in ('profile_changed', 'condition_changed'):
                label = f"{CHANGE_LABELS[code]} {e['conflicts'][0] if e['conflicts'] else ''}".strip()
            else:
                label = CHANGE_LABELS[code]
            changes.append({'programId': sid, 'code': code, 'label': label})
            blocked_ids.append(sid)
        else:
            keep.append(sid)
    blocked_categories = uniq([p['category'] for p in (find_program(catalog, b) for b in blocked_ids) if p])
    replacements_pool = []
    for program in catalog['programs']:
        if program.get('retired') or not program_in_school(program, inp['profile']['schoolId']) or program['id'] in stops:
            continue
        if program['category'] not in blocked_categories and not (inp['goal']['destination'] and goal_match(catalog, program, inp['goal']['destination'])):
            continue
        replacements_pool.append(program['id'])
    targets = uniq(keep + sorted(replacements_pool) + [t for t in inp['goal']['targets'] if t not in blocked_ids])
    plan = plan_welfare_routes(catalog, {
        'profile': inp['profile'], 'goal': {**inp['goal'], 'targets': targets},
        'preferences': {**inp['preferences'], 'focus': previous.get('focus') or inp['preferences']['focus']},
        'progress': inp['progress'], 'now': inp['now'],
    })
    chosen = plan['routes'][0] if plan['routes'] else None
    replacements = []
    if chosen:
        added = [s['programId'] for s in chosen['stops'] if s['programId'] not in stops]
        for sid in blocked_ids:
            program = find_program(catalog, sid)
            category = program['category'] if program else None
            to = [a for a in added if find_program(catalog, a)['category'] == category]
            replacements.append({'from': sid, 'to': to if to else added[:1]})
    unchanged = not changes and chosen is not None and '>'.join(s['programId'] for s in chosen['stops']) == '>'.join(stops)
    return {
        **plan,
        'replan': {
            'previousPlanId': previous.get('planId') or None, 'previousRouteId': previous.get('routeId') or None,
            'required': len(changes) > 0, 'unchanged': bool(unchanged),
            'changes': changes, 'preserved': preserved, 'replacements': replacements,
            'label': f'{len(changes)}건의 변경으로 남은 경로를 다시 구성했어요.' if changes else '변경 사항이 없어 기존 경로를 유지해요.',
        },
    }
