"""GET reads cached results. An opt-in local action may run an overdue probe."""
from datetime import datetime, timezone
from http.client import HTTPSConnection
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from threading import Lock, Thread
import os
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
# Manual and background refreshes share a single in-flight request per source.
guards = {name: Lock() for name in SOURCES}
reasons = {}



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
            reasons[name] = {401: 'AUTH', 403: 'AUTH', 429: 'LIMIT'}.get(response.status, 'HTTP')
            return False
        data = response.read(MAX_BYTES + 1)
        return len(data) <= MAX_BYTES and valid(name, data)
    finally:
        conn.close()


def refresh(name):
    start = time.monotonic()
    reasons[name] = 'CONFIG'
    try:
        config = {}
        for line in Path('/run/stepnav.env').read_text(encoding='utf-8').splitlines():
            field, _, value = line.partition('=')
            if field.strip().startswith('STEPNAV_'):
                config[field.strip()] = value.strip().strip('"').strip("'")
        if config.get('STEPNAV_' + SOURCES[name][1]):
            reasons[name] = 'FORMAT'
        ok = probe(name, config)
    except OSError:
        if reasons[name] != 'CONFIG':
            reasons[name] = 'NETWORK'
        ok = False
    except Exception:
        # Diagnostics from HTTP libraries can contain a full URL or request headers.
        ok = False
    latest[name] = (time.time(), ok, round(1000 * (time.monotonic() - start)))


def refresh_due(name):
    # Do not use a single hour-long monotonic sleep. A suspended VM may
    # advance its wall clock without advancing the timer by the same amount.
    with guards[name]:
        checked = latest.get(name, (0,))[0]
        if checked and time.time() < checked + INTERVAL:
            return False
        refresh(name)
        return True


def snapshot(name):
    checked, ok, ms = latest.get(name, (0, False, 0))
    fresh = 0 <= time.time() - checked < INTERVAL + 300
    reason = ('STALE' if not fresh else 'OK' if ok else reasons.get(name, 'UNKNOWN'))
    return dict(source=name, reason=reason, status='ok' if ok and fresh else 'down', latencyMs=ms,
                checkedAt=datetime.fromtimestamp(checked, timezone.utc).isoformat())


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        if self.path != '/api/health':
            self.send_error(404)
            return
        result = snapshot(self.server.source)
        result.pop('reason')  # Keep the established health response shape.
        self.reply(result)

    def do_POST(self):
        # Only the opt-in, loopback-only companion may request a due check.
        # No user-supplied URLs, provider names, parameters or credentials.
        if (os.getenv('STEPNAV_LOCAL_RECHECK') != '1' or self.path != '/internal/recheck'
                or self.headers.get('X-Local-Recheck') != '1' or 'Origin' in self.headers
                or self.headers.get('Host') != '127.0.0.1:' + str(self.server.server_port)
                or self.headers.get('Content-Length', '0') != '0' or 'Transfer-Encoding' in self.headers):
            self.send_error(403)
            return
        name = self.server.source
        refreshed = refresh_due(name)
        self.reply(dict(snapshot(name), refreshed=refreshed))

    def reply(self, result):
        body = json.dumps(result).encode()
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
        for name in SOURCES:
            if refresh_due(name):
                time.sleep(2.1)
        time.sleep(10)


if __name__ == '__main__':
    main()
