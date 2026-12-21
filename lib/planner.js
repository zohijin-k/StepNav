// Private application notes do not represent official decisions or completion of a route.
import {applicationPeriod,evaluate,sourceFreshness,todayKST,searchKey} from './engine.js';

// Store only explicitly registered terms and version markers on this device.
export function noticeTerm(text){
  const term=typeof text==='string'?text.trim().normalize('NFKC').replace(/\s+/g,' '):'';
  return /^[가-힣a-z0-9][가-힣a-z0-9 ·-]{1,23}$/i.test(term)&&searchKey(term).length>=2?term:'';
}
export function restoreNoticeWatches(raw){
  const watches={};
  if(!raw||typeof raw!=='object')return watches;
  for(const item of Object.values(raw)){
    const term=noticeTerm(item?.term);
    if(!term||!item.seen||typeof item.seen!=='object')continue;
    const seen=Object.fromEntries(Object.entries(item.seen).filter(([id,stamp])=>
      /^welfare-[a-f0-9]{16}$/.test(id)&&typeof stamp==='string'&&/^[a-f0-9]{64}:(open|upcoming|unverified|closed)$/.test(stamp)));
    watches['term-'+searchKey(term)]={term,seen};
    if(Object.keys(watches).length===8)break;
  }
  return watches;
}
export function noticeFeed(catalog,watches,now=new Date()){
  const items=[],snapshot={};
  const entries=Object.entries(watches||{});
  for(const [key,w] of entries)snapshot[key]={term:w.term,seen:{}};
  for(const p of catalog.programs){
    if(p.retired||!p.welfare?.factVersion)continue;
    const fields=[p.title,p.publisher,catalog.categories.find(c=>c.id===p.category)?.name].map(searchKey);
    const matches=entries.filter(([,w])=>fields.some(field=>field.includes(searchKey(w.term))));
    if(entries.length&&!matches.length)continue;
    const period=applicationPeriod(p,now).state;
    const stamp=p.welfare.factVersion+':'+period;
    for(const [key] of matches)snapshot[key].seen[p.id]=stamp;
    const previous=matches.map(([,w])=>w.seen[p.id]).filter(Boolean);
    const change=!matches.length||(previous.length&&previous.every(v=>v===stamp))?''
      :!previous.length?(period==='closed'?'':'새 공고')
      :period==='closed'?'자료상 마감':period==='open'&&previous.some(v=>v.endsWith(':upcoming'))?'모집 기간 시작'
      :previous.some(v=>v.split(':')[0]!==p.welfare.factVersion)?'내용 변경':'일정 확인';
    if(period!=='closed'||change)items.push({p,period,change});
  }
  const rank=r=>r.change?0:r.period==='open'?1:r.period==='upcoming'?2:3;
  items.sort((a,b)=>rank(a)-rank(b)||(b.p.checkedAt||'').localeCompare(a.p.checkedAt||'')||a.p.title.localeCompare(b.p.title,'ko'));
  return {items,snapshot,count:items.filter(row=>row.change).length};
}

export const stages=[['saved','관심'],['preparing','준비 중'],['applied','신청함'],['result','결과 확인']];

// Keep the source wording and the positions used in previously saved checklists.
export function documentKind(text){
  const compact=text.replace(/\s+/g,'');
  if(/^(?:(?:구비|제출)?서류|해당사항|해당|제출)?(?:없음|불필요|없습니다)[.]?$/.test(compact))return 'none';
  if(/^(?:※)?(?:자세한사항은|별도문의|(?:모집)?공고문?(?:확인|참조|참고)|홈페이지(?:확인|참조|참고))/.test(compact))return 'notice';
  // Do not infer that a whole list is optional from one qualification inside it.
  if(text.trim().includes('\n') || compact.length>100)return 'document';
  if(/해당자|해당시|경우에만|경우제출|해당하는경우|대리인|대리신청|필요시|한하여/.test(compact))return 'conditional';
  if(/또는|혹은|택[일1]|중하나/.test(compact))return 'choice';
  return 'document';
}

export function documentItems(p){
  // Split explicit bullets only. Keep conditions and alternatives together.
  return [...new Set((p.documents??[]).flatMap(s=>s.split(/[○●▪]/u))
    .map(s=>s.trim()).filter(s=>s && s!=='Unknown'))];
}

function checkable(text){
  return !['none','notice'].includes(documentKind(text));
}

export function noteFor(p,raw){
  const revision=p.welfare?.releaseId || p.checkedAt || '';
  const stage=stages.some(([k])=>k===raw?.stage)?raw.stage:'saved';
  const changed=Boolean(raw && (raw.revision!==revision || raw.changed===true));
  const items=documentItems(p);
  const checks=!changed && Array.isArray(raw?.checks)
    ? [...new Set(raw.checks.filter(i=>Number.isInteger(i)&&i>=0&&i<items.length&&checkable(items[i])))] : [];
  return {revision,stage,changed,checks};
}

export function restoreNotes(catalog,saved,raw){
  const ids=new Set(saved);
  return Object.fromEntries(catalog.programs.filter(p=>ids.has(p.id)&&Object.hasOwn(raw??{},p.id))
    .map(p=>[p.id,noteFor(p,raw[p.id])]));
}

export function agenda(programs,profile,notes,now=new Date()){
  return programs.map(program=>{
    const note=noteFor(program,notes?.[program.id]);
    const {availability,eligibility,deadline,conflicts,missing}=evaluate(program,profile,now);
    const submitted=['applied','result'].includes(note.stage);
    const stale=Boolean(program.checkedAt&&sourceFreshness(program.checkedAt,now).stale);
    const date=availability==='unverified'||deadline.days===null ? null
      :program.deadline?.includes('T')?todayKST(new Date(program.deadline)):program.deadline;
    const scheduled=Boolean(date && ['open','upcoming'].includes(availability) && !submitted &&
      eligibility!=='ineligible' && !note.changed && !stale);
    const urgent=scheduled && deadline.days!==null && deadline.days<=7;
    const documents=documentItems(program);
    const documentCount=documents.filter(checkable).length;
    const pendingDocument=documents.some((text,i)=>['document','choice'].includes(documentKind(text)) && !note.checks.includes(i));
    const todo=note.changed?'자료가 바뀌었어요. 조건과 서류를 다시 확인하세요.'
      :note.stage==='result'?'결과 확인을 기록했어요.'
      :submitted?'기관에서 신청 결과를 확인하세요.'
      :availability==='closed'?'다음 모집 공고를 확인하세요.'
      :eligibility==='ineligible'?'입력한 상황과 맞지 않는 조건이 있어요.'
      :program.welfare?.periodKind==='campus'?'소속 대학의 멘토 모집 공고에서 신청 기간을 확인하세요.'
      :program.welfare?.periodKind==='reference'?'연간 자료예요. 실제 접수 기간은 기관 공고에서 확인하세요.'
      :availability==='unverified'||stale?'최신 모집 기간과 조건을 확인하세요.'
      :availability==='upcoming'?'접수 시작 전 준비할 서류를 확인하세요.'
      :note.stage==='preparing'&&pendingDocument?'아직 확인할 서류가 있어요.'
      :eligibility==='unknown'?'공식 공고에서 추가 조건을 확인하세요.'
      :'기관에서 신청 방법을 확인하세요.';
    const priority=note.changed?0:urgent?1:submitted?(note.stage==='result'?5:3)
      :availability==='closed'||eligibility==='ineligible'?4:2;
    return {program,note,availability,conflicts,missing,deadline,date,urgent,scheduled,submitted,stale,todo,documents,documentCount,priority};
  }).sort((a,b)=>a.priority-b.priority || (a.date||'9999').localeCompare(b.date||'9999'));
}

const utc=ms=>new Date(ms).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
const day=ms=>new Date(ms).toISOString().slice(0,10).replaceAll('-','');
const escapeText=s=>s.replaceAll('\\','\\\\').replace(/[\r\n]+/g,'\\n').replace(/[,;]/g,c=>'\\'+c);

// Fold at 75 UTF-8 octets including the continuation space, never within a code point.
function fold(line){
  const encoder=new TextEncoder();
  let out='', bytes=0;
  for(const c of line){
    const n=encoder.encode(c).length;
    if(bytes+n>75){out+='\r\n ';bytes=1;}
    out+=c;
    bytes+=n;
  }
  return out;
}

export function calendar(entries,now=new Date()){
  const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//StepNav//Student Planner//KO','CALSCALE:GREGORIAN'];
  let count=0;
  for(const {program,date,scheduled} of entries){
    if(!scheduled || !date || date<todayKST(now) ||
       !['open','upcoming'].includes(applicationPeriod(program,now).state) ||
       (program.checkedAt && sourceFreshness(program.checkedAt,now).stale))continue;
    const due=Date.parse(date+'T00:00:00Z');
    const title=escapeText(program.title);
    lines.push('BEGIN:VEVENT','UID:'+program.id+'@stepnav.local','DTSTAMP:'+utc(+now),
      'DTSTART;VALUE=DATE:'+day(due),'DTEND;VALUE=DATE:'+day(due+86400000),
      'SUMMARY:[공고 확인] '+title,'TRANSP:TRANSPARENT',
      'DESCRIPTION:자료상 마감일입니다. 실제 접수 기간과 시각은 기관 공고를 확인하세요.');
    // Midnight UTC is 09:00 in Korea. Do not schedule an alarm in the past.
    for(const offset of [7,3,1]){
      const alarm=due-offset*86400000;
      if(alarm<=+now)continue;
      lines.push('BEGIN:VALARM','ACTION:DISPLAY','TRIGGER;VALUE=DATE-TIME:'+utc(alarm),
        'DESCRIPTION:마감 '+offset+'일 전 · '+title,'END:VALARM');
    }
    lines.push('END:VEVENT');
    count++;
  }
  if(!count)return null;
  return [...lines,'END:VCALENDAR'].map(fold).join('\r\n')+'\r\n';
}

// A removed notice can still matter to someone waiting for the result. Keep only a
// display label and personal status. Never import URLs, conditions or application dates.
export function snapshots(catalog,state){
  const ids=new Set(state.saved);
  return Object.fromEntries(catalog.programs.filter(p=>ids.has(p.id)).map(p=>[p.id,{
    title:p.title.slice(0,100),stage:noteFor(p,state.notes?.[p.id]).stage
  }]));
}

export function pastApplications(catalog,raw){
  const current=new Set(catalog.programs.map(p=>p.id));
  const saved=new Set(Array.isArray(raw?.saved)?raw.saved:[]);
  const past={};
  for(const [key,items] of [['archive',raw?.archive],['snapshots',raw?.snapshots]]){
    if(!items||typeof items!=='object'||Array.isArray(items))continue;
    for(const [id,record] of Object.entries(items)){
      if(!/^welfare-[a-f0-9]{16}$/.test(id)||(key==='snapshots'&&(!saved.has(id)||current.has(id))))continue;
      if(typeof record?.title!=='string'||!record.title.trim()||!stages.some(([k])=>k===record.stage))continue;
      past[id]={title:record.title.trim().slice(0,100),stage:record.stage};
    }
  }
  return past;
}
