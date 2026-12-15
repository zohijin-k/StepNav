import {execFileSync} from 'node:child_process';
import {JSDOM} from 'jsdom';
import {CollectionError, DATA_PORTAL, compact, UNKNOWN} from './collector.mjs';
import {normalizeFields} from './html.mjs';

// Phase 9: the adapter reads any file dataset of the portal that a reviewer registered. The dataset a source names
// (id, publisher) is checked against the portal's own metadata on every collection, together with the open licence.
export const OPEN_LICENSE = '이용허락범위 제한 없음';
export const DEFAULT_DATASET = Object.freeze({id:'15028252', publisher:'한국장학재단'});
export const datasetPageUrl = id => `${DATA_PORTAL}/data/${id}/fileData.do`;
export const datasetUrl = datasetPageUrl(DEFAULT_DATASET.id);
export function datasetOf(source) {
  const dataset = {...DEFAULT_DATASET, ...(source?.dataset ?? {})};
  if (!/^\d{5,10}$/.test(dataset.id) || typeof dataset.publisher !== 'string' || !dataset.publisher.trim()) throw new CollectionError('policy', 'Invalid portal dataset in the source registry');
  if (source?.url && new URL(source.url).pathname !== `/data/${dataset.id}/fileData.do`) throw new CollectionError('policy', 'The source address is not the page of its registered dataset');
  return dataset;
}
const jsonType = /^(application\/json|text\/plain|text\/html)\b/i;
const attachmentPattern = /^FILE_\d+$/;

function requireSuccess(response, label) {
  if (response.status !== 200) throw new CollectionError('http', label + ': HTTP ' + response.status);
  return response;
}

export async function collectPortal(collector, dataset = DEFAULT_DATASET) {
  const datasetUrl = datasetPageUrl(dataset.id);
  const metadata = requireSuccess(await collector.collect(datasetUrl), 'Dataset page');
  const dom = new JSDOM(metadata.raw, {url:datasetUrl});
  let download;
  try { download = portalMetadata(dom.window.document, dataset); }
  catch (error) {
    if (error instanceof CollectionError) throw error;
    throw new CollectionError('parse', 'Portal dataset metadata is malformed');
  } finally { dom.window.close(); }
  const {detailKey, detailNo} = download;

  const attachment = requireSuccess(await collector.collect(DATA_PORTAL + '/tcs/dss/selectFileDataDownload.do', {
    types:jsonType, form:{publicDataDetailPk:detailKey, publicDataPk:dataset.id, atchFileId:'', fileDetailSn:detailNo, publicDataTyCode:'PR0051'}
  }), 'Attachment metadata');
  const file = JSON.parse(attachment.raw.toString('utf8'));
  if (file.status !== true || !attachmentPattern.test(file.atchFileId) ||
      !/^\d+$/.test(file.fileDetailSn) || file.dataSetFileDetailInfo?.publicDataPk !== dataset.id) {
    throw new CollectionError('access', 'Public attachment information is unavailable');
  }

  const form = {atchFileId:file.atchFileId, fileDetailSn:String(file.fileDetailSn)};
  const limit = requireSuccess(await collector.collect(DATA_PORTAL + '/cmm/cmm/check-limit.json', {types:jsonType, form}), 'Download limit');
  if (JSON.parse(limit.raw.toString('utf8')).needCaptcha !== false) {
    collector.suspend(DATA_PORTAL);
    throw new CollectionError('access', 'Portal requires CAPTCHA or limit confirmation');
  }
  const search = new URLSearchParams({...form, dataNm:file.dataSetFileDetailInfo.dataNm});
  const csv = requireSuccess(await collector.collect(DATA_PORTAL + '/cmm/cmm/fileDownload.do?' + search, {
    types:/^(text\/(csv|plain)|application\/(octet-stream|vnd\.ms-excel|force-download))\b/i
  }), 'CSV download');
  return {...csv, datasetUrl, modified:download.modified};
}

function portalMetadata(document, {id, publisher}) {
  const dataset = [...document.querySelectorAll('script[type="application/ld+json"]')]
    .map(node => JSON.parse(node.textContent)).find(item => String(item.identifier) === id);
  // The permission is the licence the portal shows today, not the one a reviewer once read.
  if (dataset?.license?.name !== OPEN_LICENSE || dataset.encodingFormat !== 'CSV' ||
      dataset.creator?.name !== publisher) {
    throw new CollectionError('policy', 'Dataset license, publisher or format changed');
  }
  const buttons = [...document.querySelectorAll('[onclick*="fileDetailObj.fn_fileDataDown"]')];
  const pattern = new RegExp(`^fileDetailObj\\.fn_fileDataDown\\('${id}',\\s*'(uddi:[a-f0-9-]+)',\\s*'',\\s*'(\\d+)',\\s*'1'\\)$`);
  const match = buttons.map(node => node.getAttribute('onclick').match(pattern)).find(Boolean);
  if (!match) throw new CollectionError('parse', 'Current public CSV download is unavailable');
  return {detailKey:match[1], detailNo:match[2], modified:csvDate(dataset.dateModified)};
}

export function csvRows(text) {
  const rows = [];
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\n|\r|$)/y;
  let position = 0;
  let row = [];
  while (position < text.length) {
    field.lastIndex = position;
    const match = field.exec(text);
    if (!match) throw Error('Malformed CSV near byte ' + position);
    const [, quoted, plain, delimiter] = match;
    row.push(quoted === undefined ? plain : quoted.replaceAll('""', '"'));
    position = field.lastIndex;
    if (delimiter !== ',') {
      if (row.some(Boolean)) rows.push(row);
      row = [];
    }
  }
  if (row.length) rows.push([...row, '']);
  return rows;
}

const listed = value => value && !/^(?:[○※]\s*)?(?:[-–]+|미정|미확인|정보\s*없음|해당\s*없음|N\/A|NULL|홈페이지\s*참고|기관\s*확인\s*필요|필요\s*시\s*제출)$/i.test(value);
const known = value => listed(compact(value)) ? compact(value) : UNKNOWN;
const fieldNames = ['운영기관명', '상품명', '대학구분', '학년구분', '학과구분', '성적기준 상세내용',
  '소득기준 상세내용', '특정자격 상세내용', '지역거주여부 상세내용', '자격제한 상세내용',
  '지원내역 상세내용', '제출서류 상세내용', '모집시작일', '모집종료일'];

function csvDate(value) {
  const match = value?.match(/^(\d{4})[-./]?(\d{2})[-./]?(\d{2})$/);
  if (!match || match[1] === '9999' || match[1] === '0000') return UNKNOWN;
  const day = match.slice(1).join('-');
  const time = Date.parse(day);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(day) ? day : UNKNOWN;
}

export function decodeCsv(raw) {
  try { return new TextDecoder('utf-8', {fatal:true}).decode(raw); }
  catch {
    // The portal serves some CSV releases as Windows-949 even when HTTP declares UTF-8. The runtime's own "euc-kr"
    // decoder is strict EUC-KR and refuses or changes Windows-949 extension characters, so it is not used.
    const decode = 'import sys; sys.stdout.buffer.write(sys.stdin.buffer.read().decode("cp949").encode("utf-8"))';
    try { return execFileSync('python3', ['-c', decode], {input:raw, encoding:'utf8', maxBuffer:12_000_000, stdio:['pipe', 'pipe', 'ignore']}); }
    catch (error) {
      // Phase 10: a host image without python3 has the C library's converter instead. A conversion error still fails the collection.
      if (error.code !== 'ENOENT') throw error;
      return execFileSync('iconv', ['-f', 'CP949', '-t', 'UTF-8'], {input:raw, encoding:'utf8', maxBuffer:12_000_000});
    }
  }
}

function table(raw, required) {
  const [headers, ...rows] = csvRows(decodeCsv(raw));
  if (!headers || !required.every(name => headers.includes(name)) || !rows.length) throw Error('Official CSV columns or rows are missing');
  return {headers, rows:rows.map(values => {
    if (headers.length !== values.length) throw Error('Official CSV row width differs from header');
    return Object.fromEntries(headers.map((name, i) => [name, known(values[i])]));
  })};
}

/**
 * Phase 9: which rows of a licensed dataset become candidates. `rows` (exact operator + title) are curated and kept
 * whatever the classifier says. `select` rules widen the collection to whole groups of rows; a rule matches when every
 * key it names matches, and rows it brings in are classified like any other new notice.
 *   {department, departmentIn:[…], universityIncludes, regional:false|true}
 */
export const SELECT_KEYS = Object.freeze(['department', 'departmentIn', 'universityIncludes', 'regional']);
export function validSelect(select) {
  return Array.isArray(select) && select.every(rule => rule && typeof rule === 'object' && !Array.isArray(rule) && Object.keys(rule).length &&
    Object.entries(rule).every(([key, value]) => key === 'departmentIn' ? Array.isArray(value) && value.length && value.every(item => typeof item === 'string' && item.trim())
      : key === 'regional' ? typeof value === 'boolean' : ['department', 'universityIncludes'].includes(key) && typeof value === 'string' && value.trim()));
}
const selected = (select, {department, university, regional}) => select.some(rule =>
  (rule.department === undefined || rule.department === department) &&
  (rule.departmentIn === undefined || rule.departmentIn.includes(department)) &&
  (rule.universityIncludes === undefined || university.includes(rule.universityIncludes)) &&
  (rule.regional === undefined || rule.regional === regional));

function studentFields(row) {
  const target = ['대학구분', '학년구분', '학과구분'].filter(key => row[key] !== UNKNOWN)
    .map(key => row[key]).join(' · ');
  const eligibility = ['성적기준 상세내용', '소득기준 상세내용', '특정자격 상세내용', '지역거주여부 상세내용', '자격제한 상세내용']
    .filter(key => row[key] !== UNKNOWN).map(key => key.replace(' 상세내용', '') + ' ' + row[key]).join(' · ');
  const {fields} = normalizeFields([
    ['제도명', row['상품명']], ['지원대상', target], ['지원자격', eligibility],
    ['지원내용', row['지원내역 상세내용']], ['제출서류', row['제출서류 상세내용']], ['담당기관', row['운영기관명']]
  ]);
  const opensAt = csvDate(row['모집시작일']), deadline = csvDate(row['모집종료일']);
  if (opensAt !== UNKNOWN && deadline !== UNKNOWN && opensAt > deadline) throw Error('Official CSV period is reversed');
  Object.assign(fields, {
    opensAt, deadline, apply:UNKNOWN,
    period:[opensAt, deadline].some(date => date !== UNKNOWN) ? [opensAt, deadline].join(' ~ ') : UNKNOWN
  });
  return fields;
}

// The review run keeps source row numbers and all columns for conservative deduplication.
// It never changes the operating registry's named rows or selection rules.
export function nationwideRows(raw) {
  const [headers, ...rows] = csvRows(decodeCsv(raw));
  if (!headers || new Set(headers).size !== headers.length || !fieldNames.every(k => headers.includes(k)) || !rows.length)
    throw Error('Official CSV columns or rows are missing or ambiguous');
  return {headers, rows:rows.map((values, index) => {
    const number = index + 1; // data records, excluding the header
    if (values.length !== headers.length) return {number, error:'열 수 불일치'};
    const row = Object.fromEntries(headers.map((key, i) => [key, known(values[i])]));
    if (row['상품명'] === UNKNOWN) return {number, error:'상품명 누락'};
    try {
      const fields = studentFields(row);
      const issues = ['모집시작일','모집종료일'].filter(key => row[key] !== UNKNOWN && csvDate(row[key]) === UNKNOWN);
      return {number, row, fields, issues};
    } catch (error) {
      if (error.message === 'Official CSV period is reversed') return {number, error:'모집 기간 역전'};
      throw error;
    }
  })};
}

export function normalizePortal(raw, allowedRows, {select = []} = {}) {
  const {rows} = table(raw, fieldNames);
  const records = [];
  for (const row of rows) {
    const match = allowedRows.find(entry => entry.department === row['운영기관명'] && entry.title === row['상품명']);
    if (!match && row['운영기관명'] !== '전북대학교' && !selected(select, {department:row['운영기관명'],
      university:row['대학구분'] === UNKNOWN ? '' : row['대학구분'], regional:/지역연고/.test(row['학자금유형구분'] ?? '')})) continue;
    const fields = studentFields(row);
    // curated: a row an operator listed by name in the registry is kept whatever the classifier says about its wording.
    records.push({fields, programId:match?.programId, identity:row['운영기관명'] + '/' + row['상품명'], curated:Boolean(match)});
  }
  return {records, rowCount:rows.length};
}

// 한국장학재단_해외유학 학자금 지원정보 (file dataset 15145372). The dataset states no application period, so the
// period, the dates, the documents and the procedure stay Unknown; nothing is inferred from other columns.
const abroadNames = ['해외유학설계지원기관명', '해외유학설계상품명', '성적기준내용', '소득제한내용', '자격제한내용', '특정자격내용',
  '최대지원내용', '학자금유형구분', '해외유학학교구분'];
export function normalizeAbroad(raw, allowedRows = [], {select = []} = {}) {
  const {rows} = table(raw, abroadNames);
  const records = [];
  for (const row of rows) {
    const department = row['해외유학설계지원기관명'], title = row['해외유학설계상품명'];
    if (department === UNKNOWN || title === UNKNOWN) continue;
    const match = allowedRows.find(entry => entry.department === department && entry.title === title);
    if (!match && !selected(select, {department, university:row['해외유학학교구분'] === UNKNOWN ? '' : row['해외유학학교구분'],
      regional:/지역연고/.test(row['학자금유형구분'] ?? '')})) continue;
    const target = ['해외유학학교구분', '해외유학학년구분', '해외유학설계학과구분'].filter(key => row[key] && row[key] !== UNKNOWN).map(key => row[key]).join(' · ');
    const eligibility = [['언어기준', '언어기준내용'], ['성적기준', '성적기준내용'], ['소득기준', '소득제한내용'], ['특정자격', '특정자격내용'], ['자격제한', '자격제한내용']]
      .filter(([, key]) => row[key] && row[key] !== UNKNOWN).map(([label, key]) => label + ' ' + row[key]).join(' · ');
    const {fields} = normalizeFields([
      ['제도명', title], ['지원대상', target], ['지원자격', eligibility], ['지원내용', row['최대지원내용']], ['담당기관', department]
    ]);
    Object.assign(fields, {opensAt:UNKNOWN, deadline:UNKNOWN, apply:UNKNOWN, period:UNKNOWN});
    records.push({fields, programId:match?.programId, identity:'abroad/' + department + '/' + title, curated:Boolean(match)});
  }
  return {records, rowCount:rows.length};
}
