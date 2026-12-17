// LeetCode contest adapter — BEST-EFFORT, unofficial. The public GraphQL
// endpoint is not documented and may change or start blocking; every failure
// is surfaced as {ok:false, error} and the manual-add fallback covers the gap.

import { fetchJson } from './cache.js';

const API = 'https://leetcode.com/graphql';

const CONTESTS_QUERY = `
query {
  allContests {
    title
    titleSlug
    startTime
    duration
  }
}`;

/** Pure: one allContests row → our contest shape (null when filtered out). */
export function mapLeetcodeContest(c, nowMs = Date.now()) {
  if (!c || typeof c.titleSlug !== 'string' || typeof c.startTime !== 'number') return null;
  if (!/weekly|biweekly/i.test(c.title || '')) return null; // only the contest series we care about
  const startAt = c.startTime * 1000;
  if (startAt <= nowMs) return null; // upcoming only
  return {
    externalId: c.titleSlug,
    title: c.title || c.titleSlug,
    startAt,
    durationSeconds: c.duration ?? 7200,
    url: `https://leetcode.com/contest/${c.titleSlug}/`,
  };
}

// ---- solved problems (auto-import) ----

const SOLVED_QUERY = `
query ($username: String!, $limit: Int!) {
  matchedUser(username: $username) { username }
  recentAcSubmissionList(username: $username, limit: $limit) {
    title
    titleSlug
    timestamp
  }
}`;

/** Pure: one recentAcSubmissionList row → a normalized solve (null when unusable). */
export function mapLeetcodeSolve(s) {
  if (!s || typeof s.titleSlug !== 'string' || !s.titleSlug) return null;
  const seconds = Number(s.timestamp);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return {
    platform: 'leetcode',
    title: s.title || s.titleSlug,
    url: `https://leetcode.com/problems/${s.titleSlug}/`,
    difficulty: 'none', // filled in by fetchLeetcodeDifficulties for new problems
    solvedAt: seconds * 1000,
  };
}

/**
 * A user's most recent ACCEPTED submissions (LeetCode caps this public list
 * at 20). Unofficial endpoint — failures surface as {ok:false, error}.
 */
export async function fetchLeetcodeSolved(username, limit = 20) {
  const res = await fetchJson(API, {
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: SOLVED_QUERY, variables: { username, limit } }),
    },
    timeoutMs: 15_000,
  });
  if (!res.ok) return { ok: false, solves: [], error: res.error };
  // An unknown username yields matchedUser: null (plus an error) and an EMPTY
  // list — without this check a typo would look like a successful sync.
  if (!res.data?.data?.matchedUser) return { ok: false, solves: [], error: 'user not found — check the username' };
  if (res.data?.errors?.length) {
    return { ok: false, solves: [], error: res.data.errors[0]?.message || 'LeetCode GraphQL error' };
  }
  const rows = res.data?.data?.recentAcSubmissionList;
  if (!Array.isArray(rows)) return { ok: false, solves: [], error: 'unexpected LeetCode response' };
  return { ok: true, solves: rows.map(mapLeetcodeSolve).filter(Boolean) };
}

/**
 * Difficulty for several problems in ONE aliased request: {slug: 'easy'|…}.
 * Best-effort — any failure just leaves difficulty as 'none'.
 */
export async function fetchLeetcodeDifficulties(slugs) {
  const safe = [...new Set(slugs)].filter((s) => /^[a-z0-9-]+$/i.test(s)).slice(0, 50);
  if (!safe.length) return {};
  const fields = safe.map((s, i) => `q${i}: question(titleSlug: ${JSON.stringify(s)}) { difficulty }`);
  const res = await fetchJson(API, {
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: `query { ${fields.join('\n')} }` }),
    },
    timeoutMs: 15_000,
  });
  if (!res.ok) return {};
  const out = {};
  safe.forEach((slug, i) => {
    const d = res.data?.data?.[`q${i}`]?.difficulty;
    if (typeof d === 'string') out[slug] = d.toLowerCase();
  });
  return out;
}

export async function fetchLeetcodeContests(nowMs = Date.now()) {
  const res = await fetchJson(API, {
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: CONTESTS_QUERY }),
    },
    timeoutMs: 15_000,
  });
  if (!res.ok) return { ok: false, contests: [], error: res.error };
  const rows = Array.isArray(res.data?.data?.allContests) ? res.data.data.allContests : [];
  const contests = rows.map((c) => mapLeetcodeContest(c, nowMs)).filter(Boolean);
  return { ok: true, contests };
}
