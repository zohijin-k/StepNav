import test from 'node:test';
import assert from 'node:assert/strict';
import {noticeFeed,restoreNoticeWatches,noticeTerm,agenda,calendar,documentKind,documentItems,noteFor,restoreNotes,snapshots,pastApplications} from '../lib/planner.js';
import {releaseHealth,compareCollection,retainPublicIds} from '../pipeline/release-check.mjs';
import {sources} from '../demo/rights.mjs';
import {publicCatalog,validateFacts} from '../scripts/demo-release.mjs';
import {readJson} from '../pipeline/state.mjs';

const now=new Date('2026-12-01T00:00:00Z');
const p={id:'example',title:'신입생 장학금',rules:[],opensAt:'2026-11-01',deadline:'2026-12-08',
  checkedAt:'2026-11-30',documents:['○ 재학증명서 또는 등록금 고지서 ○ 신청서','Unknown'],rights:{}};
const row=(id,props={})=>({...p,id,...props});
test('organizes by deadline without implying verified eligibility or actual submission',()=>{
  const rows=agenda([row('late',{deadline:'2026-12-29'}),p,row('closed',{deadline:'2026-11-29'}),
    row('unknown',{opensAt:null}),row('applied'),row('result'),row('ineligible',{rules:[
      {field:'year',allowed:['2'],excluded:['1'],question:'?',pass:'OK',fail:'X'}]})],
    {year:'1'},{applied:{...noteFor(p),stage:'applied'},result:{...noteFor(p),stage:'result'}},now);
  assert.equal(rows[0].program.id,'example');
  assert.equal(rows[0].urgent,true);
  assert.deepEqual(rows.filter(r=>r.scheduled).map(r=>r.program.id),['example','late']);
  assert.equal(rows.find(r=>r.program.id==='applied').todo,'기관에서 신청 결과를 확인하세요.');
});
test('checklists keep alternatives together, reject unknown keys and reset on revision',()=>{
  assert.deepEqual(documentItems(p),['재학증명서 또는 등록금 고지서','신청서']);
  const raw={...noteFor(p),stage:'preparing',checks:[0,0,1,-1,2,'2']};
  const saved=restoreNotes({programs:[p,row('other')]},[p.id],{example:raw,other:raw,foreign:raw});
  assert.deepEqual(Object.keys(saved),['example']);
  assert.deepEqual(saved.example.checks,[0,1]);
  const next=noteFor({...p,checkedAt:'2026-12-02'},raw);
  assert.equal(next.stage,'preparing');
  assert.equal(next.changed,true);
  assert.deepEqual(next.checks,[]);
  assert.equal(noteFor(p,{stage:'approved'}).stage,'saved');
  assert.equal(calendar(agenda([p],{}, {example:next},now),now),null);
});
test('KST midnight and alarm cutoff are independent of the browser timezone',()=>{
  const at=new Date('2026-12-08T14:59:59.999Z');
  const single=calendar(agenda([p],{},{},at),at);
  assert.match(single,/DTSTART;VALUE=DATE:20261208\r\nDTEND;VALUE=DATE:20261209/);
  assert.doesNotMatch(single,/VALARM/);
  const later=new Date(+at+1);
  assert.equal(calendar(agenda([p],{},{},later),later),null);
  const sample=calendar(agenda([p],{},{},now),now);
  assert.equal(sample.match(/BEGIN:VALARM/g).length,2);
  assert.match(sample,/TRIGGER;VALUE=DATE-TIME:20261205T000000Z/);
  const noon=calendar(agenda([row('timed',{deadline:'2026-12-31T16:00:00Z'})],{},{},now),now);
  assert.match(noon,/DTSTART;VALUE=DATE:20270101/);
  assert.equal(noon.match(/BEGIN:VALARM/g).length,3);
});
test('calendar folds Korean text, escapes injected properties and omits private records',()=>{
  const title='장학금'.repeat(20)+',;\\\r\nBEGIN:VEVENT';
  const file=calendar(agenda([{...p,title}],{district:'비공개주소'},{},now),now);
  assert.ok(file.split('\r\n').every(line=>Buffer.byteLength(line)<=75));
  assert.equal(file.match(/^BEGIN:VEVENT$/gm).length,1);
  assert.doesNotMatch(file,/비공개주소|재학증명서|�/);
  assert.ok(file.replaceAll('\r\n ','').includes('\\,\\;\\\\\\nBEGIN:VEVENT'));
});
test('release forecast uses inclusive KST dates and distinguishes unknown dates',()=>{
  const report=releaseHealth({programs:[p,row('undated',{deadline:null})]},now);
  assert.equal(report.counts.open,1);
  assert.equal(report.counts.unverified,1);
  assert.equal(report.counts.closing,1);
  assert.deepEqual(report.after,[{day:'2026-12-09',open:0}]);
  assert.equal(releaseHealth({programs:[p]},new Date('2027-01-03')).counts.stale,1);
});

const release=readJson('demo/release.json');
const approvals=readJson('demo/approvals.json');
const catalog=publicCatalog(release,approvals);
test('notice feed deduplicates, separates new and changed facts, and does not repeat acknowledged events',()=>{
  const item=catalog.programs.find(p=>p.title==='SOS 장학금');
  const local={...catalog,programs:[item]};
  const terms=restoreNoticeWatches([{term:'장 학',seen:{}},{term:'영천',seen:{}},{term:'<invalid>',seen:{}}]);
  assert.equal(Object.keys(terms).length,2);
  assert.equal(noticeTerm('  '),'');
  const feed=noticeFeed(local,terms,now);
  assert.equal(feed.items.length,1);
  assert.equal(feed.items[0].change,'새 공고');
  const saved=restoreNoticeWatches(feed.snapshot);
  assert.equal(noticeFeed(local,saved,now).count,0);
  const revision=structuredClone(local);
  revision.programs[0].checkedAt='2026-12-16';
  assert.equal(noticeFeed(revision,saved,now).count,0);
  revision.programs[0].welfare.factVersion='1'.repeat(64);
  const next=noticeFeed(revision,saved,now);
  assert.equal(next.items[0].change,'내용 변경');
  assert.equal(noticeFeed(revision,next.snapshot,now).count,0);
  const close=new Date('2027-01-01T00:00:00+09:00');
  const closed=noticeFeed(local,saved,close);
  assert.equal(closed.items[0].change,'자료상 마감');
  assert.equal(noticeFeed(local,closed.snapshot,close).items.length,0);
});

function fixture(){
  const data=release.records.map((r,i)=>({code:r.sourceId,sourceHash:r.sourceHash,number:i+1,
    source:r.rights.url,rights:r.rights,fields:{...r.fields},programId:r.id,collectedAt:r.collectedAt,needsRedaction:false}));
  const compare=()=>{
    const run=Object.fromEntries(Object.keys(sources).map(code=>{
      const rows=data.filter(c=>c.code===code);
      return [code,{status:'success',candidates:rows.length,collectedAt:rows[0].collectedAt,hash:rows[0].sourceHash}];
    }));
    return compareCollection(release,run,data,'2026-12-20');
  };
  return {data,compare};
}
test('an exact one-to-one match reuses the approved ID, without changing either input',()=>{
  const {data,compare}=fixture();
  data[0].programId='welfare-abcdef1234567890';
  const report=compare();
  assert.equal(report.next[0].idChanged,true);
  const selected=retainPublicIds(report,data);
  assert.equal(selected[0].programId,catalog.programs[0].id);
  assert.notEqual(data[0].programId,selected[0].programId);
  assert.deepEqual(publicCatalog(release,approvals),catalog);
});
test('different dates, ambiguous rows, missed rows and redactions never auto-match',()=>{
  const {data,compare}=fixture();
  data[0].fields.benefit='검토 필요';
  data.push({...data[1],number:9999,programId:'welfare-1111111111111111'});
  data[2].needsRedaction=true;
  data.splice(3,1);
  const result=compare();
  assert.deepEqual(result.next.slice(0,4).map(c=>c.state),['review','ambiguous','blocked','missing']);
  assert.deepEqual(result.next[0].changed,['benefit']);
});
test('untrusted source metadata, duplicate IDs and inverted periods fail closed',()=>{
  const {data,compare}=fixture();
  data[0].source='https://example.invalid/';
  assert.throws(compare,/출처/);
  data[0].source=data[0].rights.url;
  data[0].programId=data[1].programId;
  assert.throws(compare,/식별자/);
  assert.throws(()=>validateFacts({...data[0].fields,opensAt:'2026-12-03',deadline:'2026-12-01',
    period:'2026-12-03 ~ 2026-12-01'}),/dates/);
});

test('new rounds of the same program remain visible without taking the approved ID',()=>{
  const {data,compare}=fixture();
  const fields={...data[0].fields,opensAt:'2027-01-10',deadline:'2027-02-20',period:'2027-01-10 ~ 2027-02-20'};
  data.push({...data[0],number:9999,programId:'welfare-1111111111111111',fields});
  const result=compare();
  assert.equal(result.next[0].state,'unchanged');
  assert.deepEqual(result.additional,[{source:data[0].code,row:9999,state:'possible-round'}]);
  data.at(-1).number=data[0].number;
  assert.throws(compare,/식별자/);
});

test('removed programs preserve only display titles and personal stages',()=>{
  const item=catalog.programs[0];
  const state={saved:[item.id],notes:{[item.id]:{stage:'applied',checks:[1]}}};
  const raw={...state,snapshots:snapshots(catalog,state)};
  raw.snapshots[item.id].apply='https://example.invalid';
  assert.deepEqual(pastApplications(catalog,raw),{});
  const archive=pastApplications({programs:[]},raw);
  assert.deepEqual(archive,{[item.id]:{title:item.title,stage:'applied'}});
  assert.deepEqual(pastApplications(catalog,{archive}),archive);
  assert.deepEqual(pastApplications(catalog,{archive:{malformed:archive[item.id]}}),{});
});

test('academic and calendar years expire without becoming application deadlines',()=>{
  const when=new Date('2026-12-20T12:00:00+09:00');
  const reference=catalog.programs.filter(p=>p.welfare.periodKind==='reference');
  assert.equal(reference.length,5);
  const rows=agenda(reference,{},{},when);
  assert.ok(rows.every(r=>!r.urgent && !r.scheduled && r.date===null &&
    r.availability==='unverified' && r.deadline.days===null && !r.stale));
  assert.equal(calendar(rows,when),null);
  const camp=catalog.programs.find(p=>p.title==='대학생 재능봉사 캠프');
  const localDates=agenda([camp],{},{},when);
  assert.equal(localDates[0].availability,'unverified');
  assert.equal(localDates[0].deadline.days,null);
  assert.match(localDates[0].todo,/소속 대학/);
  assert.equal(calendar(localDates,when),null);
  assert.equal(releaseHealth(catalog,when).counts.open,5);
  assert.equal(releaseHealth(catalog,when).counts.closing,5);
  assert.ok(agenda(reference,{},{},new Date('2027-03-01T00:00:00+09:00')).every(r=>r.availability==='closed'));
});
test('a day-30 reminder cannot be exported after the KST freshness boundary',()=>{
  const item=row('fresh',{checkedAt:'2026-11-01'});
  const end=new Date('2026-12-01T23:59:59.999+09:00');
  const next=new Date(+end+1);
  const before=agenda([item],{},{},end);
  const [after]=agenda([item],{},{},next);
  assert.ok(before[0].urgent && before[0].scheduled);
  assert.ok(after.stale && !after.scheduled && !after.urgent);
  assert.equal(calendar(before,next),null);
  assert.equal(releaseHealth({programs:[item]},next).counts.closing,0);
});
test('guidance is not a task and conditional evidence need not block the next action',()=>{
  const item=row('docs',{documents:['○ 신청서 ○ ※ 자세한 사항은 홈페이지 참고 ○ 대리인 신청 시 위임장 ○ 학생증 또는 재학증명서 ○ 해당 없음']});
  const raw={...noteFor(item),stage:'preparing',checks:[0,1,3,4]};
  const [entry]=agenda([item],{},{docs:raw},now);
  assert.deepEqual(entry.documents.map(documentKind),['document','notice','conditional','choice','none']);
  assert.equal(entry.documentCount,3);
  assert.deepEqual(entry.note.checks,[0,3]);
  assert.doesNotMatch(entry.todo,/아직 확인할 서류/);
  assert.equal(documentKind('등본(기관에서 확인할 수 없는 경우 제출)'),'conditional');
  assert.equal(documentKind('※ 원본 1부와 사본 1부 제출'),'document');
  assert.equal(documentKind('1. 신청서\n2. 대리인인 경우 위임장'),'document');
});
