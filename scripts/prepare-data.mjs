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

// Manually researched programs (Phase 1-2) plus source-backed relations (Phase 4).
// Reviewed Welfare Data Pipeline releases (Phase 3) are applied on top by compileCatalog.
export function manualCatalog() {
const research=JSON.parse(readFileSync('data/research-evidence.json','utf8'));
const programs=research.programs.map(p=>{
 const known=p.knownEligibility, rules=[];
 if(known.enrollment||known.excludedEnrollment?.length){const allowed=(known.enrollment||[]).map(v=>v==='graduated'?'graduate':v);const excluded=(known.excludedEnrollment||[]).map(v=>v==='graduated'?'graduate':v);if(p.id==='medical-aid')excluded.push('leave');rules.push({field:'enrollment',allowed,excluded,uncertain:['enrolled','leave','graduate'].filter(v=>!allowed.includes(v)&&!excluded.includes(v)),question:'현재 학적과 해당 제도의 이용 대상을 확인해 주세요.',pass:'입력한 학적이 공식 안내 대상에 포함돼요.',fail:p.id==='medical-aid'?'휴학 시 의료공제 수혜자격이 상실돼요.': '입력한 학적은 공식 이용 대상에 포함되지 않아요.'});}
 let reviewNote=known.requiredUnknown?.join(' · ');
 if(p.id==='campus-scholarships')reviewNote='장학 유형별 성적·선발 조건·모집 기간을 확인해야 해요.';
 if(p.id==='human-rights')reviewNote='당사자 중 한쪽이 학교 구성원인지 센터에 확인해 주세요.';
 return {id:p.id,schoolId:'jbnu',category:p.category,title:p.title,publisher:p.publisher,summary:p.summary,eligibility:p.eligibility,benefit:p.benefit,kind:p.availability==='open'?'application':p.availability==='guide'?'guide':'service',schedule:p.deadlineLabel,deadline:p.deadline||null,...(p.opensAt?{opensAt:p.opensAt}:{}),source:p.source,apply:p.apply,tags:p.tags,rules,reviewNote:reviewNote||null,sourceSummary:p.evidence,checkedAt:p.checkedAt||research.checkedAt,documents:p.id==='medical-aid'?['의료비 지급신청서','질병명·질병코드·진료일자 확인서','치료비 영수증']:[],notice:({'campus-scholarships':'각 장학 모집 공지의 자격과 신청 기간을 따르세요.','personal-counseling':'상담 신청과 실제 예약은 센터에서 직접 진행하세요.','medical-aid':'회비 납부·진료일·지급 제한을 확인하고 진료서류는 학생지원과에 제출하세요.','disability-support':'지원 내용과 필요한 서류는 센터에 직접 문의하세요.','ai-interview-studio':'시스템 예약 메뉴가 공식 안내와 다르면 취업진로지원과에 확인하세요.','human-rights':'방문 장소와 상담 시간은 센터에 먼저 확인하고, 상담 내용은 센터에 직접 전달하세요.','student-loan-guide':'계약·실행 여부와 상환 조건은 한국장학재단에서 직접 확인하세요.','learning-mate-2026-winter':'연결된 학생공지의 세부 내용이 작성 중이에요. 지원 자격과 참여 혜택은 담당부서 또는 갱신된 공지에서 먼저 확인하세요.','learning-recovery-2026-winter':'연결된 학생공지의 세부 내용이 작성 중이에요. 지원 자격과 참여 혜택은 담당부서 또는 갱신된 공지에서 먼저 확인하세요.'})[p.id]||p.caveat,steps:p.steps.map((s,i)=>({...s,linkLabel:i===1?'공식 서비스 열기':'공식 안내 확인',checklist:i===0?['공식 안내의 대상과 조건 확인']:i===1?['필요한 준비 또는 신청 진행']:['공식 신청처에서 처리 내역 확인']}))};
});
programs.unshift({id:'j-point',schoolId:'jbnu',category:'aid',title:'하반기 J-Point 장학금',publisher:'SW중심대학사업단',summary:'비교과 활동을 포인트로 인정받고 장학생 선발에 지원해요.',eligibility:'컴퓨터인공지능학부 2학년 이상 재학생 및 공고의 SW 복수·부전공, 융합전공·참여학과 등. 세부 모집구분은 붙임 확인.',benefit:'비교과 활동 기반 장학금',kind:'application',schedule:'2026. 12. 6.까지 · 공식 공지 기준',deadline:'2026-12-06',source:'https://swuniv.jbnu.ac.kr/main/jbnusw?bwrite_id=VcWdOQ4jJ8B2&do=view&gc=605XOAS',apply:'https://swuniv.jbnu.ac.kr/main/jbnusw?do=sinform&gc=Program&page=1&program_id=VcWVuzjk8FNd&psin_id=VcWVv04DaVEM&spcate=17',tags:['장학','생활비','J-Point','포인트','SW','컴퓨터','비교과'],rules:[{field:'enrollment',allowed:['enrolled'],excluded:['leave','graduate'],question:'재학 중인지 확인해 주세요.',pass:'재학생 대상 모집이에요.',fail:'공식 모집은 재학생 대상이에요.'},{field:'major',allowed:['cs','double','fusion','participant'],excluded:[],uncertain:['other'],question:'공지 붙임에서 본인의 SW 모집 구분을 확인해 주세요.',pass:'입력한 SW 모집 구분이 공지에 안내돼 있어요.',fail:'세부 모집 구분을 확인해 주세요.'},{field:'year',allowed:['2','3','4','5'],excluded:[],uncertain:['1'],question:'1학년은 해당 모집단위 등 예외 구분을 붙임에서 확인해 주세요.',pass:'2학년 이상 모집 구분이 있어요.',fail:'학년별 모집 조건을 확인해 주세요.'}],sourceSummary:'포인트 등록과 장학생 신청은 모두 12월 6일까지이며, 포인트 신청 후 장학생 신청까지 완료해야 한다고 안내해요.',checkedAt:'2026-12-02',documents:['활동별 포인트 증빙 · 공식 운영 지침 확인'],notice:'비 SW학과·1학년은 붙임의 세부 모집 단위를 확인하세요. 입력 조건 일치는 선발 확정이 아니에요.',steps:[{id:'j-point-0',title:'내 모집 구분 확인하기',description:'SW학과·비 SW학과 모집 구분과 2026.11.30. 개정 운영 지침을 확인하세요.',url:'https://swuniv.jbnu.ac.kr/main/jbnusw?bwrite_id=VcWdOQ4jJ8B2&do=view&gc=605XOAS',linkLabel:'공식 모집 안내',checklist:['모집 구분·학년 확인','개정 운영 지침 확인']},{id:'j-point-1',title:'활동 포인트 등록하기',description:'사업단 홈페이지의 온라인 신청 → J-Point 신청에서 항목별 활동과 증빙을 등록하세요.',url:'https://swuniv.jbnu.ac.kr/main/jbnusw?do=sinform&gc=Program&page=1&spcate=17',linkLabel:'포인트 신청 열기',checklist:['인정 가능한 활동 정리','활동별 증빙과 포인트 등록']},{id:'j-point-2',title:'장학생 신청까지 완료하기',description:'포인트 등록과 별개로 온라인 신청 → 프로그램 신청에서 장학생 선발에 지원하고 접수 내역을 확인하세요.',url:'https://swuniv.jbnu.ac.kr/main/jbnusw?do=sinform&gc=Program&page=1&program_id=VcWVuzjk8FNd&psin_id=VcWVv04DaVEM&spcate=17',linkLabel:'장학생 신청 열기',checklist:['장학생 선발 프로그램 신청','신청처의 접수 내역 확인']}]});
programs.push({id:'vibe',schoolId:'jbnu',category:'activity',title:'AI 바이브 코딩 챌린지',publisher:'공동교육혁신센터',summary:'AI 도구로 만든 웹서비스로 대학생활과 일상의 문제를 해결해요.',eligibility:'특강 참여자 중 참가 대학 학부 재학생. 초과학기·휴학생·대학원생 제외. 공지의 세부 자격과 검사 이행 확인.',benefit:'웹서비스 출품 · 총 14명 시상',kind:'application',schedule:'2026. 12. 6.까지 · 첨부 포스터 기준',deadline:'2026-12-06',source:'https://www.jbnu.ac.kr/web/Board/220263/detailView.do',apply:'https://www.jjec.or.kr/',tags:['공모전','바이브','코딩','AI','활동','웹서비스'],rules:[{field:'enrollment',allowed:['enrolled'],excluded:['leave','graduate'],question:'학부 재학생인지 확인해 주세요.',pass:'참가 대학 학부 재학생 대상이에요.',fail:'포스터상 휴학생·졸업생은 참가 대상이 아니에요.'}],reviewNote:'AI 코딩 도구 특강 참여·초과학기 여부·핵심역량 사전·사후 검사 이행을 확인해 주세요.',sourceSummary:'포스터는 12월 6일 접수 마감과 특강 참여·재학 조건, 핵심역량 검사를 안내하며 창의성·실용성·완성도·AI 개발 과정을 평가해요.',checkedAt:'2026-12-02',documents:['공모전 지원서','작품 대표 이미지와 접속 URL','시연 자료·프롬프트 및 개선 기록'],notice:'세부 제출 방법과 참가 자격은 공식 공지의 계획 안내를 확인하세요.',steps:[{id:'vibe-0',title:'참가 자격과 모집 안내 확인',description:'공식 공지의 계획 안내·포스터에서 특강 참여, 학적, 사전·사후 검사 등 조건을 확인하세요.',url:'https://www.jbnu.ac.kr/web/Board/220263/detailView.do',linkLabel:'모집 안내 확인',checklist:['참가 자격 확인','사전·사후 검사 안내 확인']},{id:'vibe-1',title:'작품과 지원서 준비',description:'작동하는 접속 URL, 대표 이미지, 문제 해결 방법, 시연 영상과 AI 개발 과정을 정리하세요.',url:'https://www.jbnu.ac.kr/web/Board/220263/detailView.do',linkLabel:'지원서 양식 확인',checklist:['작품 접속·작동 확인','지원서와 시연 자료 준비']},{id:'vibe-2',title:'센터에서 접수하고 내역 확인',description:'공동교육혁신센터 홈페이지 → 교육신청에서 공모전 안내에 따라 접수하고 제출 내역을 확인하세요.',url:'https://www.jjec.or.kr/',linkLabel:'센터 접수처 열기',checklist:['공식 접수처 제출','제출 내역 확인']}]});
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
