// Dependency-free Worker bundle: all public assets are embedded, no filesystem at runtime.
import {readFileSync,mkdirSync,writeFileSync,cpSync,existsSync,unlinkSync,rmSync} from 'node:fs';
import {assertCatalog} from '../lib/catalog.js';
import {assertChangelog} from '../lib/changelog.js';
import {fixtureAssetBodies} from './fixture-assets.mjs';
import {catalogVersion} from './catalog-version.mjs';
import {PUBLIC_FILES, contentType, securityHeaders, serviceVersion, sha256} from './public-files.mjs';
import {bundledPublicEdition} from '../pipeline/editions.mjs';
// Phase 11 — STEPNAV_BUILD_EDITION=public builds the service that may be opened on a public address into dist-public/:
// the bundled catalog and its history hold only programs whose source has a confirmed permission for external use
// (pipeline/editions.mjs). Without it the build is what it always was: the full published catalog, in dist/.
const edition=process.env.STEPNAV_BUILD_EDITION||'internal';
if(!['internal','public'].includes(edition))throw Error('STEPNAV_BUILD_EDITION must be internal or public');
const fixture=process.argv.includes('--fixture');
if(fixture&&process.env.STEPNAV_BUILD_EDITION)throw Error('The fixture build is separate from the operational editions');
const out=fixture?'dist-fixture':edition==='public'?'dist-public':'dist';
const manifest=!fixture&&edition==='internal'&&existsSync('.openai/hosting.json')?JSON.parse(readFileSync('.openai/hosting.json','utf8')):null;
if(manifest?.static)throw Error('Worker deployment must not set static.directory');
const files=PUBLIC_FILES;
const version=serviceVersion();
// Each asset carries a content hash so repeat visits revalidate with a 304 instead of downloading again.
const fixtureBodies=fixture?fixtureAssetBodies():{};
const assets=Object.fromEntries(files.map(f=>{const body=fixtureBodies[f]??readFileSync(f,'utf8');return ['/'+f,{type:contentType(f),body,etag:`"${sha256(body).slice(0,32)}"`}];}));
let publicBuild=null;
if(edition==='public'){
  publicBuild=bundledPublicEdition(JSON.parse(assets['/data/catalog.json'].body),JSON.parse(readFileSync('data/pipeline/sources.json','utf8')).policies??{});
  for(const [path,value] of [['/data/catalog.json',publicBuild.catalog],['/data/catalog-changelog.json',publicBuild.changelog]]){
    const body=JSON.stringify(value)+'\n';assets[path]={...assets[path],body,etag:`"${sha256(body).slice(0,32)}"`};
  }
}
// The same bundle is promoted from staging to production; the environment name is a runtime binding (env.STEPNAV_ENV).
const pageHeaders=securityHeaders(assets['/index.html'].body,{environment:'production',secure:false});
const catalog = assertCatalog(JSON.parse(assets['/data/catalog.json'].body));
if (catalogVersion(catalog) !== catalog.dataVersion) throw Error('Run node scripts/prepare-data.mjs to regenerate the catalog');
if (catalog.dataset !== (fixture?'synthetic':'operational')) throw Error('Catalog dataset does not match the build');
const changelog = assertChangelog(JSON.parse(assets['/data/catalog-changelog.json'].body));
if (changelog.entries.at(-1)?.dataVersion !== catalog.dataVersion) throw Error('Change history does not end at the published catalog; run node scripts/prepare-data.mjs');
const strip=file=>readFileSync(file,'utf8').replace(/^import .*;$/gm,'').replace(/^export /gm,'');
// The router keeps its own scope so its private helpers never collide with engine.js names.
const engine=strip('lib/engine.js')+'\nconst {planWelfareRoutes,replanWelfareRoute,STRATEGIES,ROUTER_VERSION}=(()=>{\n'+strip('lib/welfare-router.js')+'\nreturn {planWelfareRoutes,replanWelfareRoute,STRATEGIES,ROUTER_VERSION};\n})();';
// Phase 9 — dynamic catalog. When the host binds a catalog store (env.STEPNAV_CATALOG, a key-value namespace: get(key) → text),
// the Worker serves the version the store marks as live, after checking it the way the build checks the bundled one:
// contract, operational dataset, version = hash of content, history ending at that version. If the store cannot be
// read or what it holds fails a check, the last good version stays (the bundled one if none was ever loaded).
const contracts='const {assertCatalog}=(()=>{\n'+strip('lib/catalog.js')+'\nreturn {assertCatalog};\n})();\nconst {assertChangelog}=(()=>{\n'+strip('lib/changelog.js')+'\nreturn {assertChangelog};\n})();';
const loader=`const BUNDLED={catalog:JSON.parse(assets['/data/catalog.json'].body),changelog:JSON.parse(assets['/data/catalog-changelog.json'].body),source:'bundled'};
let live=null,storeError=null,checkedAt=0;
async function versionOf(catalog){const {dataVersion,...content}=catalog;const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(content)));return content.updatedAt+'.'+[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('').slice(0,12);}
async function currentData(env){
 const store=env?.STEPNAV_CATALOG;
 if(!store||typeof store.get!=='function')return BUNDLED;
 const seconds=Number(env.STEPNAV_CATALOG_TTL_SECONDS??60),now=Date.now();
 if(checkedAt&&now-checkedAt<(seconds>=0?seconds:60)*1000)return live||BUNDLED;
 checkedAt=now;
 try{
  const text=await store.get('current');
  if(!text)throw Error('The catalog store has no live version');
  const pointer=JSON.parse(text);
  if(EDITION==='public'&&pointer.edition!=='public')throw Error('Public Worker requires the public catalog store');
  if(live&&live.catalog.dataVersion===pointer.dataVersion&&live.changelogSha===pointer.changelogSha256){storeError=null;return live;}
  const [catalogText,changelogText]=await Promise.all([store.get('catalog/'+pointer.dataVersion),store.get('changelog/'+pointer.dataVersion)]);
  if(!catalogText||!changelogText)throw Error('The live version is missing from the catalog store');
  const catalog=assertCatalog(JSON.parse(catalogText)),changelog=assertChangelog(JSON.parse(changelogText));
  if(catalog.dataset!=='operational'||catalog.dataVersion!==pointer.dataVersion||await versionOf(catalog)!==catalog.dataVersion||changelog.entries.at(-1)?.dataVersion!==catalog.dataVersion)throw Error('The published catalog failed verification');
  live={catalog,changelog,source:'published',changelogSha:pointer.changelogSha256||''};storeError=null;return live;
 }catch(error){storeError={at:new Date().toISOString(),message:String(error&&error.message||error).slice(0,160)};return live||BUNDLED;}
}`;
const worker=`${engine}\n${contracts}\nconst EDITION=${JSON.stringify(fixture?'fixture':edition)};\nconst VERSION=${JSON.stringify(version)};\nconst assets=${JSON.stringify(assets)};\n${loader}\nconst ENVIRONMENTS=['development','staging','production'];\nexport default {async fetch(request,env,ctx){\n const url=new URL(request.url);let path=url.pathname;\n const environment=ENVIRONMENTS.includes(env?.STEPNAV_ENV)?env.STEPNAV_ENV:'production';\n if(EDITION==='fixture'&&(environment!=='development'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||env?.STEPNAV_CATALOG)){
   return new Response('Fixture preview requires loopback development without a catalog binding', {status:403,headers:{'X-Robots-Tag':'noindex, nofollow'}});
 }
 const data=await currentData(env),catalog=data.catalog;\n const headers={...${JSON.stringify(pageHeaders)},...(url.protocol==='https:'?{'Strict-Transport-Security':'max-age=31536000'}:{}),...(environment==='production'?{}:{'X-Robots-Tag':'noindex, nofollow'})};\n const json=(v,status=200)=>Response.json(v,{status,headers:{...headers,'Cache-Control':'no-store'}});\n if(path==='/api/health'&&request.method==='GET')return json({status:'ok',service:'stepnav',version:VERSION,environment,storage:data.source==='published'?'catalog-store':'bundled-catalog',programs:catalog.programs.filter(p=>!p.retired).length,schools:catalog.schools.length,profileStorage:'browser-only',generatedAI:false,dataVersion:catalog.dataVersion,relations:(catalog.relations||[]).length,router:ROUTER_VERSION,dataset:catalog.dataset,updatedAt:catalog.updatedAt,dataPublishedAt:data.changelog.entries.at(-1)?.publishedAt??null,catalogSource:data.source,...(env?.STEPNAV_CATALOG&&storeError?{catalogStoreError:storeError}:{})});\n if(path==='/api/catalog'&&request.method==='GET')return json(catalog);\n if(path==='/api/schools'&&request.method==='GET')return json(catalog.schools);\n if(path==='/api/programs'&&request.method==='GET'){const school=url.searchParams.get('school_id')||'jbnu';if(!catalog.schools.some(s=>s.id===school))return json({detail:'학교를 찾을 수 없습니다.'},404);const cat=url.searchParams.get('category'),q=(url.searchParams.get('q')||'').toLowerCase();if(q.length>180)return json({detail:'검색어가 너무 깁니다.'},422);const items=catalog.programs.filter(p=>!p.retired&&programInSchool(p,school)&&(!cat||p.category===cat)&&(!q||[p.title,p.summary,...p.tags].join(' ').toLowerCase().includes(q)));return json({items,total:items.length});}\n if(path.startsWith('/api/programs/')&&request.method==='GET'){const p=catalog.programs.find(p=>p.id===decodeURIComponent(path.slice(14)));return p?json(p):json({detail:'제도를 찾을 수 없습니다.'},404);}\n if(path==='/api/evaluate'&&request.method==='POST'){
   try{
     const body=await request.text();
     if(new TextEncoder().encode(body).length>8192)return json({detail:'요청이 너무 큽니다.'},413);
     const data=JSON.parse(body);
     if(!data||typeof data.programId!=='string'||data.programId.length>100||Object.keys(data).some(k=>!['programId','profile'].includes(k)))return json({detail:'요청 형식을 확인해 주세요.'},422);
     const profile=data.profile;
     if(!profile||typeof profile!=='object'||Array.isArray(profile)||Object.keys(profile).some(k=>!['schoolId','enrollment','year','major','interests','residence','age','employment'].includes(k)))return json({detail:'상황 설정을 확인해 주세요.'},422);
     const p=catalog.programs.find(item=>item.id===data.programId);
     if(!p)return json({detail:'제도를 찾을 수 없습니다.'},404);
     const schoolId=Object.hasOwn(profile,'schoolId')?profile.schoolId:'jbnu';
     if(!catalog.schools.some(s=>s.id===schoolId)||!programInSchool(p,schoolId))return json({detail:'학교와 제도의 소속이 다릅니다.'},422);
     const school=catalog.schools.find(s=>s.id===schoolId);
     if(!['residence','age','employment'].every(k=>!Object.hasOwn(profile,k)||Object.hasOwn(regionalProfile(profile),k)))return json({detail:'상황 설정을 확인해 주세요.'},422);
     const fields={enrollment:['','enrolled','leave','graduate'],year:['','1','2','3','4','5'],major:['',...(school.profileFields?.major?.options?.map(v=>v[0])||[])]};
     if(Object.entries(fields).some(([k,values])=>Object.hasOwn(profile,k)&&!values.includes(profile[k])))return json({detail:'상황 설정을 확인해 주세요.'},422);
     const categories=catalog.categories.map(c=>c.id);
     if(Object.hasOwn(profile,'interests')&&(!Array.isArray(profile.interests)||profile.interests.length>6||profile.interests.some(v=>!categories.includes(v))))return json({detail:'관심 분야를 확인해 주세요.'},422);
     return json(evaluate(p,profile));
   }catch{return json({detail:'올바른 JSON을 입력해 주세요.'},422);}
 }\n if(path==='/api/changelog'&&request.method==='GET')return json(data.changelog);
 if(path==='/api/relations'&&request.method==='GET')return json({dataVersion:catalog.dataVersion,dataset:catalog.dataset,relations:catalog.relations||[]});
 if((path==='/api/routes/plan'||path==='/api/routes/replan')&&request.method==='POST'){
   try{
     const body=await request.text();
     if(new TextEncoder().encode(body).length>16384)return json({detail:'요청이 너무 큽니다.'},413);
     const data=JSON.parse(body);
     const replan=path.endsWith('replan');
     const invalid=()=>json({detail:'요청 형식을 확인해 주세요.'},422);
     const plain=v=>v&&typeof v==='object'&&!Array.isArray(v);
     const only=(v,keys)=>plain(v)&&Object.keys(v).every(k=>keys.includes(k));
     const strings=(v,max)=>Array.isArray(v)&&v.length<=max&&v.every(x=>typeof x==='string'&&x.length<=100);
     if(!only(data,['profile','goal','preferences','progress','now',...(replan?['previous']:[])]))return invalid();
     const profile=data.profile;
     if(!only(profile,['schoolId','enrollment','year','major','interests','residence','age','employment']))return invalid();
     const schoolId=Object.hasOwn(profile,'schoolId')?profile.schoolId:'jbnu';
     const school=catalog.schools.find(s=>s.id===schoolId);
     if(!school)return invalid();
     const majors=['',...(school.profileFields?.major?.options?.map(v=>v[0])||[])];
     if(!['residence','age','employment'].every(k=>!Object.hasOwn(profile,k)||Object.hasOwn(regionalProfile(profile),k)))return json({detail:'상황 설정을 확인해 주세요.'},422);
     const fields={enrollment:['','enrolled','leave','graduate'],year:['','1','2','3','4','5'],major:majors};
     if(Object.entries(fields).some(([k,values])=>Object.hasOwn(profile,k)&&!values.includes(profile[k])))return invalid();
     const categories=catalog.categories.map(c=>c.id);
     if(Object.hasOwn(profile,'interests')&&(!Array.isArray(profile.interests)||profile.interests.length>6||profile.interests.some(v=>!categories.includes(v))))return invalid();
     const goal=data.goal??{};
     if(!only(goal,['destination','targets','category'])||(goal.destination!==undefined&&(typeof goal.destination!=='string'||goal.destination.length>180))||(goal.targets!==undefined&&!strings(goal.targets,12))||(goal.category!==undefined&&goal.category!=='all'&&!categories.includes(goal.category)))return invalid();
     const preferences=data.preferences??{};
     if(!only(preferences,['focus','maxStops','avoid'])||(preferences.focus!==undefined&&!STRATEGIES.some(s=>s.id===preferences.focus))||(preferences.maxStops!==undefined&&preferences.maxStops!==null&&!(Number.isInteger(preferences.maxStops)&&preferences.maxStops>=1&&preferences.maxStops<=6))||(preferences.avoid!==undefined&&!strings(preferences.avoid,24)))return invalid();
     const progress=data.progress??{};
     if(!plain(progress)||Object.keys(progress).length>60||Object.values(progress).some(r=>!only(r,['phase','confirmed'])||(r.phase!==undefined&&!['ready','active','paused','rerouting','completed'].includes(r.phase))||(r.confirmed!==undefined&&!strings(r.confirmed,30))))return invalid();
     let now=new Date();
     if(data.now!==undefined){if(typeof data.now!=='string'||!/(Z|[+-]\\d{2}:\\d{2})$/.test(data.now)||!Number.isFinite(Date.parse(data.now)))return invalid();now=new Date(data.now);}
     const options={profile:{...profile,schoolId},goal,preferences,progress,now};
     if(!replan)return json(planWelfareRoutes(catalog,options));
     const previous=data.previous;
     if(!only(previous,['planId','routeId','strategy','dataVersion','goal','focus','stops','profile','createdAt'])||!strings(previous.stops,12)||(previous.profile!==undefined&&!only(previous.profile,['enrollment','year','major','residence','age','employment']))||(previous.goal!==undefined&&!only(previous.goal,['destination','targets','category'])))return invalid();
     return json(replanWelfareRoute(catalog,{...options,previous}));
   }catch{return json({detail:'올바른 JSON을 입력해 주세요.'},422);}
 }
 if(path.startsWith('/api/'))return json({detail:'존재하지 않는 API입니다.'},404);\n if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405,headers:{...headers,'Allow':'GET, HEAD'}});\n if(path==='/')path='/index.html';\n if(data.source==='published'&&(path==='/data/catalog.json'||path==='/data/catalog-changelog.json')){const own=path==='/data/catalog.json',etag='"'+data.catalog.dataVersion+'-'+data.changelogSha.slice(0,12)+(own?'c':'h')+'"',fresh={...headers,'Content-Type':assets[path].type,'Cache-Control':'no-cache','ETag':etag};if((request.headers.get('If-None-Match')||'').split(',').some(tag=>tag.trim().replace(/^W\\//,'')===etag))return new Response(null,{status:304,headers:fresh});return new Response(request.method==='HEAD'?null:JSON.stringify(own?data.catalog:data.changelog),{headers:fresh});}\n const asset=assets[path];if(!asset)return new Response('Not found',{status:404,headers});\n const cache={...headers,'Content-Type':asset.type,'Cache-Control':'no-cache','ETag':asset.etag};\n if((request.headers.get('If-None-Match')||'').split(',').some(tag=>tag.trim().replace(/^W\\//,'')===asset.etag))return new Response(null,{status:304,headers:cache});\n return new Response(request.method==='HEAD'?null:asset.body,{headers:cache});\n}};`;
// Stale outputs of earlier builds are removed, so dist/ only ever holds what this build produced.
rmSync(out+'/web',{recursive:true,force:true});rmSync(out+'/server',{recursive:true,force:true});
mkdirSync(out+'/server',{recursive:true});writeFileSync(out+'/server/index.js',worker);
if(!fixture&&edition==='internal'){mkdirSync('dist/.openai',{recursive:true});
if(manifest?.project_id)cpSync('.openai/hosting.json','dist/.openai/hosting.json');else if(existsSync('dist/.openai/hosting.json'))unlinkSync('dist/.openai/hosting.json');}
for(const f of files){mkdirSync(out+'/web/'+f.split('/').slice(0,-1).join('/'),{recursive:true});writeFileSync(out+'/web/'+f,assets['/'+f].body);}
// No timestamps or machine paths: the same sources always give the same manifest (checked by the release verification).
const buildManifest={service:'stepnav',version,dataVersion:catalog.dataVersion,dataset:catalog.dataset,catalogUpdatedAt:catalog.updatedAt,
  programs:catalog.programs.length,relations:(catalog.relations||[]).length,
  ...(fixture?{edition:'fixture'}:publicBuild?{edition:'public',sourceVersion:publicBuild.sourceVersion,withheld:publicBuild.withheld.length}:{}),
  worker:{path:'server/index.js',bytes:Buffer.byteLength(worker),sha256:sha256(worker)},
  web:files.map(f=>({path:'web/'+f,bytes:Buffer.byteLength(assets['/'+f].body),sha256:sha256(assets['/'+f].body)}))};
writeFileSync(out+'/build-manifest.json',JSON.stringify(buildManifest,null,2)+'\n');
console.log(`Built StepNav ${version} Worker${fixture?' (local synthetic fixture)':publicBuild?` (public edition: ${publicBuild.included.length} programs, ${publicBuild.withheld.length} withheld)`:''}: ${files.length} assets, ${Buffer.byteLength(worker)} bytes → ${out}/.`);
