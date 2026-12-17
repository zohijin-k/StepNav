import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {contentType,securityHeaders} from './public-files.mjs';
import {portfolio} from '../pipeline/portfolio.mjs';
import {readJson} from '../pipeline/state.mjs';

const root = 'dist/portfolio/';
const data = portfolio(process.env.STEPNAV_CAPTURE_ROOT || '..',readJson('.run/portfolio-approval.json'));
if (JSON.stringify(data) !== JSON.stringify(readJson(root+'policies.json'))) throw Error('승인 자료가 변경되었습니다. 다시 빌드하세요.');
const headers = {...securityHeaders(readFileSync(root+'index.html','utf8'),{environment:'development',secure:false}),
  'Cache-Control':'no-store','Referrer-Policy':'no-referrer'};
const allowed = new Set(['/index.html','/style.css','/app.js','/lib/portfolio.js','/policies.json','/lib/engine.js','/lib/navigation.js','/favicon.svg']);
const server = createServer((req,res) => {
  const path = req.url === '/' ? '/index.html' : req.url;
  if (!['GET','HEAD'].includes(req.method)) return res.writeHead(405,headers).end();
  if (!allowed.has(path)) return res.writeHead(404,headers).end();
  try {
    const body = readFileSync(root+path);
    res.writeHead(200,{...headers,'Content-Type':contentType(path)}).end(req.method === 'HEAD' ? undefined : body);
  } catch { res.writeHead(404,headers).end(); }
});
server.listen(Number(process.env.STEPNAV_WEB_PORT ?? 18710),'127.0.0.1',() => {
  console.log('StepNav · http://127.0.0.1:'+server.address().port);
});
