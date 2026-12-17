// Private, offline review projection. This is never a publicEdition or a production publication.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {sha256} from '../scripts/public-files.mjs';
import {archiveIndex, auditArchive, reviewCatalog} from './catalog-review.mjs';
import {externalUseFor} from './editions.mjs';
import {readOriginal} from './state.mjs';
import {parseYouth, YOUTH_API} from './youth.mjs';

const routes = new Map([
  ['iksan-commuter-rail-aid', 'rail'],
  ['national-employment-support', 'work'],
  ['iksan-student-relocation-aid', 'move'],
  ['iksan-household-relocation-aid', 'move']
]);

function check(condition, message) {
  if (!condition) throw Error(message);
}

export function localSelection(approval, snapshot, policies) {
  check(approval?.scope === 'develop-local-portfolio' && /^\d{4}-\d\d-\d\d$/.test(approval.approvedOn)
    && Array.isArray(approval.approved) && approval.approved.length, '로컬 포트폴리오 수록 승인 0건');
  check(approval.catalogSha256 === snapshot.catalog && approval.archiveSha256 === snapshot.archive,
    '승인 당시 검토판 또는 수집본과 다릅니다. 재검토가 필요합니다.');
  // The local grant is independent of the production gate. Never set releaseApproved.
  const rights = externalUseFor(policies, YOUTH_API);
  check(rights.confirmed, '온통청년 자료의 외부 이용 권한 미확인');
  const selection = new Set(approval.approved);
  check(selection.size === approval.approved.length && [...selection].every(id => /^\d{20}$/.test(id) && typeof id === 'string'),
    '로컬 승인 목록의 중복 또는 잘못된 정책 ID');
  return selection;
}

export function projectProgram(p, row) {
  const goal = routes.get(p.id);
  check(goal && p.source === YOUTH_API && p.policy.documentType === 'api-record' && !p.synthetic && !p.retired &&
    row?.candidateId === p.id && row.id === p.policy.sourceId && !row.reasons.length &&
    row.applicationPath === 'verified' && row.accuracy === 'verified' && row.scope === p.policy.scope &&
    ['regional','national'].includes(row.scope) && p.eligibility && p.eligibility !== 'Unknown',
    '검토된 API 정책, 지원 대상 또는 신청 경로를 확인할 수 없습니다.');
  const url = new URL(p.apply);
  const work = url.origin === 'https://www.work24.go.kr' &&
    url.pathname === '/ua/z/z/1300/selectEmssRqutIntro.do' && !url.search;
  const city = url.origin === 'https://www.iksan.go.kr' &&
    url.pathname === '/reserve/index.do' && /^\?menuUid=[a-f0-9]{32}$/.test(url.search);
  check((goal === 'work' ? work : city) && !url.username && !url.password && !url.hash &&
    p.apply === p.policy.officialUrl && url.href === p.apply, '공식 신청 페이지 검증 실패');
  // Only facts covered by the review. Do not fall back to unreviewed raw document lists.
  const {id,title,publisher,eligibility,benefit,schedule,checkedAt,apply} = p;
  return {id,goal,title,publisher,eligibility,benefit,schedule,checkedAt,apply,
    procedure:p.policy.applicationMethod, source:'온통청년 Open API',
    notice:'https://www.youthcenter.go.kr/youthPolicy/ythPlcyTotalSearch/ythPlcyDetail/' + row.id};
}

export function portfolio(root, approval) {
  const load = name => {
    try { return JSON.parse(readFileSync(join(root,name + '.json'),'utf8')); }
    catch { throw Error('로컬 입력 누락 또는 형식 오류 · ' + name); }
  };
  const folder = 'tmp/catalog-followup/';
  const review = folder + 'review-final/';
  const archive = join(root,'tmp/phase13/staging/.run/welfare-phase13-v3');
  const state = load('tmp/phase13/staging/.run/welfare-phase13-v3/state');
  const stamp = state.observations.find(o => o.sourceUrl === YOUTH_API && o.status === 200);
  check(stamp, '온통청년 수집 이력 없음');
  const {sources,policies} = load('data/pipeline/sources');
  const source = sources.find(s => s.id === 'ontong-youth-api');
  const stored = load(review+'catalog');
  const selection = localSelection(approval, {
    catalog:sha256(readFileSync(join(root,review+'catalog.json'))), archive:stamp.rawHash
  }, policies);
  const records = archiveIndex(state);
  const parsed = parseYouth(readOriginal(archive,stamp.rawHash), source);
  check(parsed.records.length === records.size && parsed.records.every(({details:{policy},fields}) => {
    const item = records.get(policy.sourceId);
    return item?.observationId === stamp.id && item.details.policy.version === policy.version &&
      item.fields.title === fields.title && !item.decision;
  }), '보관 원본과 정규화 기록 불일치');
  const now = new Date(load(review+'summary').asOfKst);
  const facts = load(folder+'facts');
  const reviewed = reviewCatalog({seed:load('data/catalog'),records,facts,policies,now});
  const rows = auditArchive({records,policies,now,facts,queue:load('tmp/phase14/review-queue'),
    ledger:load('tmp/launch-sprint/policy-ledger'),comparisons:load(folder+'comparisons')});
  const ledger = load(review+'review-ledger');
  check(isDeepStrictEqual(reviewed,stored) && isDeepStrictEqual(ledger.candidates,facts) &&
    JSON.stringify(rows) === JSON.stringify(ledger.rows), '기존 검토판과 재검증 결과 불일치');
  const programs = [...selection].map(id => {
    const p = reviewed.programs.find(item => item.policy.sourceId === id);
    check(p && records.has(id), '승인한 정책의 실제 수집·검토 기록이 없습니다.');
    return projectProgram(p, rows.find(row => row.id === id));
  });
  return {dataset:'local-portfolio', programs};
}
