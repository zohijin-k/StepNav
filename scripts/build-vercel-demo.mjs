// Public Vercel demo (npm run build:vercel → dist/vercel). It serves only the authored fictional catalog in
// demo/catalog.mjs as static files. It never reads the operating catalog (data/catalog.json), the hand-researched
// programs, the source registry, review records or collected notices, and it stops if anything other than the
// files listed below, or any link outside the reserved demo host, reaches the output.
// Engine, router and CSS are copied byte for byte; only page copy, link targets and the catalog guard are adapted.
import {readFileSync,writeFileSync,mkdirSync,rmSync,copyFileSync,readdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {PUBLIC_FILES,serviceVersion,securityHeaders,sha256} from './public-files.mjs';
import {assertCatalog} from '../lib/catalog.js';
import {assertChangelog,diffCatalogs} from '../lib/changelog.js';
import {catalogVersion} from './catalog-version.mjs';
import catalog from '../demo/catalog.mjs';

export const VERCEL_OUT='dist/vercel';
export const DEMO_HOST='stepnav-demo.invalid';
// Hostnames that may appear in the copied code. They are comparisons or namespaces, not links the demo shows.
// demo-info.html links to the host's privacy notice and the project's issue tracker.
const CODE_HOSTS=new Set(['www.korea.kr','www.work24.go.kr','www.data.go.kr','www.w3.org']);
const INFO_HOSTS=new Set(['vercel.com','github.com']);

const out=VERCEL_OUT;
const read=f=>readFileSync(f,'utf8');
const put=(f,body)=>{const path=join(out,f);mkdirSync(dirname(path),{recursive:true});writeFileSync(path,body);};
const json=(f,value)=>put(f,JSON.stringify(value,null,2)+'\n');
const replace=(source,from,to)=>{
 if(!source.includes(from))throw Error('Demo adaptation anchor missing: '+from.slice(0,90));
 return source.replaceAll(from,to);
};

// 1. The catalog must be the authored fictional one: synthetic, demo, own ids and only the reserved demo host.
assertCatalog(catalog);
if(catalog.dataset!=='synthetic'||catalog.demo!==true||catalogVersion(catalog)!==catalog.dataVersion)throw Error('Demo-only catalog required');
const links=catalog.programs.flatMap(p=>[p.source,p.apply,...p.steps.map(s=>s.url),...(p.welfare?.references??[]),p.policy?.officialUrl,p.policy?.termsUrl].filter(Boolean));
links.push(...(catalog.relations??[]).map(r=>r.source).filter(Boolean));
if(!catalog.schools.every(s=>s.id.startsWith('synthetic-demo-'))||
   !catalog.programs.every(p=>p.synthetic===true&&p.id.startsWith('synthetic-demo-')&&p.title.startsWith('가상 ')&&p.schoolId.startsWith('synthetic-demo-'))||
   !links.every(v=>new URL(v).hostname===DEMO_HOST))throw Error('Unapproved dataset or URL');
const changelog=assertChangelog({schemaVersion:1,entries:[{dataVersion:catalog.dataVersion,previousVersion:null,recordedAt:catalog.updatedAt,basis:'공개 시연용 자체 작성 가상 예시 (운영 데이터 아님)',changes:diffCatalogs(null,catalog)}]});

rmSync(out,{recursive:true,force:true});
mkdirSync(out,{recursive:true});
// 2. Modules, styles and icon are copied unchanged. data/ is never copied from the working tree.
const copied=PUBLIC_FILES.filter(f=>!f.startsWith('data/')&&!['index.html','app.js'].includes(f));
for(const f of copied){const target=join(out,f);mkdirSync(dirname(target),{recursive:true});copyFileSync(f,target);}

// 3. Page copy: name the demo, drop the real school name, keep it out of search indexes, show a status line.
let html=read('index.html');
html=replace(html,'<meta name="description" content="교내·전북·전국 지원제도 검색과 단계별 신청 내비게이션">','<meta name="description" content="StepNav 공개 시연용 가상 데이터 · 실제 신청 불가">');
html=replace(html,'<title>StepNav · 전북대학교 제도 안내</title>','<title>StepNav · 가상 정책 데모</title>');
html=replace(html,'<strong class="school-name" id="school-name">전북대학교</strong>','<strong class="school-name" id="school-name">가상대학 · 시연</strong>');
html=replace(html,'value="jbnu">전북대학교</option>','value="synthetic-demo-univ">가상대학 · 시연</option>');
html=replace(html,'<meta name="theme-color"','<meta name="robots" content="noindex,nofollow">\n  <meta name="theme-color"');
html=replace(html,'<body>','<body><p role="status">StepNav 공개 시연용 가상 데이터 · 실제 신청 불가</p>');
if(/전북대|jbnu/i.test(html))throw Error('Real school name left in the demo page');
put('index.html',html);

// 4. App: accept only the fictional demo catalog, keep its own browser storage, send every link to the local notice.
let app=read('app.js');
app=replace(app,[
 "  const localReview=data?.dataset==='staging'&&location.hostname==='127.0.0.1'&&response.headers.get('X-StepNav-Review')==='1';",
 "  if(data?.dataset!=='operational'&&!localReview)throw new Error('Catalog is unavailable for this environment');"
].join('\n'),"  if(data?.dataset!=='synthetic'||data.demo!==true||!data.programs?.every(p=>p.synthetic===true&&p.id.startsWith('synthetic-demo-')))throw new Error('Only the public demo data can be shown');");
app=replace(app,"const storageKey='stepnav-v2';","const storageKey='stepnav-demo-v1';\n// Demo links always open the local notice page, never an actual institution.\nconst demoLink=()=>'/demo-info.html';");
app=replace(app,"schoolId:'jbnu'","schoolId:'synthetic-demo-univ'");
for(const [a,b] of [
 ['학교 제도 불러오는 중','가상 제도 불러오는 중'],
 ['공식 자료·확인일·변경 이력','시연 자료·작성일·변경 이력'],['공식 신청처','시연 안내'],['공식 페이지 다시 열기','시연 안내 다시 열기'],
 ['공식 페이지 열기','시연 안내 열기'],['공식 결과 확인','시연 안내 확인'],['공식 안내 확인','시연 안내 확인'],
 ['공식 페이지 바로가기','시연 안내 바로가기'],['공식 페이지','시연 안내'],['공식 안내에서 확인','시연 안내에서 확인'],['공식 안내','시연 안내'],
 ['담당 기관의 공식 서비스에서 각각 확인해 주세요.','이 데모에서는 진행되지 않아요.']
])app=app.replaceAll(a,b);
const hrefs=(app.match(/href="\$\{esc\(([^}\n]+)\)\}"/g)||[]).length;
if(hrefs<5)throw Error('Demo link adaptation found too few links: '+hrefs);
app=app.replace(/href="\$\{esc\(([^}\n]+)\)\}"/g,'href="${esc(demoLink($1))}"');
put('app.js',app);

// 5. Data and the static API answers behind vercel.json rewrites.
put('demo-info.html',read('demo/demo-info.html'));
json('data/catalog.json',catalog);
json('data/catalog-changelog.json',changelog);
json('api-data/health.json',{status:'ok',service:'stepnav',version:serviceVersion(),environment:'public-demo',dataset:'synthetic',demo:true,storage:'browser-only',profileStorage:'browser-only',generatedAI:false,programs:catalog.programs.length,schools:catalog.schools.length,dataVersion:catalog.dataVersion,updatedAt:catalog.updatedAt,notice:'공개 시연용 자체 작성 가상 데이터. 실제 신청 불가.'});
json('api-data/schools.json',catalog.schools);
json('api-data/programs.json',{items:catalog.programs,total:catalog.programs.length});
for(const p of catalog.programs)json(`api-data/programs/${p.id}.json`,p);

// 6. The headers vercel.json sends must be the ones the page's CSP needs.
const config=JSON.parse(read('vercel.json'));
if(config.buildCommand!=='npm run build:vercel'||config.outputDirectory!==out)throw Error('vercel.json must build this demo into '+out);
const expected=securityHeaders(html,{environment:'staging',secure:true});
const actual=Object.fromEntries(config.headers.find(r=>r.source==='/(.*)').headers.map(({key,value})=>[key,value]));
for(const [k,v] of Object.entries(expected))if(actual[k]!==v)throw Error('Vercel header mismatch: '+k);

// 7. Output check: exactly the expected files, no operating data, only allowed hosts.
const files=(base='')=>readdirSync(join(out,base),{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(join(base,e.name)):[join(base,e.name)]).sort();
const names=files();
const allowed=new Set([...copied,'index.html','app.js','demo-info.html','data/catalog.json','data/catalog-changelog.json',
 'api-data/health.json','api-data/schools.json','api-data/programs.json',...catalog.programs.map(p=>`api-data/programs/${p.id}.json`)]);
const extra=names.filter(n=>!allowed.has(n)),missing=[...allowed].filter(n=>!names.includes(n));
if(extra.length||missing.length)throw Error('Unexpected demo output: extra '+extra.join(', ')+' missing '+missing.join(', '));
for(const name of names){
 const text=read(join(out,name));
 const hosts=[...text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map(m=>m[1].toLowerCase());
 const ok=name.endsWith('.json')?h=>h===DEMO_HOST:name==='demo-info.html'?h=>INFO_HOSTS.has(h):h=>CODE_HOSTS.has(h);
 const bad=hosts.filter(h=>!ok(h));
 if(bad.length)throw Error(`Unapproved host in ${name}: ${[...new Set(bad)].join(', ')}`);
 if(name.endsWith('.json')&&/"dataset":\s*"(operational|staging)"|jbnu|전북대/i.test(text))throw Error('Operating data marker in '+name);
}
const unchanged=copied.every(f=>sha256(readFileSync(f))===sha256(readFileSync(join(out,f))));
if(!unchanged)throw Error('Engine, router or CSS changed in the demo copy');
console.log(`Vercel public demo: ${serviceVersion()} ${catalog.dataVersion}, ${catalog.programs.length} fictional programs, ${names.length} files → ${out}/ (engine/CSS unchanged: ${unchanged})`);
