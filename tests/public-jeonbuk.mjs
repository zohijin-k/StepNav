import {test} from 'node:test';
import assert from 'node:assert/strict';
import {guideCatalog} from '../scripts/jeonbuk-guide.mjs';

const cities='전주시 군산시 익산시 정읍시 남원시 김제시 완주군 진안군 무주군 장수군 임실군 순창군 고창군 부안군'.split(' ');
function fixture(){
  return Array.from({length:418},(_,i)=>{
    const page=21+Math.floor(i/2);
    return {id:'jb26-p'+String(page).padStart(3,'0')+'-0'+(1+i%2),page,pdf_page:page+1,title:'가상시험정책'+i,
      category:i<125?'일자리':i<179?'교육·직업훈련':i<232?'주거':i<357?'금융·복지·문화':'참여·기반',
      organization:'모의 기관',area:i<129?'전북 공통':cities[(i-129)%14],flags:[],fields:{},source_id:'jb-guide-2026',
      publication:'local_review_only',application_status:'unverified',individual_eligibility:'unverified'};
  });
}
test('guide keeps namesakes separate, restricts geography and never copies eligibility or an open period',()=>{
  const rows=fixture();
  const ref={title:'2026년 전주시 가상시험정책129 지원사업',source:'모의기관',target:'임의 대상',period:'상시',
    province:'전북특별자치도',district:'전주시',link:'https://www.example.com/apply'};
  const lookup=guideCatalog(rows,[],{asOf:'2026-12-20',groups:[[{...ref,id:'loc-1'},{...ref,id:'loc-2',district:'군산시',title:rows[129].title},
    {...ref,id:'loc-3',province:'다른 지역'}]]});
  const meta=JSON.parse(lookup('summary')[1]);
  assert.equal(meta.records,418);
  assert.equal(lookup(rows[129].id,'expired')[0],409);
  const {group:[record],quality}=JSON.parse(lookup(rows[129].id,meta.version)[1]);
  assert.equal(quality.grade,'C');
  assert.ok(quality.missing.includes('period'));
  assert.deepEqual(record.guide.candidates.map(r=>r.id),['loc-1']);
  assert.equal(record.guide.candidates[0].link,undefined);
  assert.equal(record.guide.candidates[0].period,'상시');
  for(const k of ['period','target','dates','link'])assert.equal(record[k],undefined);
});
test('incomplete editions, duplicate IDs, invalid pages, unsupported links and unclosed rounds fail closed',()=>{
  const rows=fixture();
  assert.throws(()=>guideCatalog(rows.slice(1),[]));
  for(const edit of [{id:rows[1].id},{pdf_page:1},{application_status:'open'},{area:'다른 지역'}])
    assert.throws(()=>guideCatalog([{...rows[0],...edit},...rows.slice(1)],[]));
  const ended={state:'closed',start:'2026-04-01',end:'2026-04-02',source:'https://www.jb2030.or.kr/policy/p2_pol_view.html?id=1'};
  for(const edit of [{state:'open'},{end:'2026-04-31'},{source:'https://www.jb2030.or.kr.example.com/'},{end:'2026-12-25'}])
    assert.throws(()=>guideCatalog(rows,[{guide_id:rows[0].id,rounds:[{...ended,...edit}]}],null,'2026-12-21'));
});
