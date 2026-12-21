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
  assert.deepEqual(await rate(db,id,null),{average:3.5,count:2,mine:0});
  assert.deepEqual(await rate(db,id,'one',5),{average:4.5,count:2,mine:5});
  assert.deepEqual(await rate(db,id,'one',5),{average:4.5,count:2,mine:5});
  assert.deepEqual(await rate(db,id,'two',0),{average:5,count:1,mine:0});
  assert.deepEqual(await rate(db,id,'one',0),{average:null,count:0,mine:0});
});
const request=async(handler,headers,policy=id,method='PUT')=>{
  const res={writeHead(code,h){this.code=code;this.headers=h;},end(body){this.data=JSON.parse(body);}};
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
  assert.deepEqual(res.data,{count:1,average:3,mine:3});
  assert.match(res.headers['Cache-Control'],/no-store/);
  assert.ok(!JSON.stringify(await db.read()).includes('f'.repeat(32)));
  assert.deepEqual((await request(handler,{'x-stepnav-voter':undefined},id,'GET')).data,{count:1,average:3,mine:0});
});
test('persistent conflicts are bounded and do not report success',async()=>{
  let attempts=0;
  const response=await request(ratingsHandler({...memory(),write:async()=>{attempts++;return false;}}),{});
  assert.equal(response.code,503);
  assert.equal(attempts,5);
});
