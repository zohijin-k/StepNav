import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

export const UA = 'StepNavWelfare/1.0 (public welfare information; operator-reviewed)';
export const UNKNOWN = 'Unknown';
export const sha = value => createHash('sha256').update(value).digest('hex');
export const compact = value => String(value ?? '').replace(/\s+/g, ' ').trim();
export const DATA_PORTAL = 'https://www.data.go.kr';
export const YOUTH_API = 'https://www.youthcenter.go.kr/go/ythip/getPlcy';
export const KOREA_BRIEFING = 'https://www.korea.kr';
export const ACCESS_RESTRICTED = Object.freeze([401, 403, 429, 503]);

export function canonicalUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !(/(^|\.)jbnu\.ac\.kr$/.test(url.hostname) || url.origin === DATA_PORTAL || url.origin === KOREA_BRIEFING || ['www.jeonju.go.kr','www.youthcenter.go.kr','www.jb2030.or.kr','www.jeonbuk.go.kr','www.kosaf.go.kr'].includes(url.hostname))) {
    throw Error('URL is outside the official collection scope');
  }
  url.hash = '';
  url.searchParams.sort();
  return url.href;
}

export function policyCovers(policy, url) {
  const {pathname} = new URL(url);
  return Boolean(policy.paths?.some(path => path === pathname || path.endsWith('/') && pathname.startsWith(path)) &&
    (policy.urls === undefined || Array.isArray(policy.urls) && policy.urls.includes(canonicalUrl(url))));
}

export function robotsAllowed(body, value) {
  const groups = [];
  let group, hasRules = false;
  for (const raw of body.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.split('#')[0].trim();
    if (!line) continue;
    const directive = line.match(/^([\w-]+)\s*:\s*(.*)$/);
    if (!directive) throw Error('Invalid robots.txt');
    const [, key, content] = directive;
    const name = key.toLowerCase();
    if (name === 'request-rate') throw Error('Unsupported robots request-rate');
    if (name === 'user-agent') {
      if (!group || hasRules) {
        group = {agents:[], rules:[], delay:0};
        groups.push(group);
        hasRules = false;
      }
      group.agents.push(content.toLowerCase());
    } else if (group && ['allow', 'disallow', 'crawl-delay'].includes(name)) {
      hasRules = true;
      if (name === 'crawl-delay') {
        if (!/^\d+(\.\d+)?$/.test(content)) throw Error('Invalid robots crawl-delay');
        group.delay = Math.max(group.delay, Number(content));
      } else if (content) {
        if (!content.startsWith('/')) throw Error('Invalid robots path');
        group.rules.push({allow:name === 'allow', path:content});
      }
    }
  }

  const product = UA.split('/')[0].toLowerCase();
  const specificity = group => Math.max(-1, ...group.agents.map(agent => agent === '*' ? 0 : agent === product ? agent.length : -1));
  const longest = Math.max(-1, ...groups.map(specificity));
  const selected = groups.filter(group => longest >= 0 && specificity(group) === longest);
  const normalizePath = path => encodeURI(path).replace(/%25([a-f0-9]{2})/gi, '%$1')
    .replace(/%[a-f0-9]{2}/gi, escape => {
      const character = String.fromCharCode(parseInt(escape.slice(1), 16));
      return /[\w.~\-]/.test(character) ? character : escape.toUpperCase();
    });
  const url = new URL(value);
  const target = normalizePath(url.pathname + url.search);
  const matches = selected.flatMap(group => group.rules).filter(({path}) => {
    const end = path.endsWith('$');
    const pattern = normalizePath(end ? path.slice(0, -1) : path).split('*')
      .map(segment => segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    return new RegExp('^' + pattern + (end ? '$' : '')).test(target);
  }).sort((a,b) => normalizePath(b.path).replace(/[*$]/g, '').length -
    normalizePath(a.path).replace(/[*$]/g, '').length || Number(b.allow) - Number(a.allow));
  return {allowed:matches[0]?.allow ?? true, delay:Math.max(2, ...selected.map(group => group.delay))};
}

export class CollectionError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function retryAfterAt(value, now) {
  if (!value) return null;
  const timestamp = /^\d+$/.test(value) ? +now + Number(value) * 1000 :
    /GMT$/i.test(value) ? Date.parse(value) : NaN;
  return Number.isFinite(timestamp) && timestamp >= +now && timestamp <= 8.64e15 ? new Date(timestamp).toISOString() : null;
}

export class Collector {
  // Phase 8: the request timeout, the minimum gap between requests to one host and the number of requests one run
  // may send to a host come from the source registry. The defaults are the values used before Phase 8.
  constructor({fetcher = fetch, wait = delay, policies = {}, timeoutMs = 15000, minDelaySeconds = 2, maxRequestsPerRun = Infinity,
    lastRequests = new Map(), now = () => new Date()} = {}) {
    this.fetcher = fetcher;
    this.provenance = fetcher === fetch ? 'live' : 'unrecorded';
    this.wait = wait;
    this.policies = policies;
    this.timeoutMs = timeoutMs;
    this.minDelaySeconds = minDelaySeconds;
    this.maxRequestsPerRun = maxRequestsPerRun;
    this.now = now;
    this.robots = new Map();
    this.last = lastRequests;
    this.suspended = new Set();
    this.requests = new Map();
  }

  async request(url, {seconds = 2, form, headers = {}} = {}) {
    const origin = new URL(url).origin;
    const sent = this.requests.get(origin) ?? 0;
    if (sent >= (this.policies[origin]?.maxRequestsPerRun ?? this.maxRequestsPerRun)) throw new CollectionError('rate', 'Request limit for this run reached: ' + origin);
    this.requests.set(origin, sent + 1);
    const remaining = (this.last.get(origin) ?? 0) + Math.max(seconds, this.minDelaySeconds) * 1000 - Date.now();
    if (remaining > 0) await this.wait(remaining);
    this.last.set(origin, Date.now());
    let response;
    try {
      response = await this.fetcher(url, {
        method:form ? 'POST' : 'GET',
        body:form && new URLSearchParams(form),
        headers:{'User-Agent':UA, Accept:'text/html, text/plain, text/csv, application/json, application/pdf, application/octet-stream',...headers},
        redirect:'manual', signal:AbortSignal.timeout(this.timeoutMs)
      });
    } catch (error) {
      throw new CollectionError(error.name === 'TimeoutError' ? 'timeout' : 'network', error.cause?.code || error.message);
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new CollectionError('redirect', 'Redirect requires source review');
    }
    const type = response.headers.get('content-type') || '';
    if (ACCESS_RESTRICTED.includes(response.status)) {
      const retryAt = response.status === 429 ? retryAfterAt(response.headers.get('retry-after'), this.now()) : null;
      await response.body?.cancel().catch(() => {});
      return {status:response.status, type, raw:Buffer.alloc(0), ...(retryAt ? {retryAt} : {})};
    }
    const limit = 4_000_000;
    if (Number(response.headers.get('content-length')) > limit) {
      await response.body?.cancel();
      throw new CollectionError('size', 'Response exceeds 4 MB');
    }
    const chunks = [];
    let size = 0;
    try {
      if (response.body) for await (const chunk of response.body) {
        size += chunk.length;
        if (size > limit) throw new CollectionError('size', 'Response exceeds 4 MB');
        chunks.push(Buffer.from(chunk));
      }
    } catch (error) {
      if (error instanceof CollectionError) throw error;
      throw new CollectionError(error.name === 'TimeoutError' ? 'timeout' : 'network', 'Response body interrupted (' + (error.cause?.code ?? error.name) + ')');
    }
    return {status:response.status, type, raw:Buffer.concat(chunks)};
  }

  suspend(origin) {
    this.suspended.add(origin);
  }

  async requestWithRetry(url, options, retry) {
    try {
      const response = await this.request(url, options);
      if (!retry || ![500, 502, 504].includes(response.status)) return {...response, attempts:1};
    } catch (error) {
      if (!retry || !['network','timeout'].includes(error.code)) throw error;
    }
    return {...await this.request(url, options), attempts:2};
  }

  async collect(value, {types = /^text\/html\b/i, form, headers, retry = false} = {}) {
    const url = canonicalUrl(value);
    const {origin, pathname} = new URL(url);
    const policy = this.policies[origin];
    if (!policy?.reviewedBy || !policy.reviewedAt || !policy.policyUrl || !policy.allowPublicCollection || !policyCovers(policy, url)) {
      throw new CollectionError('policy', policy?.reason || 'Collection permission has not been confirmed for this URL');
    }
    if (this.suspended.has(origin)) throw new CollectionError('access', 'Host stopped for this run after access restriction');
    if (!this.robots.has(origin)) this.robots.set(origin, this.requestWithRetry(origin + '/robots.txt', {}, retry));
    const directives = await this.robots.get(origin);
    // The licensed, authenticated API still carries its own path permission. RFC 9309 §2.3.1.3 covers a missing robots file.
    const missingForOfficialApi = origin + pathname === YOUTH_API && directives.status === 404;
    if (!missingForOfficialApi && (directives.status !== 200 || !/^text\/plain\b/i.test(directives.type))) {
      throw new CollectionError('robots', 'robots.txt unavailable or not plain text: ' + directives.status);
    }
    const robots = missingForOfficialApi ? {body:'', hash:null} :
      {body:new TextDecoder('utf-8', {fatal:true}).decode(directives.raw), hash:sha(directives.raw)};
    const rule = robotsAllowed(robots.body, url);
    if (!rule.allowed || rule.delay > 60) throw new CollectionError('robots', 'robots.txt restriction');
    const response = await this.requestWithRetry(url, {seconds:rule.delay, form, headers}, retry);
    if (ACCESS_RESTRICTED.includes(response.status)) this.suspend(origin);
    if (![200, 404, 410].includes(response.status)) {
      // 401/403/429/503 are access restrictions: the host is left alone for the rest of the run and nothing is retried around it.
      throw Object.assign(new CollectionError('http', 'HTTP ' + response.status), {status:response.status, restricted:ACCESS_RESTRICTED.includes(response.status),
        ...(response.retryAt ? {retryAt:response.retryAt} : {})});
    }
    if (response.status === 200 && !types.test(response.type)) {
      throw new CollectionError('content-type', 'Unexpected resource type: ' + response.type);
    }
    return {...response, url, collectedAt:this.now().toISOString(), robotsHash:robots.hash, policyUrl:policy.policyUrl,
      ...(missingForOfficialApi ? {robotsStatus:404} : {})};
  }
}
