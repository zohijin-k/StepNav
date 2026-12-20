// Read-only reconciliation for the reviewed Vercel edition. A collection ID is not a public ID.
import {isDeepStrictEqual} from 'node:util';
import {sources} from '../demo/rights.mjs';
import {validateFacts} from '../scripts/demo-release.mjs';
import {applicationPeriod, deadlineState, sourceFreshness, todayKST} from '../lib/engine.js';

export function releaseHealth(catalog, now = new Date()) {
  const day = todayKST(now);
  const programs = catalog.programs.map(p => {
    const period = applicationPeriod(p, now).state;
    const days = deadlineState(p, now).days;
    return {id:p.id, title:p.title, publisher:p.publisher, deadline:p.deadline, period,
      checkedAt:p.checkedAt, stale:sourceFreshness(p.checkedAt, now).stale,
      closing:period === 'open' && days !== null && days <= 14};
  }).sort((a,b)=>(a.deadline || '9999').localeCompare(b.deadline || '9999'));
  const counts = {open:0, upcoming:0, closed:0, unverified:0, stale:0, closing:0};
  for (const p of programs) {
    counts[p.period]++;
    if (p.stale) counts.stale++;
    if (p.closing) counts.closing++;
  }
  const dates = [...new Set(programs.map(p=>p.deadline).filter(d=>d && d >= day))].sort();
  const after = dates.map(deadline => {
    const next = new Date(Date.parse(deadline + 'T00:00:00+09:00') + 86400000);
    return {day:todayKST(next), open:catalog.programs.filter(p=>applicationPeriod(p,next).state==='open').length};
  });
  return {day, dataVersion:catalog.dataVersion, counts, after, programs};
}

const exact = row => JSON.stringify([row.code, Object.entries(row.fields).sort(([a],[b])=>a.localeCompare(b))]);
const family = row => JSON.stringify([row.code, row.fields.department, row.fields.title]);
function index(rows, key) {
  const result = new Map();
  for (const row of rows) {
    if (!result.has(key(row))) result.set(key(row), []);
    result.get(key(row)).push(row);
  }
  return result;
}

export function compareCollection(release, run, candidates, day) {
  if (!Array.isArray(candidates)) throw Error('검토 후보 목록이 없습니다.');
  const previous = release.records.map(r=>({...r, code:r.sourceId}));
  for (const [code, rights] of Object.entries(sources)) {
    const meta = run[code];
    const rows = candidates.filter(c=>c.code===code);
    if (meta?.status !== 'success' || !rows.length || meta.candidates !== rows.length ||
        meta.errors?.length || meta.failures?.length || !/^[a-f0-9]{64}$/.test(meta.hash) ||
        !Number.isFinite(Date.parse(meta.collectedAt)) ||
        rows.some(c=>c.sourceHash!==meta.hash || c.collectedAt!==meta.collectedAt ||
          c.source!==rights.url || !isDeepStrictEqual(c.rights,rights))) {
      throw Error(code+' 수집 결과가 불완전하거나 출처가 달라 비교를 중단했습니다.');
    }
  }
  const ids = new Set(), rowsSeen = new Set();
  for (const c of candidates) {
    if (!Object.hasOwn(sources,c.code) || !/^welfare-[a-f0-9]{16}$/.test(c.programId) ||
        ids.has(c.programId) || rowsSeen.has(c.code+":"+c.number) || !Number.isSafeInteger(c.number) || c.number<1) throw Error('후보 식별자 확인이 필요합니다.');
    ids.add(c.programId);
    rowsSeen.add(c.code+":"+c.number);
    if (!c.needsRedaction) validateFacts(c.fields);
  }
  const byFacts = index(candidates,exact), byName = index(candidates,family);
  const priorFacts = index(previous,exact), priorName = index(previous,family);
  const consumed = new Set();
  const next = previous.map(old=>{
    const matches = byFacts.get(exact(old)) || [];
    const group = byName.get(family(old)) || [];
    const base = {id:old.id, source:old.code, rows:group.map(c=>c.number)};
    // Never assume a new round is a correction. Only identical, one-to-one records can reuse an ID.
    if (matches.length===1 && priorFacts.get(exact(old)).length===1 && !matches[0].needsRedaction) {
      const c=matches[0];
      consumed.add(c);
      return {...base, state:'unchanged', rows:[c.number], idChanged:old.id!==c.programId,
        sourceChanged:old.sourceHash!==c.sourceHash};
    }
    if (!group.length) return {...base,state:'missing'};
    // The entire ambiguous family is already in the manual queue.
    for (const member of group) consumed.add(member);
    if (group.length!==1 || priorName.get(family(old)).length!==1) return {...base,state:'ambiguous'};
    const [c] = group;
    return {...base,state:c.needsRedaction?'blocked':'review',
      changed:Object.keys(old.fields).filter(k=>old.fields[k]!==c.fields[k])};
  });
  const additional = candidates.filter(c=>!consumed.has(c) &&
    (c.fields.deadline==='Unknown' || c.fields.deadline>=day))
    .map(c=>({source:c.code, row:c.number, state:c.needsRedaction?'blocked':priorName.has(family(c))?'possible-round':'review'}));
  return {collected:Object.fromEntries(Object.entries(sources).map(([code])=>[code,run[code].collectedAt])),
    total:candidates.length, next, additional};
}

// Preserve bookmarks when the public record itself has not changed. A changed candidate always
// goes back to the human queue. This annotates the offline review only, never release.json.
export function retainPublicIds(report, candidates) {
  const mappings = new Map(report.next.filter(r=>r.state==='unchanged').map(r=>[r.source+':'+r.rows[0],r.id]));
  const rows = candidates.map(c=>{
    const publicId=mappings.get(c.code+':'+c.number);
    return publicId ? {...c, programId:publicId} : c;
  });
  if (new Set(rows.map(c=>c.programId)).size!==rows.length) throw Error('공개 ID 충돌로 검토본 생성을 중단합니다.');
  return rows;
}
