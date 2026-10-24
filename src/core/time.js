// Pure date/time helpers. No chrome.* and no DOM — fully unit-testable.
//
// Conventions:
//  - Instants are epoch milliseconds (UTC internally).
//  - "Date keys" are LOCAL calendar days formatted 'YYYY-MM-DD' — habits,
//    digests and streaks are calendar-based, so they live in local-day space.
//  - Every local-calendar function takes an explicit IANA time zone so tests
//    can pin one; UI code passes systemTz(). DST is handled by solving
//    wall-clock → epoch via the zone's offset at that instant.

export const DAY_MS = 86_400_000;

export function systemTz() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

const dtfCache = new Map();
function wallFormatter(tz) {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    dtfCache.set(tz, f);
  }
  return f;
}

/** Wall-clock fields of an instant as seen in `tz`. */
export function wallParts(ms, tz) {
  const parts = {};
  for (const p of wallFormatter(tz).formatToParts(ms)) {
    if (p.type !== 'literal') parts[p.type] = p.value;
  }
  return {
    year: +parts.year,
    month: +parts.month,
    day: +parts.day,
    hour: +parts.hour,
    minute: +parts.minute,
    second: +parts.second,
  };
}

function tzOffsetMs(ms, tz) {
  const p = wallParts(ms, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms;
}

function matchesWall(ms, y, m, d, h, min, tz) {
  const p = wallParts(ms, tz);
  return p.year === y && p.month === m && p.day === d && p.hour === h && p.minute === min;
}

/**
 * Epoch ms for a wall-clock time in `tz`. DST-correct: for ambiguous times
 * (clocks fell back) returns the first occurrence; for skipped times (clocks
 * sprung forward) falls back to the offset-solve approximation.
 */
export function wallTimeToEpoch(y, m, d, h, min, tz) {
  const target = Date.UTC(y, m - 1, d, h, min, 0);
  let t = target - tzOffsetMs(target, tz);
  t = target - tzOffsetMs(t, tz); // refine — normal case converges here
  if (matchesWall(t, y, m, d, h, min, tz)) return t;
  // DST edge: scan ±24h in 15-min steps, earliest match wins
  const stepMs = 15 * 60_000;
  for (let off = -96; off <= 96; off++) {
    const cand = target + off * stepMs;
    if (matchesWall(cand, y, m, d, h, min, tz)) return cand;
  }
  return t;
}

const pad2 = (n) => String(n).padStart(2, '0');

/** LOCAL calendar day of an instant: '2026-10-24'. */
export function localDateKey(ms, tz) {
  const p = wallParts(ms, tz);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

/** Epoch ms of local midnight (00:00) of the day containing `ms`. */
export function startOfLocalDay(ms, tz) {
  const p = wallParts(ms, tz);
  return wallTimeToEpoch(p.year, p.month, p.day, 0, 0, tz);
}

/** Last instant (23:59:59.999) of the local day containing `ms`. */
export function endOfLocalDay(ms, tz) {
  const p = wallParts(ms + DAY_MS, tz); // any instant tomorrow
  return wallTimeToEpoch(p.year, p.month, p.day, 0, 0, tz) - 1;
}

function keyToYmd(key) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key));
  if (!m) return null;
  return [+m[1], +m[2], +m[3]];
}

/** '2026-01-31' + 1 → '2026-02-01'. Pure UTC day arithmetic, DST-free. */
export function dateKeyPlus(key, days) {
  const [y, m, d] = keyToYmd(key);
  const n = new Date(Date.UTC(y, m - 1, d + days));
  return `${n.getUTCFullYear()}-${pad2(n.getUTCMonth() + 1)}-${pad2(n.getUTCDate())}`;
}

/** Whole days from `fromKey` to `toKey` ('a'→'b' where b is later is positive). */
export function dateKeyDiff(fromKey, toKey) {
  const [y1, m1, d1] = keyToYmd(fromKey);
  const [y2, m2, d2] = keyToYmd(toKey);
  return Math.round((Date.UTC(y2, m2 - 1, d2, 12) - Date.UTC(y1, m1 - 1, d1, 12)) / DAY_MS);
}

/** '08:30' → 510 minutes. null if invalid. */
export function parseHM(hm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hm || '').trim());
  if (!m) return null;
  const h = +m[1];
  const min = +m[2];
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/**
 * Epoch ms of the NEXT occurrence of a daily wall time (e.g. digest at
 * '08:00'), strictly after `nowMs`. If the time already passed today, returns
 * tomorrow's occurrence. DST-correct.
 */
export function nextWallTimeMs(nowMs, hm, tz) {
  const total = parseHM(hm);
  if (total === null) return null;
  const h = Math.floor(total / 60);
  const min = total % 60;
  const p = wallParts(nowMs, tz);
  let t = wallTimeToEpoch(p.year, p.month, p.day, h, min, tz);
  if (t <= nowMs) {
    const [y, m, d] = keyToYmd(dateKeyPlus(localDateKey(nowMs, tz), 1));
    t = wallTimeToEpoch(y, m, d, h, min, tz);
  }
  return t;
}

/** Human label for a due instant relative to `nowMs`: '2d overdue', 'today', 'in 3d'. */
export function relativeDueLabel(dueAt, nowMs, tz) {
  const diff = dateKeyDiff(localDateKey(nowMs, tz), localDateKey(dueAt, tz));
  if (diff < 0) return `${-diff}d overdue`;
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  return `in ${diff}d`;
}

/** Countdown-style label for a future instant: 'in 45m', 'in 3h', 'in 2d', 'now'. */
export function relativeInLabel(ms, nowMs) {
  const mins = Math.round((ms - nowMs) / 60_000);
  if (mins <= 0) return 'now';
  if (mins < 60) return `in ${mins}m`;
  if (mins < 48 * 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `in ${h}h ${m}m` : `in ${h}h`;
  }
  return `in ${Math.round(mins / 60 / 24)}d`;
}

// ---- UI formatting (system locale/timezone) ----

export function formatTimeMs(ms) {
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(ms);
}

export function formatDateTimeMs(ms) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(ms);
}
