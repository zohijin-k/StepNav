import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {REGION_OPTIONS} from '../lib/engine.js';
import {CollectionError, compact, sha, UNKNOWN, YOUTH_API} from './collector.mjs';
import {officialApply, parsePeriod} from './html.mjs';

export {YOUTH_API};

export const JEONJU_DATASET = 'https://www.data.go.kr/data/15159730/fileData.do';
export const JEONJU_GUIDE = 'https://www.jeonju.go.kr/youth/index.9is?contentUid=9be517a79ae88ebe019db7b0d6620705';
export const JEONJU_PDF = 'https://www.jeonju.go.kr/youth2/images/contents/guidebook.pdf';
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

const YOUTH_TERMS = 'https://www.data.go.kr/data/15143273/openapi.do';
const YOUTH_DETAIL = 'https://www.youthcenter.go.kr/youthPolicy/ythPlcyTotalSearch/ythPlcyDetail/';
const ROW_KEYS = ['plcyNo','plcyNm','plcyKywdNm','plcyExplnCn','plcySprtCn','lclsfNm','mclsfNm',
  'sprvsnInstCdNm','operInstCdNm','zipCd','pvsnInstGroupCd','aplyPrdSeCd','sprtTrgtMinAge','sprtTrgtMaxAge',
  'sprtTrgtAgeLmtYn','mrgSttsCd','earnCndSeCd','earnMinAmt','earnMaxAmt','earnEtcCn','jobCd','schoolCd','plcyMajorCd',
  'addAplyQlfcCndCn','ptcpPrpTrgtCn','aplyYmd','plcyAplyMthdCn','aplyUrlAddr','refUrlAddr1','refUrlAddr2','sbmsnDcmntCn','lastMdfcnDt'];
const MAX_PAGES = 60;
const PAGE_SIZE = 100;
const MAX_RESPONSE_BYTES = 32_000_000;
const JEONBUK = new Set(REGION_OPTIONS.map(([code]) => code).filter(code => code.startsWith('52')));
// Older and submunicipal residence codes collapse to the same city in the StepNav profile.
const districtCode = code => {
  const current = code.replace(/^45/, '52');
  return ['52111','52113'].includes(current) ? '52110' : current;
};
const AREA_PREFIXES = ['11','12','26','27','28','30','31','36','41','43','44','47','48','50','51','52'];
const province = code => ({'42':'51','45':'52'})[code.slice(0,2)] ?? code.slice(0,2);
const cleanRow = row => Object.fromEntries(ROW_KEYS.filter(key => ['string','number'].includes(typeof row?.[key]))
  .map(key => [key, compact(row[key]).slice(0,12000)]));

function pageOf(raw, key, expectedPage) {
  // Discard the response before retaining any field if the provider echoes the credential.
  if (raw.includes(key) || raw.includes(encodeURIComponent(key))) throw new CollectionError('credentials','Youth API returned credential material');
  let page;
  try { page = JSON.parse(raw); } catch { throw new CollectionError('parse','Youth API did not return JSON'); }
  const code = String(page?.resultCode);
  if (!['200','00','0'].includes(code)) {
    const status = ['401','403','429','503'].includes(code) ? Number(code) : null;
    throw Object.assign(new CollectionError(code === '429' ? 'rate' : ['401','403'].includes(code) ? 'credentials' : 'api',
      'Youth API did not return a successful result'), status ? {status, restricted:true} : {});
  }
  const rows = page.result?.youthPolicyList;
  const paging = page.result?.pagging;
  const total = Number(paging?.totCount);
  if (!Array.isArray(rows) || !Number.isSafeInteger(total) || total <= 0 ||
      Number(paging?.pageNum) !== expectedPage || Number(paging?.pageSize) !== PAGE_SIZE ||
      rows.length !== Math.min(PAGE_SIZE, total - (expectedPage - 1) * PAGE_SIZE)) {
    throw new CollectionError('parse','Youth API returned an empty or incomplete page, or inconsistent pagination');
  }
  return {rows,total};
}

export async function collectYouth(collector) {
  if (process.env.STEPNAV_YOUTH_COLLECTION === 'disabled') {
    throw new CollectionError('policy','Youth API collection is disabled by the operator');
  }
  const key = process.env.STEPNAV_YOUTH_API_KEY?.trim();
  if (!key) throw new CollectionError('credentials','STEPNAV_YOUTH_API_KEY is required');
  const found = new Map();
  let first, total, last, receivedBytes = 0;
  for (let n = 1; n <= MAX_PAGES; n++) {
    const url = new URL(YOUTH_API);
    url.search = new URLSearchParams({apiKeyNm:key, pageNum:String(n), pageSize:String(PAGE_SIZE), pageType:'1', rtnType:'json'});
    try {
      last = checked(await collector.collect(url.href, {types:/^(application\/json|text\/plain)\b/i}));
    } catch (error) {
      const codes = ['http','network','timeout','robots','policy','access','redirect','size','rate','content-type'];
      const code = codes.includes(error?.code) ? error.code : 'network';
      throw Object.assign(new CollectionError(code, 'Youth API request failed (' + code + ')'),
        {status:Number.isInteger(error?.status) ? error.status : undefined, restricted:error?.restricted === true,
          ...(error?.status === 429 && Number.isFinite(Date.parse(error.retryAt)) ? {retryAt:new Date(error.retryAt).toISOString()} : {})});
    }
    first ??= last;
    receivedBytes += last.raw.length;
    if (receivedBytes > MAX_RESPONSE_BYTES) throw new CollectionError('size','Youth API result exceeds the per-run response budget');
    const page = pageOf(last.raw, key, n);
    total ??= page.total;
    if (total > MAX_PAGES * PAGE_SIZE) throw new CollectionError('rate','Youth API result exceeds the per-run page budget');
    if (total !== page.total) throw new CollectionError('parse','Youth API pagination total changed during collection');
    for (const item of page.rows) {
      const row = cleanRow(item);
      if (!/^[a-zA-Z0-9-]{1,64}$/.test(row.plcyNo ?? '') || !row.plcyNm) throw new CollectionError('parse','A policy is missing its official ID or title');
      if (JSON.stringify(row).includes(key)) throw new CollectionError('credentials','Youth API returned credential material');
      if (found.has(row.plcyNo)) throw new CollectionError('parse','Youth API pagination repeated a policy ID');
      found.set(row.plcyNo,row);
    }
    if (found.size === total) {
      const coverage = {pages:n, fetched:total, unique:found.size, duplicateIds:0, regional:0, national:0, unspecified:0, excluded:0,
        districts:Object.fromEntries([...JEONBUK].filter(code => code !== '52000').map(code => [code,0])), provinceWide:0};
      const rows = [];
      for (const row of found.values()) {
        const {scope, districts} = geography(row);
        if (scope === 'regional') {
          if (districts.includes('52000')) coverage.provinceWide++;
          for (const code of districts) if (Object.hasOwn(coverage.districts,code)) coverage.districts[code]++;
        }
        if (scope === null) coverage.excluded++;
        else {
          coverage[scope === UNKNOWN ? 'unspecified' : scope]++;
          rows.push(row);
        }
      }
      // Order on the wire can change without a change to any policy.
      rows.sort((a,b) => a.plcyNo.localeCompare(b.plcyNo));
      const raw = Buffer.from(JSON.stringify(rows));
      return {status:200, type:last.type, url:YOUTH_API, collectedAt:last.collectedAt, robotsHash:first.robotsHash,
        robotsStatus:first.robotsStatus, policyUrl:first.policyUrl, raw, coverage:{...coverage,receivedBytes,storedBytes:raw.length}};
    }
  }
  throw new CollectionError('rate','Youth API pagination exceeded the full-scan limit. No partial snapshot was queued');
}

function geography(row) {
  const tokens = compact(row.zipCd).split(/[,;|\s]+/).filter(Boolean);
  const codes = tokens.filter(code => /^\d{5}$/.test(code));
  const districts = [...new Set(codes.map(districtCode).filter(code => JEONBUK.has(code)))].sort();
  const provinces = new Set(codes.map(province));
  if (provinces.has('29') && provinces.has('46')) provinces.add('12');
  if (tokens.includes('00000') || /^(전국|전국 공통)$/.test(row.zipCd)) {
    return {scope:'national', districts, residence:UNKNOWN};
  }
  if (AREA_PREFIXES.every(code => provinces.has(code))) {
    // Local providers sometimes select every geography even for programmes with local conditions in the notice.
    return {scope:row.pvsnInstGroupCd === '0054001' ? 'national' : UNKNOWN, districts, residence:UNKNOWN};
  }
  if (districts.length) return {scope:'regional', districts,
    residence:tokens.length === codes.length && codes.every(code => JEONBUK.has(districtCode(code))) ? districts : UNKNOWN};
  return {scope:!codes.length || tokens.length !== codes.length ? UNKNOWN : null, districts, residence:UNKNOWN};
}

function officialLink(value, hosts) {
  const link = officialApply(value);
  if (link === UNKNOWN) return UNKNOWN;
  const url = new URL(link);
  return hosts.includes(url.hostname) && url.origin + url.pathname !== YOUTH_API &&
    ![...url.searchParams.keys()].some(name => /^(?:apiKeyNm|openApiVlak|serviceKey|api[_-]?key|token)$/i.test(name)) ? link : UNKNOWN;
}

export function parseYouth(raw, source) {
  const rows = JSON.parse(raw);
  const records = rows.map(row => {
    const topic = [row.lclsfNm,row.mclsfNm,row.plcyKywdNm].filter(Boolean);
    const category = topic.some(text => /주거|금융|복지|교육비/.test(text)) ? 'aid' :
      topic.some(text => /일자리|교육/.test(text)) ? 'learning' : 'activity';
    const min = Number(row.sprtTrgtMinAge), max = Number(row.sprtTrgtMaxAge);
    const age = Number.isInteger(min) && Number.isInteger(max) && min >= 1 && max >= min && max <= 120 ? {min,max} : UNKNOWN;
    const period = row.aplyYmd?.replace(/\b(\d{4})(\d{2})(\d{2})\b/g, '$1-$2-$3');
    const {opensAt,deadline} = parsePeriod(period);
    const applicationStatus = {'0057002':'ongoing','0057003':'closed'}[row.aplyPrdSeCd] ?? UNKNOWN;
    const {scope, residence} = geography(row);
    const employment = {'0013001':'employed','0013003':'unemployed','0013010':'제한없음'}[row.jobCd] ?? UNKNOWN;
    const enrollment = {'0049005':'대학 재학','0049007':'대학 졸업','0049010':'제한없음'}[row.schoolCd] ?? UNKNOWN;
    const allowed = enrollment === '대학 재학' ? ['enrolled'] : enrollment === '대학 졸업' ? ['graduate'] : null;
    const excluded = allowed?.[0] === 'enrolled' ? ['graduate'] : ['enrolled'];
    const hosts = source.applyHosts ?? [];
    const references = [...new Set([row.refUrlAddr1,row.refUrlAddr2].map(value => officialLink(value,hosts)).filter(value => value !== UNKNOWN))];
    const record = makeRecord({identity:'ontong-youth:' + row.plcyNo, title:row.plcyNm,
      target:[row.addAplyQlfcCndCn, row.ptcpPrpTrgtCn && '참여 제한: ' + row.ptcpPrpTrgtCn].filter(Boolean).join(' · ').slice(0,12000),
      benefit:row.plcySprtCn || row.plcyExplnCn, category, tags:topic,
      period:row.aplyYmd || {closed:'접수 마감',ongoing:'상시 신청'}[applicationStatus],
      apply:officialLink(row.aplyUrlAddr,hosts), method:row.plcyAplyMthdCn, documents:row.sbmsnDcmntCn,
      opensAt, deadline, ...(references.length ? {references} : {}),
      policy:{scope, residence, documentType:'api-record', agency:known(row.sprvsnInstCdNm), operator:known(row.operInstCdNm),
        officialUrl:/^\d{20}$/.test(row.plcyNo) ? YOUTH_DETAIL + row.plcyNo : UNKNOWN, termsUrl:YOUTH_TERMS,
        license:LICENSE, version:sha(JSON.stringify(row)), sourceUpdatedAt:known(row.lastMdfcnDt), age, employment, enrollment,
        applicationStatus, income:known(row.earnEtcCn || (row.earnCndSeCd === '0043001' ? '무관' : null)),
        serviceArea:known(row.zipCd), sourceId:row.plcyNo, eligibilityCodes:{employment:known(row.jobCd),
          enrollment:known(row.schoolCd), major:known(row.plcyMajorCd), marital:known(row.mrgSttsCd), income:known(row.earnCndSeCd),
          incomeMin:known(row.earnMinAmt), incomeMax:known(row.earnMaxAmt), ageLimit:known(row.sprtTrgtAgeLmtYn)}}});
    if (allowed) record.details.rules = [{field:'enrollment', allowed, excluded,
      question:'학적 요건에 해당하는지 공식 안내에서 확인해 주세요.', pass:'공식 학적 조건과 맞아요.', fail:'공식 학적 조건과 달라요.'}];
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
