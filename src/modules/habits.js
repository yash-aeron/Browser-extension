// Behavior layer for habits: completing (check-in) applies the pure streak
// math in core/habits.js to today's LOCAL date.

import { createHabit } from '../core/schema.js';
import * as store from '../storage/storage.js';
import { streakAfter } from '../core/habits.js';
import { localDateKey, systemTz } from '../core/time.js';

export async function addHabit(input) {
  const item = createHabit(input);
  await store.addItem(item);
  return item;
}

/** Check the habit off for today. Returns the updated item or null. */
export async function completeHabit(id, nowMs = Date.now()) {
  const item = store.findItem(id);
  if (!item || item.type !== 'habit') return null;
  const todayKey = localDateKey(nowMs, systemTz());
  return store.updateItem(id, streakAfter(item, todayKey));
}
