// Local health checks only. Never log response bodies, identifiers or secrets.
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';

export async function probe(kind,port,request=fetch){
  const paths={directory:'/api/directory-health',web:'/api/health',ops:'/healthz'};
  if(!Object.hasOwn(paths,kind)||!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid local probe');
  try{
    const response=await request('http://127.0.0.1:'+port+paths[kind],{redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!response.ok)return 'unhealthy';
    const data=await response.json();
    if(kind==='ops')return data.ok===true?'ok':'unhealthy';
    if(data.status!=='ok')return 'unhealthy';
    if(kind==='directory')return data.state==='ready'&&['watch','due'].includes(data.scheduler)?'ok':'scheduler-unconfirmed';
    if(data.service!=='stepnav'||data.environment!=='production'||data.dataset!=='operational'||!(data.programs>0))return 'wrong-edition';
    return data.catalogStoreError||data.storage!=='catalog-store'?'store-unavailable':'ok';
  }catch{return 'unreachable';}
}
export function transition(kind,previous,status){
  if(status===previous)return null;
  const event=status==='ok'?previous?'recovery':'ready':'alert';
  return {event,kind,status,at:new Date().toISOString()};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const [kind,mode]=process.argv.slice(2);
  if(!['directory','web','ops'].includes(kind)||mode&&mode!=='--watch')throw Error('monitor <directory|web|ops> [--watch]');
  const port=Number(kind==='ops'?process.env.STEPNAV_ADMIN_PORT||8090:process.env.STEPNAV_WEB_PORT||(kind==='web'?8080:18720));
  let previous;
  do{
    const status=await probe(kind,port);
    const event=transition(kind,previous,status);
    if(event)(status==='ok'?console.log:console.error)(JSON.stringify(event));
    previous=status;
    if(!mode){process.exitCode=status==='ok'?0:2;break;}
    await delay(60000);
  }while(true);
}
