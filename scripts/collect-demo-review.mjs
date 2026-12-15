// Read only the two reviewed source registrations. Never load operating catalogs or publish.
import {join} from 'node:path';
import {Collector, DATA_PORTAL, UNKNOWN} from '../pipeline/collector.mjs';
import {readRegistry, activeSources} from '../pipeline/registry.mjs';
import {externalUseFor} from '../pipeline/editions.mjs';
import {adapterFor, registerAdapter} from '../pipeline/adapters.mjs';
import {sources} from '../demo/rights.mjs';
import {ingest} from '../pipeline/ingest.mjs';
import {withState, writeJson} from '../pipeline/state.mjs';
import {nationwide} from '../pipeline/demo-review.mjs';

const dir = process.argv[2] ?? 'data/pipeline';
const root = '.run/demo-review/' + Date.now();
const newsId = new URL(sources.S04.url).searchParams.get('newsId');
const results = {};
const folder = code => join(root,code);

async function collect(code, file, environment, adapter) {
  const url = sources[code].url;
  const config = readRegistry(join(dir,file + '.json'), {environment});
  const source = activeSources(config).find(s => s.adapter === adapter &&
    (code === 'S01' ? s.url === url && s.dataset?.id === '15028252' && s.dataset.publisher === '한국장학재단'
      : s.board.noticeIds.length === 1 && s.board.noticeIds[0] === newsId));
  if (!source || !externalUseFor(config.policies,url).confirmed) throw Error(code + ' 출처 권한 미확인');
  const origin = new URL(url).origin;
  const policy = config.policies[origin];
  const {timeoutSeconds,minDelaySeconds,maxRequestsPerRun} = config.defaults;
  const limit = Math.min(maxRequestsPerRun,policy.maxRequestsPerRun ?? Infinity,8);
  const collector = new Collector({policies:{[origin]:{...policy,maxRequestsPerRun:limit}},
    minDelaySeconds:Math.max(2,minDelaySeconds), timeoutMs:Math.min(15,timeoutSeconds)*1000, maxRequestsPerRun:limit});
  const summary = results[code] = {};
  if (origin === DATA_PORTAL) {
    const csv = adapterFor(source);
    registerAdapter('review-national-csv', {kinds:['portal'],collect:csv.collect,parse(raw, _source, {response}) {
      const {records,rowCount,failures} = nationwide(raw);
      Object.assign(summary,{modified:response.modified ?? UNKNOWN,rowCount,failures});
      return {records,rowCount};
    }});
    config.sources = [{...source, adapter:'review-national-csv',rows:[],select:[],programIds:[]}];
  } else config.sources = [source];
  await withState(folder(code), async state => {
    const run = await ingest({state,root:folder(code),seed:{programs:[]},config,collector});
    const obs = state.observations.find(o=>o.sourceUrl===url);
    Object.assign(summary,{status:run.status,requests:collector.requests.get(origin),errors:run.failures,
      collectedAt:obs?.collectedAt,hash:obs?.responseHash ?? obs?.rawHash,candidates:state.proposals.length});
    if (run.status !== 'success' || !obs || !state.proposals.length) process.exitCode = 1;
  });
}

for (const args of [['S01','sources','operational','kosaf-portal-csv'],
                    ['S04','staging-web-sources','staging','korea-policy-news']]) {
  try { await collect(...args); }
  catch (error) { results[args[0]] = {status:'failed',message:error.message}; process.exitCode = 1; }
}
writeJson(join(root,'run.json'), results);
console.log(root,JSON.stringify(results).slice(0,1500));
