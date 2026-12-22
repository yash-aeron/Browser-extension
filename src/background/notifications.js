// chrome.notifications glue: create with Done/Snooze buttons, handle clicks,
// and prefill quick-add from the context menu. Pure logic lives in core/notify.js.

import * as store from '../storage/storage.js';
import * as problems from '../modules/problems.js';
import * as tasks from '../modules/tasks.js';
import * as habits from '../modules/habits.js';
import { sanitizeUrl } from '../core/schema.js';
import { snoozeLabel, notificationId, parseNotificationId } from '../core/notify.js';

const ICON = 'icons/icon128.png';
export const CONTEXT_MENU_ID = 'remindr:add-problem';

/**
 * Buttons per item type. problem/task get [Done, Snooze]; habit gets [Done];
 * contest and anime reminders have no completion semantics — a single Open.
 */
function buttonsFor(type, settings) {
  if (type === 'digest') return [{ title: 'Open digest' }];
  if (type === 'contest' || type === 'anime') return [{ title: 'Open page' }];
  if (type === 'habit') return [{ title: 'Done ✓' }];
  return [{ title: 'Done ✓' }, { title: `Snooze ${snoozeLabel(settings)}` }];
}

export function createNotification(entry, settings) {
  const id = notificationId(entry);
  return new Promise((resolve) => {
    chrome.notifications.create(
      id,
      {
        type: 'basic',
        iconUrl: chrome.runtime.getURL(ICON),
        title: entry.title,
        message: entry.message,
        buttons: buttonsFor(entry.type, settings),
      },
      () => {
        const err = chrome.runtime.lastError;
        if (err) console.warn('[remindr] notification failed:', err.message);
        resolve(err ? null : id);
      },
    );
  });
}

/**
 * Handle a click on a notification body (buttonIndex -1) or one of its
 * buttons. Ids come from core/notify.js notificationId():
 * `remindr:<type>:<itemId>:<key>` (digests, morning and evening, have type
 * 'digest' and no item id).
 */
export async function handleNotificationClick(id, buttonIndex = -1) {
  const parsed = parseNotificationId(id);
  if (!parsed) return;

  await store.init();

  if (parsed.type === 'digest') {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/ui/digest/digest.html') });
    chrome.notifications.clear(id, () => void chrome.runtime.lastError);
    return;
  }

  const itemId = parsed.itemId;
  const item = itemId ? store.findItem(itemId) : null;
  if (!item) {
    // Item was deleted since the notification fired: just dismiss it.
    chrome.notifications.clear(id, () => void chrome.runtime.lastError);
    return;
  }

  if (item.type === 'contest' || item.type === 'anime') {
    // Single Open button (or body click).
    const safe = sanitizeUrl(item.url || item.siteUrl);
    if (safe) chrome.tabs.create({ url: safe });
  } else if (buttonIndex === 0) {
    if (item.type === 'problem') await problems.gradeProblem(itemId, 'reviewed');
    else if (item.type === 'task') await tasks.completeTask(itemId);
    else if (item.type === 'habit') await habits.completeHabit(itemId);
  } else if (buttonIndex === 1) {
    // Snooze length comes from settings (Options → Notifications).
    if (item.type === 'problem') await problems.snoozeProblem(itemId);
    else if (item.type === 'task') await tasks.snoozeTask(itemId);
  }

  chrome.notifications.clear(id, () => void chrome.runtime.lastError);
}

/** Context menu → open quick-add prefilled with the clicked page. */
export async function handleContextMenu(info) {
  if (info.menuItemId !== CONTEXT_MENU_ID) return;
  let title = '';
  let url = info.pageUrl || '';
  // activeTab is granted by the menu click itself, so tab.title/url are readable.
  try {
    const tab = await chrome.tabs.get(info.tabId);
    title = tab.title || '';
    url = tab.url || url;
  } catch {
    // fall back to the click data alone
  }
  const type = problems.detectPlatform(url) !== 'other' ? 'problem' : 'task';
  const params = new URLSearchParams({ type, title, url });
  chrome.tabs.create({
    url: chrome.runtime.getURL(`src/ui/quickadd/quickadd.html?${params}`),
  });
}
