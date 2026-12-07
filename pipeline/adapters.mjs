// Parser adapters (Phase 8). Each registered source names one adapter; the scheduler and the manual `collect`
// command go through this table only, so a new kind of source is added by registering an adapter, not by editing
// the collection loop.
//   collect(collector, source, url) → the response of the allowed request(s) for this source
//   parse(raw, source, {previous, type}) → {records, links?, rowCount?, textHash?, unmapped?}
//     record: {programId?, identity, fields, details?, textHash?, segment?}
// An adapter never widens what may be requested: every request still passes the Collector's permission check.
import {collectJeonju, parseJeonju, collectYouth, parseYouth, reviewedScholarshipNotice, parseScholarshipNotice} from './youth.mjs';
import {UNKNOWN, compact} from './collector.mjs';
import {normalizeHtml, segmentHtml} from './html.mjs';
import {collectPortal, datasetOf, normalizeAbroad, normalizePortal} from './portal.mjs';
import {BRIEFING_ADAPTER, BRIEFING_DETAIL, briefingListing, briefingDetail} from './korea-briefing.mjs';

export const FIELD_NAMES = Object.freeze(['title','target','eligibility','period','benefit','documents','procedure','department','apply','opensAt','deadline']);
const titleKey = value => compact(value).normalize('NFKC').toLowerCase().replace(/\s/g,'');

function htmlRecords(source, raw, {previous, type} = {}) {
  const normalized = normalizeHtml(raw, source.url, source.selector, type);
  if (!normalized.textLength) throw Error('Official page body is empty');
  const links = source.kind === 'listing' ? normalized.links : [];
  if (source.kind === 'listing' && !links.length) throw Error('No supported notice links in the official listing');
  if (source.kind === 'listing' && !source.programIds.length) return {records:[], links};
  if (source.programIds.length > 1 && source.sections?.length !== source.programIds.length) {
    if (!previous || previous.textHash !== normalized.textHash) {
      return {records:[], links, textHash:normalized.textHash, unmapped:source.programIds};
    }
    return {records:[], links, textHash:normalized.textHash};
  }
  // A notice that is not mapped to a known program may announce several programs: each becomes its own record.
  if (source.kind === 'detail' && !source.programIds.length) {
    const segments = segmentHtml(raw, source.url, source.selector, type);
    if (segments) {
      return {links, textHash:normalized.textHash, records:segments.map(segment => ({
        identity:source.url + '#' + titleKey(segment.fields.title), fields:segment.fields, details:segment.details,
        textHash:segment.textHash, segment:true
      }))};
    }
  }

  const sections = source.sections || [{programId:source.programIds[0], selector:source.selector}];
  const records = sections.flatMap(section => {
    const item = section.selector && section.selector !== source.selector
      ? normalizeHtml(raw, source.url, section.selector, type) : normalized;
    const fields = {...item.fields};
    if (fields.title === UNKNOWN || !FIELD_NAMES.some(key => key !== 'title' && fields[key] !== UNKNOWN)) {
      if (source.kind === 'listing') return [];
      throw Error('Could not identify the title and a welfare field in the official page');
    }
    return [{programId:section.programId, identity:source.url, fields, details:item.details, textHash:item.textHash}];
  });
  return {records, links, textHash:normalized.textHash,
    ...(records.length ? {} : {unmapped:source.programIds})};
}

const adapters = new Map();
const DEFAULT_BY_KIND = {detail:'html-detail', listing:'html-listing', portal:'kosaf-portal-csv'};

export function registerAdapter(id, adapter) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || typeof adapter?.collect !== 'function' || typeof adapter.parse !== 'function') throw Error('Invalid parser adapter: ' + id);
  if (adapters.has(id)) throw Error('Parser adapter already registered: ' + id);
  adapters.set(id, Object.freeze({id, ...adapter}));
}

export function adapterFor(source) {
  const id = source.adapter ?? DEFAULT_BY_KIND[source.kind];
  const adapter = adapters.get(id);
  if (!adapter) throw Error('No parser adapter registered for this source: ' + id);
  if (adapter.kinds && !adapter.kinds.includes(source.kind)) throw Error(`Parser adapter ${id} does not read ${source.kind} sources`);
  return adapter;
}
export const adapterIds = () => [...adapters.keys()];

registerAdapter('html-detail', {
  kinds:['detail'], description:'한 공지·안내 페이지 (HTML 표, 정의 목록, "항목: 값" 문단)',
  collect:(collector, source, url) => collector.collect(url), parse:(raw, source, context) => htmlRecords(source, raw, context)
});
registerAdapter('html-listing', {
  kinds:['listing'], description:'공지 목록 페이지: 학생지원 관련 게시물 링크를 찾아 상세 수집 대상으로 등록',
  collect:(collector, source, url) => collector.collect(url), parse:(raw, source, context) => htmlRecords(source, raw, context)
});
registerAdapter('kosaf-portal-csv', {
  kinds:['portal'], description:'공공데이터포털 한국장학재단 학자금지원정보 CSV (이용허락 표시를 매번 확인)',
  collect:(collector, source) => collectPortal(collector, datasetOf(source)),
  parse:(raw, source) => normalizePortal(raw, source.rows ?? [], {select:source.select ?? []})
});
// Phase 9: a second licensed file dataset of the same portal, read with its own column mapping.
registerAdapter('kosaf-abroad-csv', {
  kinds:['portal'], description:'공공데이터포털 한국장학재단 해외유학 학자금 지원정보 CSV (이용허락 표시를 매번 확인)',
  collect:(collector, source) => collectPortal(collector, datasetOf(source)),
  parse:(raw, source) => normalizeAbroad(raw, source.rows ?? [], {select:source.select ?? []})
});

registerAdapter('jeonju-youth-pdf', {kinds:['portal'], collect:collectJeonju, parse:parseJeonju});
registerAdapter('ontong-youth-api', {kinds:['portal'], collect:collectYouth, parse:parseYouth});

registerAdapter('reviewed-kosaf-notice', {
  kinds:['manual'],
  collect:(_collector, source, url) => {
    const raw = reviewedScholarshipNotice();
    const notice = JSON.parse(raw);
    if (new URL(notice.source).href !== url) throw Error('Reviewed notice evidence does not match the source registry');
    return {raw, url, status:200, type:'application/vnd.stepnav.manual-facts+json',
      collectedAt:new Date(notice.confirmedAt).toISOString(), policyUrl:source.policyUrl};
  },
  parse:parseScholarshipNotice
});
registerAdapter(BRIEFING_ADAPTER, briefingListing);
registerAdapter(BRIEFING_DETAIL, briefingDetail);
