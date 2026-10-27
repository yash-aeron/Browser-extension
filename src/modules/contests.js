// Behavior layer for contests: fetch from Codeforces/LeetCode every 6h and
// MATERIALIZE the results into items, so Today, digest, notifications and
// starring all read from the single items store (and starred contests survive
// API outages). remindr.cache.{codeforces,leetcode} only carries freshness/
// error metadata for the "last updated" labels.

import { createContest, uid } from '../core/schema.js';
import * as store from '../storage/storage.js';
import { fetchCodeforcesContests } from '../api/codeforces.js';
import { fetchLeetcodeContests } from '../api/leetcode.js';
import { recordSource } from '../api/cache.js';

const DAY_MS = 86_400_000;

/**
 * Merge one API payload into items for a platform: create new, refresh
 * fields on known ones (preserving the star), unarchive reappearing ones.
 */
export async function materializeContests(platform, incoming, nowMs = Date.now()) {
  await store.mutate((d) => {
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
  });
}

/** Archive contests that ended more than a day ago (all platforms). */
export async function archiveEndedContests(nowMs = Date.now()) {
  await store.mutate((d) => {
    for (const item of d.items) {
      if (item.type !== 'contest' || item.archived) continue;
      const end = item.startAt + item.durationSeconds * 1000;
      if (end < nowMs - DAY_MS) item.archived = true;
    }
  });
}

export async function toggleStar(id) {
  const item = store.findItem(id);
  if (!item || item.type !== 'contest') return null;
  return store.updateItem(id, { starred: !item.starred });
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
 * Refresh both platforms (respecting the platform toggles) and archive
 * ended contests. One dead source never blocks the other.
 */
export async function refreshContests(nowMs = Date.now()) {
  const snap = store.getSnapshot();
  const results = {};

  if (snap.settings.platforms.codeforces) {
    const res = await fetchCodeforcesContests(nowMs);
    if (res.ok) await materializeContests('codeforces', res.contests, nowMs);
    await recordSource('codeforces', res.ok, res.error);
    results.codeforces = { ok: res.ok, count: res.contests?.length ?? 0, error: res.error };
  }
  if (snap.settings.platforms.leetcode) {
    const res = await fetchLeetcodeContests(nowMs);
    if (res.ok) await materializeContests('leetcode', res.contests, nowMs);
    await recordSource('leetcode', res.ok, res.error);
    results.leetcode = { ok: res.ok, count: res.contests?.length ?? 0, error: res.error };
  }

  await archiveEndedContests(nowMs);
  return results;
}
