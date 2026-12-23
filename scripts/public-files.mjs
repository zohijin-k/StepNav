// The single list of files a browser may receive. Shared by the dev server, the Worker build,
// the static build and the release packager, so a new module is published (or withheld) everywhere at once.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

export const PUBLIC_FILES = Object.freeze([
  'index.html','style.css','app.js','favicon.svg',
  'lib/ui/icons.js','lib/ui/markup.js','lib/ui/program.js',
  'lib/student-profile.js','lib/agency-records.js','lib/discovery.js',
  'lib/ui/student-form.js','lib/ui/route-plan.js',
  'lib/planner.js','lib/engine.js','lib/catalog.js','lib/navigation.js','lib/welfare-map.js','lib/welfare-router.js','lib/changelog.js',
  'data/catalog.json','data/catalog-changelog.json'
]);
export const CONTENT_TYPES = Object.freeze({html:'text/html', css:'text/css', js:'text/javascript', svg:'image/svg+xml', json:'application/json'});
export const contentType = file => `${CONTENT_TYPES[file.split('.').pop()] || 'text/plain'}; charset=utf-8`;
export const sha256 = data => createHash('sha256').update(data).digest('hex');

/** package.json is the only place the service version is written. */
export const serviceVersion = (root = '.') => JSON.parse(readFileSync(`${root}/package.json`, 'utf8')).version;

/**
 * Content-Security-Policy of the page. index.html carries it as a <meta> so static hosting is covered too;
 * servers repeat it as a header and add the directives a <meta> cannot express.
 * Throws when the policy no longer matches the one inline script (the theme bootstrap).
 */
export function contentSecurityPolicy(html) {
  const meta = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  if (!meta) throw Error('index.html must declare its Content-Security-Policy');
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
  const hashes = inline.map(code => `'sha256-${createHash('sha256').update(code).digest('base64')}'`);
  const declared = meta[1].match(/'sha256-[^']+'/g) || [];
  if (hashes.length !== declared.length || hashes.some(hash => !declared.includes(hash))) {
    throw Error(`index.html inline script changed; update the CSP hash to ${hashes.join(' ')}`);
  }
  if (meta.index > html.indexOf('<script')) throw Error('The CSP <meta> must precede every script');
  return `${meta[1]}; frame-ancestors 'none'`;
}

/** Headers every HTML/asset response carries. `environment` other than production is kept out of search indexes. */
export function securityHeaders(html, {environment = 'production', secure = true} = {}) {
  return {
    'Content-Security-Policy': contentSecurityPolicy(html),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    ...(secure ? {'Strict-Transport-Security': 'max-age=31536000'} : {}),
    ...(environment === 'production' ? {} : {'X-Robots-Tag': 'noindex, nofollow'})
  };
}

export const ENVIRONMENTS = Object.freeze(['development','staging','production']);
export function environmentName(value, fallback = 'production') {
  const name = value || fallback;
  if (!ENVIRONMENTS.includes(name)) throw Error(`STEPNAV_ENV must be one of ${ENVIRONMENTS.join(', ')}`);
  return name;
}
