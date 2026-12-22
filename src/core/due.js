// Pure "what is due / airing today" queries. Returns grouped, view-ready
// sections — the popup Today view, the badge count and (stage f) the digest
// all read from here so the three can never disagree.

import { endOfLocalDay, startOfLocalDay, dayBoundsForKey, dateKeyPlus, localDateKey } from './time.js';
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
 * @param {string} opts.dayKey - Local date key ('YYYY-MM-DD') for the target day.
 */
function collectSections(items, settings, sod, eod, nowMs, tz, { carryOver = true, dayKey } = {}) {
  const sections = { problems: [], anime: [], contests: [], habits: [], tasks: [] };
  const targetDayKey = dayKey || localDateKey(sod, tz);
  const todayKey = localDateKey(nowMs, tz);
  const isFutureDay = targetDayKey > todayKey;

  for (const item of items) {
    if (item.archived) continue;

    if (item.type === 'problem') {
      const snoozeRef = isFutureDay ? eod : nowMs;
      if (isSnoozed(item, snoozeRef) || item.dueAt > eod) continue;
      if (!carryOver && item.dueAt < sod) continue;
      sections.problems.push({ item, overdue: item.dueAt < sod });
    }

    if (item.type === 'anime' && Number.isFinite(item.nextAiringAt)) {
      // Only the target day's airing counts; shows with a stale/finished schedule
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
      if (!habitDue(item, targetDayKey)) continue;
      sections.habits.push({ item, doneToday: item.lastDoneDate === targetDayKey });
    }

    if (item.type === 'task') {
      const snoozeRef = isFutureDay ? eod : nowMs;
      if (item.done || isSnoozed(item, snoozeRef) || item.dueAt > eod) continue;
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
  const todayKey = localDateKey(nowMs, tz);
  return collectSections(items, settings, startOfLocalDay(nowMs, tz), endOfLocalDay(nowMs, tz), nowMs, tz, {
    carryOver: true,
    dayKey: todayKey,
  });
}

/** Same shape, but for the local day `dayOffset` days from today (1 = tomorrow). */
export function itemsDueOn(items, settings, nowMs, dayOffset, tz) {
  const targetKey = dateKeyPlus(localDateKey(nowMs, tz), dayOffset);
  const { sod, eod } = dayBoundsForKey(targetKey, tz);
  return collectSections(items, settings, sod, eod, nowMs, tz, {
    carryOver: dayOffset === 0,
    dayKey: targetKey,
  });
}

/**
 * Upcoming items strictly after today through `days` days from today.
 * Returns per-type chronologically sorted arrays plus a `byDate` timeline.
 */
export function itemsUpcoming(items, settings, nowMs, days = 7, tz) {
  const todayKey = localDateKey(nowMs, tz);
  const todayEod = endOfLocalDay(nowMs, tz);
  const { eod: windowEod } = dayBoundsForKey(dateKeyPlus(todayKey, days), tz);

  const contests = [];
  const anime = [];
  const problems = [];
  const tasks = [];
  const flat = [];

  for (const item of items) {
    if (item.archived) continue;
    if (item.type === 'contest' && Number.isFinite(item.startAt) && item.startAt > todayEod && item.startAt <= windowEod) {
      contests.push({ item, at: item.startAt });
      flat.push({ type: 'contest', at: item.startAt, item });
    } else if (
      item.type === 'anime' &&
      Number.isFinite(item.nextAiringAt) &&
      item.nextAiringAt > todayEod &&
      item.nextAiringAt <= windowEod
    ) {
      anime.push({ item, at: item.nextAiringAt, airAt: item.nextAiringAt });
      flat.push({ type: 'anime', at: item.nextAiringAt, item });
    } else if (item.type === 'problem' && item.dueAt > todayEod && item.dueAt <= windowEod) {
      problems.push({ item, at: item.dueAt });
      flat.push({ type: 'problem', at: item.dueAt, item });
    } else if (item.type === 'task' && !item.done && item.dueAt > todayEod && item.dueAt <= windowEod) {
      tasks.push({ item, at: item.dueAt, state: taskState(item, nowMs, tz) });
      flat.push({ type: 'task', at: item.dueAt, item });
    }
  }

  contests.sort((a, b) => a.at - b.at);
  anime.sort((a, b) => a.at - b.at);
  problems.sort((a, b) => a.at - b.at);
  tasks.sort((a, b) => a.at - b.at);
  flat.sort((a, b) => a.at - b.at);

  const dateMap = new Map();
  for (const entry of flat) {
    const dk = localDateKey(entry.at, tz);
    if (!dateMap.has(dk)) dateMap.set(dk, []);
    dateMap.get(dk).push(entry);
  }
  const byDate = [...dateMap.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([dateKey, entries]) => ({ dateKey, entries }));

  return { contests, anime, problems, tasks, byDate, total: flat.length };
}
