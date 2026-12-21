const $=sel=>document.querySelector(sel);
const body=$('#body'),message=$('#message'),reload=$('#reload'),save=$('#download');
const num=v=>v.toLocaleString('ko-KR');
const pct=(v,total)=>total?(100*v/total).toFixed(1)+'%':'—';
const when=iso=>iso?new Date(iso).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'medium',hour12:false}):'기록 없음';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const codes=['gov','loc','yth','cen'];
const names={gov:'정부24',loc:'복지로 지역',cen:'복지로 중앙',yth:'온통청년',civil:'민원 CSV',index:'색인',all:'통합 공고'};
const colors={gov:'#346fec',loc:'#10a693',yth:'#8e6be2',cen:'#f0a03a',all:'#233e69'};
const states={ready:'정상 반영',review:'검토 대기',rejected:'반영 거절','rolled-back':'이전 버전 복구',failed:'갱신 실패',stale:'수집일 경과',unavailable:'색인 사용 불가'};
const titles={overview:'공공데이터 처리 현황',changes:'변경 이력과 복구',crawl:'HTML 크롤링 실험',merge:'두 원문을 한 공고로 묶는 과정'};
const labels={period:'신청 기간',conditions:'지원 조건',papers:'제출 서류',method:'신청 방법',link:'공식 링크',contact:'문의처'};
const fields={...labels,dates:'날짜 구간',related:'민원 서류',source:'출처',district:'시군구',province:'시도',target:'대상',age:'연령',owner:'담당 기관',title:'제목',docs:'서류',desk:'접수처',rule:'기준'};
const dot=color=>'<i class="dot" style="color:'+color+'"></i>';
const stat=(k,v)=>'<div class="stat"><span>'+k+'</span><strong>'+v+'</strong></div>';
const heading=(name,extra='')=>'<div class="heading"><h2>'+name+'</h2>'+extra+'</div>';
const badge=v=>'<span class="badge">'+v+'</span>';
const code=v=>'<pre tabindex="0">'+esc(typeof v==='string'?v:JSON.stringify(v,null,2))+'</pre>';
const panel=(title,content,extra='')=>'<section class="card">'+heading(title,extra)+content+'</section>';
const press=(key,v,label,active)=>'<button data-'+key+'="'+v+'" aria-pressed="'+(v===active)+'">'+label+'</button>';
const mode=$('#mode'),stamp=$('#stamp');
let source='all',units='ratio',scenario='deadline',active,sequence=0,snapshot;
const embedded=$('#lab-sample');
const samples=embedded?JSON.parse(embedded.textContent):null;
const real=!samples&&document.documentElement.hasAttribute('data-local');
reload.hidden=!!samples;
async function dataFor(path){
  if(samples)return samples[path==='example'?'stats':path];
  const res=await fetch('/lab-api/'+path,{cache:'no-store',signal:AbortSignal.timeout(20000)});
  if(!res.ok)throw Error();
  return res.json();
}
$('.back').hidden=!real&&!document.documentElement.hasAttribute('data-public');
function ribbon(x,y,w,X,Y,W,color,opacity){
  const m=(x+X)/2;
  return '<path fill="'+color+'" opacity="'+opacity+'" d="M'+x+' '+y+' C'+m+' '+y+' '+m+' '+Y+' '+X+' '+Y+' v'+W+' C'+m+' '+(Y+W)+' '+m+' '+(y+w)+' '+x+' '+(y+w)+'Z"/>';
}
function flow(d){
  let left='',paths='',offset=15;
  for(const [i,key] of codes.entries()){
    const count=d.sources[key].count,height=118*count/d.raw;
    const w=Math.max(2,Math.min(32,1.3*height)),y=(i+.5)*37-w/2;
    paths+=ribbon(0,y,w,50,offset,height,colors[key],(source===key||source==='all') ? .55 : .13);
    paths+='<rect x="0" y="'+y+'" width="1" height="'+w+'" fill="'+colors[key]+'"/>';
    offset+=height;
    left+=press('source',key,dot(colors[key])+names[key]+'<b>'+num(count)+'</b>',source).replace('<button','<button class="source"');
  }
  const shown=118*d.groups.active/d.groups.count;
  paths+=ribbon(50,15,shown,100,7,shown,'#4078e6',.26)+ribbon(50,15+shown,118-shown,100,141-(118-shown),118-shown,'#92a2ba',.47);
  paths+='<rect x="49" y="15" width="2" height="118" rx=".7" fill="#526eac"/><rect x="99" y="7" width="1" height="'+shown+'" fill="#346fec"/>';
  const g=d.groups;
  return '<section class="card">'+heading('수집부터 검색까지','<a class="link" href="#merge">통합 기준 보기 →</a>')+
    '<div class="kpis"><div><small>기관 원문</small><strong>'+num(d.raw)+'</strong></div><div><small>통합 공고</small><strong>'+num(g.count)+'</strong></div><div><small>기본 검색 노출</small><strong>'+num(g.active)+'</strong></div></div>'+
    '<div class="flow"><div>'+left+'</div><svg viewBox="0 0 100 148" preserveAspectRatio="none" aria-hidden="true">'+paths+'</svg><div class="outputs">'+
    '<div><small>'+dot('#346fec')+'기본 노출</small><strong>'+num(g.active)+'</strong></div><div><small>'+dot('#92a2ba')+'마감 제외</small><strong>'+num(g.closed)+'</strong></div></div></div>'+
    '<p class="note">원문은 모두 보존합니다. 같은 사업으로 묶은 공고 '+num(d.pairs)+'건에서 중복 표시 '+num(d.raw-g.count)+'건을 줄였습니다.<br>출처를 선택하면 아래 표에서 해당 기관의 정보를 확인할 수 있습니다.</p></section>';
}
function schedule(g){
  let arcs='',offset=0,legend='';
  for(const [key,label,c] of [['open','기간 내','#285fe1'],['rolling','상시','#0c9c8b'],['future','예정','#916fe1'],['unknown','미확인','#c2cede']]){
    const value=g[key],share=g.active?value/g.active*100:0;
    arcs+='<circle cx="50" cy="50" r="41" pathLength="100" fill="none" stroke-width="12" stroke="'+c+'" stroke-dasharray="'+share+' '+(100-share)+'" stroke-dashoffset="'+(-offset)+'"/>';
    offset+=share;
    legend+='<div>'+dot(c)+label+'<b>'+num(value)+'</b><small>'+pct(value,g.active)+'</small></div>';
  }
  return '<section class="card schedule">'+heading('신청 일정','<small>기본 검색 기준</small>')+
    '<div class="donut"><svg viewBox="0 0 100 100" aria-hidden="true">'+arcs+'</svg><div class="center"><small>일정 확인</small><strong>'+pct(g.active-g.unknown,g.active)+'</strong></div></div>'+
    '<div class="legend">'+legend+'</div><p class="note">예정·상시 포함. 실제 접수 여부는 기관에 확인하세요.</p></section>';
}
function matrix(d){
  const header='<div class="line labels"><span>출처</span>'+Object.values(labels).map(v=>'<span>'+v+'</span>').join('')+'</div>';
  let lines='';
  for(const key of ['all',...codes]){
    const g=key==='all'?d.groups:d.sources[key];
    lines+='<div class="line">'+press('source',key,dot(colors[key])+names[key],source);
    for(const [k,label] of Object.entries(labels)){
      const n=g.coverage[k],ratio=g.active?n/g.active:0;
      const v=units==='ratio'?pct(n,g.active):units==='missing'?num(g.active-n):num(n);
      lines+='<span class="cell" data-p="'+Math.ceil(4*ratio)+'" aria-label="'+names[key]+' '+label+' '+v+'"><small>'+label+'</small>'+v+'</span>';
    }
    lines+='</div>';
  }
  const g=source==='all'?d.groups:d.sources[source];
  const target=source==='all'?'통합 공고':names[source]+' · '+(['gov','yth'].includes(source)?'JSON':'XML')+' 원문';
  const gap=source==='all'?'': '<p class="muted">선택한 출처의 원문 '+num(g.count)+'건 중 마감 '+num(g.closed)+'건을 제외했습니다. 통합 상대 기관이 보완한 정보는 포함하지 않습니다.</p>';
  const detail='<div class="subpanel"><strong>'+target+' '+num(g.active)+'건</strong>　일정 미확인 '+num(g.unknown)+'건 · 별도 신청 없음 '+num(g.auto)+'건 · 민원 CSV 서류 연결 '+num(g.coverage.related)+'건<br>네 가지 신청 정보가 모두 있는 A '+num(g.grades.A)+'건 · B '+num(g.grades.B)+'건 · C '+num(g.grades.C)+'건 · 보류 '+num(g.grades['보류'])+'건'+gap+'</div>';
  return panel('출처별 정보 충실도','<p class="muted">마감 제외 후의 자료입니다. 통합 행은 묶은 뒤의 공고, 각 출처 행은 해당 기관 원문만 계산합니다.</p><div class="matrix">'+header+lines+'</div>'+detail+
    '<details><summary>수치 해석과 등급 기준</summary><p class="muted">색이 진할수록 해당 근거가 있는 비율이 높습니다. 미기재는 추출 기준을 충족하지 않은 항목도 포함합니다. 신청 기간·지원 조건·제출 서류·신청 방법 중 근거가 4개면 A, 2~3개면 B, 0~1개면 C입니다. 원문 충돌과 출처 이상 등은 보류합니다. 자동 지급 공고에도 신청 방법이 없을 수 있습니다. 링크는 허용 주소 형식을 뜻하며 실제 응답은 검사하지 않습니다.</p></details>',
    '<div class="switch">'+press('units','ratio','보유율',units)+press('units','count','보유 건수',units)+press('units','missing','미기재',units)+'</div>');
}
function overview(d){
  return '<div class="grid">'+flow(d)+schedule(d.groups)+'</div>'+matrix(d)+
    '<div class="grid half">'+panel('다음 점검 대상',stat('확정된 일정 없음',num(d.groups.unknown)+'건')+stat('신청 방법 및 접수처 근거 없음',num(d.groups.active-d.groups.coverage.method)+'건')+stat('검토 보류',num(d.groups.grades['보류'])+'건'),'<a class="link" href="#changes">갱신 기록 →</a>')+
    panel('HTML 공고 변경 감지','<p class="muted">가상 게시판의 중복 링크를 구분하고 신청 마감일이 바뀐 공고를 비교합니다. 기관 색인 집계와 별도로 실행합니다.</p><p class="spaced"><a class="link" href="#crawl">크롤링 실험 열기 →</a></p>', '<span class="badge mock">모의 사이트</span>')+'</div>';
}
function changes(d){
  const attempts=codes.map(key=>{
    const runs=d.runs.filter(r=>r.mode===(d.example?'demo':'api')&&r.attempts[key]!==null);
    const count=runs.filter(r=>r.attempts[key]).length;
    return stat(names[key],runs.length?num(count)+' / '+num(runs.length)+'회 · '+pct(count,runs.length):'미측정');
  }).join('');
  const pulse={watch:'수집기 작동 중',due:'예약 신호 확인',unknown:'신호 없음',late:'신호 지연',example:'모의 실행'};
  const status=stat('현재 상태',states[d.state])+stat('자동 갱신',pulse[d.scheduler]||'확인 불가')+
    stat(d.example?'모의 실행 시각':'마지막 성공',when(d.lastSuccess))+(d.example?'':stat('다음 시도',when(d.retryAt)))+stat('보관된 백업 파일',num(d.backups)+'개');
  function comparison(values){
    return codes.map(key=>{
      const v=values[key];
      const list=Object.entries(v.fields).map(([k,n])=>fields[k]+' '+num(n)).join(' · ');
      return stat(names[key],'신규 '+num(v.added)+' · 변경 '+num(v.changed)+' · 누락 '+num(v.missing))+(list?'<p class="muted">'+list+'</p>':'');
    }).join('');
  }
  const summaries=d.history.map((h,i)=>'<details '+(!i?'open':'')+'><summary>'+when(h.at)+(h.current?' · 현재 버전':'')+(h.rollback?' · 복구':'')+'</summary>'+comparison(h.changes)+'</details>').join('');
  const modes={api:'API 수집',snapshot:'저장본 재처리',rollback:'복구',approval:'검토 승인',local:'로컬 처리',demo:'모의 처리'};
  const runs=d.runs.map(r=>stat(when(r.at),[modes[r.mode],names[r.source],states[r.state],r.elapsedMs!==null?(r.elapsedMs/1000).toFixed(1)+'초':''].filter(Boolean).join(' · '))).join('');
  const explanation=d.example?panel('복구 실험','<p class="muted">복지로 중앙 모의 응답의 전체 건수와 실제 항목 수가 달라 수집을 중단했습니다. 이후 가상 청년 공고 3건 중 1건을 누락시켜 교체를 보류하고, 거절 후 서류가 바뀐 정상본을 반영했습니다. 두 백업을 차례로 복원한 결과는 아래 처리 기록에서 확인할 수 있습니다.</p>'):'';
  return explanation+'<div class="grid half">'+panel('자료 상태',status)+panel(d.example?'모의 응답 처리 성공률':'출처별 수집 성공률',attempts+
    (d.example?'<p class="note">가상 JSON·XML의 항목 수 검사와 정규화 결과입니다. 부분 응답 이후 실행하지 않은 출처는 해당 회차에서 제외했습니다.</p>':'<p class="note">최근 50개 처리 기록 중 실제 API를 호출한 회차만 집계합니다. 출처별 수신과 정규화가 끝나면 성공입니다. 호출 전 중단과 모의 실행은 제외합니다.</p>'))+'</div>'+
    (d.pending?panel('반영 전 검토 대상',comparison(d.pending)):'')+
    panel('버전별 원문 변화','<p class="muted">직전 버전과 비교한 항목 수입니다. 누락은 마감을 의미하지 않습니다. 같은 원문에서 여러 필드가 바뀔 수 있습니다.</p>'+(summaries||'<p class="spaced">비교할 이전 버전이 없습니다.</p>'))+
    panel('최근 처리 기록',runs||'<p>기록이 없습니다.</p>','<small>최신순 · 최대 50건</small>');
}
function merge(d){
  const t=d.trace;
  return '<div class="grid half">'+panel('01　기관마다 다른 입력','<p class="muted">정부24 형식 · JSON</p>'+code(t.gov)+'<p class="spaced">복지로 지역 형식 · XML</p>'+code(t.loc))+
    panel('02　공통 필드로 정규화','<p class="muted">서로 다른 제목과 기관 필드명을 통일합니다. 한쪽에 없는 값을 다른 기관 원문에 복사하지 않습니다.</p>'+code(t.group.map(({id,title,owner,dates})=>({id,title,owner,dates}))))+'</div>'+
    '<div class="grid half">'+panel('03　민원 CSV 연결','<p class="muted">제출 서류에서 주민등록등본을 찾으면 분류번호로 발급 방법을 연결합니다. 필수 제출 여부는 공고를 따릅니다.</p>'+code({docs:t.group[0].docs,related:t.group[0].related}))+
    panel('04　검색 결과 통합','<div class="trace"><span><b>'+t.group.length+'</b>원문</span><i>→</i><span><b>1</b>검색 결과</span></div><h3>'+esc(t.group[0].title)+'</h3><p class="muted">제목과 기관이 일치하는 일대일 후보입니다. 기간·지역·연령이 충돌하거나 같은 출처에 후보가 여러 개면 각각 유지합니다.</p>')+'</div>';
}
const scenarios={deadline:'마감일 연장',unknown:'일정 미정',denied:'수집 금지',outage:'서버 오류'};
function crawl(d){
  const selector='<div class="modes">'+Object.entries(scenarios).map(([k,v])=>press('scenario',k,v,scenario)).join('')+'</div>';
  const result=d.block==='robots'?'robots.txt가 상세 경로를 차단해 본문을 요청하지 않았습니다.':d.block==='503'?'HTTP 503 응답으로 해당 호스트의 수집을 중단했습니다. 기존 공고의 삭제로 처리하지 않습니다.':
    d.deltas?'마감일이 변경되어 검토가 필요합니다.':'접수 기간이 ‘추후 공지’라서 마감일을 확정하지 않았습니다.';
  const log=panel('목록에서 상세 공고까지','<div class="trace"><span><b>'+d.links+'</b>첫 목록 링크</span><i>→</i><span><b>'+d.distinct+'</b>고유 게시물</span><i>→</i><span><b>'+d.detailRequests+'</b>상세 요청</span></div><p class="muted">게시물 ID로 중복 주소를 구분합니다. '+(d.scenario==='unknown'?'두 번째 목록에서 새 공고 한 건을 확인했습니다.':'비교 대상 한 건만 선택했습니다.')+' robots.txt를 포함해 모의 요청 '+d.requests+'회</p><div class="subpanel">'+result+'</div>','<small>로컬 파일로 응답 재현</small>');
  if(d.block)return selector+log;
  const row=d.after.fields;
  const normalized=['title','target','department','eligibility','period','opensAt','deadline','documents'].map((key,i)=>
    stat(['제도명','대상','부서','자격','기간 원문','시작일','마감일','서류'][i],row[key]==='Unknown'?'미확인':esc(row[key]))).join('');
  const change=d.deltas?panel('변경된 필드',Object.entries(d.deltas).map(([k,v])=>'<div class="changed"><b>'+({deadline:'마감일',period:'기간 원문'})[k]+'</b>　'+esc(v.before)+' → <strong>'+esc(v.after)+'</strong></div>').join('')):'';
  return selector+log+change+'<div class="grid half">'+panel('HTML 입력','<p class="muted">본문에서 추출한 표와 문단</p>'+code(d.after.html)+(d.before?'<details><summary>변경 전 HTML</summary>'+code(d.before.html)+'</details>':''))+
    panel('정규화 결과',normalized+'<details><summary>원문 항목과의 대응</summary>'+code(d.after.labels)+'</details>')+'</div>';
}

function draw(d){
  if(active==='crawl')body.innerHTML=crawl(d);
  else if(active==='merge')body.innerHTML=merge(d);
  else if(active==='changes')body.innerHTML=changes(d);
  else if(!d.groups)body.innerHTML=panel('색인을 읽을 수 없습니다.','<p>갱신 기록을 확인하거나 모의 자료로 처리 과정을 살펴보세요.</p><a class="link" href="#changes">변경 이력</a> · <a class="link" href="#merge">정제 과정</a>');
  else body.innerHTML=overview(d);
}
async function load(){
  const seq=++sequence;
  const route=location.hash.slice(1);
  active=Object.hasOwn(titles,route)?route:'overview';
  const mock=!real||['crawl','merge'].includes(active);
  document.querySelectorAll('nav a').forEach(a=>{
    if(a.hash==='#'+active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
  });
  $('h1').textContent=titles[active];
  document.title=titles[active]+' · StepNav 데이터랩';
  mode.className=mock?'mock':'';
  mode.textContent=mock?'모의 데이터':'로컬 색인';
  stamp.textContent=samples?'오프라인 분석 결과 재생':mock?'외부 호출 없이 재현':'읽기 전용';
  message.textContent='';
  message.className='';
  const path=active==='crawl'?'crawl/'+scenario:active==='merge'?'example':'stats';
  const same=snapshot?.path===path&&snapshot?.active===active;
  if(!same)body.innerHTML='<p>자료를 불러오고 있습니다.</p>';
  body.setAttribute('aria-busy','true');
  save.disabled=reload.disabled=true;
  save.hidden=!['overview','changes'].includes(active);
  try{
    const d=await dataFor(path);
    if(seq!==sequence)return;
    if(d.example!==mock)throw Error();
    if(!mock){
      stamp.textContent=d.asOf?d.asOf+' 기준 · '+states[d.state]:'자료 확인 필요';
      if(d.state!=='ready')message.textContent='현재 상태 · '+states[d.state]+'　표시된 수치는 보관된 색인 기준이며 새 추천은 중단됩니다.';
    }
    snapshot={path,d,active};
    draw(d);
    save.disabled=!d.groups;
  }catch{
    if(seq!==sequence)return;
    message.textContent='자료 연결에 실패했습니다. '+(same?'기존 집계를 표시합니다. ':'')+'새로고침으로 다시 시도하세요.';
    if(!same){
      body.replaceChildren();
      snapshot=null;
    }
  }finally{
    if(seq===sequence){body.setAttribute('aria-busy','false');reload.disabled=false;}
  }
}
body.addEventListener('click',e=>{
  const btn=e.target.closest('button');
  if(!btn)return;
  const {source:key,units:type,scenario:next}=btn.dataset;
  if(next){scenario=next;load().then(()=>body.querySelector('[data-scenario][aria-pressed=true]')?.focus({preventScroll:true}));return;}
  if(!snapshot||active!=='overview')return;
  if(type)units=type;
  if(key)source=source===key?'all':key;
  const pos=[...body.querySelectorAll('button')].indexOf(btn);
  draw(snapshot.d);
  body.querySelectorAll('button')[pos]?.focus({preventScroll:true});
});
reload.onclick=load;
save.onclick=()=>{
  const {trace,...data}=snapshot.d;
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  a.download='stepnav-'+(data.example?'example':'metrics')+'-'+data.day+'.json';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),3000);
};
window.addEventListener('hashchange',()=>{window.scrollTo(0,0);load();});
load();
