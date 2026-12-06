// Source survey (Phase 9). Finds the university's official sites from its own directory pages and records, for every
// site, what a collector is told before it may collect anything: robots.txt, an open-licence mark (공공누리) if the
// site shows one, a feed, and the address of its notice board. It reads at most three pages per site (robots.txt, the
// home page and one same-site redirect), keeps hashes and link addresses only — never page text — and it never turns
// a source into a collectable one: that still takes a person's permission record in the source registry.
import {JSDOM} from 'jsdom';
import {setTimeout as delay} from 'node:timers/promises';
import {UA, compact, robotsAllowed, sha} from './collector.mjs';

export const SURVEY_SCHEMA_VERSION = 1;
export const surveyPath = 'data/pipeline/source-survey.json';
export const DIRECTORY_ORIGIN = 'https://www.jbnu.ac.kr';
const OFFICIAL_HOST = /(^|\.)jbnu\.ac\.kr$/;
const NOTICE_LABEL = /^(?:학과|학부|대학|단과대학|센터)?\s*(?:공지\s*사항|공지|notice)$/i;
const TOPIC_LABELS = [['scholarship', /장학/], ['career', /취업|진로|채용/], ['counseling', /상담/], ['learning', /학습|비교과|튜터링/], ['notice', /공지/]];

/** One polite request: the collector's own User-Agent, a timeout, no redirects followed silently, a 2 MB cap. */
export async function politeGet(url, {fetcher = fetch, timeoutMs = 15000} = {}) {
  let response;
  try {
    response = await fetcher(url, {headers:{'User-Agent':UA, Accept:'text/html, text/plain'}, redirect:'manual', signal:AbortSignal.timeout(timeoutMs)});
  } catch (error) { return {error:error.name === 'TimeoutError' ? 'timeout' : (error.cause?.code || 'network')}; }
  const chunks = [];
  let size = 0;
  try {
    if (response.body && response.status === 200) for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 2_000_000) return {error:'size'};
      chunks.push(Buffer.from(chunk));
    } else await response.body?.cancel();
  } catch (error) { return {error:error.name === 'TimeoutError' ? 'timeout' : 'network'}; }   // the time limit covers the body too
  return {status:response.status, type:response.headers.get('content-type') || '', location:response.headers.get('location'), raw:Buffer.concat(chunks)};
}

/** Departments listed on one official college page of the main site: [{name, homepage}] exactly as the page links them. */
export function parseCollegePage(raw) {
  const dom = new JSDOM(raw);
  try {
    const rows = [];
    for (const link of dom.window.document.querySelectorAll('table a[title$="홈페이지 새 창 열림"][href]')) {
      const name = compact(link.getAttribute('title').replace(/홈페이지 새 창 열림$/, ''));
      const homepage = link.getAttribute('href').trim();
      if (name && /^https?:\/\//.test(homepage)) rows.push({name, homepage});
    }
    return rows;
  } finally { dom.window.close(); }
}

/** What a home page says about reuse and where its notices are. Text is inspected, not kept. */
export function inspectHomepage(raw, url, contentType = undefined) {
  // The HTTP header's charset is used when the page itself declares none; without either, bytes are not guessed as Korean.
  const dom = new JSDOM(raw, {url, ...(/^text\/html\b/i.test(contentType ?? '') ? {contentType} : {})});
  try {
    const document = dom.window.document;
    const html = raw.toString('utf8');
    const {origin} = new URL(url);
    const boards = new Map();
    for (const link of document.querySelectorAll('a[href]')) {
      const label = compact(link.textContent);
      if (!label || label.length > 20) continue;
      let target;
      try { target = new URL(link.href); } catch { continue; }
      if (target.origin !== origin || !/^\/\S+/.test(target.pathname) || target.pathname === new URL(url).pathname) continue;
      const topic = NOTICE_LABEL.test(label) ? 'notice' : TOPIC_LABELS.find(([name, pattern]) => name !== 'notice' && pattern.test(label) && /공지|안내|게시판|정보/.test(label))?.[0];
      if (!topic) continue;
      target.hash = '';
      if (!boards.has(target.href)) boards.set(target.href, {label, url:target.href, topic});
    }
    const kogl = html.match(/공공누리\s*(?:제\s*)?([1-4])\s*유형|kogl[^"'<>]{0,40}type[_-]?([1-4])/i);
    const feed = document.querySelector('link[rel="alternate"][type*="rss"], link[rel="alternate"][type*="atom"]');
    return {
      noticeBoards:[...boards.values()].slice(0, 6),
      // An open-licence mark is the only thing here that could support a permission; its absence leaves copyright as it is.
      openLicense:kogl ? {mark:'KOGL', type:Number(kogl[1] ?? kogl[2])} : /공공누리|kogl\.or\.kr/i.test(html) ? {mark:'KOGL', type:null} : null,
      copyrightNotice:/all rights reserved|무단\s*(?:전재|복제|수집)/i.test(html),
      feed:feed ? new URL(feed.getAttribute('href'), url).href : null
    };
  } finally { dom.window.close(); }
}

/** robots.txt of one origin, judged for the collector's own User-Agent and for the path it would collect. */
export async function surveyRobots(origin, {path = '/', fetcher, now = () => new Date().toISOString()} = {}) {
  const response = await politeGet(origin + '/robots.txt', {fetcher});
  const at = now();
  if (response.error) return {checkedAt:at, status:null, error:response.error, collectable:false, note:'robots.txt를 읽지 못했습니다. 읽을 수 없으면 수집하지 않습니다.'};
  if (response.status !== 200 || !/^text\/plain\b/i.test(response.type)) {
    return {checkedAt:at, status:response.status, type:response.type || null, collectable:false, note:'robots.txt가 없거나 일반 텍스트가 아닙니다. 수집기는 이런 사이트에 요청하지 않습니다.'};
  }
  try {
    const rule = robotsAllowed(new TextDecoder('utf-8', {fatal:true}).decode(response.raw), origin + path);
    return {checkedAt:at, status:200, sha256:sha(response.raw), bytes:response.raw.length, allowsCollector:rule.allowed, crawlDelaySeconds:rule.delay,
      collectable:rule.allowed && rule.delay <= 60};
  } catch (error) { return {checkedAt:at, status:200, sha256:sha(response.raw), collectable:false, note:'robots.txt를 해석하지 못했습니다: ' + error.message}; }
}

/** Surveys one official site. Never requests a site outside the university's domain, and stops at robots.txt when it forbids. */
export async function surveySite(homepage, {fetcher, wait = delay, now} = {}) {
  const listed = new URL(homepage);
  if (!OFFICIAL_HOST.test(listed.hostname)) return {listedUrl:homepage, origin:listed.origin, outsideUniversityDomain:true, robots:null, homepage:null};
  const origin = 'https://' + listed.hostname;
  const result = {listedUrl:homepage, origin, robots:await surveyRobots(origin, {fetcher, now}), homepage:null};
  if (!result.robots.collectable) return result;
  let url = listed.protocol === 'https:' && listed.pathname !== '/' ? listed.href : origin + '/';
  for (let hop = 0; hop < 2; hop++) {
    await wait(Math.max(2, result.robots.crawlDelaySeconds ?? 2) * 1000);
    const page = await politeGet(url, {fetcher});
    if (page.error) { result.homepage = {error:page.error}; return result; }
    if (page.status >= 300 && page.status < 400 && page.location && hop === 0) {
      const next = new URL(page.location, url);
      if (next.origin !== origin) { result.homepage = {status:page.status, redirectsOutside:next.origin}; return result; }
      url = next.href;
      continue;
    }
    result.homepage = page.status === 200 && /^text\/html\b/i.test(page.type)
      ? {status:200, url, sha256:sha(page.raw), ...inspectHomepage(page.raw, url, page.type)} : {status:page.status, url};
    return result;
  }
  return result;
}

/**
 * The directory step: the main site's own college pages list every department with its home page.
 * colleges: [{name, unq, homepage}] taken from the main site's menu and footer by a person.
 */
export async function discoverDirectory(colleges, {fetcher, wait = delay, onProgress = () => {}} = {}) {
  const units = [];
  for (const college of colleges) {
    const page = await politeGet(`${DIRECTORY_ORIGIN}/web/unvr/university.do?unq=${college.unq}`, {fetcher});
    const departments = page.status === 200 ? parseCollegePage(page.raw) : [];
    onProgress({college:college.name, status:page.status ?? page.error, departments:departments.length});
    units.push({...college, directoryUrl:`${DIRECTORY_ORIGIN}/web/unvr/university.do?unq=${college.unq}`, directoryStatus:page.status ?? page.error, departments});
    await wait(3000);
  }
  return units;
}

/** Runs surveySite over many sites, a few hosts at a time (each host still gets its own pauses). */
export async function surveySites(sites, {concurrency = 4, onProgress = () => {}, ...options} = {}) {
  const results = new Array(sites.length);
  let next = 0;
  await Promise.all(Array.from({length:Math.min(concurrency, sites.length)}, async () => {
    while (next < sites.length) {
      const index = next++;
      results[index] = {...sites[index], ...await surveySite(sites[index].homepage, options)};
      onProgress(results[index]);
    }
  }));
  return results;
}
