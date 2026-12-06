import unittest
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from fastapi.testclient import TestClient
import backend.main as backend
from backend.main import app, evaluate, read_catalog

class APITests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp=TemporaryDirectory()
        cls.addClassCleanup(cls.temp.cleanup)
        original_db=backend.DB
        cls.addClassCleanup(setattr,backend,'DB',original_db)
        backend.DB=Path(cls.temp.name)/'catalog.sqlite3'
        cls.client=TestClient(app)
        cls.client.__enter__()
    @classmethod
    def tearDownClass(cls): cls.client.__exit__(None,None,None)
    def test_health_and_sqlite(self):
        r=self.client.get('/api/health');self.assertEqual(r.status_code,200)
        self.assertGreaterEqual(r.json()['programs'],14);self.assertEqual(r.json()['storage'],'sqlite')
        self.assertEqual(r.json()['dataVersion'],read_catalog()['dataVersion'])
    def test_catalog_and_school(self):
        self.assertEqual(self.client.get('/api/catalog').json()['schools'][0]['id'],'jbnu')
        self.assertEqual(self.client.get('/api/schools').json()[0]['name'],'전북대학교')
    def test_published_catalog_is_reloaded_while_api_is_running(self):
        import json
        from unittest.mock import patch
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'catalog.json'
            data = self.client.get('/api/catalog').json()
            program = next(p for p in data['programs'] if 'welfare' in p)
            self.assertEqual(program['welfare']['fields']['apply'], 'Unknown')
            program['retired'] = True
            path.write_text(json.dumps(data), encoding='utf-8')
            with patch.object(backend, 'CATALOG', path):
                result = self.client.get('/api/programs/' + program['id']).json()
                self.assertTrue(result['retired'])
                items = self.client.get('/api/programs?category=aid').json()['items']
                self.assertNotIn(program['id'], {p['id'] for p in items})
                result = self.client.post('/api/evaluate',json={'programId':program['id'],'profile':{}}).json()
                self.assertEqual(result['availability'], 'closed')
    def test_filter_and_not_found(self):
        r=self.client.get('/api/programs?category=aid').json();self.assertTrue(r['items']);self.assertTrue(all(p['category']=='aid' for p in r['items']))
        self.assertEqual(self.client.get('/api/programs/no-such-id').status_code,404)
        self.assertEqual(self.client.get('/api/programs?school_id=unknown').status_code,404)
    def test_evaluation_does_not_require_personal_identifiers(self):
        r=self.client.post('/api/evaluate',json={'programId':'personal-counseling','profile':{'enrollment':'leave'}})
        self.assertEqual(r.status_code,200);self.assertEqual(r.json()['status'],'matched')
    def test_unknown_fields_are_rejected(self):
        r=self.client.post('/api/evaluate',json={'programId':'personal-counseling','profile':{'studentNumber':'test-private-value'}})
        self.assertEqual(r.status_code,422)
        self.assertNotIn('test-private-value',r.text)
    def test_invalid_status_and_school(self):
        self.assertEqual(self.client.post('/api/evaluate',json={'programId':'personal-counseling','profile':{'enrollment':'unknown'}}).status_code,422)
        self.assertEqual(self.client.post('/api/evaluate',json={'programId':'personal-counseling','profile':{'schoolId':'other'}}).status_code,422)
    def test_api_does_not_cache_profile_responses(self):
        r=self.client.post('/api/evaluate',json={'programId':'medical-aid','profile':{'enrollment':'enrolled'}})
        self.assertEqual(r.json()['status'],'check')
        self.assertEqual(r.json()['eligibility'],'unknown')
        self.assertTrue(any(c['code']=='official_review' for c in r.json()['conditions']))
        self.assertEqual(r.headers['cache-control'],'no-store')
    def test_interests_use_only_catalog_values(self):
        r=self.client.post('/api/evaluate',json={'programId':'medical-aid','profile':{'interests':['private-test-input']}})
        self.assertEqual(r.status_code,422)
        self.assertNotIn('private-test-input',r.text)
    def test_python_matches_shared_engine_fixtures(self):
        import json,subprocess
        cases=[{'enrollment':e,'year':y,'major':m} for e in ['','enrolled','leave','graduate'] for y in ['','1','2'] for m in ['','cs','other']]
        data=read_catalog()
        times=['2026-12-03T01:00:00+09:00','2026-12-07T00:00:00+09:00','2026-12-24T13:00:00.001+09:00']
        code="""
import {evaluate} from './lib/engine.js';
import {readFileSync} from 'node:fs';
const catalog=JSON.parse(readFileSync('data/catalog.json'));
let input='';
for await(const part of process.stdin)input+=part;
const {cases,times}=JSON.parse(input);
console.log(JSON.stringify(times.flatMap(time=>catalog.programs.flatMap(p=>cases.map(profile=>evaluate(p,profile,new Date(time)))))));
"""
        results=json.loads(subprocess.check_output(['node','--input-type=module','-e',code],input=json.dumps({'cases':cases,'times':times}).encode()))
        expected=[evaluate(p,profile,datetime.fromisoformat(time)) for time in times for p in data['programs'] for profile in cases]
        self.assertEqual(results,expected)

    # ---------------------------------------------------------------- Phase 4 welfare routing
    plan_body={'profile':{'schoolId':'jbnu','enrollment':'enrolled','year':'2','major':'cs','interests':['aid']},
               'goal':{'destination':'장학금'},'now':'2026-12-03T10:00:00+09:00'}
    def test_relations_endpoint_and_health(self):
        r=self.client.get('/api/relations').json()
        self.assertEqual(r['dataset'],'operational')
        self.assertEqual(r['dataVersion'],read_catalog()['dataVersion'])
        self.assertTrue(all(x['source'].startswith('https://') for x in r['relations']))
        health=self.client.get('/api/health').json()
        self.assertEqual(health['relations'],len(r['relations']))
        self.assertEqual(health['dataset'],'operational')
    def test_plan_endpoint_returns_composite_routes(self):
        r=self.client.post('/api/routes/plan',json=self.plan_body)
        self.assertEqual(r.status_code,200)
        self.assertEqual(r.headers['cache-control'],'no-store')
        plan=r.json()
        best=plan['routes'][0]
        self.assertTrue(best['recommended'])
        self.assertEqual(best['stops'][0]['programId'],'j-point')
        self.assertGreaterEqual(len(best['stops']),3)
        self.assertTrue(all(s['official']=={'application':'unverified','decision':'unverified'} for s in best['stops']))
        self.assertEqual(self.client.post('/api/routes/plan',json=self.plan_body).json(),plan)
    def test_replan_endpoint_explains_deadline_and_preserves_progress(self):
        plan=self.client.post('/api/routes/plan',json=self.plan_body).json()
        best=plan['routes'][0]
        previous={'planId':plan['planId'],'routeId':best['id'],'strategy':best['strategy'],'dataVersion':plan['dataVersion'],
                  'goal':plan['goal'],'focus':'balanced','stops':[s['programId'] for s in best['stops']],
                  'profile':{'enrollment':'enrolled','year':'2','major':'cs'}}
        body={**self.plan_body,'now':'2026-12-07T09:00:00+09:00','previous':previous,
              'progress':{'j-point':{'phase':'paused','confirmed':['j-point-0']}}}
        r=self.client.post('/api/routes/replan',json=body).json()
        self.assertEqual([(c['programId'],c['code']) for c in r['replan']['changes']],[('j-point','deadline_passed')])
        self.assertEqual(r['replan']['preserved'][0]['confirmed'],1)
        self.assertNotIn('j-point',[s['programId'] for s in r['routes'][0]['stops']])
    def test_routing_rejects_invalid_input_without_echo(self):
        bad={**self.plan_body,'profile':{'studentNumber':'private-route-value'}}
        r=self.client.post('/api/routes/plan',json=bad)
        self.assertEqual(r.status_code,422);self.assertNotIn('private-route-value',r.text)
        r=self.client.post('/api/routes/plan',json={**self.plan_body,'preferences':{'focus':'private-focus-value'}})
        self.assertEqual(r.status_code,422);self.assertNotIn('private-focus-value',r.text)
        self.assertEqual(self.client.post('/api/routes/plan',json={**self.plan_body,'goal':{'category':'nope'}}).status_code,422)
        self.assertEqual(self.client.post('/api/routes/plan',json={**self.plan_body,'now':'2026-12-03T10:00:00'}).status_code,422)
    def test_python_router_matches_js_engine(self):
        import json,subprocess
        from backend import router
        code="""
import {readFileSync} from 'node:fs';
import {planWelfareRoutes, replanWelfareRoute, journeySnapshot} from './lib/welfare-router.js';
import {catalogVersion} from './scripts/catalog-version.mjs';
const data={operational:JSON.parse(readFileSync('data/catalog.json')),synthetic:JSON.parse(readFileSync('tests/fixtures/synthetic-catalog.json'))};
const changed=structuredClone(data.synthetic);
changed.programs=changed.programs.filter(p=>p.id!=='synthetic-orientation');
changed.relations=changed.relations.filter(r=>!JSON.stringify(r).includes('synthetic-orientation'));
changed.programs.find(p=>p.id==='synthetic-grant-a').rules[0].allowed=['leave'];
changed.programs.find(p=>p.id==='synthetic-grant-a').rules[0].excluded=['enrolled','graduate'];
changed.dataVersion=catalogVersion(changed);
data.changed=changed;
const profiles=[{},{enrollment:'enrolled',year:'2',major:'cs',interests:['aid']},{enrollment:'leave'},{enrollment:'graduate',interests:['learning']},{enrollment:'enrolled',year:'1',major:'other'}];
const goals=[{destination:'장학금'},{destination:'상담'},{destination:'면접'},{destination:'휴학'},{category:'campus'},{targets:['leave-guide','medical-aid','personal-counseling']},{targets:['return-guide','j-point','vibe']}];
const times=['2026-12-03T10:00:00+09:00','2026-12-06T23:59:00+09:00','2026-12-07T09:00:00+09:00','2026-12-24T13:00:00.001+09:00'];
const prefs=[{},{focus:'urgent'},{focus:'simple',maxStops:1},{focus:'certain',avoid:['j-point']}];
const cases=[];
let i=0;
for(const profile of profiles)for(const goal of goals){const t=times[i%times.length],preferences=prefs[i%prefs.length];i++;
  const progress=i%3===0?{'j-point':{phase:'paused',confirmed:['j-point-0']},'medical-aid':{phase:'completed',confirmed:['medical-aid-0','medical-aid-1','medical-aid-2']}}:{};
  cases.push({data:'operational',kind:'plan',options:{profile:{schoolId:'jbnu',...profile},goal,preferences,progress,now:t}});}
const sp={schoolId:'synthetic-univ',enrollment:'enrolled'};
for(const goal of [{destination:'지원금'},{targets:['synthetic-fast-grant','synthetic-grant-b']},{targets:['synthetic-grant-b','synthetic-health']},{destination:'휴학'}])
  for(const t of ['2026-11-28T10:00:00+09:00','2026-12-03T10:00:00+09:00'])cases.push({data:'synthetic',kind:'plan',options:{profile:sp,goal,now:t}});
cases.push({data:'synthetic',kind:'plan',options:{profile:{schoolId:'synthetic-univ',enrollment:'leave'},goal:{destination:'지원금'},now:times[0]}});
// 1.0.0-rc.2: an abbreviation typed with or without its hyphen is planned identically by both engines.
for(const destination of ['J-Point','jpoint','J Point'])for(const t of [times[0],times[2]])cases.push({data:'operational',kind:'plan',options:{profile:{schoolId:'jbnu',enrollment:'enrolled',year:'2',major:'cs'},goal:{destination},now:t}});
const replans=[
  ['operational','operational',{schoolId:'jbnu',enrollment:'enrolled',year:'2',major:'cs',interests:['aid']},{destination:'장학금'},{'j-point':{phase:'paused',confirmed:['j-point-0']}},times[0],times[2],null],
  ['operational','operational',{schoolId:'jbnu',enrollment:'enrolled'},{targets:['medical-aid','personal-counseling']},{'medical-aid':{phase:'paused',confirmed:['medical-aid-0']}},times[0],times[0],{enrollment:'leave'}],
  ['operational','operational',{schoolId:'jbnu',enrollment:'enrolled',year:'2',major:'cs'},{destination:'장학금'},{},times[0],times[0],null],
  ['synthetic','changed',sp,{destination:'지원금'},{'synthetic-grant-a':{phase:'paused',confirmed:['synthetic-grant-a-0']}},times[0],times[0],null]
];
for(const [from,to,profile,goal,progress,t0,t1,change] of replans){
  const plan=planWelfareRoutes(data[from],{profile,goal,now:new Date(t0)});
  const previous=journeySnapshot(data[from],plan,plan.routes[0],profile);
  cases.push({data:to,kind:'replan',options:{previous,profile:{...profile,...(change||{})},progress,now:t1}});
}
const results=cases.map(c=>{const o={...c.options,now:new Date(c.options.now)};return c.kind==='plan'?planWelfareRoutes(data[c.data],o):replanWelfareRoute(data[c.data],o);});
console.log(JSON.stringify({cases,results,changed}));
"""
        out=json.loads(subprocess.check_output(['node','--input-type=module','-e',code]))
        data={'operational':read_catalog(),'synthetic':json.loads(Path('tests/fixtures/synthetic-catalog.json').read_text()),'changed':out['changed']}
        self.assertGreater(len(out['cases']),40)
        for case,expected in zip(out['cases'],out['results']):
            options={**case['options'],'now':datetime.fromisoformat(case['options']['now'])}
            fn=router.plan_welfare_routes if case['kind']=='plan' else router.replan_welfare_route
            with self.subTest(case=json.dumps(case,ensure_ascii=False)[:160]):
                self.assertEqual(fn(data[case['data']],options),expected)
    def test_abbreviation_spellings_resolve_like_the_hyphenated_name(self):
        from backend import router
        self.assertEqual({router.search_key(v) for v in ['J-Point','jpoint','J Point','Ｊ–Point']},{'jpoint'})
        options=lambda destination:{'profile':{'schoolId':'jbnu','enrollment':'enrolled','year':'2','major':'cs'},'goal':{'destination':destination},'now':datetime.fromisoformat('2026-12-03T10:00:00+09:00')}
        stops=lambda destination:[[s['programId'] for s in r['stops']] for r in router.plan_welfare_routes(read_catalog(),options(destination))['routes']]
        self.assertEqual(stops('J-Point')[0],['j-point'])
        for typed in ['jpoint','J Point','JPoint']:
            with self.subTest(typed=typed): self.assertEqual(stops(typed),stops('J-Point'))

# ---------------------------------------------------------------- release configuration (Phase 6)
class ReleaseConfigurationTests(unittest.TestCase):
    """Each environment is started in its own process, as it would be deployed."""
    PROBE = (
        "import json,sys;from pathlib import Path;from tempfile import TemporaryDirectory\n"
        "from fastapi.testclient import TestClient\n"
        "import backend.main as b\n"
        "with TemporaryDirectory() as d:\n"
        "    b.DB=Path(d)/'catalog.sqlite3'\n"
        "    with TestClient(b.app) as c:\n"
        "        h=c.get('/api/health')\n"
        "        print(json.dumps({'health':h.json(),'robots':h.headers.get('x-robots-tag'),'frame':h.headers.get('x-frame-options'),"
        "'nosniff':h.headers.get('x-content-type-options'),'cache':h.headers.get('cache-control'),"
        "'docs':c.get('/docs').status_code,'openapi':c.get('/openapi.json').status_code,'redoc':c.get('/redoc').status_code}))\n")

    def run_environment(self, name):
        import os, subprocess, sys
        env={k:v for k,v in os.environ.items() if k!='STEPNAV_ENV'}
        if name is not None: env['STEPNAV_ENV']=name
        return subprocess.run([sys.executable,'-W','ignore','-c',self.PROBE],env=env,capture_output=True,text=True,cwd=Path(__file__).resolve().parent.parent)

    def test_health_reports_when_the_published_data_last_changed(self):
        # Phase 8: the publication time comes from the change history; entries without one are reported as unknown, not guessed.
        import json
        log=json.loads(backend.CHANGELOG.read_text(encoding='utf-8'))
        original_db,original_log=backend.DB,backend.CHANGELOG
        with TemporaryDirectory() as temp:
            backend.DB=Path(temp)/'catalog.sqlite3'
            try:
                with TestClient(app) as client:
                    published=lambda: client.get('/api/health').json()['dataPublishedAt']
                    self.assertEqual(published(),log['entries'][-1].get('publishedAt'))
                    backend.CHANGELOG=Path(temp)/'catalog-changelog.json'
                    self.assertIsNone(published())
                    log['entries'][-1]['publishedAt']='2026-12-04T01:00:00.000Z'
                    backend.CHANGELOG.write_text(json.dumps(log),encoding='utf-8')
                    self.assertEqual(published(),'2026-12-04T01:00:00.000Z')
            finally:
                backend.DB,backend.CHANGELOG=original_db,original_log

    def test_version_comes_from_package_json_and_health_reports_data_age_inputs(self):
        import json
        version=json.loads((Path(__file__).resolve().parent.parent/'package.json').read_text(encoding='utf-8'))['version']
        self.assertEqual(backend.VERSION,version)
        self.assertEqual(app.version,version)
        data=read_catalog()
        with TemporaryDirectory() as temp:
            original=backend.DB
            backend.DB=Path(temp)/'catalog.sqlite3'
            try:
                with TestClient(app) as client:
                    health=client.get('/api/health').json()
            finally:
                backend.DB=original
        self.assertEqual(health['version'],version)
        self.assertEqual(health['updatedAt'],data['updatedAt'])
        self.assertIn(health['environment'],backend.ENVIRONMENTS)

    def test_production_hides_api_documentation_and_is_indexable(self):
        import json
        result=self.run_environment('production')
        self.assertEqual(result.returncode,0,result.stderr)
        probe=json.loads(result.stdout)
        self.assertEqual(probe['health']['environment'],'production')
        self.assertEqual([probe['docs'],probe['openapi'],probe['redoc']],[404,404,404])
        self.assertIsNone(probe['robots'])
        self.assertEqual([probe['frame'],probe['nosniff'],probe['cache']],['DENY','nosniff','no-store'])

    def test_development_and_staging_keep_documentation_and_stay_out_of_search(self):
        import json
        for name,expected in ((None,'development'),('staging','staging')):
            with self.subTest(environment=expected):
                result=self.run_environment(name)
                self.assertEqual(result.returncode,0,result.stderr)
                probe=json.loads(result.stdout)
                self.assertEqual(probe['health']['environment'],expected)
                self.assertEqual([probe['docs'],probe['openapi'],probe['redoc']],[200,200,404])
                self.assertEqual(probe['robots'],'noindex, nofollow')

    def test_an_unknown_environment_name_refuses_to_start(self):
        result=self.run_environment('prod')
        self.assertNotEqual(result.returncode,0)
        self.assertIn('STEPNAV_ENV must be one of',result.stderr)

    def test_unexpected_failures_answer_without_internals_or_request_content(self):
        with TemporaryDirectory() as temp:
            original_db,original_catalog=backend.DB,backend.CATALOG
            backend.DB=Path(temp)/'catalog.sqlite3'
            try:
                with TestClient(app,raise_server_exceptions=False) as client:
                    backend.CATALOG=Path(temp)/'missing-catalog.json'
                    response=client.post('/api/evaluate',json={'programId':'j-point','profile':{'enrollment':'enrolled','major':'cs'}})
            finally:
                backend.DB,backend.CATALOG=original_db,original_catalog
        self.assertEqual(response.status_code,500)
        self.assertEqual(response.headers['cache-control'],'no-store')
        body=response.text
        self.assertIn('요청을 처리하지 못했습니다',body)
        for leaked in ('Traceback','missing-catalog','enrolled','j-point',temp):
            self.assertNotIn(leaked,body)

if __name__=='__main__':unittest.main()
