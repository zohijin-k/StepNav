// Test harness of the continuous data pipeline (Phase 8). Everything here is a fixture:
//   - the registry (registry.json, environment "fixture") describes sources that exist only in this folder
//   - the "site" answers from local files; a URL it does not know fails, and no request ever leaves the process
//   - the project is a scratch copy of data/ in a temporary folder, so the real catalog and the operator archive
//     (.run/welfare) are never read for writing or changed
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Collector, sha} from '../../../pipeline/collector.mjs';
import {loadPolicy} from '../../../pipeline/policy.mjs';
import {loadRegistry} from '../../../pipeline/registry.mjs';
import {resolveProposal} from '../../../pipeline/review.mjs';
import {runTick} from '../../../pipeline/scheduler.mjs';
import {readJson, withState} from '../../../pipeline/state.mjs';
import {readHosts} from '../../../pipeline/validate.mjs';
import {manualCatalog} from '../../../scripts/prepare-data.mjs';

export const repo = fileURLToPath(new URL('../../../', import.meta.url));
// Where the test process started; every scratch project returns here when its test ends.
const home = process.cwd();
export const fixtureDir = fileURLToPath(new URL('./', import.meta.url));
export const page = name => readFileSync(join(fixtureDir, 'pages', name));
export const fixtureRegistry = () => JSON.parse(readFileSync(join(fixtureDir, 'registry.json'), 'utf8'));

export const HOST = 'https://www.jbnu.ac.kr';
export const LISTING = HOST + '/web/fixture/notice/list.do';
export const PROJECT = HOST + '/web/fixture/project/notice.do';
export const notice = id => `${HOST}/web/Board/${id}/detailView.do`;
// The listing links 900001 with a menu parameter; its canonical address keeps it.
export const SCHOLARSHIP = notice(900001) + '?menu=2377';

/** A site made of fixture pages. Routes: {page} | {body} | {status} | {error:'ECONNRESET'} | {timeout:true}. */
export function fixtureSite(initial = {}) {
  const routes = new Map(Object.entries(initial));
  const requests = [];
  const waits = [];
  const fetcher = async url => {
    requests.push(url);
    const {origin, pathname} = new URL(url);
    if (pathname === '/robots.txt') {
      const robots = routes.get(origin + '/robots.txt');
      if (robots?.status) return new Response('', {status:robots.status});
      return new Response(robots?.body ?? 'User-agent: *\nAllow: /\n', {headers:{'content-type':'text/plain'}});
    }
    const route = routes.get(url);
    if (!route) throw Object.assign(new TypeError('fixture site has no such address: ' + url), {cause:{code:'ENOTFOUND'}});
    if (route.timeout) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    if (route.error) throw Object.assign(new TypeError('fetch failed'), {cause:{code:route.error}});
    const status = route.status ?? 200;
    const body = status === 200 ? route.body ?? page(route.page) : 'unavailable';
    return new Response(body, {status, headers:{'content-type':route.type ?? 'text/html; charset=utf-8'}});
  };
  return {fetcher, requests, waits, routes, set:(url, route) => routes.set(url, route), wait:async ms => { waits.push(ms); }};
}

export const standardSite = () => fixtureSite({
  [LISTING]:{page:'listing-v1.html'}, [PROJECT]:{page:'project-notice.html'},
  [SCHOLARSHIP]:{page:'notice-900001-v1.html'}, [notice(900002)]:{page:'notice-900002.html'},
  [notice(900003)]:{page:'notice-900003.html'}, [notice(900004)]:{page:'notice-900004.html'}, [notice(900005)]:{page:'notice-900005.html'}
});

/**
 * A scratch project: data/ copied from the repository, the fixture registry in place of the operational one, an
 * empty operator archive. The process works inside it until the test ends (the pipeline reads paths relative to
 * the working directory, exactly as the operator CLI does).
 */
export function scratchProject(t, {registry = fixtureRegistry(), site = standardSite(), start = '2026-12-04T09:00:00+09:00'} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'stepnav-phase8-'));
  cpSync(join(repo, 'data'), join(dir, 'data'), {recursive:true});
  writeFileSync(join(dir, 'data/pipeline/sources.json'), JSON.stringify(registry, null, 2) + '\n');
  // The operator archive starts with what is already published, rebuilt from the published review file (the same
  // stand-in the release tests use), so "published" and "approved" agree from the first tick.
  const reviewed = JSON.parse(readFileSync(join(dir, 'data/pipeline/reviewed.json'), 'utf8'));
  const original = Buffer.from('archived official original (test stand-in)');
  const observations = [], proposals = [];
  for (const change of reviewed.changes) {
    const observation = {...change.source, rawHash:sha(original)};
    observations.push(observation);
    proposals.push({id:change.id, key:observation.sourceUrl + '\n' + change.programId, programId:change.programId, status:change.status, kinds:['new'],
      fields:change.fields, observationId:observation.id, createdAt:change.source.collectedAt, decision:change.review});
  }
  mkdirSync(join(dir, '.run/welfare/originals'), {recursive:true});
  writeFileSync(join(dir, '.run/welfare/originals', sha(original)), original);
  writeFileSync(join(dir, '.run/welfare/state.json'), JSON.stringify({schemaVersion:1, observations, proposals, discovered:{}, sources:{}, runs:[]}));
  process.chdir(dir);
  t.after(() => { process.chdir(home); rmSync(dir, {recursive:true, force:true}); });
  const root = join(dir, '.run/welfare');
  let clock = Date.parse(start);
  const project = {
    dir, root, site,
    now:() => new Date(clock).toISOString(),
    at:value => { clock = Date.parse(value); },
    advance:minutes => { clock += minutes * 60_000; },
    registry:() => loadRegistry(readJson('data/pipeline/sources.json'), {environment:'fixture'}),
    state:() => readJson(join(root, 'state.json')),
    file:path => readJson(join(dir, path)),
    bytes:path => readFileSync(join(dir, path)),
    collector(registry = project.registry()) {
      return new Collector({fetcher:site.fetcher, wait:site.wait, policies:registry.policies, timeoutMs:registry.defaults.timeoutSeconds * 1000,
        minDelaySeconds:registry.defaults.minDelaySeconds, maxRequestsPerRun:registry.defaults.maxRequestsPerRun, now:() => new Date(clock)});
    },
    /** One scheduler tick on the fixture site. Returns the run record. */
    tick(options = {}) {
      const registry = project.registry();
      return withState(root, state => runTick({state, root, registry, seed:manualCatalog(), collector:project.collector(registry),
        hosts:readHosts(), now:project.now, ...options, policy:{...loadPolicy(), ...(options.policy ?? {})}}));
    },
    /** A reviewer's decision, as `npm run welfare -- approve|reject` records it. */
    review(id, command = 'approve', {edit = null, by = '테스트 검토자', note = 'fixture 공지를 대조해 확인'} = {}) {
      const registry = project.registry();
      return withState(root, state => resolveProposal({state, root, seed:manualCatalog(), id, command, by, note, edit, registry,
        policy:loadPolicy(), hosts:readHosts(), now:project.now()}));
    },
    pending:() => project.state().proposals.filter(item => !item.decision),
    proposalFor:title => project.state().proposals.findLast(item => item.fields?.title === title)
  };
  return project;
}
