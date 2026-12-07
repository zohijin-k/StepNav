// Incremental Change Detection (Phase 8). Posts are identified by the ID their site gives them, so the same post
// reached through two addresses is one post; every content change is kept as a revision; and a post is only ever
// proposed as deleted after the site itself has said "not found" repeatedly over a period of time. A timeout, a
// server error, a blocked request or an unreadable page says nothing about the post and never counts towards deletion.
import {UNKNOWN} from './collector.mjs';

const POST_PATTERNS = [
  [/\/Board\/(\d+)\/detailView\.do$/, match => 'board:' + match[1]],
  [/\/appProgram\/([^/]+)\/(\d+)\/view\.do$/, match => `program:${match[1]}:${match[2]}`],
  [/\/(?:[^/]+\/)*(\d+)\/artclView\.do$/, match => 'article:' + match[1]]
];
const POST_PARAMETERS = ['bwrite_id', 'seqNo', 'articleNo', 'nttId', 'boardSeq'];

/** The site's own identifier of a post, or null when the address carries none (a fixed information page). */
export function postIdOf(value) {
  const url = new URL(value);
  if (url.origin === 'https://www.korea.kr' && url.pathname === '/news/policyNewsView.do') {
    const id = url.searchParams.get('newsId');
    return /^\d{9}$/.test(id ?? '') ? 'newsId:' + id : null;
  }
  for (const [pattern, format] of POST_PATTERNS) {
    const match = url.pathname.match(pattern);
    if (match) return format(match);
  }
  for (const name of POST_PARAMETERS) {
    const id = url.searchParams.get(name);
    if (id && /^[\w-]{1,64}$/.test(id)) return `${name}:${id}`;
  }
  return null;
}

/** One key per post: host + post ID when there is one (menu and paging parameters are ignored), else the address itself. */
export function postKey(value) {
  const url = new URL(value);
  const id = postIdOf(value);
  return id ? `${url.origin}#${id}` : url.href;
}

const MAX_REVISIONS = 50;

/**
 * Records one successful observation of a post. Returns 'new', 'modified' or 'unchanged'.
 * Earlier revisions are kept (hash, time, observation), so "what did this notice say before" stays answerable.
 */
export function trackPost(state, {url, contentHash, rawHash, observationId, now}) {
  const posts = state.posts ||= {};
  const key = postKey(url);
  const post = posts[key];
  if (!post) {
    posts[key] = {key, url, postId:postIdOf(url), firstSeenAt:now, lastSeenAt:now, lastChangedAt:now, contentHash, status:'present',
      misses:0, revisions:[{at:now, contentHash, rawHash, observationId}]};
    return 'new';
  }
  const returned = post.status !== 'present';
  Object.assign(post, {lastSeenAt:now, status:'present', misses:0});
  delete post.firstMissAt;
  if (post.contentHash === contentHash) return returned ? 'modified' : 'unchanged';
  post.contentHash = contentHash;
  post.lastChangedAt = now;
  post.revisions = [...post.revisions, {at:now, contentHash, rawHash, observationId}].slice(-MAX_REVISIONS);
  return 'modified';
}

/**
 * Records a "not found" answer (HTTP 404/410 only) and says whether the post may now be proposed as deleted.
 * policy: {minMisses, minHours}. 410 Gone is explicit and needs no waiting period.
 */
export function trackMiss(state, metadata, {url, status, now, policy}) {
  metadata.misses = (metadata.misses ?? 0) + 1;
  metadata.firstMissAt ||= now;
  const post = state.posts?.[postKey(url)];
  if (post) Object.assign(post, {misses:metadata.misses, firstMissAt:metadata.firstMissAt, status:status === 410 ? 'gone' : 'missing'});
  const hours = (Date.parse(now) - Date.parse(metadata.firstMissAt)) / 3_600_000;
  const candidate = status === 410 || metadata.misses >= policy.minMisses && hours >= policy.minHours;
  return {candidate, misses:metadata.misses, hours, reason:status === 410 ? 'gone' : candidate ? 'repeated-not-found' : 'waiting'};
}

export function clearMisses(metadata) {
  metadata.misses = 0;
  delete metadata.firstMissAt;
}

const endOf = value => Date.parse(value.includes('T') ? value : value + 'T23:59:59.999+09:00');

/** Programs of the published catalog whose application period ended in (from, to]. Time alone closes them; no data changes. */
export function closedBetween(catalog, from, to) {
  const start = from ? Date.parse(from) : -Infinity, end = Date.parse(to);
  return catalog.programs.filter(program => !program.retired && program.deadline && program.deadline !== UNKNOWN)
    .filter(program => endOf(program.deadline) > start && endOf(program.deadline) <= end)
    .map(program => ({id:program.id, title:program.title, deadline:program.deadline}));
}

/** Field-level difference between two normalized field sets, in the shape proposals already use. */
export function diffFields(before, after, names) {
  return Object.fromEntries(names.flatMap(name => {
    const old = before?.[name] || UNKNOWN, current = after?.[name] || UNKNOWN;
    return old === current ? [] : [[name, {before:old, after:current}]];
  }));
}
