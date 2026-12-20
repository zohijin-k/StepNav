import test from 'node:test';
import assert from 'node:assert/strict';
import {search,groupTopics} from '../scripts/directory-search.mjs';

const policy={id:'loc-a',title:'청년 취업 생활비',owner:'충청남도 보령시',province:'충청남도',district:'보령시'};
const today='2026-12-20';
test('directory matches location and title without classifying residence as eligibility',()=>{
  const other={...policy,id:'loc-b',province:'서울특별시',owner:'서울특별시',district:''};
  const options={province:'충청남도', district:'보령시'};
  const results=search([other,policy],'생활비',options,today);
  assert.deepEqual(results.map(r=>r.id),['loc-a','loc-b']);
  assert.deepEqual(results[1].notes,['다른 지역 기관']);
  assert.equal(search([other,policy],'보령 생활비',options,today).length,1);
  assert.equal(search([policy],'?!',{},today).length,0);
});
test('directory preserves unknowns, compares known age limits inclusively and lowers conflicts',()=>{
  const rows=[{...policy,age:[19,34],id:'yth-x'},policy];
  for(const age of [19,34])assert.ok(search(rows,'생활비',{age},today).some(r=>r.notes.join().includes('범위 안')));
  assert.equal(search(rows,'생활비',{age:35},today)[1].id,'yth-x');
  assert.ok(search(rows,'생활비',{},today).every(r=>!r.notes.join().includes('범위')));
});
test('directory keeps the last application day and hides clearly ended calls by default',()=>{
  const rows=[{...policy,dates:['2026-12-01',today]}];
  assert.equal(search(rows,'생활비',{},today).length,1);
  assert.equal(search(rows,'생활비',{},'2026-12-21').length,0);
  assert.equal(search(rows,'생활비',{},'2026-12-21',true).length,1);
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
  assert.deepEqual(search([local,job,other],'면접',options,today).map(r=>r.id),['yth-x','loc-A','loc-B']);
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
