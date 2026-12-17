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
});
