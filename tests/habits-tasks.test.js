import { describe, it, expect } from 'vitest';
import { habitDue, streakAfter, undoStreak, weekdayOfKey, scheduleLabel } from '../src/core/habits.js';
import { taskState } from '../src/core/due.js';
import { notificationsToFire } from '../src/core/notify.js';
import { itemsDueToday } from '../src/core/due.js';

const UTC = 'UTC';
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 24, 12); // Saturday Oct 24 2026

const daily = (over = {}) => ({ id: 'h1', type: 'habit', title: 'Read', archived: false, schedule: { kind: 'daily' }, streak: 0, bestStreak: 0, lastDoneDate: null, ...over });
const weekly = (days, over = {}) => daily({ schedule: { kind: 'weekly', days }, ...over });
const interval = (everyDays, over = {}) => daily({ schedule: { kind: 'interval', everyDays }, ...over });

describe('habitDue', () => {
  it('daily habits are always due; archived never', () => {
    expect(habitDue(daily(), '2026-10-24')).toBe(true);
    expect(habitDue(daily({ archived: true }), '2026-10-24')).toBe(false);
  });

  it('weekly habits respect their days (Sat Oct 24 = weekday 6)', () => {
    expect(weekdayOfKey('2026-10-24')).toBe(6);
    expect(habitDue(weekly([6]), '2026-10-24')).toBe(true);
    expect(habitDue(weekly([1]), '2026-10-24')).toBe(false);
  });

  it('interval habits are due when enough days passed since the last check-in', () => {
    expect(habitDue(interval(3, { lastDoneDate: '2026-10-22' }), '2026-10-24')).toBe(false); // only 2 days
    expect(habitDue(interval(3, { lastDoneDate: '2026-10-21' }), '2026-10-24')).toBe(true); // exactly 3
    expect(habitDue(interval(3, { lastDoneDate: '2026-10-18' }), '2026-10-24')).toBe(true); // overdue counts
    expect(habitDue(interval(3, { lastDoneDate: null }), '2026-10-24')).toBe(true); // never done
  });
});

describe('streakAfter', () => {
  it('chains a daily habit from yesterday', () => {
    expect(streakAfter(daily({ streak: 4, bestStreak: 6, lastDoneDate: '2026-10-23' }), '2026-10-24')).toEqual({
      streak: 5,
      bestStreak: 6,
      lastDoneDate: '2026-10-24',
      prevStreak: 4,
      prevBestStreak: 6,
      prevLastDoneDate: '2026-10-23',
    });
  });

  it('restarts after a missed day', () => {
    expect(streakAfter(daily({ streak: 4, bestStreak: 4, lastDoneDate: '2026-10-20' }), '2026-10-24')).toEqual({
      streak: 1,
      bestStreak: 4,
      lastDoneDate: '2026-10-24',
      prevStreak: 4,
      prevBestStreak: 4,
      prevLastDoneDate: '2026-10-20',
    });
  });

  it('undoStreak restores previous streak and bestStreak', () => {
    const h = daily({ streak: 4, bestStreak: 4, lastDoneDate: '2026-10-23' });
    const done = { ...h, ...streakAfter(h, '2026-10-24') };
    expect(done).toMatchObject({ streak: 5, bestStreak: 5, lastDoneDate: '2026-10-24' });
    expect(undoStreak(done, '2026-10-24')).toEqual({
      streak: 4,
      bestStreak: 4,
      lastDoneDate: '2026-10-23',
      prevStreak: null,
      prevBestStreak: null,
      prevLastDoneDate: null,
    });
    expect(undoStreak(done, '2026-10-25')).toBeNull();
  });

  it('first ever check-in starts a streak of 1', () => {
    expect(streakAfter(daily(), '2026-10-24')).toMatchObject({ streak: 1, bestStreak: 1 });
  });

  it('completing twice on the same day is a no-op', () => {
    const h = daily({ streak: 3, bestStreak: 5, lastDoneDate: '2026-10-24' });
    expect(streakAfter(h, '2026-10-24')).toEqual({ streak: 3, bestStreak: 5, lastDoneDate: '2026-10-24' });
  });

  it('interval habits chain only on the exact cadence', () => {
    expect(streakAfter(interval(3, { streak: 2, bestStreak: 2, lastDoneDate: '2026-10-21' }), '2026-10-24')).toMatchObject({ streak: 3 });
    expect(streakAfter(interval(3, { streak: 2, bestStreak: 2, lastDoneDate: '2026-10-22' }), '2026-10-24')).toMatchObject({ streak: 1 });
  });

  it('weekly habits chain from the previous scheduled day, not the calendar yesterday', () => {
    // Mon/Wed/Fri (1,3,5). Sat Oct 24 completes chain only if Fri Oct 23 was done.
    expect(streakAfter(weekly([1, 3, 5], { streak: 2, bestStreak: 2, lastDoneDate: '2026-10-23' }), '2026-10-24')).toMatchObject({ streak: 3 });
    expect(streakAfter(weekly([1, 3, 5], { streak: 2, bestStreak: 2, lastDoneDate: '2026-10-21' }), '2026-10-24')).toMatchObject({ streak: 1 });
  });

  it('bestStreak grows monotonically', () => {
    expect(streakAfter(daily({ streak: 7, bestStreak: 7, lastDoneDate: '2026-10-23' }), '2026-10-24')).toMatchObject({ streak: 8, bestStreak: 8 });
  });
});

describe('scheduleLabel', () => {
  it('labels each kind', () => {
    expect(scheduleLabel({ kind: 'daily' })).toBe('daily');
    expect(scheduleLabel({ kind: 'weekly', days: [1, 5, 3] })).toBe('Mon, Wed, Fri');
    expect(scheduleLabel({ kind: 'interval', everyDays: 3 })).toBe('every 3d');
  });
});

describe('taskState', () => {
  const task = (over = {}) => ({ id: 't1', type: 'task', title: 'X', archived: false, done: false, hasTime: true, dueAt: NOW, snoozedUntil: null, ...over });

  it('timed tasks escalate upcoming → due-soon → overdue', () => {
    expect(taskState(task({ dueAt: NOW + 3 * DAY }), NOW, UTC)).toBe('upcoming');
    expect(taskState(task({ dueAt: NOW + 2 * 3600_000 }), NOW, UTC)).toBe('due-soon');
    expect(taskState(task({ dueAt: NOW - 60_000 }), NOW, UTC)).toBe('overdue');
    expect(taskState(task({ done: true, dueAt: NOW - DAY }), NOW, UTC)).toBe('done');
  });

  it('all-day tasks stay on time until the END of their due day', () => {
    // due Oct 24 (midnight) — still "due-soon" at 12:00, overdue only on Oct 25
    expect(taskState(task({ hasTime: false, dueAt: Date.UTC(2026, 9, 24) }), NOW, UTC)).toBe('due-soon');
    expect(taskState(task({ hasTime: false, dueAt: Date.UTC(2026, 9, 24) }), NOW + DAY, UTC)).toBe('overdue');
  });
});

const habitItem = (over = {}) => ({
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
const taskItem = (over = {}) => ({ id: 't1', type: 'task', title: 'Submit taxes', archived: false, done: false, hasTime: true, dueAt: NOW - 60_000, snoozedUntil: null, ...over });

describe('notificationsToFire — habits and tasks', () => {
  it('nudges a due, uncompleted habit once per local day, with streak', () => {
    const [entry] = notificationsToFire([habitItem()], {}, NOW, UTC);
    expect(entry.key).toBe('habit:h1:2026-10-24');
    expect(entry.message).toBe('Habit due today · 2-day streak');
  });

  it('stays quiet once the habit is completed today', () => {
    expect(notificationsToFire([habitItem({ lastDoneDate: '2026-10-24' })], {}, NOW, UTC)).toHaveLength(0);
  });

  it('notifies for a task at its due moment; overdue phrasing afterwards', () => {
    const [entry] = notificationsToFire([taskItem()], {}, NOW, UTC);
    expect(entry.key).toBe('task:t1:' + (NOW - 60_000));
    expect(entry.message).toBe('Overdue (today)'); // due earlier today → already past its deadline
  });

  it('task snooze suppresses, then a lapsed snooze re-notifies with a fresh key', () => {
    expect(notificationsToFire([taskItem({ snoozedUntil: NOW + 3600_000 })], {}, NOW, UTC)).toHaveLength(0);
    const [entry] = notificationsToFire([taskItem({ snoozedUntil: NOW - 1 })], {}, NOW, UTC);
    expect(entry.key).toBe(`task:t1:snooze:${NOW - 1}`);
  });

  it('never notifies for completed tasks', () => {
    expect(notificationsToFire([taskItem({ done: true })], {}, NOW, UTC)).toHaveLength(0);
  });
});

describe('itemsDueToday — habits and tasks', () => {
  it('includes due habits with doneToday flag; badge excludes completed ones', () => {
    const { sections, totalDue } = itemsDueToday(
      [habitItem(), habitItem({ id: 'h2', lastDoneDate: '2026-10-24' })],
      {},
      NOW,
      UTC,
    );
    expect(sections.habits.map((h) => h.doneToday)).toEqual([false, true]);
    expect(totalDue).toBe(1); // only the pending habit counts
  });

  it('includes unfinished tasks due today with state; skips done and future', () => {
    const { sections } = itemsDueToday(
      [
        taskItem({ id: 'a', dueAt: NOW + 3600_000 }),
        taskItem({ id: 'b', done: true }),
        taskItem({ id: 'c', dueAt: NOW + 3 * DAY }),
        taskItem({ id: 'd', snoozedUntil: NOW + 3600_000 }),
      ],
      {},
      NOW,
      UTC,
    );
    expect(sections.tasks.map((t) => t.item.id)).toEqual(['a']);
    expect(sections.tasks[0].state).toBe('due-soon');
  });
});
