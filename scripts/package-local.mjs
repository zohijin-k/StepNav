// DEPRECATED since 1.0.0-rc.2 — use `npm run release` (scripts/release.mjs) or `npm run release:verify`.
// Kept, not removed, so earlier notes that mention `npm run package:local` still work. Its archives in output/
// are not inspected for test or private material, are not reproducible and carry no checksums or version,
// so they must not be used as a release or handed to anyone as one.
// Produce local review artifacts only. Does not initialize Git, upload, or deploy.
import {execFileSync} from 'node:child_process';
import {mkdirSync,readFileSync} from 'node:fs';
console.warn('[deprecated] npm run package:local is kept for compatibility only. Use `npm run release` for a versioned, inspected, checksummed package (release/stepnav-<version>/).');
const destinations=JSON.parse(readFileSync('data/catalog.json')).programs.length;
mkdirSync('output',{recursive:true});
execFileSync('tar',['--exclude=__pycache__','--exclude=*.pyc','-czf','output/stepnav-source.tar.gz','README.md','index.html','app.js','style.css','favicon.svg','package.json','package-lock.json','backend','lib','pipeline','data','scripts','tests','docs','submission','.gitignore']);
execFileSync('tar',['-czf','output/stepnav-web.tar.gz','-C','dist/web','.']);
execFileSync('tar',['-czf','output/stepnav-worker.tar.gz','-C','dist/server','.']);
console.log(`Local review archives prepared (${destinations} destinations) in output/ — deprecated format, not a release. No upload or deployment.`);
