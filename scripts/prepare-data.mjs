import {existsSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileCatalog} from '../pipeline/publish.mjs';
import {readJson, writeJson} from '../pipeline/state.mjs';
import {catalogVersion} from './catalog-version.mjs';
import {appendChangelog, changelogPath} from './catalog-changelog.mjs';
import {assertCatalog, CATALOG_SCHEMA_VERSION} from '../lib/catalog.js';
export const reviewedPath = 'data/pipeline/reviewed.json';
export const catalogPath = 'data/catalog.json';
const overridesPath = 'data/pipeline/catalog-overrides.json';

// Manually researched programs (Phase 1-2) plus source-backed relations (Phase 4).
// Reviewed Welfare Data Pipeline releases (Phase 3) are applied on top by compileCatalog.
export function manualCatalog() {
const research=JSON.parse(readFileSync('data/research-evidence.json','utf8'));
const overrides=readJson(overridesPath);
const programs=research.programs.map(program=>{
 const {id, knownEligibility:known}=program;
 const rules=[];
 if(known.enrollment||known.excludedEnrollment?.length){
  const allowed=(known.enrollment||[]).map(value=>value==='graduated'?'graduate':value);
  const excluded=(known.excludedEnrollment||[]).map(value=>value==='graduated'?'graduate':value);
  const uncertain=['enrolled','leave','graduate'].filter(value=>!allowed.includes(value)&&!excluded.includes(value));
  rules.push({field:'enrollment',allowed,excluded,uncertain,question:'현재 학적과 해당 제도의 이용 대상을 확인해 주세요.',
    pass:'입력한 학적이 공식 안내 대상에 포함돼요.',fail:'입력한 학적은 공식 이용 대상에 포함되지 않아요.'});
 }
 const reviewNote=known.requiredUnknown?.join(' · ') || null;
 const steps=program.steps.map((step,index)=>({...step,linkLabel:index===1?'공식 서비스 열기':'공식 안내 확인',
  checklist:index===0?['공식 안내의 대상과 조건 확인']:index===1?['필요한 준비 또는 신청 진행']:['공식 신청처에서 처리 내역 확인']}));
 return {id,schoolId:'jbnu',category:program.category,title:program.title,publisher:program.publisher,
  summary:program.summary,eligibility:program.eligibility,benefit:program.benefit,
  kind:program.availability==='open'?'application':program.availability==='guide'?'guide':'service',
  schedule:program.deadlineLabel,deadline:program.deadline||null,...(program.opensAt?{opensAt:program.opensAt}:{}),
  source:program.source,apply:program.apply,tags:program.tags,rules,reviewNote,sourceSummary:program.evidence,
  checkedAt:program.checkedAt||research.checkedAt,documents:[],notice:program.caveat,steps,...overrides.patches?.[id]};
});
programs.unshift(...(overrides.prepend??[]));
programs.push(...(overrides.append??[]));
const relationSource=JSON.parse(readFileSync('data/relations.json','utf8'));
if(relationSource.dataset!=='operational')throw Error('data/relations.json must hold operational, source-backed relations only');
const catalog={schemaVersion:CATALOG_SCHEMA_VERSION,dataset:'operational',updatedAt:research.checkedAt,coverage:'공식 자료로 확인한 주요 제도부터 안내합니다. 전북대학교 전체 제도를 모두 수록한 것은 아니에요.',schools:JSON.parse(readFileSync('data/schools.json')),categories:JSON.parse(readFileSync('data/categories.json')),programs,relations:relationSource.relations};
catalog.dataVersion=catalogVersion(catalog);
return assertCatalog(catalog);
}

/** The published catalog: manual seed + every approved pipeline release, re-validated. */
export function publishedCatalog() {
  const seed = manualCatalog();
  return existsSync(reviewedPath) ? compileCatalog(seed, readJson(reviewedPath)) : seed;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const previous = existsSync(catalogPath) ? readJson(catalogPath) : null;
  const catalog = publishedCatalog();
  writeJson(catalogPath, catalog);
  const entry = appendChangelog(changelogPath, previous, catalog, {source:'prepare-data'});
  console.log(entry ? `Catalog ${catalog.dataVersion} published; change history updated.` : `Catalog ${catalog.dataVersion} unchanged.`);
}
