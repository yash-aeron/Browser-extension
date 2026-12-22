// Behavior layer for contests: fetch from Codeforces/LeetCode every 6h and
// MATERIALIZE the results into items, so Today, digest, notifications and
// starring all read from the single items store (and starred contests survive
// API outages). remindr.cache.{codeforces,leetcode} only carries freshness/
// error metadata for the "last updated" labels.

import { createContest, uid } from '../core/schema.js';
import * as store from '../storage/storage.js';
import { fetchCodeforcesContests } from '../api/codeforces.js';
import { fetchLeetcodeContests } from '../api/leetcode.js';

const DAY_MS = 86_400_000;

function mergePlatformContests(d, platform, incoming, nowMs) {
  const known = new Map(
    d.items
      .filter((i) => i.type === 'contest' && i.platform === platform)
      .map((i) => [i.externalId, i]),
  );
  for (const c of incoming) {
    const cur = known.get(c.externalId);
    if (cur) {
      cur.title = c.title;
      cur.startAt = c.startAt;
      cur.durationSeconds = c.durationSeconds;
      cur.url = c.url;
      cur.archived = false;
      cur.updatedAt = nowMs;
    } else {
      d.items.push(createContest({ ...c, platform, starred: false }, nowMs));
    }
  }
}

function archiveEndedInDraft(d, nowMs) {
  for (const item of d.items) {
    if (item.type !== 'contest' || item.archived) continue;
    const end = item.startAt + item.durationSeconds * 1000;
    if (end < nowMs - DAY_MS) item.archived = true;
  }
}

/**
 * Merge one API payload into items for a platform: create new, refresh
 * fields on known ones (preserving the star), unarchive reappearing ones.
 */
export async function materializeContests(platform, incoming, nowMs = Date.now()) {
  await store.mutate((d) => mergePlatformContests(d, platform, incoming, nowMs));
}

/** Archive contests that ended more than a day ago (all platforms). */
export async function archiveEndedContests(nowMs = Date.now()) {
  await store.mutate((d) => archiveEndedInDraft(d, nowMs));
}

export async function toggleStar(id) {
  return store.updateItemWith(id, (item) => (item.type === 'contest' ? { starred: !item.starred } : null));
}

export async function addManualContest({ title, url, startAt, durationHours = 2 }, nowMs = Date.now()) {
  const item = createContest(
    {
      platform: 'manual',
      externalId: `manual-${uid()}`,
      title,
      url,
      startAt,
      durationSeconds: Math.max(1, Math.round(durationHours * 3600)),
      starred: true, // you added it by hand — you presumably want reminders
    },
    nowMs,
  );
  await store.addItem(item);
  return item;
}

/**
 * Refresh both platforms in parallel (respecting the platform toggles) and
 * archive ended contests in a single storage write. One dead source never
 * blocks the other.
 */
export async function refreshContests(nowMs = Date.now()) {
  const snap = store.getSnapshot();
  const tasks = [];
  if (snap.settings.platforms.codeforces) {
    tasks.push(fetchCodeforcesContests(nowMs).then((res) => ({ platform: 'codeforces', res })));
  }
  if (snap.settings.platforms.leetcode) {
    tasks.push(fetchLeetcodeContests(nowMs).then((res) => ({ platform: 'leetcode', res })));
  }

  const fetched = await Promise.all(tasks);
  const results = {};
  const cacheUpdates = {};
  const toMerge = [];

  for (const { platform, res } of fetched) {
    if (res.ok) toMerge.push({ platform, contests: res.contests });
    cacheUpdates[platform] = { fetchedAt: Date.now(), ok: res.ok, error: res.ok ? null : res.error || 'failed' };
    results[platform] = { ok: res.ok, count: res.contests?.length ?? 0, error: res.error };
  }

  await store.mutate((d) => {
    for (const { platform, contests } of toMerge) mergePlatformContests(d, platform, contests, nowMs);
    archiveEndedInDraft(d, nowMs);
  });
  await store.setCacheSources(cacheUpdates);
  return results;
}
