// Shared HTTP + source-health layer for the external APIs.
// fetchJson never throws — every failure becomes {ok:false, error} so one dead
// source can't take a module (or the service worker) down. recordSource writes
// the per-source "last updated / last error" metadata shown in the UI; the
// data itself is materialized into items by the module layer, so this cache
// carries no responses — just freshness info.

import * as store from '../storage/storage.js';

export async function fetchJson(url, { init = {}, timeoutMs = 10_000 } = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ac.signal });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    try {
      const data = await res.json();
      return { ok: true, data };
    } catch {
      return { ok: false, error: 'invalid JSON in response' };
    }
  } catch (err) {
    const msg = err?.name === 'AbortError' ? `timed out after ${timeoutMs}ms` : String(err?.message || err);
    return { ok: false, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

export async function recordSource(name, ok, error) {
  await store.setCacheSource(name, { fetchedAt: Date.now(), ok, error: ok ? null : error || 'failed' });
}

/** 'x minutes ago' style label for a fetchedAt timestamp (UI helper). */
export function lastUpdatedLabel(fetchedAt, nowMs = Date.now()) {
  if (!fetchedAt) return 'never updated';
  const mins = Math.max(0, Math.round((nowMs - fetchedAt) / 60_000));
  if (mins < 1) return 'updated just now';
  if (mins < 60) return `updated ${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `updated ${hours}h ago`;
  return `updated ${Math.round(hours / 24)}d ago`;
}
