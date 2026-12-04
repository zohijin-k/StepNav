// Serves the built Worker (dist/server/index.js) over local HTTP, exactly as a Web-standard runtime would call it.
// Use it to check the production bundle in a real browser before it is deployed. Nothing is uploaded.
//   STEPNAV_ENV=staging npm run preview
import {createServer} from 'node:http';
import {gzipSync} from 'node:zlib';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {environmentName} from './public-files.mjs';

const port = Number(process.env.STEPNAV_WEB_PORT || 8080);
const environment = environmentName(process.env.STEPNAV_ENV, 'staging');
const modulePath = resolve(process.env.STEPNAV_WORKER || 'dist/server/index.js');
const compress = process.env.STEPNAV_PREVIEW_GZIP !== '0';
const worker = (await import(pathToFileURL(modulePath).href)).default;

const server = createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = new Request(`http://${req.headers.host}${req.url}`, {
      method:req.method, headers:req.headers,
      body:['GET','HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks)
    });
    const response = await worker.fetch(request, {STEPNAV_ENV:environment}, {});
    let body = Buffer.from(await response.arrayBuffer());
    const headers = Object.fromEntries(response.headers);
    // Hosting platforms compress text responses; do the same here so measured transfer sizes are realistic.
    if (compress && body.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
      body = gzipSync(body);
      headers['content-encoding'] = 'gzip';
      headers.vary = 'Accept-Encoding';
    }
    headers['content-length'] = String(body.length);
    res.writeHead(response.status, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch (error) {
    res.writeHead(500, {'Content-Type':'text/plain'});
    res.end('Preview server error');
    console.error(error);
  }
});
server.listen(port, '127.0.0.1', () => console.log(`StepNav Worker preview (${environment}): http://127.0.0.1:${port}`));
const close = () => { server.close(); setTimeout(() => process.exit(0), 200).unref(); };
process.on('SIGINT', close); process.on('SIGTERM', close);
server.on('error', error => { console.error(error.message); process.exit(1); });
