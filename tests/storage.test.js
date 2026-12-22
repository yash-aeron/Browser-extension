import { describe, it, expect, beforeEach } from 'vitest';
import { vi } from 'vitest';

// Fake chrome.storage good enough for the storage module: get/set per area,
// plus manual emission of storage.onChanged events (Chrome fires these
// automatically; the fake makes tests explicit about it).

function installFakeChrome() {
  const areas = { local: new Map(), sync: new Map() };
  const listeners = new Set();
  const area = (map) => ({
    async get(key) {
      return map.has(key) ? { [key]: structuredClone(map.get(key)) } : {};
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) map.set(k, structuredClone(v));
    },
  });
  globalThis.chrome = {
    storage: {
      local: area(areas.local),
      sync: area(areas.sync),
      onChanged: {
        addListener: (l) => listeners.add(l),
        removeListener: (l) => listeners.delete(l),
      },
    },
  };
  return {
    /** Simulate a storage.onChanged event, as Chrome would deliver it. */
    emit(changes, areaName) {
      for (const l of listeners) l(changes, areaName);
    },
    read(areaName, key) {
      return areas[areaName].get(key);
    },
  };
}

async function freshStorage() {
  vi.resetModules();
  return import('../src/storage/storage.js');
}

let fake;
beforeEach(() => {
  fake = installFakeChrome();
});

describe('storage module', () => {
  it('seeds defaults on first init', async () => {
    const store = await freshStorage();
    const snap = await store.init();
    expect(snap.settings.globalLadder).toEqual([1, 3, 7, 14, 30]);
    expect(snap.items).toEqual([]);
    expect(snap.state).toEqual({ fired: {}, lastDigestDate: null, lastEveningDigestDate: null, solvedSync: {} });
    expect(snap.cache.anilist).toEqual({ fetchedAt: 0, ok: true, error: null });
  });

  it('init is idempotent and persists across module reloads', async () => {
    const store = await freshStorage();
    await store.init();
    await store.addItem({ id: 'a', type: 'problem', title: 'X' });

    const store2 = await freshStorage(); // fresh context, same fake storage
    const snap2 = await store2.init();
    expect(snap2.items.map((i) => i.id)).toEqual(['a']);
  });

  it('addItem writes to chrome.storage.local', async () => {
    const store = await freshStorage();
    await store.init();
    await store.addItem({ id: 'a', type: 'problem', title: 'X' });
    expect(fake.read('local', 'remindr.items')).toHaveLength(1);
  });

  it('updateItem bumps updatedAt and returns a detached clone', async () => {
    const store = await freshStorage();
    await store.init();
    await store.addItem({ id: 'a', type: 'problem', title: 'X', updatedAt: 1 });
    const updated = await store.updateItem('a', { title: 'Y' });
    expect(updated.title).toBe('Y');
    expect(updated.updatedAt).toBeGreaterThanOrEqual(1);
    updated.title = 'MUTATED';
    expect(store.getSnapshot().items[0].title).toBe('Y'); // clone detached
    expect(await store.updateItem('missing', {})).toBeNull();
  });

  it('serializes concurrent mutations (no lost update)', async () => {
    const store = await freshStorage();
    await store.init();
    await Promise.all([
      store.mutate((d) => d.items.push({ id: 'm1' })),
      store.mutate((d) => d.items.push({ id: 'm2' })),
      store.addItem({ id: 'm3' }),
    ]);
    expect(store.getSnapshot().items.map((i) => i.id)).toEqual(['m1', 'm2', 'm3']);
  });

  it('settings go to sync; items go to local', async () => {
    const store = await freshStorage();
    await store.init();
    await store.addItem({ id: 'a', type: 'problem', title: 'X' });
    await store.patchSettings({ globalLadder: [2, 4] });
    expect(fake.read('sync', 'remindr.settings').globalLadder).toEqual([2, 4]);
    expect(store.getSnapshot().settings.globalLadder).toEqual([2, 4]);
    expect(fake.read('local', 'remindr.items').map((i) => i.id)).toEqual(['a']);
  });

  it('a foreign change invalidates the snapshot; refresh() picks it up', async () => {
    const store = await freshStorage();
    await store.init();

    // Simulate another context writing, as Chrome would: persist, then fire onChanged.
    const foreign = [{ id: 'ext', type: 'problem', title: 'From another context' }];
    await chrome.storage.local.set({ 'remindr.items': foreign });
    fake.emit({ 'remindr.items': { newValue: foreign } }, 'local');
    // listener nulled the snapshot → init() must reload
    await store.init();
    expect(store.getSnapshot().items[0].id).toBe('ext');

    // refresh() also forces a reload without an event
    await chrome.storage.local.set({ 'remindr.items': [{ id: 'ext2' }] });
    await store.refresh();
    expect(store.getSnapshot().items[0].id).toBe('ext2');
  });

  it('its own writes do not invalidate the snapshot', async () => {
    const store = await freshStorage();
    await store.init();
    await store.addItem({ id: 'a', type: 'problem', title: 'X' });

    // Chrome would echo our own change event back to us:
    fake.emit({ 'remindr.items': { newValue: structuredClone(fake.read('local', 'remindr.items')) } }, 'local');
    expect(() => store.getSnapshot()).not.toThrow();
    expect(store.getSnapshot().items).toHaveLength(1);
  });

  it('a context with a stale snapshot does not overwrite another context\'s write', async () => {
    const popup = await freshStorage();
    await popup.init();
    const worker = await freshStorage(); // second context, same storage
    await worker.init();

    await worker.addItem({ id: 'from-worker' });
    // No onChanged delivered to the popup yet: its snapshot is stale.
    await popup.addItem({ id: 'from-popup' });

    expect(fake.read('local', 'remindr.items').map((i) => i.id)).toEqual(['from-worker', 'from-popup']);
  });

  it('serializes mutations across contexts through the shared Web Lock', async () => {
    // Minimal navigator.locks: one exclusive queue per lock name.
    const queues = new Map();
    let requests = 0;
    vi.stubGlobal('navigator', {
      locks: {
        request(name, fn) {
          requests++;
          const prev = queues.get(name) || Promise.resolve();
          const next = prev.then(() => fn());
          queues.set(name, next.catch(() => {}));
          return next;
        },
      },
    });
    try {
      const a = await freshStorage();
      await a.init();
      const b = await freshStorage();
      await b.init();
      // Concurrent writes from two contexts: without the lock both would read
      // [] and the second write would drop the first item.
      await Promise.all([a.addItem({ id: 'a1' }), b.addItem({ id: 'b1' }), a.addItem({ id: 'a2' })]);
      expect(fake.read('local', 'remindr.items').map((i) => i.id).sort()).toEqual(['a1', 'a2', 'b1']);
      expect(requests).toBe(3);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('updateItemWith computes the patch from the stored item', async () => {
    const popup = await freshStorage();
    await popup.init();
    await popup.addItem({ id: 'c', type: 'contest', starred: false });
    const worker = await freshStorage();
    await worker.init();
    await worker.updateItemWith('c', (it) => ({ starred: !it.starred })); // → true
    // popup's snapshot still says starred:false; toggling must flip the STORED value
    const res = await popup.updateItemWith('c', (it) => ({ starred: !it.starred }));
    expect(res.starred).toBe(false);
    expect(await popup.updateItemWith('missing', () => ({}))).toBeNull();
    expect(await popup.updateItemWith('c', () => null)).toBeNull();
  });

  it('removeItem and archiveItem', async () => {
    const store = await freshStorage();
    await store.init();
    await store.addItem({ id: 'a', type: 'problem', title: 'X' });
    expect(await store.removeItem('a')).toBe(true);
    expect(await store.removeItem('a')).toBe(false);

    await store.addItem({ id: 'b', type: 'problem', title: 'Y' });
    await store.archiveItem('b');
    expect(store.getSnapshot().items[0].archived).toBe(true);
  });

  it('patchState and setCacheSource update their slices', async () => {
    const store = await freshStorage();
    await store.init();
    await store.patchState({ lastDigestDate: '2026-10-24' });
    await store.setCacheSource('anilist', { fetchedAt: 123, ok: false, error: 'rate limited' });
    const snap = store.getSnapshot();
    expect(snap.state.lastDigestDate).toBe('2026-10-24');
    expect(snap.cache.anilist).toEqual({ fetchedAt: 123, ok: false, error: 'rate limited' });
  });

  it('setCacheSources batches multiple cache updates cleanly', async () => {
    const store = await freshStorage();
    await store.init();
    await store.setCacheSources({
      codeforces: { fetchedAt: 10, ok: true, error: null },
      leetcode: { fetchedAt: 20, ok: false, error: 'timeout' },
    });
    expect(store.getSnapshot().cache.codeforces).toEqual({ fetchedAt: 10, ok: true, error: null });
    expect(store.getSnapshot().cache.leetcode).toEqual({ fetchedAt: 20, ok: false, error: 'timeout' });
  });

  it('notifies subscribe() listeners on foreign onChanged with changed keys', async () => {
    const store = await freshStorage();
    await store.init();
    const calls = [];
    const unsub = store.subscribe((ev) => calls.push(ev));
    const foreign = [{ id: 'f1', type: 'task', title: 'External' }];
    await chrome.storage.local.set({ 'remindr.items': foreign });
    fake.emit({ 'remindr.items': { newValue: foreign } }, 'local');
    expect(calls).toEqual([{ changedKeys: ['remindr.items'] }]);
    expect(store.getSnapshot().items[0].id).toBe('f1');
    unsub();
    fake.emit({ 'remindr.items': { newValue: [] } }, 'local');
    expect(calls).toHaveLength(1);
  });

  it('restoreItem upserts a previously captured item snapshot', async () => {
    const store = await freshStorage();
    await store.init();
    await store.addItem({ id: 'u1', type: 'task', title: 'Before', done: false });
    const prev = structuredClone(store.findItem('u1'));
    await store.removeItem('u1');
    expect(store.findItem('u1')).toBeNull();
    await store.restoreItem(prev);
    expect(store.findItem('u1')).toMatchObject({ id: 'u1', title: 'Before', done: false });
  });
});
