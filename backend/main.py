"""StepNav's local data API. Profiles are evaluated in memory and never persisted."""
from contextlib import asynccontextmanager, closing
from datetime import datetime, date, time
from pathlib import Path
from typing import Literal
from zoneinfo import ZoneInfo
import json
import os
import sqlite3
from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from backend import router

ROOT = Path(__file__).resolve().parent.parent
DB = Path(os.environ.get('STEPNAV_CATALOG_DB', ROOT / '.run' / 'catalog.sqlite3'))
CATALOG = ROOT / 'data' / 'catalog.json'
KST = ZoneInfo('Asia/Seoul')

CHANGELOG = ROOT / 'data' / 'catalog-changelog.json'

# Release configuration. The service needs no secrets: every setting is a plain, non-sensitive value.
#   STEPNAV_ENV         development | staging | production (default: development)
#   STEPNAV_CATALOG_DB  path of the SQLite cache of the public catalog
ENVIRONMENTS = ('development', 'staging', 'production')
ENVIRONMENT = os.environ.get('STEPNAV_ENV') or 'development'
if ENVIRONMENT not in ENVIRONMENTS:
    raise RuntimeError('STEPNAV_ENV must be one of ' + ', '.join(ENVIRONMENTS))
PRODUCTION = ENVIRONMENT == 'production'
# package.json is the only place the service version is written.
VERSION = json.loads((ROOT / 'package.json').read_text(encoding='utf-8'))['version']

# Phase 3 (Welfare Data Pipeline): a reviewed catalog that is atomically replaced is re-imported on the next request.
def import_catalog(db):
    with CATALOG.open(encoding='utf-8') as handle:
        stat = os.fstat(handle.fileno())
        stamp = f'{stat.st_ino}:{stat.st_mtime_ns}:{stat.st_size}'
        previous = db.execute('SELECT payload FROM metadata WHERE id=?', ('catalog-file',)).fetchone()
        if previous and previous[0] == stamp:
            return
        data = json.load(handle)
        db.execute('DELETE FROM programs')
        db.executemany('INSERT INTO programs VALUES (?, ?, ?, ?)', [(p['id'],p['schoolId'],p['category'],json.dumps(p,ensure_ascii=False)) for p in data['programs']])
        db.execute('INSERT OR REPLACE INTO metadata VALUES (?,?)', ('catalog',json.dumps({k:v for k,v in data.items() if k!='programs'},ensure_ascii=False)))
        db.execute('INSERT OR REPLACE INTO metadata VALUES (?,?)', ('catalog-file',stamp))

def initialize():
    DB.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(DB)) as db, db:
        db.execute('BEGIN IMMEDIATE')
        db.execute('CREATE TABLE IF NOT EXISTS metadata (id TEXT PRIMARY KEY, payload TEXT NOT NULL)')
        db.execute('CREATE TABLE IF NOT EXISTS programs (id TEXT PRIMARY KEY, school_id TEXT NOT NULL, category TEXT NOT NULL, payload TEXT NOT NULL)')
        db.execute('CREATE INDEX IF NOT EXISTS school_category ON programs(school_id, category)')
        import_catalog(db)

def read_catalog():
    with closing(sqlite3.connect(DB)) as db, db:
        stat = CATALOG.stat()
        stamp = f'{stat.st_ino}:{stat.st_mtime_ns}:{stat.st_size}'
        previous = db.execute('SELECT payload FROM metadata WHERE id=?', ('catalog-file',)).fetchone()
        if not previous or previous[0] != stamp:
            db.execute('BEGIN IMMEDIATE')
            import_catalog(db)
        else:
            db.execute('BEGIN')
        meta = json.loads(db.execute('SELECT payload FROM metadata WHERE id=?',('catalog',)).fetchone()[0])
        meta['programs'] = [json.loads(row[0]) for row in db.execute('SELECT payload FROM programs ORDER BY rowid')]
        return meta

@asynccontextmanager
async def lifespan(app):
    initialize()
    yield

# Interactive API documentation is a development and staging aid; production does not expose it.
app = FastAPI(title='StepNav 학교 제도 API', version=VERSION, lifespan=lifespan,
              description='학교별 제도·공식 출처·신청 경로 제공. 프로필과 검색 내용을 저장하지 않습니다.',
              docs_url=None if PRODUCTION else '/docs', redoc_url=None, openapi_url=None if PRODUCTION else '/openapi.json')

@app.exception_handler(Exception)
async def unexpected_error(request, error):
    # Never echo request content or internals; the browser falls back to its bundled catalog.
    return JSONResponse({'detail':'요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'}, status_code=500,
                        headers={'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'})

@app.exception_handler(RequestValidationError)
async def invalid_request(request, error):
    return JSONResponse({'detail':'요청 형식을 확인해 주세요.'}, status_code=422)

@app.middleware('http')
async def headers(request, call_next):
    response = await call_next(request)
    response.headers['X-Content-Type-Options']='nosniff'
    response.headers['Cache-Control']='no-store'
    response.headers['Referrer-Policy']='strict-origin-when-cross-origin'
    response.headers['X-Frame-Options']='DENY'
    if not PRODUCTION: response.headers['X-Robots-Tag']='noindex, nofollow'
    return response

def published_changelog(data_version):
    log = json.loads(CHANGELOG.read_text(encoding='utf-8'))
    entries = log['entries']
    # A publisher prepares the history before switching the catalog. Expose history through the served version.
    for index in range(len(entries) - 1, -1, -1):
        if entries[index]['dataVersion'] == data_version:
            return {**log, 'entries': entries[:index + 1]}
    return {**log, 'entries': []}

@app.get('/api/health')
def health():
    data=read_catalog()
    # Phase 8: when the published data last changed. Entries recorded before publication times existed give None.
    try: published=published_changelog(data['dataVersion'])['entries'][-1].get('publishedAt')
    except (OSError, ValueError, LookupError): published=None
    return {'dataPublishedAt':published,'status':'ok','service':'stepnav','version':VERSION,'environment':ENVIRONMENT,'storage':'sqlite','programs':sum(not p.get('retired') for p in data['programs']),'schools':len(data['schools']),'profileStorage':'browser-only','generatedAI':False,'dataVersion':data['dataVersion'],'relations':len(data.get('relations',[])),'router':router.ROUTER_VERSION,'dataset':data.get('dataset'),'updatedAt':data['updatedAt']}

@app.get('/api/catalog')
def catalog(): return read_catalog()

@app.get('/api/schools')
def schools(): return read_catalog()['schools']

@app.get('/api/programs')
def programs(school_id: str='jbnu', category: str|None=None, q: str=Query(default='', max_length=180)):
    data=read_catalog()
    if school_id not in {s['id'] for s in data['schools']}: raise HTTPException(404,'학교를 찾을 수 없습니다.')
    items=[p for p in data['programs'] if not p.get('retired') and router.program_in_school(p, school_id) and (not category or p['category']==category)]
    if q: items=[p for p in items if q.casefold() in ' '.join([p['title'],p['summary'],*p['tags']]).casefold()]
    return {'items':items,'total':len(items)}

@app.get('/api/programs/{program_id}')
def program(program_id: str):
    result=next((p for p in read_catalog()['programs'] if p['id']==program_id),None)
    if result is None: raise HTTPException(404,'제도를 찾을 수 없습니다.')
    return result

class Profile(BaseModel):
    model_config=ConfigDict(extra='forbid')
    schoolId: str=Field(default='jbnu',max_length=50)
    enrollment: Literal['','enrolled','leave','graduate']=''
    year: Literal['','1','2','3','4','5']=''
    major: str=Field(default='',max_length=50)
    residence: Literal['','52000','52110','52130','52140','52180','52190','52210','52710','52720',
                       '52730','52740','52750','52770','52790','52800','outside']=''
    age: int|None=Field(default=None,ge=0,le=120,strict=True)
    employment: Literal['','employed','unemployed','self-employed']=''
    interests: list[str]=Field(default_factory=list,max_length=6)

class EvaluationRequest(BaseModel):
    model_config=ConfigDict(extra='forbid')
    programId: str=Field(max_length=100)
    profile: Profile

def rule_outcome(rule, value):
    if not value:
        return 'unknown', 'missing_input', rule['question']
    if value in rule['allowed']:
        return 'eligible', 'allowed_value', rule['pass']
    if value in rule.get('excluded', []):
        return 'ineligible', 'excluded_value', rule['fail']
    code = 'documented_exception' if value in rule.get('uncertain', []) else 'unverified_value'
    return 'unknown', code, rule['question']

def boundary(value, end=False):
    if not value:
        return None
    if 'T' in value:
        return datetime.fromisoformat(value)
    return datetime.combine(date.fromisoformat(value), time(23, 59, 59, 999000) if end else time(), KST)

def policy_conditions(policy, profile):
    facts = router.regional_profile(profile)
    conditions = []
    def condition(field, matches, missing, passed, failed):
        state, code, message = ('unknown', 'missing_input', missing) if matches is None else (
            ('eligible', 'allowed_value', passed) if matches else ('ineligible', 'excluded_value', failed))
        conditions.append({'field':field,'state':state,'code':code,'message':message})

    regions, residence = policy.get('residence'), facts.get('residence')
    if isinstance(regions, list):
        matches = residence in regions or bool(residence and residence.startswith('52') and '52000' in regions)
        condition('residence', None if not residence or residence == '52000' and not matches else matches,
                  '거주 시·군을 확인해 주세요.', '공식 거주지 조건과 맞아요.', '공식 거주지 조건과 달라요.')
    ages, age = policy.get('age'), facts.get('age')
    if isinstance(ages, dict):
        condition('age', None if age is None else ages['min'] <= age <= ages['max'], '생년월일을 입력해 주세요.',
                  '공식 연령 범위에 해당해요.', f"공식 연령 범위는 만 {ages['min']}~{ages['max']}세예요.")
    employment = facts.get('employment')
    if policy.get('employment') in router.EMPLOYMENT_CODES:
        condition('employment', None if employment in (None, 'self-employed') else employment == policy['employment'],
                  '공식 취업 상태 기준을 확인해 주세요.', '공식 취업 상태 조건과 맞아요.', '공식 취업 상태 조건과 달라요.')
    return conditions

def evaluate(item, profile, now=None):
    now = (now or datetime.now(KST)).astimezone(KST)
    now = now.replace(microsecond=now.microsecond // 1000 * 1000)
    conditions = []
    for rule in item.get('rules', []):
        state, code, message = rule_outcome(rule, profile.get(rule['field']))
        conditions.append({'field':rule['field'], 'state':state, 'code':code, 'message':message})
    conditions.extend(policy_conditions(item.get('policy', {}), profile))
    if item.get('reviewNote'):
        conditions.append({'field':None, 'state':'unknown', 'code':'official_review', 'message':item['reviewNote']})
    def messages(state):
        return [condition['message'] for condition in conditions if condition['state'] == state]
    reasons = messages('eligible')
    missing = list(dict.fromkeys(messages('unknown')))
    conflicts = messages('ineligible')
    eligibility = 'ineligible' if conflicts else 'unknown' if missing or not conditions else 'eligible'
    opening, cutoff = boundary(item.get('opensAt')), boundary(item.get('deadline'), end=True)
    announced_closed = item.get('policy',{}).get('applicationStatus') == 'closed'
    days = (cutoff.astimezone(KST).date() - now.date()).days if cutoff and not item.get('retired') and not announced_closed else None
    closed = bool(item.get('retired') or announced_closed or cutoff and now > cutoff)
    reference = item.get('welfare', {}).get('periodKind') == 'reference'
    stale = bool('rights' in item and item.get('checkedAt') and
                 (now.date() - date.fromisoformat(item['checkedAt'])).days > 30)
    uncertain = reference or stale or ('rights' in item and (not opening or not cutoff or not item.get('checkedAt')))
    if uncertain:
        days = None
    upcoming = bool(not closed and not reference and not stale and opening and now < opening)
    ongoing = item.get('policy', {}).get('applicationStatus') == 'ongoing'
    availability = ('closed' if closed else 'upcoming' if upcoming else 'unverified' if uncertain
                    else 'open' if opening or cutoff or ongoing else 'unverified')
    status = availability if closed or upcoming else {'eligible':'matched','unknown':'check','ineligible':'ineligible'}[eligibility]
    labels = {'closed':'접수 마감','upcoming':'접수 시작 전','ineligible':'조건이 맞지 않아요','check':'추가 확인 필요','matched':'입력 조건과 맞아요'}
    deadline_label = '공식 안내 종료' if item.get('retired') else labels['closed'] if closed else '오늘 마감' if days == 0 else f'D-{days}' if days is not None else item.get('schedule') or ('상시 안내' if ongoing else '접수 기간 확인 필요')
    if uncertain and not item.get('retired') and not announced_closed:
        deadline_label = '자료상 종료' if closed else '접수 기간 확인 필요'
    return {
        'status':status, 'eligibility':eligibility, 'availability':availability, 'conditions':conditions,
        'reasons':reasons, 'missing':missing, 'conflicts':conflicts,
        'deadline':{'closed':closed, 'days':days, 'label':deadline_label}, 'label':labels[status]
    }

@app.post('/api/evaluate')
def evaluate_profile(body: EvaluationRequest):
    data=read_catalog()
    item=next((p for p in data['programs'] if p['id']==body.programId),None)
    if item is None: raise HTTPException(404,'제도를 찾을 수 없습니다.')
    if body.profile.schoolId not in {s['id'] for s in data['schools']} or not router.program_in_school(item, body.profile.schoolId): raise HTTPException(422,'학교와 제도의 소속이 다릅니다.')
    school=next(s for s in data['schools'] if s['id']==body.profile.schoolId)
    options=school.get('profileFields',{}).get('major',{}).get('options',[])
    if body.profile.major and body.profile.major not in {v[0] for v in options}:
        raise HTTPException(422,'학교의 전공·모집 구분을 확인해 주세요.')
    if any(value not in {c['id'] for c in data['categories']} for value in body.profile.interests):
        raise HTTPException(422,'관심 분야를 확인해 주세요.')
    return evaluate(item,body.profile.model_dump())


# ---------------------------------------------------------------- welfare routing (Phase 4)
# Profiles, goals and progress are evaluated in memory only. Nothing in these requests is stored or logged.

@app.get('/api/changelog')
def changelog():
    return published_changelog(read_catalog()['dataVersion'])

@app.get('/api/relations')
def relations():
    data=read_catalog()
    return {'dataVersion':data['dataVersion'],'dataset':data.get('dataset'),'relations':data.get('relations',[])}

class Goal(BaseModel):
    model_config=ConfigDict(extra='forbid')
    destination: str=Field(default='',max_length=180)
    targets: list[str]=Field(default_factory=list,max_length=12)
    category: str=Field(default='all',max_length=50)

class Preferences(BaseModel):
    model_config=ConfigDict(extra='forbid')
    focus: Literal['balanced','urgent','simple','certain']='balanced'
    maxStops: int|None=Field(default=None,ge=1,le=6)
    avoid: list[str]=Field(default_factory=list,max_length=24)

class ProgressRecord(BaseModel):
    model_config=ConfigDict(extra='forbid')
    phase: Literal['ready','active','paused','rerouting','completed']='ready'
    confirmed: list[str]=Field(default_factory=list,max_length=30)

class PlanRequest(BaseModel):
    model_config=ConfigDict(extra='forbid')
    profile: Profile
    goal: Goal=Field(default_factory=Goal)
    preferences: Preferences=Field(default_factory=Preferences)
    progress: dict[str,ProgressRecord]=Field(default_factory=dict,max_length=60)
    now: datetime|None=None

class PreviousProfile(BaseModel):
    model_config=ConfigDict(extra='forbid')
    enrollment: Literal['','enrolled','leave','graduate']=''
    year: Literal['','1','2','3','4','5']=''
    major: str=Field(default='',max_length=50)
    residence: Literal['','52000','52110','52130','52140','52180','52190','52210','52710','52720',
                       '52730','52740','52750','52770','52790','52800','outside']=''
    age: int|None=Field(default=None,ge=0,le=120,strict=True)
    employment: Literal['','employed','unemployed','self-employed']=''

class PreviousJourney(BaseModel):
    model_config=ConfigDict(extra='forbid')
    planId: str|None=Field(default=None,max_length=40)
    routeId: str|None=Field(default=None,max_length=40)
    strategy: str|None=Field(default=None,max_length=40)
    dataVersion: str|None=Field(default=None,max_length=40)
    goal: Goal=Field(default_factory=Goal)
    focus: Literal['balanced','urgent','simple','certain']='balanced'
    stops: list[str]=Field(max_length=12)
    profile: PreviousProfile=Field(default_factory=PreviousProfile)
    createdAt: str|None=Field(default=None,max_length=40)

class ReplanRequest(PlanRequest):
    previous: PreviousJourney

def routing_context(body):
    data=read_catalog()
    profile=body.profile
    if profile.schoolId not in {s['id'] for s in data['schools']}: raise HTTPException(422,'학교를 확인해 주세요.')
    school=next(s for s in data['schools'] if s['id']==profile.schoolId)
    options=school.get('profileFields',{}).get('major',{}).get('options',[])
    majors={v[0] for v in options}
    if profile.major and profile.major not in majors: raise HTTPException(422,'학교의 전공·모집 구분을 확인해 주세요.')
    categories={c['id'] for c in data['categories']}
    if any(value not in categories for value in profile.interests): raise HTTPException(422,'관심 분야를 확인해 주세요.')
    if body.goal.category!='all' and body.goal.category not in categories: raise HTTPException(422,'복지 분야를 확인해 주세요.')
    now=(body.now or datetime.now(KST))
    if now.tzinfo is None: raise HTTPException(422,'기준 시각에는 시간대가 필요합니다.')
    options={'profile':profile.model_dump(),'goal':body.goal.model_dump(),'preferences':body.preferences.model_dump(),
             'progress':{k:v.model_dump() for k,v in body.progress.items()},'now':now}
    return data,options

@app.post('/api/routes/plan')
def plan_routes(body: PlanRequest):
    data,options=routing_context(body)
    return router.plan_welfare_routes(data,options)

@app.post('/api/routes/replan')
def replan_routes(body: ReplanRequest):
    data,options=routing_context(body)
    previous=body.previous.model_dump()
    if previous['profile'].get('major') and previous['profile']['major'] not in {v[0] for s in data['schools'] for v in s.get('profileFields',{}).get('major',{}).get('options',[])}:
        raise HTTPException(422,'이전 상황의 전공·모집 구분을 확인해 주세요.')
    return router.replan_welfare_route(data,{**options,'previous':previous})
