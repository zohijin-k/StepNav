"""Create a private, reproducible reference index. Never writes to the public release."""
import argparse
import csv
import json
import os
import re
import time
import unicodedata
from collections import defaultdict
from datetime import date, datetime, timedelta
from http.client import HTTPSConnection
from pathlib import Path
from urllib.parse import urlencode, urlsplit, parse_qs
from xml.etree import ElementTree as ET

from scripts.source_health import SOURCES
from scripts.directory_store import DirectoryStore, now, atomic, encode

ROOT = Path('.run')
PROVIDERS = {
    'gov': ('gov24', 500, '서비스ID', '서비스명', '정부24'),
    'cen': ('central', 500, 'servId', 'servNm', '복지로 중앙'),
    'loc': ('local', 100, 'servId', 'servNm', '복지로 지역'),
    'yth': ('youth', 100, 'plcyNo', 'plcyNm', '온통청년'),
}
CIVIL = {
    '1310000-0015': r'주민등록(?:표)?(?:등본|초본|등[·.]초본)',
    '9740000-0004': '가족관계증명서',
    '1310000-0056': '지방세납세증명서',
    '1210000-0021': '소득금액증명',
    '1460000-0273': '장애인증명서',
    '1460000-0280': '(?:기초생활|기초생활보장)수급자증명서',
}


def fetch_page(source, page, size):
    name = PROVIDERS[source][0]
    _, field, host, path = SOURCES[name]
    key = os.environ['STEPNAV_' + field]
    headers = {}
    if source == 'gov':
        headers['Authorization'] = 'Infuser ' + key
        params = dict(page=page, perPage=size, returnType='JSON')
    elif source == 'yth':
        params = dict(apiKeyNm=key, pageNum=page, pageSize=size, pageType=1, rtnType='json')
    else:
        params = dict(serviceKey=key, pageNo=page, numOfRows=size)
        if source == 'cen':
            params.update(callTp='L', srchKeyCode='001')
    conn = HTTPSConnection(host, timeout=35)
    try:
        conn.request('GET', path + '?' + urlencode(params), headers=headers)
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError('unexpected response')
        data = response.read(16 * 1024 * 1024 + 1)
        if len(data) > 16 * 1024 * 1024:
            raise ValueError('response limit')
    finally:
        conn.close()
    return parse_response(source, data)


def parse_response(source, data):
    if source == 'gov':
        obj = json.loads(data)
        return int(obj['totalCount']), obj['data']
    if source == 'yth':
        obj = json.loads(data)['result']
        return int(obj['pagging']['totCount']), obj['youthPolicyList']
    root = ET.fromstring(data)
    rows = [{x.tag: x.text for x in elem} for elem in root.iter() if elem.find('servId') is not None]
    return int(root.findtext('.//totalCount') or root.findtext('.//totalCnt')), rows


def collect(source):
    size = PROVIDERS[source][1]
    rows = []
    total = None
    for page in range(1, 101):
        if page > 1:
            time.sleep(2.1)
        count, batch = fetch_page(source, page, size)
        if total is None:
            total = count
        if count != total or not batch or len(batch) != min(size, total - len(rows)):
            raise ValueError('unstable pagination')
        rows.extend(batch)
        if len(rows) == total:
            return rows
    raise ValueError('page limit')


def clean(value):
    text = unicodedata.normalize('NFC', str(value or ''))
    return re.sub(r'\s+', ' ', re.sub(r'</?[A-Za-z][^>]{0,180}>', ' ', text)).strip()


def norm(text):
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', text).lower())


def period(value):
    # One explicit, valid range only. Never infer a deadline from a single date.
    def parse(text):
        compact = re.sub(r'\([월화수목금토일]\)$', '', re.sub(r'\s+', '', text))
        if re.fullmatch(r'\d{8}', compact):
            return date.fromisoformat(compact)
        parsed = re.fullmatch(r'(\d{4})[./-](\d{1,2})[./-](\d{1,2})\.?', compact)
        korean = re.fullmatch(r'(\d{4})년(\d{1,2})월(\d{1,2})일', compact)
        if parsed or korean:
            return date(*map(int, (parsed or korean).groups()))
        raise ValueError()
    try:
        start, end = map(parse, re.split('[~～∼]', value))
        if start <= end:
            return [start.isoformat(), end.isoformat()]
    except ValueError:
        pass
    return []


def trusted(url):
    if re.search(r'(?i)(?:/fileData\.do|\.csv)(?:[?#]|$)', url):
        return ''
    if not re.fullmatch(r'https://[a-zA-Z0-9.-]+/[^\s\\]*|https://[a-zA-Z0-9.-]+', url):
        return ''
    host = urlsplit(url).hostname
    if host and host.endswith(('.go.kr', '.gov.kr', '.kosaf.go.kr')) and not re.search(
            r'(?i)token|apiKey|serviceKey|password|redirect|https?%3a|[?&][^=]*=https?:', url):
        return url
    return ''


def normalize(source, raw, civil):
    _, _, code, title, label = PROVIDERS[source]
    def get(key):
        value = raw.get(key)
        if key in ('구비서류','sbmsnDcmntCn','신청방법','plcyAplyMthdCn','지원대상','선정기준'):
            return '\n'.join(filter(None, map(clean, str(value or '').splitlines())))
        return clean(value)
    key = get(code)
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,100}', key) or not get(title):
        raise ValueError('missing identity')
    row = dict(id=source+'-'+key, title=get(title), source=label)
    if source == 'gov':
        row.update(owner=get('소관기관명'), target=get('지원대상'), rule=get('선정기준'),
                   period=get('신청기한'), method=get('신청방법'), desk=get('접수기관명'),
                   docs=get('구비서류'), contact=get('문의처') or get('전화문의'), link=trusted(get('온라인신청사이트URL')))
    elif source == 'yth':
        row.update(owner=get('sprvsnInstCdNm'), period=get('aplyYmd'), docs=get('sbmsnDcmntCn'),
                   target=get('addAplyQlfcCndCn'), rule=get('ptcpPrpTrgtCn') and '참여 제한 사항 ' + get('ptcpPrpTrgtCn'),
                   method=get('plcyAplyMthdCn'), link=trusted(get('aplyUrlAddr')))
        lo, hi = get('sprtTrgtMinAge'), get('sprtTrgtMaxAge')
        if lo.isdecimal() and hi.isdecimal() and 0 < int(lo) <= int(hi) < 100:
            row['age'] = [int(lo), int(hi)]
    else:
        owner = get('jurMnofNm') or ' '.join(filter(None, [get('ctpvNm'), get('sggNm')]))
        link = trusted(get('servDtlLink'))
        row.update(owner=owner, province=get('ctpvNm'), district=get('sggNm'), method=get('aplyMtdNm'), contact=get('rprsCtadr'),
                   link=link if urlsplit(link).hostname == 'www.bokjiro.go.kr' and parse_qs(urlsplit(link).query).get('wlfareInfoId') == [key] else '')
    if source in ('gov', 'yth'):
        # Agency location is a sorting hint only.
        place = re.fullmatch(r'([가-힣]+(?:특별시|광역시|특별자치시|특별자치도|[남북]도)|경기도)(?: ([가-힣]+[시군구]))?', row['owner'])
        if place:
            row.update(province=place[1], district=place[2])
    row['dates'] = period(row.get('period',''))
    docs = norm(row.get('docs', ''))
    row['related'] = [civil[k] for k, pattern in CIVIL.items() if k in civil and re.search(pattern, docs)]
    return {k:v for k,v in row.items() if v}


def group_records(rows):
    # Group only one-to-one cross-provider matches. Preserve both agencies' evidence.
    groups = defaultdict(list)
    seen = set()
    for row in rows:
        if row['id'] in seen:
            raise ValueError('duplicate source identifier')
        seen.add(row['id'])
        groups[norm(row['title']), norm(row.get('owner',''))].append(row)
    for (_, owner), group in groups.items():
        sources = {r['id'].split('-')[0] for r in group}
        compatible = all(len({str(r[field]) for r in group if r.get(field)}) <= 1
                         for field in ('dates','age','province','district','period'))
        if compatible and owner and len(group) == 2 and sources in ({'gov','loc'}, {'gov','cen'}):
            yield sorted(group, key=lambda r: not r['id'].startswith('gov-'))
        else:
            for record in group:
                yield [record]


def refresh(store, snapshot=None, as_of=None):
    source = 'civil'
    attempts = {}
    started = time.monotonic()
    try:
        with (ROOT/'inputs/mois-civil-20251231.csv').open(encoding='cp949',newline='') as f:
            civil = {r['분류번호']: [clean(r['사무명']),clean(r['접수방법'])] for r in csv.DictReader(f)}
        if not CIVIL.keys() <= civil.keys():
            raise ValueError('unexpected civil file')
        rows = []
        for source in PROVIDERS:
            attempts[source] = False
            data = json.loads((snapshot/(source+'.json')).read_text()) if snapshot else collect(source)
            if not data:
                raise ValueError('empty source')
            rows.extend(normalize(source, r, civil) for r in data)
            attempts[source] = True
            print(source, len(data), flush=True)
        source = 'index'
        groups = sorted(group_records(rows), key=lambda group:group[0]['id'])
        report = store.activate(dict(asOf=str(as_of or now().date()), groups=groups),
                                run=dict(mode='snapshot' if snapshot else 'api', attempts=attempts,
                                         elapsedMs=round(1000 * (time.monotonic() - started))))
        print('groups',len(groups),'version',report['version'],'warnings',report['warnings'],flush=True)
        return not report['warnings']
    except Exception as exc:
        # Never include credentials, response payloads or query strings in health/logs.
        store.mark('failed', source=source, error=type(exc).__name__,
                   run=dict(mode='snapshot' if snapshot else 'api', attempts=attempts,
                            elapsedMs=round(1000 * (time.monotonic() - started))))
        print(source, type(exc).__name__, 'refresh failed', flush=True)
        return False


def run(args, store):
    with store.lock():
        automatic = args.watch or getattr(args, 'due', False)
        if automatic:
            atomic(store.root/'heartbeat.json', encode({'at': now().isoformat(),
                   'mode': 'watch' if args.watch else 'due'}))
        if args.reject:
            store.reject(args.reject)
            print('candidate rejected, active data retained')
            return True
        if args.rollback or args.approve:
            report = store.restore(args.rollback or args.approve, bool(args.rollback))
            print('active',report['version'])
            return True
        if store.review.exists():
            print('review pending', json.loads(store.review.read_bytes())['version'],flush=True)
            return False
        if automatic:
            if store.status.exists():
                status = json.loads(store.status.read_bytes())
                elapsed = now() - datetime.fromisoformat(status['at'])
                if elapsed < timedelta(0):
                    raise ValueError('future refresh time')
                retry = status.get('retryAt')
                fallback = timedelta(minutes=30) if status['state'] == 'failed' else timedelta(days=1)
                if (now() < datetime.fromisoformat(retry) if retry else elapsed < fallback):
                    return status['state'] == 'ready'
            elif store.active.exists() and now().timestamp()-store.active.stat().st_mtime < 86400:
                return True
        return refresh(store,args.snapshot,args.as_of)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--snapshot', type=Path)
    mode.add_argument('--approve')
    mode.add_argument('--reject')
    mode.add_argument('--rollback')
    mode.add_argument('--watch', action='store_true')
    mode.add_argument('--due', action='store_true')
    parser.add_argument('--as-of', type=date.fromisoformat)
    args = parser.parse_args()
    if bool(args.snapshot) != bool(args.as_of) or (args.as_of and args.as_of > now().date()):
        parser.error('Use --snapshot and --as-of together with a collection date')
    store = DirectoryStore(ROOT)
    while True:
        try:
            ok = run(args,store)
        except BlockingIOError:
            print('another writer is running',flush=True)
            ok = False
        except (OSError, ValueError, KeyError, TypeError) as exc:
            print('directory control failed', type(exc).__name__, flush=True)
            ok = False
        if not args.watch:
            raise SystemExit(0 if ok else 2)
        time.sleep(900)


if __name__ == '__main__':
    main()
