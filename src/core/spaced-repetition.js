// Pure spaced-repetition ladder math. A ladder is an array of day counts,
// e.g. [1, 3, 7, 14, 30]. `stage` is the ladder index whose interval produced
// the CURRENT dueAt — so the interval applied on the next review is:
//   reviewed → ladder[stage + 1]   (advance one rung)
//   easy     → ladder[stage + 2]   (skip a rung)
//   struggled→ ladder[stage - 1]   (step back; floor at 0)
// At the top of the ladder the last interval repeats.
// An item's own ladder (problem.ladder) overrides the global one when set.

import { DEFAULT_LADDER } from './schema.js';

function sanitize(l) {
  return Array.isArray(l) ? l.map(Number).filter((n) => Number.isFinite(n) && n > 0) : [];
}

/** The ladder that governs an item: its own if valid, else the global one. */
export function effectiveLadder(item, globalLadder) {
  const own = sanitize(item?.ladder);
  if (own.length) return own;
  const g = sanitize(globalLadder);
  return g.length ? g : [...DEFAULT_LADDER];
}

/**
 * Compute the patch for a review grade. Returns a NEW object — the input item
 * is never mutated.
 */
export function nextReview(item, grade, nowMs, globalLadder) {
  const ladder = effectiveLadder(item, globalLadder);
  const last = ladder.length - 1;
  let stage = Math.min(Math.max(item.stage || 0, 0), last);

  if (grade === 'reviewed') stage = Math.min(stage + 1, last);
  else if (grade === 'easy') stage = Math.min(stage + 2, last);
  else if (grade === 'struggled') stage = Math.max(stage - 1, 0);
  else throw new Error(`unknown grade: ${grade}`);

  return {
    stage,
    dueAt: nowMs + ladder[stage] * 86_400_000,
    lastReviewedAt: nowMs,
    reviewCount: (item.reviewCount || 0) + 1,
    snoozedUntil: null, // a review ends any snooze; a stale one would mute later reminders
  };
}

/** Day interval each review grade would schedule next for this item. */
export function previewNextDays(item, globalLadder) {
  const ladder = effectiveLadder(item, globalLadder);
  const last = ladder.length - 1;
  const stage = Math.min(Math.max(item?.stage || 0, 0), last);
  return {
    struggled: ladder[Math.max(stage - 1, 0)],
    reviewed: ladder[Math.min(stage + 1, last)],
    easy: ladder[Math.min(stage + 2, last)],
  };
}
