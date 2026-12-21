import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {dashboard,counts,event} from '../directory-metrics.mjs';
import {sampleMetrics} from '../directory-index.mjs';
import {todayKST} from '../../lib/engine.js';

async function demo(){
  const {stdout}=await promisify(execFile)('python3',['-B','-m','scripts.directory_lab'],{
    cwd:fileURLToPath(new URL('../../',import.meta.url)),timeout:10000,maxBuffer:256*1024,
    env:{PATH:process.env.PATH,PYTHONUTF8:'1',PYTHONNOUSERSITE:'1'}
  });
  const {index,diff,runs,backups,trace}=JSON.parse(stdout);
  return {...sampleMetrics(index),example:true,day:index.asOf,asOf:index.asOf,state:'ready',
    scheduler:'example',lastSuccess:runs[0].at,runs:runs.map(event),backups,trace,
    history:[{current:true,changes:counts(diff),at:runs.find(r=>r.state==='ready'&&r!==runs[0]).at}]};
}
export function labHandler(lookup,root='.run'){
  let sample,sampleDay;
  const cached=new Map();
  return async path=>{
    try{
      if(path==='/lab-api/stats'&&lookup)return [200,JSON.stringify(dashboard(lookup,root))];
      if(path==='/lab-api/stats'||path==='/lab-api/example'){
        if(!sample||sampleDay!==todayKST()){
          sampleDay=todayKST();
          sample=demo().catch(error=>{sample=null;throw error;});
        }
        return [200,JSON.stringify(await sample)];
      }
      const scenario=path.match(/^\/lab-api\/crawl\/(deadline|unknown|denied|outage)$/)?.[1];
      if(!scenario)return [404,'{}'];
      if(!cached.has(scenario)){
        const task=import('./replay.mjs').then(({replay})=>replay(scenario))
          .catch(error=>{cached.delete(scenario);throw error;});
        cached.set(scenario,task);
      }
      return [200,JSON.stringify(await cached.get(scenario))];
    }catch{return [503,'{"state":"unavailable"}'];}
  };
}
