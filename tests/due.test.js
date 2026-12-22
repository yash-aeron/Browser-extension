import { describe, it, expect } from 'vitest';
import { itemsDueToday, itemsDueOn, itemsUpcoming } from '../src/core/due.js';

const UTC = 'UTC';
const NY = 'America/New_York';
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 24, 12); // Sat Oct 24 2026, 12:00 UTC

const problem = (id, dueAt, over = {}) => ({
  id,
  type: 'problem',
  title: id,
  archived: false,
  snoozedUntil: null,
  dueAt,
  ...over,
});

const settings = { digest: { sections: {} } }; // due queries don't read settings yet

describe('itemsDueToday — problems', () => {
  it('includes items due today and overdue items; excludes future', () => {
    const { sections, totalDue } = itemsDueToday(
      [
        problem('today', Date.UTC(2026, 9, 24, 18)),
        problem('eod', Date.UTC(2026, 9, 24, 23, 59, 59, 999)),
        problem('overdue', Date.UTC(2026, 9, 22, 9)),
        problem('future', Date.UTC(2026, 9, 25, 9)),
      ],
      settings,
      NOW,
      UTC,
    );
    expect(sections.problems.map((e) => e.item.id)).toEqual(['overdue', 'today', 'eod']);
    expect(sections.problems.map((e) => e.overdue)).toEqual([true, false, false]);
    expect(totalDue).toBe(3);
  });

  it('hides snoozed items until the snooze lapses', () => {
    const { sections } = itemsDueToday(
      [
        problem('snoozed', Date.UTC(2026, 9, 24, 18), { snoozedUntil: NOW + 3600_000 }),
        problem('snooze-lapsed', Date.UTC(2026, 9, 24, 18), { snoozedUntil: NOW - 1 }),
      ],
      settings,
      NOW,
      UTC,
    );
    expect(sections.problems.map((e) => e.item.id)).toEqual(['snooze-lapsed']);
  });

  it('hides archived items', () => {
    const { sections } = itemsDueToday(
      [problem('gone', Date.UTC(2026, 9, 24, 18), { archived: true })],
      settings,
      NOW,
      UTC,
    );
    expect(sections.problems).toHaveLength(0);
  });

  it('respects local-day boundaries across a spring-forward day (NY, Mar 8 2026)', () => {
    const now = Date.UTC(2026, 2, 8, 12); // 08:00 EDT locally
    const { sections, sod, eod } = itemsDueToday(
      [
        problem('late-local', Date.UTC(2026, 2, 8, 20)), // 16:00 EDT — today
        problem('tomorrow-local', Date.UTC(2026, 2, 9, 5)), // 01:00 EDT Mar 9 — tomorrow
        problem('yesterday-local', Date.UTC(2026, 2, 8, 2)), // 23:00 EST Mar 7 — yesterday/overdue
      ],
      settings,
      now,
      NY,
    );
    expect(sections.problems.map((e) => e.item.id)).toEqual(['yesterday-local', 'late-local']);
    expect(sod).toBe(Date.UTC(2026, 2, 8, 5)); // 00:00 EST
    expect(eod).toBe(Date.UTC(2026, 2, 9, 3, 59, 59, 999)); // day is 23h: next midnight 04:00Z − 1ms
  });

  it('always returns all five section buckets (later stages fill them)', () => {
    const { sections } = itemsDueToday([], settings, NOW, UTC);
    expect(Object.keys(sections)).toEqual(['problems', 'anime', 'contests', 'habits', 'tasks']);
  });
});

describe('itemsDueOn & itemsUpcoming', () => {
  it('uses the target day schedule for habits tomorrow and marks doneToday false', () => {
    const sunOnly = {
      id: 'h-sun',
      type: 'habit',
      title: 'Weekly review',
      archived: false,
      schedule: { kind: 'weekly', days: [0] }, // Sun Oct 25 2026
      streak: 1,
      bestStreak: 1,
      lastDoneDate: '2026-10-24',
    };
    const tomorrow = itemsDueOn([sunOnly], settings, NOW, 1, UTC); // NOW is Sat Oct 24
    expect(tomorrow.sections.habits).toHaveLength(1);
    expect(tomorrow.sections.habits[0].doneToday).toBe(false);
  });

  it('does not drop tomorrow items that have a short snooze ending today', () => {
    const p = problem('p-tmr', Date.UTC(2026, 9, 25, 10), { snoozedUntil: NOW + 3600_000 });
    const tomorrow = itemsDueOn([p], settings, NOW, 1, UTC);
    expect(tomorrow.sections.problems.map((e) => e.item.id)).toEqual(['p-tmr']);
  });

  it('handles DST fall-back in itemsDueOn', () => {
    const earlyNov1 = Date.UTC(2026, 10, 1, 4, 30); // 00:30 EDT Nov 1
    const nov2 = problem('nov2', Date.UTC(2026, 10, 2, 12)); // 07:00 EST Nov 2
    const tomorrow = itemsDueOn([nov2], settings, earlyNov1, 1, NY);
    expect(tomorrow.sections.problems.map((e) => e.item.id)).toEqual(['nov2']);
  });

  it('groups upcoming 7-day items chronologically byDate and excludes today/past/archived', () => {
    const items = [
      problem('p-today', Date.UTC(2026, 9, 24, 18)),
      problem('p-day2', Date.UTC(2026, 9, 26, 9)),
      problem('p-day10', Date.UTC(2026, 10, 4, 9)),
      { id: 'c1', type: 'contest', title: 'CF', archived: false, startAt: Date.UTC(2026, 9, 25, 14), durationSeconds: 7200 },
      { id: 'a1', type: 'anime', title: 'Show', archived: false, anilistId: 1, nextEpisode: 3, nextAiringAt: Date.UTC(2026, 9, 25, 18) },
      { id: 't1', type: 'task', title: 'Done', archived: false, done: true, hasTime: true, dueAt: Date.UTC(2026, 9, 25, 10) },
      { id: 't2', type: 'task', title: 'Arch', archived: true, done: false, hasTime: true, dueAt: Date.UTC(2026, 9, 25, 10) },
    ];
    const up = itemsUpcoming(items, settings, NOW, 7, UTC);
    expect(up.total).toBe(3);
    expect(up.byDate.map((g) => g.dateKey)).toEqual(['2026-10-25', '2026-10-26']);
    expect(up.byDate[0].entries.map((e) => e.item.id)).toEqual(['c1', 'a1']);
    expect(up.byDate[1].entries.map((e) => e.item.id)).toEqual(['p-day2']);
  });
});
