// Behavior layer for the anime watchlist: search, add, refresh schedules.
// Schedule data lives ON the items (nextEpisode / nextAiringAt) — that IS the
// cache, so notifications and views work offline; remindr.cache.anilist only
// records freshness/errors for the "last updated" label.

import { createAnime } from '../core/schema.js';
import * as store from '../storage/storage.js';
import { fetchNextAiring, fetchNextAiringBatch, searchAnime } from '../api/anilist.js';
import { recordSource } from '../api/cache.js';

export { searchAnime };

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** Add a mapped search result (or hand-built shape) to the watchlist. */
export async function addAnime(mapped) {
  const existing = store
    .getSnapshot()
    .items.find((i) => i.type === 'anime' && !i.archived && i.anilistId === mapped.anilistId);
  if (existing) return existing;

  const item = createAnime({
    title: mapped.title,
    anilistId: mapped.anilistId,
    siteUrl: mapped.siteUrl,
    coverImage: mapped.coverImage,
  });
  await store.addItem(item);
  // Fill in the schedule right away so it can show up in Today immediately.
  const fresh = await fetchNextAiring(mapped.anilistId);
  if (fresh.ok && fresh.info) {
    await store.updateItem(item.id, {
      nextEpisode: fresh.info.nextEpisode,
      nextAiringAt: fresh.info.nextAiringAt,
      lastRefreshedAt: Date.now(),
    });
  }
  return store.findItem(item.id);
}

export async function setAnimeLead(id, minutes) {
  return store.updateItem(id, { notifyLeadMinutes: minutes });
}

/** Remove a show from the watchlist entirely. */
export async function removeAnime(id) {
  return store.removeItem(id);
}

/**
 * Refresh next-episode schedules for every watched (non-archived) show in
 * batched requests. Any per-batch failure is recorded; items keep their last
 * known schedule (stale data is fine — it just shows an older episode).
 */
export async function refreshAiringSchedules(nowMs = Date.now()) {
  const snap = store.getSnapshot();
  const items = snap.items.filter((i) => i.type === 'anime' && !i.archived && Number.isFinite(i.anilistId));
  if (!items.length) {
    await recordSource('anilist', true, null);
    return { ok: true, updated: 0 };
  }

  let error = null;
  const byAnilistId = new Map();
  for (const batch of chunk(items, 25)) {
    const res = await fetchNextAiringBatch(batch.map((i) => i.anilistId));
    if (res.error) error = error || res.error;
    if (!res.ok) continue;
    for (const [id, info] of Object.entries(res.byId)) byAnilistId.set(Number(id), info);
  }

  let updated = 0;
  if (byAnilistId.size > 0) {
    await store.mutate((d) => {
      for (const item of d.items) {
        if (item.type !== 'anime' || item.archived) continue;
        const info = byAnilistId.get(item.anilistId);
        if (!info) continue;
        item.nextEpisode = info.nextEpisode;
        item.nextAiringAt = info.nextAiringAt;
        item.lastRefreshedAt = nowMs;
        item.updatedAt = nowMs;
        updated++;
      }
    });
  }

  await recordSource('anilist', error === null, error);
  return { ok: error === null, updated, error };
}
