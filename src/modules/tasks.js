// Behavior layer for one-off tasks and deadlines.

import { createTask } from '../core/schema.js';
import * as store from '../storage/storage.js';

export async function addTask(input) {
  const item = createTask(input);
  await store.addItem(item);
  return item;
}

export async function completeTask(id) {
  return store.updateItem(id, { done: true, doneAt: Date.now(), snoozedUntil: null });
}

export async function snoozeTask(id, durationMs = 3_600_000) {
  return store.updateItem(id, { snoozedUntil: Date.now() + durationMs });
}
