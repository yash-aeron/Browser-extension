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
// mutate(), which serializes read-modify-write cycles per context and only
// persists keys whose JSON actually changed. External writes from another
// context are detected via storage.onChanged and invalidate the snapshot.
//
// Known limitation (accepted, single-user extension): two contexts mutating
// items in the same few-millisecond window could still last-write-win; the
// onChanged invalidation keeps every context otherwise coherent.

import { normalizeSettings } from '../core/schema.js';

const K = {
  settings: 'remindr.settings',
  items: 'remindr.items',
  state: 'remindr.state',
  cache: 'remindr.cache',
};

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
  let foreign = false;
  for (const key of Object.values(K)) {
    if (!(key in changes)) continue;
    if (lastWritten.get(key) !== JSON.stringify(changes[key].newValue)) foreign = true;
  }
  if (foreign) snap = null; // lazy: next init()/refresh() reloads from storage
}

/** Load storage, apply defaults, subscribe to changes. Idempotent. */
export async function init() {
  if (snap) return snap;
  const [settings, items, state, cache] = await Promise.all([
    loadKey(chrome.storage.sync, K.settings),
    loadKey(chrome.storage.local, K.items),
    loadKey(chrome.storage.local, K.state),
    loadKey(chrome.storage.local, K.cache),
  ]);
  snap = {
    settings: normalizeSettings(settings),
    items: Array.isArray(items) ? items : [],
    state: {
      ...DEFAULT_STATE,
      ...(state || {}),
      fired: { ...(state?.fired || {}) },
    },
    cache: mergeCache(cache),
  };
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
 * snapshot and may return a value, which mutate() resolves with.
 */
export function mutate(recipe) {
  const run = async () => {
    if (!snap) await init();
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

export async function setCacheSource(name, info) {
  return mutate((d) => {
    d.cache[name] = { ...(d.cache[name] || {}), ...info };
  });
}

export function findItem(id) {
  return getSnapshot().items.find((i) => i.id === id) || null;
}
