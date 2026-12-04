// Isolated static Vercel demo. The rc.2 production build, engine, UI source and dataset guard remain untouched.
import {readFileSync,writeFileSync,mkdirSync,rmSync,copyFileSync,readdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {PUBLIC_FILES,serviceVersion,securityHeaders,sha256} from './public-files.mjs';
import {assertCatalog} from '../lib/catalog.js';
import {assertChangelog,diffCatalogs} from '../lib/changelog.js';
import {catalogVersion} from './catalog-version.mjs';
import catalog from '../demo/catalog.mjs';

const out='dist/vercel';
const read=f=>readFileSync(f,'utf8');
const put=(f,body)=>{const path=join(out,f);mkdirSync(dirname(path),{recursive:true});writeFileSync(path,body);};
const json=(f,value)=>put(f,JSON.stringify(value,null,2)+'\n');
const replace=(source,from,to)=>{
 if(!source.includes(from))throw Error('rc.2 demo adaptation anchor missing: '+from.slice(0,90));
 return source.replaceAll(from,to);
};
assertCatalog(catalog);
if(catalog.dataset!=='synthetic'||catalog.demo!==true||catalogVersion(catalog)!==catalog.dataVersion)throw Error('Demo-only catalog required');
if(!catalog.schools.every(s=>s.id.startsWith('synthetic-demo-'))||!catalog.programs.every(p=>p.synthetic===true&&p.id.startsWith('synthetic-demo-')&&p.title.startsWith('가상 ')&&[p.source,p.apply,...p.steps.map(s=>s.url)].every(v=>new URL(v).hostname==='stepnav-demo.invalid')))throw Error('Unapproved dataset or URL');
const changelog=assertChangelog({schemaVersion:1,entries:[{dataVersion:catalog.dataVersion,previousVersion:null,recordedAt:catalog.updatedAt,basis:'공모전 심사용 자체 작성 가상 예시 (운영 데이터 아님)',changes:diffCatalogs(null,catalog)}]});
rmSync(out,{recursive:true,force:true});
mkdirSync(out,{recursive:true});
for(const f of PUBLIC_FILES.filter(f=>!f.startsWith('data/')&&!['index.html','app.js'].includes(f))){
 const target=join(out,f);mkdirSync(dirname(target),{recursive:true});copyFileSync(f,target);
}
let html=read('index.html');
html=replace(html,'전북대학교 복지제도 검색과 단계별 신청 내비게이션','StepNav 공모전 심사용 가상 데이터 · 실제 신청 불가');
html=replace(html,'전북대학교 제도 안내','심사용 가상 제도 안내');
html=replace(html,'전북대학교','가상대학 · 시연');
html=replace(html,'value="jbnu"','value="synthetic-demo-univ"');
html=replace(html,'<p>가상 복지 지도</p>','<p>시연용 · 가상 복지 지도</p>');
html=replace(html,'<meta name="theme-color"','<meta name="robots" content="noindex,nofollow">\n  <meta name="theme-color"');
put('index.html',html);

let app=read('app.js');
app=replace(app,"const storageKey='stepnav-v2';","const storageKey='stepnav-demo-v1';\n// Demo source links always open the local disclosure page, never an actual institution.\nconst demoLink=()=> '/demo-info.html';");
app=replace(app,"schoolId:'jbnu'","schoolId:'synthetic-demo-univ'");
app=replace(app,"if(data?.dataset!=='operational')throw new Error('Only operational data can be shown');","if(data?.dataset!=='synthetic'||data.demo!==true||!data.programs?.every(p=>p.synthetic===true&&p.id.startsWith('synthetic-demo-')))throw new Error('Only the isolated judging demo data can be shown');");
app=replace(app,'학교 복지제도의 신청 순서를 지도처럼 안내해요.','공모전 심사용 가상 데이터예요. 실제 학교 제도·신청과 무관해요.');
app=replace(app,'공식 신청 페이지까지 순서대로 안내해요.','가상 신청 순서를 연습해요.');
app=replace(app,'입력한 상황을 공식 자료에 공개된 조건과 비교하고, 신청 가능 여부와 처리 결과는 학교 공식 서비스에서 확인할 수 있어요.','입력한 상황을 자체 작성한 가상 조건과 비교해요. 실제 학교 공식 서비스가 아니며 신청·선발·지급은 하지 않아요.');
app=replace(app,'제도별 신청 정보에서 공식 자료와 확인일을 볼 수 있어요.','제도별 신청 정보에서 시연 자료를 볼 수 있어요.');
app=replace(app,'제도 정보는 학교·기관 공식 안내를 확인해 정리했어요. 새 공식 공지는 검토를 거친 뒤에만 반영하고, 확인되지 않은 항목은 ‘공식 안내에서 확인’으로 남겨요. 확인일로부터 ${STALE_AFTER_DAYS}일이 지난 제도는 ‘확인 후 경과’로 표시해요.','모든 제도·일정·조건은 공모전 출품작 기능 시연을 위해 자체 작성한 가상 예시예요. 실제 운영 카탈로그나 공식 공지 원문은 포함하지 않았어요.');
app=replace(app,'공식 페이지를 열면 해당 기관의 사이트로 이동하며, 그곳에서는 그 기관의 개인정보 처리방침이 적용돼요.','시연 안내 링크는 같은 사이트의 안내 페이지로 이동하며 실제 신청은 하지 않아요. 호스팅(Vercel)은 IP 등 접속 정보를 처리할 수 있어요.');
app=replace(app,'<h3>학교 제도와 신청</h3>','<h3>공모전 심사용 · 비공식 가상 데모</h3>');
// Only presentation copy and link targets in the generated demo are adapted. All rule/route logic stays byte-identical.
for (const [a,b] of [['공식 자료·확인일·변경 이력','시연 자료·작성일·변경 이력'],['공식 신청처','시연 안내'],['공식 페이지 다시 열기','시연 안내 다시 열기'],['공식 페이지 열기','시연 안내 열기'],['공식 결과 확인','시연 안내 확인'],['공식 안내 확인','시연 안내 확인'],['공식 페이지 바로가기','시연 안내 바로가기'],['공식 페이지','시연 안내'],['공식 안내에서 확인','시연 안내에서 확인'],['공식 안내','시연 안내'],['공식 신청·선발 결과는 각 제도에서 확인','실제 신청·선발 없음'],['공식 접수·결과 미확인','실제 접수·결과 없음']])if(app.includes(a))app=app.replaceAll(a,b);
app=app.replace(/href="\$\{esc\(([^}\n]+)\)\}"/g,'href="${esc(demoLink($1))}"');
put('app.js',app);
put('demo-info.html',read('demo/demo-info.html'));
json('data/catalog.json',catalog);
json('data/catalog-changelog.json',changelog);
json('api-data/health.json',{status:'ok',service:'stepnav',version:serviceVersion(),environment:'judging-demo',dataset:'synthetic',demo:true,storage:'browser-only',profileStorage:'browser-only',generatedAI:false,programs:catalog.programs.length,schools:catalog.schools.length,dataVersion:catalog.dataVersion,updatedAt:catalog.updatedAt,notice:'공모전 심사용 자체 작성 가상 데이터. 실제 신청 불가.'});
json('api-data/schools.json',catalog.schools);
json('api-data/programs.json',{items:catalog.programs,total:catalog.programs.length});
for(const p of catalog.programs)json(`api-data/programs/${p.id}.json`,p);

const config=JSON.parse(read('vercel.json'));
const expected=securityHeaders(html,{environment:'staging',secure:true});
const actual=Object.fromEntries(config.headers.find(r=>r.source==='/(.*)').headers.map(({key,value})=>[key,value]));
for(const [k,v] of Object.entries(expected))if(actual[k]!==v)throw Error('Vercel header mismatch: '+k);
const files=(base='')=>readdirSync(join(out,base),{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(join(base,e.name)):[join(base,e.name)]).sort();
const names=files();
if(names.some(x=>/research|reviewed|fixture|\.env|\.run|sqlite|\.mp4|\.png|backend|pipeline|tests/i.test(x)))throw Error('Unexpected private file in demo build');
console.log('Vercel judging demo:',serviceVersion(),catalog.dataVersion,catalog.programs.length,'fictional programs,',names.length,'files');
console.log('Core modules and CSS are unchanged:',PUBLIC_FILES.filter(f=>f.startsWith('lib/')||f==='style.css').every(f=>sha256(readFileSync(f))===sha256(readFileSync(join(out,f)))));
