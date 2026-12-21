"""Isolated SQLite recovery drills and a read-only check of the actual release pair."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from backend import main


class CatalogOperations(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(main, 'DB', self.root / 'test.sqlite3'))

    def test_failed_replacement_rolls_back_and_a_valid_replacement_recovers(self):
        path = self.root / 'catalog.json'
        self.enterContext(patch.object(main, 'CATALOG', path))
        body = (Path(__file__).parent / 'fixtures' / 'synthetic-catalog.json').read_bytes()
        path.write_bytes(body)
        main.initialize()
        before = main.read_catalog()
        duplicate = json.loads(body)
        duplicate['programs'].append(duplicate['programs'][0])
        candidate = self.root / 'next.json'
        candidate.write_text(json.dumps(duplicate), encoding='utf-8')
        candidate.replace(path)
        with self.assertRaises(sqlite3.IntegrityError):
            main.read_catalog()
        with closing(sqlite3.connect(main.DB)) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM programs').fetchone()[0], len(before['programs']))
        candidate.write_bytes(body)
        candidate.replace(path)
        self.assertEqual(main.read_catalog(), before)

    def test_history_is_limited_to_the_served_version(self):
        path = self.root / 'history.json'
        self.enterContext(patch.object(main, 'CHANGELOG', path))
        path.write_text(json.dumps({'entries': [{'dataVersion': v} for v in ['served', 'pending']]}), encoding='utf-8')
        self.assertEqual(main.published_changelog('served')['entries'], [{'dataVersion': 'served'}])
        self.assertEqual(main.published_changelog('unknown')['entries'], [])

    def test_operating_catalog_and_history_are_available_and_consistent(self):
        missing = [path.name for path in (main.CATALOG, main.CHANGELOG) if not path.is_file()]
        self.assertFalse(missing, 'Missing operating inputs: ' + ', '.join(missing))
        main.initialize()
        health = main.health()
        self.assertEqual(health['dataset'], 'operational')
        self.assertGreater(health['programs'], 0)
        self.assertTrue(main.published_changelog(health['dataVersion'])['entries'])
