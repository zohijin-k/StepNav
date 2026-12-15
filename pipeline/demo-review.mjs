import {sha, UNKNOWN} from './collector.mjs';
import {nationwideRows} from './portal.mjs';
import {validateFields} from './ingest.mjs';

export const koreaDay = instant => new Date(Date.parse(instant) + 9 * 3600000).toISOString().slice(0,10);

export function applicationStatus({opensAt, deadline}, day) {
  if (deadline !== UNKNOWN && deadline < day) return '마감';
  if (opensAt !== UNKNOWN && opensAt > day) return '예정';
  return opensAt !== UNKNOWN && deadline !== UNKNOWN ? '모집 중' : '미확인';
}

export function nationwide(raw) {
  const {headers, rows} = nationwideRows(raw);
  const unique = new Map(), failures = [];
  for (const {number, row, fields, issues, error} of rows) {
    if (error) { failures.push({number, error}); continue; }
    try { validateFields(fields); }
    catch (e) { failures.push({number, error:e.message}); continue; }
    // Never merge different rounds, regions or requirements sharing the same title.
    const identity = '15028252/' + sha(JSON.stringify(Object.entries(row).filter(([key]) => key !== '번호').sort()));
    if (unique.has(identity)) {
      unique.get(identity).details.csv.numbers.push(number);
      continue;
    }
    const csv = {numbers:[number], university:row['대학구분'], year:row['학년구분'],
      region:row['지역거주여부 상세내용'], type:row['학자금유형구분'] ?? UNKNOWN, issues};
    unique.set(identity,{identity, fields, details:{csv}, curated:true});
  }
  return {records:[...unique.values()], rowCount:rows.length, failures, headers};
}
