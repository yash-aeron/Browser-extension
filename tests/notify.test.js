import { describe, it, expect } from 'vitest';
import {
  notificationsToFire,
  pruneFired,
  notificationId,
  parseNotificationId,
  snoozeMinutes,
  snoozeDurationMs,
  snoozeLabel,
  nextWakeAtMs,
} from '../src/core/notify.js';

const UTC = 'UTC';
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 24, 12); // Sat Oct 24 2026, 12:00 UTC
const EOD = Date.UTC(2026, 9, 25) - 1;

const problem = (over = {}) => ({
  id: 'p1',
  type: 'problem',
  title: 'Two Sum',
  archived: false,
  snoozedUntil: null,
  dueAt: Date.UTC(2026, 9, 24, 18),
  ...over,
});

const fire = (items) => notificationsToFire(items, {}, NOW, UTC);

describe('notificationsToFire — problems', () => {
  it('fires once per local day for a due problem, with a stable key', () => {
    const a = fire([problem()]);
    const b = fire([problem()]);
    expect(a).toHaveLength(1);
    expect(a).toEqual(b); // two ticks in a row → same key → downstream dedup
    expect(a[0].key).toBe('problem:p1:2026-10-24');
    expect(a[0].message).toBe('Review due today');
    expect(a[0].itemId).toBe('p1');
  });

  it('says how overdue a problem is', () => {
    const [entry] = fire([problem({ dueAt: Date.UTC(2026, 9, 22, 9) })]);
    expect(entry.message).toBe('Review due 2d overdue');
  });

  it('stays quiet for future problems and archived ones', () => {
    expect(fire([problem({ dueAt: EOD + 1 })])).toHaveLength(0);
    expect(fire([problem({ dueAt: NOW + DAY, archived: true })])).toHaveLength(0);
  });

  it('stays quiet while a snooze is active', () => {
    expect(fire([problem({ snoozedUntil: NOW + 3600_000 })])).toHaveLength(0);
  });

  it('re-notifies when a snooze lapses (fresh, non-colliding key)', () => {
    const snoozedUntil = NOW - 1;
    const [entry] = fire([problem({ snoozedUntil })]);
    expect(entry.key).toBe(`problem:p1:snooze:${snoozedUntil}`);
    expect(entry.message).toBe('Snooze finished — still due today');
  });

  it('does not re-notify a lapsed snooze for a problem no longer due today', () => {
    expect(fire([problem({ snoozedUntil: NOW - 1, dueAt: NOW + 2 * DAY })])).toHaveLength(0);
  });

  it('snooze keys differ per snooze, so re-snoozing re-notifies later', () => {
    const a = fire([problem({ snoozedUntil: NOW - 1000 })]);
    const b = fire([problem({ snoozedUntil: NOW - 500 })]);
    expect(a[0].key).not.toBe(b[0].key);
  });

  it('a snooze that lapsed on an earlier day no longer mutes the daily reminder', () => {
    // Snoozed yesterday, never reviewed, still due: today gets the normal
    // daily key (the old snooze key is already in the fired ledger).
    const yesterday = NOW - DAY;
    const [entry] = fire([problem({ snoozedUntil: yesterday, dueAt: Date.UTC(2026, 9, 23, 9) })]);
    expect(entry.key).toBe('problem:p1:2026-10-24');
    expect(entry.message).toBe('Review due 1d overdue');
  });

  it('a snooze that crosses midnight still fires its own lapse key on the new day', () => {
    const lapsedThisMorning = Date.UTC(2026, 9, 24, 0, 30);
    const [entry] = fire([problem({ snoozedUntil: lapsedThisMorning })]);
    expect(entry.key).toBe(`problem:p1:snooze:${lapsedThisMorning}`);
  });

  it('handles an empty list', () => {
    expect(fire([])).toEqual([]);
  });
});

describe('snooze length setting', () => {
  const s = (snoozeMinutes) => ({ notifications: { snoozeMinutes } });
  it('defaults to 60 minutes and clamps to 5 min – 24 h', () => {
    expect(snoozeMinutes({})).toBe(60);
    expect(snoozeMinutes(s('abc'))).toBe(60);
    expect(snoozeMinutes(s(0))).toBe(60);
    expect(snoozeMinutes(s(2))).toBe(5);
    expect(snoozeMinutes(s('90'))).toBe(90);
    expect(snoozeMinutes(s(99999))).toBe(1440);
    expect(snoozeDurationMs(s(15))).toBe(15 * 60_000);
  });
  it('labels the button compactly', () => {
    expect(snoozeLabel({})).toBe('1h');
    expect(snoozeLabel(s(15))).toBe('15m');
    expect(snoozeLabel(s(90))).toBe('1h 30m');
    expect(snoozeLabel(s(1440))).toBe('24h');
  });
});

describe('pruneFired', () => {
  it('drops entries older than the cutoff and keeps recent ones', () => {
    const fired = {
      'problem:a:2026-09-01': NOW - 40 * DAY, // 40d old → gone
      'problem:b:2026-10-24': NOW - 1, // fresh → kept
      'problem:c:2026-10-24': 'garbage', // malformed → dropped
    };
    expect(pruneFired(fired, NOW)).toEqual({ 'problem:b:2026-10-24': NOW - 1 });
  });

  it('never mutates its input and tolerates null', () => {
    const fired = { k: NOW };
    pruneFired(fired, NOW);
    expect(fired).toEqual({ k: NOW });
    expect(pruneFired(null, NOW)).toEqual({});
  });
});

describe('notificationId / parseNotificationId', () => {
  const roundTrip = (entry) => parseNotificationId(notificationId(entry));

  it('recovers the item id for keys that do not embed it (anime, contest)', () => {
    const anime = { key: 'anime:21:5:10', itemId: 'a-uuid', type: 'anime' };
    expect(roundTrip(anime)).toEqual({ type: 'anime', itemId: 'a-uuid', key: 'anime:21:5:10' });

    const contest = { key: 'contest:codeforces:1900:30', itemId: 'c-uuid', type: 'contest' };
    expect(roundTrip(contest)).toEqual({ type: 'contest', itemId: 'c-uuid', key: 'contest:codeforces:1900:30' });
  });

  it('marks both morning and evening digests as type digest with no item', () => {
    expect(roundTrip({ key: 'digest:2026-10-24', type: 'digest' })).toEqual({
      type: 'digest',
      itemId: null,
      key: 'digest:2026-10-24',
    });
    expect(roundTrip({ key: 'digest-eve:2026-10-24', type: 'digest' }).type).toBe('digest');
  });

  it('survives item ids containing colons', () => {
    const entry = { key: 'task:weird:id:123', itemId: 'weird:id', type: 'task' };
    expect(roundTrip(entry).itemId).toBe('weird:id');
  });

  it('round-trips every entry notificationsToFire produces', () => {
    const items = [
      problem(),
      { id: 'an1', type: 'anime', title: 'Show', anilistId: 21, nextEpisode: 5, nextAiringAt: NOW + 5 * 60_000, notifyLeadMinutes: 10 },
      { id: 'co1', type: 'contest', title: 'Round', platform: 'codeforces', externalId: '1900', startAt: NOW + 20 * 60_000, durationSeconds: 7200, starred: true },
    ];
    const settings = { notifications: { contestLeadMinutes: [30] } };
    const entries = notificationsToFire(items, settings, NOW, UTC);
    expect(entries.map((e) => e.type).sort()).toEqual(['anime', 'contest', 'problem']);
    for (const e of entries) {
      expect(roundTrip(e)).toEqual({ type: e.type, itemId: e.itemId, key: e.key });
    }
  });

  it('rejects ids that are not ours', () => {
    expect(parseNotificationId('other:problem:x:y')).toBeNull();
    expect(parseNotificationId('remindr')).toBeNull();
    expect(parseNotificationId('remindr:task:%E0%A4%A:k')).toBeNull(); // malformed encoding
  });
});

describe('tasks stale snooze & nextWakeAtMs', () => {
  it('a task snooze that lapsed on an earlier day no longer mutes the reminder', () => {
    const t = {
      id: 't1',
      type: 'task',
      title: 'Pay bill',
      archived: false,
      done: false,
      hasTime: true,
      dueAt: NOW - 2 * DAY,
      snoozedUntil: NOW - DAY,
    };
    const [entry] = fire([t]);
    expect(entry.key).toBe(`task:t1:${t.dueAt}`);
    expect(entry.message).toMatch(/Overdue/);
  });

  it('picks earliest future wake among midnight, digest, snooze, anime, and contest leads', () => {
    const settings = {
      digest: { enabled: true, time: '14:00', evening: { enabled: false, time: '20:00' } },
      notifications: { animeLeadMinutes: 10, contestLeadMinutes: [30], remindAllContests: false },
    };
    // Only midnight rollover (endOfLocalDay + 1000ms = 00:00:00.999 next day)
    expect(nextWakeAtMs([], { digest: { enabled: false } }, {}, NOW, UTC)).toBe(Date.UTC(2026, 9, 25, 0, 0, 0, 999));
    // Digest at 14:00 UTC beats midnight
    expect(nextWakeAtMs([], settings, {}, NOW, UTC)).toBe(Date.UTC(2026, 9, 24, 14, 0));
    // Anime lead at 12:20 beats digest at 14:00
    const an = { id: 'a1', type: 'anime', archived: false, nextAiringAt: NOW + 30 * 60_000, notifyLeadMinutes: null };
    expect(nextWakeAtMs([an], settings, {}, NOW, UTC)).toBe(NOW + 20 * 60_000);
    // Contest lead beats anime lead
    const co = { id: 'c1', type: 'contest', archived: false, starred: true, startAt: NOW + 40 * 60_000 };
    expect(nextWakeAtMs([an, co], settings, {}, NOW, UTC)).toBe(NOW + 10 * 60_000);
    // Clamps to 30s floor when digest is overdue and unfired
    const overdueDigest = { digest: { enabled: true, time: '08:00' } };
    expect(nextWakeAtMs([], overdueDigest, {}, NOW, UTC)).toBe(NOW + 30_000);
  });
});
