import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

// Never use arbitrary request input as a storage path.
const PUBLIC_MINIMUM=5;
let policies;
const digest=value=>createHash('sha256').update(value).digest('hex');
const own=(votes,key)=>key?votes[key]||0:0;
function summary(votes,key){
  const scores=Object.values(votes);
  const count=scores.length;
  return {count,average:count>=PUBLIC_MINIMUM?Math.round(scores.reduce((a,b)=>a+b,0)*10/count)/10:null,mine:own(votes,key)};
}

export async function rate(storage,id,key,score){
  // A stale write or a competing first insert must restart from fresh data.
  for(let attempt=0;attempt<5;attempt++){
    const {votes,etag}=await storage.read(id);
    if(score===undefined||score===own(votes,key))return summary(votes,key);
    if(score===0)delete votes[key];
    else votes[key]=score;
    if(await storage.write(id,votes,etag))return summary(votes,key);
  }
  throw Error('Busy');
}

// Short bursts only. Browser keys provide deduplication, not proof of identity.
const bursts=new Map();
function retryDelay(req){
  const now=Date.now();
  const ip=req.headers['x-vercel-forwarded-for']||req.socket?.remoteAddress||'';
  const key=digest(ip);
  let window=bursts.get(key);
  if(!window||window.end<=now){
    if(bursts.size>=4096)bursts.delete(bursts.keys().next().value);
    window={count:0,end:now+30000};
    bursts.set(key,window);
  }
  return ++window.count>24?Math.ceil((window.end-now)/1000):0;
}

export function ratingsHandler(storage,local=false){
  return async(req,res)=>{
    const send=(status,data={})=>{
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
      res.end(JSON.stringify(data));
    };
    try{
      const writing=req.method==='PUT';
      if(!writing&&req.method!=='GET')return send(405);
      const params=new URL(req.url,'http://localhost').searchParams;
      const id=params.get('id');
      policies??=new Set(JSON.parse(readFileSync(new URL('../demo/finder.json',import.meta.url),'utf8')).rows.map(r=>r[0]));
      if(!policies.has(id))return send(404);
      const token=req.headers['x-stepnav-voter'];
      if((writing||token!==undefined)&&!/^([a-f0-9]{32})$/.test(token))return send(400);
      let score;
      if(writing){
        if(req.headers.origin!==(local?'http://':'https://')+req.headers.host||
           (req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin'))return send(403);
        const input=req.headers['x-stepnav-score'];
        if(!/^[0-5]$/.test(input))return send(400);
        const wait=retryDelay(req);
        if(wait){
          res.setHeader('Retry-After',String(wait));
          return send(429);
        }
        score=Number(input);
      }
      const key=token?digest(id+':'+token):null;
      send(200,await rate(storage,id,key,score));
    }catch{send(503);}
  };
}
