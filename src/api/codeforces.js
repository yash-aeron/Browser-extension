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

// ---- solved problems (auto-import) ----

/** Codeforces problem rating → our difficulty buckets (unrated → 'none'). */
export function cfDifficulty(rating) {
  if (!Number.isFinite(rating)) return 'none';
  if (rating <= 1200) return 'easy';
  if (rating <= 1900) return 'medium';
  return 'hard';
}

/** Pure: one user.status submission → a normalized solve (null unless accepted). */
export function mapCodeforcesSolve(sub) {
  if (!sub || sub.verdict !== 'OK' || typeof sub.creationTimeSeconds !== 'number') return null;
  const p = sub.problem || {};
  if (!Number.isInteger(p.contestId) || typeof p.index !== 'string' || !p.index) return null;
  const gym = p.contestId >= 100000; // gym contest ids start at 100000
  return {
    platform: 'codeforces',
    title: `${p.contestId}${p.index}. ${p.name || 'Problem'}`,
    url: gym
      ? `https://codeforces.com/gym/${p.contestId}/problem/${p.index}`
      : `https://codeforces.com/problemset/problem/${p.contestId}/${p.index}`,
    difficulty: cfDifficulty(p.rating),
    solvedAt: sub.creationTimeSeconds * 1000,
  };
}

/** A user's latest `count` submissions (newest first), accepted ones mapped. */
export async function fetchCodeforcesSolved(handle, count = 100) {
  const url = `https://codeforces.com/api/user.status?handle=${encodeURIComponent(handle)}&from=1&count=${count}`;
  const res = await fetchJson(url, { timeoutMs: 15_000 });
  if (!res.ok) {
    // Codeforces answers an unknown handle with HTTP 400.
    const error = res.error === 'HTTP 400' ? 'HTTP 400 — check the handle' : res.error;
    return { ok: false, solves: [], error };
  }
  if (res.data?.status !== 'OK') return { ok: false, solves: [], error: res.data?.comment || 'Codeforces API error' };
  const rows = Array.isArray(res.data.result) ? res.data.result : [];
  return { ok: true, solves: rows.map(mapCodeforcesSolve).filter(Boolean) };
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
