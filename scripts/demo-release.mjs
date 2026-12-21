import {welfareTopics,welfareTopic} from '../lib/engine.js';
import {sources} from '../demo/rights.mjs';
import {catalogVersion} from './catalog-version.mjs';
import {sha256} from './public-files.mjs';

const date = v=>typeof v==='string' && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10)===v;
const exact = (object,keys)=>object && Object.keys(object).length===keys.length && keys.every(k=>Object.hasOwn(object,k));
const fields=['title','department','target','eligibility','benefit','period','opensAt','deadline','documents','procedure','apply'];
const unknown='Unknown';
const schoolId='national-students';
export const notice='공개 출처 자료 · 확인일 기준 · 신청은 공식 기관에서';

export function validateFacts(f) {
  if(!exact(f,fields) || fields.some(k=>typeof f[k]!=='string'||!f[k].trim()||f[k].length>12000||
      /https?:\/\/|www\.|@|<[^>]+>|jbnu|전북대|\b0\d{1,2}-\d{3,4}-\d{4}\b/i.test(f[k])) ||
      f.title===unknown || f.apply!==unknown || [f.opensAt,f.deadline].some(d=>d!==unknown&&!date(d)))
    throw Error('Unapproved public facts or link');
  const period=f.opensAt===unknown && f.deadline===unknown ? unknown : f.opensAt+' ~ '+f.deadline;
  if(f.period!==period || (f.opensAt!==unknown && f.deadline!==unknown && f.opensAt>f.deadline)) throw Error('Inconsistent application dates');
}

function program(record, approvals) {
  const {id,rights,checkedAt,collectedAt,sourceHash,sourceId,fields:f}=record;
  const expected=Object.hasOwn(sources,sourceId) && sources[sourceId];
  if(typeof sourceId!=='string' || !expected || !exact(rights,Object.keys(expected)) || Object.entries(expected).some(([key,v])=>rights[key]!==v))
    throw Error('Missing or unapproved source rights');
  if(!exact(record,['id','sourceId','sourceHash','rights','collectedAt','checkedAt','fields']) ||
     typeof sourceHash!=='string' || typeof id!=='string' || !/^welfare-[a-f0-9]{16}$/.test(id) || !/^[a-f0-9]{64}$/.test(sourceHash) ||
     !date(checkedAt) || !Number.isFinite(Date.parse(collectedAt)) || new Date(collectedAt).toISOString()!==collectedAt ||
     new Date(Date.parse(collectedAt)+32400000).toISOString().slice(0,10)>checkedAt)
    throw Error('Missing or invalid source evidence');
  // Only normalized facts. No raw rows, HTML, reviewer metadata or links pulled from free text.
  validateFacts(f);
  const approval=approvals[id];
  if(approval?.status!=='approved' || approval.sha256!==sha256(JSON.stringify(record)))
    throw Error('Missing publication approval for this revision');
  const article=sourceId==='S04';
  // Scholarship exports may give a whole academic or calendar year instead of a filing window.
  // Keep the approved dates for provenance and expiry, without inventing a filing deadline.
  const year=Number(f.opensAt.slice(0,4));
  const annual=sourceId==='S01' && (
    (f.opensAt===year+'-03-01' && f.deadline===new Date(Date.UTC(year+1,2,0)).toISOString().slice(0,10)) ||
    (f.opensAt===year+'-01-01' && f.deadline===year+'-12-31')
  );
  // Institutional schedules override a generic coverage interval in the national export.
  const campus=sourceId==='S01'&&f.department==='(재)한국장학재단'&&f.title==='대학생 재능봉사 캠프';
  const source=rights.url;
  const check='자격과 지역 조건은 공식 안내에서 추가 확인해 주세요.';
  const step=(id,title,description)=>({id,title,description,url:source,linkLabel:'원문 확인',checklist:[]});
  // The required destination is an informational link. An unknown application URL stays Unknown in welfare.
  return {id,schoolId,kind:'guide',category:welfareTopic(f.title),title:f.title,publisher:f.department,
    summary:f.target===unknown?check:f.target,eligibility:f.eligibility,benefit:f.benefit,
    schedule:campus?'소속 대학의 멘토 모집 공고에서 신청 기간을 확인하세요.':annual?'연간 자료 '+f.period+' · 실제 접수 기간은 기관 공고에서 확인하세요.':f.period===unknown?'모집 기간 미확인':f.period,
    opensAt:f.opensAt===unknown?null:f.opensAt,deadline:f.deadline===unknown?null:f.deadline,
    source,apply:source,sourceSummary:article?'본문에 명시된 지원 내용만 안내합니다.':'공공데이터포털에 등록된 해당 회차의 정보입니다.',rights,checkedAt,reviewNote:check,rules:[],tags:[],
    documents:f.documents===unknown?[]:[f.documents],
    welfare:{fields:f,collectedAt,releaseId:approval.sha256,
      factVersion:sha256(JSON.stringify([sourceId,...fields.map(key=>f[key])])),...(campus?{periodKind:'campus'}:annual?{periodKind:'reference'}:{})},
    steps:[step('conditions','대상과 자격 확인',check),step('notice','모집 공고 확인',
      f.procedure===unknown?'담당 기관에서 접수 기간과 신청 방법을 확인해 주세요.':f.procedure)]};
}

export function publicCatalog(release, approvals) {
  if(!exact(release,['edition','records']) || release.edition!=='public-sources' ||
    !Array.isArray(release.records) || !release.records.length) throw Error('No public release records');
  const programs=release.records.map(record=>program(record,approvals));
  const catalog={schemaVersion:3,dataset:'public-demo',demo:true,updatedAt:programs.map(p=>p.checkedAt).sort().at(-1),
    coverage:notice,schools:[{id:schoolId,name:'전국 대학생',shortName:'전국 대학생',coverage:notice}],
    categories:welfareTopics,
    programs,relations:[]};
  catalog.dataVersion=catalogVersion(catalog);
  return catalog;
}
