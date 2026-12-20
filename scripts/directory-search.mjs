import {welfareTopics,welfareTopic} from '../lib/engine.js';
// Used only by the loopback preview. Queries and profile comparisons stay in the browser.
const key = value => (value || '').normalize('NFKC').toLowerCase().replace(/[^가-힣a-z0-9]/g,'');

const aliases = new Map([
  ['전라북도','전북특별자치도'],['강원도','강원특별자치도'],['제주도','제주특별자치도']
]);
function provinceKey(name){
  const p=aliases.get(name)||name||'';
  if(p==='경기도')return '경기';
  return ({충청북도:'충북',충청남도:'충남',전라남도:'전남',경상남도:'경남',경상북도:'경북'})[p]||
    p.replace(/특별자치도$|특별자치시$|특별시$|광역시$/,'');
}
function samePlace(value,district){
  const city=key(district);
  const place=key(value);
  return city===place||place===city.slice(0,-1)||place.startsWith(city)&&place.endsWith('구');
}
const synonyms=[
  ['면접정장','면접복장','면접옷','면접의상','면접복'],
  ['월세','임차료'],['병원비','의료비','진료비','치료비'],
  ['이사비용','이사비','이전비']
];
const termsByNeed=new Map([
  ...synonyms.flatMap(group=>group.map(word=>[word,group])),
  ['취업',['취업','구직','면접','취직']],['취준생',['구직','취업준비','면접']],
  ['돌봄',['돌봄','아이돌보미','간병']]
]);
// Split known compounds before token matching, including when attached to a place name.
const compounds=new RegExp('('+synonyms.flat().sort((a,b)=>b.length-a.length)
  .map(word=>[...word].join('\\s*')).join('|')+')','g');
function queryTerms(query){
  return query.normalize('NFKC').replace(compounds,word=>' '+key(word)+' ')
    .split(/\s+/).map(key).filter(Boolean);
}
function jobHint(title){
  if(/미취업|구직자|취업준비생/.test(title))return 'unemployed';
  if(/자영업자|소상공인/.test(title))return 'self-employed';
  if(/재직자|근로자|직장인/.test(title))return 'employed';
  return '';
}

export function search(rows, query, profile, today, includeClosed=false, browse=false){
  const terms=queryTerms(query);
  const phrase=terms.join('');
  if(phrase.length<2&&!browse)return [];
  const results=[];
  const province=provinceKey(profile.province);
  for(const row of rows){
    const title=key(row.title), owner=key(row.owner);
    const area=provinceKey(row.province);
    const literal=t=>title.includes(t)||owner.includes(t)||key(row.district).includes(t)||provinceKey(t)===area&&!!area;
    const direct=title.includes(phrase)||terms.every(literal);
    if(!browse&&!direct&&!terms.every(t=>literal(t)||
        termsByNeed.get(t)?.some(word=>title.includes(word))))continue;
    const [start,end]=row.dates||[];
    if(!includeClosed && end && end<today)continue;
    const notes=[];
    let score=browse?0:title===phrase?100:title.startsWith(phrase)?20:title.includes(phrase)?15:direct?5:-5;
    if(row.age){
      const [min,max]=row.age;
      const age=Number.isInteger(profile.age)?profile.age:null;
      const outside=age!==null&&(age<min||age>max);
      if(outside)score-=150;
      else if(age!==null)score+=9;
      notes.push(min+'~'+max+'세'+(age===null?'':outside?' · 연령 범위 밖':' · 연령 범위 안'));
    }
    if(area && province){
      const same=area===province;
      const districtDiff=row.district&&profile.district&&!samePlace(profile.district,row.district);
      // Jurisdiction and words in the title are ranking signals, never proof of eligibility.
      if(!same||districtDiff){score-=24;notes.push('다른 지역 기관');}
      else if(row.district&&profile.district){score+=38;notes.push('거주 지역 기관');}
      else {score+=14;notes.push('같은 시·도 기관');}
    }
    if(profile.employment&&jobHint(title)===profile.employment){
      score+=10;
      notes.push('취업 상태 관련 제목');
    }
    if(end && end<today){score-=250;notes.push('자료상 마감');}
    else if(start && today<start){score-=12;notes.push('시작 전');}
    else if(end)notes.push(end+'까지 · 접수 확인 필요');
    else if(row.rolling)notes.push('자료상 상시 · 접수 확인 필요');
    else if(!end){
      const year=title.match(/(20[0-9]{2})년/)?.[1];
      if(year&&year<today.slice(0,4)){score-=80;notes.push('이전 연도 공고 · 회차 확인');}
    }
    if(row.linked)score+=3;
    if(row.ready)score+=2;
    results.push({...row,score,notes});
  }
  return results.sort((a,b)=>b.score-a.score||a.title.length-b.title.length||a.id.localeCompare(b.id));
}

// One primary topic per result. These describe an aid diagram, not physical locations.
export function groupTopics(matches){
  const groups=new Map(welfareTopics.map(({id,name,icon})=>[id,{id,name,icon,items:[]}]));
  for(const row of matches)groups.get(welfareTopic(row.title)).items.push(row);
  return [...groups.values()].filter(group=>group.items.length);
}

// Only compare explicit needs within one jurisdiction. A shared topic alone is too broad.
export function alternatives(rows,source,excluded,profile,day){
  const title=key(source.title);
  const need=[...synonyms.flat(),'장학금','전세자금','아이돌봄','산후조리','난임','취업준비','청년창업']
    .find(word=>title.includes(word));
  if(!need||!source.owner)return [];
  const candidates=rows.filter(r=>!excluded.includes(r.id)&&['A','B'].includes(r.grade)&&
    (key(r.owner)===key(source.owner)||source.district&&source.province&&
      r.province===source.province&&r.district===source.district));
  return search(candidates,need,profile,day).slice(0,3);
}
