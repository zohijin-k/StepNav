// Build the explicitly selected edition only. No operating files or review queues are inputs.
import {checkFinder} from './finder-release.mjs';
import {publicCatalog,notice} from './demo-release.mjs';
import {sources} from '../demo/rights.mjs';
import {readFileSync,writeFileSync,mkdirSync,rmSync,copyFileSync,readdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {PUBLIC_FILES,serviceVersion,securityHeaders,sha256} from './public-files.mjs';
import {assertCatalog} from '../lib/catalog.js';
import {assertChangelog,diffCatalogs} from '../lib/changelog.js';
import {catalogVersion} from './catalog-version.mjs';


export const VERCEL_OUT='dist/vercel';
export const DEMO_HOST='stepnav-demo.invalid';
// Hostnames that may appear in the copied code. They are comparisons or namespaces, not links the demo shows.
// demo-info.html links to the host's privacy notice and the project's issue tracker.
const CODE_HOSTS=new Set(['www.korea.kr','www.work24.go.kr','www.data.go.kr','www.w3.org']);
// Manually checked links, separate from application URLs. A revised row cannot inherit an old notice.
const extraNotices={
  "923e5030c632b126a4f0790cc8fbff2736638a0c6a4623c7c73f8594d54feaf9": {
    "label": "한국장학재단 캠프 안내",
    "day": "2026-12-21",
    "url": "https://portal.kosaf.go.kr/CO/jspAction.do?forwardOnlyFlag=Y&forwardPage=pt%2Fmk%2Fcontents%2FPTMKKsSrvMntoringCamp_01M&ignoreSession=Y&naviParam=MK030200"
  },
  "fe6f3fceb721ae7ccd7a94888070e8354c1eb78fd22c12e16f01abaf25f04c80": {
    "label": "고려대 게시 제19기 선발 공고",
    "day": "2026-12-21",
    "url": "https://siae.korea.ac.kr/bbs/cwms/507/274060/artclView.do"
  },
  "248864a69706b033b4b67a4107e5aea874ee94fbac9e9eeefb709a4508890308": {
    "label": "한국장학재단 멘토링 안내",
    "day": "2026-12-21",
    "url": "https://portal.kosaf.go.kr/CO/jspAction.do?forwardOnlyFlag=Y&forwardPage=pt%2Fmk%2Fcontents%2FPTMKKsSrvMntoringCult_01M&ignoreSession=Y&naviParam=MK%2C03%2C03%2C01"
  },
  "e57a7bc2eb004e53144062fbccc42c2ff92af4ba36017a883289decfcc75ff96": {
    "label": "영천시 대학생 지원 안내",
    "day": "2026-12-21",
    "url": "https://www.yc.go.kr/departsub/job/contents.do?mId=1706000000"
  }
};
const INFO_HOSTS=new Set(['vercel.com','github.com']);

const out=VERCEL_OUT;
const read=f=>readFileSync(f,'utf8');
const put=(f,body)=>{const path=join(out,f);mkdirSync(dirname(path),{recursive:true});writeFileSync(path,body);};
const json=(f,value)=>put(f,JSON.stringify(value,null,2)+'\n');
const replace=(source,from,to)=>{
 if(!source.includes(from))throw Error('Demo adaptation anchor missing: '+from.slice(0,90));
 return source.replaceAll(from,to);
};

// 1. Authored and reviewed editions are disjoint. Never fall back after a release error.
const release=JSON.parse(read('demo/release.json'));
const authored=release.edition==='authored';
const catalog=authored?(await import('../demo/catalog.mjs')).default:
  publicCatalog(release,JSON.parse(read('demo/approvals.json')));
assertCatalog(catalog,{publicDemo:!authored});
const notices=Object.fromEntries(Object.entries(extraNotices).filter(([revision])=>
  !authored&&catalog.programs.some(p=>p.welfare?.releaseId===revision)));
if(authored){
 if(Object.keys(release).length!==3||release.basis!=='StepNav 자체 작성 가상 예시'||
    release.sha256!==sha256(JSON.stringify(catalog)))throw Error('Unapproved dataset or URL');
 if(catalog.dataset!=='synthetic'||catalog.demo!==true||catalogVersion(catalog)!==catalog.dataVersion)throw Error('Demo-only catalog required');
 const links=catalog.programs.flatMap(p=>[p.source,p.apply,...p.steps.map(s=>s.url),...(p.welfare?.references??[]),p.policy?.officialUrl,p.policy?.termsUrl].filter(Boolean));
 links.push(...(catalog.relations??[]).map(r=>r.source).filter(Boolean));
 if(!catalog.schools.every(s=>s.id.startsWith('synthetic-demo-'))||
    !catalog.programs.every(p=>p.synthetic===true&&p.id.startsWith('synthetic-demo-')&&p.title.startsWith('가상 ')&&p.schoolId.startsWith('synthetic-demo-'))||
    !links.every(v=>new URL(v).hostname===DEMO_HOST))throw Error('Unapproved dataset or URL');
}
const changelog=assertChangelog({schemaVersion:1,entries:[{dataVersion:catalog.dataVersion,previousVersion:null,recordedAt:catalog.updatedAt,basis:authored?'공개 시연용 자체 작성 가상 예시 (운영 데이터 아님)':notice,changes:diffCatalogs(null,catalog)}]});

rmSync(out,{recursive:true,force:true});
mkdirSync(out,{recursive:true});
// 2. Modules, styles and icon are copied unchanged. data/ is never copied from the working tree.
const copied=PUBLIC_FILES.filter(f=>!f.startsWith('data/')&&!['index.html','app.js'].includes(f));
for(const f of copied){const target=join(out,f);mkdirSync(dirname(target),{recursive:true});copyFileSync(f,target);}

// 3. Only the fictional edition needs a visible warning above the app.
const banner=authored?'StepNav 공개 시연용 가상 데이터 · 실제 신청 불가':notice;
const school=catalog.schools[0];
let html=read('index.html');
html=replace(html,'<meta name="description" content="교내·전북·전국 지원제도 검색과 단계별 신청 내비게이션">','<meta name="description" content="'+banner+'">');
html=replace(html,'<title>StepNav · 전북대학교 제도 안내</title>',authored?'<title>StepNav · 가상 정책 데모</title>':'<title>StepNav · 지원제도</title>');
html=replace(html,'<strong class="school-name" id="school-name">전북대학교</strong>',authored?'<strong class="school-name" id="school-name">' + school.name + '</strong>':'');
html=replace(html,'value="jbnu">전북대학교</option>','value="'+school.id+'">'+school.name+'</option>');
html=replace(html,'<meta name="theme-color"','<meta name="robots" content="noindex,nofollow">\n  <meta name="theme-color"');
if(authored){
 html=replace(html,'<body>','<body><p role="status">'+banner+'</p>');
}else{
 html=replace(html,'<body>','<body data-student-demo>');
 html=replace(html,'학교 제도 불러오는 중','지원제도 불러오는 중');
 html=replace(html,'학교는 기본으로 설정돼요. 나머지는 아는 항목만 입력하세요. 이 브라우저에만 저장돼요.',
   '대학 구분, 학기·과정, 계열을 지원 조건과 비교해요. 입력한 내용은 이 브라우저에만 저장돼요.');
 html=replace(html,'학교·학적','학적과 과정');
 const row=field=>`<button type="button" data-action="profile-choice" data-field="${field}"><span class="profile-field-label"></span><span class="profile-field-value"></span><span data-icon="chevron"></span></button><select name="${field}" hidden></select>`;
 const start=html.indexOf('<button type="button" data-action="profile-choice" data-field="schoolId">');
 const end=html.indexOf('<label class="profile-age">',start);
 if(start<0||end<0)throw Error('Missing student profile fields');
 html=html.slice(0,start)+`
          <input type="hidden" name="schoolId" value="national-students">
          ${row('enrollment')}
          ${row('university')}
          ${row('semester')}
          ${row('discipline')}
        </div>
        <div class="profile-fields" role="group" aria-labelledby="profile-regional">
          <h3 class="profile-group-title" id="profile-regional">거주지와 활동 <span>선택</span></h3>
          ${row('province')}
          <label class="profile-age"><span>시·군·구 <small>선택</small></span><input name="district" autocomplete="off" maxlength="24" pattern="[가-힣 ]+" placeholder="예) 전주시" disabled></label>
          `+html.slice(end);
}
if(/전북대|jbnu/i.test(html))throw Error('Real school name left in the demo page');
const finderFiles=[];
let finder;
if(authored)put('index.html',html);
else{
 const emit=(name,body)=>{finderFiles.push(name);put(name,body);};
 const data=read('demo/finder.json');
 finder=checkFinder(data);
 emit('data/finder.json',data);
 emit('students.html',replace(html,'<body data-student-demo>','<body data-student-demo data-students>'));
 for(const file of ['directory-search','directory-quality','directory-browser','finder-ui']){
   const body=read('scripts/'+file+'.mjs');
   emit(file+'.js',file==='directory-browser'?replace(body,"'./jeonbuk-ui.js'","'./finder-ui.js'"):body);
 }
 emit('jeonbuk-topics.js',read('scripts/jeonbuk-topics.js'));
 emit('finder.css',['directory','jeonbuk','finder'].map(name=>read('scripts/'+name+'.css')).join('\n'));
 const page=(name,mode='')=>replace(replace(replace(replace(html,'<title>StepNav · 지원제도</title>',
   '<title>StepNav · '+name+'</title>'),'<body data-student-demo>',
   '<body data-student-demo data-finder="'+sha256(data)+'"'+mode+'>'),
   banner,name+' 내비게이션'),
   '<script type="module" src="app.js"></script>',
   '<link rel="stylesheet" href="/finder.css"><script type="module" src="/directory-browser.js"></script><script type="module" src="app.js"></script>');
 put('index.html',page('전국 복지'));
 emit('youth.html',page('전국 청년정책',' data-youth'));
 emit('jeonbuk.html',page('전북 청년정책',' data-regional'));
}

// 4. Pin the selected catalog and keep separate storage. Only fictional links go to demo-info.
let app=read('app.js');
app=replace(app,[
 "  const localReview=data?.dataset==='staging'&&location.hostname==='127.0.0.1'&&response.headers.get('X-StepNav-Review')==='1';",
 "  if(data?.dataset!=='operational'&&!localReview)throw new Error('Catalog is unavailable for this environment');"
].join('\n'),authored?"  if(data?.dataset!=='synthetic'||data.demo!==true||!data.programs?.every(p=>p.synthetic===true&&p.id.startsWith('synthetic-demo-')))throw new Error('Only the public demo data can be shown');":
  `  const permitted=${JSON.stringify(Object.values(sources))};
  if(data?.dataset!=='public-demo'||data.demo!==true||data.dataVersion!=='${catalog.dataVersion}'||
    !data.programs?.every(p=>permitted.some(r=>p.source===r.url && p.apply===r.url &&
      Object.keys(r).every(k=>p.rights?.[k]===r[k]) && p.steps.every(s=>s.url===r.url))))throw Error('Unapproved source');`);
if(authored){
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
}else{
 app=replace(app,'const additionalNotices={};','const additionalNotices='+JSON.stringify(notices)+';');
 app=replace(app,"const storageKey='stepnav-v2';","const storageKey=document.body.hasAttribute('data-finder')?'stepnav-finder-v1':'stepnav-public-sources-v1';");
 app=replace(app,"open:'접수 가능'","open:'자료상 모집 기간'");
 app=replace(app,"'jbnu'","'national-students'");
 app=replace(app,'const checked=assertCatalog(data);','const checked=assertCatalog(data,{publicDemo:true});');
 app=app.replaceAll('학교 제도','지원제도').replaceAll('교내·전북·전국 지원제도','필요한 지원제도');
}
put('app.js',app);

// 5. Data and the static API answers behind vercel.json rewrites.
if(authored)put('demo-info.html',read('demo/demo-info.html'));
json('data/catalog.json',catalog);
json('data/catalog-changelog.json',changelog);
json('api-data/health.json',{finder,status:'ok',service:'stepnav',version:serviceVersion(),environment:'public-demo',dataset:catalog.dataset,demo:true,storage:'browser-only',profileStorage:'browser-only',generatedAI:false,programs:catalog.programs.length,schools:catalog.schools.length,dataVersion:catalog.dataVersion,updatedAt:catalog.updatedAt,notice:authored?'공개 시연용 자체 작성 가상 데이터. 실제 신청 불가.':notice});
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
const allowed=new Set([...copied,...finderFiles,'index.html','app.js',...(authored?['demo-info.html']:[]),'data/catalog.json','data/catalog-changelog.json',
 'api-data/health.json','api-data/schools.json','api-data/programs.json',...catalog.programs.map(p=>`api-data/programs/${p.id}.json`)]);
const extra=names.filter(n=>!allowed.has(n)),missing=[...allowed].filter(n=>!names.includes(n));
if(extra.length||missing.length)throw Error('Unexpected demo output: extra '+extra.join(', ')+' missing '+missing.join(', '));
for(const name of names){
 const text=read(join(out,name));
 // Exempt only the exact review table, never arbitrary URLs from these domains.
 const scanned=name==='app.js'&&!authored?text.replace('const additionalNotices='+JSON.stringify(notices)+';',''):text;
 const hosts=[...scanned.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map(m=>m[1].toLowerCase());
 const ok=name==='finder-ui.js'?h=>['www.gov.kr','www.bokjiro.go.kr','www.youthcenter.go.kr','youth.wanju.go.kr'].includes(h):name.endsWith('.json')?h=>authored?h===DEMO_HOST:['www.data.go.kr','www.korea.kr'].includes(h):name==='demo-info.html'?h=>INFO_HOSTS.has(h):h=>CODE_HOSTS.has(h);
 const bad=hosts.filter(h=>!ok(h));
 if(bad.length)throw Error(`Unapproved host in ${name}: ${[...new Set(bad)].join(', ')}`);
 if(name.endsWith('.json')&&/"dataset":\s*"(operational|staging)"|jbnu|전북대/i.test(text))throw Error('Operating data marker in '+name);
}
const unchanged=copied.every(f=>sha256(readFileSync(f))===sha256(readFileSync(join(out,f))));
if(!unchanged)throw Error('Engine, router or CSS changed in the demo copy');
console.log(`Vercel public demo: ${serviceVersion()} ${catalog.dataVersion}, ${catalog.programs.length} ${release.edition} programs, ${names.length} files → ${out}/ (engine/CSS unchanged: ${unchanged})`);
