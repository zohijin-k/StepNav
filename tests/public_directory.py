import unittest
from unittest.mock import patch
from scripts.directory import collect, group_records, normalize, period, trusted


class DirectoryTests(unittest.TestCase):
    def test_pair_needs_matching_agency_and_one_per_source(self):
        a = dict(id='gov-1', title='취업 생활비', owner='보령시')
        b = dict(id='loc-2', title='취업생활비', owner='보령시')
        c = dict(a, id='gov-3')
        self.assertEqual(list(group_records([b,a])), [[a,b]])
        self.assertEqual(len(list(group_records([a,b,c]))), 3)
        self.assertEqual(len(list(group_records([a,dict(b,owner='서울시')]))), 2)
        with self.assertRaises(ValueError):
            list(group_records([a,a]))

    def test_partial_import_does_not_replace_the_index(self):
        with patch('scripts.directory.fetch_page', return_value=(2, [{'서비스ID':'x'}])):
            with self.assertRaises(ValueError):
                collect('gov')

    def test_no_guessed_dates(self):
        self.assertEqual(period('20260101 ~ 20261231'), ['2026-01-01','2026-12-31'])
        for value in ['2026. 1. 1. ~ 2026.12.31.', '2026년 1월 1일 ∼ 2026년 12월 31일','2026/1/1～2026/12/31']:
            self.assertEqual(period(value),['2026-01-01','2026-12-31'])
        for text in ['2026.1.1~2026.1.12(예산 소진 시 종료)','2026-02-29 ~ 2026-04-01', '20261231 ~ 20260202', '매월 1일~7일', '상시', '20261231']:
            self.assertEqual(period(text), [])

    def test_trusted_https_only(self):
        self.assertEqual(trusted('https://a.go.kr/x'), 'https://a.go.kr/x')
        for bad in ['https://a.go.kr.evil.com','https://user@a.go.kr','javascript:alert(1)',
                    'http://a.go.kr', 'https://a.go.kr/?serviceKey=x','https://a.go.kr/redirect?url=https://evil.com']:
            self.assertFalse(trusted(bad))

    def test_procedures_are_related_not_mandatory(self):
        row = normalize('gov', {'서비스ID':'A1','서비스명':'생계비','구비서류':'가족관계증명서 제출 생략 가능',
                                '소관기관명':'충청남도 보령시'}, {'9740000-0004':['증명서','방문']})
        self.assertEqual(row['related'], [['증명서','방문']])
        self.assertIn('생략',row['docs'])
        self.assertEqual(row['district'],'보령시')

    def test_numbered_instructions_stay_on_separate_lines(self):
        row = normalize('gov', {'서비스ID':'A1','서비스명':'생계비','구비서류':'① 원본\r\n② 사본'}, {})
        self.assertEqual(row['docs'], '① 원본\n② 사본')

    def test_contact_is_not_application_and_rounds_do_not_merge(self):
        row = normalize('gov', {'서비스ID':'A1','서비스명':'교육','소관기관명':'전주시','문의처':'상담실',
                                '온라인신청사이트URL':'https://a.go.kr/list.csv','신청기한':'상반기'}, {})
        self.assertEqual(row['contact'], '상담실')
        self.assertNotIn('link', row)
        self.assertEqual(len(list(group_records([row,dict(row,id='loc-B',period='하반기')]))), 2)

    def test_youth_inclusion_exclusion_and_contact_stay_separate(self):
        youth = normalize('yth', {'plcyNo':'sample', 'plcyNm':'청년',
            'addAplyQlfcCndCn':'만 19세 이상', 'ptcpPrpTrgtCn':'자영업자 신청 불가',
            'plcyAplyMthdCn':'고용센터 방문 접수'}, {})
        self.assertEqual(youth['target'], '만 19세 이상')
        self.assertIn('참여 제한 사항 자영업자 신청 불가', youth['rule'])
        self.assertEqual(youth['method'], '고용센터 방문 접수')
        self.assertNotIn('contact', youth)
        contact = normalize('gov', {'서비스ID':'test', '서비스명':'안내', '전화문의':'대표전화'}, {})
        self.assertEqual(contact['contact'], '대표전화')
        self.assertNotIn('method', contact)

    def test_invalid_age_range_omitted(self):
        row = normalize('yth',{'plcyNo':'abc','plcyNm':'청년','sprtTrgtMinAge':35,'sprtTrgtMaxAge':19},{})
        self.assertNotIn('age',row)


class DirectoryUpdates(unittest.TestCase):
    def setUp(self):
        from tempfile import TemporaryDirectory
        from pathlib import Path
        from scripts.directory_store import DirectoryStore
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.store = DirectoryStore(Path(tmp.name))
        self.rows = [[dict(id=f'{src}-{n}', title='제도'+str(n), owner='담당 기관', method='온라인')]
                     for src in ['gov','loc','cen','yth'] for n in range(12)]
        self.before = self.store.activate(self.index())
        self.prior = self.store.active.read_bytes()

    def index(self):
        return dict(asOf='2026-01-01', groups=self.rows)

    def test_identity_diff_and_backup(self):
        self.rows[0][0]['method'] = '방문'
        del self.rows[1]
        self.rows.append([dict(id='gov-A',title='새 제도')])
        report = self.store.activate(self.index())
        self.assertFalse(report['warnings'])
        gov = report['sources']['gov']
        self.assertEqual(gov['new'],['gov-A'])
        self.assertEqual(gov['missing'],['gov-1'])
        self.assertEqual(gov['changed'],{'gov-0':['method']})
        self.store.restore(report['previous'], True)
        self.assertEqual(self.store.active.read_bytes(), self.prior)

    def test_big_loss_needs_exact_candidate(self):
        self.rows = self.rows[3:]
        report = self.store.activate(self.index())
        self.assertIn('gov:missing',report['warnings'])
        self.assertEqual(self.store.active.read_bytes(),self.prior)
        with self.assertRaises(ValueError):
            self.store.restore('a'*20, False)
        self.store.restore(report['version'], False)
        self.assertFalse(self.store.review.exists())
        self.assertNotEqual(self.store.active.read_bytes(),self.prior)

    def test_same_count_broken_fields_and_tamper(self):
        for group in self.rows[:4]:
            del group[0]['method']
        report = self.store.activate(self.index())
        self.assertIn('gov:method',report['warnings'])
        (self.store.root/'candidate.json').write_text('{}')
        with self.assertRaises(ValueError):
            self.store.restore(report['version'], False)
        self.assertEqual(self.store.active.read_bytes(),self.prior)

    def test_incomplete_or_older_snapshot_never_activates(self):
        with self.assertRaises(ValueError):
            self.store.activate(dict(asOf='2025-12-31',groups=self.rows))
        with self.assertRaises(ValueError):
            self.store.activate(dict(asOf='2026-01-01',groups=self.rows[12:]))
        self.assertEqual(self.store.active.read_bytes(),self.prior)

    def test_single_writer(self):
        with self.store.lock():
            with self.assertRaises(BlockingIOError):
                with self.store.lock():
                    self.fail()

    def test_distinct_rounds_kept(self):
        r=dict(id='gov-1', owner='전주시',title='면접',dates=['2026-01-01','2026-02-01'])
        b=dict(r,id='loc-1',dates=['2026-03-01','2026-04-01'])
        self.assertEqual(len(list(group_records([r,b]))),2)

    def test_reject_leaves_prior_version_and_allows_retry(self):
        self.rows = self.rows[3:]
        report = self.store.activate(self.index())
        self.store.reject(report['version'])
        self.assertFalse(self.store.review.exists())
        self.assertEqual(self.store.active.read_bytes(),self.prior)

    def test_rollback_on_corrupt_current_does_not_replace_backup_with_bad_bytes(self):
        self.rows[0][0]['docs'] = '서류'
        report = self.store.activate(self.index())
        self.store.active.write_bytes(b'{')
        self.store.restore(report['previous'], True)
        self.assertEqual(self.store.active.read_bytes(), self.prior)

    def test_watch_skips_recent_refresh_without_api_calls(self):
        from argparse import Namespace
        from scripts.directory import run
        args = Namespace(rollback=None,approve=None,reject=None,watch=True)
        with patch('scripts.directory.refresh') as refresh:
            self.assertTrue(run(args,self.store))
            refresh.assert_not_called()

    def test_scheduled_attempt_observes_failure_backoff_and_review(self):
        from argparse import Namespace
        from scripts.directory import run
        from scripts.directory_store import now
        from datetime import timedelta
        import json
        args = Namespace(rollback=None,approve=None,reject=None,watch=False,due=True,snapshot=None,as_of=None)
        self.store.mark('failed',source='gov',error='TimeoutError')
        with patch('scripts.directory.refresh',return_value=True) as refresh:
            self.assertFalse(run(args,self.store))
            self.assertEqual(json.loads((self.store.root/'heartbeat.json').read_bytes())['mode'],'due')
            refresh.assert_not_called()
            with patch('scripts.directory.now',return_value=now()+timedelta(minutes=31)):
                self.assertTrue(run(args,self.store))
                refresh.assert_called_once()
                self.store.review.write_text('{"version":"test"}')
                self.assertFalse(run(args,self.store))
                refresh.assert_called_once()

    def test_login_definition_contains_no_credentials(self):
        import plistlib
        from pathlib import Path
        from scripts.directory_agent import definition
        job=definition(Path('/tmp/가 나'),Path('/node/bin/node'),Path('/python/bin/python3'))
        self.assertEqual(plistlib.loads(plistlib.dumps(job)),job)
        self.assertEqual(job['ProgramArguments'][-1],'--due')
        self.assertEqual(job['StartInterval'],900)
        self.assertEqual(list(job['EnvironmentVariables']),['PATH'])

    def test_source_detail_requires_exact_id(self):
        link='https://www.bokjiro.go.kr/detail?wlfareInfoId='
        for code,valid in [('ABC',True),('ABCD',False),('ABC&wlfareInfoId=D',False)]:
            entry=normalize('loc',{'servId':'ABC','servNm':'안내','servDtlLink':link+code},{})
            self.assertEqual(bool(entry.get('link')),valid)
