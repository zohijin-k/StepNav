// Serves the built Worker (dist/server/index.js) over local HTTP, exactly as a Web-standard runtime would call it.
// Use it to check the production bundle in a real browser before it is deployed. Nothing is uploaded.
//   STEPNAV_ENV=staging npm run preview
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {environmentName} from './public-files.mjs';
import {assertCatalog} from '../lib/catalog.js';
import {assertChangelog} from '../lib/changelog.js';
import {catalogVersion} from './catalog-version.mjs';

const port = Number(process.env.STEPNAV_WEB_PORT || 8080);
const environment = environmentName(process.env.STEPNAV_ENV, 'staging');
const modulePath = resolve(process.env.STEPNAV_WORKER || 'dist/server/index.js');
const compress = process.env.STEPNAV_PREVIEW_GZIP !== '0';
const worker = (await import(pathToFileURL(modulePath).href)).default;
const reviewDir = process.env.STEPNAV_REVIEW_DIR;
const reviewAssets = new Map();
if (reviewDir) {
  if (environment !== 'staging') throw Error('Catalog review is available only in the local staging preview');
  const read = name => JSON.parse(readFileSync(resolve(reviewDir, name), 'utf8'));
  const catalog = assertCatalog(read('catalog.json'));
  const changelog = assertChangelog(read('catalog-changelog.json'));
  if (catalog.dataset !== 'staging' || catalogVersion(catalog) !== catalog.dataVersion ||
      changelog.entries.at(-1)?.dataVersion !== catalog.dataVersion) throw Error('Invalid staging catalog or change history');
  reviewAssets.set('/api/catalog', catalog);
  reviewAssets.set('/api/changelog', changelog);
  reviewAssets.set('/api/health', {status:'ok', environment, dataset:catalog.dataset, dataVersion:catalog.dataVersion, programs:catalog.programs.length});
}

const server = createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = new Request(`http://${req.headers.host}${req.url}`, {
      method:req.method, headers:req.headers,
      body:['GET','HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks)
    });
    const path = new URL(request.url).pathname;
    const reviewRequest = Boolean(reviewDir && (path.startsWith('/api/') || path.startsWith('/data/')));
    const reviewAsset = ['GET','HEAD'].includes(request.method) ? reviewAssets.get(path) : null;
    const response = reviewRequest
      ? Response.json(reviewAsset ?? {detail:'Not available in a catalog review'}, {
        status:reviewAsset ? 200 : 404,
        headers:{'Cache-Control':'no-store', 'X-Robots-Tag':'noindex, nofollow', 'X-StepNav-Review':'1'},
      })
      : await worker.fetch(request, {STEPNAV_ENV:environment}, {});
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
server.listen(port, '127.0.0.1', () => console.log(`StepNav Worker preview (${environment}): http://127.0.0.1:${server.address().port}`));
const close = () => { server.close(); setTimeout(() => process.exit(0), 200).unref(); };
process.on('SIGINT', close); process.on('SIGTERM', close);
server.on('error', error => { console.error(error.message); process.exit(1); });
