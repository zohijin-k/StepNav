import {JSDOM} from 'jsdom';
import {canonicalUrl, CollectionError, compact, KOREA_BRIEFING, sha, UNKNOWN} from './collector.mjs';
import {normalizeFields, officialApply} from './html.mjs';

export const BRIEFING_ADAPTER = 'korea-policy-news';
export const BRIEFING_DETAIL = 'korea-policy-news-detail';
export const BRIEFING_TERMS = KOREA_BRIEFING + '/guide/copyRight.do';
const LIST = '/news/policyNewsList.do';
export const BRIEFING_NOTICE_PATH = '/news/policyNewsView.do';

function noticeUrl(href, base) {
  const url = new URL(href, base);
  const id = url.searchParams.get('newsId');
  if (url.origin !== KOREA_BRIEFING || url.pathname !== BRIEFING_NOTICE_PATH || !/^\d{9}$/.test(id ?? '')) return null;
  return KOREA_BRIEFING + BRIEFING_NOTICE_PATH + '?newsId=' + id;
}

export function validBriefingSource(source) {
  const url = new URL(source.url);
  const {pages, noticeIds} = source.board ?? {};
  return source.kind === 'listing' && source.method === 'board-html' && source.programIds.length === 0 &&
    url.origin === KOREA_BRIEFING && url.pathname === LIST &&
    [...url.searchParams.keys()].sort().join(',') === 'endDate,pageIndex,srchWord,startDate' &&
    url.searchParams.get('pageIndex') === '1' && Boolean(url.searchParams.get('srchWord')?.trim()) &&
    ['startDate','endDate'].every(key => /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get(key))) &&
    Number.isInteger(pages) && pages >= 1 && pages <= 3 &&
    Array.isArray(noticeIds) && noticeIds.length > 0 && noticeIds.length <= 5 &&
    new Set(noticeIds).size === noticeIds.length && noticeIds.every(id => typeof id === 'string' && /^\d{9}$/.test(id));
}

function documentOf(response, parse) {
  let input = response.raw;
  if (typeof input !== 'string' && !/charset=/i.test(response.type)) {
    try { input = new TextDecoder('utf-8', {fatal:true}).decode(input); } catch {}
  }
  const dom = new JSDOM(input, {url:response.url, contentType:response.type});
  try { return parse(dom.window.document); }
  catch (error) {
    if (error instanceof CollectionError) throw error;
    throw new CollectionError('parse', error.message);
  } finally { dom.window.close(); }
}

function listPage(response, index, approved) {
  return documentOf(response, doc => {
    const list = doc.querySelector('.article_body .list_type > ul');
    const current = doc.querySelector('.article_body .paging .num.on')?.textContent ?? doc.querySelector('#mainForm #pageIndex')?.value;
    if (!list || compact(current) !== String(index) ||
        doc.querySelector('#mainForm #srchWord')?.value !== new URL(response.url).searchParams.get('srchWord')) {
      throw Error('정책브리핑 목록 또는 페이지 번호 구조가 바뀌었습니다.');
    }
    const rows = [...list.querySelectorAll(':scope > li > a[href]')].map(anchor => ({
      url:noticeUrl(anchor.getAttribute('href'), response.url),
      title:compact(anchor.querySelector('.text > strong')?.textContent)
    }));
    if (!rows.length || rows.some(row => !row.url || !row.title)) throw Error('정책브리핑 게시물 링크 구조가 바뀌었습니다.');
    const next = [...doc.querySelectorAll('.article_body .paging .num > a')].some(a => compact(a.textContent) === String(index + 1));
    return {next, rows:rows.length, links:rows.filter(row => approved.has(new URL(row.url).searchParams.get('newsId')))};
  });
}

async function collectList(collector, source, url) {
  if (!validBriefingSource(source)) throw new CollectionError('policy', '정책브리핑 수집 범위 설정을 확인해 주세요.');
  const pages = [];
  const links = new Map();
  const approved = new Set(source.board.noticeIds);
  let response;
  for (let index = 1; index <= source.board.pages; index++) {
    const target = new URL(url);
    target.searchParams.set('pageIndex', String(index));
    const page = await collector.collect(target, {retry:true});
    if (page.status !== 200) throw Object.assign(new CollectionError('http', '목록 HTTP ' + page.status), {status:page.status});
    response ??= page;
    const parsed = listPage(page, index, approved);
    pages.push({url:page.url, status:page.status, type:page.type, collectedAt:page.collectedAt, responseHash:sha(page.raw),
      bytes:page.raw.length, attempts:page.attempts, rows:parsed.rows});
    for (const link of parsed.links) links.set(link.url, {...link, adapter:BRIEFING_DETAIL});
    if (!parsed.next) break;
  }
  const selected = [...links.values()];
  const result = {records:[], links:selected, textHash:sha(JSON.stringify(selected)),
    evidence:{pages, selected:selected.map(link => link.url)},
    crawl:{pages:pages.length, rows:pages.reduce((sum, page) => sum + page.rows, 0), selected:selected.length,
      absent:source.board.noticeIds.length - selected.length, robotsStatus:200}};
  return {...response, raw:null, parsed:result};
}

async function collectDetail(collector, source, url) {
  if (noticeUrl(url) !== url || !source.parentSourceId) throw new CollectionError('policy', '등록된 정책브리핑 상세 주소가 아닙니다.');
  return collector.collect(url, {retry:true});
}

function parseDetail(raw, source, {type}) {
  return documentOf({raw, type, url:source.url}, doc => {
    const license = doc.querySelector('.kogl_wrap .type');
    if (license?.querySelector('img')?.getAttribute('src') !== '/images/v5/common/open_type_01.png' ||
        !/텍스트에 한하여 공공누리 제1유형/.test(compact(license.textContent))) {
      throw new CollectionError('policy', '상세 게시물의 공공누리 제1유형 텍스트 표시를 확인할 수 없습니다.');
    }
    const heading = compact(doc.querySelector('h1')?.textContent);
    const canonical = doc.querySelector('link[rel=canonical]')?.getAttribute('href');
    const stamp = compact(doc.querySelector('.article_head .info > span:first-child')?.textContent);
    const body = doc.querySelector('.article_body .view_cont');
    if (!canonical || noticeUrl(canonical, source.url) !== source.url || !heading || !/^\d{4}\.\d{2}\.\d{2}$/.test(stamp) || !body) {
      throw Error('정책브리핑 상세 제목·본문·게시물 ID 구조가 바뀌었습니다.');
    }
    // Only bounded, explicit facts are taken from article paragraphs. Contact blocks, figures and assets are excluded.
    const paragraphs = [...body.querySelectorAll(':scope > p')].map(p => compact(p.textContent))
      .filter(p => p.length <= 500 && !/^(?:문의|담당자|연락처)\s*[:：]|@|\b\d{2,3}-\d{3,4}-\d{4}\b/.test(p));
    const matchOne = pattern => {
      const found = [...new Set(paragraphs.flatMap(p => p.match(pattern)?.[1] ?? []))];
      return found.length === 1 ? found[0] : UNKNOWN;
    };
    const name = matchOne(/['‘]([가-힣 ]+ 청년 일경험 사업)['’]/);
    const age = matchOne(/^참여 대상은 (\d{1,2}세 이상 \d{1,2}세 이하 청년이며, 지방자치단체 조례에서 별도의 청년 연령 기준을 정한 경우 최대 \d{1,2}세)까지 참여할 수 있다\./);
    const target = matchOne(/^(미취업 청년)이 마을기업이나 협동조합/);
    const benefit = matchOne(/^사업 참여 청년에게는 (월 [\d,]+만 원의 참여 수당과 4대 보험)이 제공된다/);
    const procedure = matchOne(/^사업 참여를 희망하는 청년은 (주민등록지 기준 지방정부의 모집 공고를 확인한 뒤 고용24 누리집\(www\.work24\.go\.kr\)의 '정부 지원 일자리 채용관'을 통해 신청)할 수 있다\./);
    const labels = paragraphs.flatMap(p => {
      const row = p.match(/^(신청기간|접수기간|모집기간|지원대상|신청대상|지원자격|신청자격)\s*[:：]\s*(.{1,220})$/);
      return row ? [[row[1], row[2]]] : [];
    });
    labels.push(['제목',name === UNKNOWN ? heading : name], ['지원대상',target], ['지원내용',benefit]);
    if (age !== UNKNOWN) labels.push(['지원자격',age.replace(/(\d+)세 이상 (\d+)세 이하 청년이며,.*최대 (\d+)세/, '$1~$2세 청년. 별도의 지자체 조례 기준이 있으면 최대 $3세까지 가능.')]);
    if (procedure !== UNKNOWN) labels.push(['신청방법','주민등록지 지방정부의 모집 공고를 확인하고 고용24 정부 지원 일자리 채용관에서 신청']);
    const publisher = compact(doc.querySelector('.article_head .info > span:nth-child(2) a')?.textContent)
      .replace(/\s*부처별 뉴스 이동$/, '');
    if (/^[가-힣 ]{2,35}$/.test(publisher)) labels.push(['담당기관',publisher]);
    for (const a of body.querySelectorAll(':scope > p > a[href]')) {
      if (/^(?:온라인\s*)?(?:신청|접수)(?:하기| 바로가기)$/.test(compact(a.textContent))) {
        labels.push(['신청링크',officialApply(a.getAttribute('href'),source.url)]);
      }
    }
    const {fields} = normalizeFields(labels);
    if (!paragraphs.length || !['target','eligibility','period','apply'].some(key => fields[key] !== UNKNOWN)) {
      throw Error('정책브리핑 상세에서 지원 대상·조건·기간·신청 링크를 확인할 수 없습니다.');
    }
    const references = [BRIEFING_TERMS];
    if (procedure !== UNKNOWN) references.push('https://www.work24.go.kr/');
    const details = {html:{license:'KOGL-1-text', publishedAt:stamp.replaceAll('.','-'), policyUrl:BRIEFING_TERMS}, references};
    const textHash = sha(JSON.stringify([fields,details]));
    return {records:[{identity:source.url, fields, details, textHash, curated:true}], textHash, evidence:{fields, details}};
  });
}

export const briefingListing = {kinds:['listing'], collect:collectList, parse:(_raw, _source, {response}) => response.parsed};
export const briefingDetail = {kinds:['detail'], collect:collectDetail, parse:parseDetail};
