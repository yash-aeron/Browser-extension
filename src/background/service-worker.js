// Service worker entry. Listener registration happens synchronously at the
// top level; async work (storage init, alarm setup) runs inside handlers.

import * as store from '../storage/storage.js';
import {
  ALARMS,
  ensureAlarms,
  handleTick,
  handleRefresh,
  updateBadge,
  scheduleNextWake,
  refreshStaleSources,
  syncAllSources,
} from './scheduler.js';
import { handleNotificationClick, handleContextMenu, CONTEXT_MENU_ID } from './notifications.js';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: CONTEXT_MENU_ID,
    title: 'Add page to Remindr',
    contexts: ['page', 'action'],
  });
  void bootstrap();
});
chrome.runtime.onStartup.addListener(() => void bootstrap());

chrome.alarms.onAlarm.addListener(async (alarm) => {
  try {
    await store.init();
    if (alarm.name === ALARMS.NEXT_EVENT || alarm.name === ALARMS.TICK) await handleTick();
    else if (
      alarm.name === ALARMS.REFRESH_ANILIST ||
      alarm.name === ALARMS.REFRESH_CONTESTS ||
      alarm.name === ALARMS.SYNC_SOLVED
    ) {
      await handleRefresh(alarm.name);
    }
  } catch (err) {
    console.error('[remindr] alarm handler failed:', err);
  }
});

chrome.notifications.onClicked.addListener((id) => {
  void handleNotificationClick(id).catch((err) => console.error('[remindr] notification click failed:', err));
});
chrome.notifications.onButtonClicked.addListener((id, buttonIndex) => {
  void handleNotificationClick(id, buttonIndex).catch((err) =>
    console.error('[remindr] notification button failed:', err),
  );
});
chrome.contextMenus.onClicked.addListener((info) => {
  void handleContextMenu(info).catch((err) => console.error('[remindr] context menu failed:', err));
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'remindr:sync-all') {
    syncAllSources()
      .then((results) => sendResponse({ ok: true, results }))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }
  return false;
});

// Keep the badge and next-event alarm honest when items or settings change.
// Ignore cache-only / state-only writes.
chrome.storage.onChanged.addListener((changes) => {
  const relevant =
    store.STORAGE_KEYS.items in changes || store.STORAGE_KEYS.settings in changes;
  if (!relevant) return;
  void (async () => {
    try {
      await store.init();
      const snap = store.getSnapshot();
      await updateBadge(snap);
      await scheduleNextWake(snap);
    } catch (err) {
      console.error('[remindr] badge/alarm refresh failed:', err);
    }
  })();
});

async function bootstrap() {
  try {
    await store.init();
    await ensureAlarms();
    await handleTick(); // catch-up: fresh badge immediately + missed notifications + next wake
    await refreshStaleSources(); // refresh APIs whose data lapsed while closed
  } catch (err) {
    console.error('[remindr] bootstrap failed:', err);
  }
}
