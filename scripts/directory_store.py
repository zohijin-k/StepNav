"""Single writer, atomic activation and local operator history for the agency directory."""
from collections import Counter
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile

KST = timezone(timedelta(hours=9))
SOURCES = {'gov', 'loc', 'cen', 'yth'}
FIELDS = ('owner', 'period', 'method', 'target', 'docs', 'age', 'link', 'dates', 'province', 'district', 'contact', 'desk', 'rule', 'related', 'source')


def now():
    return datetime.now(KST)


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()


def digest(value):
    return hashlib.sha256(value).hexdigest()[:20]


def atomic(path, body):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as fp:
        tmp = Path(fp.name)
        try:
            fp.write(body)
            fp.flush()
            os.fsync(fp.fileno())
            fp.close()
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)


def flatten(index):
    rows = {}
    for group in index['groups']:
        if not isinstance(group,list) or not group:
            raise ValueError('empty group')
        for row in group:
            key = row['id']
            if not re.fullmatch(r'(?:gov|loc|cen|yth)-[A-Za-z0-9_-]+', key) or key in rows or not row['title']:
                raise ValueError('invalid identity')
            rows[key] = row
    if {k.split('-')[0] for k in rows} != SOURCES:
        raise ValueError('incomplete sources')
    return rows


def changes(previous, current):
    old = flatten(previous) if previous else {}
    new = flatten(current)
    report = {'asOf': current['asOf'], 'groups': len(current['groups']), 'sources': {}, 'warnings': []}
    for source in sorted(SOURCES):
        before, after = [{k for k in rows if k.startswith(source+'-')} for rows in (old, new)]
        shared = before & after
        modified = {k: sorted(f for f in old[k].keys() | new[k].keys() if old[k].get(f) != new[k].get(f))
                    for k in sorted(shared) if old[k] != new[k]}
        lost = sorted(before - after)
        report['sources'][source] = {
            'count': len(after), 'new': sorted(after - before), 'missing': lost,
            'changed': modified, 'fields': dict(Counter(f for diff in modified.values() for f in diff))}
        # Catch partial or wholesale replacement even if headline counts are unchanged.
        if before and len(lost) >= len(before)*0.10:
            report['warnings'].append(source+':missing')
        if shared and len(modified) >= len(shared)*0.40:
            report['warnings'].append(source+':churn')
        for field in FIELDS:
            had = [k for k in shared if old[k].get(field)]
            if had and sum(not new[k].get(field) for k in had) >= max(1, len(had)*0.20):
                report['warnings'].append(source+':'+field)
    return report


class DirectoryStore:
    def __init__(self, root):
        self.active = root/'directory.json'
        self.root = root/'directory-store'
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.status = self.root/'status.json'
        self.review = self.root/'review.json'

    @contextmanager
    def lock(self):
        with (self.root/'writer.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            yield

    def mark(self, state, *, run=None, **fields):
        at = now()
        try:
            prior = json.loads(self.status.read_bytes())
        except (OSError, ValueError):
            prior = {}
        last = prior.get('lastSuccess') or (prior.get('at') if prior.get('state') == 'ready' else None)
        if state == 'ready':
            last = at.isoformat()
        failures = prior.get('failures', 0) + 1 if state == 'failed' else 0
        delay = min(360, 30 * 2 ** min(4, failures - 1)) if failures else 1440
        retry = (at + timedelta(minutes=delay)).isoformat() if state != 'review' else None
        atomic(self.status, encode(dict(state=state, at=at.isoformat(), lastSuccess=last,
                                        failures=failures, retryAt=retry, **fields)))

        # Diagnostics are bounded, contain no payloads, and cannot turn a successful swap into a failure.
        path = self.root/'runs.json'
        try:
            history = json.loads(path.read_bytes())
            if not isinstance(history, list):
                history = []
        except (OSError, ValueError):
            history = []
        event = dict(at=at.isoformat(), state=state, source=fields.get('source'), **(run or {}))
        try:
            atomic(path, encode([event, *history[:49]]))
        except OSError:
            print('directory history unavailable', flush=True)

    def activate(self, index, *, approve=None, rollback=False, original=None, run=None):
        day = date.fromisoformat(index['asOf'])
        prior = self.active.read_bytes() if self.active.exists() else None
        try:
            previous = json.loads(prior) if prior else None
            if previous:
                flatten(previous)
        except (ValueError, TypeError, KeyError):
            if not rollback:
                raise
            # An unreadable active file is not a valid backup.
            previous = None
            prior = None
        if day > now().date() or (previous and not rollback and day < date.fromisoformat(previous['asOf'])):
            raise ValueError('date regression')
        report = changes(previous, index)
        body = original if rollback and original is not None else encode(index)
        version = digest(body)
        report.update(version=version, previous=digest(prior) if prior else None, rollback=rollback)
        if approve and version != approve:
            raise ValueError('review mismatch')
        if report['warnings'] and not (approve or rollback):
            atomic(self.root/'candidate.json', body)
            atomic(self.review, encode(report))
            self.mark('review', run=run, candidate=version, warnings=report['warnings'])
            return report
        if prior and prior != body:
            atomic(self.root/('backup-'+digest(prior)+'.json'), prior)
        atomic(self.root/('diff-'+version+'.json'), encode(report))
        if prior != body:
            atomic(self.active, body)
        self.mark('rolled-back' if rollback else 'ready',
                  run=run or dict(mode='rollback' if rollback else 'approval' if approve else 'local'),
                  version=version, asOf=index['asOf'])
        self.review.unlink(missing_ok=True)
        (self.root/'candidate.json').unlink(missing_ok=True)
        for pattern in ('backup-*.json','diff-*.json'):
            for old in sorted(self.root.glob(pattern), key=lambda p:p.stat().st_mtime_ns, reverse=True)[8:]:
                old.unlink(missing_ok=True)
        return report

    def reject(self, version):
        if json.loads(self.review.read_bytes())['version'] != version:
            raise ValueError('review mismatch')
        self.mark('rejected', candidate=version)
        self.review.unlink()
        (self.root/'candidate.json').unlink(missing_ok=True)

    def restore(self, version, rollback):
        if not re.fullmatch('[0-9a-f]{20}',version):
            raise ValueError('invalid version')
        if rollback:
            raw = (self.root/('backup-'+version+'.json')).read_bytes()
        else:
            review = json.loads(self.review.read_bytes())
            if review['previous'] != (digest(self.active.read_bytes()) if self.active.exists() else None):
                raise ValueError('previous version changed')
            raw = (self.root/'candidate.json').read_bytes()
        if digest(raw) != version:
            raise ValueError('version mismatch')
        return self.activate(json.loads(raw), approve=None if rollback else version, rollback=rollback, original=raw)
