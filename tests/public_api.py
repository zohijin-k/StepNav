import json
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
