import { describe, it, expect } from 'vitest';
import {
  createProblem,
  createContest,
  createHabit,
  validateItem,
  normalizeSettings,
  sanitizeUrl,
  uid,
  DEFAULT_SETTINGS,
} from '../src/core/schema.js';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 24, 12);

describe('createProblem', () => {
  it('defaults: stage 0, first review in ladder[0] days, no custom ladder', () => {
    const p = createProblem({ title: 'Two Sum' }, NOW);
    expect(p).toMatchObject({
      type: 'problem',
      title: 'Two Sum',
      platform: 'other',
      difficulty: 'none',
      ladder: null,
      stage: 0,
      dueAt: NOW + 1 * DAY,
      lastReviewedAt: null,
      reviewCount: 0,
      archived: false,
    });
    expect(p.id).toBeTruthy();
  });

  it('firstDueInDays 0 → due immediately; custom ladder seeds from its first rung', () => {
    expect(createProblem({ title: 'A', firstDueInDays: 0 }, NOW).dueAt).toBe(NOW);
    expect(createProblem({ title: 'A', ladder: [2, 5] }, NOW).dueAt).toBe(NOW + 2 * DAY);
  });
});

describe('validateItem', () => {
  it('accepts a well-formed problem', () => {
    expect(validateItem(createProblem({ title: 'X' }, NOW)).ok).toBe(true);
  });
  it('flags missing title, bad stage, bad ladder', () => {
    const p = createProblem({ title: 'X' }, NOW);
    expect(validateItem({ ...p, title: ' ' }).ok).toBe(false);
    expect(validateItem({ ...p, stage: -1 }).ok).toBe(false);
    expect(validateItem({ ...p, ladder: [1, 0] }).ok).toBe(false);
  });
  it('flags contests missing startAt and habits with bad schedules', () => {
    const c = createContest({ platform: 'manual', externalId: 'x', title: 'T', startAt: NOW, durationSeconds: 3600 }, NOW);
    expect(validateItem(c).ok).toBe(true);
    expect(validateItem({ ...c, startAt: 'soon' }).ok).toBe(false);

    const h = createHabit({ title: 'Read', schedule: { kind: 'daily' } }, NOW);
    expect(validateItem(h).ok).toBe(true);
    expect(validateItem({ ...h, schedule: { kind: 'weekly', days: [] } }).ok).toBe(false);
    expect(validateItem({ ...h, schedule: { kind: 'someday' } }).ok).toBe(false);
  });
  it('flags unknown types', () => {
    expect(validateItem({ id: 'a', type: 'party', title: 'T' }).ok).toBe(false);
  });
});

describe('normalizeSettings', () => {
  it('fills every nested default from empty input', () => {
    expect(normalizeSettings()).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({})).toEqual(DEFAULT_SETTINGS);
  });
  it('preserves overrides and merges nested sections', () => {
    const s = normalizeSettings({
      globalLadder: [2, 4, 8],
      digest: { time: '09:30', sections: { anime: false } },
    });
    expect(s.globalLadder).toEqual([2, 4, 8]);
    expect(s.digest.time).toBe('09:30');
    expect(s.digest.sections).toEqual({ ...DEFAULT_SETTINGS.digest.sections, anime: false });
    expect(s.digest.evening).toEqual(DEFAULT_SETTINGS.digest.evening);
  });
});

describe('uid', () => {
  it('produces unique ids', () => {
    const seen = new Set(Array.from({ length: 1000 }, () => uid()));
    expect(seen.size).toBe(1000);
  });
});

describe('theme & sanitizeUrl', () => {
  it('normalizes theme setting and falls back to system', () => {
    expect(normalizeSettings({ theme: 'dark' }).theme).toBe('dark');
    expect(normalizeSettings({ theme: 'light' }).theme).toBe('light');
    expect(normalizeSettings({ theme: 'neon' }).theme).toBe('system');
  });

  it('allows only http and https URLs', () => {
    expect(sanitizeUrl('https://leetcode.com/problems/two-sum/')).toBe('https://leetcode.com/problems/two-sum/');
    expect(sanitizeUrl('http://example.com')).toBe('http://example.com');
    expect(sanitizeUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeUrl('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(sanitizeUrl('not a url')).toBe('');
  });
});
