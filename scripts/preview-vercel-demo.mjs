// Local equivalent of the Vercel static routes; only the generated allowlisted build is served.
import {gzip,gzipSync} from 'node:zlib';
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
const labOnly=process.argv.includes('--lab');
if(!labOnly)walk();
// Optional reference search is confined to this server. Nothing here is copied to dist.
const guide=!labOnly&&process.argv.includes('--jeonbuk')?
  (await import('./jeonbuk-guide.mjs')).openGuide(process.env.STEPNAV_GUIDE_ROOT,process.env.STEPNAV_DIRECTORY_ROOT):null;
const directory=!labOnly&&(!!guide||process.argv.includes('--directory'));
const lab=labOnly||!guide&&directory&&process.argv.includes('--metrics');
const localPreview=lab||directory;
const lookup=guide?guide.lookup:directory?(await import('./directory-index.mjs')).openDirectory(process.env.STEPNAV_DIRECTORY_ROOT):null;
const labRequest=lab?(await import('./lab/server.mjs')).labHandler(lookup,process.env.STEPNAV_DIRECTORY_ROOT):null;
if(lab){
 for(const name of ['index.html','lab.css','lab.js'])files.set(name==='index.html'?'/data-lab':'/'+name,readFileSync(new URL('./lab/'+name,import.meta.url)));
 files.set('/favicon.svg',readFileSync(new URL('../favicon.svg',import.meta.url)));
 if(labOnly)files.set('/index.html',files.get('/data-lab'));
 else files.set('/data-lab',Buffer.from(files.get('/data-lab').toString().replace('<html lang="ko">','<html lang="ko" data-local>')));
}
if(directory){
 if(files.has('/students.html'))files.set('/index.html',Buffer.from(files.get('/students.html').toString().replace(' data-students>','>')));
 for(const name of ['directory-browser','directory-search','jeonbuk-ui'])files.set('/'+name+'.js',readFileSync('scripts/'+name+'.mjs'));
 files.set('/jeonbuk-topics.js',readFileSync('scripts/jeonbuk-topics.js'));
 if(guide){
   files.set('/index.html',Buffer.from(files.get('/index.html').toString()
     .replace('<body data-student-demo>', '<body data-student-demo data-regional>')
     .replace('StepNav · 지원제도','StepNav · 전북 청년정책 내비게이션')
     .replaceAll('내 위치','내 상황')
     .replace('검색어로 직접 찾기" autocomplete','예) 전주 월세, 면접 정장" autocomplete')));
   files.set('/app.js',Buffer.from(files.get('/app.js').toString().replace('stepnav-public-sources-v1','stepnav-regional-2026-v1')
     .replaceAll('내 위치','내 상황')));
   files.set('/jeonbuk.css',readFileSync('scripts/jeonbuk.css'));
 }
 files.set('/directory.css',readFileSync('scripts/directory.css'));
 files.set('/index.html',Buffer.from(files.get('/index.html').toString()
   .replace('<script type="module" src="app.js"></script>',
   (guide?'<link rel="stylesheet" href="/jeonbuk.css">':'')+'<link rel="stylesheet" href="/directory.css"><script type="module" src="/directory-browser.js"></script><script type="module" src="app.js"></script>')));
}
// Compress the allowlisted static assets once per process, outside the request path.
const compressedFiles=new Map();
if(localPreview)for(const [name,body] of files){
  if(body.length>1024&&/\.(?:js|css|html|svg|json)$/.test(name))compressedFiles.set(name,gzipSync(body,{level:6}));
}
const exact=new Map(config.rewrites.filter(r=>!r.source.includes(':')).map(r=>[r.source,r.destination]));
const headers=Object.fromEntries(config.headers[0].headers.map(h=>[h.key,h.value]));
const port=Number(process.env.STEPNAV_WEB_PORT??(guide?18726:labOnly?18721:18700));
// The local preview never connects to production storage.
const ratings=new Map();
const localRatings=(await import('./ratings.mjs')).ratingsHandler({
  async read(id){
    return structuredClone(ratings.get(id)||{votes:{}});
  },
  async write(id,votes,etag){
    if(ratings.get(id)?.etag!==etag)return false;
    ratings.set(id,{votes,etag:(etag||0)+1});
    return true;
  }
},true);
const server=createServer(async(req,res)=>{
 if(localPreview&&req.url.length>512){res.writeHead(414);return res.end();}
 if(localPreview && req.headers.host!=='127.0.0.1:'+server.address().port){
   res.writeHead(403);return res.end();
 }
 let pathname;
 try { pathname=new URL(req.url,'http://127.0.0.1').pathname; } catch {res.writeHead(400);return res.end();}

 if(!localPreview&&pathname==='/api/ratings'&&files.has('/data/finder.json')&&req.headers.host==='127.0.0.1:'+server.address().port)return localRatings(req,res);
 let path=pathname==='/'?'/index.html':exact.get(pathname)||pathname;
 const detail=pathname.match(/^\/api\/programs\/(synthetic-demo-[a-z0-9-]+|welfare-[a-f0-9]{16})$/);
 if(detail)path='/api-data/programs/'+detail[1]+'.json';
 const acceptsGzip=(req.headers['accept-encoding']||'').split(',').some(entry=>
   /^\s*gzip\s*(?:;\s*q=(?:1(?:\.0{1,3})?|0?\.\d{1,3}))?\s*$/i.test(entry)&&
   !/=\s*0?(?:\.0*)?\s*$/.test(entry));
 const local=directory&&path.startsWith('/local-directory/');
 const stats=lab&&path.startsWith('/lab-api/');
 if((local||stats) && req.headers['sec-fetch-site']!=='same-origin'){
   res.writeHead(403);return res.end();
 }
 if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{...headers,Allow:'GET, HEAD'});return res.end();}
 if(guide&&path==='/local-directory/guide.pdf'){
   res.writeHead(200,{...headers,'Content-Type':'application/pdf','Content-Length':guide.pdf.length,
     'Cache-Control':'private, no-store','Cross-Origin-Resource-Policy':'same-origin'});
   return res.end(req.method==='HEAD'?undefined:guide.pdf);
 }
 if(stats||local||directory&&path==='/api/directory-health'){
   const key=local?path.slice('/local-directory/'.length):'health';
   let code,body;
   if(key==='metrics'){res.writeHead(404,headers);return res.end();}
   try{
     if(stats)[code,body]=await labRequest(path);
     else [code,body]=lookup(key==='index'?'summary':key,new URL(req.url,'http://127.0.0.1').searchParams.get('v'));}
   catch{code=503;body='{"status":"degraded"}';}
   const json={...headers,'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',Vary:'Accept-Encoding'};
   if(req.method==='GET'&&body.length>1024&&acceptsGzip){
     return gzip(body,{level:3},(error,compressed)=>{
       res.writeHead(code,error?json:{...json,'Content-Encoding':'gzip'});
       res.end(error?body:compressed);
     });
   }
   res.writeHead(code,json);
   return res.end(req.method==='HEAD'?undefined:body);
 }
 const body=files.get(path);
 if(!body){res.writeHead(404,headers);return res.end('Not found');}
 const compressed=compressedFiles.has(path)&&acceptsGzip;
 res.writeHead(200,{...headers,...(compressedFiles.has(path)?{Vary:'Accept-Encoding'}:{}),
   ...(compressed?{'Content-Encoding':'gzip'}:{}),'Content-Type':contentType(path==='/data-lab'?'index.html':path),...(pathname.startsWith('/api/')?{'Cache-Control':'no-store'}:{})});
 res.end(req.method==='HEAD'?undefined:compressed?compressedFiles.get(path):body);
});
server.listen(port,'127.0.0.1',()=>console.log(`StepNav demo preview: http://127.0.0.1:${server.address().port}`));
