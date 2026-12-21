import {Collector} from '../../pipeline/collector.mjs';
import {normalizeHtml} from '../../pipeline/html.mjs';
import {postKey,diffFields} from '../../pipeline/detect.mjs';
import {standardSite,fixtureRegistry,HOST,LISTING,SCHOLARSHIP,notice} from '../../tests/fixtures/pipeline/harness.mjs';

// A finite local site is the only transport. The UI cannot supply URLs, selectors or source text.
export async function replay(scenario){
  const site=standardSite();
  if(scenario==='denied')site.set(HOST+'/robots.txt',{body:'User-agent: *\nDisallow: /web/Board/\n'});
  if(scenario==='outage')site.set(SCHOLARSHIP,{status:503});
  const collector=new Collector({fetcher:site.fetcher,wait:site.wait,policies:fixtureRegistry().policies,maxRequestsPerRun:8});
  const list=await collector.collect(LISTING);
  const links=normalizeHtml(list.raw,LISTING).links;
  const unique=new Map();
  for(const {url} of links)if(!unique.has(postKey(url)))unique.set(postKey(url),url);
  const info={example:true,scenario,links:links.length,distinct:unique.size};
  const read=async url=>{
    const res=await collector.collect(url);
    const parsed=normalizeHtml(res.raw,url);
    return {fields:parsed.fields,labels:parsed.details.evidence,
      html:res.raw.toString().split('\n').filter(line=>line.startsWith('<tr>')||line.startsWith('<p>')&&!line.includes('<a ')).join('\n')};
  };
  try{
    const url=unique.get(postKey(SCHOLARSHIP));
    if(!url)throw Error('missing fixture');
    if(scenario==='unknown'){
      site.set(LISTING,{page:'listing-v2.html'});
      const revised=await collector.collect(LISTING);
      const next=normalizeHtml(revised.raw,LISTING).links.find(link=>link.url===notice(900005));
      if(!next)throw Error('missing new post');
      info.after=await read(next.url);
    }else{
      info.before=await read(url);
      site.set(url,{page:'notice-900001-v2-deadline.html'});
      info.after=await read(url);
      info.deltas=diffFields(info.before.fields,info.after.fields,Object.keys(info.before.fields));
    }
  }catch(error){
    if(error.code==='robots')info.block='robots';
    else if(error.status===503)info.block='503';
    else throw error;
  }
  return {...info,requests:site.requests.length,detailRequests:site.requests.filter(url=>url.includes('/Board/')).length};
}
