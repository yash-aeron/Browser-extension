// Pure habit schedule math. Habits are LOCAL-calendar based: `todayKey` is a
// 'YYYY-MM-DD' local date key and streaks count consecutive scheduled days.

import { dateKeyDiff, dateKeyPlus } from './time.js';

/** 0 = Sunday … 6 = Saturday for a date key. */
export function weekdayOfKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Is the habit scheduled on `todayKey`? (Completion state is separate.) */
export function habitDue(habit, todayKey) {
  if (habit.archived) return false;
  const s = habit.schedule;
  if (!s) return false;
  if (s.kind === 'daily') return true;
  if (s.kind === 'weekly') {
    return Array.isArray(s.days) && s.days.includes(weekdayOfKey(todayKey));
  }
  if (s.kind === 'interval') {
    if (!habit.lastDoneDate) return true; // never done → due since creation
    return dateKeyDiff(habit.lastDoneDate, todayKey) >= s.everyDays;
  }
  return false;
}

/** The most recent scheduled day strictly before `todayKey` for a weekly habit, or null. */
function lastScheduledDayBefore(schedule, todayKey) {
  for (let back = 1; back <= 7; back++) {
    const key = dateKeyPlus(todayKey, -back);
    if (schedule.days.includes(weekdayOfKey(key))) return key;
  }
  return null;
}

/**
 * Result of completing the habit on `todayKey`. Returns the patch to merge:
 * streak +1 when the previous completion chains (yesterday for daily, exactly
 * `everyDays` ago for interval, the previous scheduled day for weekly), else
 * the streak restarts at 1. Completing twice on the same day is a no-op.
 */
export function streakAfter(habit, todayKey) {
  if (habit.lastDoneDate === todayKey) {
    return { streak: habit.streak || 0, bestStreak: habit.bestStreak || 0, lastDoneDate: habit.lastDoneDate };
  }

  const s = habit.schedule || { kind: 'daily' };
  let continues = false;
  if (s.kind === 'weekly') {
    const prev = lastScheduledDayBefore(s, todayKey);
    continues = prev !== null && habit.lastDoneDate === prev;
  } else if (s.kind === 'interval') {
    continues =
      !!habit.lastDoneDate && Number.isFinite(s.everyDays) && dateKeyDiff(habit.lastDoneDate, todayKey) === s.everyDays;
  } else {
    continues = habit.lastDoneDate === dateKeyPlus(todayKey, -1);
  }

  const streak = (continues ? habit.streak || 0 : 0) + 1;
  return {
    streak,
    bestStreak: Math.max(habit.bestStreak || 0, streak),
    lastDoneDate: todayKey,
    prevStreak: habit.streak || 0,
    prevBestStreak: habit.bestStreak || 0,
    prevLastDoneDate: habit.lastDoneDate ?? null,
  };
}

/**
 * Undo a check-in made on `todayKey`, restoring the previous streak state.
 * Returns null if the habit wasn't completed on `todayKey`.
 */
export function undoStreak(habit, todayKey) {
  if (habit.lastDoneDate !== todayKey) return null;
  return {
    streak: habit.prevStreak ?? Math.max(0, (habit.streak || 1) - 1),
    bestStreak: habit.prevBestStreak ?? (habit.bestStreak || 0),
    lastDoneDate: habit.prevLastDoneDate ?? null,
    prevStreak: null,
    prevBestStreak: null,
    prevLastDoneDate: null,
  };
}

/** Short human label for a schedule: 'daily' · 'Mon, Wed, Fri' · 'every 3d'. */
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export function scheduleLabel(schedule) {
  if (!schedule) return '';
  if (schedule.kind === 'daily') return 'daily';
  if (schedule.kind === 'weekly') {
    return (schedule.days || [])
      .slice()
      .sort((a, b) => a - b)
      .map((d) => WD[d] ?? '?')
      .join(', ');
  }
  if (schedule.kind === 'interval') return `every ${schedule.everyDays}d`;
  return '';
}
