import {openDirectory} from '../scripts/directory-index.mjs';
import {search,shortlist,groupTopics,destinationOptions} from '../scripts/directory-search.mjs';
import assert from 'node:assert/strict';
// Optional private-index audit. Never print personal profiles, agency text or identifiers.
const read=openDirectory();
assert.equal(read('health')[0],200,'a current, complete directory is required');
const {rows,day,version}=JSON.parse(read('index')[1]);
const active=rows.filter(r=>!(r.dates?.[1]<day));
const areas=['서울특별시 마포구','인천광역시 연수구','경기도 수원시','강원특별자치도 춘천시','대전광역시 유성구','세종특별자치시','충청북도 청주시','충청남도 천안시','광주광역시 북구','전북특별자치도 전주시','전라남도 순천시','부산광역시 연제구','대구광역시 달서구','울산광역시 남구','경상북도 포항시','경상남도 창원시','제주특별자치도 제주시'];
const people=[{age:23,employment:'unemployed',enrollment:'enrolled'},{age:40,employment:'employed'},{age:32,employment:'employed'},{age:70},{age:32,employment:'self-employed'}];
const merged=active.filter(r=>r.province==='전남광주통합특별시');
let mis=0;
for(const r of merged){
 const province=r.district?.endsWith('구')?'광주광역시':'전라남도';
 if(search([r],'',{province,district:r.district},day,false,true)[0].notes.includes('다른 지역 기관'))mis++;
}
console.log({merged:merged.length,mis});
const q=t=>search(active,t,{},day).map(r=>r.id).sort();
assert.deepEqual(q('면접 정장'),q('면접 정장 빌리고 싶어요'));
console.log({suit:q('면접 정장').length});
const menus=groupTopics(active).flatMap(g=>destinationOptions(g).map(term=>[g.id,term,search(g.items,term,{},day,false,false,g.id)]));
let n=0,count=0,violations=0,linked=0;
const unique=new Set();
for(const person of people){
 let personal=0;
 for(const area of areas){
  const [province,district]=area.split(' ');
  for(const [id,term,pool] of menus){
   n++;
   const top=shortlist(search(pool,term,{...person,province,district},day,false,false,id));
   if(top[0]?.personalMatch)personal++;
   for(const r of top){
    count++;unique.add(r.id);if(r.linked)linked++;
    const {group,quality}=JSON.parse(read(r.id,version)[1]);
    const text=group.flatMap(item=>[item.target,item.rule,item.method]).join(' ').replace(/\s/g,'');
    const conflict=/신청(?:절차)?(?:없이|없음|불필요)|자동지급|일괄교부/.test(text)||
     person.employment==='self-employed'&&/자영업자신청불가/.test(text)||
     province==='광주광역시'&&/전남도에거주/.test(text)||
     !quality.available.includes('method')||!quality.available.includes('period')||
     r.dates&&(r.dates[0]>day||r.dates[1]<day)||r.age&&(person.age<r.age[0]||person.age>r.age[1])||
     person.employment&&person.employment!=='unemployed'&&/미취업여성|미취업자만|미취업청년/.test(text)||
     person.employment==='unemployed'&&/재직자만|재직기간\d+개월이상/.test(text)||
     person.enrollment&&/재학생제외|졸업생만/.test(text)||
     r.district&&r.district!==district&&!r.audience?.includes('national');
    if(conflict)violations++;
   }
  }
 }
 console.log('모의 유형',people.indexOf(person)+1,'개인 추천 발생',personal);
}
console.log({n,count,unique:unique.size,violations,linked});
assert.ok(n>0&&count>0);
assert.equal(violations+mis,0);
