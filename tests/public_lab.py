import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.directory import refresh
from scripts.directory_store import DirectoryStore
from scripts.directory_lab import sample


class LabEvents(unittest.TestCase):
    def test_failure_and_retry_history_are_aggregate_only(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        store = DirectoryStore(root)
        inputs = root / 'inputs'
        inputs.mkdir()
        from scripts.directory import CIVIL
        csv = '분류번호,사무명,접수방법\n' + ''.join(f'{key},예시,방문\n' for key in CIVIL)
        (inputs / 'mois-civil-20251231.csv').write_text(csv, encoding='cp949')
        with patch('scripts.directory.ROOT', root), patch('scripts.directory.collect',
                side_effect=[[{'서비스ID':'private-id', '서비스명':'private-title'}], ValueError('private-key')]):
            self.assertFalse(refresh(store))
        contents = (store.root / 'runs.json').read_text()
        self.assertNotIn('private', contents)
        self.assertEqual(json.loads(contents)[0]['attempts'], {'gov':True, 'cen':False})
        store.activate(sample())
        latest = json.loads((store.root / 'runs.json').read_text())
        self.assertEqual([r['state'] for r in latest], ['ready', 'failed'])

    def test_bounded_history_and_corrupt_log(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        store = DirectoryStore(root)
        log = store.root / 'runs.json'
        log.write_text('{')
        store.mark('failed', source='gov')
        self.assertEqual(len(json.loads(log.read_text())), 1)
        log.write_text(json.dumps([{'state':'old'}] * 60))
        store.mark('ready')
        self.assertEqual(len(json.loads(log.read_text())), 50)
