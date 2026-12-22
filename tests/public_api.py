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


class SourceRefreshTests(unittest.TestCase):
    def test_wake_and_concurrent_refresh_charge_once(self):
        from scripts import source_health as h
        from concurrent.futures import ThreadPoolExecutor
        with patch.dict(h.latest, {'central': (100, True, 2)}), patch.dict(h.reasons), \
                patch.object(h.time, 'time', return_value=7500), \
                patch.object(h.Path, 'read_text', return_value='STEPNAV_CENTRAL_WELFARE_SERVICE_KEY=demo'), \
                patch.object(h, 'probe', return_value=True) as call:
            self.assertEqual(h.snapshot('central')['reason'], 'STALE')
            with ThreadPoolExecutor(max_workers=4) as pool:
                self.assertEqual(sum(pool.map(h.refresh_due, ['central'] * 4)), 1)
            self.assertEqual(call.call_count, 1)
            self.assertEqual(h.snapshot('central')['status'], 'ok')
            self.assertFalse(h.refresh_due('central'))

    def test_local_refresh_is_explicit_and_does_not_echo_errors(self):
        from scripts import source_health as h
        from http.client import HTTPConnection
        from threading import Thread
        with h.HTTPServer(('127.0.0.1', 0), h.Handler) as server, \
                patch.dict(h.latest, clear=True), patch.dict(h.reasons, clear=True), \
                patch.dict(h.os.environ, STEPNAV_LOCAL_RECHECK='0'), \
                patch.object(h.Path, 'read_text', return_value='STEPNAV_YOUTH_API_KEY=demo'), \
                patch.object(h, 'probe', side_effect=OSError('sensitive')) as call:
            server.source = 'youth'
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                def request(method, path, *headers):
                    conn = HTTPConnection('127.0.0.1', server.server_port, timeout=2)
                    try:
                        conn.request(method, path, headers=dict(headers))
                        r = conn.getresponse()
                        return r.status, r.read()
                    finally:
                        conn.close()
                header = ('X-Local-Recheck', '1')
                path = '/internal/recheck'
                self.assertEqual(request('POST', path, header)[0], 403)
                h.os.environ['STEPNAV_LOCAL_RECHECK'] = '1'
                self.assertEqual(request('GET', '/api/health')[0], 200)
                self.assertEqual(request('POST', path)[0], 403)
                self.assertEqual(request('POST', path, header, ('Origin', 'http://localhost'))[0], 403)
                self.assertEqual(request('POST', path + '?extra', header)[0], 403)
                call.assert_not_called()
                code, body = request('POST', path, header)
                self.assertEqual(code, 200)
                self.assertNotIn(b'sensitive', body)
                self.assertEqual(json.loads(body)['reason'], 'NETWORK')
                self.assertTrue(json.loads(body)['refreshed'])
                self.assertFalse(json.loads(request('POST', path, header)[1])['refreshed'])
                self.assertEqual(call.call_count, 1)
            finally:
                server.shutdown()
