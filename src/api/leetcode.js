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
