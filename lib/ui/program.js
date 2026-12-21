import { esc } from './markup.js';

export function referenceLabel(program, href, index) {
  if (href === 'https://www.korea.kr/guide/copyRight.do') return '정책브리핑 저작권정책';
  if (href === 'https://www.work24.go.kr/') return '고용24 누리집';
  return program.policy ? '관련 공식 공지' : index === 0 ? '학교 공지' : '공식 재단 공지';
}

const shortDate = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});
const shortTime = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
// Interpret a date-only deadline as a Korean calendar day in every browser timezone.
export function dateLabel(value) {
  const timed = value.includes('T'),
    date = new Date(timed ? value : value + 'T00:00:00+09:00');
  return shortDate.format(date) + (timed ? ' ' + shortTime.format(date) : '');
}

function availabilityLabel(program, status, labels) {
  if (status === 'closed' && program.retired) return labels.retired;
  // A campus-specific or annual reference date cannot establish a live deadline.
  if (status === 'unverified') {
    const period = program.welfare?.periodKind;
    if (period === 'campus') return '대학별 모집 일정 확인';
    if (period === 'reference') return '연간 자료 · 실제 접수 기간 확인 필요';
  }
  return labels[status];
}

export function applicationAvailability(program, evaluation, labels) {
  const upcoming = evaluation.availability === 'upcoming';
  const boundary = upcoming ? program.opensAt : evaluation.deadline.days === null ? null : program.deadline;
  const label = availabilityLabel(program, evaluation.availability, labels);
  return `<div class="application-meta" aria-label="접수 일정">
    <span class="availability ${evaluation.availability}">${label}</span>
    ${boundary ? `<span class="application-date">${upcoming ? '시작' : '마감'} ${esc(dateLabel(boundary))}</span>` : ''}
  </div>`;
}
