import { describe, it, expect } from 'vitest';
import { nextReview, effectiveLadder, previewNextDays } from '../src/core/spaced-repetition.js';

const LADDER = [1, 3, 7, 14, 30];
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 24, 12);

const item = (over = {}) => ({ type: 'problem', stage: 0, ladder: null, reviewCount: 0, ...over });

describe('nextReview', () => {
  it('reviewed advances one rung', () => {
    expect(nextReview(item(), 'reviewed', NOW, LADDER)).toEqual({
      stage: 1,
      dueAt: NOW + 3 * DAY,
      lastReviewedAt: NOW,
      reviewCount: 1,
      snoozedUntil: null,
    });
  });

  it('a review clears any snooze', () => {
    expect(nextReview(item({ snoozedUntil: NOW - 1 }), 'reviewed', NOW, LADDER).snoozedUntil).toBeNull();
  });

  it('struggled steps back one rung, floored at 0', () => {
    expect(nextReview(item({ stage: 0 }), 'struggled', NOW, LADDER)).toMatchObject({ stage: 0, dueAt: NOW + 1 * DAY });
    expect(nextReview(item({ stage: 3 }), 'struggled', NOW, LADDER)).toMatchObject({ stage: 2, dueAt: NOW + 7 * DAY });
  });

  it('easy skips a rung', () => {
    expect(nextReview(item({ stage: 0 }), 'easy', NOW, LADDER)).toMatchObject({ stage: 2, dueAt: NOW + 7 * DAY });
  });

  it('clamps at the top of the ladder and repeats the last interval', () => {
    expect(nextReview(item({ stage: 4 }), 'reviewed', NOW, LADDER)).toMatchObject({ stage: 4, dueAt: NOW + 30 * DAY });
    expect(nextReview(item({ stage: 3 }), 'easy', NOW, LADDER)).toMatchObject({ stage: 4, dueAt: NOW + 30 * DAY });
  });

  it('clamps a corrupted stage back into range', () => {
    expect(nextReview(item({ stage: 99 }), 'reviewed', NOW, LADDER)).toMatchObject({ stage: 4, dueAt: NOW + 30 * DAY });
  });

  it('the item ladder overrides the global one', () => {
    expect(nextReview(item({ stage: 0, ladder: [2, 5] }), 'reviewed', NOW, LADDER)).toMatchObject({
      stage: 1,
      dueAt: NOW + 5 * DAY,
    });
  });

  it('an invalid item ladder falls back to the global ladder', () => {
    expect(nextReview(item({ stage: 0, ladder: [0, -1, 'x'] }), 'reviewed', NOW, LADDER)).toMatchObject({
      stage: 1,
      dueAt: NOW + 3 * DAY,
    });
  });

  it('throws on an unknown grade and never mutates the input', () => {
    const input = item({ stage: 2, reviewCount: 4 });
    const snapshotIn = JSON.stringify(input);
    expect(() => nextReview(input, 'meh', NOW, LADDER)).toThrow();
    nextReview(input, 'reviewed', NOW, LADDER);
    expect(JSON.stringify(input)).toBe(snapshotIn);
  });
});

describe('effectiveLadder', () => {
  it('own → global → built-in default, in that order', () => {
    expect(effectiveLadder({ ladder: [2] }, LADDER)).toEqual([2]);
    expect(effectiveLadder({ ladder: null }, [2, 4])).toEqual([2, 4]);
    expect(effectiveLadder({}, [])).toEqual([1, 3, 7, 14, 30]);
    expect(effectiveLadder({ ladder: [] }, undefined)).toEqual([1, 3, 7, 14, 30]);
  });

  it('sanitizes non-positive and non-numeric entries', () => {
    expect(effectiveLadder({ ladder: [0, '7', 3, -2] }, LADDER)).toEqual([7, 3]);
  });
});

describe('previewNextDays', () => {
  it('previews exact intervals for struggled, reviewed, and easy', () => {
    expect(previewNextDays(item({ stage: 0 }), LADDER)).toEqual({ struggled: 1, reviewed: 3, easy: 7 });
    expect(previewNextDays(item({ stage: 2 }), LADDER)).toEqual({ struggled: 3, reviewed: 14, easy: 30 });
    expect(previewNextDays(item({ stage: 4 }), LADDER)).toEqual({ struggled: 14, reviewed: 30, easy: 30 });
  });
});
