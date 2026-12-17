// Behavior layer for practice problems — what the UI calls. Glues the pure
// spaced-repetition core to storage; never touches chrome.storage itself.

import { createProblem } from '../core/schema.js';
import { nextReview } from '../core/spaced-repetition.js';
import * as store from '../storage/storage.js';
import { snoozeDurationMs } from '../core/notify.js';

const PLATFORM_PATTERNS = [
  [/leetcode\.com/i, 'leetcode'],
  [/codeforces\.com/i, 'codeforces'],
  [/atcoder\.jp/i, 'atcoder'],
  [/geeksforgeeks\.org/i, 'gfg'],
];

export function detectPlatform(url) {
  for (const [re, platform] of PLATFORM_PATTERNS) {
    if (re.test(url || '')) return platform;
  }
  return 'other';
}

/** '1, 3, 7' → [1,3,7]; null for empty input; throws nothing, returns null if unparseable. */
export function parseLadderInput(text) {
  if (!text || !text.trim()) return null;
  const vals = text
    .split(/[,\s]+/)
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0);
  return vals.length ? vals : null;
}

export async function addProblem(input) {
  const item = createProblem({
    ...input,
    platform: input.platform || detectPlatform(input.url),
  });
  await store.addItem(item);
  return item;
}

/**
 * Apply a review grade ('reviewed' | 'struggled' | 'easy') and reschedule.
 * Returns the updated item (clone) or null if it vanished.
 */
export async function gradeProblem(id, grade) {
  if (!['reviewed', 'struggled', 'easy'].includes(grade)) throw new Error(`unknown grade: ${grade}`);
  // Computed from the item as stored right now (not a possibly stale
  // snapshot), so a grade from the popup and one from a notification can't
  // both apply to the same old stage.
  const nowMs = Date.now();
  const globalLadder = store.getSnapshot().settings.globalLadder;
  return store.updateItemWith(id, (item) =>
    item.type === 'problem' ? nextReview(item, grade, nowMs, globalLadder) : null,
  );
}

/** Snooze for `durationMs`, or the user's snooze length from settings. */
export async function snoozeProblem(id, durationMs = snoozeDurationMs(store.getSnapshot().settings)) {
  return store.updateItem(id, { snoozedUntil: Date.now() + durationMs });
}
