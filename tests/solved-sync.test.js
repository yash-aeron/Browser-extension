import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Integration test of modules/solved-sync.js: real storage module + pure
// planner, with chrome.storage faked and fetch mocked per API host.

const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 9, 24, 12);
const sec = (ms) => Math.floor(ms / 1000);

function installFakeChrome() {
  const area = (map) => ({
    async get(key) {
      return map.has(key) ? { [key]: structuredClone(map.get(key)) } : {};
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) map.set(k, structuredClone(v));
    },
  });
  globalThis.chrome = {
    storage: { local: area(new Map()), sync: area(new Map()), onChanged: { addListener() {} } },
  };
}

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

// What the mocked APIs currently return; tests mutate these.
let cfSubs;
let lcSubs;
let cfDown;

function mockFetch() {
  return vi.fn(async (url, init = {}) => {
    if (url.startsWith('https://codeforces.com/api/user.status')) {
      return cfDown ? json({}, 503) : json({ status: 'OK', result: cfSubs });
    }
    if (url === 'https://leetcode.com/graphql') {
      const body = JSON.parse(init.body);
      if (body.query.includes('question(')) return json({ data: { q0: { difficulty: 'Medium' } } });
      return json({ data: { matchedUser: { username: 'alice' }, recentAcSubmissionList: lcSubs } });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
}

const cfSub = (contestId, index, atMs, verdict = 'OK') => ({
  verdict,
  creationTimeSeconds: sec(atMs),
  problem: { contestId, index, name: `P${contestId}${index}`, rating: 1500 },
});

let store;
let sync;
beforeEach(async () => {
  installFakeChrome();
  vi.stubGlobal('fetch', mockFetch());
  vi.resetModules();
  store = await import('../src/storage/storage.js');
  sync = await import('../src/modules/solved-sync.js');
  await store.init();
  cfSubs = [];
  lcSubs = [];
  cfDown = false;
});
afterEach(() => vi.unstubAllGlobals());

const problems = () => store.getSnapshot().items.filter((i) => i.type === 'problem');

describe('syncSolved', () => {
  it('does nothing without handles', async () => {
    expect(await sync.syncSolved(NOW)).toEqual({});
    expect(fetch).not.toHaveBeenCalled();
  });

  it('imports history on first sync, then only new solves, and reviews due re-solves', async () => {
    await store.patchSettings({ autoImport: { codeforces: 'alice' } });
    cfSubs = [cfSub(1900, 'C', NOW - 2 * DAY), cfSub(1900, 'B', NOW - 3 * DAY, 'WRONG_ANSWER'), cfSub(1800, 'A', NOW - 5 * DAY)];

    const first = await sync.syncSolved(NOW);
    expect(first).toEqual({ codeforces: { ok: true, added: 2, reviewed: 0 } });
    expect(problems().map((p) => p.title).sort()).toEqual(['1800A. P1800A', '1900C. P1900C']);
    expect(store.getSnapshot().state.solvedSync.codeforces).toEqual({ handle: 'alice', cursor: NOW - 2 * DAY });
    expect(store.getSnapshot().cache.codeforcesSolved).toMatchObject({ fetchedAt: expect.any(Number), ok: true });

    // Same data again → nothing new.
    expect((await sync.syncSolved(NOW + HOUR)).codeforces).toMatchObject({ added: 0, reviewed: 0 });

    // Make 1900C due, then re-solve it and solve a brand-new problem.
    const c = problems().find((p) => p.title.startsWith('1900C'));
    await store.updateItem(c.id, { dueAt: NOW });
    cfSubs = [cfSub(1900, 'C', NOW + 2 * HOUR), cfSub(2000, 'D', NOW + 3 * HOUR), ...cfSubs];
    expect((await sync.syncSolved(NOW + 4 * HOUR)).codeforces).toEqual({ ok: true, added: 1, reviewed: 1 });

    const reviewed = store.findItem(c.id);
    expect(reviewed).toMatchObject({ stage: 1, reviewCount: 1, lastReviewedAt: NOW + 2 * HOUR });
    expect(reviewed.dueAt).toBe(NOW + 2 * HOUR + 3 * DAY);
    expect(problems()).toHaveLength(3);
  });

  it('treats a changed handle as a new first sync', async () => {
    await store.patchSettings({ autoImport: { codeforces: 'alice' } });
    cfSubs = [cfSub(1900, 'C', NOW - DAY)];
    await sync.syncSolved(NOW);
    await store.patchSettings({ autoImport: { codeforces: 'bob' } });
    cfSubs = [cfSub(1700, 'A', NOW - 10 * DAY)]; // older than alice's cursor, but bob is new
    expect((await sync.syncSolved(NOW)).codeforces).toMatchObject({ added: 1 });
    expect(store.getSnapshot().state.solvedSync.codeforces.handle).toBe('bob');
  });

  it('records a failed source without touching items or the cursor', async () => {
    await store.patchSettings({ autoImport: { codeforces: 'alice' } });
    cfDown = true;
    const res = await sync.syncSolved(NOW);
    expect(res.codeforces).toMatchObject({ ok: false, error: 'HTTP 503' });
    expect(problems()).toEqual([]);
    expect(store.getSnapshot().state.solvedSync).toEqual({});
    expect(store.getSnapshot().cache.codeforcesSolved).toMatchObject({ ok: false, error: 'HTTP 503' });
  });

  it('fills LeetCode difficulty for newly added problems', async () => {
    await store.patchSettings({ autoImport: { leetcode: 'alice' } });
    lcSubs = [{ title: 'Add Two Numbers', titleSlug: 'add-two-numbers', timestamp: String(sec(NOW - DAY)) }];
    expect((await sync.syncSolved(NOW)).leetcode).toEqual({ ok: true, added: 1, reviewed: 0 });
    expect(problems()[0]).toMatchObject({ platform: 'leetcode', difficulty: 'medium', url: 'https://leetcode.com/problems/add-two-numbers/' });
  });

  it('reports staleness only for platforms with a handle', async () => {
    expect(sync.syncIsStale(store.getSnapshot(), NOW, 30 * 60_000)).toBe(false);
    await store.patchSettings({ autoImport: { gfg: 'bob' } });
    expect(sync.syncIsStale(store.getSnapshot(), NOW, 30 * 60_000)).toBe(true);
  });
});
