// Original fictional competition demo. Never import the operational catalog or test fixture.
// Every date, rule and name is an authored example, not an actual recruitment notice.
import {catalogVersion} from '../scripts/catalog-version.mjs';
import {assertCatalog} from '../lib/catalog.js';

const date = '2026-12-04';
const schoolId = 'synthetic-demo-univ';
const host = 'https://stepnav-demo.invalid';
const url = (id, path='source') => `${host}/${id}/${path}`;
const enrollment = {field:'enrollment',allowed:['enrolled'],excluded:['leave','graduate'],question:'시연 조건: 재학 여부를 선택해 주세요.',pass:'시연 조건: 재학생 예시와 맞아요.',fail:'시연 조건: 재학생 예시 대상이 아니에요.'};
const year = {field:'year',allowed:['2','3','4','5'],excluded:['1'],question:'시연 조건: 학년을 확인해 주세요.',pass:'시연 조건: 2학년 이상 예시와 맞아요.',fail:'시연 조건: 2학년 이상 예시 대상이 아니에요.'};
const major = {field:'major',allowed:['cs','fusion'],excluded:['other','arts'],question:'시연 조건: 전공 구분을 선택해 주세요.',pass:'시연 조건: 컴퓨팅·융합 계열 예시와 맞아요.',fail:'시연 조건: 컴퓨팅·융합 계열 예시 대상이 아니에요.'};
const categories = [
 {id:'aid',name:'장학·생활비',icon:'wallet',color:'#b77825',terms:['장학','장학금','생활비','지원금','등록금','학비']},
 {id:'wellness',name:'마음·건강',icon:'heart',color:'#a65d83',terms:['마음','상담','건강','스트레스','의료']},
 {id:'learning',name:'학습·진로',icon:'book',color:'#526fb5',terms:['학습','진로','취업','면접','공부']},
 {id:'activity',name:'활동·공모전',icon:'sparkles',color:'#8262ad',terms:['활동','공모전','프로젝트','경험']},
 {id:'academic',name:'학사·학적',icon:'cap',color:'#3f8793',terms:['학사','휴학','복학','수강','학적']},
 {id:'campus',name:'캠퍼스 생활',icon:'building',color:'#3f8793',terms:['캠퍼스','시설','팀플','공간','도서관']}
];
function program({key,category,title,summary,kind='application',rules=[],deadline=null,steps,tags=[],reviewNote=null}) {
 const id='synthetic-demo-'+key;
 return {
  id,schoolId,category,kind,synthetic:true,title:'가상 '+title,
  publisher:'StepNav 가상 학생지원팀',
  summary:summary+' (시연용 예시)',
  eligibility:rules.length?'시연에 설정된 가상 조건을 기준으로 비교합니다.':'별도 가상 상황 조건 없음.',
  benefit:'기능 시연용 예시로 실제 지원 또는 금전 지급이 없습니다.',
  schedule:deadline?`예시 마감일 ${deadline} · 실제 모집 아님`:'시연용 상시 안내 · 실제 모집 아님',
  deadline,opensAt:null,source:url(id),apply:url(id,'apply'),tags:[...tags,'가상','시연'],rules,reviewNote,
  sourceSummary:'StepNav 공모전 출품작 기능 시연을 위해 자체 작성한 가상 예시입니다. 실제 대학 공지나 외부 공식 신청처가 아닙니다.',
  checkedAt:date,documents:['시연용 확인 항목 (개인 서류 입력·제출 금지)'],notice:'시연용 가상 데이터입니다. 실제 신청·선발·혜택과 무관합니다.',
  steps:steps.map(([title,description],i)=>({id:`${id}-${i}`,title,description:description+' 실제 제출은 하지 않습니다.',url:url(id,`step-${i}`),linkLabel:'시연 안내 열기',checklist:['가상 안내 내용을 확인했어요.']}))
 };
}
const programs = [
 program({key:'scholarship',category:'aid',title:'생활비 장학금',summary:'학적과 학년, 전공을 비교해 장학금 신청 단계를 연습해요.',deadline:'2026-12-20',rules:[enrollment,year,major],tags:['장학금','생활비','장학'],steps:[['가상 지원 조건 확인','내 상황과 예시 지원 조건을 비교해요.'],['활동 계획 확인','시연 안내에서 예시 준비 항목을 살펴봐요.'],['신청 순서 확인','가상 신청 순서를 확인하고 다음 단계로 이동해요.']]}),
 program({key:'tuition-guide',category:'aid',title:'등록금 지원 안내',summary:'여러 장학 유형을 비교하고 필요한 준비 항목을 찾아봐요.',kind:'guide',rules:[enrollment],tags:['장학금','등록금','학비'],steps:[['지원 유형 살펴보기','가상 지원 유형을 읽어요.'],['준비 항목 확인','다음 제도를 탐색할 준비를 해요.']]}),
 program({key:'study-grant',category:'aid',title:'학습지원 장학금',summary:'학업 계획과 활동 준비 순서를 비교해요.',deadline:'2027-03-31',rules:[enrollment],tags:['장학금','학습','지원금'],steps:[['모집 예시 확인','가상 대상 확인'],['학업 계획 확인','예시 계획을 살펴봐요.'],['준비 항목 확인','예시 서류 항목을 읽어요.'],['경로 확인','마지막 단계까지 읽어요.']]}),
 program({key:'aid-consult',category:'aid',title:'장학 상담 안내',summary:'나에게 맞는 장학 유형을 찾기 위한 시연 상담 경로예요.',kind:'service',rules:[],tags:['장학금','생활비','상담'],steps:[['상담 유형 확인','가상 상담 유형을 선택하는 흐름이에요.'],['예약 안내 확인','예시 예약 순서를 읽어요.']]}),
 program({key:'wellbeing',category:'wellness',title:'마음건강 상담',summary:'상담 지원을 찾고 이용 절차를 알아봐요.',kind:'service',rules:[],tags:['상담','마음','건강'],steps:[['상담 분야 확인','가상 상담 안내를 읽어요.'],['이용 순서 확인','예시 이용 절차를 확인해요.']]}),
 program({key:'wellness-guide',category:'wellness',title:'학생 건강 안내',summary:'학생 건강지원 안내 유형을 둘러봐요.',kind:'guide',rules:[],tags:['건강','의료'],steps:[['안내 유형 확인','가상 안내 목록을 읽어요.'],['다음 행동 확인','필요한 안내 순서를 확인해요.']]}),
 program({key:'learning',category:'learning',title:'학습 계획 프로그램',summary:'나에게 맞는 학습 도움을 탐색해요.',rules:[enrollment],tags:['학습','공부','학업'],steps:[['지원 조건 확인','예시 학적 조건을 확인해요.'],['학습 일정 확인','가상 과정의 진행 순서를 확인해요.']]}),
 program({key:'career',category:'learning',title:'진로 상담',summary:'진로 고민에 맞는 예시 안내를 확인해요.',kind:'service',tags:['진로','취업','면접','상담'],steps:[['상담 주제 선택','가상 상담 주제를 확인해요.'],['시연 절차 확인','예시 예약 순서를 읽어요.']]}),
 program({key:'project',category:'activity',title:'학생 프로젝트 활동',summary:'공모 활동의 신청 흐름을 연습해요.',rules:[enrollment],deadline:'2027-06-30',tags:['활동','공모전','프로젝트'],steps:[['활동 유형 확인','가상 활동 내용을 확인해요.'],['신청 순서 확인','예시 절차를 읽어요.']]}),
 program({key:'academic',category:'academic',title:'학적 변경 절차',summary:'학적 변화 전 확인할 항목을 비교해요.',kind:'guide',tags:['휴학','복학','학적'],steps:[['학적 유형 확인','예시 학적 조건을 확인해요.'],['안내 순서 확인','가상 절차를 읽어요.']]}),
 program({key:'space',category:'campus',title:'팀 프로젝트 공간',summary:'학생 공간 이용 절차를 탐색해요.',kind:'service',tags:['팀플','공간','캠퍼스','시설'],steps:[['공간 유형 확인','가상 시설 안내를 읽어요.'],['이용 순서 확인','예시 예약 과정을 확인해요.']]}),
 program({key:'library',category:'campus',title:'학습 공간 안내',summary:'도서 및 학습 장소 안내를 찾아봐요.',kind:'guide',tags:['도서관','공간','캠퍼스'],steps:[['이용 가능 공간 확인','가상 공간 목록을 확인해요.'],['이용 방법 확인','예시 이용 절차를 읽어요.']]})
];
const catalog = {
 schemaVersion:3,dataset:'synthetic',demo:true,updatedAt:date,
 coverage:'AI 바이브 코딩 챌린지 공모전 시연용으로 자체 작성한 가상 데이터입니다. 실제 학교·제도·일정·신청·지원금 정보가 아닙니다.',
 schools:[{id:schoolId,name:'가상대학 · 시연',shortName:'가상대',coverage:'시연용 가상 제도만 제공하며 실제 신청은 할 수 없어요.',profileFields:{major:{label:'전공·모집 구분',options:[['','선택 안 함'],['cs','컴퓨팅 계열 (가상)'],['fusion','융합 계열 (가상)'],['arts','인문·예술 계열 (가상)'],['other','기타 계열 (가상)']]}}}],
 categories,programs,relations:[]
};
catalog.dataVersion=catalogVersion(catalog);
assertCatalog(catalog);
export default catalog;
