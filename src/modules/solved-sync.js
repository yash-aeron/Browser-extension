// Behavior layer for auto-importing solved problems. For each platform with a
// handle in settings.autoImport: fetch accepted solves, then apply the pure
// plan (core/auto-import.js) inside ONE mutate(), so planning always sees the
// latest items and cursor even if another context synced meanwhile.
//
// Per-platform bookkeeping lives in state.solvedSync[platform] =
// { handle, cursor }. A handle that differs from the stored one (new or
// changed) counts as a first sync → recent history is imported.
// Freshness/errors go to remindr.cache.<platform>Solved for the options page.

import * as store from '../storage/storage.js';
import { planImport, problemKeyFromUrl, SOLVED_PLATFORMS } from '../core/auto-import.js';
import { systemTz } from '../core/time.js';
import { recordSource } from '../api/cache.js';
import { fetchLeetcodeSolved, fetchLeetcodeDifficulties } from '../api/leetcode.js';
import { fetchCodeforcesSolved } from '../api/codeforces.js';
import { fetchGfgSolved } from '../api/gfg.js';

const FETCHERS = {
  leetcode: fetchLeetcodeSolved,
  codeforces: fetchCodeforcesSolved,
  gfg: fetchGfgSolved,
};

export const cacheKeyFor = (platform) => `${platform}Solved`;

const sameHandle = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

function syncContext(d, platform, handle) {
  const prev = d.state.solvedSync?.[platform];
  const firstSync = !prev || !sameHandle(prev.handle, handle);
  return { firstSync, cursor: firstSync ? 0 : prev.cursor || 0 };
}

/**
 * LeetCode's submission list has no difficulty; look it up (one batched
 * request) for just the problems this sync would add.
 */
async function withLeetcodeDifficulties(solves, handle, nowMs, tz) {
  const snap = store.getSnapshot();
  const ctx = syncContext(snap, 'leetcode', handle);
  const preview = planImport({ items: snap.items, solves, ...ctx, globalLadder: snap.settings.globalLadder, nowMs, tz });
  const slugs = preview.newItems.map((it) => problemKeyFromUrl(it.url)?.slice('leetcode:'.length)).filter(Boolean);
  if (!slugs.length) return solves;
  const diffs = await fetchLeetcodeDifficulties(slugs);
  return solves.map((s) => {
    const slug = problemKeyFromUrl(s.url)?.slice('leetcode:'.length);
    return diffs[slug] ? { ...s, difficulty: diffs[slug] } : s;
  });
}

/**
 * Sync every platform that has a handle (or just `only`). One dead source
 * never blocks the others. Returns {platform: {ok, added, reviewed, error}}.
 */
export async function syncSolved(nowMs = Date.now(), { only } = {}) {
  await store.init();
  const tz = systemTz();
  const handles = store.getSnapshot().settings.autoImport || {};
  const results = {};

  for (const platform of SOLVED_PLATFORMS) {
    if (only && only !== platform) continue;
    const handle = String(handles[platform] || '').trim();
    if (!handle) continue;

    const res = await FETCHERS[platform](handle); // eslint-disable-line no-await-in-loop
    if (!res.ok) {
      await recordSource(cacheKeyFor(platform), false, res.error);
      results[platform] = { ok: false, added: 0, reviewed: 0, error: res.error };
      continue;
    }

    let solves = res.solves;
    if (platform === 'leetcode') solves = await withLeetcodeDifficulties(solves, handle, nowMs, tz);

    const summary = await store.mutate((d) => {
      const plan = planImport({
        items: d.items,
        solves,
        ...syncContext(d, platform, handle),
        globalLadder: d.settings.globalLadder,
        nowMs,
        tz,
      });
      d.items.push(...plan.newItems);
      for (const { itemId, patch } of plan.reviews) {
        const item = d.items.find((i) => i.id === itemId);
        if (item) Object.assign(item, patch, { updatedAt: nowMs });
      }
      d.state.solvedSync = { ...(d.state.solvedSync || {}), [platform]: { handle, cursor: plan.cursor } };
      return { added: plan.newItems.length, reviewed: plan.reviews.length };
    });
    await recordSource(cacheKeyFor(platform), true, null);
    results[platform] = { ok: true, ...summary };
  }
  return results;
}

/** True when some platform has a handle whose last sync is older than `ttlMs`. */
export function syncIsStale(snap, nowMs, ttlMs) {
  const handles = snap.settings.autoImport || {};
  return SOLVED_PLATFORMS.some(
    (p) => String(handles[p] || '').trim() && nowMs - (snap.cache[cacheKeyFor(p)]?.fetchedAt || 0) > ttlMs,
  );
}
