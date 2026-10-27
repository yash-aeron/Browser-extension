// Codeforces official API adapter (https://codeforces.com/api/contest.list).
// Mappers are pure and exported for unit tests.

import { fetchJson } from './cache.js';

/** Pure: one contest.list entry → our contest shape (null when unusable). */
export function mapCodeforcesContest(c) {
  if (!c || typeof c.id !== 'number' || typeof c.startTimeSeconds !== 'number') return null;
  return {
    externalId: String(c.id),
    title: c.name || `Codeforces contest ${c.id}`,
    startAt: c.startTimeSeconds * 1000,
    durationSeconds: c.durationSeconds ?? 7200,
    url: `https://codeforces.com/contests/${c.id}`,
  };
}

/**
 * Upcoming Codeforces contests. The API returns the full history plus the
 * upcoming ones (phase 'BEFORE'); we keep only what hasn't started yet.
 * Returns {ok, contests, error}.
 */
export async function fetchCodeforcesContests(nowMs = Date.now()) {
  const res = await fetchJson('https://codeforces.com/api/contest.list', { timeoutMs: 15_000 });
  if (!res.ok) return { ok: false, contests: [], error: res.error };
  const rows = Array.isArray(res.data?.result) ? res.data.result : [];
  const contests = rows
    .filter((c) => c.phase === 'BEFORE')
    .map(mapCodeforcesContest)
    .filter(Boolean);
  return { ok: true, contests };
}
