import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
const get=path=>worker.fetch(new Request('https://stepnav.test'+path),{},{});
test('published Worker serves complete HTML and browser assets',async()=>{for(const path of['/','/app.js','/style.css','/lib/engine.js','/lib/welfare-map.js','/data/catalog.json','/favicon.svg']){const response=await get(path);assert.equal(response.status,200);assert((await response.text()).length>100);}const response=await get('/');assert.match(response.headers.get('content-type'),/text\/html/);});
test('published Worker exposes useful data APIs',async()=>{assert.equal((await(await get('/api/health')).json()).programs>=14,true);assert.equal((await(await get('/api/programs?category=aid')).json()).items.length>=2,true);assert.equal((await(await get('/api/programs/personal-counseling')).json()).id,'personal-counseling');assert.equal((await get('/api/programs/no-such-id')).status,404);});
test('published Worker evaluates profiles and handles malformed requests',async()=>{const send=body=>worker.fetch(new Request('https://stepnav.test/api/evaluate',{method:'POST',headers:{'Content-Type':'application/json'},body:typeof body==='string'?body:JSON.stringify(body)}),{},{});assert.equal((await(await send({programId:'personal-counseling',profile:{enrollment:'leave'}})).json()).status,'matched');assert.equal((await send('{')).status,422);assert.equal((await send({programId:'personal-counseling',profile:{enrollment:'nonsense'}})).status,422);});
test('published bundle does not expose source code, private files or write endpoints',async()=>{for(const path of['/backend/main.py','/.env','/.git/config','/api/no-such-api'])assert.equal((await get(path)).status,404);assert.equal((await worker.fetch(new Request('https://stepnav.test/',{method:'POST'}),{},{})).status,405);});

test('Worker exposes the catalog revision and keeps eligibility evidence and private input separate',async()=>{
  const health=await (await get('/api/health')).json();
  const catalog=await (await get('/api/catalog')).json();
  assert.equal(health.dataVersion,catalog.dataVersion);
  const send=profile=>worker.fetch(new Request('https://stepnav.test/api/evaluate',{
    method:'POST',body:JSON.stringify({programId:'medical-aid',profile})
  }),{},{});
  const result=await (await send({enrollment:'graduate'})).json();
  assert.equal(result.eligibility,'unknown');
  assert.equal(result.conditions[0].code,'documented_exception');
  const invalid=await send({interests:['arbitrary-private-value']});
  assert.equal(invalid.status,422);
  assert(!((await invalid.text()).includes('arbitrary-private-value')));
});

test('Worker serves source-backed relations and composite routes identical to the shared engine',async()=>{
  const {planWelfareRoutes,replanWelfareRoute,journeySnapshot}=await import('../lib/welfare-router.js');
  const {readFileSync}=await import('node:fs');
  const catalog=JSON.parse(readFileSync(new URL('../data/catalog.json',import.meta.url)));
  const relations=await (await get('/api/relations')).json();
  assert.equal(relations.dataset,'operational');
  assert.deepEqual(relations.relations,catalog.relations);
  const post=(path,body)=>worker.fetch(new Request('https://stepnav.test'+path,{method:'POST',body:typeof body==='string'?body:JSON.stringify(body)}),{},{});
  const body={profile:{enrollment:'enrolled',year:'2',major:'cs'},goal:{destination:'장학금'},now:'2026-12-03T10:00:00+09:00'};
  const plan=await (await post('/api/routes/plan',body)).json();
  assert.deepEqual(plan,planWelfareRoutes(catalog,{...body,profile:{schoolId:'jbnu',...body.profile},now:new Date(body.now)}));
  const previous=journeySnapshot(catalog,plan,plan.routes[0],body.profile);
  const later={...body,now:'2026-12-07T09:00:00+09:00',previous,progress:{'j-point':{phase:'paused',confirmed:['j-point-0']}}};
  const replanned=await (await post('/api/routes/replan',later)).json();
  assert.deepEqual(replanned,replanWelfareRoute(catalog,{...later,profile:{schoolId:'jbnu',...body.profile},now:new Date(later.now)}));
  assert.equal(replanned.replan.changes[0].code,'deadline_passed');
});

test('Worker routing rejects malformed or oversized input without echoing it',async()=>{
  const post=body=>worker.fetch(new Request('https://stepnav.test/api/routes/plan',{method:'POST',body:typeof body==='string'?body:JSON.stringify(body)}),{},{});
  for(const body of [{profile:{studentNumber:'private-worker-value'}},{profile:{},preferences:{focus:'private-worker-value'}},{profile:{},goal:{category:'private-worker-value'}},{profile:{},now:'2026-12-03T10:00:00'},'{']){
    const response=await post(body);
    assert.equal(response.status,422);
    assert(!(await response.text()).includes('private-worker-value'));
  }
  assert.equal((await post({profile:{},goal:{destination:'x'.repeat(20000)}})).status,413);
  assert.equal((await worker.fetch(new Request('https://stepnav.test/api/routes/replan',{method:'POST',body:JSON.stringify({profile:{},previous:{}})}),{},{})).status,422);
});
