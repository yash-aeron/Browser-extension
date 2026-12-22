// Alarm registry + event-driven wakeup. Everything here is idempotent and
// re-derived from storage on every invocation — service workers die between
// events, so no in-memory state is ever trusted for correctness.

import * as store from '../storage/storage.js';
import { itemsDueToday } from '../core/due.js';
import { notificationsToFire, pruneFired, nextWakeAtMs } from '../core/notify.js';
import { systemTz } from '../core/time.js';
import { createNotification } from './notifications.js';
import { refreshAiringSchedules } from '../modules/anime.js';
import { refreshContests } from '../modules/contests.js';
import { syncSolved, syncIsStale } from '../modules/solved-sync.js';

export const ALARMS = {
  TICK: 'remindr:tick', // legacy 1-min alarm — cleared on ensureAlarms()
  NEXT_EVENT: 'remindr:next-event',
  REFRESH_ANILIST: 'remindr:refresh-anilist',
  REFRESH_CONTESTS: 'remindr:refresh-contests',
  SYNC_SOLVED: 'remindr:sync-solved',
};

const PERIODS = {
  [ALARMS.REFRESH_ANILIST]: 360,
  [ALARMS.REFRESH_CONTESTS]: 360,
  [ALARMS.SYNC_SOLVED]: 30, // solved-problem auto-import
};

let lastBadge = { text: null, color: null };

export async function ensureAlarms() {
  const existing = new Set((await chrome.alarms.getAll()).map((a) => a.name));
  if (existing.has(ALARMS.TICK)) await chrome.alarms.clear(ALARMS.TICK);
  for (const [name, periodInMinutes] of Object.entries(PERIODS)) {
    if (!existing.has(name)) chrome.alarms.create(name, { periodInMinutes });
  }
}

/** Schedule the one-shot alarm for the exact next event (midnight, digest, snooze, lead). */
export async function scheduleNextWake(snap = store.getSnapshot(), nowMs = Date.now()) {
  const when = nextWakeAtMs(snap.items, snap.settings, snap.state.fired, nowMs, systemTz());
  await chrome.alarms.create(ALARMS.NEXT_EVENT, { when });
  return when;
}

/** Runs on event wakeup / startup: badge, due notifications, then schedule next wake. */
export async function handleTick(nowMs = Date.now()) {
  const snap = store.getSnapshot();
  await updateBadge(snap, nowMs);
  await fireDueNotifications(snap, nowMs);
  await scheduleNextWake(store.getSnapshot(), nowMs);
}

export async function updateBadge(snap = store.getSnapshot(), nowMs = Date.now()) {
  const { sections, totalDue } = itemsDueToday(snap.items, snap.settings, nowMs, systemTz());
  const text = totalDue > 0 ? String(totalDue > 99 ? '99+' : totalDue) : '';
  const hasOverdue =
    sections.problems.some((p) => p.overdue) || sections.tasks.some((t) => t.state === 'overdue');
  const color = hasOverdue ? '#dc2626' : '#18181b';
  if (text !== lastBadge.text) {
    await chrome.action.setBadgeText({ text });
    lastBadge.text = text;
  }
  if (color !== lastBadge.color) {
    await chrome.action.setBadgeBackgroundColor({ color });
    lastBadge.color = color;
  }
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

/** Periodic API refresh (6h / 30m alarms), keeping each source's data fresh. */
export async function handleRefresh(alarmName) {
  if (alarmName === ALARMS.REFRESH_ANILIST) await refreshAiringSchedules();
  if (alarmName === ALARMS.REFRESH_CONTESTS) await refreshContests();
  if (alarmName === ALARMS.SYNC_SOLVED) await syncSolved();
  await scheduleNextWake(store.getSnapshot());
}

const REFRESH_TTL_MS = 6 * 3_600_000;
const SOLVED_SYNC_TTL_MS = 30 * 60_000;

/**
 * Startup catch-up: if a source hasn't been refreshed within its TTL (first
 * install, or browser was closed and alarms missed), refresh in parallel so
 * Today/Upcoming/notifications run on current schedules.
 */
export async function refreshStaleSources(nowMs = Date.now()) {
  const snap = store.getSnapshot();
  const jobs = [];

  const hasAnime = snap.items.some((i) => i.type === 'anime' && !i.archived);
  if (hasAnime && nowMs - (snap.cache.anilist?.fetchedAt || 0) > REFRESH_TTL_MS) {
    jobs.push(refreshAiringSchedules(nowMs));
  }

  const cfStale = snap.settings.platforms.codeforces && nowMs - (snap.cache.codeforces?.fetchedAt || 0) > REFRESH_TTL_MS;
  const lcStale = snap.settings.platforms.leetcode && nowMs - (snap.cache.leetcode?.fetchedAt || 0) > REFRESH_TTL_MS;
  if (cfStale || lcStale) {
    jobs.push(refreshContests(nowMs));
  }

  if (syncIsStale(snap, nowMs, SOLVED_SYNC_TTL_MS)) {
    jobs.push(syncSolved(nowMs));
  }

  if (!jobs.length) return;
  await Promise.allSettled(jobs);
  await scheduleNextWake(store.getSnapshot(), nowMs);
}

/** Manual "Sync now" across all enabled sources in parallel. */
export async function syncAllSources(nowMs = Date.now()) {
  await store.init();
  const snap = store.getSnapshot();
  const jobs = {};
  const promises = [];

  if (snap.items.some((i) => i.type === 'anime' && !i.archived)) {
    promises.push(
      refreshAiringSchedules(nowMs).then(
        (r) => (jobs.anime = r),
        (err) => (jobs.anime = { ok: false, error: String(err?.message || err) }),
      ),
    );
  }
  if (snap.settings.platforms.codeforces || snap.settings.platforms.leetcode) {
    promises.push(
      refreshContests(nowMs).then(
        (r) => (jobs.contests = r),
        (err) => (jobs.contests = { ok: false, error: String(err?.message || err) }),
      ),
    );
  }
  if (Object.values(snap.settings.autoImport || {}).some((h) => String(h || '').trim())) {
    promises.push(
      syncSolved(nowMs).then(
        (r) => (jobs.solved = r),
        (err) => (jobs.solved = { ok: false, error: String(err?.message || err) }),
      ),
    );
  }

  await Promise.allSettled(promises);
  await updateBadge(store.getSnapshot(), nowMs);
  await scheduleNextWake(store.getSnapshot(), nowMs);
  return jobs;
}
