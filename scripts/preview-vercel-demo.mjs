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
// Optional reference search is confined to this server. Nothing here is copied to dist.
const directory=process.argv.includes('--directory');
const lookup=directory?(await import('./directory-index.mjs')).openDirectory():null;
if(directory){
 for(const name of ['directory-browser','directory-search'])files.set('/'+name+'.js',readFileSync('scripts/'+name+'.mjs'));
 files.set('/directory.css',readFileSync('scripts/directory.css'));
 files.set('/index.html',Buffer.from(files.get('/index.html').toString().replace('<script type="module" src="app.js"></script>',
   '<link rel="stylesheet" href="/directory.css"><script type="module" src="/directory-browser.js"></script><script type="module" src="app.js"></script>')));
}
const exact=new Map(config.rewrites.filter(r=>!r.source.includes(':')).map(r=>[r.source,r.destination]));
const headers=Object.fromEntries(config.headers[0].headers.map(h=>[h.key,h.value]));
const port=Number(process.env.STEPNAV_WEB_PORT??18700);
const server=createServer((req,res)=>{
 if(directory && req.headers.host!=='127.0.0.1:'+server.address().port){
   res.writeHead(403);return res.end();
 }
 let pathname;
 try { pathname=new URL(req.url,'http://127.0.0.1').pathname; } catch {res.writeHead(400);return res.end();}

 let path=pathname==='/'?'/index.html':exact.get(pathname)||pathname;
 const detail=pathname.match(/^\/api\/programs\/(synthetic-demo-[a-z0-9-]+|welfare-[a-f0-9]{16})$/);
 if(detail)path='/api-data/programs/'+detail[1]+'.json';
 const local=directory&&path.startsWith('/local-directory/');
 if(local && req.headers['sec-fetch-site']!=='same-origin'){
   res.writeHead(403);return res.end();
 }
 if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{...headers,Allow:'GET, HEAD'});return res.end();}
 if(local||directory&&path==='/api/directory-health'){
   const key=local?path.slice('/local-directory/'.length):'health';
   const [code,body]=lookup(key,new URL(req.url,'http://127.0.0.1').searchParams.get('v'));
   res.writeHead(code,{...headers,'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
   return res.end(req.method==='HEAD'?undefined:body);
 }
 const body=files.get(path);
 if(!body){res.writeHead(404,headers);return res.end('Not found');}
 res.writeHead(200,{...headers,'Content-Type':contentType(path),...(pathname.startsWith('/api/')?{'Cache-Control':'no-store'}:{})});
 res.end(req.method==='HEAD'?undefined:body);
});
server.listen(port,'127.0.0.1',()=>console.log(`StepNav demo preview: http://127.0.0.1:${server.address().port}`));
