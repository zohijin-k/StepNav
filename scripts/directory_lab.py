"""Offline lab. The only inputs are the examples below. No .env, network or operating files."""
import csv
import io
import json
from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from scripts.directory import normalize, group_records, parse_response
from scripts.directory_store import DirectoryStore, now


def sample(trace=None, *, attempts=None, partial=False):
    today = now().date()
    def period(start, end):
        return f'{today + timedelta(days=start)} ~ {today + timedelta(days=end)}'
    civil = {r['분류번호']: [r['사무명'], r['접수방법']] for r in csv.DictReader(io.StringIO(
        '분류번호,사무명,접수방법\n1310000-0015,모의 주민등록표 발급,방문 신청\n'))}
    gov = [{'서비스ID':str(i), '서비스명':name, '소관기관명':'가상시', '신청기한':dates,
            '신청방법':'주민센터 방문 신청', '지원대상':'청년', '구비서류':'주민등록등본' if i == 0 else '없음'}
           for i, (name, dates) in enumerate([
               ('모의 교통비', period(-5, 7)), ('모의 생계비', '상시'), ('모의 교육비', period(-30, -1)),
               ('모의 월세', period(7, 21)), ('모의 생활비', '별도 공지'), ('모의 강좌', '연중')])]
    youth = [{'plcyNo':str(i), 'plcyNm':'가상 청년 정책 '+str(i), 'sprvsnInstCdNm':'가상시',
              'sprtTrgtMinAge':19, 'sprtTrgtMaxAge':34, 'aplyYmd':period(-1, 4) if i else '미정'}
             for i in range(3)]
    payloads = {'gov':json.dumps({'totalCount':len(gov),'data':gov}),
                'yth':json.dumps({'result':{'pagging':{'totCount':len(youth)},'youthPolicyList':youth}})}
    for source, names in [('cen',['모의 생계비','모의 진로 상담']),
                          ('loc',['모의 교통비','모의 돌봄','모의 임대','모의 학습'])]:
        items = ''.join(f'<item><servId>{i}</servId><servNm>{name}</servNm><jurMnofNm>가상시</jurMnofNm></item>'
                        for i, name in enumerate(names))
        payloads[source] = f'<root><totalCount>{len(names)}</totalCount>{items}</root>'
    rows = []
    if partial:
        payloads['cen'] = '<root><totalCount>2</totalCount><item><servId>0</servId></item></root>'
    for source, body in payloads.items():
        if attempts is not None:
            attempts[source] = False
        total, data = parse_response(source, body.encode())
        if not total or total != len(data):
            raise ValueError('invalid sample')
        rows.extend(normalize(source, record, civil) for record in data)
        if attempts is not None:
            attempts[source] = True
    if trace is not None:
        trace.update(gov=gov[0], loc=payloads['loc'].split('</item>')[0].split('<item>')[1],
                     civil=civil['1310000-0015'], group=next(g for g in group_records(rows) if g[0]['id']=='gov-0'))
    return {'asOf':str(today),'groups':list(group_records(rows))}


def run():
    with TemporaryDirectory(prefix='stepnav-lab-') as temp:
        store = DirectoryStore(Path(temp))
        trace = {}
        attempts = {}
        data = sample(trace, attempts=attempts)
        first = store.activate(data, run={'mode':'demo', 'attempts':attempts})
        attempts = {}
        try:
            sample(attempts=attempts, partial=True)
        except ValueError:
            if attempts.get('cen') is not False:
                raise
            store.mark('failed', source='cen', run={'mode':'demo', 'attempts':attempts})
        else:
            raise ValueError('partial response accepted')
        # Real rejection and recovery logic on disposable data only.
        attempts = {}
        broken = sample(attempts=attempts)
        broken['groups'] = [g for g in broken['groups'] if g[0]['id'] != 'yth-1']
        review = store.activate(broken, run={'mode':'demo', 'attempts':attempts})
        if not review['warnings']:
            raise ValueError('missing review')
        store.reject(review['version'])
        attempts = {}
        data = sample(attempts=attempts)
        data['groups'][0][0]['docs'] = '주민등록등본 및 신청서'
        second = store.activate(data, run={'mode':'demo', 'attempts':attempts})
        store.restore(first['version'], True)
        store.restore(second['version'], True)
        store.activate(data, run={'mode':'demo'})
        return {'trace':trace, 'index':data, 'runs':json.loads((store.root/'runs.json').read_text()),
                'diff':second, 'backups':len(list(store.root.glob('backup-*.json')))}


if __name__ == '__main__':
    print(json.dumps(run(), ensure_ascii=False))
