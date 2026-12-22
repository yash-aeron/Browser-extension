// The single seam over chrome.storage — no other module may touch it.
//
// Layout:
//   chrome.storage.sync  → remindr.settings   (small settings, roams)
//   chrome.storage.local → remindr.items      (all reminder items)
//                        → remindr.state      (scheduler bookkeeping)
//                        → remindr.cache      (per-source fetch metadata)
//
// Every context (service worker, popup, options, quickadd) must `await
// init()` before anything else; it is idempotent. All writes go through
// mutate(), which serializes read-modify-write cycles and only persists keys
// whose JSON actually changed. External writes from another context are
// detected via storage.onChanged and invalidate the snapshot.
//
// Cross-context safety: every mutate() holds one Web Lock shared by all of
// the extension's contexts (same origin: service worker, popup, options,
// quickadd), and re-reads storage inside the lock before applying its
// recipe. So a write from the popup and one from the service worker can no
// longer race into a lost update. Where navigator.locks is missing (unit
// tests under Node), the per-context queue + re-read still apply.

import { normalizeSettings } from '../core/schema.js';

const K = {
  settings: 'remindr.settings',
  items: 'remindr.items',
  state: 'remindr.state',
  cache: 'remindr.cache',
};

export const STORAGE_KEYS = K;

// Storage keys vs snapshot field names differ, so keep the mapping explicit —
// a mismatch here silently persists `undefined` over real data.
const FIELDS = {
  [K.settings]: 'settings',
  [K.items]: 'items',
  [K.state]: 'state',
  [K.cache]: 'cache',
};

const DEFAULT_STATE = { fired: {}, lastDigestDate: null, lastEveningDigestDate: null, solvedSync: {} };
const DEFAULT_CACHE = {
  anilist: { fetchedAt: 0, ok: true, error: null },
  codeforces: { fetchedAt: 0, ok: true, error: null },
  leetcode: { fetchedAt: 0, ok: true, error: null },
  // solved-problem auto-import (modules/solved-sync.js)
  leetcodeSolved: { fetchedAt: 0, ok: true, error: null },
  codeforcesSolved: { fetchedAt: 0, ok: true, error: null },
  gfgSolved: { fetchedAt: 0, ok: true, error: null },
};

let snap = null;
let chain = Promise.resolve();
let inFlight = 0;
let subscribed = false;
const lastWritten = new Map(); // key → JSON we wrote last, to ignore our own change events
const listeners = new Set();

function notifyListeners(changedKeys) {
  for (const fn of listeners) {
    try {
      fn({ changedKeys });
    } catch (err) {
      console.error('[remindr] storage subscriber failed:', err);
    }
  }
}

/** Subscribe to foreign storage changes. Returns an unsubscribe function. */
export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function mergeCache(partial) {
  const c = {};
  for (const name of Object.keys(DEFAULT_CACHE)) {
    c[name] = { ...DEFAULT_CACHE[name], ...(partial?.[name] || {}) };
  }
  return c;
}

async function loadKey(area, key) {
  const result = await area.get(key);
  return result?.[key];
}

function onChanged(changes, _area) {
  if (inFlight > 0) return;
  const changedKeys = [];
  for (const key of Object.values(K)) {
    if (!(key in changes)) continue;
    if (lastWritten.get(key) !== JSON.stringify(changes[key].newValue)) changedKeys.push(key);
  }
  if (!changedKeys.length) return;

  if (snap) {
    // Patch only the changed keys into a new snapshot instead of re-reading all 4 keys.
    const next = { ...snap };
    for (const key of changedKeys) {
      const val = changes[key].newValue;
      if (key === K.settings) next.settings = normalizeSettings(val);
      else if (key === K.items) next.items = Array.isArray(val) ? structuredClone(val) : [];
      else if (key === K.state) {
        next.state = { ...DEFAULT_STATE, ...(val || {}), fired: { ...(val?.fired || {}) } };
      } else if (key === K.cache) next.cache = mergeCache(val);
    }
    snap = next;
  }
  notifyListeners(changedKeys);
}

async function loadSnapshot() {
  const [settings, items, state, cache] = await Promise.all([
    loadKey(chrome.storage.sync, K.settings),
    loadKey(chrome.storage.local, K.items),
    loadKey(chrome.storage.local, K.state),
    loadKey(chrome.storage.local, K.cache),
  ]);
  return {
    settings: normalizeSettings(settings),
    items: Array.isArray(items) ? items : [],
    state: {
      ...DEFAULT_STATE,
      ...(state || {}),
      fired: { ...(state?.fired || {}) },
    },
    cache: mergeCache(cache),
  };
}

const LOCK_NAME = 'remindr:storage';

/** Run `fn` under the extension-wide storage lock (if the platform has one). */
function withStorageLock(fn) {
  const locks = globalThis.navigator?.locks;
  return locks?.request ? locks.request(LOCK_NAME, fn) : fn();
}

/** Load storage, apply defaults, subscribe to changes. Idempotent. */
export async function init() {
  if (snap) return snap;
  snap = await loadSnapshot();
  if (!subscribed) {
    subscribed = true;
    chrome.storage.onChanged.addListener(onChanged);
  }
  return snap;
}

/** Force a reload from storage (e.g. after another context wrote). */
export async function refresh() {
  snap = null;
  lastWritten.clear();
  return init();
}

/** Current snapshot. Treat as read-only; mutate() gives a private draft. */
export function getSnapshot() {
  if (!snap) throw new Error('storage.init() must be awaited before getSnapshot()');
  return snap;
}

/**
 * Serialized read-modify-write. `recipe(draft)` mutates a deep clone of the
 * freshly re-read stored data and may return a value, which mutate()
 * resolves with. Recipes must be synchronous and must base every decision on
 * the draft (not on an earlier getSnapshot()), since the draft is what is
 * actually in storage right now.
 */
export function mutate(recipe) {
  const run = () => withStorageLock(applyRecipe);
  const applyRecipe = async () => {
    // Re-read inside the lock: another context may have written since our
    // snapshot was taken (its onChanged event can still be in flight).
    if (!subscribed) await init();
    snap = await loadSnapshot();
    const jsonOf = (s, key) => JSON.stringify(s[FIELDS[key]]);
    const before = {
      [K.settings]: jsonOf(snap, K.settings),
      [K.items]: jsonOf(snap, K.items),
      [K.state]: jsonOf(snap, K.state),
      [K.cache]: jsonOf(snap, K.cache),
    };
    const draft = structuredClone(snap);
    const ret = recipe(draft);
    const after = {
      [K.settings]: jsonOf(draft, K.settings),
      [K.items]: jsonOf(draft, K.items),
      [K.state]: jsonOf(draft, K.state),
      [K.cache]: jsonOf(draft, K.cache),
    };
    inFlight++;
    try {
      const writes = [];
      if (after[K.settings] !== before[K.settings]) {
        lastWritten.set(K.settings, after[K.settings]);
        writes.push(chrome.storage.sync.set({ [K.settings]: draft.settings }));
      }
      for (const key of [K.items, K.state, K.cache]) {
        if (after[key] !== before[key]) {
          lastWritten.set(key, after[key]);
          writes.push(chrome.storage.local.set({ [key]: draft[FIELDS[key]] }));
        }
      }
      await Promise.all(writes);
      snap = draft;
      return ret;
    } finally {
      inFlight--;
    }
  };
  const result = chain.then(run, run);
  chain = result.then(
    () => {},
    () => {},
  );
  return result;
}

// ---- convenience helpers (all funnel through mutate) ----

export async function addItem(item) {
  return mutate((d) => {
    d.items.push(item);
  });
}

/** Merge `patch` into an item; bumps updatedAt; returns the updated clone or null. */
export async function updateItem(id, patch) {
  return mutate((d) => {
    const it = d.items.find((i) => i.id === id);
    if (!it) return null;
    Object.assign(it, patch, { updatedAt: Date.now() });
    return structuredClone(it);
  });
}

/**
 * Like updateItem, but the patch is computed from the item as it is stored
 * right now: `makePatch(item)` returns a patch, or null to leave it alone.
 * Use this whenever the new value depends on the old one (review grades,
 * streaks, toggles) so a stale snapshot can't produce a wrong result.
 */
export async function updateItemWith(id, makePatch) {
  return mutate((d) => {
    const it = d.items.find((i) => i.id === id);
    if (!it) return null;
    const patch = makePatch(structuredClone(it));
    if (!patch) return null;
    Object.assign(it, patch, { updatedAt: Date.now() });
    return structuredClone(it);
  });
}

export async function removeItem(id) {
  return mutate((d) => {
    const n = d.items.length;
    d.items = d.items.filter((i) => i.id !== id);
    return d.items.length < n;
  });
}

export async function archiveItem(id, archived = true) {
  return updateItem(id, { archived });
}

/** Shallow-merge settings (pass complete nested objects for digest etc.). */
export async function patchSettings(patch) {
  return mutate((d) => {
    d.settings = normalizeSettings({ ...d.settings, ...patch });
  });
}

export async function patchState(patch) {
  return mutate((d) => {
    d.state = { ...d.state, ...patch };
  });
}

export async function setCacheSources(updates) {
  const entries = Object.entries(updates || {});
  if (!entries.length) return;
  const run = () =>
    withStorageLock(async () => {
      if (!subscribed) await init();
      const current = mergeCache(await loadKey(chrome.storage.local, K.cache));
      const before = JSON.stringify(current);
      for (const [name, info] of entries) {
        current[name] = { ...(current[name] || {}), ...info };
      }
      const after = JSON.stringify(current);
      if (after !== before) {
        inFlight++;
        try {
          lastWritten.set(K.cache, after);
          await chrome.storage.local.set({ [K.cache]: current });
        } finally {
          inFlight--;
        }
      }
      if (snap) snap = { ...snap, cache: current };
    });
  const result = chain.then(run, run);
  chain = result.then(
    () => {},
    () => {},
  );
  return result;
}

export async function setCacheSource(name, info) {
  return setCacheSources({ [name]: info });
}

/** Restore a previously captured item snapshot (upsert by id). */
export async function restoreItem(item) {
  if (!item || typeof item.id !== 'string') return null;
  return mutate((d) => {
    const idx = d.items.findIndex((i) => i.id === item.id);
    const copy = structuredClone(item);
    if (idx >= 0) d.items[idx] = copy;
    else d.items.push(copy);
    return structuredClone(copy);
  });
}

export function findItem(id) {
  return getSnapshot().items.find((i) => i.id === id) || null;
}
