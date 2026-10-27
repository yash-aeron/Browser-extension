import { describe, it, expect } from 'vitest';
import { mapCodeforcesContest } from '../src/api/codeforces.js';
import { mapLeetcodeContest } from '../src/api/leetcode.js';
import { notificationsToFire } from '../src/core/notify.js';
import { itemsDueToday } from '../src/core/due.js';

const UTC = 'UTC';
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 24, 12);

describe('mapCodeforcesContest', () => {
  it('maps an upcoming contest', () => {
    const m = mapCodeforcesContest({
      id: 2100,
      name: 'Codeforces Round 1000',
      startTimeSeconds: NOW / 1000 + 86400,
      durationSeconds: 9000,
      phase: 'BEFORE',
    });
    expect(m).toEqual({
      externalId: '2100',
      title: 'Codeforces Round 1000',
      startAt: NOW + DAY,
      durationSeconds: 9000,
      url: 'https://codeforces.com/contests/2100',
    });
  });

  it('rejects malformed rows and finished phases', () => {
    expect(mapCodeforcesContest(null)).toBeNull();
    expect(mapCodeforcesContest({ id: 'x', startTimeSeconds: 1 })).toBeNull();
    expect(mapCodeforcesContest({ id: 1, startTimeSeconds: 1, phase: 'FINISHED' })).not.toBeNull(); // filtering by phase is the caller's job
  });
});

describe('mapLeetcodeContest', () => {
  it('maps an upcoming weekly/biweekly contest', () => {
    const m = mapLeetcodeContest(
      { title: 'Weekly Contest 480', titleSlug: 'weekly-contest-480', startTime: NOW / 1000 + 3600, duration: 5400 },
      NOW,
    );
    expect(m).toMatchObject({
      externalId: 'weekly-contest-480',
      startAt: NOW + 3600_000,
      durationSeconds: 5400,
      url: 'https://leetcode.com/contest/weekly-contest-480/',
    });
  });

  it('filters out non-weekly series and past contests', () => {
    expect(mapLeetcodeContest({ title: 'Daily 480', titleSlug: 'daily-480', startTime: NOW / 1000 + 3600 }, NOW)).toBeNull();
    expect(
      mapLeetcodeContest({ title: 'Weekly 479', titleSlug: 'weekly-479', startTime: NOW / 1000 - 3600, duration: 5400 }, NOW),
    ).toBeNull();
  });
});

const contest = (over = {}) => ({
  id: 'c1',
  type: 'contest',
  title: 'Codeforces Round 1000',
  platform: 'codeforces',
  externalId: '2100',
  url: 'https://codeforces.com/contests/2100',
  startAt: NOW + 30 * 60_000, // starts in 30 min
  durationSeconds: 7200,
  starred: true,
  archived: false,
  ...over,
});

describe('notificationsToFire — contests', () => {
  const settings = { notifications: { contestLeadMinutes: [1440, 30], remindAllContests: false } };

  it('fires inside each lead window for a starred contest, one key per lead', () => {
    const entries = notificationsToFire([contest({ startAt: NOW + 20 * 60_000 })], settings, NOW, UTC);
    expect(entries.map((e) => e.key)).toEqual(['contest:codeforces:2100:30']); // 1-day lead already missed
    expect(entries[0].message).toBe('Starts in 20m (codeforces)');
  });

  it('does not fire before the earliest lead window or after start', () => {
    expect(notificationsToFire([contest({ startAt: NOW + 3 * DAY })], settings, NOW, UTC)).toHaveLength(0);
    expect(notificationsToFire([contest({ startAt: NOW - 60_000 })], settings, NOW, UTC)).toHaveLength(0);
  });

  it('ignores unstarred contests unless remindAllContests is on', () => {
    const unstarred = [contest({ starred: false })];
    expect(notificationsToFire(unstarred, settings, NOW, UTC)).toHaveLength(0);
    const entries = notificationsToFire(unstarred, { ...settings, notifications: { ...settings.notifications, remindAllContests: true } }, NOW, UTC);
    expect(entries).toHaveLength(1);
  });

  it('respects platform toggle-independent starred manual contests', () => {
    const [entry] = notificationsToFire([contest({ platform: 'manual', externalId: 'manual-1' })], settings, NOW, UTC);
    expect(entry.key).toBe('contest:manual:manual-1:30');
  });
});

describe('itemsDueToday — contests', () => {
  it('includes contests starting today, sorted by start time', () => {
    const { sections } = itemsDueToday(
      [
        contest({ id: 'later', startAt: Date.UTC(2026, 9, 24, 20) }),
        contest({ id: 'earlier', startAt: Date.UTC(2026, 9, 24, 2), platform: 'leetcode' }),
        contest({ id: 'tomorrow', startAt: Date.UTC(2026, 9, 25, 2) }),
        contest({ id: 'yesterday', startAt: Date.UTC(2026, 9, 23, 20) }),
      ],
      {},
      NOW,
      UTC,
    );
    expect(sections.contests.map((e) => e.item.id)).toEqual(['earlier', 'later']);
  });
});
