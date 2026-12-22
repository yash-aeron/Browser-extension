// Behavior layer for one-off tasks and deadlines.

import { createTask } from '../core/schema.js';
import * as store from '../storage/storage.js';
import { snoozeDurationMs } from '../core/notify.js';

export async function addTask(input) {
  const item = createTask(input);
  await store.addItem(item);
  return item;
}

export async function completeTask(id) {
  return store.updateItem(id, { done: true, doneAt: Date.now(), snoozedUntil: null });
}

export async function uncompleteTask(id) {
  return store.updateItem(id, { done: false, doneAt: null });
}

/** Snooze for `durationMs`, or the user's snooze length from settings. */
export async function snoozeTask(id, durationMs = snoozeDurationMs(store.getSnapshot().settings)) {
  return store.updateItem(id, { snoozedUntil: Date.now() + durationMs });
}
