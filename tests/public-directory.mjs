import test from 'node:test';
import assert from 'node:assert/strict';
import {search,groupTopics,destinationOptions} from '../scripts/directory-search.mjs';

const policy={id:'loc-a',title:'청년 취업 생활비',owner:'충청남도 보령시',province:'충청남도',district:'보령시'};
const today='2026-12-20';
test('directory matches location and title without classifying residence as eligibility',()=>{
  const other={...policy,id:'loc-b',province:'서울특별시',owner:'서울특별시',district:''};
  const options={province:'충청남도', district:'보령시'};
  const results=search([other,policy],'생활비',options,today);
  assert.deepEqual(results.map(r=>r.id),['loc-a','loc-b']);
  assert.deepEqual(results[1].notes,['다른 지역 기관']);
  assert.deepEqual(results.map(r=>r.recommendable),[true,false]);
  assert.equal(search([other,policy],'보령 생활비',options,today).length,1);
  assert.equal(search([policy],'?!',{},today).length,0);
});
test('directory preserves unknowns, compares known age limits inclusively and lowers conflicts',()=>{
  const rows=[{...policy,age:[19,34],id:'yth-x'},policy];
  for(const age of [19,34])assert.ok(search(rows,'생활비',{age},today).some(r=>r.notes.join().includes('범위 안')));
  assert.equal(search(rows,'생활비',{age:35},today)[1].id,'yth-x');
  assert.equal(search(rows,'생활비',{age:35},today)[1].recommendable,false);
  assert.ok(search(rows,'생활비',{},today).every(r=>!r.notes.join().includes('범위')));
});
test('directory keeps the last application day and hides clearly ended calls by default',()=>{
  const rows=[{...policy,dates:['2026-12-01',today]}];
  assert.equal(search(rows,'생활비',{},today).length,1);
  assert.equal(search(rows,'생활비',{},'2026-12-21').length,0);
  assert.equal(search(rows,'생활비',{},'2026-12-21',true).length,1);
  assert.equal(search(rows,'생활비',{},'2026-12-21',true)[0].recommendable,false);
});

test('topic markers group each result once and omit empty categories',()=>{
  const rows=['청년 취업 생활비','서울형 입원생활비','학자금 대출','주거비','생계지원금'].map(title=>({title}));
  const groups=groupTopics(rows);
  assert.deepEqual(groups.map(g=>g.name),['생활·경제','건강·돌봄','일자리·창업','교육·장학','주거·교통']);
  assert.deepEqual(new Set(groups.flatMap(g=>g.items)),new Set(rows));
  assert.deepEqual(groupTopics([]),[]);
});

test('overview groups cover the whole directory once, respecting the deadline',()=>{
  const rows=['대학생 장학금','청년 창업','의료비','전세','전시회 문화 체험','소득 지원'].map((title,i)=>({id:String(i),title}));
  rows.push({...rows[0],id:'past',dates:['2026-05-01','2026-05-02']});
  const all=search(rows,'',{},today,false,true);
  const groups=groupTopics(all);
  assert.equal(groups.length,6);
  assert.equal(groups.reduce((total,g)=>total+g.items.length,0),6);
  assert.ok(groups.every(g=>g.items.length===1));
  assert.equal(search(rows,'',{},today).length,0);
});

import {openDirectory} from '../scripts/directory-index.mjs';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,renameSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {todayKST} from '../lib/engine.js';

test('aliases and life situation improve ranking without certifying or hiding candidates',()=>{
  const local={id:'loc-A',title:'청년 면접정장',province:'전북특별자치도',district:'전주시',owner:'전북특별자치도 전주시'};
  const options={province:'전라북도',district:'전주',employment:'unemployed'};
  assert.equal(search([local],'전북 면접옷',options,today)[0].notes[0],'거주 지역 기관');
  const job={...local,id:'yth-x',title:'구직자 면접정장'};
  const other={...local,id:'loc-B',district:'전주시외'};
  assert.deepEqual(search([local,job,other],'면접',options,today).map(r=>r.id),['loc-A','yth-x','loc-B']);
  assert.deepEqual(search([local,job,other],'면접',{...options,jobSeeking:true},today).map(r=>r.id),['yth-x','loc-A','loc-B']);
  const unemployed={...local,title:'미취업자 지원'};
  const note=(row,profile)=>search([row],'',profile,today,false,true)[0].notes;
  assert.deepEqual(note(job,{employment:'unemployed'}),[]);
  assert.deepEqual(note(unemployed,{employment:'unemployed'}),['취업 상태 관련 제목']);
  assert.deepEqual(note(unemployed,{jobSeeking:true}),[]);
  assert.deepEqual(note(job,{employment:'employed',jobSeeking:true}),['취업 준비 관련 제목']);
  assert.deepEqual(note({...local,title:'미취업자 구직 지원'},{employment:'employed',jobSeeking:true}),[]);
  assert.equal(search([local],'면접',{...options,district:'전주시 완산구'},today)[0].notes[0],'거주 지역 기관');
});
test('hot swap isolates each version and retains last complete index after a malformed update',t=>{
  const root=mkdtempSync(join(tmpdir(),'stepnav-swap-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  function put(data){
    writeFileSync(join(root,'tmp'),JSON.stringify(data));
    renameSync(join(root,'tmp'),join(root,'directory.json'));
  }
  const groups=['gov','loc','cen','yth'].map(code=>[{id:code+'-A',title:'면접',docs:'등본'}]);
  const asOf=todayKST();
  put({groups,asOf});
  const service=openDirectory(root);
  const get=(id,v)=>JSON.parse(service(id,v)[1]);
  const first=get('index').version;
  mkdirSync(join(root,'directory-store'));
  writeFileSync(join(root,'directory-store','backup-'+first+'.json'),JSON.stringify({groups,asOf}));
  const before=get('loc-A',first);
  groups[1][0].docs='증명서';
  put({groups,asOf});
  const next=get('version').version;
  assert.equal(service('loc-A',first)[0],409);
  const after=get('loc-A',next);
  assert.deepEqual(Object.keys(after.steps).filter(k=>after.steps[k]!==before.steps[k]),['papers']);
  put({groups:[],asOf});
  assert.equal(service('health')[0],503);
  const restarted=openDirectory(root);
  assert.equal(restarted('health')[0],503);
  assert.equal(JSON.parse(restarted('index')[1]).version,first);
  const degraded=get('loc-A',next);
  assert.deepEqual(degraded.group,after.group);
  assert.deepEqual(degraded.steps,after.steps);
  assert.equal(degraded.quality.grade,'보류');
  assert.ok(degraded.quality.reasons.includes('수집 상태 확인 필요'));
  put({groups,asOf});
  assert.equal(service('health')[0],200);
});

import {assess} from '../scripts/directory-quality.mjs';
test('quality reflects evidence, missing fields, explicit exemptions and holds',()=>{
  const full={...policy,id:'gov-1',source:'정부24',target:'구직자',period:'상시 신청',docs:'구비서류 없음',method:'주민센터 방문'};
  const grade=(override,state)=>assess([{...full,...override}],today,state);
  assert.equal(grade({}).grade,'A');
  assert.ok(grade({}).noDocs);
  assert.equal(grade({docs:'대리인만 서류 없음'}).noDocs,false);
  for(const docs of [null,'-','공고문 참조','문의']){
    assert.deepEqual(grade({docs}).missing,['papers']);
    assert.equal(grade({docs}).grade,'B');
  }
  assert.equal(grade({method:'방문'}).grade,'B');
  assert.equal(grade({method:'기타',link:'https://a.go.kr/'}).grade,'B');
  assert.equal(grade({docs:null,target:null,period:'예산 소진 시'}).grade,'C');
  for(const override of [{source:''},{link:'https://evil.com'},{period:'2024년 중'},{dates:['2026-02-30',today]}])
    assert.equal(grade(override).grade,'보류');
  assert.equal(grade({id:'loc-1',link:'https://www.bokjiro.go.kr/detail?wlfareInfoId=12'}).grade,'보류');
  assert.equal(grade({},'failed').grade,'보류');
  assert.equal(grade({},'stale').grade,'보류');
  assert.equal(assess([full,{...full,docs:'등본'}],today).grade,'보류');
});

test('spacing and equivalent nouns preserve locality, round IDs and unrelated constraints',()=>{
  const rows=['면접 정장 1차','면접의상 2차','면접옷 1차','면접 교육','옷 수선'].map((title,i)=>({
    id:'loc-'+i,title,owner:'전주시'
  }));
  rows.push({id:'loc-5',title:'면접정장',owner:'군산시'});
  for(const q of ['전주 면접 옷','전주면접옷','전주 면 접 정 장','전주 면접복장','전주 면접 의상'])
    assert.deepEqual(search(rows,q,{},today).map(r=>r.id).sort(),['loc-0','loc-1','loc-2']);
  assert.equal(search(rows,'전주 면접 옷 2차',{},today).length,1);
  assert.equal(search([{...policy,title:'월세 지원'}],'임 차료',{},today).length,1);
});

import {alternatives} from '../scripts/directory-search.mjs';
test('alternative calls require matching purpose, local evidence and a usable current reference',()=>{
  const source={...policy,title:'청년 월세'};
  const similar={...source,id:'gov-A',grade:'B',title:'임차료 지원'};
  const rows=[similar,{...similar,id:'other',owner:'서울시',district:''},
    {...similar,id:'expired',dates:['2025-01-01','2025-01-02']},
    {...similar,id:'weak',grade:'C'},{...similar,id:'unrelated',title:'주택 수리'},
    {...similar,id:'linked'}];
  assert.deepEqual(alternatives(rows,source,['linked'],{},today).map(r=>r.id),['gov-A']);
});

test('scheduler heartbeat staleness degrades health without swapping the index',t=>{
  const root=mkdtempSync(join(tmpdir(),'stepnav-pulse-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const groups=['gov','loc','cen','yth'].map(code=>[{id:code+'-1',title:'예시',owner:'기관',source:code}]);
  writeFileSync(join(root,'directory.json'),JSON.stringify({groups,asOf:todayKST()}));
  const dir=join(root,'directory-store');
  mkdirSync(dir);
  const read=openDirectory(root);
  const health=()=>JSON.parse(read('health')[1]);
  const {version}=health();
  assert.equal(health().scheduler,'unknown');
  const pulse=at=>writeFileSync(join(dir,'heartbeat.json'),JSON.stringify({mode:'due',at}));
  pulse('2020-01-01T00:00:00Z');
  assert.equal(read('health')[0],503);
  assert.equal(health().scheduler,'late');
  assert.equal(JSON.parse(read('gov-1',version)[1]).quality.grade,'보류');
  pulse(new Date().toISOString());
  assert.equal(health().scheduler,'due');
  assert.equal(health().version,version);
  assert.equal(read('health')[0],200);
});

test('destination choices use active topics and find the advertised results, including aliases',()=>{
  const rows=['생계지원','아동 돌봄','면접옷 대여','문화 체험','장학금','교통비','전세 대출'].map((title,i)=>({id:String(i),title}));
  rows.at(-1).dates=['2025-01-01','2025-03-01'];
  const groups=groupTopics(search(rows,'',{},today,false,true));
  assert.equal(groups.length,6);
  assert.ok(destinationOptions(groups.find(g=>g.id==='learning')).includes('면접 정장'));
  assert.deepEqual(destinationOptions(groups.find(g=>g.id==='campus')),['교통비']);
  for(const group of groups){
    const options=destinationOptions(group);
    assert.ok(options.length);
    for(const term of options)assert.ok(search(group.items,term,{},today).length,term);
  }
});

test('leisure suggestions use target text, region and enrollment, including exclusions and age bounds',t=>{
  const root=mkdtempSync(join(tmpdir(),'stepnav-audience-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const rows=[
    ['gov-1','노인맞춤형 운동처방서비스 관리사','노인복지관 이용 노인'],
    ['gov-2','다문화가족 정착지원','다문화가족'],
    ['gov-3','영화 관람권','만 65세 이상 어르신'],
    ['cen-4','공연 초대','대학생, 일반인'],
    ['yth-5','문화 체험','만 19세~24세 청년 (재학생 및 휴학생 신청 불가)'],
    ['loc-6','여가 체험','만 5~만 18세'],
    ['yth-7','예술 체험','대학생','서울특별시 문화본부 문화정책과'],
    ['gov-8','체육시설 할인','대학생','도시시설관리공단']
  ].map(([id,title,target,owner])=>[{id,title,target,source:'모의기관',period:'상시 신청',method:'센터 방문 접수',
    owner:owner||'전북특별자치도 전주시'}]);
  const day=todayKST();
  writeFileSync(join(root,'directory.json'),JSON.stringify({asOf:day,groups:rows}));
  const index=JSON.parse(openDirectory(root)('index')[1]).rows;
  assert.ok(index.every(row=>!row.target));
  const profile={age:23,province:'전북특별자치도',district:'전주시',enrollment:'enrolled'};
  const leisure=p=>groupTopics(search(index,'',p,day,false,true)).find(g=>g.id==='activity').items;
  const items=leisure(profile);
  assert.ok(!items.some(r=>['gov-1','gov-2'].includes(r.id)));
  assert.deepEqual(items.filter(r=>r.featured).map(r=>r.id),['cen-4']);
  assert.equal(leisure({...profile,enrollment:'leave'}).find(r=>r.id==='yth-5').featured,false);
  assert.equal(leisure({...profile,age:65,enrollment:''}).find(r=>r.id==='gov-3').featured,true);
  assert.equal(search(index,'영화',profile,day)[0].featured,false);
  assert.equal(search(index,'노인맞춤형',profile,day)[0].recommendable,false);
  assert.equal(assess([{...rows[0][0],link:'https://www.data.go.kr/data/123/fileData.do'}],day).grade,'보류');
});

test('destination choices check the program name and free search still covers agencies',()=>{
  const rows=['예술단 운영','체육시설 이용','공공연구인력 파견','공연 관람','다문화가족 정착지원'].map((title,i)=>({
    id:String(i),title,owner:'문화체육관광부'
  }));
  const menu=q=>search(rows,q,{},today,false,false,'activity').map(r=>r.title);
  assert.deepEqual(menu('체육'),['체육시설 이용']);
  assert.deepEqual(menu('공연'),['공연 관람']);
  assert.deepEqual(menu('문화'),[]);
  assert.equal(search(rows,'문화체육관광부',{},today).length,5);
});

test('multi-select matches the union once, respects aliases, exclusions and dates',()=>{
  const rows=['취업 면접 정장','면접 의상','구직 지원','무관한 사업','면접복 대여'].map((title,i)=>({
    id:String(i),title,owner:'취업 센터',dates:i===4?['','2026-01-01']:[]
  }));
  const find=q=>search(rows,q,{},today,false,false,'learning');
  const combined=find(['취업','면접 정장']);
  assert.deepEqual(combined.map(r=>r.id).sort(),['0','1','2']);
  assert.deepEqual(find(['면접 정장','취업']),combined);
  assert.deepEqual(find(['취업']),find('취업'));
  assert.deepEqual(find([]),[]);
  assert.deepEqual(find(['대출','취업']),[]);
  const arts=['다문화가족 지원','공공연구','공연 관람','문화 공연'].map((title,i)=>({id:String(i),title}));
  assert.deepEqual(search(arts,['문화','공연'],{},today,false,false,'activity').map(r=>r.id).sort(),['2','3']);
});

import {shortlist,planNotices,deadlineInfo,watchKey,restoreWatches,watchResults} from '../scripts/directory-search.mjs';
import {mergeTabRecords} from '../lib/navigation.js';

test('intern recommendations explain local age overlap and distinguish semester requirements from proof',()=>{
  const me={province:'전북특별자치도',district:'전주시',age:23,enrollment:'enrolled',employment:'unemployed'};
  const local={id:'yth-1',title:'전북 청년 직무인턴 운영',grade:'A',rolling:true,ready:true,age:[18,39],owner:me.province,province:me.province};
  const student={id:'gov-3',title:'농식품분야 해외인턴십 지원',grade:'B',rolling:true,ready:true,audience:['range:19:34','college','twoYears'],owner:'농림축산식품부'};
  const items=[local,student,{...local,id:'loc-1',district:'군산시'},
    {...student,id:'gov-4',timed:true},{...student,id:'gov-5',grade:'보류'},
    {...local,id:'yth-2',age:[25,34]},{...local,id:'yth-3',age:null,grade:'C',ready:false},
    {...student,id:'gov-6',audience:['exceptStudent','range:18:35']},
    {...student,id:'gov-7',audience:['specific','range:18:35']},
    {...student,id:'gov-8',dates:['2026-01-01','2026-02-01']}];
  const rec=profile=>search(items,'인턴',profile,today,false,false,'learning').filter(r=>r.featured);
  const sparse=search([{...local,rolling:false,ready:false,grade:'C'}],'인턴',me,today)[0];
  assert.ok(sparse.inquiry&&!sparse.featured);
  const picks=shortlist(rec(me));
  assert.deepEqual(picks.map(r=>r.id),['yth-1','gov-3']);
  assert.equal(rec(me).length,2);
  const [general]=search([{...student,id:'gov-9',audience:['everyone']}],'인턴',me,today,false,false,'learning');
  assert.equal(general.personalMatch,false);
  assert.equal(general.featured,true);
  assert.deepEqual(shortlist([general,...rec(me)]).map(r=>r.id),['yth-1','gov-3']);
  assert.deepEqual(picks[0].reasons,[me.province,'18~39세']);
  assert.deepEqual(picks[1].reasons,['19~34세','대학생 대상']);
  assert.match(picks[1].check,/2학년/);
  assert.deepEqual(rec({...me,semester:'3학기'}).map(r=>r.id),[local.id]);
  assert.equal(rec({...me,age:50}).length,0);
  assert.equal(rec({...me,province:'부산광역시'}).some(r=>r.id===local.id),false);
  assert.equal(shortlist([{...local,featured:true},{...local,featured:true,id:'gov-2',title:'전북 청년 직무인턴'}]).length,1);
});

test('saved notice order respects dates, changed steps, submitted records and separate inquiries',()=>{
  const item=(id,end,props={})=>({saved:{id,steps:{conditions:'a',papers:'a'},done:['conditions'],...props},
    data:{group:[{dates:end?['2026-11-10',end]:undefined}],quality:{available:['conditions','papers'],grade:'B'},steps:{conditions:'a',papers:'a'}}});
  const changed=item('changed');changed.data.steps.conditions='b';
  const sparse=item('inquiry');sparse.data.quality={grade:'C',available:['conditions']};
  const plan=planNotices([changed,sparse,item('ended','2026-12-19'),item('usual'),item('today',today),item('tomorrow','2026-12-21'),item('applied',today,{submittedAt:today})],today);
  assert.deepEqual(plan.map(r=>r.saved.id),['today','tomorrow','changed','usual','inquiry','applied','ended']);
  assert.equal(plan[2].next,'conditions');
  assert.equal(plan[3].next,'papers');
  assert.equal(plan[0].label,'오늘 마감');
  assert.equal(plan[1].label,'내일 마감');
  assert.equal(plan.at(-1).blocked,true);
  assert.equal(plan.filter(r=>r.urgent).length,2);
  assert.equal(deadlineInfo(['2026-12-22','2026-12-23'],today).label,'12.22 접수 시작');
});

test('only tracked menu terms surface newly added notices, without cross-tab resurrection',()=>{
  const id=watchKey('learning','인턴');
  assert.equal(watchKey('learning','직접 입력한 검색어'),'');
  assert.equal(watchKey('aid',['생활비','인턴']),'');
  const [watch]=restoreWatches([{id,seen:['gov-1','invalid']},{id:'foo',seen:[]}]);
  assert.deepEqual(watch.seen,['gov-1']);
  const local={id:'gov-1',title:'지역 인턴',owner:'행정안전부',grade:'B',age:[18,39]};
  const all=[local,{...local,id:'gov-2'},{...local,id:'gov-3',grade:'보류'},{...local,id:'gov-4',age:[40,60]},
    {...local,id:'gov-5',title:'구직 지원금'},{...local,id:'gov-6',dates:['2026-01-01','2026-01-15']}];
  const result=watchResults(all,watch,{age:23},today);
  assert.deepEqual(result.fresh.map(r=>r.id),['gov-2']);
  const read={id,seen:result.ids};
  assert.equal(watchResults(all,read,{age:23},today).fresh.length,0);
  const base={saved:[],watches:[watch]};
  assert.deepEqual(mergeTabRecords(base,{...base,watches:[read]},{...base,watches:[]}).watches,[]);
});

test('a shared substring or broad age range does not make an unrelated recommendation',()=>{
  const rows=['사회적가치매장 활성화','치매 상담','외국인 근로자 생활비','농업종합자금 지원','공공연 연구인력 파견지원사업'].map((title,i)=>({
    id:'gov-'+i,title,grade:'B',owner:'행정안전부',age:[20,65]
  }));
  const profile={age:40,employment:'employed'};
  assert.deepEqual(search(rows,'치매',profile,today,false,false,'wellness').map(r=>r.id),['gov-1']);
  assert.equal(shortlist(search(rows,'',profile,today,false,true)).length,0);
  assert.equal(search(rows,'공연',profile,today,false,false,'activity').length,0);
});

test('issuer aliases, explicit residency and national reach are independent',()=>{
  const local={...policy,province:'전남광주통합특별시',district:'북구',grade:'A',rolling:true,ready:true};
  const check=(province,district,row=local)=>search([row],'생활비',{province,district},today)[0].recommendable;
  assert.ok(check('광주광역시','북구'));
  assert.ok(check('전라남도','순천시',{...local,district:'순천시'}));
  assert.ok(!check('전라남도','순천시'));
  assert.ok(!check('광주광역시','남구'));
  assert.ok(check('경기도','광주시',{...local,audience:['national']}));
  assert.ok(!check('광주광역시','북구',{...local,audience:['resident:순천시']}));
});

test('eligibility rules precede age and job search overlap',t=>{
  const root=mkdtempSync(join(tmpdir(),'stepnav-rules-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const groups=['만 40세 이상 ~ 59세 이하 미취업 여성','전문대학의 정규과정에 재학 중인 학생',
    '학부 또는 대학원 졸업생. 단, 일부 유형은 졸업여부 무관','4학기 이상 이수한 대학생','만 19세 이상 34세 미만 미취업자',
    '순천시에 거주하는 청년'].map((target,i)=>[{id:['gov','cen','loc','yth'][i%4]+'-'+i,title:'취업 지원',target,
    owner:'고용노동부',source:'모의',method:'고용센터 방문 접수',period:'상시'}]);
  writeFileSync(join(root,'directory.json'),JSON.stringify({asOf:todayKST(),groups}));
  const rows=JSON.parse(openDirectory(root)('index')[1]).rows;
  const testRow=(i,profile)=>search([rows[i]],'취업',profile,today)[0];
  for(const employment of ['employed','self-employed'])assert.equal(testRow(0,{age:40,employment,jobSeeking:true}).recommendable,false);
  const me={age:23,enrollment:'enrolled',university:'4년제',semester:'대학 신입생',district:'전주시',province:'전북특별자치도'};
  for(const i of [1,2,3,5])assert.equal(testRow(i,me).recommendable,false);
  assert.match(testRow(2,me).check,/졸업.*예외/);
  assert.equal(testRow(4,{age:34}).recommendable,false);
  assert.ok(testRow(4,{age:33,employment:'unemployed'}).recommendable);
});

import {schedule,applicationRoute} from '../scripts/directory-quality.mjs';
test('separate rounds preserve the pause and inquiry channels cannot substitute for receipt',()=>{
  const row={period:'1차 2026.1.1~2026.1.31 / 2차 2026.12.21~2026.12.30'};
  assert.deepEqual(schedule(row,today).dates,['2026-12-21','2026-12-30']);
  assert.equal(schedule({period:'2026.2.30~2026.3.10'},today).dates,undefined);
  assert.equal(applicationRoute({method:'이메일 신청',contact:'콜센터'}),false);
  assert.equal(applicationRoute({method:'담당 센터 방문 접수'}),true);
});

test('requests in everyday language retain locality and distinguish related living costs',()=>{
  const rows=['면접 정장 대여','면접 교육','생계급여','생활비 지원','정장 수선'].map((title,i)=>({title,id:String(i),owner:'전주시'}));
  assert.deepEqual(search(rows,'전주에서 면접 정장을 빌리고 싶어요',{},today).map(r=>r.id),['0']);
  assert.deepEqual(search(rows,'전주에서 면접 볼 때 입을 정장을 빌릴 수 있을까?',{},today).map(r=>r.id),['0']);
  assert.deepEqual(search(rows,'생활비가 필요해요',{},today).map(r=>r.related),[false,true]);
  assert.deepEqual(search(rows,'생활비',{},today,false,false,'aid').map(r=>r.related),[false,true]);
});

import {prepare} from '../scripts/directory-index.mjs';
test('an already seen notice can start, change district or wait for a reply',()=>{
  const row={id:'gov-1',title:'인턴',owner:'고용노동부',grade:'A',revision:'a'.repeat(20),dates:['2026-12-21','2026-12-29']};
  const before=watchResults([row],{id:'learning/인턴',seen:[]},{},today);
  const next=watchResults([row],restoreWatches([before.snapshot])[0],{},'2026-12-21');
  assert.equal(next.started.length,1);
  assert.equal(next.fresh.length,0);
  const changed={...row,district:'군산시',revision:'b'.repeat(20)};
  assert.equal(watchResults([changed],next.snapshot,{},'2026-12-22').changed.length,1);
  const {steps}=prepare([{...row,district:'전주시'}]);
  const data={...prepare([changed]),group:[changed],quality:{grade:'A',available:['conditions']}};
  const [item]=planNotices([{saved:{steps,done:[],followup:'waiting'},data}],'2026-12-23');
  assert.deepEqual(item.changed,['conditions']);
  assert.ok(item.waiting&&!item.urgent);
});

test('summary, preset pages and last good state remain separate from recommendation permissions',t=>{
  const root=mkdtempSync(join(tmpdir(),'stepnav-pages-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const read=openDirectory(root);
  assert.equal(read('health')[0],503);
  const asOf=todayKST();
  const groups=Array.from({length:805},(_,i)=>[{id:['gov','loc','cen','yth'][i%4]+'-'+i,
    title:i?'청년 인턴':'생계비',source:'모의',owner:'고용노동부',period:'상시',age:[18,35],method:'고용센터 방문'}]);
  writeFileSync(join(root,'directory.json'),JSON.stringify({groups,asOf}));
  const get=(name,v)=>JSON.parse(read(name,v)[1]);
  const {version,rows}=get('summary');
  assert.equal(rows,undefined);
  assert.equal(get('page-learning-64-0',version).rows.length,800);
  assert.equal(get('page-learning-64-800',version).rows.length,4);
  assert.equal(read('page-learning-64-800','old')[0],409);
  const status=join(root,'directory-store');
  mkdirSync(status);
  const mark=state=>writeFileSync(join(status,'status.json'),JSON.stringify({state,version,at:asOf+'T10:00:00+09:00'}));
  const picks=()=>shortlist(search(get('page-learning-64-800',version).rows,'인턴',{age:23},asOf));
  assert.ok(picks().length);
  mark('failed');
  assert.ok(get('health').retryAt);
  assert.equal(picks().length,0);
  assert.equal(get('page-learning-64-800',version).rows[0].grade,'B');
  mark('ready');
  assert.ok(picks().length);
});

import {needBucket,needRows,currentRound,watchSnapshot} from '../scripts/directory-search.mjs';
import {contactOf,automatic} from '../scripts/directory-quality.mjs';
test('application evidence excludes descriptions, automatic and consultation-only channels',()=>{
  for(const method of ['지원체계 발전을 도모','온라인 신청','방문 신청','상담센터 문의','개인 신청절차 없음','신청 없이 자동적으로 제공됩니다.']){
    assert.equal(applicationRoute({method}),false,method);
  }
  assert.equal(automatic({method:'신청 없이 지원'}),true);
  assert.equal(applicationRoute({desk:'행정복지센터',method:'신청 없이 자동 지급'}),false);
  assert.equal(contactOf({method:'문의처 02-1234-5678'}),'02-1234-5678');
  assert.equal(contactOf({method:'담당자 010-1234-5678'}),undefined);
  assert.equal(applicationRoute({method:'거주지 고용센터에 방문하여 신청'}),true);
});

test('employment limits in method, explicit exclusions and residence override a local match',t=>{
  const root=mkdtempSync(join(tmpdir(),'stepnav-eligibility-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const groups=['gov','loc','cen','yth'].map((code,i)=>[{
    id:code+'-1',source:'모의',owner:'전남광주통합특별시',title:'청년 취업 지원',period:'상시',
    target:['청년','공무원, 자영업자 신청 불가','전남도에 거주하고 있는 청년','청년'][i],
    method:(i?'':'미취업 청년이 ')+'주민센터 방문 신청'
  }]);
  const day=todayKST();
  writeFileSync(join(root,'directory.json'),JSON.stringify({asOf:day,groups}));
  const rows=JSON.parse(openDirectory(root)('index')[1]).rows;
  const profile={province:'광주광역시',district:'북구',age:32,employment:'self-employed'};
  const hits=search(rows,'취업',profile,day,false,false,'learning');
  assert.equal(hits.length,4);
  assert.deepEqual(hits.filter(r=>r.recommendable).map(r=>r.id),['yth-1']);
  assert.deepEqual(shortlist(hits).map(r=>r.id),['yth-1']);
  assert.equal(search([rows[0]],'취업',{...profile,employment:'employed'},day)[0].recommendable,false);
});

test('fixed need buckets preserve free text, locality, synonyms and issuer matches',()=>{
  const rows=['전주 면접옷','전주 면접 정장','다른 지원','면접 강의','장학금','전주 임차료','무관'].map((title,i)=>({
    id:'gov-'+i,title,owner:i===2?'전주 면접정장센터':'모의 기관'}));
  for(const text of ['전주에서 면접 정장을 빌리고 싶어요','전주 월세','장학금','취업']){
    const id=needBucket(text);
    assert.ok(Number.isInteger(id)&&id>0);
    const ids=pool=>search(pool,text,{},today).map(r=>r.id);
    assert.deepEqual(ids(needRows(rows,id)),ids(rows));
  }
  assert.equal(needBucket('임의입력 20000101'),0);
  assert.equal(needRows(rows,999),null);
});

test('round rollover keeps submitted results, never carries completion and distinguishes extensions',()=>{
  const period='1차 2026.01.01~2026.01.10,2차 2026.02.01~2026.02.15';
  const first=schedule({period},'2026-01-05'),second=schedule({period},'2026-02-02');
  const saved={id:'gov-1',round:first.dates,submittedAt:'2026-01-05',followup:'result',steps:{period:'a'},done:['period']};
  const data={group:[second],steps:{period:'b'},quality:{grade:'B',available:['period']}};
  const [next]=planNotices([{saved,data}],'2026-02-02');
  assert.equal(next.submitted,false);
  assert.equal(next.next,'period');
  assert.deepEqual(next.saved.done,[]);
  assert.deepEqual(next.saved.history,[{round:first.dates,submittedAt:saved.submittedAt,result:true}]);
  assert.deepEqual(currentRound(next.saved,data),next.saved);
  assert.equal(currentRound({...saved,round:undefined},data).history.length,1);
  assert.equal(currentRound(saved,{...data,group:[{dates:['2026-01-01','2026-01-15']}]}).submittedAt,saved.submittedAt);
  const base={agency:[saved],saved:[]};
  assert.equal(mergeTabRecords(base,{...base,agency:[next.saved]},base).agency[0].history.length,1);
  const before={...base,agency:[{...saved,submittedAt:undefined,followup:undefined}]};
  const [retained]=mergeTabRecords(before,{...base,agency:[]},base).agency;
  assert.ok(retained.archived&&retained.submittedAt===saved.submittedAt);
  assert.equal(planNotices([{saved:{...saved,submittedAt:null,followup:'waiting'},data:{...data,group:[first],quality:{...data.quality,missing:[]}}}],today)[0].waiting,false);
});

test('skipped round opening, early closure and disappearance are separate and acknowledged once',()=>{
  const row={id:'gov-1',title:'인턴',owner:'고용노동부',grade:'A',dates:['2026-01-01','2026-01-10']};
  const [watch]=restoreWatches([watchSnapshot('learning/인턴',[row],'2026-01-05')]);
  const second={...row,dates:['2026-02-01','2026-02-15']};
  const next=watchResults([second],watch,{},'2026-02-02');
  assert.equal(next.started.length,1);
  assert.equal(watchResults([second],next.snapshot,{},'2026-02-02').started.length,0);
  const early={...row,dates:['2026-01-01','2026-01-06'],grade:'보류'};
  const end=watchResults([early],watch,{},'2026-01-07');
  assert.equal(end.closed.length,1);
  assert.equal(end.missing,0);
  assert.equal(watchResults([early],end.snapshot,{},'2026-01-07').closed.length,0);
  assert.equal(watchResults([],watch,{},'2026-01-07').missing,1);
});
