// Behavior layer for habits: completing (check-in) applies the pure streak
// math in core/habits.js to today's LOCAL date.

import { createHabit } from '../core/schema.js';
import * as store from '../storage/storage.js';
import { streakAfter, undoStreak } from '../core/habits.js';
import { localDateKey, systemTz } from '../core/time.js';

export async function addHabit(input) {
  const item = createHabit(input);
  await store.addItem(item);
  return item;
}

/** Check the habit off for today. Returns the updated item or null. */
export async function completeHabit(id, nowMs = Date.now()) {
  const todayKey = localDateKey(nowMs, systemTz());
  // Streak math runs on the stored item, so a double check-in from two
  // places can't count twice.
  return store.updateItemWith(id, (item) => (item.type === 'habit' ? streakAfter(item, todayKey) : null));
}

/** Undo today's check-in and restore the previous streak state. */
export async function uncompleteHabit(id, nowMs = Date.now()) {
  const todayKey = localDateKey(nowMs, systemTz());
  return store.updateItemWith(id, (item) => (item.type === 'habit' ? undoStreak(item, todayKey) : null));
}
