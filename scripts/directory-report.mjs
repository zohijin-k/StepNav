// Operator-only. Counts and field names, never a user's profile or an API response.
import {readFileSync,existsSync} from 'node:fs';
import {openDirectory} from './directory-index.mjs';
import {groupTopics,search} from './directory-search.mjs';
import {todayKST} from '../lib/engine.js';

const lookup=openDirectory();
const read=path=>JSON.parse(readFileSync(path));
const root='.run/directory-store/';
const health=JSON.parse(lookup('health')[1]);
if(health.state==='unavailable'){console.error('정상 색인과 복구본이 없습니다.');process.exit(2);}
console.log('최근 성공',health.lastSuccess||health.asOf,'다음 시도',health.retryAt||'일정 미기재');
const {version,rows,asOf}=JSON.parse(lookup('index')[1]);
const day=todayKST();
const active=search(rows,'',{},day,false,true);
const dated=active.filter(r=>r.dates);
const rolling=active.filter(r=>r.rolling&&!r.dates);
const open=dated.filter(r=>r.dates[0]<=day);
const headings=groupTopics(active).map(g=>g.name+' '+g.items.length).join(' · ');
console.log('한국 날짜',day,'· 마지막 수집',asOf,'· 상태',health.state,'· 현재 버전',version);
console.log('출처별 원문 합계',health.records,'· 묶음 처리 후',rows.length,'· 기본 목록',active.length);
console.log('명시된 기간 내',open.length,'· 시작 전',dated.length-open.length,
  '· 자료상 상시',rolling.length,'· 기타 일정 확인',active.length-dated.length-rolling.length,'· 기간 종료',rows.length-active.length);
console.log('신청 방법 또는 접수 기관 근거',active.filter(r=>r.ready).length,'· 공식 링크',active.filter(r=>r.linked).length);
console.log('자동 지급·별도 신청 없음',active.filter(r=>r.noForm).length,
  '· 문의처 기재',active.filter(r=>r.contactable).length);
console.log(headings);
console.log('안내 근거', ['A','B','C','보류'].map(g=>g+' '+active.filter(r=>r.grade===g).length).join(' · '));
if(existsSync(root+'status.json')){
  const status=read(root+'status.json');
  console.log('최근 처리',status.at,status.state,status.source||'',status.error||'');
}
console.log('자동 갱신 신호',health.scheduler==='unknown'?'미확인':health.scheduler==='late'?'지연 또는 손상':health.scheduler);
const required=['data/catalog.json','data/catalog-changelog.json','data/pipeline/sources.json','data/pipeline/reviewed.json'];
const absent=required.filter(name=>!existsSync(name));
console.log('운영판 입력',absent.length?'미비 · '+absent.join(', '):'존재 · 공개 승인 별도 확인');
const path=existsSync(root+'review.json')?'review.json':'diff-'+version+'.json';
if(existsSync(root+path)){
  const diff=read(root+path);
  console.log('비교 기준',diff.previous,'→',diff.version,'· 경고',diff.warnings.join(', ')||'없음');
  for(const [name,result] of Object.entries(diff.sources)){
    const entries=Object.values(result.changed);
    // Agency names can now yield new geographic hints even if the source hasn't changed.
    const derived=entries.filter(keys=>name==='yth'&&keys.every(k=>['district','province'].includes(k))).length;
    console.log(name,result.count,'· 신규',result.new.length,'· 누락',result.missing.length,
      '· 변경',entries.length,'· 이 중 지역 추출만 변경',derived);
  }
}
if(health.status!=='ok')process.exitCode=2;
