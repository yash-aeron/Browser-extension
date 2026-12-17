// Alarm registry + the minute tick. Everything here is idempotent and
// re-derived from storage on every invocation — service workers die between
// events, so no in-memory state is ever trusted. Alarms are re-registered on
// startup/install (see service-worker.js) and only created when missing, so
// re-registering never resets a period in flight.

import * as store from '../storage/storage.js';
import { itemsDueToday } from '../core/due.js';
import { notificationsToFire, pruneFired } from '../core/notify.js';
import { systemTz } from '../core/time.js';
import { createNotification } from './notifications.js';
import { refreshAiringSchedules } from '../modules/anime.js';
import { refreshContests } from '../modules/contests.js';
import { syncSolved, syncIsStale } from '../modules/solved-sync.js';

export const ALARMS = {
  TICK: 'remindr:tick',
  REFRESH_ANILIST: 'remindr:refresh-anilist',
  REFRESH_CONTESTS: 'remindr:refresh-contests',
  SYNC_SOLVED: 'remindr:sync-solved',
};

const PERIODS = {
  [ALARMS.TICK]: 1, // 1-minute granularity is the finest chrome.alarms allows
  [ALARMS.REFRESH_ANILIST]: 360,
  [ALARMS.REFRESH_CONTESTS]: 360,
  [ALARMS.SYNC_SOLVED]: 30, // solved-problem auto-import
};

export async function ensureAlarms() {
  const existing = new Set((await chrome.alarms.getAll()).map((a) => a.name));
  for (const [name, periodInMinutes] of Object.entries(PERIODS)) {
    if (!existing.has(name)) chrome.alarms.create(name, { periodInMinutes });
  }
}

/** Runs every minute: badge, then due notifications (reminders and digests). */
export async function handleTick(nowMs = Date.now()) {
  const snap = store.getSnapshot();
  await updateBadge(snap, nowMs);
  await fireDueNotifications(snap, nowMs);
}

export async function updateBadge(snap = store.getSnapshot(), nowMs = Date.now()) {
  const { totalDue } = itemsDueToday(snap.items, snap.settings, nowMs, systemTz());
  const text = totalDue > 0 ? String(totalDue > 99 ? '99+' : totalDue) : '';
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({ color: '#4f46e5' });
}

/**
 * Fire one notification per entry the pure layer says is due, recording each
 * in the state.fired ledger so nothing ever fires twice. The ledger is
 * pruned in the same write.
 */
export async function fireDueNotifications(snap, nowMs = Date.now()) {
  const due = notificationsToFire(snap.items, snap.settings, nowMs, systemTz());
  const fresh = [];
  for (const entry of due) {
    if (snap.state.fired[entry.key]) continue;
    const id = await createNotification(entry, snap.settings);
    if (id) fresh.push([entry.key, nowMs]); // record only what was actually shown
  }
  if (!fresh.length) return;
  // Merge into the ledger as stored now (not the snapshot we started from).
  await store.mutate((d) => {
    d.state.fired = { ...pruneFired(d.state.fired, nowMs), ...Object.fromEntries(fresh) };
    // Digest bookkeeping: the ledger already prevents double-sends; these
    // mirror the last sent dates for observability/import.
    for (const [key] of fresh) {
      if (key.startsWith('digest:')) d.state.lastDigestDate = key.slice('digest:'.length);
      else if (key.startsWith('digest-eve:')) d.state.lastEveningDigestDate = key.slice('digest-eve:'.length);
    }
  });
}

/** Periodic API refresh (6h alarms), keeping each source's data fresh. */
export async function handleRefresh(alarmName) {
  if (alarmName === ALARMS.REFRESH_ANILIST) await refreshAiringSchedules();
  if (alarmName === ALARMS.REFRESH_CONTESTS) await refreshContests();
  if (alarmName === ALARMS.SYNC_SOLVED) await syncSolved();
}

const REFRESH_TTL_MS = 6 * 3_600_000;
const SOLVED_SYNC_TTL_MS = 30 * 60_000;

/**
 * Startup catch-up: if a source has watched items but hasn't been refreshed
 * within its TTL (browser was closed, alarms missed), refresh it now so
 * Today/notifications run on current schedules.
 */
export async function refreshStaleSources(nowMs = Date.now()) {
  const snap = store.getSnapshot();
  const hasAnime = snap.items.some((i) => i.type === 'anime' && !i.archived);
  if (hasAnime && nowMs - (snap.cache.anilist?.fetchedAt || 0) > REFRESH_TTL_MS) {
    await refreshAiringSchedules(nowMs);
  }
  const hasContests = snap.items.some((i) => i.type === 'contest' && !i.archived);
  if (
    hasContests &&
    (nowMs - (snap.cache.codeforces?.fetchedAt || 0) > REFRESH_TTL_MS ||
      nowMs - (snap.cache.leetcode?.fetchedAt || 0) > REFRESH_TTL_MS)
  ) {
    await refreshContests(nowMs);
  }
  if (syncIsStale(store.getSnapshot(), nowMs, SOLVED_SYNC_TTL_MS)) {
    await syncSolved(nowMs);
  }
}
