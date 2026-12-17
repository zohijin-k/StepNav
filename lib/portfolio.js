import {searchKey} from './engine.js';

export const goals = {
  rail:{name:'통학비 절감', keywords:'통근비 절감 기차 교통비 정기권 열차'},
  work:{name:'취업 준비 지원', keywords:'구직 상담 일자리 취업준비'},
  move:{name:'익산 전입 정착비 지원', keywords:'이사 전입금 생활비 주소 이전'}
};

export function destinations(programs, query) {
  const terms = query.trim().split(/\s+/).map(searchKey);
  const matches = new Set(programs.filter(p => {
    const goal = goals[p.goal];
    const text = searchKey([goal.name,goal.keywords,p.title,p.publisher].join(' '));
    return terms.every(term => text.includes(term));
  }).map(p => p.goal));
  return [...matches];
}

export function guidance(program, profile) {
  const {residence,enrollment,employment} = profile;
  const warnings = [];
  if (program.goal !== 'work' && residence !== '52140') {
    warnings.push(!residence || residence === '52000' ? '익산시 주민등록 여부를 확인하세요.' : '입력한 거주지가 익산시 주민등록 조건과 다릅니다.');
  }
  if (program.id === 'iksan-student-relocation-aid' && enrollment !== 'enrolled') {
    warnings.push('익산 소재 학교의 재학생 요건을 확인하세요.');
  }
  if (program.goal === 'rail' && enrollment !== 'enrolled' && employment !== 'employed') {
    warnings.push('관외 통학 중인 재학생 또는 통근 근로자에 해당하는지 확인하세요.');
  }
  if (program.goal === 'work') {
    warnings.push(employment && employment !== 'unemployed'
      ? '현재 일하는 경우 참여 제한과 유형별 취업 기준을 확인하세요.'
      : '고용24에서 취업경험과 소득·재산 등 유형별 참여 요건을 확인하세요.');
  }
  return warnings.length ? warnings.join(' ') : '입력한 항목 외에도 세부 자격과 신청 기한을 확인하세요.';
}

export const stages = [
  {id:'prepare',title:'자격과 준비서류 확인',action:'조건과 서류를 확인했어요'},
  {id:'apply',title:'공식 신청 후 신청 여부 기록',action:'신청했어요'},
  {id:'result',title:'기관에서 결과 확인',action:'결과를 확인했어요'}
];

// These labels prioritize what to check. No combination of answers proves eligibility.
export function priority(p, profile) {
  const check = reason => ({key:'check',label:'추가 확인이 필요한 경로',reason});
  const now = reason => ({key:'now',label:'지금 확인할 경로',reason});
  const {elapsed,residence,enrollment} = profile;
  if (p.goal !== 'move') return check(guidance(p,profile));
  if (residence !== '52140') return check('익산시 주민등록과 지급일까지 주소 유지 여부를 먼저 확인하세요.');
  if (p.id === 'iksan-student-relocation-aid') {
    if (enrollment !== 'enrolled') return check('익산 소재 학교의 재학생 대상입니다. 현재 학적이 해당하는지 확인하세요.');
    if (!elapsed) return check('전입일부터 1년 이내인지 확인하세요.');
    if (['over-year','later'].includes(elapsed)) return check('검토 당시 신청 기한인 전입 후 1년을 넘겼습니다. 해당 회차 안내를 확인하세요.');
    return now('익산 소재 학교 재학 여부와 전입 직전 다른 시군구에 1년 이상 거주했는지 확인하세요.');
  }
  if (!elapsed) return check('전입 후 6개월 경과 여부와 개인별 기한을 확인하세요.');
  if (elapsed === 'early') return {key:'wait',label:'기다려야 할 경로',reason:'전입일에서 6개월이 되는 날을 확인하고 그때 익산시 신청 안내를 다시 확인하세요.'};
  if (elapsed === 'later') return check('검토 당시 신청 기한인 전입 6개월 경과 후 1년을 넘겼습니다. 해당 회차 안내를 확인하세요.');
  return now('6개월 경과 외에 전입 전 거주 이력, 세대 요건과 이전 수급 여부도 확인하세요.');
}

export function optionsFor(programs, goal, profile) {
  const order = {now:0,wait:1,check:2};
  return programs.filter(p => p.goal === goal).map(program => ({program, ...priority(program,profile)}))
    .sort((a,b) => order[a.key] - order[b.key]);
}
