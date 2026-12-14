import {existsSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileCatalog} from '../pipeline/publish.mjs';
import {readJson, writeJson} from '../pipeline/state.mjs';
import {catalogVersion} from './catalog-version.mjs';
import {appendChangelog, changelogPath} from './catalog-changelog.mjs';
import {assertCatalog, CATALOG_SCHEMA_VERSION} from '../lib/catalog.js';
export const reviewedPath = 'data/pipeline/reviewed.json';
export const catalogPath = 'data/catalog.json';
// Hand-researched programs written directly in catalog form. Like data/research-evidence.json they are operating data:
// the file is in .gitignore and only the operating copy has it. The public repository holds the format only
// (data/manual-programs.example.json, fictional programs). docs/DEPLOYMENT.md says where the operator puts the file.
export const manualProgramsPath = 'data/manual-programs.json';
export const manualProgramsExamplePath = 'data/manual-programs.example.json';

/**
 * Reads the hand-researched programs: {dataset:'operational', prepend:[program…], append:[program…]}. `prepend` goes
 * before the researched programs and `append` after them, so the catalog keeps its order and its data version.
 * A missing file stops the operational build instead of publishing a catalog that silently lost programs; an operator
 * who wants to publish without them writes the file with two empty lists. The example file is never accepted.
 */
export function readManualPrograms(path = manualProgramsPath) {
  if (!existsSync(path)) throw Error(`${path} is missing. The operating copy keeps its hand-researched programs in this file, outside the public source; see ${manualProgramsExamplePath} for the format and docs/DEPLOYMENT.md. To build without them, create it as {"dataset":"operational","prepend":[],"append":[]}.`);
  const file = JSON.parse(readFileSync(path, 'utf8'));
  if (file?.dataset !== 'operational') throw Error(`${path} must hold operating data ("dataset": "operational"); the example file is not operating data`);
  for (const key of ['prepend', 'append']) {
    if (!Array.isArray(file[key]) || file[key].some(program => !program || typeof program !== 'object' || Array.isArray(program))) throw Error(`${path}: "${key}" must be a list of catalog programs`);
  }
  return {prepend:file.prepend, append:file.append};
}

// Manually researched programs (Phase 1-2) plus source-backed relations (Phase 4).
// Reviewed Welfare Data Pipeline releases (Phase 3) are applied on top by compileCatalog.
// `dir` is the working copy (default: the current directory, as every caller uses it); tests pass a scratch folder.
export function manualCatalog({dir = '.'} = {}) {
const at=name=>join(dir,name);
const research=JSON.parse(readFileSync(at('data/research-evidence.json'),'utf8'));
const programs=research.programs.map(p=>{
 const known=p.knownEligibility, rules=[];
 if(known.enrollment||known.excludedEnrollment?.length){const allowed=(known.enrollment||[]).map(v=>v==='graduated'?'graduate':v);const excluded=(known.excludedEnrollment||[]).map(v=>v==='graduated'?'graduate':v);if(p.id==='medical-aid')excluded.push('leave');rules.push({field:'enrollment',allowed,excluded,uncertain:['enrolled','leave','graduate'].filter(v=>!allowed.includes(v)&&!excluded.includes(v)),question:'현재 학적과 해당 제도의 이용 대상을 확인해 주세요.',pass:'입력한 학적이 공식 안내 대상에 포함돼요.',fail:p.id==='medical-aid'?'휴학 시 의료공제 수혜자격이 상실돼요.': '입력한 학적은 공식 이용 대상에 포함되지 않아요.'});}
 let reviewNote=known.requiredUnknown?.join(' · ');
 if(p.id==='campus-scholarships')reviewNote='장학 유형별 성적·선발 조건·모집 기간을 확인해야 해요.';
 if(p.id==='human-rights')reviewNote='당사자 중 한쪽이 학교 구성원인지 센터에 확인해 주세요.';
 return {id:p.id,schoolId:'jbnu',category:p.category,title:p.title,publisher:p.publisher,summary:p.summary,eligibility:p.eligibility,benefit:p.benefit,kind:p.availability==='open'?'application':p.availability==='guide'?'guide':'service',schedule:p.deadlineLabel,deadline:p.deadline||null,...(p.opensAt?{opensAt:p.opensAt}:{}),source:p.source,apply:p.apply,tags:p.tags,rules,reviewNote:reviewNote||null,sourceSummary:p.evidence,checkedAt:p.checkedAt||research.checkedAt,documents:p.id==='medical-aid'?['의료비 지급신청서','질병명·질병코드·진료일자 확인서','치료비 영수증']:[],notice:({'campus-scholarships':'각 장학 모집 공지의 자격과 신청 기간을 따르세요.','personal-counseling':'상담 신청과 실제 예약은 센터에서 직접 진행하세요.','medical-aid':'회비 납부·진료일·지급 제한을 확인하고 진료서류는 학생지원과에 제출하세요.','disability-support':'지원 내용과 필요한 서류는 센터에 직접 문의하세요.','ai-interview-studio':'시스템 예약 메뉴가 공식 안내와 다르면 취업진로지원과에 확인하세요.','human-rights':'방문 장소와 상담 시간은 센터에 먼저 확인하고, 상담 내용은 센터에 직접 전달하세요.','student-loan-guide':'계약·실행 여부와 상환 조건은 한국장학재단에서 직접 확인하세요.','learning-mate-2026-winter':'연결된 학생공지의 세부 내용이 작성 중이에요. 지원 자격과 참여 혜택은 담당부서 또는 갱신된 공지에서 먼저 확인하세요.','learning-recovery-2026-winter':'연결된 학생공지의 세부 내용이 작성 중이에요. 지원 자격과 참여 혜택은 담당부서 또는 갱신된 공지에서 먼저 확인하세요.'})[p.id]||p.caveat,steps:p.steps.map((s,i)=>({...s,linkLabel:i===1?'공식 서비스 열기':'공식 안내 확인',checklist:i===0?['공식 안내의 대상과 조건 확인']:i===1?['필요한 준비 또는 신청 진행']:['공식 신청처에서 처리 내역 확인']}))};
});
const manual=readManualPrograms(at(manualProgramsPath));
programs.unshift(...manual.prepend);programs.push(...manual.append);
const relationSource=JSON.parse(readFileSync(at('data/relations.json'),'utf8'));
if(relationSource.dataset!=='operational')throw Error('data/relations.json must hold operational, source-backed relations only');
const catalog={schemaVersion:CATALOG_SCHEMA_VERSION,dataset:'operational',updatedAt:research.checkedAt,coverage:'공식 자료로 확인한 주요 제도부터 안내합니다. 전북대학교 전체 제도를 모두 수록한 것은 아니에요.',schools:JSON.parse(readFileSync(at('data/schools.json'))),categories:JSON.parse(readFileSync(at('data/categories.json'))),programs,relations:relationSource.relations};
catalog.dataVersion=catalogVersion(catalog);
return assertCatalog(catalog);
}

/** The published catalog: manual seed + every approved pipeline release, re-validated. */
export function publishedCatalog() {
  const seed = manualCatalog();
  return existsSync(reviewedPath) ? compileCatalog(seed, readJson(reviewedPath)) : seed;
}

export function pipelineSeed(environment = 'operational') {
  if (environment !== 'staging') return manualCatalog();
  const seed = assertCatalog(readJson('data/pipeline/staging-seed.json'));
  if (seed.dataset !== 'staging' || catalogVersion(seed) !== seed.dataVersion) throw Error('Invalid staging seed');
  return seed;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const previous = existsSync(catalogPath) ? readJson(catalogPath) : null;
  const catalog = publishedCatalog();
  writeJson(catalogPath, catalog);
  const entry = appendChangelog(changelogPath, previous, catalog, {source:'prepare-data'});
  console.log(entry ? `Catalog ${catalog.dataVersion} published; change history updated.` : `Catalog ${catalog.dataVersion} unchanged.`);
}
