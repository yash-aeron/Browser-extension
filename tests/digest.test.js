import { describe, it, expect } from 'vitest';
import { buildDigest, buildTomorrowSummary } from '../src/core/digest.js';
import { notificationsToFire } from '../src/core/notify.js';

const UTC = 'UTC';
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 24, 12); // Sat Oct 24 2026 12:00 UTC

const problem = (over = {}) => ({
  id: 'p1',
  type: 'problem',
  title: 'Two Sum',
  archived: false,
  snoozedUntil: null,
  dueAt: Date.UTC(2026, 9, 24, 18),
  platform: 'leetcode',
  difficulty: 'none',
  ...over,
});
const anime = (over = {}) => ({
  id: 'a1',
  type: 'anime',
  title: 'Frieren',
  archived: false,
  anilistId: 1,
  nextEpisode: 8,
  nextAiringAt: Date.UTC(2026, 9, 24, 20),
  ...over,
});
const contest = (over = {}) => ({
  id: 'c1',
  type: 'contest',
  title: 'CF Round',
  archived: false,
  platform: 'codeforces',
  externalId: '1',
  startAt: Date.UTC(2026, 9, 24, 15),
  durationSeconds: 7200,
  starred: true,
  ...over,
});
const habit = (over = {}) => ({
  id: 'h1',
  type: 'habit',
  title: 'Read',
  archived: false,
  schedule: { kind: 'daily' },
  streak: 2,
  bestStreak: 2,
  lastDoneDate: null,
  ...over,
});
const task = (over = {}) => ({
  id: 't1',
  type: 'task',
  title: 'Taxes',
  archived: false,
  done: false,
  hasTime: true,
  dueAt: Date.UTC(2026, 9, 24, 22),
  snoozedUntil: null,
  ...over,
});

const fullSettings = (over = {}) => ({
  digest: {
    enabled: true,
    time: '08:00',
    sections: { problems: true, anime: true, contests: true, habits: true, tasks: true },
    evening: { enabled: false, time: '20:00' },
    ...over,
  },
});

describe('buildDigest', () => {
  it('summarizes the day exactly as specified', () => {
    const d = buildDigest([problem(), problem({ id: 'p2', title: 'B' }), anime(), contest(), task(), task({ id: 't2', title: 'X' })], fullSettings(), NOW, UTC);
    expect(d.summary).toBe('2 problems to review, 1 anime airing, 1 contest, 2 tasks');
  });

  it('drops completed habits from counts and sections', () => {
    const d = buildDigest([habit(), habit({ id: 'h2', title: 'Run', lastDoneDate: '2026-10-24' })], fullSettings(), NOW, UTC);
    expect(d.summary).toBe('1 habit');
    expect(d.sections.habits.map((e) => e.item.id)).toEqual(['h1']);
  });

  it('respects section toggles', () => {
    const settings = fullSettings({ sections: { problems: true, anime: false, contests: false, habits: false, tasks: false } });
    const d = buildDigest([problem(), anime(), contest(), habit(), task()], settings, NOW, UTC);
    expect(d.summary).toBe('1 problem to review');
    expect(d.sections.anime).toBeUndefined();
  });

  it('collects overdue problems and overdue tasks', () => {
    const d = buildDigest(
      [problem({ dueAt: Date.UTC(2026, 9, 22) }), task({ dueAt: Date.UTC(2026, 9, 23) }), task({ id: 't3', dueAt: Date.UTC(2026, 9, 24, 23) })],
      fullSettings(),
      NOW,
      UTC,
    );
    expect(d.overdue.problems.map((e) => e.item.id)).toEqual(['p1']);
    expect(d.overdue.tasks.map((e) => e.item.id)).toEqual(['t1']);
  });

  it('previews tomorrow', () => {
    const d = buildDigest(
      [problem({ dueAt: Date.UTC(2026, 9, 25, 9) }), contest({ startAt: Date.UTC(2026, 9, 25, 14) })],
      fullSettings(),
      NOW,
      UTC,
    );
    expect(d.tomorrow.dateKey).toBe('2026-10-25');
    expect(d.tomorrow.summary).toBe('1 problem to review, 1 contest');
    expect(d.summary).toBe('nothing due'); // nothing today
  });

  it('says nothing due for an empty state', () => {
    expect(buildDigest([], fullSettings(), NOW, UTC).summary).toBe('nothing due');
  });
});

describe('buildTomorrowSummary', () => {
  it('summarizes only tomorrow', () => {
    expect(buildTomorrowSummary([problem({ dueAt: Date.UTC(2026, 9, 25, 9) }), task()], fullSettings(), NOW, UTC)).toBe('1 problem to review');
  });
});

describe('digest notifications', () => {
  it('fires after the digest wall time, keyed once per local day', () => {
    // Digest time 08:00 local; NOW is 12:00 UTC — passed.
    const entries = notificationsToFire([], fullSettings(), NOW, UTC);
    const digest = entries.find((e) => e.key.startsWith('digest:'));
    expect(digest.key).toBe('digest:2026-10-24');
    expect(digest.message).toBe('nothing due');
  });

  it('does not fire before the digest wall time', () => {
    const entries = notificationsToFire([], fullSettings(), Date.UTC(2026, 9, 24, 5), UTC);
    expect(entries.filter((e) => e.type === 'digest')).toHaveLength(0);
  });

  it('missed digests fire on catch-up (browser closed at 08:00, opens at noon)', () => {
    // Same 12:00 UTC query IS the catch-up — same assertion as the first test by design.
    const entries = notificationsToFire([], fullSettings(), NOW, UTC);
    expect(entries.filter((e) => e.type === 'digest')).toHaveLength(1);
  });

  it('fires the evening preview only when enabled and after its time', () => {
    const off = fullSettings();
    expect(notificationsToFire([], off, NOW, UTC).some((e) => e.key.startsWith('digest-eve:'))).toBe(false);

    const on = fullSettings({ evening: { enabled: true, time: '19:00' } });
    expect(notificationsToFire([], on, Date.UTC(2026, 9, 24, 5), UTC).some((e) => e.key.startsWith('digest-eve:'))).toBe(false);
    // 20:00 UTC — after the 19:00 evening wall time
    const [eve] = notificationsToFire([], on, Date.UTC(2026, 9, 24, 20), UTC).filter((e) => e.key.startsWith('digest-eve:'));
    expect(eve.key).toBe('digest-eve:2026-10-24');
  });

  it('disabled digest stays silent', () => {
    const settings = fullSettings();
    settings.digest.enabled = false;
    expect(notificationsToFire([], settings, NOW, UTC)).toHaveLength(0);
  });
});
