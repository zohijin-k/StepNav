// Public test harness of the data pipeline. It needs no operating data: everything is built from files that are in
// this repository (the fictional catalog, the fixture notices, data/categories.json).
//
//   - the project is a temporary folder; the pipeline works inside it exactly as the operator CLI works in a checkout
//   - the registry is the fixture registry, marked "staging": the isolated environment the pipeline already has for
//     rehearsals. Staging never syncs the catalog store, never derives a public edition and never auto-publishes.
//   - the seed catalog is one fictional program (dataset "staging"), the same stand-in docs/ARCHITECTURE.md uses for
//     the console demonstration
//   - the "site" answers from tests/fixtures/pipeline/pages; an address it does not know fails, so no request leaves
//     the process
//
// tests/fixtures/pipeline/harness.mjs (scratchProject) stays as it is for the operating working copy, where the
// manual research data exists.
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Collector} from '../../../pipeline/collector.mjs';
import {loadPolicy} from '../../../pipeline/policy.mjs';
import {publishRelease, rollbackTo} from '../../../pipeline/publisher.mjs';
import {loadRegistry} from '../../../pipeline/registry.mjs';
import {resolveProposal, revokeProposal} from '../../../pipeline/review.mjs';
import {runTick} from '../../../pipeline/scheduler.mjs';
import {readJson, withState} from '../../../pipeline/state.mjs';
import {readHosts} from '../../../pipeline/validate.mjs';
import {catalogVersion} from '../../../scripts/catalog-version.mjs';
import {pipelineSeed} from '../../../scripts/prepare-data.mjs';
import {fixtureRegistry, repo, standardSite} from './harness.mjs';

const home = process.cwd();
const ENVIRONMENT = 'staging';
export const SEED_PROGRAM = 'demo-base';

/** The fictional seed: one program of the synthetic catalog under the ids a staging catalog may hold. */
export function syntheticSeed() {
  const fixture = JSON.parse(readFileSync(join(repo, 'tests/fixtures/synthetic-catalog.json'), 'utf8'));
  const {synthetic, ...program} = fixture.programs[0];
  const seed = {...fixture, dataset:ENVIRONMENT, coverage:'가상 제도 검증',
    schools:[{...fixture.schools[0], id:'jbnu'}],
    categories:JSON.parse(readFileSync(join(repo, 'data/categories.json'), 'utf8')),
    programs:[{...program, id:SEED_PROGRAM, schoolId:'jbnu'}], relations:[]};
  seed.dataVersion = catalogVersion(seed);
  return seed;
}

/**
 * A scratch project on fictional data. Returns helpers that call the same functions the CLI and the console call,
 * under the same state lock. `start` is the clock; nothing reads the real time unless a test leaves it out.
 */
export function syntheticProject(t, {registry = fixtureRegistry(), site = standardSite(), start = '2026-12-04T09:00:00+09:00', seed = syntheticSeed()} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'stepnav-synthetic-'));
  mkdirSync(join(dir, 'data/pipeline'), {recursive:true});
  const write = (path, value) => writeFileSync(join(dir, path), JSON.stringify(value, null, 2) + '\n');
  write('data/catalog.json', seed);
  write('data/pipeline/staging-seed.json', seed);
  write('data/pipeline/reviewed.json', {schemaVersion:1, changes:[]});
  write('data/pipeline/link-hosts.json', {hosts:['synthetic.invalid', 'www.jbnu.ac.kr']});
  write('data/pipeline/sources.json', {...registry, environment:ENVIRONMENT});
  process.chdir(dir);
  t.after(() => { process.chdir(home); rmSync(dir, {recursive:true, force:true}); });
  const root = join(dir, '.run/welfare');
  let clock = Date.parse(start);
  const project = {
    dir, root, site, environment:ENVIRONMENT,
    now:() => new Date(clock).toISOString(),
    at:value => { clock = Date.parse(value); },
    advance:minutes => { clock += minutes * 60_000; },
    registry:() => loadRegistry(readJson('data/pipeline/sources.json'), {environment:ENVIRONMENT}),
    state:() => readJson(join(root, 'state.json')),
    file:path => readJson(join(dir, path)),
    bytes:path => readFileSync(join(dir, path)),
    path:name => join(dir, name),
    collector(registry = project.registry(), options = {}) {
      return new Collector({fetcher:site.fetcher, wait:site.wait, policies:registry.policies, timeoutMs:registry.defaults.timeoutSeconds * 1000,
        minDelaySeconds:registry.defaults.minDelaySeconds, maxRequestsPerRun:registry.defaults.maxRequestsPerRun, now:() => new Date(clock), ...options});
    },
    /** One scheduler tick on the fixture site. Returns the run record. */
    tick(options = {}) {
      const registry = project.registry();
      return withState(root, state => runTick({state, root, registry, seed:pipelineSeed(ENVIRONMENT), collector:project.collector(registry),
        hosts:readHosts(), now:project.now, ...options, policy:{...loadPolicy(), ...(options.policy ?? {})}}));
    },
    /** A reviewer's decision, as `npm run welfare -- approve|reject|hold` records it. */
    review(id, command = 'approve', {edit = null, by = '테스트 검토자', note = 'fixture 공지를 대조해 확인'} = {}) {
      const registry = project.registry();
      return withState(root, state => resolveProposal({state, root, seed:pipelineSeed(ENVIRONMENT), id, command, by, note, edit, registry,
        policy:loadPolicy(), hosts:readHosts(), now:project.now()}));
    },
    revoke(id, {by = '테스트 검토자', note = '승인 철회'} = {}) {
      return withState(root, state => revokeProposal({state, seed:pipelineSeed(ENVIRONMENT), id, by, note, now:project.now()}));
    },
    /** A manual publication (staging never publishes by itself). Returns the publication record, failed ones included. */
    publish(options = {}) {
      return withState(root, state => publishRelease({state, root, now:project.now, trigger:'manual', by:'테스트 발행자', registryEnvironment:ENVIRONMENT, ...options}));
    },
    rollback(target, {by = '테스트 발행자', note = '이전 버전으로 복원', ...options} = {}) {
      return withState(root, state => rollbackTo({state, root, target, by, note, now:project.now, registryEnvironment:ENVIRONMENT, ...options}));
    },
    pending:() => project.state().proposals.filter(item => !item.decision),
    proposalFor:title => project.state().proposals.findLast(item => item.fields?.title === title),
    published:() => project.file('data/catalog.json')
  };
  return project;
}
