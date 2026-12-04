import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {PUBLIC_FILES, contentType, environmentName, securityHeaders} from './public-files.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
const webPort=Number(process.env.STEPNAV_WEB_PORT||8000);
const apiPort=Number(process.env.STEPNAV_API_PORT||8001);
// Development only: the frontend is served from the working tree and /api/* is proxied to the local FastAPI.
const environment=environmentName(process.env.STEPNAV_ENV,'development');
const child=spawn(resolve(root,'.venv/bin/python'),['-m','uvicorn','backend.main:app','--host','127.0.0.1','--port',String(apiPort)],{cwd:root,stdio:'inherit',env:{...process.env,STEPNAV_ENV:environment}});
const files=new Set(['/',...PUBLIC_FILES.map(file=>'/'+file)]);
const server=createServer(async(req,res)=>{
 try{
 const url=new URL(req.url,'http://localhost');
 if(url.pathname.startsWith('/api/')||['/docs','/openapi.json'].includes(url.pathname)){
   const upstream=await fetch(`http://127.0.0.1:${apiPort}`+url.pathname+url.search,{method:req.method,headers:{'Content-Type':'application/json'},body:['GET','HEAD'].includes(req.method)?undefined:req,duplex:'half',signal:AbortSignal.timeout(10000)});
   res.writeHead(upstream.status,{'Content-Type':upstream.headers.get('Content-Type')||'application/json','Cache-Control':'no-store'});res.end(Buffer.from(await upstream.arrayBuffer()));return;
 }
 if(!files.has(url.pathname)){res.writeHead(404);res.end('Not found');return;}
 const path=url.pathname==='/'?'/index.html':url.pathname;const body=await readFile(root+path);
 // The same policy as the published Worker, so browser tests exercise the real Content-Security-Policy.
 const headers=securityHeaders(await readFile(root+'/index.html','utf8'),{environment,secure:false});
 res.writeHead(200,{...headers,'Content-Type':contentType(path),'Cache-Control':'no-store'});res.end(body);
 }catch{res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({detail:'데이터 서버에 연결할 수 없습니다.'}));}
});
server.listen(webPort,'127.0.0.1',()=>console.log(`StepNav frontend: http://127.0.0.1:${webPort}\nFastAPI backend: http://127.0.0.1:${apiPort}/docs`));
function close(){server.close();child.kill('SIGTERM');setTimeout(()=>process.exit(0),500).unref();}
process.on('SIGINT',close);process.on('SIGTERM',close);server.on('error',e=>{console.error(e.message);child.kill();process.exit(1);});child.on('error',e=>console.error(e.message));
