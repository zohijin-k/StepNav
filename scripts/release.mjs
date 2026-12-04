// Builds the release package for one version. Local files only: nothing is uploaded, deployed or pushed.
//   npm run build && npm run release            → release/stepnav-<version>/
// Four separate archives keep operations, development and evidence apart:
//   web / worker (/ api)  what runs in production — public screen files and the reviewed operational catalog only
//   source                everything needed to rebuild and test (includes research records and test fixtures)
//   evidence              review screenshots and raw verification reports
import {existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PUBLIC_FILES, serviceVersion, sha256} from './public-files.mjs';
import {gzip, tar, untar} from './tar.mjs';

const SOURCE_FILES = ['README.md','CHANGELOG.md','package.json','package-lock.json','index.html','app.js','style.css','favicon.svg','.gitignore','.nvmrc','.env.example'];
const SOURCE_DIRS = ['backend','lib','pipeline','scripts','data','tests','docs','submission','deploy'];
const EVIDENCE_DIRS = ['submission/ux-review','submission/evidence'];
const API_FILES = ['package.json','backend/main.py','backend/router.py','backend/requirements.txt','backend/requirements.lock','data/catalog.json','data/catalog-changelog.json'];
// Never part of a development archive: caches, evidence (packaged separately) and the contest's own form and poster.
const sourceExcluded = path => /(^|\/)(__pycache__|\.DS_Store)(\/|$)|\.pyc$|\.tmp$/.test(path) ||
  EVIDENCE_DIRS.some(dir => path === dir || path.startsWith(dir + '/')) || /^docs\/.*\.(pdf|png)$/i.test(path);

// What must never reach a production archive. Paths first, then content markers of non-operational material.
export const OPERATIONS_FORBIDDEN_PATHS = /(^|\/)(tests?|fixtures|pipeline|scripts|docs|submission|tmp|\.run|\.venv|node_modules|__pycache__|\.openai)(\/|$)|research-evidence|reviewed\.json|sources\.json|link-hosts\.json|relations\.json|\.env($|\.)|\.sqlite3|\.md$|\.pdf$|\.png$/;
export const OPERATIONS_FORBIDDEN_CONTENT = [
  ['synthetic test data', /synthetic-[a-z]/], ['synthetic dataset flag', /"dataset":\s*"synthetic"/],
  ['research record', /requiredUnknown|knownEligibility/], ['operator archive', /\.run\/welfare|"rawHash"|"robotsHash"/],
  ['reviewer identity', /"reviewedBy"|"by":\s*"/], ['local path', /(^|[\s"'`(=])(\/Users\/|\/home\/|file:\/\/)[A-Za-z0-9._-]+\//m], ['secret-like value', /(api[_-]?key|secret|password|token)["']?\s*[:=]\s*["'][^"']{8,}/i]
];

function walk(dir, out = []) {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out); else out.push(path);
  }
  return out;
}
const entriesOf = (paths, {base = '', rename = path => path} = {}) => paths.map(path => ({name:rename(path), data:readFileSync(join(base, path))}));

export function inspectOperationsArchive(name, entries) {
  const problems = [];
  for (const entry of entries) {
    if (OPERATIONS_FORBIDDEN_PATHS.test(entry.name)) problems.push(`${name}: forbidden path ${entry.name}`);
    const text = entry.data.toString('utf8');
    for (const [label, pattern] of OPERATIONS_FORBIDDEN_CONTENT) if (pattern.test(text)) problems.push(`${name}: ${label} in ${entry.name}`);
  }
  return problems;
}

/**
 * Compares the archives of earlier release candidates with scripts/release-history.json.
 * passed: every recorded file is present with the recorded SHA-256. failed: a file is missing or differs.
 * not run: that candidate's folder is not on this machine (nothing is assumed about it).
 */
export function checkEarlierReleases({root = '.'} = {}) {
  const historyPath = join(root, 'scripts/release-history.json');
  if (!existsSync(historyPath)) return [];
  return JSON.parse(readFileSync(historyPath, 'utf8')).releases.map(release => {
    const dir = join(root, release.directory);
    if (!existsSync(dir)) return {version:release.version, status:'not run', summary:`${release.directory} is not on this machine`};
    const expected = [...release.artifacts.map(a => [a.file, a.sha256]), ['SHA256SUMS', release.sha256sumsFile], ['BUILD_RECORD.json', release.buildRecord]];
    const problems = expected.flatMap(([file, hash]) => !existsSync(join(dir, file)) ? [`${file} missing`]
      : sha256(readFileSync(join(dir, file))) !== hash ? [`${file} differs from the recorded SHA-256`] : []);
    return {version:release.version, status:problems.length ? 'failed' : 'passed', files:expected.length,
      summary:problems.length ? problems.join('; ') : `${expected.length} files match the recorded SHA-256 (${release.artifacts.length} archives, SHA256SUMS, BUILD_RECORD.json)`};
  });
}

export function buildRelease({root = '.', out = null} = {}) {
  const at = path => join(root, path);
  const version = serviceVersion(root);
  // A recorded earlier candidate is never rebuilt in place: its archives and checksums are kept as they were.
  const recorded = existsSync(at('scripts/release-history.json')) ? JSON.parse(readFileSync(at('scripts/release-history.json'), 'utf8')).releases : [];
  if (!out && recorded.some(release => release.version === version)) throw Error(`Release ${version} is recorded as an earlier candidate and is kept as it is; raise the version in package.json`);
  const manifestPath = at('dist/build-manifest.json');
  if (!existsSync(manifestPath)) throw Error('Run npm run build first');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest.version !== version) throw Error('dist/ was built for another version; run npm run build');
  if (manifest.dataset !== 'operational') throw Error('Only the operational catalog can be released');
  // The built files must be exactly what the manifest describes (no edits after the build).
  for (const file of [manifest.worker, ...manifest.web]) {
    if (sha256(readFileSync(at('dist/' + file.path))) !== file.sha256) throw Error('dist/ changed after the build: ' + file.path);
  }
  const catalog = JSON.parse(readFileSync(at('data/catalog.json'), 'utf8'));
  if (catalog.dataVersion !== manifest.dataVersion) throw Error('data/catalog.json changed after the build; run npm run build');
  // One timestamp for every archived file, taken from the data, never from the clock.
  const mtime = Number(process.env.SOURCE_DATE_EPOCH) || Date.parse(catalog.updatedAt + 'T00:00:00Z') / 1000;

  const sourcePaths = [...SOURCE_FILES.filter(file => existsSync(at(file))),
    ...SOURCE_DIRS.filter(dir => existsSync(at(dir))).flatMap(dir => walk(at(dir)).map(path => path.slice(root === '.' ? 0 : root.length + 1)))]
    .filter(path => !sourceExcluded(path));
  const evidencePaths = EVIDENCE_DIRS.filter(dir => existsSync(at(dir))).flatMap(dir => walk(at(dir)).map(path => path.slice(root === '.' ? 0 : root.length + 1)))
    .filter(path => !/(^|\/)\.DS_Store$/.test(path));
  const archives = {
    web:{kind:'operations', entries:entriesOf(PUBLIC_FILES, {base:at('dist/web')})},
    worker:{kind:'operations', entries:[{name:'index.js', data:readFileSync(at('dist/server/index.js'))}, {name:'build-manifest.json', data:readFileSync(manifestPath)}]},
    api:{kind:'operations', entries:entriesOf(API_FILES.filter(file => existsSync(at(file))), {base:root})},
    source:{kind:'development', entries:entriesOf(sourcePaths, {base:root})},
    evidence:{kind:'evidence', entries:entriesOf(evidencePaths, {base:root})}
  };

  const problems = Object.entries(archives).filter(([, a]) => a.kind === 'operations').flatMap(([name, a]) => inspectOperationsArchive(name, a.entries));
  if (problems.length) throw Error('Release refused:\n' + problems.join('\n'));

  const dir = out ?? at(`release/stepnav-${version}`);
  rmSync(dir, {recursive:true, force:true});
  mkdirSync(dir, {recursive:true});
  const artifacts = [];
  for (const [name, archive] of Object.entries(archives)) {
    if (!archive.entries.length) continue;
    const plain = tar(archive.entries, {mtime}), packed = gzip(plain);
    // Read the archive back: what is recorded is what a recipient will extract.
    const restored = untar(packed);
    if (restored.length !== archive.entries.length || restored.some(entry => !archive.entries.some(e => e.name === entry.name && e.data.equals(entry.data)))) {
      throw Error('Archive verification failed: ' + name);
    }
    const file = `stepnav-${version}-${name}.tar.gz`;
    writeFileSync(join(dir, file), packed);
    artifacts.push({file, kind:archive.kind, bytes:packed.length, sha256:sha256(packed), tarSha256:sha256(plain), files:archive.entries.length,
      unpackedBytes:archive.entries.reduce((n, e) => n + e.data.length, 0)});
  }
  writeFileSync(join(dir, 'SHA256SUMS'), artifacts.map(a => `${a.sha256}  ${a.file}`).join('\n') + '\n');
  return {dir, version, dataVersion:manifest.dataVersion, mtime, manifest, artifacts};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const release = buildRelease();
  for (const a of release.artifacts) console.log(`${a.sha256}  ${a.file}  (${a.kind}, ${a.files} files, ${a.bytes} bytes)`);
  console.log(`Release package for ${release.version} written to ${release.dir}. Nothing was uploaded or deployed.`);
}
