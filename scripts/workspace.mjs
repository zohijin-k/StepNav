// Prepares the data directory of a host that stays on (Phase 10). The pipeline reads and writes paths relative to
// the working directory, so an operating environment is one directory on a persistent volume:
//   data/   seed data that ships with the code + the three files a publication writes
//   .run/   operator archive, catalog store, accounts, logs, backups
// The code lives elsewhere (the image) and is replaced by a new release; this directory is never replaced.
//
//   node /app/scripts/workspace.mjs            run in the data directory before the processes start
//
// Seed files (registry, policies, link hosts, research evidence …) are part of the release: they are copied from the
// code on every start. The registry carries local source status decisions onto the new release registry. The three
// published files are operating data: they are copied only when the directory has none (a first start), and are
// otherwise left exactly as the last publication or a restore wrote them.
import {loadRegistry, permissionFor, registryPath} from '../pipeline/registry.mjs';
import {readJson, writeJson} from '../pipeline/state.mjs';
import {createHash} from 'node:crypto';
import {cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export const PUBLISHED_FILES = Object.freeze(['data/catalog.json', 'data/catalog-changelog.json', 'data/pipeline/reviewed.json']);
const files = (dir, prefix = '') => readdirSync(dir, {withFileTypes:true}).flatMap(entry => entry.isDirectory() ? files(join(dir, entry.name), prefix + entry.name + '/') : [prefix + entry.name]).sort();

/** Returns {seedVersion, seedChanged, firstStart, copied, kept}. `seed` is the code directory, `dir` the data directory. */
export function prepareWorkspace({seed = fileURLToPath(new URL('../', import.meta.url)), dir = process.cwd(), now = new Date().toISOString()} = {}) {
  seed = resolve(seed); dir = resolve(dir);
  if (seed === dir) return {skipped:'the working directory is the code directory (one-machine mode); nothing to prepare'};
  if (!existsSync(join(seed, 'data/pipeline/sources.json'))) throw Error('No seed data next to the code: ' + seed);
  // Check the entire input set before copying anything into persistent storage.
  const missing=[];
  for(const name of [...PUBLISHED_FILES,registryPath]){
    const target=join(dir,name);
    const path=PUBLISHED_FILES.includes(name)&&existsSync(target)?target:join(seed,name);
    try{
      const value=JSON.parse(readFileSync(path,'utf8'));
      if(!value||typeof value!=='object'||Array.isArray(value))missing.push(name);
    }catch{missing.push(name);}
  }
  if(missing.length)throw Error('Missing or invalid operating data: '+missing.join(', '));
  const hash = createHash('sha256'), copied = [], kept = [];
  for (const name of files(join(seed, 'data')).map(name => 'data/' + name)) {
    const published = PUBLISHED_FILES.includes(name), target = join(dir, name);
    if (!published) hash.update(name).update('\0').update(readFileSync(join(seed, name)));
    if (published && existsSync(target)) { kept.push(name); continue; }
    mkdirSync(dirname(target), {recursive:true});
    if (name === registryPath && existsSync(target)) {
      const next = readJson(join(seed, name));
      const previous = readJson(target);
      const local = new Map((previous.sources ?? []).map(source => [source.id, source]));
      for (const source of next.sources) {
        const recorded = local.get(source.id);
        if (!recorded || new URL(recorded.url).href !== new URL(source.url).href) continue;
        if (recorded.history) source.history = recorded.history;
        if (recorded.status) source.status = recorded.status;
        if (recorded.statusReason) source.statusReason = recorded.statusReason;
        if (source.status === 'allowed' && !permissionFor(next.policies, source.url).confirmed) {
          source.status = 'needs-review';
          source.statusReason = '새 릴리스의 수집 권한 범위를 확인해 주세요.';
        }
      }
      loadRegistry(next);
      writeJson(target, next);
    } else cpSync(join(seed, name), target);
    copied.push(name);
  }
  for (const name of ['.run/welfare', '.run/published', '.run/ops', '.run/backups']) mkdirSync(join(dir, name), {recursive:true, mode:0o700});
  const record = join(dir, '.run/ops/workspace.json');
  const previous = existsSync(record) ? JSON.parse(readFileSync(record, 'utf8')) : null;
  const seedVersion = hash.digest('hex').slice(0, 16);
  const appVersion = JSON.parse(readFileSync(join(seed, 'package.json'), 'utf8')).version;
  const result = {preparedAt:now, appVersion, seedVersion, firstStart:!previous, seedChanged:Boolean(previous) && previous.seedVersion !== seedVersion,
    previous:previous ? {appVersion:previous.appVersion, seedVersion:previous.seedVersion, preparedAt:previous.preparedAt} : null, kept, copied:copied.length};
  writeFileSync(record, JSON.stringify(result, null, 2) + '\n', {mode:0o600});
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = prepareWorkspace();
    console.error(JSON.stringify({event:'workspace', ...result}));
    // A release whose seed data differs does not change what students are served by itself: the published files
    // stay as they are until an operator publishes.
    if (result.seedChanged) console.error('이 릴리스의 기준 데이터가 이전과 다릅니다. 게시 데이터는 그대로이며, 콘솔에서 "승인본 발행"을 실행해야 반영됩니다.');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
