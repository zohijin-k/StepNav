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
         /(^|\.)kosaf\.go\.kr$/.test(url.hostname) || url.hostname === 'www.jjec.or.kr')) return url.href;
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
export function normalizeHtml(raw,url,selector,contentType='text/html'){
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
  const labels=[];
  const valueOf=element=>element.querySelector('a[href]') && element.querySelectorAll('a[href]').length===1
    ? element.querySelector('a[href]').getAttribute('href') : element.textContent;
  const pair=(key, element)=>[key, aliases.apply.includes(label(key)) ? officialApply(valueOf(element), url) : element.textContent];
  for(const tr of main.querySelectorAll('tr')){
    const cells=[...tr.children].filter(n=>['TD','TH'].includes(n.tagName));
    for(let i=0;i+1<cells.length;i+=2)labels.push(pair(cells[i].textContent,cells[i+1]));
  }
  for(const dt of main.querySelectorAll('dt'))if(dt.nextElementSibling?.tagName==='DD')labels.push(pair(dt.textContent,dt.nextElementSibling));
  for(const el of main.querySelectorAll('p,li')){
    const m=compact(el.textContent).match(/^([^:：]{1,18})[:：]\s*(.+)$/);if(m)labels.push([m[1],m[2]]);
  }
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
  const explicitLinks=[...main.querySelectorAll('a[href]')]
    .filter(a=>/^(?:온라인 )?(?:공식 )?(?:신청|접수)(?:하기| 바로가기| 링크)$/.test(compact(a.textContent)))
    .map(a=>officialApply(a.getAttribute('href'), url)).filter(value=>value!==UNKNOWN);
  for (const link of explicitLinks) labels.push(['신청링크',link]);
  const normalized=normalizeFields(labels);
  const body=compact(main.textContent);
  dom.window.close();
  return {...normalized,links:[...new Map(links.map(l=>[l.url,l])).values()],textHash:sha(body),textLength:body.length};
}
