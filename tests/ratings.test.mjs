import test from 'node:test';
import assert from 'node:assert/strict';
import {ratingsHandler,rate} from '../scripts/ratings.mjs';

const id='gov-134200005012';
function memory(){
  let state={votes:{}};
  return {
    read:async()=>structuredClone(state),
    async write(id,votes,etag){
      if(etag!==state.etag)return false;
      state={votes,etag:(etag||0)+1};
      return true;
    }
  };
}
test('two concurrent votes survive, a replacement and a cancellation affect only the voter',async()=>{
  const db=memory();
  await Promise.all([rate(db,id,'one',3),rate(db,id,'two',4)]);
  assert.deepEqual(await rate(db,id,null),{average:null,count:2,mine:0});
  assert.deepEqual(await rate(db,id,'one',5),{average:null,count:2,mine:5});
  assert.deepEqual(await rate(db,id,'one',5),{average:null,count:2,mine:5});
  assert.deepEqual(await rate(db,id,'two',0),{average:null,count:1,mine:0});
  assert.deepEqual(await rate(db,id,'one',0),{average:null,count:0,mine:0});
});
const request=async(handler,headers,policy=id,method='PUT')=>{
  const res={setHeader(name,value){this[name]=value;},writeHead(code,h){this.code=code;this.headers=h;},end(body){this.data=JSON.parse(body);}};
  await handler({url:'/api/ratings?id='+policy,method,headers:{host:'example.org',origin:'https://example.org',
    'x-stepnav-voter':'f'.repeat(32),'x-stepnav-score':'3',...headers}},res);
  return res;
};
test('reject unknown policies, invalid scores, cross-site requests and malformed keys before storage',async()=>{
  const handler=ratingsHandler({});
  assert.equal((await request(handler,{},'nonexistent')).code,404);
  assert.equal((await request(handler,{origin:'https://another.example.org'})).code,403);
  assert.equal((await request(handler,{'x-stepnav-voter':'x'})).code,400);
  assert.equal((await request(handler,{},id,'POST')).code,405);
  for(const input of ['-1','2.5','6','',undefined])assert.equal((await request(handler,{'x-stepnav-score':input})).code,400);
});
test('never return keys or the complete vote list, never cache personalized results',async()=>{
  const db=memory(),handler=ratingsHandler(db);
  const res=await request(handler,{});
  assert.equal(res.code,200);
  assert.deepEqual(res.data,{count:1,average:null,mine:3});
  assert.match(res.headers['Cache-Control'],/no-store/);
  assert.ok(!JSON.stringify(await db.read()).includes('f'.repeat(32)));
  assert.deepEqual((await request(handler,{'x-stepnav-voter':undefined},id,'GET')).data,{count:1,average:null,mine:0});
});
test('persistent conflicts are bounded and do not report success',async()=>{
  let attempts=0;
  const response=await request(ratingsHandler({...memory(),write:async()=>{attempts++;return false;}}),{});
  assert.equal(response.code,503);
  assert.equal(attempts,5);
});

test('only five or more active votes disclose the average on both reads and writes',async()=>{
  const handler=ratingsHandler(memory());
  const vote=(i,n)=>request(handler,{'x-stepnav-voter':String(i).repeat(32),'x-stepnav-score':String(n)});
  const read=async()=> (await request(handler,{'x-stepnav-voter':undefined},id,'GET')).data;
  for(let i=1;i<5;i++){
    assert.deepEqual((await vote(i,i)).data,{count:i,average:null,mine:i});
    assert.equal((await read()).average,null);
  }
  assert.deepEqual((await vote(5,5)).data,{count:5,average:3,mine:5});
  assert.deepEqual(await read(),{count:5,average:3,mine:0});
  assert.deepEqual((await vote(1,5)).data,{count:5,average:3.8,mine:5});
  assert.deepEqual((await vote(6,1)).data,{count:6,average:3.3,mine:1});
  assert.deepEqual((await vote(6,0)).data,{count:5,average:3.8,mine:0});
  assert.deepEqual((await vote(5,0)).data,{count:4,average:null,mine:0});
  assert.deepEqual(await read(),{count:4,average:null,mine:0});
});

test('a write burst is throttled before storage and votes resume after the window',async t=>{
  t.mock.timers.enable({apis:['Date'],now:50_000});
  const db=memory(),handler=ratingsHandler(db);
  const client={'x-vercel-forwarded-for':'192.0.2.10'};
  for(let i=0;i<24;i++)assert.equal((await request(handler,client)).code,200);
  const blocked=await request(handler,{...client,'x-stepnav-score':'1'});
  assert.equal(blocked.code,429);
  assert.equal(blocked['Retry-After'],'30');
  assert.equal((await request(handler,client,id,'GET')).data.mine,3);
  t.mock.timers.tick(30_000);
  assert.equal((await request(handler,{...client,'x-stepnav-score':'1'})).data.mine,1);
});
