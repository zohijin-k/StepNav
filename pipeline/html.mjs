import {JSDOM} from 'jsdom';
import {UNKNOWN, compact, canonicalUrl, sha} from './collector.mjs';
const aliases={
  title:['제도명','프로그램명','공지제목','제목'], target:['지원대상','신청대상','모집대상','참여대상','이용대상'],
  eligibility:['지원자격','신청자격','모집자격','자격조건'],period:['접수기간','신청기간','모집기간'],
  benefit:['지원내용','지원혜택','혜택','장학금액'],documents:['제출서류','구비서류','필요서류'],
  procedure:['신청방법','신청절차','접수방법','이용방법'],department:['담당기관','담당부서','주관부서','운영기관','운영부서','주관기관'],
  apply:['공식신청링크','신청링크','신청URL']
};
const label=s=>compact(s).replace(/^\d+[.)]\s*/, '').replace(/[\s:：]/g,'');

export function officialApply(value, base) {
  try {
    const url = new URL(value, base);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
        (/(^|\.)jbnu\.ac\.kr$/.test(url.hostname) ||
         /(^|\.)kosaf\.go\.kr$/.test(url.hostname) || ['www.jjec.or.kr','www.jeonju.go.kr','www.youthcenter.go.kr','www.jeonbuk.go.kr','www.work24.go.kr','www.bokjiro.go.kr','www.gov.kr'].includes(url.hostname))) return url.href;
  } catch {}
  return UNKNOWN;
}
export function parsePeriod(value){
  const dateText=compact(value).replace(/(\d{4})[.년/-]\s*(\d{1,2})[.월/-]\s*(\d{1,2})(?:\s*(?:일|\.(?!\d)))?(?:\s*\([월화수목금토일]\))?/g,
    (_,year,month,day)=>year+'-'+month.padStart(2,'0')+'-'+day.padStart(2,'0'));
  const m=dateText.match(/^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?\s*[~～]\s*(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?$/);
  if(!m)return {opensAt:UNKNOWN,deadline:UNKNOWN};
  const valid=(d,t)=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d&&(!t||/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t));
  if(!valid(m[1],m[2])||!valid(m[3],m[4]))return {opensAt:UNKNOWN,deadline:UNKNOWN};
  const stamp=(d,t)=>t?d+'T'+t+':00+09:00':d;
  const opensAt=stamp(m[1],m[2]),deadline=stamp(m[3],m[4]);
  const time=(x,end)=>Date.parse(x.includes('T')?x:x+(end?'T23:59:59+09:00':'T00:00:00+09:00'));
  return time(opensAt,false)<=time(deadline,true)?{opensAt,deadline}:{opensAt:UNKNOWN,deadline:UNKNOWN};
}
export function normalizeFields(labels){
  const result={};
  for(const [field,names] of Object.entries(aliases)){
    const values=[...new Set(labels.filter(([k])=>names.includes(label(k))).map(([,v])=>compact(v)).filter(v=>v&&!/^(?:[-–]+|작성\s*중|미정|미확인|Unknown)$/i.test(v)))];
    result[field]=values.length===1?values[0]:UNKNOWN;
  }
  result.apply=officialApply(result.apply);
  Object.assign(result,parsePeriod(result.period));
  return {fields:result};
}
// ---------------------------------------------------------------- Phase 8: information normalizer details
// Items the fixed field set does not hold: application steps, prerequisites, an explicitly stated amount and, for
// every value, the label it was read from. Anything the page does not state stays Unknown; nothing is inferred.
const detailAliases={
  prerequisites:['선행조건','사전조건','선수조건','선행요건','사전이수','사전이수조건','신청전준비','신청전확인'],
  amount:['지원금액','장학금액','지급액','지급금액','지원금']
};
const amountPattern=/(?:\d[\d,]*\s*(?:천|만|억)?\s*원|\d+\s*(?:%|퍼센트))/;
const stepMarker=/(?:^|\s)(?:[①②③④⑤⑥⑦⑧⑨⑩]|\d{1,2}\s*[.)]|\(\d{1,2}\)|\d{1,2}단계\s*[:：]?)\s*/g;

/** An ordered list of application steps, only when the source itself lists them in order. */
export function stepList(text, element){
  const items=element?[...element.querySelectorAll('li')].map(li=>compact(li.textContent)).filter(Boolean):[];
  if(items.length>=2)return items.slice(0,12);
  const value=compact(text);
  if(!value||value===UNKNOWN)return UNKNOWN;
  const arrows=value.split(/\s*(?:→|⇒|▶|➜|➔|->)\s*/).map(compact).filter(Boolean);
  if(arrows.length>=2)return arrows.slice(0,12);
  const numbered=value.split(stepMarker).map(compact).filter(Boolean);
  const markers=value.match(stepMarker)||[];
  // A single "1." is a heading, not a sequence; numbering must start the text and occur at least twice.
  if(markers.length>=2&&numbered.length===markers.length&&/^(?:[①]|1\s*[.)]|\(1\)|1단계)/.test(value))return numbered.slice(0,12);
  return UNKNOWN;
}

function normalizeDetails(labels, fields){
  const unique=names=>{
    const values=[...new Set(labels.filter(([k])=>names.includes(label(k))).map(([,v])=>compact(v)).filter(v=>v&&!/^(?:[-–]+|작성\s*중|미정|미확인|Unknown)$/i.test(v)))];
    return values.length===1?values[0]:UNKNOWN;
  };
  const procedure=labels.find(([k,v])=>aliases.procedure.includes(label(k))&&compact(v)===fields.procedure);
  const stated=unique(detailAliases.amount);
  const evidence={};
  for(const [field,names] of Object.entries(aliases)){
    if(fields[field]===UNKNOWN)continue;
    const found=labels.find(([k])=>names.includes(label(k)));
    if(found)evidence[field]=compact(found[0]).slice(0,40);
  }
  return {
    steps:fields.procedure===UNKNOWN?UNKNOWN:stepList(fields.procedure, procedure?.[2]),
    prerequisites:unique(detailAliases.prerequisites),
    // An amount is recorded only when the page states one in so many words under an amount label.
    amount:stated!==UNKNOWN&&amountPattern.test(stated)?stated:UNKNOWN,
    evidence
  };
}

function collectLabels(root, url){
  const labels=[];
  const valueOf=element=>element.querySelector('a[href]') && element.querySelectorAll('a[href]').length===1
    ? element.querySelector('a[href]').getAttribute('href') : element.textContent;
  // A cell that is nothing but a list keeps its items apart ("a · b"), instead of running them together.
  const cellText=element=>{
    const items=[...element.querySelectorAll('li')].map(li=>compact(li.textContent)).filter(Boolean);
    const flat=value=>compact(value).replace(/\s/g,'');
    return items.length>=2&&flat(element.textContent)===flat(items.join(''))?items.join(' · '):element.textContent;
  };
  const pair=(key, element)=>[key, aliases.apply.includes(label(key)) ? officialApply(valueOf(element), url) : cellText(element), element];
  for(const tr of root.querySelectorAll('tr')){
    const cells=[...tr.children].filter(n=>['TD','TH'].includes(n.tagName));
    for(let i=0;i+1<cells.length;i+=2)labels.push(pair(cells[i].textContent,cells[i+1]));
  }
  for(const dt of root.querySelectorAll('dt'))if(dt.nextElementSibling?.tagName==='DD')labels.push(pair(dt.textContent,dt.nextElementSibling));
  for(const el of root.querySelectorAll('p,li')){
    const m=compact(el.textContent).match(/^([^:：]{1,18})[:：]\s*(.+)$/);if(m)labels.push([m[1],m[2]]);
  }
  const explicitLinks=[...root.querySelectorAll('a[href]')]
    .filter(a=>/^(?:온라인 )?(?:공식 )?(?:신청|접수)(?:하기| 바로가기| 링크)$/.test(compact(a.textContent)))
    .map(a=>officialApply(a.getAttribute('href'), url)).filter(value=>value!==UNKNOWN);
  return {labels, explicitLinks};
}

function openDocument(raw,url,selector,contentType){
  let input=raw;
  if (typeof raw !== 'string' && !/charset=/i.test(contentType)) {
    try { input=new TextDecoder('utf-8',{fatal:true}).decode(raw); } catch {}
  }
  const dom=new JSDOM(input,{url,contentType});const d=dom.window.document;
  // No script execution, subresource fetches or form submission.
  const ignore='script,style,noscript,header,footer,nav,aside';
  d.querySelectorAll(ignore).forEach(n=>n.remove());
  const main=selector ? d.querySelector(selector) : d.querySelector('main,[role=main],#contents,#content,.contents') || d.body;
  if (!main) { dom.window.close(); throw Error('Configured source section is missing'); }
  return {dom,d,main};
}

export function normalizeHtml(raw,url,selector,contentType='text/html'){
  const {dom,main}=openDocument(raw,url,selector,contentType);
  const {labels,explicitLinks}=collectLabels(main,url);
  const links=[];
  for(const a of main.querySelectorAll('a[href]')){
    try{
      const href=canonicalUrl(new URL(a.getAttribute('href'),url));
      const title=compact(a.textContent);
      if(title&&/장학|지원|상담|학습|모집|신청|생활관|공모|현장실습/.test(title)&&(/\/Board\/\d+\/detailView\.do|\/appProgram\/[^/]+\/\d+\/view\.do|\/\d+\/artclView\.do/.test(new URL(href).pathname)))links.push({url:href,title});
    }catch{}
  }
  const heading=compact(main.querySelector('h1,h2,h3')?.textContent);
  if (heading && !labels.some(([key])=>aliases.title.includes(label(key)))) labels.push(['제목',heading]);
  for (const link of explicitLinks) labels.push(['신청링크',link]);
  const normalized=normalizeFields(labels);
  const details=normalizeDetails(labels,normalized.fields);
  const body=compact(main.textContent);
  dom.window.close();
  return {...normalized,details,links:[...new Map(links.map(l=>[l.url,l])).values()],textHash:sha(body),textLength:body.length};
}

// ---------------------------------------------------------------- Phase 8: one notice, several programs
const welfareFields=['target','eligibility','period','benefit','documents','procedure','apply'];
const hasWelfareField=fields=>welfareFields.some(name=>fields[name]!==UNKNOWN);
const shared=['department','period','opensAt','deadline','procedure','documents','apply'];

/**
 * Splits a notice that announces several programs. Two layouts are recognised, both explicit in the page:
 *   1. a table whose header row names the program title and at least one more welfare field, one program per row
 *   2. two or more headings (h2–h4), each followed by its own labelled welfare fields
 * Returns null when the notice is not clearly divided; such a notice is handled as one record (or left for an operator).
 * Fields stated once for the whole notice (담당 부서, 신청 방법 …) are applied to a segment only where the segment has none.
 */
export function segmentHtml(raw,url,selector,contentType='text/html'){
  const {dom,d,main}=openDocument(raw,url,selector,contentType);
  try{
    const segments=[];
    for(const table of main.querySelectorAll('table')){
      const rows=[...table.querySelectorAll('tr')].map(tr=>[...tr.children].filter(n=>['TD','TH'].includes(n.tagName)));
      const header=rows[0]?.map(cell=>label(cell.textContent))??[];
      const column=name=>header.findIndex(text=>aliases[name].includes(text));
      const mapped=Object.keys(aliases).filter(name=>column(name)>=0);
      if(column('title')<0||mapped.length<2||rows.length<3)continue;
      for(const cells of rows.slice(1)){
        if(cells.length!==header.length)continue;
        const labels=cells.map((cell,i)=>[rows[0][i].textContent, aliases.apply.includes(header[i])
          ? officialApply(cell.querySelector('a[href]')?.getAttribute('href')??cell.textContent,url) : cell.textContent, cell]);
        const {fields}=normalizeFields(labels);
        if(fields.title!==UNKNOWN&&hasWelfareField(fields))segments.push({fields,details:normalizeDetails(labels,fields),text:compact(cells.map(c=>c.textContent).join(' ')),scope:table});
      }
      if(segments.length>=2)break;
      segments.length=0;
    }
    if(segments.length<2){
      segments.length=0;
      const headings=[...main.querySelectorAll('h2,h3,h4')];
      for(const heading of headings){
        const box=d.createElement('div');
        for(let node=heading.nextElementSibling;node&&!/^H[1-4]$/.test(node.tagName);node=node.nextElementSibling)box.append(node.cloneNode(true));
        const {labels,explicitLinks}=collectLabels(box,url);
        if(!labels.some(([key])=>aliases.title.includes(label(key))))labels.push(['제목',heading.textContent]);
        for(const link of explicitLinks)labels.push(['신청링크',link]);
        const {fields}=normalizeFields(labels);
        if(fields.title!==UNKNOWN&&hasWelfareField(fields))segments.push({fields,details:normalizeDetails(labels,fields),text:compact(heading.textContent+' '+box.textContent),scope:heading});
      }
    }
    const titles=new Set(segments.map(segment=>compact(segment.fields.title)));
    if(segments.length<2||titles.size!==segments.length)return null;
    // Notice-wide values: read from the page with every segment removed.
    const rest=main.cloneNode(true);
    if(segments[0].scope.tagName==='TABLE')rest.querySelectorAll('table').forEach(n=>n.remove());
    else for(const heading of [...rest.querySelectorAll('h2,h3,h4')]){
      for(let node=heading.nextElementSibling;node&&!/^H[1-4]$/.test(node.tagName);){const next=node.nextElementSibling;node.remove();node=next;}
      heading.remove();
    }
    const common=collectLabels(rest,url);
    for(const link of common.explicitLinks)common.labels.push(['신청링크',link]);
    const general=normalizeFields(common.labels).fields;
    const noticeTitle=compact(main.querySelector('h1')?.textContent)||UNKNOWN;
    return segments.map(({fields,details,text})=>{
      const merged={...fields};
      for(const name of shared)if(merged[name]===UNKNOWN&&general[name]!==UNKNOWN)merged[name]=general[name];
      return {fields:merged,details:{...details,inherited:shared.filter(name=>fields[name]===UNKNOWN&&merged[name]!==UNKNOWN),noticeTitle},textHash:sha(text)};
    });
  }finally{dom.window.close();}
}
