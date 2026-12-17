// Service worker entry. Listener registration happens synchronously at the
// top level; async work (storage init, alarm setup) runs inside handlers.

import * as store from '../storage/storage.js';
import { ALARMS, ensureAlarms, handleTick, handleRefresh, updateBadge, refreshStaleSources } from './scheduler.js';
import { handleNotificationClick, handleContextMenu, CONTEXT_MENU_ID } from './notifications.js';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: CONTEXT_MENU_ID,
    title: 'Add this page as a practice problem',
    contexts: ['page', 'action'],
  });
  void bootstrap();
});
chrome.runtime.onStartup.addListener(() => void bootstrap());

chrome.alarms.onAlarm.addListener(async (alarm) => {
  try {
    await store.init();
    if (alarm.name === ALARMS.TICK) await handleTick();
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

// Keep the badge honest when another context (popup/options) writes items.
chrome.storage.onChanged.addListener(() => {
  void (async () => {
    try {
      await store.refresh();
      await updateBadge();
    } catch (err) {
      console.error('[remindr] badge refresh failed:', err);
    }
  })();
});

async function bootstrap() {
  try {
    await store.init();
    await ensureAlarms();
    await handleTick(); // catch-up: fresh badge immediately + missed notifications
    await refreshStaleSources(); // refresh APIs whose data lapsed while closed
  } catch (err) {
    console.error('[remindr] bootstrap failed:', err);
  }
}
