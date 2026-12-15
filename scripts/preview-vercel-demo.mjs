// Local equivalent of the Vercel static routes; only the generated allowlisted build is served.
import {createServer} from 'node:http';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {contentType} from './public-files.mjs';
const root='dist/vercel';
const config=JSON.parse(readFileSync('vercel.json','utf8'));
const files=new Map();
function walk(dir=''){
 for(const entry of readdirSync(join(root,dir),{withFileTypes:true})){
  const file=join(dir,entry.name);
  if(entry.isDirectory())walk(file);else files.set('/'+file,readFileSync(join(root,file)));
 }
}
walk();
const exact=new Map(config.rewrites.filter(r=>!r.source.includes(':')).map(r=>[r.source,r.destination]));
const headers=Object.fromEntries(config.headers[0].headers.map(h=>[h.key,h.value]));
const port=Number(process.env.STEPNAV_WEB_PORT??18700);
const server=createServer((req,res)=>{
 const pathname=new URL(req.url,'http://127.0.0.1').pathname;
 let path=pathname==='/'?'/index.html':exact.get(pathname)||pathname;
 const detail=pathname.match(/^\/api\/programs\/(synthetic-demo-[a-z0-9-]+|welfare-[a-f0-9]{16})$/);
 if(detail)path='/api-data/programs/'+detail[1]+'.json';
 const body=files.get(path);
 if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{...headers,Allow:'GET, HEAD'});return res.end();}
 if(!body){res.writeHead(404,headers);return res.end('Not found');}
 res.writeHead(200,{...headers,'Content-Type':contentType(path),...(pathname.startsWith('/api/')?{'Cache-Control':'no-store'}:{})});
 res.end(req.method==='HEAD'?undefined:body);
});
server.listen(port,'127.0.0.1',()=>console.log(`StepNav demo preview: http://127.0.0.1:${server.address().port}`));
