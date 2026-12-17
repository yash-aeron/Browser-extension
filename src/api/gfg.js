// GeeksforGeeks solved-problems adapter — BEST-EFFORT, unofficial. The
// practice API is undocumented and may change; every failure is surfaced as
// {ok:false, error}. Mappers are pure and exported for unit tests.

import { fetchJson } from './cache.js';
import { wallTimeToEpoch } from '../core/time.js';

const API = 'https://practiceapi.geeksforgeeks.org/api/v1/user/problems/submissions/';

// The API returns wall-clock times without a zone. GfG is India-based, so we
// ASSUME Asia/Kolkata; at worst this shifts a solve time by a few hours,
// which only matters for the "solved after the last review" comparison.
const GFG_TZ = 'Asia/Kolkata';

const DIFFICULTY = { School: 'easy', Basic: 'easy', Easy: 'easy', Medium: 'medium', Hard: 'hard' };

/** '2020-11-14 16:37:09' (IST) → epoch ms, or null. */
export function parseGfgTime(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(text || '').trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  return wallTimeToEpoch(y, mo, d, h, mi, GFG_TZ) + (s || 0) * 1000;
}

/**
 * Pure: the API's `result` object ({Easy: {id: {slug, pname, user_subtime}}, …})
 * → normalized solves. Entries without a slug or a parseable time are dropped.
 */
export function mapGfgSolved(result) {
  const out = [];
  for (const [bucket, problems] of Object.entries(result || {})) {
    for (const p of Object.values(problems || {})) {
      if (!p || typeof p.slug !== 'string' || !p.slug) continue;
      const solvedAt = parseGfgTime(p.user_subtime);
      if (solvedAt === null) continue;
      out.push({
        platform: 'gfg',
        title: p.pname || p.slug,
        url: `https://www.geeksforgeeks.org/problems/${p.slug}/1`,
        difficulty: DIFFICULTY[bucket] || 'none',
        solvedAt,
      });
    }
  }
  return out;
}

/** Every problem a GfG user has solved. Returns {ok, solves, error}. */
export async function fetchGfgSolved(handle) {
  const res = await fetchJson(API, {
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle, requestType: '', year: '', month: '' }),
    },
    timeoutMs: 15_000,
  });
  if (!res.ok) {
    const hint = /^HTTP 4\d\d$/.test(res.error) ? ' — check the username' : '';
    return { ok: false, solves: [], error: res.error + hint };
  }
  if (res.data?.status !== 'success') {
    return { ok: false, solves: [], error: res.data?.message ? `${res.data.message} — check the handle` : 'GfG API error' };
  }
  return { ok: true, solves: mapGfgSolved(res.data.result) };
}
