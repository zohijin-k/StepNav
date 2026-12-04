import {execFileSync} from 'node:child_process';
import {JSDOM} from 'jsdom';
import {CollectionError, DATA_PORTAL, compact, UNKNOWN} from './collector.mjs';
import {normalizeFields} from './html.mjs';

export const datasetUrl = DATA_PORTAL + '/data/15028252/fileData.do';
const jsonType = /^(application\/json|text\/plain|text\/html)\b/i;
const attachmentPattern = /^FILE_\d+$/;

function requireSuccess(response, label) {
  if (response.status !== 200) throw new CollectionError('http', label + ': HTTP ' + response.status);
  return response;
}

export async function collectPortal(collector) {
  const metadata = requireSuccess(await collector.collect(datasetUrl), 'Dataset page');
  const dom = new JSDOM(metadata.raw, {url:datasetUrl});
  let download;
  try { download = portalMetadata(dom.window.document); }
  catch (error) {
    if (error instanceof CollectionError) throw error;
    throw new CollectionError('parse', 'Portal dataset metadata is malformed');
  } finally { dom.window.close(); }
  const {detailKey, detailNo} = download;

  const attachment = requireSuccess(await collector.collect(DATA_PORTAL + '/tcs/dss/selectFileDataDownload.do', {
    types:jsonType, form:{publicDataDetailPk:detailKey, publicDataPk:'15028252', atchFileId:'', fileDetailSn:detailNo, publicDataTyCode:'PR0051'}
  }), 'Attachment metadata');
  const file = JSON.parse(attachment.raw.toString('utf8'));
  if (file.status !== true || !attachmentPattern.test(file.atchFileId) ||
      !/^\d+$/.test(file.fileDetailSn) || file.dataSetFileDetailInfo?.publicDataPk !== '15028252') {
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
  return {...csv, datasetUrl};
}

function portalMetadata(document) {
  const dataset = [...document.querySelectorAll('script[type="application/ld+json"]')]
    .map(node => JSON.parse(node.textContent)).find(item => item.identifier === '15028252');
  if (dataset?.license?.name !== '이용허락범위 제한 없음' || dataset.encodingFormat !== 'CSV' ||
      dataset.creator?.name !== '한국장학재단') {
    throw new CollectionError('policy', 'Dataset license, publisher or format changed');
  }
  const buttons = [...document.querySelectorAll('[onclick*="fileDetailObj.fn_fileDataDown"]')];
  const match = buttons.map(node => node.getAttribute('onclick').match(
    /^fileDetailObj\.fn_fileDataDown\('15028252',\s*'(uddi:[a-f0-9-]+)',\s*'',\s*'(\d+)',\s*'1'\)$/
  )).find(Boolean);
  if (!match) throw new CollectionError('parse', 'Current public CSV download is unavailable');
  return {detailKey:match[1], detailNo:match[2]};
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

export function normalizePortal(raw, allowedRows) {
  let csv;
  try { csv = new TextDecoder('utf-8', {fatal:true}).decode(raw); }
  catch {
    // The portal serves some CSV releases as Windows-949 even when HTTP declares UTF-8.
    const decode = 'import sys; sys.stdout.buffer.write(sys.stdin.buffer.read().decode("cp949").encode("utf-8"))';
    csv = execFileSync('python3', ['-c', decode], {input:raw, encoding:'utf8', maxBuffer:12_000_000});
  }
  const [headers, ...rows] = csvRows(csv);
  if (!headers || !fieldNames.every(name => headers.includes(name)) || !rows.length) {
    throw Error('Official CSV columns or rows are missing');
  }
  const records = [];
  for (const values of rows) {
    if (headers.length !== values.length) throw Error('Official CSV row width differs from header');
    const row = Object.fromEntries(headers.map((name, i) => [name, known(values[i])]));
    const match = allowedRows.find(entry => entry.department === row['운영기관명'] && entry.title === row['상품명']);
    if (!match && row['운영기관명'] !== '전북대학교') continue;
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
    records.push({fields, programId:match?.programId, identity:row['운영기관명'] + '/' + row['상품명']});
  }
  return {records, rowCount:rows.length};
}
