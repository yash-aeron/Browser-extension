// Pure "what is due / airing today" queries. Returns grouped, view-ready
// sections — the popup Today view, the badge count and (stage f) the digest
// all read from here so the three can never disagree.

import { endOfLocalDay, startOfLocalDay, localDateKey, DAY_MS } from './time.js';
import { habitDue } from './habits.js';

export function isSnoozed(item, nowMs) {
  return typeof item.snoozedUntil === 'number' && item.snoozedUntil > nowMs;
}

/**
 * Escalating state for a task. Timed tasks use their dueAt; all-day tasks
 * (hasTime: false) run until the END of their due day, then flip overdue.
 */
export function taskState(task, nowMs, tz) {
  if (task.done) return 'done';
  const deadline = task.hasTime ? task.dueAt : endOfLocalDay(task.dueAt, tz);
  if (deadline <= nowMs) return 'overdue';
  if (deadline - nowMs <= 24 * 3_600_000) return 'due-soon';
  return 'upcoming';
}

/**
 * @param {object} opts
 * @param {boolean} opts.carryOver - Today's view includes overdue items from
 *   previous days; previews (tomorrow) must not.
 */
function collectSections(items, settings, sod, eod, nowMs, tz, { carryOver = true } = {}) {
  const sections = { problems: [], anime: [], contests: [], habits: [], tasks: [] };

  for (const item of items) {
    if (item.archived) continue;

    if (item.type === 'problem') {
      if (isSnoozed(item, nowMs) || item.dueAt > eod) continue;
      if (!carryOver && item.dueAt < sod) continue;
      sections.problems.push({ item, overdue: item.dueAt < sod });
    }

    if (item.type === 'anime' && Number.isFinite(item.nextAiringAt)) {
      // Only today's airing counts; shows with a stale/finished schedule
      // (nextAiringAt already in the past) drop out of Today until a refresh
      // moves them to the next episode.
      if (item.nextAiringAt >= sod && item.nextAiringAt <= eod) {
        sections.anime.push({ item, airAt: item.nextAiringAt });
      }
    }
    if (item.type === 'contest' && Number.isFinite(item.startAt)) {
      if (item.startAt >= sod && item.startAt <= eod) {
        sections.contests.push({ item });
      }
    }
    if (item.type === 'habit') {
      const todayKey = localDateKey(nowMs, tz);
      if (!habitDue(item, todayKey)) continue;
      sections.habits.push({ item, doneToday: item.lastDoneDate === todayKey });
    }

    if (item.type === 'task') {
      if (item.done || isSnoozed(item, nowMs) || item.dueAt > eod) continue;
      if (!carryOver && item.dueAt < sod) continue;
      sections.tasks.push({ item, state: taskState(item, nowMs, tz) });
    }
  }

  sections.problems.sort((a, b) => a.item.dueAt - b.item.dueAt);
  sections.anime.sort((a, b) => a.airAt - b.airAt);
  sections.contests.sort((a, b) => a.item.startAt - b.item.startAt);
  sections.habits.sort((a, b) => a.item.title.localeCompare(b.item.title));
  sections.tasks.sort((a, b) => a.item.dueAt - b.item.dueAt);
  // Badge semantics: a habit already completed today is not "due".
  const totalDue =
    sections.problems.length +
    sections.anime.length +
    sections.contests.length +
    sections.tasks.length +
    sections.habits.filter((h) => !h.doneToday).length;
  return { sections, totalDue, sod, eod };
}

/**
 * Everything due or airing today, grouped by type.
 * Returns { sections: {problems, anime, contests, habits, tasks}, totalDue }.
 * Each entry is { item, ...computed flags } — never the bare item, so types
 * added later can attach view fields without callers changing shape.
 */
export function itemsDueToday(items, settings, nowMs, tz) {
  return collectSections(items, settings, startOfLocalDay(nowMs, tz), endOfLocalDay(nowMs, tz), nowMs, tz);
}

/** Same shape, but for the local day `dayOffset` days from today (1 = tomorrow). */
export function itemsDueOn(items, settings, nowMs, dayOffset, tz) {
  const ref = nowMs + dayOffset * DAY_MS;
  return collectSections(items, settings, startOfLocalDay(ref, tz), endOfLocalDay(ref, tz), nowMs, tz, {
    carryOver: false,
  });
}
