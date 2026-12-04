import {canonicalUrl} from './collector.mjs';
import {readJson, writeJson} from './state.mjs';
import {manualCatalog} from '../scripts/prepare-data.mjs';

const path = 'data/pipeline/sources.json';
const config = readJson(path);
const sources = new Map(config.sources.map(source => [canonicalUrl(source.url),source]));
for (const program of manualCatalog().programs) {
  const url = canonicalUrl(program.source);
  const source = sources.get(url) || {url, kind:'detail', programIds:[]};
  if (!source.programIds.includes(program.id)) source.programIds.push(program.id);
  sources.set(url, source);
}
writeJson(path, {...config, sources:[...sources.values()]});
