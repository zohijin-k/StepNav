"""Local StepNav dependency health. No HTTP requests from the reader trigger a probe."""
from datetime import datetime, timezone
from http.client import HTTPSConnection
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlencode
import json
import time
import xml.etree.ElementTree as ET

# Fixed hosts, one row per provider. Never follow redirects with credentials.
SOURCES = {
    'gov24': (18701, 'GOV24_SERVICE_KEY', 'api.odcloud.kr', '/api/gov24/v3/serviceDetail'),
    'central': (18702, 'CENTRAL_WELFARE_SERVICE_KEY', 'apis.data.go.kr',
                '/B554287/NationalWelfareInformationsV001/NationalWelfarelistV001'),
    'local': (18703, 'LOCAL_WELFARE_SERVICE_KEY', 'apis.data.go.kr',
              '/B554287/LocalGovernmentWelfareInformations/LcgvWelfarelist'),
    'youth': (18704, 'YOUTH_API_KEY', 'www.youthcenter.go.kr', '/go/ythip/getPlcy'),
}
INTERVAL = 3600
MAX_BYTES = 512 * 1024
latest = {}


def valid(name, data):
    if name == 'gov24':
        body = json.loads(data)
        return int(body['totalCount']) > 0 and bool(body['data'][0]['서비스ID'])
    if name == 'youth':
        body = json.loads(data)
        return (str(body['resultCode']) in ('200', '00', '0')
                and bool(body['result']['youthPolicyList'][0]['plcyNo']))
    root = ET.fromstring(data)
    return int(root.findtext('.//totalCount') or root.findtext('.//totalCnt')) > 0 and bool(root.findtext('.//servId'))


def probe(name, config):
    _, field, host, path = SOURCES[name]
    key = config['STEPNAV_' + field]
    if not key:
        return False
    headers = {'User-Agent': 'StepNav/1.0 source-health'}
    if name == 'gov24':
        headers['Authorization'] = 'Infuser ' + key
        params = dict(page=1, perPage=1, returnType='JSON')
    elif name == 'youth':
        params = dict(apiKeyNm=key, pageNum=1, pageSize=1, pageType=1, rtnType='json')
    else:
        params = dict(serviceKey=key, pageNo=1, numOfRows=1)
        if name == 'central':
            params.update(callTp='L', srchKeyCode='001')
    conn = HTTPSConnection(host, timeout=12)
    try:
        conn.request('GET', path + '?' + urlencode(params), headers=headers)
        response = conn.getresponse()
        if response.status != 200:
            return False
        data = response.read(MAX_BYTES + 1)
        return len(data) <= MAX_BYTES and valid(name, data)
    finally:
        conn.close()


def refresh(name):
    start = time.monotonic()
    try:
        config = {}
        for line in Path('/run/stepnav.env').read_text(encoding='utf-8').splitlines():
            field, _, value = line.partition('=')
            if field.strip().startswith('STEPNAV_'):
                config[field.strip()] = value.strip().strip('"').strip("'")
        ok = probe(name, config)
    except Exception:
        # Diagnostics from HTTP libraries can contain a full URL or request headers.
        ok = False
    latest[name] = (time.time(), ok, round(1000 * (time.monotonic() - start)))


def snapshot(name):
    checked, ok, ms = latest.get(name, (0, False, 0))
    fresh = 0 <= time.time() - checked < INTERVAL + 300
    return dict(source=name, status='ok' if ok and fresh else 'down', latencyMs=ms,
                checkedAt=datetime.fromtimestamp(checked, timezone.utc).isoformat())


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        if self.path != '/api/health':
            self.send_error(404)
            return
        body = json.dumps(snapshot(self.server.source)).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main():
    for name, (port, *_) in SOURCES.items():
        server = HTTPServer(('127.0.0.1', port), Handler)
        server.source = name
        Thread(target=server.serve_forever, daemon=True).start()
    while True:
        started = time.monotonic()
        for name in SOURCES:
            refresh(name)
            time.sleep(2.1)
        time.sleep(max(60, INTERVAL - (time.monotonic() - started)))


if __name__ == '__main__':
    main()
