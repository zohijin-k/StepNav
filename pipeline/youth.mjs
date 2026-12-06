import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {CollectionError, compact, sha, UNKNOWN} from './collector.mjs';

export const JEONJU_DATASET = 'https://www.data.go.kr/data/15159730/fileData.do';
export const JEONJU_GUIDE = 'https://www.jeonju.go.kr/youth/index.9is?contentUid=9be517a79ae88ebe019db7b0d6620705';
export const JEONJU_PDF = 'https://www.jeonju.go.kr/youth2/images/contents/guidebook.pdf';
export const YOUTH_API = 'https://www.youthcenter.go.kr/go/ythip/getPlcy';
const LICENSE = '이용허락범위 제한 없음';
const UNKNOWN_POLICY_FIELDS = ['operator','residence','livingArea','age','enrollment','year','major','employment','income','housing','overlap'];
const known = value => compact(value) || UNKNOWN;
const checked = response => {
  if (response.status !== 200) throw new CollectionError('http', 'HTTP ' + response.status);
  return response;
};

function datasetMetadata(raw, id, publisher) {
  const dom = new JSDOM(raw);
  try {
    const dataset = [...dom.window.document.querySelectorAll('script[type="application/ld+json"]')]
      .map(node => JSON.parse(node.textContent)).find(item => String(item.identifier) === id);
    if (dataset?.license?.name !== LICENSE || dataset.creator?.name !== publisher) {
      throw new CollectionError('policy', 'Dataset publisher or license could not be verified');
    }
    return dataset;
  } finally {
    dom.window.close();
  }
}

export async function collectJeonju(collector) {
  const metadata = checked(await collector.collect(JEONJU_DATASET));
  if (datasetMetadata(metadata.raw, '15159730', '전북특별자치도 전주시').encodingFormat !== 'PDF') {
    throw new CollectionError('policy', 'Jeonju dataset format changed');
  }
  const guide = checked(await collector.collect(JEONJU_GUIDE));
  const dom = new JSDOM(guide.raw, {url:JEONJU_GUIDE});
  try {
    if (![...dom.window.document.querySelectorAll('a[href]')].some(link => link.href === JEONJU_PDF)) {
      throw new CollectionError('policy', 'Review the changed official guide download link');
    }
  } finally {
    dom.window.close();
  }
  return {...checked(await collector.collect(JEONJU_PDF, {types:/^application\/(pdf|octet-stream)\b/i, headers:{Accept:'application/pdf', 'Accept-Encoding':'identity', Connection:'close'}})), policyUrl:JEONJU_DATASET};
}

function makeRecord({identity, title, target, benefit, period, apply, method, category, tags, policy, references, ...fields}) {
  return {
    identity, curated:true, category,
    fields:{title, target:known(target), eligibility:known(target), period:known(period), benefit:known(benefit),
      documents:known(fields.documents), procedure:known(method), department:policy.agency, apply:known(apply),
      opensAt:known(fields.opensAt), deadline:known(fields.deadline)},
    details:{policy:{...Object.fromEntries(UNKNOWN_POLICY_FIELDS.map(key => [key,UNKNOWN])), ...policy,
      applicationMethod:known(method)}, tags, ...(references ? {references} : {})}
  };
}

export function parseJeonju(raw) {
  const version = sha(raw);
  const guide = JSON.parse(readFileSync(new URL('../data/pipeline/jeonju-guide.json', import.meta.url),'utf8'));
  if (version !== guide.sha256 || !raw.subarray(0,5).equals(Buffer.from('%PDF-'))) {
    throw new CollectionError('parse', 'Jeonju PDF changed. Check both pages and update the structured extraction for the new hash');
  }
  const records = guide.policies.map(({id, operator, residence, age, employment, income, housing, enrollment = UNKNOWN, officialUrl = JEONJU_GUIDE, ...row}) =>
    makeRecord({...row, identity:'jeonju-guide:' + id, policy:{scope:'regional', documentType:'annual-guide',
      agency:'전북특별자치도 전주시', officialUrl, termsUrl:JEONJU_DATASET, license:LICENSE, version,
      operator, residence, age, employment, income, housing, enrollment}}));
  return {records, rowCount:records.length, textHash:version};
}

const ROW_KEYS = ['plcyNo','plcyNm','plcyKywdNm','plcyExplnCn','plcySprtCn','lclsfNm','mclsfNm',
  'sprvsnInstCdNm','operInstCdNm','zipCd','pvsnInstGroupCd','aplyPrdSeCd','sprtTrgtMinAge','sprtTrgtMaxAge',
  'mrgSttsCd','earnCndSeCd','earnMinAmt','earnMaxAmt','earnEtcCn','jobCd','schoolCd','plcyMajorCd',
  'addAplyQlfcCndCn','ptcpPrpTrgtCn','aplyYmd','plcyAplyMthdCn','aplyUrlAddr','refUrlAddr1','sbmsnDcmntCn','lastMdfcnDt'];
const MAX_PAGES = 160; // The source policy allows these pages plus robots.txt.
const PAGE_SIZE = 100;
const JEONBUK_CODE = /^(?:52|45)\d{3}$/;
const cleanRow = row => Object.fromEntries(ROW_KEYS.filter(key => ['string','number'].includes(typeof row?.[key]))
  .map(key => [key, compact(row[key]).slice(0,12000)]));

function pageOf(raw) {
  let page;
  try { page = JSON.parse(raw); } catch { throw new CollectionError('parse','Youth API did not return JSON'); }
  if (![200,'200','00',0,'0'].includes(page.resultCode)) throw new CollectionError('credentials','Youth API rejected the request. Check the issued key and access scope');
  const rows = page.result?.youthPolicyList;
  const total = Number(page.result?.pagging?.totCount ?? page.result?.paging?.totalCount);
  if (!Array.isArray(rows) || !Number.isSafeInteger(total) || total < 0 || (!rows.length && total)) {
    throw new CollectionError('parse','Youth API response is missing its list or pagination total');
  }
  return {rows,total};
}

export async function collectYouth(collector) {
  const key = process.env.STEPNAV_YOUTH_API_KEY?.trim();
  if (!key) throw new CollectionError('credentials','STEPNAV_YOUTH_API_KEY is required');
  const found = new Map();
  let first, total, seen = 0;
  for (let n = 1; n <= MAX_PAGES; n++) {
    const url = new URL(YOUTH_API);
    // Unfiltered scan includes nationwide entries and all current/legacy Jeonbuk legal district codes.
    url.search = new URLSearchParams({apiKeyNm:key, pageNum:String(n), pageSize:String(PAGE_SIZE), pageType:'1', rtnType:'json'});
    let response;
    try { response = checked(await collector.collect(url.href, {types:/^(application\/json|text\/plain)\b/i})); }
    catch (error) {
      const safe = new CollectionError(error.code ?? 'network','Youth API request failed (' + (error.code ?? 'network') + ')');
      throw Object.assign(safe, {status:error.status, restricted:error.restricted});
    }
    first ??= response;
    const page = pageOf(response.raw);
    total ??= page.total;
    if (total !== page.total) throw new CollectionError('parse','Youth API pagination total changed during collection');
    seen += page.rows.length;
    const priorSize = found.size;
    for (const item of page.rows) {
      const row = cleanRow(item);
      if (!row.plcyNo || !row.plcyNm) throw new CollectionError('parse','A policy is missing its official ID or title');
      const prior = found.get(row.plcyNo);
      if (prior && JSON.stringify(prior) !== JSON.stringify(row)) throw new CollectionError('parse','Youth API returned conflicting versions of a policy');
      found.set(row.plcyNo,row);
    }
    if (seen === total && (found.size > priorSize || !total)) {
      return {...first, url:YOUTH_API, raw:Buffer.from(JSON.stringify([...found.values()].filter(row => scopeOf(row))))};
    }
    if (seen >= total || found.size === priorSize) throw new CollectionError('parse','Youth API pagination repeated rows or stopped early');
  }
  throw new CollectionError('rate','Youth API pagination exceeded the full-scan limit. No partial snapshot was queued');
}

function scopeOf(row) {
  const codes = (row.zipCd || '').match(/\b\d{5}\b/g) || [];
  if (codes.some(code => JEONBUK_CODE.test(code))) return 'regional';
  if (codes.includes('00000') || /^(?:전국|전국 공통)$/.test(row.zipCd || '')) return 'national';
  // The provider-group code identifies central programmes. An unstated eligibility area remains Unknown.
  if (!codes.length && row.pvsnInstGroupCd === '0054001') return 'national';
  return null;
}

function officialLink(value, hosts) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port && hosts.includes(url.hostname)) return url.href;
  } catch {}
  return UNKNOWN;
}

export function parseYouth(raw, source) {
  const rows = JSON.parse(raw);
  const records = rows.map(row => {
    const topic = [row.lclsfNm,row.mclsfNm,row.plcyKywdNm].filter(Boolean);
    const category = topic.some(text => /주거|금융|복지/.test(text)) ? 'aid' :
      topic.some(text => /일자리|교육/.test(text)) ? 'learning' : 'activity';
    const min = Number(row.sprtTrgtMinAge), max = Number(row.sprtTrgtMaxAge);
    const age = row.sprtTrgtMinAge && row.sprtTrgtMaxAge && Number.isInteger(min) && Number.isInteger(max) &&
      min >= 1 && max >= min && max <= 120 ? {min,max} : UNKNOWN;
    // Only a complete, exact interval is eligible for deadline calculation.
    const dates = row.aplyYmd?.match(/^(\d{4})-?(\d{2})-?(\d{2})\s*~\s*(\d{4})-?(\d{2})-?(\d{2})$/)?.slice(1);
    const boundaries = dates ? [dates.slice(0,3).join('-'),dates.slice(3).join('-')] : [];
    const valid = boundaries.length && boundaries.every(day => Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10) === day) &&
      boundaries[0] <= boundaries[1];
    const employment = { '0013001':'employed', '0013003':'unemployed' }[row.jobCd] ?? UNKNOWN;
    const enrollment = row.schoolCd === '0049005' ? '대학 재학' : UNKNOWN;
    const record = makeRecord({identity:'ontong-youth:' + row.plcyNo, title:row.plcyNm,
      target:[row.addAplyQlfcCndCn, row.ptcpPrpTrgtCn && '참여 제한: ' + row.ptcpPrpTrgtCn].filter(Boolean).join(' · '),
      benefit:row.plcySprtCn || row.plcyExplnCn, category, tags:topic, period:row.aplyYmd,
      apply:officialLink(row.aplyUrlAddr,source.applyHosts ?? []), method:row.plcyAplyMthdCn, documents:row.sbmsnDcmntCn,
      ...(valid ? {opensAt:boundaries[0], deadline:boundaries[1]} : {}),
      policy:{scope:scopeOf(row), documentType:'api-record', agency:known(row.sprvsnInstCdNm), operator:known(row.operInstCdNm),
        officialUrl:officialLink(row.refUrlAddr1,source.applyHosts ?? []), termsUrl:'https://www.data.go.kr/data/15143273/openapi.do',
        license:LICENSE, version:sha(JSON.stringify(row)), age, employment, enrollment,
        applicationStatus:row.aplyPrdSeCd === '0057003' ? 'closed' : UNKNOWN, income:known(row.earnEtcCn),
        serviceArea:known(row.zipCd), sourceId:row.plcyNo, eligibilityCodes:{employment:known(row.jobCd),
          enrollment:known(row.schoolCd), major:known(row.plcyMajorCd), income:known(row.earnCndSeCd)}}});
    if (enrollment !== UNKNOWN) record.details.rules = [{field:'enrollment', allowed:['enrolled'], excluded:['graduate'],
      question:'대학 재학 요건에 해당하는지 확인해 주세요.', pass:'대학 재학 조건과 맞아요.', fail:'공식 대상은 대학 재학생이에요.'}];
    return record;
  });
  return {records,rowCount:rows.length,textHash:sha(raw)};
}

export function reviewedScholarshipNotice() {
  return readFileSync(new URL('../data/pipeline/kosaf-2027-first-round.json', import.meta.url));
}

export function parseScholarshipNotice(raw, source) {
  const row = JSON.parse(raw);
  const record = makeRecord({...row, identity:row.id, category:'aid', tags:['국가장학금','등록금','학자금'],
    references:[row.reference], policy:{scope:'national', documentType:'notice', agency:'한국장학재단',
      officialUrl:source.url, termsUrl:source.policyUrl, license:UNKNOWN, version:sha(raw)}});
  return {records:[{...record, programId:row.id}], rowCount:1, textHash:sha(raw)};
}
