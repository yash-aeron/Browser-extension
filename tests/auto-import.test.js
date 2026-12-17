import { describe, it, expect } from 'vitest';
import {
  problemKeyFromUrl,
  normalizeHandle,
  planImport,
  HISTORY_LIMIT,
  HISTORY_PER_DAY,
} from '../src/core/auto-import.js';
import { mapLeetcodeSolve } from '../src/api/leetcode.js';
import { mapCodeforcesSolve, cfDifficulty } from '../src/api/codeforces.js';
import { mapGfgSolved, parseGfgTime } from '../src/api/gfg.js';

const UTC = 'UTC';
const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 9, 24, 12); // Sat Oct 24 2026, 12:00 UTC
const LADDER = [1, 3, 7, 14, 30];

const solve = (slug, solvedAt, over = {}) => ({
  platform: 'leetcode',
  title: slug,
  url: `https://leetcode.com/problems/${slug}/`,
  difficulty: 'easy',
  solvedAt,
  ...over,
});

const problemItem = (over = {}) => ({
  id: 'p1',
  type: 'problem',
  title: 'Two Sum',
  url: 'https://leetcode.com/problems/two-sum/description/',
  archived: false,
  ladder: null,
  stage: 0,
  createdAt: NOW - 3 * DAY,
  lastReviewedAt: null,
  reviewCount: 0,
  dueAt: NOW - DAY, // overdue
  ...over,
});

const plan = (over) =>
  planImport({ items: [], solves: [], cursor: 0, firstSync: false, globalLadder: LADDER, nowMs: NOW, tz: UTC, ...over });

describe('problemKeyFromUrl', () => {
  it('normalizes URL variants of the same problem to one key', () => {
    expect(problemKeyFromUrl('https://leetcode.com/problems/Two-Sum/')).toBe('leetcode:two-sum');
    expect(problemKeyFromUrl('https://leetcode.com/problems/two-sum/description/?envType=x')).toBe('leetcode:two-sum');
    expect(problemKeyFromUrl('https://codeforces.com/problemset/problem/1900/c')).toBe('codeforces:1900/C');
    expect(problemKeyFromUrl('https://codeforces.com/contest/1900/problem/C')).toBe('codeforces:1900/C');
    expect(problemKeyFromUrl('https://codeforces.com/gym/100001/problem/A')).toBe('codeforces:100001/A');
    expect(problemKeyFromUrl('https://www.geeksforgeeks.org/problems/kadanes-algorithm-1587115620/1')).toBe(
      'gfg:kadanes-algorithm-1587115620',
    );
    expect(problemKeyFromUrl('https://practice.geeksforgeeks.org/problems/kadanes-algorithm-1587115620/1')).toBe(
      'gfg:kadanes-algorithm-1587115620',
    );
  });

  it('returns null for unknown sites, non-problem pages and junk', () => {
    expect(problemKeyFromUrl('https://atcoder.jp/contests/abc300/tasks/abc300_a')).toBeNull();
    expect(problemKeyFromUrl('https://leetcode.com/contest/')).toBeNull();
    expect(problemKeyFromUrl('')).toBeNull();
    expect(problemKeyFromUrl('not a url')).toBeNull();
  });
});

describe('normalizeHandle', () => {
  it('accepts bare handles and pasted profile URLs', () => {
    expect(normalizeHandle('leetcode', '  alice ')).toBe('alice');
    expect(normalizeHandle('leetcode', 'https://leetcode.com/u/alice/')).toBe('alice');
    expect(normalizeHandle('codeforces', 'https://codeforces.com/profile/tourist')).toBe('tourist');
    expect(normalizeHandle('gfg', 'https://www.geeksforgeeks.org/user/bob123/')).toBe('bob123');
    expect(normalizeHandle('gfg', 'https://www.geeksforgeeks.org/profile/bob123?tab=activity')).toBe('bob123');
    expect(normalizeHandle('codeforces', '')).toBe('');
  });
});

describe('solve mappers', () => {
  it('maps LeetCode accepted submissions', () => {
    expect(mapLeetcodeSolve({ title: 'Two Sum', titleSlug: 'two-sum', timestamp: '1797134978' })).toEqual({
      platform: 'leetcode',
      title: 'Two Sum',
      url: 'https://leetcode.com/problems/two-sum/',
      difficulty: 'none',
      solvedAt: 1797134978000,
    });
    expect(mapLeetcodeSolve({ titleSlug: 'x', timestamp: 'nope' })).toBeNull();
  });

  it('maps only accepted Codeforces submissions, with rating buckets and gym URLs', () => {
    const sub = (over) => ({
      verdict: 'OK',
      creationTimeSeconds: 1_700_000_000,
      problem: { contestId: 1900, index: 'C', name: 'Anji', rating: 1300 },
      ...over,
    });
    expect(mapCodeforcesSolve(sub())).toEqual({
      platform: 'codeforces',
      title: '1900C. Anji',
      url: 'https://codeforces.com/problemset/problem/1900/C',
      difficulty: 'medium',
      solvedAt: 1_700_000_000_000,
    });
    expect(mapCodeforcesSolve(sub({ verdict: 'WRONG_ANSWER' }))).toBeNull();
    expect(mapCodeforcesSolve(sub({ problem: { index: 'A', name: 'no contest' } }))).toBeNull();
    expect(mapCodeforcesSolve(sub({ problem: { contestId: 100001, index: 'A', name: 'G' } })).url).toBe(
      'https://codeforces.com/gym/100001/problem/A',
    );
    expect([cfDifficulty(800), cfDifficulty(1600), cfDifficulty(2400), cfDifficulty(undefined)]).toEqual([
      'easy',
      'medium',
      'hard',
      'none',
    ]);
  });

  it('maps GfG buckets and parses IST times', () => {
    // 2020-11-14 16:37:09 IST == 11:07:09 UTC
    expect(parseGfgTime('2020-11-14 16:37:09')).toBe(Date.UTC(2020, 10, 14, 11, 7, 9));
    expect(parseGfgTime('garbage')).toBeNull();
    const solves = mapGfgSolved({
      Medium: { 1: { slug: 'circular-tour-1587115620', pname: 'Gas Station', user_subtime: '2020-07-29 12:38:04' } },
      School: { 2: { slug: 'print-1-to-n', pname: 'Print 1 to N', user_subtime: '2020-01-01 00:00:00' } },
      Easy: { 3: { slug: 'broken', pname: 'No time', user_subtime: '' } },
    });
    expect(solves.map((s) => [s.title, s.difficulty])).toEqual([
      ['Gas Station', 'medium'],
      ['Print 1 to N', 'easy'],
    ]);
    expect(solves[0].url).toBe('https://www.geeksforgeeks.org/problems/circular-tour-1587115620/1');
  });
});

describe('planImport — first sync (history import)', () => {
  it('imports the most recent distinct problems, staggering first reviews', () => {
    const solves = Array.from({ length: 12 }, (_, i) => solve(`p${i}`, NOW - (i + 1) * DAY));
    const res = plan({ solves, firstSync: true });
    expect(res.reviews).toEqual([]);
    expect(res.newItems).toHaveLength(12);
    expect(res.newItems[0].title).toBe('p0'); // most recent first
    // first 5 due in 1 day, next 5 in 2 days, last 2 in 3 days
    const dueDays = res.newItems.map((it) => (it.dueAt - NOW) / DAY);
    expect(dueDays).toEqual([1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3]);
    expect(res.cursor).toBe(NOW - DAY);
    expect(HISTORY_PER_DAY).toBe(5);
  });

  it('caps history, skips problems already tracked, and dedupes repeat submissions', () => {
    const many = Array.from({ length: HISTORY_LIMIT + 10 }, (_, i) => solve(`q${i}`, NOW - (i + 1) * HOUR));
    expect(plan({ solves: many, firstSync: true }).newItems).toHaveLength(HISTORY_LIMIT);

    const res = plan({
      firstSync: true,
      items: [problemItem()],
      solves: [solve('two-sum', NOW - HOUR), solve('three-sum', NOW - 2 * HOUR), solve('three-sum', NOW - 5 * HOUR)],
    });
    expect(res.newItems.map((i) => i.title)).toEqual(['three-sum']);
    expect(res.newItems[0]).toMatchObject({ type: 'problem', platform: 'leetcode', difficulty: 'easy', stage: 0 });
  });

  it('handles an account with no solves', () => {
    expect(plan({ firstSync: true })).toEqual({ newItems: [], reviews: [], cursor: 0 });
  });
});

describe('planImport — later syncs', () => {
  const cursor = NOW - 2 * HOUR;

  it('adds only solves newer than the cursor, anchored at the solve time', () => {
    const res = plan({ cursor, solves: [solve('new-one', NOW - HOUR), solve('old-one', NOW - 3 * HOUR)] });
    expect(res.newItems.map((i) => i.title)).toEqual(['new-one']);
    expect(res.newItems[0].dueAt).toBe(NOW - HOUR + DAY); // first rung = 1 day after solving
    expect(res.cursor).toBe(NOW - HOUR);
  });

  it('uses the global ladder for the first interval', () => {
    const res = plan({ cursor, globalLadder: [2, 5], solves: [solve('x', NOW - HOUR)] });
    expect(res.newItems[0].dueAt).toBe(NOW - HOUR + 2 * DAY);
  });

  it('marks a due problem reviewed when re-solved', () => {
    const res = plan({ cursor, items: [problemItem()], solves: [solve('two-sum', NOW - HOUR)] });
    expect(res.newItems).toEqual([]);
    expect(res.reviews).toEqual([
      { itemId: 'p1', patch: { stage: 1, dueAt: NOW - HOUR + 3 * DAY, lastReviewedAt: NOW - HOUR, reviewCount: 1, snoozedUntil: null } },
    ]);
  });

  it('matches a manually added problem by any URL variant', () => {
    const manual = problemItem({ url: 'https://leetcode.com/problems/TWO-SUM' });
    expect(plan({ cursor, items: [manual], solves: [solve('two-sum', NOW - HOUR)] }).reviews).toHaveLength(1);
  });

  it('ignores re-solves of problems that are not due yet, archived, or already reviewed since', () => {
    const notDue = problemItem({ dueAt: NOW + 2 * DAY });
    const archived = problemItem({ archived: true });
    const reviewedAfter = problemItem({ lastReviewedAt: NOW - 30 * 60_000 });
    for (const item of [notDue, archived, reviewedAfter]) {
      const res = plan({ cursor, items: [item], solves: [solve('two-sum', NOW - HOUR)] });
      expect(res).toMatchObject({ newItems: [], reviews: [] });
    }
  });

  it('counts a problem due later today as due', () => {
    const laterToday = problemItem({ dueAt: NOW + 6 * HOUR });
    expect(plan({ cursor, items: [laterToday], solves: [solve('two-sum', NOW - HOUR)] }).reviews).toHaveLength(1);
  });

  it('never moves the cursor backwards and skips unrecognized URLs', () => {
    const res = plan({ cursor: NOW, solves: [solve('a', NOW - HOUR), { ...solve('b', NOW + 1), url: 'https://x.y/z' }] });
    expect(res).toEqual({ newItems: [], reviews: [], cursor: NOW });
  });
});
