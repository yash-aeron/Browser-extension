// Pure auto-import planner: given the solves an API returned for one
// platform and the current items, decide which problems to ADD and which
// existing ones count as REVIEWED. No chrome.*, no fetch — the module layer
// (modules/solved-sync.js) fetches, then applies the plan inside mutate().
//
// A "solve" is the normalized shape every adapter produces:
//   { platform, title, url, difficulty, solvedAt }
// Problems are identified by a key derived from their URL, so problems you
// added by hand (any URL variant of the same problem) are recognized too.

import { createProblem } from './schema.js';
import { effectiveLadder, nextReview } from './spaced-repetition.js';
import { endOfLocalDay } from './time.js';

export const SOLVED_PLATFORMS = ['leetcode', 'codeforces', 'gfg'];

/** First sync of a handle imports at most this many recent solves per platform… */
export const HISTORY_LIMIT = 50;
/** …and spreads their first reviews over the coming days, this many per day. */
export const HISTORY_PER_DAY = 5;

/**
 * Canonical problem key from a URL, or null for unknown sites:
 *   leetcode:two-sum · codeforces:1900/C · gfg:kadanes-algorithm-1587115620
 */
export function problemKeyFromUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const path = u.pathname;

  if (host === 'leetcode.com' || host.endsWith('.leetcode.com')) {
    const m = /^\/problems\/([^/]+)/.exec(path);
    return m ? `leetcode:${m[1].toLowerCase()}` : null;
  }
  if (host === 'codeforces.com' || host.endsWith('.codeforces.com')) {
    const m =
      /^\/problemset\/problem\/(\d+)\/([A-Za-z0-9]+)/.exec(path) ||
      /^\/(?:contest|gym)\/(\d+)\/problem\/([A-Za-z0-9]+)/.exec(path);
    return m ? `codeforces:${m[1]}/${m[2].toUpperCase()}` : null;
  }
  if (host === 'geeksforgeeks.org' || host.endsWith('.geeksforgeeks.org')) {
    const m = /^\/problems\/([^/]+)/.exec(path);
    return m ? `gfg:${m[1].toLowerCase()}` : null;
  }
  return null;
}

const PROFILE_PATTERNS = {
  leetcode: [/leetcode\.com\/(?:u\/)?([^/?#]+)/i],
  codeforces: [/codeforces\.com\/profile\/([^/?#]+)/i],
  gfg: [/geeksforgeeks\.org\/(?:user|profile)\/([^/?#]+)/i],
};

/** Accept a bare username or a pasted profile URL; returns the trimmed handle. */
export function normalizeHandle(platform, input) {
  const text = String(input || '').trim();
  if (!text) return '';
  for (const re of PROFILE_PATTERNS[platform] || []) {
    const m = re.exec(text);
    if (m) return decodeURIComponent(m[1]);
  }
  return text.replace(/^@/, '');
}

/**
 * Plan one platform's import.
 *
 * @param {object} p
 * @param {object[]} p.items       current items (only problems are looked at)
 * @param {object[]} p.solves      normalized solves from the adapter
 * @param {number}   p.cursor      newest solvedAt already processed (ms; 0 = none)
 * @param {boolean}  p.firstSync   handle just connected → import recent history
 * @param {number[]} p.globalLadder
 * @param {number}   p.nowMs
 * @param {string}   p.tz
 * @returns {{ newItems: object[], reviews: {itemId, patch}[], cursor: number }}
 *
 * firstSync: the HISTORY_LIMIT most recent distinct problems not already
 *   tracked are added, first reviews staggered HISTORY_PER_DAY per day from
 *   tomorrow (so a big history doesn't all fall due at once). No reviews.
 * Later syncs: only solves newer than `cursor`. Unknown problem → added,
 *   anchored at its solve time. Known problem that is due today/overdue and
 *   was solved after its last review → graded 'reviewed'. Not-yet-due or
 *   archived problems are left alone (archiving means "stop tracking").
 */
export function planImport({ items, solves, cursor = 0, firstSync, globalLadder, nowMs, tz }) {
  // One entry per problem: the latest accepted solve wins.
  const latest = new Map();
  for (const s of solves || []) {
    if (!s || !Number.isFinite(s.solvedAt)) continue;
    const key = problemKeyFromUrl(s.url);
    if (!key) continue;
    const prev = latest.get(key);
    if (!prev || s.solvedAt > prev.solvedAt) latest.set(key, { ...s, key });
  }

  const known = new Map();
  for (const it of items || []) {
    if (it.type !== 'problem') continue;
    const key = problemKeyFromUrl(it.url);
    if (key && !known.has(key)) known.set(key, it);
  }

  const ordered = [...latest.values()].sort((a, b) => b.solvedAt - a.solvedAt);
  const newestSolve = ordered.length ? ordered[0].solvedAt : 0;
  const nextCursor = Math.max(cursor || 0, newestSolve);
  const firstInterval = effectiveLadder(null, globalLadder)[0];

  const toItem = (s, anchorMs, firstDueInDays) =>
    createProblem(
      { title: s.title, url: s.url, platform: s.platform, difficulty: s.difficulty || 'none', firstDueInDays },
      anchorMs,
    );

  const newItems = [];
  const reviews = [];

  if (firstSync) {
    let n = 0;
    for (const s of ordered.slice(0, HISTORY_LIMIT)) {
      if (known.has(s.key)) continue;
      newItems.push(toItem(s, nowMs, firstInterval + Math.floor(n / HISTORY_PER_DAY)));
      n++;
    }
    return { newItems, reviews, cursor: nextCursor };
  }

  const eod = endOfLocalDay(nowMs, tz);
  for (const s of ordered) {
    if (s.solvedAt <= (cursor || 0)) continue;
    const item = known.get(s.key);
    if (!item) {
      newItems.push(toItem(s, s.solvedAt, firstInterval));
      continue;
    }
    if (item.archived) continue;
    const lastTouch = item.lastReviewedAt ?? item.createdAt ?? 0;
    if (item.dueAt <= eod && s.solvedAt > lastTouch) {
      reviews.push({ itemId: item.id, patch: nextReview(item, 'reviewed', s.solvedAt, globalLadder) });
    }
  }
  return { newItems, reviews, cursor: nextCursor };
}
