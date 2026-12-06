// Student Support Classifier (Phase 8). Deterministic vocabulary rules, no model and no network: the same notice
// always gets the same answer, and every answer lists the words it was based on so a reviewer can check it.
// It decides two things for a notice that is not yet in the catalog:
//   1. is it student support at all? (if not, it never enters the operational catalog)
//   2. which of the six StepNav categories does it belong to, and how sure is that?
import {UNKNOWN, compact} from './collector.mjs';

export const CLASSIFIER_VERSION = '1.0.0';
export const CATEGORY_IDS = Object.freeze(['aid', 'wellness', 'learning', 'activity', 'academic', 'campus']);
export const CATEGORY_NAMES = Object.freeze({
  aid:'장학·생활비', wellness:'마음·건강', learning:'학습·진로', activity:'활동·공모전', academic:'학사·학적', campus:'캠퍼스 생활'
});

// [term, weight]. Terms are matched on text without spaces. Longer, more specific terms carry more weight.
const LEXICON = {
  aid:[['국가장학', 4], ['근로장학', 4], ['학자금대출', 4], ['장학금', 3], ['장학생', 3], ['장학', 2], ['등록금', 3], ['학자금', 3], ['생활비', 3],
    ['학비', 2], ['생계', 2], ['지원금', 2], ['수당', 1], ['포인트', 1], ['경제적', 1]],
  wellness:[['심리상담', 4], ['개인상담', 4], ['집단상담', 4], ['정신건강', 4], ['의료공제', 4], ['의료비', 3], ['심리검사', 3], ['심리', 2], ['상담', 2],
    ['마음건강', 3], ['건강검진', 3], ['건강', 2], ['진료', 2], ['보건', 2], ['스트레스', 2], ['인권침해', 3], ['장애학생', 3], ['성희롱', 2]],
  learning:[['학습법', 4], ['튜터링', 4], ['학습회복', 4], ['학습지원', 4], ['진로상담', 4], ['취업상담', 4], ['현장실습', 4], ['입사지원서', 3], ['학습', 2],
    ['진로', 2], ['취업', 2], ['면접', 2], ['자격증', 2], ['어학', 2], ['토익', 2], ['멘토링', 2], ['클리닉', 2], ['인턴', 2], ['비교과', 2], ['역량', 1], ['특강', 1]],
  activity:[['공모전', 4], ['경진대회', 4], ['해커톤', 4], ['서포터즈', 4], ['홍보대사', 4], ['대외활동', 4], ['챌린지', 3], ['봉사단', 3], ['동아리', 3],
    ['공모', 2], ['대회', 2], ['봉사', 2], ['캠프', 2], ['교류', 1], ['탐방', 2]],
  academic:[['수강신청', 4], ['계절학기', 4], ['복수전공', 4], ['부전공', 4], ['전과', 3], ['재입학', 4], ['휴학', 3], ['복학', 3], ['학적', 3],
    ['졸업', 2], ['수강', 2], ['학점', 2], ['학사', 2], ['성적', 1]],
  campus:[['생활관', 4], ['기숙사', 4], ['도서관', 3], ['열람실', 3], ['그룹학습실', 3], ['도서대출', 3], ['사물함', 3], ['통학버스', 3], ['셔틀', 2],
    ['학생증', 2], ['학생식당', 2], ['대관', 2], ['시설', 1]]
};

// Notices that are not student support, whatever category words they happen to contain.
const EXCLUDED = [
  ['procurement', /입찰|낙찰|견적|용역|구매\s*공고|계약\s*(?:체결|공고)/],
  ['staff-hiring', /(?:교원|교수|직원|조교|강사|연구원|계약직|행정)\s*(?:공개)?\s*(?:채용|초빙|임용|모집)|초빙\s*공고|임용\s*공고|인사\s*발령/],
  ['facility-work', /공사\s*안내|단수|정전|소독\s*실시|방역\s*실시|출입\s*통제|주차\s*통제|점검\s*안내/],
  ['result', /결과\s*(?:발표|안내|공고)|합격자|선정\s*(?:결과|자)\s*(?:발표|안내|공고)|수상자|당첨자/],
  ['ceremony-news', /학위수여식|입학식|기념식|개교|보도\s*자료|언론|수상\s*소식|동정/],
  ['governance', /규정\s*(?:제정|개정)|입법\s*예고|회의록|공청회|감사\s*결과|고시\s*공고/]
];
const STUDENT = /학생|재학생|학부생|대학원생|휴학생|신입생|복학생|편입생|졸업예정|수료생|재적생/;
const NOT_STUDENT = /교직원|교수|교원|직원|일반인|지역\s*주민|시민|고등학생|중학생|학부모|기업|업체/;
const SUPPORT_SIGNAL = /모집|신청|접수|선발|지원|참여|이용|예약|안내/;

const squeeze = value => compact(value).normalize('NFKC').toLowerCase().replace(/\s/g, '');

function scoreText(text, weight, where, scores, evidence) {
  const flat = squeeze(text);
  if (!flat) return;
  for (const category of CATEGORY_IDS) {
    let rest = flat;
    // Longest term first, and each stretch of text counts once: "장학금" must not also score as "장학".
    for (const [term, value] of [...LEXICON[category]].sort((a, b) => b[0].length - a[0].length)) {
      if (!rest.includes(term)) continue;
      rest = rest.replaceAll(term, ' ');
      scores[category] += value * weight;
      evidence.push({category, term, where});
    }
  }
}

/**
 * fields: the normalized fields of one program (title, target, eligibility, benefit, procedure, department …).
 * Returns {support, category, confidence, score, scores, evidence, reason, version}.
 *   support:false            → not student support; reason says which rule decided it
 *   confidence 'high'        → a clear single category; a reviewer still sees it before publication
 *   confidence 'low'         → student support, but the category must be confirmed by a reviewer
 */
export function classify(fields, {text = ''} = {}) {
  const value = name => fields?.[name] && fields[name] !== UNKNOWN ? fields[name] : '';
  const title = value('title');
  const body = [value('target'), value('eligibility'), value('benefit'), value('procedure'), value('documents')].join(' ');
  const scores = Object.fromEntries(CATEGORY_IDS.map(id => [id, 0]));
  const evidence = [];
  scoreText(title, 3, 'title', scores, evidence);
  scoreText(body, 1, 'fields', scores, evidence);
  if (text) scoreText(text, 1, 'body', scores, evidence);
  const ranked = CATEGORY_IDS.map(id => [id, scores[id]]).sort((a, b) => b[1] - a[1]);
  const [[top, score], [, second]] = ranked;
  const result = (support, category, confidence, reason) => ({
    support, category, confidence, score, scores, reason, version:CLASSIFIER_VERSION,
    evidence:evidence.filter(item => !category || item.category === category).slice(0, 12)
  });

  const excluded = EXCLUDED.find(([, pattern]) => pattern.test(title));
  if (excluded) return result(false, null, 'high', 'excluded:' + excluded[0]);
  const audience = value('target') + ' ' + value('eligibility');
  if (audience.trim() && NOT_STUDENT.test(audience) && !STUDENT.test(audience)) return result(false, null, 'high', 'audience:not-students');
  if (score < 3) return result(false, null, score === 0 ? 'high' : 'low', 'no-support-terms');
  // A support notice tells a student what to do or who may use it; a bare mention of a category word is not enough.
  const actionable = SUPPORT_SIGNAL.test(title) || ['target', 'eligibility', 'period', 'procedure', 'apply'].some(name => value(name));
  if (!actionable) return result(false, null, 'low', 'no-application-information');
  const clear = score >= 6 && second <= score * 0.6;
  return result(true, top, clear ? 'high' : 'low', clear ? 'single-category' : second > score * 0.6 ? 'ambiguous-category' : 'weak-evidence');
}
