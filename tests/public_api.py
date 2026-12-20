import json
from datetime import datetime
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import main

FIXTURE = Path(__file__).parent / 'fixtures' / 'synthetic-catalog.json'
PROFILE = {'schoolId': 'synthetic-univ', 'enrollment': 'enrolled'}


class FixtureApiTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.multiple(
            main, CATALOG=FIXTURE, DB=Path(directory) / 'catalog.sqlite3',
            CHANGELOG=Path(directory) / 'no-published-changelog.json'))
        self.client = self.enterContext(TestClient(main.app))

    def test_health_and_catalog(self):
        with FIXTURE.open(encoding='utf-8') as fixture:
            catalog = json.load(fixture)
        health = self.client.get('/api/health')
        self.assertEqual(health.status_code, 200)
        self.assertEqual(health.json()['version'], main.VERSION)
        self.assertEqual(health.json()['dataset'], 'synthetic')
        self.assertEqual(self.client.get('/api/catalog').json(), catalog)
        self.assertEqual(self.client.get('/api/programs?school_id=synthetic-univ').json()['total'],
                         len(catalog['programs']))

    def test_evaluation_and_route(self):
        evaluation = self.client.post('/api/evaluate', json={
            'programId': 'synthetic-grant-a', 'profile': PROFILE})
        self.assertEqual(evaluation.status_code, 200)
        self.assertEqual(evaluation.json()['eligibility'], 'eligible')
        route = self.client.post('/api/routes/plan', json={
            'profile': PROFILE, 'goal': {'targets': ['synthetic-fast-grant']},
            'now': '2026-11-28T10:00:00+09:00'})
        self.assertEqual(route.status_code, 200)
        self.assertEqual([stop['programId'] for stop in route.json()['routes'][0]['stops']],
                         ['synthetic-orientation', 'synthetic-fast-grant'])

    def test_profile_fields_are_validated_and_responses_are_not_cached(self):
        response = self.client.post('/api/evaluate', json={
            'programId': 'synthetic-grant-a', 'profile': {**PROFILE, 'unexpected': 'fixture-marker'}})
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.headers['cache-control'], 'no-store')
        self.assertNotIn('fixture-marker', response.text)

class DeadlineParityTests(unittest.TestCase):
    def test_reference_expiry_and_missing_dates(self):
        now = datetime(2026, 12, 20, tzinfo=main.KST)
        item = dict(rights={'name':'demo'}, checkedAt='2026-12-15',
                    opensAt='2026-01-01', deadline='2026-12-31')
        for change in [{'welfare':{'periodKind':'reference'}}, {'checkedAt':'2026-11-19'}, {'opensAt':None}]:
            result = main.evaluate({**item, **change}, {}, now)
            self.assertEqual(result['availability'], 'unverified')
            self.assertIsNone(result['deadline']['days'])
        self.assertEqual(main.evaluate({**item, 'opensAt':'2026-12-22','deadline':None}, {}, now)['availability'], 'upcoming')
        self.assertEqual(main.evaluate(item, {}, now)['deadline']['days'], 11)
        self.assertEqual(main.evaluate(item, {}, datetime(2027,1,1,tzinfo=main.KST))['availability'], 'closed')


class ExternalHealthTests(unittest.TestCase):
    def test_error_payloads_are_not_healthy(self):
        from scripts.source_health import valid, refresh, snapshot
        self.assertTrue(valid('gov24', json.dumps({'totalCount':1, 'data':[{'서비스ID':'test'}]})))
        self.assertFalse(valid('gov24', '{"totalCount":0,"data":[]}'))
        self.assertFalse(valid('youth', '{"resultCode":403}'))
        self.assertTrue(valid('local', '<response><totalCount>1</totalCount><servId>A</servId></response>'))
        self.assertFalse(valid('central', '<response><totalCount>0</totalCount></response>'))
        with patch('scripts.source_health.Path.read_text', return_value=''), patch('scripts.source_health.probe', side_effect=ValueError('no-log')):
            refresh('gov24')
        self.assertEqual(snapshot('gov24')['status'], 'down')
        self.assertNotIn('no-log', str(snapshot('gov24')))

    def test_an_old_success_expires_even_when_the_http_server_is_still_answering(self):
        from scripts.source_health import latest, snapshot, INTERVAL
        with patch.dict(latest, {'local':(100,True,30)}):
            with patch('scripts.source_health.time.time', return_value=200):
                self.assertEqual(snapshot('local')['status'], 'ok')
            with patch('scripts.source_health.time.time', return_value=100+INTERVAL+300):
                self.assertEqual(snapshot('local')['status'], 'down')
