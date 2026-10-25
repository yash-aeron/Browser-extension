import { describe, it, expect } from 'vitest';
import { itemsDueToday } from '../src/core/due.js';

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
