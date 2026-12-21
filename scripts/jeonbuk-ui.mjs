import {guideTopics} from './jeonbuk-topics.js';
import {queryTerms} from './directory-search.js';

const common='전북 공통';
const key=s=>(s||'').normalize('NFKC').toLowerCase().replace(/[^가-힣a-z0-9]/g,'');
const terms=[
  ['면접정장','면접복장','면접옷','면접의상','면접복'],['월세','임차료'],['전세','보증금'],
  ['취업','취준생','구직','취직','면접'],['장학금','장학','등록금'],['교육비','학비','수강료'],
  ['직업훈련','직무','인력양성','인재양성'],['생활비','생계','생활안정'],['저축','적금','자산형성'],
  ['건강','의료','심리'],['청년센터','청년공간','청년마루'],['농업','영농','농촌']
];
function rank(row,words,profile){
  const title=key(row.title),target=(row.target||"").normalize("NFKC").replace(/\s/g,"");
  const text=[row.keywords,row.benefit,row.owner,row.area,row.category].map(key).join(' ');
  let score=0;
  for(const term of words){
    const aliases=terms.find(group=>group.includes(term))||[term];
    const weight=title.includes(term)?12:aliases.some(t=>title.includes(t))?7:aliases.some(t=>text.includes(t)||target.includes(t))?2:0;
    if(!weight)return null;
    score+=weight;
  }
  const reasons=[];
  const seeking=profile.jobSeeking||profile.employment==='unemployed'||words.some(w=>['취업','구직','취준생','면접'].includes(w));
  if(seeking){
    if(/구직준비|구직자|미취업|취업준비/.test(target)&&!/제외|불가/.test(target)){
      score+=6;
      reasons.push('구직자 관련');
    }
    if(/채용기업|취업한청년|재직중|재직자|상시근로자/.test(target))score-=7;
  }
  if(profile.enrollment==='enrolled'&&/대학생|재학생/.test(title))reasons.push('대학생 관련');
  const work={employed:/재직|근로자/,unemployed:/미취업|미재직/, 'self-employed':/소상공인|자영업/}[profile.employment];
  if(work?.test(title))reasons.push('취업 상태 관련');
  score+=reasons.length*3;
  const ages=[...target.matchAll(/연령기준(?:만)?(\d{1,2})세?[~∼-](?:만)?(\d{1,2})세(?!미만)/g)];
  if(Number.isInteger(profile.age)&&ages.length===1&&!/제외|예외|연장|출생|군복무/.test(target)){
    const [,lo,hi]=ages[0];
    if(+lo<=+hi&&(profile.age<+lo||profile.age>+hi)){score-=50;reasons.push('책자 연령 범위 밖');}
  }
  return {...row,score,reasons};
}
export function matchGuide(rows,area,term,profile){
  const queries=Array.isArray(term)?term:[term];
  const alternatives=queries.map(query=>queryTerms(query
    .replace(/취업\s*준비\s*(?:중인데|중이에요|중입니다|중)/g,'취업 ')
    .replace(/(?:정장|월세|보증금|면접비|장학금)(?=이 |가 )/g,v=>v+' ')
    .replace(/(?:도움이|지원이|지원받고|받을 수 있나요|부담돼요|어떻게 하나요)/g,' '))
    .map(key).filter(Boolean)).filter(q=>q.length);
  if(!term)alternatives.push([]);
  return rows.filter(row=>!area||row.area===common||row.area===area).flatMap(row=>{
    const best=alternatives.map(words=>rank(row,words,profile)).filter(Boolean).sort((a,b)=>b.score-a.score)[0];
    return best?[best]:[];
  }).sort((a,b)=>b.score-a.score||(area?Number(b.area===area)-Number(a.area===area):0));
}

let selection,profileKey;
function areaFor(meta,profile){
  const value=[profile.residence,profile.province,profile.district].join('|');
  if(profileKey!==value){
    profileKey=value;
    const district=key(profile.district);
    selection=profile.province==='전북특별자치도'&&meta.areas.find(a=>district===a.slice(0,-1)||district.startsWith(a))||'';
  }
  return selection;
}
function grouped(meta,rows){
  return meta.groups.map(g=>{
    const items=rows.filter(r=>r.topic===g.id);
    return {...g,items,count:items.length,choices:g.choices.filter(c=>matchGuide(items,'',c.title,{}).length)};
  }).filter(g=>g.count);
}
export function destinations(meta,profile){
  return grouped(meta,matchGuide(meta.rows,areaFor(meta,profile),'',profile));
}
function tag(name,text,cls){
  const el=document.createElement(name);
  el.textContent=text||'';
  if(cls)el.className=cls;
  return el;
}
function button(text,action){
  const el=tag('button',text);
  el.type='button';
  el.dataset.action=action;
  return el;
}
function link(text,url){
  const a=tag('a',text+' ↗');
  a.href=url;
  a.target='_blank';
  a.rel='noopener noreferrer';
  return a;
}
export function guideInfo(record){
  const {guide:g}=record;
  const box=tag('section',null,'jb-info');
  box.append(tag('strong',g.area+' · '+g.category),tag('p',g.benefit||'지원 내용은 책자 원문을 확인해 주세요.'));
  if(g.flags.length)box.append(tag('small','원문 확인 필요 · '+g.flags.join(' · ')));
  box.append(link('가이드북 '+g.page+'쪽 보기','/local-directory/guide.pdf#page='+g.pdf_page));
  if(record.contact)box.append(tag('p','문의 · '+record.contact));
  if(g.past.length){
    box.append(tag('strong','종료된 모집 회차'));
    for(const r of g.past)box.append(link(r.start+' ~ '+r.end+' 종료',r.source));
  }
  if(g.candidates.length){
    const related=tag('details');
    related.append(tag('summary','이름이 유사한 기관 자료 '+g.candidates.length+'건'),
      tag('p','같은 지역의 유사한 사업입니다. 같은 사업이나 모집 회차인지 확인해 주세요.'));
    for(const c of g.candidates){
      related.append(tag('small',c.source+' · '+c.asOf+' 수집'),c.link?link(c.title,c.link):tag('p',c.title+' · '+c.owner));
      if(c.period)related.append(tag('p','해당 자료의 기간 · '+c.period));
      if(c.method)related.append(tag('p','해당 자료의 절차 · '+c.method));
    }
    box.append(related);
  }
  return box;
}
export const regional={
  title:'전북 청년정책 내비게이션',
  clear(){selection=profileKey=undefined;},
  topics:guideTopics,
  name:id=>guideTopics.find(g=>g.id===id)?.name,
  about(content){
    const sections=content.querySelectorAll('section');
    sections[1].querySelector('p:nth-of-type(2)').textContent='전북 청년정책을 찾고 담당 기관에 문의할 사항을 정리해요. 실제 신청과 선발 확인은 담당 기관에서 진행하세요.';
    sections[2].replaceChildren(tag('h3','정책 자료'),tag('p','한눈에 보는 전북특별자치도 청년정책 2026 · 전북청년허브센터 · 2026년 5월 22일 게시'),
      tag('p','시·군 구분은 책자 기준입니다. 지역을 선택해도 자격이 확정되지 않아요. 기관 자료는 별도로 확인하세요.'));
  },
  show(el,meta,{profile,browse,term,topic},store,resultBatch){
    let area=areaFor(meta,profile);
    let search=term;
    if(typeof term==='string'){
      const prefix=term.match(/^([가-힣]{2,3}?)(?:에서|에|거주)?(?:\s+|$)/);
      const named=meta.areas.find(a=>prefix&&(prefix[1]===a||prefix[1]===a.slice(0,-1)));
      if(named){
        selection=area=named;
        search=term.slice(prefix[0].length);
      }
    }
    const all=matchGuide(meta.rows,area,search,profile);
    const fields=grouped(meta,all);
    const rows=topic?all.filter(r=>r.topic===topic):all;
    const home=!browse&&!term&&!topic;
    const heading=tag('h1',home?this.title:[this.name(topic),Array.isArray(term)?term.join(' · '):term].filter(Boolean).join(' · ')||'전북 청년정책 전체');
    heading.tabIndex=-1;
    const picker=tag('select');
    picker.setAttribute('aria-label','찾아볼 지역');
    picker.add(new Option('전북 전체',''));
    for(const name of [common,...meta.areas])picker.add(new Option(name===common?'전북 공통만':name,name));
    picker.value=area;
    picker.onchange=()=>{
      selection=picker.value;
      if(search!==term){
        if(search)store.find(search);
        else store.browseTopic(topic||'');
        return;
      }
      this.show(el,meta,{profile,browse:browse||!!term,term:search,topic},store,resultBatch);
      el.querySelector('select').focus({preventScroll:true});
    };
    const bar=tag('div',null,'jb-bar');
    const count=tag('strong',rows.length+'건');
    count.setAttribute('role','status');
    bar.append(picker,count);
    const reset=button(home?'전체 보기':'처음으로',home?'all-programs':'home');
    reset.className='text-button';
    bar.append(reset);
    el.replaceChildren(heading,bar);
    const scope=area&&area!==common?area+' + 전북 공통':'2026 가이드북';
    el.append(tag('small',scope+' · 모집 여부와 자격은 기관 확인 필요'));
    if(home){
      const goals=tag('div',null,'jb-goals');
      for(const [label,q] of [['일자리 찾기','취업'],['월세 줄이기','월세'],['창업 준비','창업'],['장학금 찾기','장학금']]){
        const b=button(label,'example');
        b.dataset.query=q;
        goals.append(b);
      }
      const tiles=tag('div',null,'jb-tiles');
      const order=['aid','learning','activity','academic','campus'];
      for(const g of [...fields].sort((a,b)=>order.indexOf(a.id)-order.indexOf(b.id))){
        const b=button('','directory-topic');
        b.dataset.topic=g.id;
        b.className=g.id;
        const total=tag('span');
        total.innerHTML=store.icon(g.icon);
        total.append(g.count+'건');
        b.append(tag('strong',g.name),total);
        tiles.append(b);
      }
      el.append(tiles,goals);
    }else if(rows.length){
      el.append(...resultBatch(rows,meta.version));
    }else el.append(tag('p','조건에 맞는 정책이 없어요. 지역을 넓히거나 목적지를 다시 선택해 주세요.'));
    store.map(fields,topic);
    if((topic||term||browse)&&document.activeElement===document.body)heading.focus({preventScroll:true});
  }
};
