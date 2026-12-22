// Pure "which notifications should fire right now" logic. Returns entries the
// scheduler turns into chrome.notifications — dedup happens downstream via
// the state.fired ledger, keyed by entry.key.
//
// Key formats (include enough variance that re-notifications can't collide,
// but stay stable across ticks so repeats are impossible):
//   problem:<itemId>:<localDateKey>     once per local day per due problem
//   problem:<itemId>:snooze:<epochMs>   once per snooze lapse (same day only;
//                                        a snooze that lapsed on an earlier
//                                        day no longer mutes the daily key)
// Later reminder types extend the switch; digest entries come with stage f.

import {
  localDateKey,
  dateKeyPlus,
  endOfLocalDay,
  relativeDueLabel,
  relativeInLabel,
  wallTimeToEpoch,
  parseHM,
} from './time.js';
import { habitDue } from './habits.js';
import { taskState } from './due.js';
import { buildDigest, buildTomorrowSummary } from './digest.js';

const SNOOZE_DEFAULT_MINUTES = 60;
const SNOOZE_MIN_MINUTES = 5;
const SNOOZE_MAX_MINUTES = 24 * 60;

export function notificationsToFire(items, settings, nowMs, tz) {
  const todayKey = localDateKey(nowMs, tz);
  const eod = endOfLocalDay(nowMs, tz);
  const out = [];

  for (const item of items) {
    if (item.archived) continue;

    if (item.type === 'problem') {
      let snoozedUntil =
        typeof item.snoozedUntil === 'number' ? item.snoozedUntil : null;
      // A snooze that already lapsed on an EARLIER local day is history: the
      // problem is back on its normal once-a-day reminder. (Without this, an
      // unreviewed problem snoozed once would re-use its old snooze key every
      // day — already in the fired ledger — and never remind again.)
      if (snoozedUntil !== null && snoozedUntil <= nowMs && localDateKey(snoozedUntil, tz) !== todayKey) {
        snoozedUntil = null;
      }
      if (snoozedUntil !== null) {
        if (snoozedUntil <= nowMs && item.dueAt <= eod) {
          out.push({
            key: `problem:${item.id}:snooze:${snoozedUntil}`,
            itemId: item.id,
            type: item.type,
            title: item.title,
            message: 'Snooze finished — still due today',
          });
        }
        continue; // actively snoozed: stay quiet until the lapse
      }
      if (item.dueAt <= eod) {
        out.push({
          key: `problem:${item.id}:${todayKey}`,
          itemId: item.id,
          type: item.type,
          title: item.title,
          message: `Review due ${relativeDueLabel(item.dueAt, nowMs, tz)}`,
        });
      }
    }

    if (item.type === 'anime' && Number.isFinite(item.nextAiringAt) && Number.isFinite(item.nextEpisode)) {
      // Per-item lead override wins; null falls back to the global default.
      const leadMinutes = Number.isFinite(item.notifyLeadMinutes)
        ? item.notifyLeadMinutes
        : settings?.notifications?.animeLeadMinutes;
      const leadMs = Number.isFinite(leadMinutes) && leadMinutes > 0 ? leadMinutes * 60_000 : 0;
      const at = item.nextAiringAt;
      // Only inside the lead window and before the episode actually airs.
      if (leadMs > 0 && at > nowMs && at - leadMs <= nowMs) {
        out.push({
          key: `anime:${item.anilistId}:${item.nextEpisode}:${leadMinutes}`,
          itemId: item.id,
          type: item.type,
          title: item.title,
          message: `Episode ${item.nextEpisode} airs ${relativeInLabel(at, nowMs)}`,
        });
      }
    }
    if (item.type === 'contest' && Number.isFinite(item.startAt)) {
      // Starred contests always notify; with "remind for all contests" every
      // upcoming one does. Leads fire progressively (1 day, then 30 min); at
      // any tick only the SHORTEST open lead fires, so a missed longer lead
      // never produces a stale duplicate next to a shorter one. A 2h grace
      // lets a lead still fire if the browser was closed when its window opened.
      const starred = !!item.starred;
      const remindAll = !!settings?.notifications?.remindAllContests;
      if ((starred || remindAll) && item.startAt > nowMs) {
        const leads = (Array.isArray(settings?.notifications?.contestLeadMinutes)
          ? settings.notifications.contestLeadMinutes
          : []
        )
          .map(Number)
          .filter((n) => Number.isFinite(n) && n > 0)
          .sort((a, b) => a - b);
        const untilStartMs = item.startAt - nowMs;
        for (const leadMinutes of leads) {
          const leadMs = leadMinutes * 60_000;
          if (untilStartMs <= leadMs && untilStartMs > leadMs - CONTEST_LEAD_GRACE_MS) {
            out.push({
              key: `contest:${item.platform}:${item.externalId}:${leadMinutes}`,
              itemId: item.id,
              type: item.type,
              title: item.title,
              message: `Starts ${relativeInLabel(item.startAt, nowMs)} (${item.platform})`,
            });
            break; // one reminder per contest per tick
          }
        }
      }
    }
    if (item.type === 'habit') {
      // One nudge per day per due habit, until it's completed that day.
      const due = habitDue(item, todayKey);
      if (due && item.lastDoneDate !== todayKey) {
        const streak = item.streak > 0 ? ` · ${item.streak}-day streak` : '';
        out.push({
          key: `habit:${item.id}:${todayKey}`,
          itemId: item.id,
          type: item.type,
          title: item.title,
          message: `Habit due today${streak}`,
        });
      }
    }

    if (item.type === 'task') {
      if (item.done) continue;
      // Timed tasks notify at their dueAt; all-day tasks at the start of
      // their due day (dueAt is local midnight). Snoozed tasks behave like
      // snoozed problems: quiet until the lapse, then a fresh one-shot key,
      // and a snooze that lapsed on an earlier day no longer mutes reminders.
      let snoozedUntil = typeof item.snoozedUntil === 'number' ? item.snoozedUntil : null;
      if (snoozedUntil !== null && snoozedUntil <= nowMs && localDateKey(snoozedUntil, tz) !== todayKey) {
        snoozedUntil = null;
      }
      if (snoozedUntil !== null) {
        if (snoozedUntil <= nowMs) {
          out.push({
            key: `task:${item.id}:snooze:${snoozedUntil}`,
            itemId: item.id,
            type: item.type,
            title: item.title,
            message: taskState(item, nowMs, tz) === 'overdue' ? 'Still pending — overdue' : 'Task due',
          });
        }
        continue;
      }
      if (item.dueAt <= nowMs) {
        out.push({
          key: `task:${item.id}:${item.dueAt}`,
          itemId: item.id,
          type: item.type,
          title: item.title,
          message: taskState(item, nowMs, tz) === 'overdue' ? `Overdue (${relativeDueLabel(item.dueAt, nowMs, tz)})` : 'Due now',
        });
      }
    }
  }

  appendDigestEntries(out, items, settings, nowMs, tz, todayKey);
  return out;
}

/**
 * Daily digest at settings.digest.time, and (optional) evening tomorrow-
 * preview. The entry is generated on EVERY tick after the wall time has
 * passed, so if the browser was closed at digest time it fires on the first
 * tick after startup — never silently skipped, and the fired ledger makes a
 * second send on the same day impossible.
 */
function appendDigestEntries(out, items, settings, nowMs, tz, todayKey) {
  const digest = settings?.digest;
  if (!digest) return;

  const atToday = (hm) => {
    const minutes = parseHM(hm);
    if (minutes === null) return null;
    const [y, m, d] = todayKey.split('-').map(Number);
    return wallTimeToEpoch(y, m, d, Math.floor(minutes / 60), minutes % 60, tz);
  };

  if (digest.enabled) {
    const at = atToday(digest.time);
    if (at !== null && nowMs >= at) {
      const built = buildDigest(items, settings, nowMs, tz);
      out.push({
        key: `digest:${todayKey}`,
        type: 'digest',
        title: 'Remindr daily digest',
        message: built.summary,
      });
    }
  }

  if (digest.evening?.enabled) {
    const at = atToday(digest.evening.time);
    if (at !== null && nowMs >= at) {
      out.push({
        key: `digest-eve:${todayKey}`,
        type: 'digest',
        title: 'Remindr — tomorrow preview',
        message: buildTomorrowSummary(items, settings, nowMs, tz),
      });
    }
  }
}

/** How long after its nominal moment a lead may still fire (catch-up window). */
export const CONTEST_LEAD_GRACE_MS = 2 * 3_600_000;

/**
 * Drop ledger entries older than `maxAgeMs`. The ledger only needs to dedup
 * within a day (or across a snooze), so anything this old is dead weight.
 * Returns a NEW object; never mutates.
 */
export function pruneFired(fired, nowMs, maxAgeMs = 30 * 86_400_000) {
  const cutoff = nowMs - maxAgeMs;
  const kept = {};
  for (const [key, at] of Object.entries(fired || {})) {
    if (typeof at === 'number' && at >= cutoff) kept[key] = at;
  }
  return kept;
}

/** Snooze length in minutes from settings, clamped to 5 min – 24 h (default 60). */
export function snoozeMinutes(settings) {
  const n = Number(settings?.notifications?.snoozeMinutes);
  if (!Number.isFinite(n) || n <= 0) return SNOOZE_DEFAULT_MINUTES;
  return Math.min(SNOOZE_MAX_MINUTES, Math.max(SNOOZE_MIN_MINUTES, Math.round(n)));
}

export function snoozeDurationMs(settings) {
  return snoozeMinutes(settings) * 60_000;
}

/** Short label for the snooze button: 90 → '1h 30m', 60 → '1h', 15 → '15m'. */
export function snoozeLabel(settings) {
  const m = snoozeMinutes(settings);
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r}m`;
  return r ? `${h}h ${r}m` : `${h}h`;
}

/**
 * chrome.notifications id for an entry: `remindr:<type>:<itemId>:<key>`.
 * The type and item id are carried explicitly because dedup keys don't
 * always embed the item id (anime keys use anilistId, contest keys use
 * platform + externalId, digests have no item). The item id is
 * URI-encoded so a ':' inside an (imported) id can't shift the fields.
 */
export function notificationId(entry) {
  return `remindr:${entry.type}:${encodeURIComponent(entry.itemId ?? '')}:${entry.key}`;
}

/**
 * Compute the earliest future instant (epoch ms) when the service worker next
 * needs to wake up to update the badge or fire a notification. Replaces a
 * wasteful 1-minute polling alarm. Clamped to Chrome MV3's 30s alarm floor.
 */
export function nextWakeAtMs(items, settings, fired = {}, nowMs, tz) {
  const MIN_ALARM_DELAY_MS = 30_000;
  const todayKey = localDateKey(nowMs, tz);
  let earliest = endOfLocalDay(nowMs, tz) + 1000; // next local midnight + 1s

  const consider = (t) => {
    if (Number.isFinite(t) && t > nowMs && t < earliest) earliest = t;
  };

  const atDay = (dateKey, hm) => {
    const minutes = parseHM(hm);
    if (minutes === null) return null;
    const [y, m, d] = dateKey.split('-').map(Number);
    return wallTimeToEpoch(y, m, d, Math.floor(minutes / 60), minutes % 60, tz);
  };

  const considerDigest = (enabled, hm, prefix) => {
    if (!enabled) return;
    const todayAt = atDay(todayKey, hm);
    if (todayAt === null) return;
    if (todayAt > nowMs) consider(todayAt);
    else if (!fired?.[`${prefix}${todayKey}`]) earliest = nowMs + MIN_ALARM_DELAY_MS;
    else consider(atDay(dateKeyPlus(todayKey, 1), hm));
  };

  considerDigest(settings?.digest?.enabled, settings?.digest?.time, 'digest:');
  considerDigest(settings?.digest?.evening?.enabled, settings?.digest?.evening?.time, 'digest-eve:');

  const remindAll = !!settings?.notifications?.remindAllContests;
  const contestLeads = (Array.isArray(settings?.notifications?.contestLeadMinutes)
    ? settings.notifications.contestLeadMinutes
    : []
  )
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0);
  const globalAnimeLead = Number(settings?.notifications?.animeLeadMinutes);

  for (const item of items || []) {
    if (item.archived) continue;
    if (item.type === 'problem') {
      if (typeof item.snoozedUntil === 'number') consider(item.snoozedUntil);
    } else if (item.type === 'task') {
      if (item.done) continue;
      if (typeof item.snoozedUntil === 'number') consider(item.snoozedUntil);
      consider(item.dueAt);
    } else if (item.type === 'anime' && Number.isFinite(item.nextAiringAt)) {
      const leadMinutes = Number.isFinite(item.notifyLeadMinutes) ? item.notifyLeadMinutes : globalAnimeLead;
      if (Number.isFinite(leadMinutes) && leadMinutes > 0) consider(item.nextAiringAt - leadMinutes * 60_000);
      consider(item.nextAiringAt);
    } else if (item.type === 'contest' && Number.isFinite(item.startAt) && item.startAt > nowMs) {
      if (item.starred || remindAll) {
        for (const leadMinutes of contestLeads) consider(item.startAt - leadMinutes * 60_000);
      }
      consider(item.startAt);
    }
  }

  return Math.max(nowMs + MIN_ALARM_DELAY_MS, earliest);
}

/** Inverse of notificationId → { type, itemId, key }, or null if not ours. */
export function parseNotificationId(id) {
  const parts = String(id).split(':');
  if (parts[0] !== 'remindr' || parts.length < 3) return null;
  let itemId;
  try {
    itemId = decodeURIComponent(parts[2]);
  } catch {
    return null;
  }
  return { type: parts[1], itemId: itemId || null, key: parts.slice(3).join(':') };
}
