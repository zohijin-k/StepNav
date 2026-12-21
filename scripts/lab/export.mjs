import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {labHandler} from './server.mjs';

// Only the in-memory, fixture-only handler is used. Never accept a data directory or a remote input.
export async function sampleData(){
  const handler=labHandler();
  const samples={};
  for(const path of ['stats','crawl/deadline','crawl/unknown','crawl/denied','crawl/outage']){
    const [status,json]=await handler('/lab-api/'+path);
    if(status!==200||JSON.parse(json).example!==true)throw Error('Incomplete lab sample');
    samples[path]=JSON.parse(json,(key,value)=>key==='apply'?undefined:value);
  }
  return samples;
}
export async function offlineLab(){
  const samples=await sampleData();
  const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
  const icon='data:image/svg+xml;base64,'+Buffer.from(read('../../favicon.svg')).toString('base64');
  const script=read('lab.js');
  const data=JSON.stringify(samples).replace(/</g,'\\u003c');
  const policy="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'";
  return read('index.html')
    .replace('<meta charset="utf-8">','<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'">')
    .replaceAll('/favicon.svg',icon)
    .replace('<link rel="stylesheet" href="/lab.css">',()=>'<style>'+read('lab.css')+'</style>')
    .replace('<script type="module" src="/lab.js"></script>','')
    .replace('</body>',()=>'<script type="application/json" id="lab-sample">'+data+'</script><script type="module">'+script+'</script></body>');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(process.argv[2]==='--sample'){
    const json=JSON.stringify(await sampleData(),null,2)+'\n';
    if(/https?:|jbnu|전북대|PRIVATE|\/Users|\.run/i.test(json))throw Error('Unexpected data in lab sample');
    writeFileSync(new URL('sample.json',import.meta.url),json);
    process.exit(0);
  }
  const html=await offlineLab();
  const out=join('output','data-lab');
  mkdirSync(out,{recursive:true});
  const path=join(out,'StepNav-Data-Lab.html');
  writeFileSync(path,html);
  console.log('모의 자료 전용 · '+path);
}
