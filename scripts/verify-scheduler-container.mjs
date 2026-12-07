// Verifies volume persistence across four local Docker containers with only synthetic data.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {sha} from '../pipeline/collector.mjs';
import {readJson,writeJson} from '../pipeline/state.mjs';
import {catalogVersion} from './catalog-version.mjs';
const out=resolve(process.argv[2] ?? 'tmp/mission02/evidence/container.json');
const scratch=resolve('tmp/mission02');
mkdirSync(scratch,{recursive:true,mode:0o700});
const work=mkdtempSync(join(scratch,'container-'));
const code=join(work,'code'), stage=join(work,'stage'), archive=join(stage,'archive');
const modules=resolve('node_modules');
const image=process.env.STEPNAV_LOCAL_IMAGE ?? 'stepnav:phase12-local';
const name='stepnav-m02-'+work.split('-').at(-1).toLowerCase();
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',timeout:30_000,stdio:['ignore','pipe','pipe']}).trim();
const state=()=>readJson(join(archive,'state.json'));
const digest=()=>sha(readFileSync(join(archive,'state.json')));
const catalog=()=>sha(readFileSync(join(stage,'data/catalog.json')));
const candidateDigest=()=>sha(JSON.stringify(state().proposals.map(({id,status,fields,decision})=>[id,status,fields,decision])));
let evidence;
try {
  for(const f of ['admin','pipeline','scripts','lib']) cpSync(f,join(code,f),{recursive:true});
  mkdirSync(join(code,'node_modules'));
  const source=readJson('data/pipeline/sources.json');
  const live=readJson('data/pipeline/staging-web-sources.json');
  const youth=source.sources.find(x=>x.id==='ontong-youth-api');
  live.sources=[{...live.sources[0],intervalMinutes:5},youth];
  live.policies['https://www.youthcenter.go.kr']=source.policies['https://www.youthcenter.go.kr'];
  const seed={...readJson('dist-public/web/data/catalog.json'),dataset:'staging'};
  seed.dataVersion=catalogVersion(seed);
  writeJson(join(stage,'data/catalog.json'),seed);
  writeJson(join(stage,'data/pipeline/staging-seed.json'),seed);
  writeJson(join(stage,'data/pipeline/sources.json'),live);
  writeJson(join(stage,'data/pipeline/link-hosts.json'),readJson('data/pipeline/link-hosts.json'));
  writeJson(join(stage,'data/pipeline/reviewed.json'),{schemaVersion:1,changes:[]});
  writeJson(join(stage,'capture/receipt.json'),{pages:2,total:101,requests:3});
  const fixture=Array.from({length:101},(_,index)=>({plcyNo:'container-'+index,plcyNm:'검증 전용 정책 '+index,
    pvsnInstGroupCd:'0054001',zipCd:index===0||index===100?'00000':'11680'}));
  for(const page of [1,2]) writeJson(join(stage,`capture/page-${page}.json`),{resultCode:200,result:{
    pagging:{totCount:101,pageNum:page,pageSize:100},youthPolicyList:fixture.slice((page-1)*100,page*100)}});
  writeFileSync(join(code,'driver.mjs'),`import {fork} from 'node:child_process';
    const child = fork('/case/code/scripts/verify-scheduler-recovery.mjs',['--worker','/case/stage/capture',...process.argv.slice(2)]);
    child.on('message',data=>console.log(JSON.stringify(data)));
    child.on('exit',code=>{process.exitCode=code??1});\n`);
  const common=['--network','none','--entrypoint','node','--user',`${process.getuid()}:${process.getgid()}`,
    '--workdir','/case/stage','--mount',`type=bind,source=${code},target=/case/code,readonly`,
    '--mount',`type=bind,source=${modules},target=/case/code/node_modules,readonly`,
    '--mount',`type=bind,source=${stage},target=/case/stage`,image,'/case/code/driver.mjs'];
  const cases=[`${name}-initial`,`${name}-killed`,`${name}-replacement`,`${name}-disabled`];
  const first=Date.parse('2026-12-07T09:00:00Z'), next=first+86_400_000;
  const baseline=catalog();
  const settled=docker('run','--name',cases[0],...common,String(first),'normal');
  assert.equal(JSON.parse(settled).tick.status,'success');
  const unchanged=digest(), candidates=candidateDigest(), lastSuccess=state().schedule.sources[youth.id].lastSuccessAt;
  const initialPending=state().proposals.length;
  const killed=docker('run','-d','--name',cases[1],...common,String(next),'interrupt');
  for(let attempt=0;attempt<80&&!docker('logs',cases[1]).includes('page-2-in-flight');attempt++) await delay(100);
  assert(docker('logs',cases[1]).includes('page-2-in-flight'));
  docker('kill',cases[1]);
  assert.equal(docker('inspect',cases[1],'--format','{{.State.ExitCode}}'),'137');
  assert.equal(digest(),unchanged);
  assert.equal(state().schedule.sources[youth.id].lastSuccessAt,lastSuccess);
  assert(existsSync(join(archive,'lock')));
  const replaced=docker('run','--name',cases[2],...common,String(next),'normal');
  assert.equal(JSON.parse(replaced).tick.status,'success');
  const replacement=docker('inspect',cases[2],'--format','{{.Id}}');
  assert.notEqual(killed,replacement);
  assert(!existsSync(join(archive,'lock')));
  assert.equal(candidateDigest(),candidates);
  const afterSuccess=state().schedule.sources[youth.id].lastSuccessAt;
  assert.equal(afterSuccess,new Date(next).toISOString());
  youth.status='suspended';
  writeJson(join(stage,'data/pipeline/sources.json'),live);
  const disabled=JSON.parse(docker('run','--name',cases[3],...common,String(next+86_400_000),'normal'));
  assert.equal(disabled.requests['https://www.youthcenter.go.kr'],undefined);
  assert.equal(candidateDigest(),candidates);
  assert.equal(state().schedule.sources[youth.id].lastSuccessAt,afterSuccess);
  assert.equal(catalog(),baseline);
  assert.equal(state().publications.filter(x=>x.trigger!=='baseline').length,0);
  evidence={mode:'real Docker containers, persistent bind mount, synthetic in-memory responses',image,network:'none',priorSuccessfulApi:lastSuccess,
    interruptedExitCode:137, stateByteIdenticalAfterKill:true, replacementWasDifferentContainer:true, staleLockCleared:true,
    newSuccessfulApi:afterSuccess, laterDisabledApiRequests:0, catalogUnchanged:true, candidatesBefore:initialPending,
    candidatesAfter:state().proposals.length, candidatesIdentical:true, persistedRuns:state().runs.length};
} catch (error) {
  const message=String(error.stderr ?? '').split('\n').filter(Boolean).slice(-12).join('\n');
  console.error(error.message.split('\n')[0],message);
  process.exitCode=1;
} finally {
  for(const id of ['initial','killed','replacement','disabled']) {
    const container=`${name}-${id}`;
    const existing=docker('ps','-a','--format','{{.Names}}').split('\n');
    if(existing.includes(container)) docker('rm','-f',container);
  }
  rmSync(work,{recursive:true,force:true});
}

if (evidence) {
  assert(!docker('ps','-a','--format','{{.Names}}').split('\n').some(container=>container.startsWith(name+'-')));
  writeJson(out,{...evidence,temporaryContainersRemoved:true});
  console.log('Container replacement verified');
}
