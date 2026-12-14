// The hand-researched programs are operating data: they live in data/manual-programs.json (gitignored) in the
// operating copy, never in the source. These tests check both halves of that rule without operating data:
//   - the source tree does not contain the two programs that used to be written into scripts/prepare-data.mjs
//   - the operational catalog stops with a clear message without the file, and is built in order with it
//   - the fixture build and the public tests never need the file
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {assertCatalog} from '../lib/catalog.js';
import {catalogVersion} from '../scripts/catalog-version.mjs';
import {manualCatalog, manualProgramsExamplePath, manualProgramsPath, readManualPrograms} from '../scripts/prepare-data.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const hash = text => createHash('sha256').update(text).digest('hex').slice(0, 32);
const scratch = t => { const dir = mkdtempSync(join(tmpdir(), 'stepnav-manual-')); t.after(() => rmSync(dir, {recursive:true, force:true})); return dir; };

// [length, first two characters, first 128 bits of SHA-256] of every title, publisher, URL and every text of 20 or
// more characters of the two university programs that scripts/prepare-data.mjs held until this test was added.
// Only hashes are kept so that the test does not put the texts back into the repository.
// One title is also the name of the contest the project was entered in; Markdown documents may name the contest as
// the project's own history (CONTEST_NAME), while code, data and tests may not hold it.
const CONTEST_NAME = 'e691108db502553046e702a695de8c8b';
const REMOVED = [
  [15, '하반', '75efedae7f2c41bfe2634ad3eb748458'], [9, 'SW', '6abfd0b81411c4c5465d2c6209d1c558'], [31, '비교', '6c74562f2ea9f23fb24784b258dddb8b'],
  [66, '컴퓨', 'c44cf26abe81cab8429f1bad7a7f5056'], [25, '20', 'f57f73189b24249dccab4fa278e4b696'], [79, 'ht', 'e3f373d50f817662c6ba7ff991cf1433'],
  [121, 'ht', 'a2dc9edcc775fc31163cd195e3a39f41'], [30, '공지', '16b38b7360aafa14d9b830a241413a0a'], [26, '입력', '4cd4defb06bce174202b1d97256f64c9'],
  [35, '1학', '0b5a0cd2ec1db40a9d034f815b3f8054'], [63, '포인', '088d69d7b4b611f7f0df1f145b0e3b6f'], [24, '활동', '724675b4cbb281f7b101e8b9c07acb58'],
  [55, '비 ', '850a425d087989ca71110020f51e6853'], [47, 'SW', 'be26f9c9f15d31e4dc5f9b942587ea32'], [50, '사업', '629446937a012f40054a35d05de6e384'],
  [76, 'ht', 'c07cbc6229b10694144d4d526c85b210'], [57, '포인', '4951a2e7c50017d95cabecc5a1057253'], [13, 'AI', 'e691108db502553046e702a695de8c8b'],
  [8, '공동', '9eab359c137240b9d768372d510072be'], [35, 'AI', 'b2aedc890b4edc33b96ef39694b8987e'], [61, '특강', '918303cda24962105415b4624d26efc7'],
  [26, '20', 'ac059e8cc31b9ab609b615d6772fcdfe'], [53, 'ht', '6e2b5969ef254b05e355819b86876499'], [23, 'ht', '656ff62c02a5543dd0a23ba327f29c0d'],
  [26, '포스', '66a49e720de8645092fd2c109f230530'], [49, 'AI', '2793317d15e7a2e90c39866036729150'], [73, '포스', '7be6173329a293aeaeeab1e32c6dd397'],
  [37, '세부', '5766211d01e8c5972a9e5a84c1027ab5'], [51, '공식', '976a301169cf3a3c720526eb7edabe80'], [54, '작동', '32060be1c12310235ab306ad20412ba4'],
  [52, '공동', '1fba357751c66f19c0a166d2a1a3b972']
].map(([length, head, sha256]) => ({length, head, sha256}));

/** Every [position, sha256] in `text` where one of `needles` starts. */
export function findHashed(text, needles) {
  const found = [];
  for (const head of new Set(needles.map(needle => needle.head))) {
    const group = needles.filter(needle => needle.head === head);
    for (let at = text.indexOf(head); at >= 0; at = text.indexOf(head, at + 1)) {
      for (const needle of group) if (hash(text.slice(at, at + needle.length)) === needle.sha256) found.push([at, needle.sha256]);
    }
  }
  return found;
}

test('the hashed search finds a text it was given, and only that text', () => {
  const needle = {length:7, head:'가상', sha256:hash('가상 제도 A')};
  assert.deepEqual(findHashed('앞 가상 제도 A 뒤, 가상 제도 B', [needle]), [[2, needle.sha256]]);
  assert.deepEqual(findHashed('가상 제도', [needle]), []);
});

test('the source tree holds none of the two removed university programs (titles, URLs, texts)', () => {
  // Tracked files and new files that are not ignored: what a commit or a push would publish.
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {cwd:repo, encoding:'utf8'}).split('\0').filter(Boolean);
  assert(files.includes('scripts/prepare-data.mjs') && files.includes(manualProgramsExamplePath), 'the listing covers the source');
  const hits = [];
  for (const file of files) {
    if (!existsSync(join(repo, file))) continue;
    const bytes = readFileSync(join(repo, file));
    if (bytes.includes(0)) continue;
    const needles = file.endsWith('.md') ? REMOVED.filter(needle => needle.sha256 !== CONTEST_NAME) : REMOVED;
    for (const [at, sha256] of findHashed(bytes.toString('utf8'), needles)) hits.push(`${file} @${at} (${sha256.slice(0, 8)})`);
  }
  assert.deepEqual(hits, []);
});

test('the operating file is ignored by git and its example is not', () => {
  assert.equal(spawnSync('git', ['check-ignore', '-q', manualProgramsPath], {cwd:repo}).status, 0, manualProgramsPath + ' is ignored');
  assert.equal(spawnSync('git', ['check-ignore', '-q', manualProgramsExamplePath], {cwd:repo}).status, 1, 'the example is tracked');
});

// A working copy with fictional operating data: one researched program, one school, no relations.
const fixture = JSON.parse(readFileSync(join(repo, 'tests/fixtures/synthetic-catalog.json'), 'utf8'));
const example = () => JSON.parse(readFileSync(join(repo, manualProgramsExamplePath), 'utf8'));
function workingCopy(dir) {
  mkdirSync(join(dir, 'data'), {recursive:true});
  const write = (name, value) => writeFileSync(join(dir, name), JSON.stringify(value, null, 2) + '\n');
  write('data/research-evidence.json', {checkedAt:'2026-12-01', programs:[{
    id:'example-counseling', category:'wellness', title:'[예시] 가상 상담 안내', publisher:'가상 예시상담실', summary:'가상 상담 예시예요.',
    eligibility:'가상 예시 대상', benefit:'가상 상담', availability:'guide', deadlineLabel:'상시 · 예시', deadline:null,
    source:'https://synthetic.invalid/example/counseling', apply:'https://synthetic.invalid/example/counseling/apply', tags:['상담', '예시'],
    knownEligibility:{enrollment:['enrolled']}, evidence:'예시 근거 요약', checkedAt:'2026-11-25', caveat:'예시 안내',
    steps:[0, 1, 2].map(i => ({id:`example-counseling-${i}`, title:`예시 단계 ${i + 1}`, description:'예시 단계 설명', url:`https://synthetic.invalid/example/counseling/${i}`}))
  }]});
  write('data/relations.json', {dataset:'operational', relations:[]});
  write('data/schools.json', [{...fixture.schools[0], id:'jbnu'}]);
  cpSync(join(repo, 'data/categories.json'), join(dir, 'data/categories.json'));
  return {write};
}

test('without the operating file the operational catalog stops and says which file is missing and how to proceed', t => {
  const dir = scratch(t);
  workingCopy(dir);
  assert.throws(() => manualCatalog({dir}), error =>
    error.message.includes('manual-programs.json is missing') && error.message.includes(manualProgramsExamplePath) &&
    error.message.includes('"prepend":[],"append":[]'));
  assert.throws(() => readManualPrograms(join(dir, 'nothing.json')), /is missing/);
});

test('with the operating file its programs are placed before and after the researched ones and the catalog is valid', t => {
  const dir = scratch(t), {write} = workingCopy(dir);
  // The example is refused as it is: copying it without editing never publishes fictional programs.
  write(manualProgramsPath, example());
  assert.throws(() => manualCatalog({dir}), /the example file is not operating data/);

  write(manualProgramsPath, {...example(), dataset:'operational'});
  const catalog = manualCatalog({dir});
  assert.deepEqual(catalog.programs.map(p => p.id), ['example-study-points', 'example-counseling', 'example-idea-contest']);
  assert.equal(catalog.dataset, 'operational');
  assert.equal(catalog.dataVersion, catalogVersion(catalog));
  assert.equal(assertCatalog(catalog), catalog);
  assert.deepEqual(catalog.programs[0], example().prepend[0], 'a program is published exactly as written in the file');
  assert.deepEqual(manualCatalog({dir}), catalog, 'the same files give the same catalog');

  // Two empty lists: the operator's explicit way to publish without them.
  write(manualProgramsPath, {dataset:'operational', prepend:[], append:[]});
  assert.deepEqual(manualCatalog({dir}).programs.map(p => p.id), ['example-counseling']);

  for (const broken of [{dataset:'operational', prepend:[]}, {dataset:'operational', prepend:[[]], append:[]}, {dataset:'operational', prepend:{}, append:[]}]) {
    write(manualProgramsPath, broken);
    assert.throws(() => manualCatalog({dir}), /must be a list of catalog programs/);
  }
});

test('the fixture build needs no operating file, and the operational data step fails closed without it', t => {
  const dir = scratch(t);
  for (const path of ['scripts', 'lib', 'pipeline', 'package.json', 'index.html', 'style.css', 'app.js', 'favicon.svg', 'tests/fixtures/synthetic-catalog.json']) {
    cpSync(join(repo, path), join(dir, path), {recursive:true});
  }
  symlinkSync(join(repo, 'node_modules'), join(dir, 'node_modules'), 'dir');
  const {write} = workingCopy(dir);
  const run = args => spawnSync(process.execPath, args, {cwd:dir, encoding:'utf8'});

  const fixtureBuild = run(['scripts/build.mjs', '--fixture']);
  assert.equal(fixtureBuild.status, 0, fixtureBuild.stderr);
  assert(existsSync(join(dir, 'dist-fixture/server/index.js')));

  const stopped = run(['scripts/prepare-data.mjs']);
  assert.equal(stopped.status, 1);
  assert.match(stopped.stderr, /data\/manual-programs\.json is missing/);
  assert.equal(existsSync(join(dir, 'data/catalog.json')), false, 'nothing is published when the file is missing');

  write(manualProgramsPath, {...example(), dataset:'operational'});
  const prepared = run(['scripts/prepare-data.mjs']);
  assert.equal(prepared.status, 0, prepared.stderr);
  const catalog = JSON.parse(readFileSync(join(dir, 'data/catalog.json'), 'utf8'));
  assert.deepEqual(catalog.programs.map(p => p.id), ['example-study-points', 'example-counseling', 'example-idea-contest']);
});
