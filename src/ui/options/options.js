import * as store from '../../storage/storage.js';
import { normalizeSettings, validateItem, sanitizeUrl, DIFFICULTIES } from '../../core/schema.js';
import { parseLadderInput } from '../../modules/problems.js';
import { formatDateTimeMs } from '../../core/time.js';
import { scheduleLabel } from '../../core/habits.js';
import { normalizeHandle, problemKeyFromUrl, SOLVED_PLATFORMS } from '../../core/auto-import.js';
import { syncSolved, cacheKeyFor } from '../../modules/solved-sync.js';
import { lastUpdatedLabel } from '../../api/cache.js';
import { snoozeMinutes } from '../../core/notify.js';
import { el } from '../shared/dom.js';
import { icon } from '../shared/icons.js';
import { applyTheme } from '../shared/theme.js';

const PAGE_SIZE = 40;

const saved = document.getElementById('saved');
const itemMsg = document.getElementById('itemMsg');
let savedTimer = null;
let lastSavedItemId = null;
let itemSavedTimer = null;

function flashSaved(text = 'Saved ✓') {
  saved.textContent = text;
  saved.classList.add('show');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => saved.classList.remove('show'), 1800);
}

function setItemMsg(text, kind = '') {
  itemMsg.textContent = text;
  itemMsg.className = `msg ${kind}`;
}

// Header & sidebar icons
document.getElementById('brandIcon').append(icon('bell'));
document.getElementById('openDigest').prepend(icon('digest'));
document.getElementById('openAdd').prepend(icon('plus'));

const NAV_ICONS = {
  general: 'gear',
  autoimport: 'sync',
  notifications: 'bell',
  digest: 'digest',
  items: 'problem',
  backup: 'archive',
};
const navButtons = [...document.querySelectorAll('#sidebar .nav-btn')];
const panelViews = [...document.querySelectorAll('[data-panel-view]')];

for (const btn of navButtons) {
  btn.prepend(icon(NAV_ICONS[btn.dataset.panel] || 'gear'));
  btn.addEventListener('click', () => setPanel(btn.dataset.panel));
}

function setPanel(name) {
  for (const b of navButtons) b.classList.toggle('active', b.dataset.panel === name);
  for (const p of panelViews) p.hidden = p.dataset.panelView !== name;
}

document.getElementById('openDigest').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('src/ui/digest/digest.html') });
});
document.getElementById('openAdd').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('src/ui/quickadd/quickadd.html') });
});

await store.init();
applyTheme(store.getSnapshot().settings.theme);

// ---- settings binding (scoped strictly to #settingsRoot) ----
const handleInput = (platform) => document.querySelector(`input[data-platform="${platform}"]`);
const statusEl = (platform) => handleInput(platform).parentElement.querySelector('.sync-status');
const lastResults = {};

let saveTimer = null;
function queueSettingsSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveSettings, 350);
}

function saveSettings() {
  const ladderText = document.getElementById('ladder').value.trim();
  const ladder = parseLadderInput(ladderText);
  const contestLeads = parseLadderInput(document.getElementById('contestLeads').value) || [];

  const digestSections = {};
  for (const box of document.querySelectorAll('#digestSections input')) {
    digestSections[box.value] = box.checked;
  }

  const before = store.getSnapshot().settings.autoImport || {};
  const autoImport = {};
  for (const platform of SOLVED_PLATFORMS) {
    const input = handleInput(platform);
    autoImport[platform] = normalizeHandle(platform, input.value);
    input.value = autoImport[platform];
  }
  const changedHandles = SOLVED_PLATFORMS.filter((p) => autoImport[p] && autoImport[p] !== (before[p] || ''));

  const snoozeInput = document.getElementById('snoozeMinutes');
  const snooze = snoozeMinutes({ notifications: { snoozeMinutes: snoozeInput.value } });
  snoozeInput.value = snooze;

  const theme = document.getElementById('themeSelect').value;
  applyTheme(theme);

  const patch = {
    theme,
    autoImport,
    globalLadder: ladder || [],
    platforms: {
      codeforces: document.getElementById('pfCodeforces').checked,
      leetcode: document.getElementById('pfLeetcode').checked,
    },
    notifications: {
      animeLeadMinutes: Math.max(1, Number(document.getElementById('animeLead').value) || 10),
      contestLeadMinutes: contestLeads.length ? contestLeads : [1440, 30],
      remindAllContests: document.getElementById('remindAll').checked,
      snoozeMinutes: snooze,
    },
    digest: {
      enabled: document.getElementById('digestEnabled').checked,
      time: document.getElementById('digestTime').value || '08:00',
      sections: digestSections,
      evening: {
        enabled: document.getElementById('eveningEnabled').checked,
        time: document.getElementById('eveningTime').value || '20:00',
      },
    },
  };

  store
    .patchSettings(patch)
    .then(() => {
      flashSaved();
      renderItems();
      renderSyncStatus();
      for (const platform of changedHandles) void runSync(platform);
    })
    .catch((err) => flashSaved(`Save failed: ${err.message}`));
}

function populateSettingsForm() {
  const s = store.getSnapshot().settings;
  applyTheme(s.theme);
  document.getElementById('themeSelect').value = s.theme || 'system';
  document.getElementById('ladder').value = s.globalLadder.join(', ');
  document.getElementById('pfCodeforces').checked = s.platforms.codeforces;
  document.getElementById('pfLeetcode').checked = s.platforms.leetcode;
  document.getElementById('animeLead').value = s.notifications.animeLeadMinutes;
  document.getElementById('contestLeads').value = s.notifications.contestLeadMinutes.join(', ');
  document.getElementById('remindAll').checked = s.notifications.remindAllContests;
  document.getElementById('snoozeMinutes').value = snoozeMinutes(s);
  document.getElementById('digestEnabled').checked = s.digest.enabled;
  document.getElementById('digestTime').value = s.digest.time;
  document.getElementById('eveningEnabled').checked = s.digest.evening.enabled;
  document.getElementById('eveningTime').value = s.digest.evening.time;
  for (const box of document.querySelectorAll('#digestSections input')) {
    box.checked = !!s.digest.sections[box.value];
  }
  for (const platform of SOLVED_PLATFORMS) handleInput(platform).value = s.autoImport?.[platform] || '';
}

function bindSettingsForm() {
  populateSettingsForm();
  // Scoped strictly to #settingsRoot so #importFile and item editors never trigger settings save.
  for (const ctrl of document.querySelectorAll('#settingsRoot input, #settingsRoot select')) {
    ctrl.addEventListener('change', queueSettingsSave);
  }
}

// ---- solved-problem auto-import ----
function renderSyncStatus() {
  const snap = store.getSnapshot();
  for (const platform of SOLVED_PLATFORMS) {
    const node = statusEl(platform);
    const handle = snap.settings.autoImport?.[platform];
    node.classList.remove('err');
    if (!handle) {
      node.textContent = 'off';
      continue;
    }
    const info = snap.cache[cacheKeyFor(platform)] || {};
    if (info.fetchedAt && !info.ok) {
      node.textContent = `⚠ ${info.error || 'sync failed'}`;
      node.classList.add('err');
      continue;
    }
    const r = lastResults[platform];
    const counts = r?.ok ? ` · +${r.added} added, ${r.reviewed} reviewed` : '';
    node.textContent = info.fetchedAt ? `synced ${lastUpdatedLabel(info.fetchedAt).replace(/^updated /, '')}${counts}` : 'not synced yet';
  }
}

async function runSync(platform) {
  const button = document.getElementById('syncNow');
  button.disabled = true;
  for (const p of platform ? [platform] : SOLVED_PLATFORMS) {
    if (store.getSnapshot().settings.autoImport?.[p]) statusEl(p).textContent = 'syncing…';
  }
  try {
    Object.assign(lastResults, await syncSolved(Date.now(), platform ? { only: platform } : {}));
  } catch (err) {
    console.error('[remindr] sync failed:', err);
  } finally {
    button.disabled = false;
    renderSyncStatus();
    renderItems();
  }
}

document.getElementById('syncNow').addEventListener('click', () => void runSync());

// ---- items manager (searchable, filterable, paginated, full-width URL editor) ----
const itemsRoot = document.getElementById('items');
const itemSearchInput = document.getElementById('itemSearch');
const showArchivedBox = document.getElementById('showArchived');
const showMoreWrap = document.getElementById('showMoreWrap');
const showMoreBtn = document.getElementById('showMoreBtn');

let itemFilter = 'all';
let itemSearch = '';
let showArchived = false;
let visibleLimit = PAGE_SIZE;
const expandedIds = new Set();

itemSearchInput.addEventListener('input', () => {
  itemSearch = itemSearchInput.value.trim().toLowerCase();
  visibleLimit = PAGE_SIZE;
  renderItems();
});

showArchivedBox.addEventListener('change', () => {
  showArchived = showArchivedBox.checked;
  visibleLimit = PAGE_SIZE;
  renderItems();
});

for (const pill of document.querySelectorAll('#itemFilters .filter-pill')) {
  pill.addEventListener('click', () => {
    itemFilter = pill.dataset.type;
    visibleLimit = PAGE_SIZE;
    document.querySelectorAll('#itemFilters .filter-pill').forEach((p) => p.classList.toggle('active', p === pill));
    renderItems();
  });
}

showMoreBtn.addEventListener('click', () => {
  visibleLimit += PAGE_SIZE;
  renderItems();
});

document.getElementById('clearDoneTasks').addEventListener('click', async () => {
  const doneCount = store.getSnapshot().items.filter((i) => i.type === 'task' && i.done).length;
  if (!doneCount) {
    setItemMsg('No completed tasks to clear.');
    return;
  }
  if (!confirm(`Delete ${doneCount} completed task${doneCount === 1 ? '' : 's'}?`)) return;
  await store.mutate((d) => {
    d.items = d.items.filter((i) => !(i.type === 'task' && i.done));
  });
  setItemMsg(`Cleared ${doneCount} completed task${doneCount === 1 ? '' : 's'}.`, 'ok');
  renderItems();
});

function metaChip(item) {
  switch (item.type) {
    case 'problem':
      return `stage ${item.stage + 1} · ${new Date(item.dueAt).toLocaleDateString()}`;
    case 'anime':
      return item.nextAiringAt ? `EP ${item.nextEpisode} · ${formatDateTimeMs(item.nextAiringAt)}` : 'unscheduled';
    case 'contest':
      return formatDateTimeMs(item.startAt);
    case 'habit':
      return scheduleLabel(item.schedule) || 'daily';
    case 'task':
      return (item.done ? 'done · ' : '') + formatDateTimeMs(item.dueAt);
    default:
      return item.type;
  }
}

function renderItems() {
  const all = store.getSnapshot().items;
  document.getElementById('navItemCount').textContent = String(all.length);

  const filtered = all.filter((it) => {
    if (!showArchived && it.archived) return false;
    if (itemFilter !== 'all' && it.type !== itemFilter) return false;
    if (itemSearch) {
      const hay = `${it.title || ''} ${it.platform || ''} ${it.notes || ''} ${it.url || ''}`.toLowerCase();
      if (!hay.includes(itemSearch)) return false;
    }
    return true;
  });

  document.getElementById('itemCount').textContent = `${filtered.length}${filtered.length !== all.length ? ` / ${all.length}` : ''}`;

  if (!filtered.length) {
    itemsRoot.replaceChildren(el('div', { class: 'empty', text: all.length ? 'No items match your filters.' : 'No items yet — add one from the popup.' }));
    showMoreWrap.hidden = true;
    return;
  }

  const slice = filtered.slice(0, visibleLimit);
  itemsRoot.replaceChildren(...slice.map(itemRow));
  const remaining = filtered.length - slice.length;
  showMoreWrap.hidden = remaining <= 0;
  if (remaining > 0) showMoreBtn.textContent = `Show more (${remaining} remaining)`;
}

function itemRow(item) {
  const expanded = expandedIds.has(item.id);
  const toggleExpand = () => {
    if (expandedIds.has(item.id)) expandedIds.delete(item.id);
    else expandedIds.add(item.id);
    renderItems();
  };

  const head = el(
    'div',
    { class: 'item-head' },
    el('button', { class: 'item-title-btn', type: 'button', text: item.title, onclick: toggleExpand, title: 'Click to edit' }),
    lastSavedItemId === item.id ? el('span', { class: 'item-saved', text: 'Saved ✓' }) : null,
    el('span', { class: 'chip', text: metaChip(item) }),
    el('button', { class: 'btn', type: 'button', text: expanded ? 'Close' : 'Edit', onclick: toggleExpand }),
  );

  if (!expanded) {
    return el('div', { class: `item${item.archived ? ' archived' : ''}` }, head);
  }

  const titleInput = el('input', { type: 'text', value: item.title });
  titleInput.addEventListener('change', () => update(item.id, { title: titleInput.value.trim() || item.title }));

  const fields = [el('div', { class: 'field-wide' }, el('label', { text: 'Title' }), titleInput)];

  if (item.type === 'problem') {
    const urlInput = el('input', { type: 'url', value: item.url || '', placeholder: 'https://…' });
    urlInput.addEventListener('change', () => update(item.id, { url: sanitizeUrl(urlInput.value) }));
    fields.push(el('div', { class: 'field-wide' }, el('label', { text: 'URL' }), urlInput));

    const diffSelect = el(
      'select',
      {},
      ...DIFFICULTIES.map((d) => el('option', { value: d, text: d === 'none' ? '—' : d[0].toUpperCase() + d.slice(1), selected: item.difficulty === d })),
    );
    diffSelect.addEventListener('change', () => update(item.id, { difficulty: diffSelect.value }));
    fields.push(el('div', {}, el('label', { text: 'Difficulty' }), diffSelect));

    const ladderInput = el('input', {
      type: 'text',
      value: item.ladder ? item.ladder.join(', ') : '',
      placeholder: `global (${store.getSnapshot().settings.globalLadder.join(', ')})`,
    });
    ladderInput.addEventListener('change', () => {
      const text = ladderInput.value.trim();
      const ladder = parseLadderInput(text);
      if (text && !ladder) {
        setItemMsg('Ladder must be positive day counts, e.g. "1, 3, 7".', 'err');
        ladderInput.value = item.ladder ? item.ladder.join(', ') : '';
        return;
      }
      setItemMsg('');
      update(item.id, { ladder });
    });
    fields.push(el('div', {}, el('label', { text: 'Custom ladder (days)' }), ladderInput));
  }

  if (item.type === 'problem' || item.type === 'task' || item.type === 'habit') {
    const notesInput = el('input', { type: 'text', value: item.notes || '', placeholder: 'Optional notes' });
    notesInput.addEventListener('change', () => update(item.id, { notes: notesInput.value }));
    fields.push(el('div', { class: 'field-wide' }, el('label', { text: 'Notes' }), notesInput));
  }

  if (item.type === 'anime') {
    const lead = el('input', {
      type: 'number',
      min: 1,
      max: 720,
      value: item.notifyLeadMinutes ?? '',
      placeholder: 'default',
    });
    lead.addEventListener('change', () => {
      const v = lead.value === '' ? null : Math.max(1, Number(lead.value) || null);
      update(item.id, { notifyLeadMinutes: v });
    });
    fields.push(el('div', {}, el('label', { text: 'Lead override (min)' }), lead));
  }

  const toggles = [];
  if (item.type === 'contest') {
    const star = el('input', { type: 'checkbox' });
    star.checked = !!item.starred;
    star.addEventListener('change', () => update(item.id, { starred: star.checked }));
    toggles.push(el('label', { class: 'check compact' }, star, 'Starred'));
  }
  const archived = el('input', { type: 'checkbox' });
  archived.checked = !!item.archived;
  archived.addEventListener('change', () => update(item.id, { archived: archived.checked }));
  toggles.push(el('label', { class: 'check compact' }, archived, 'Archived'));

  const delBtn = el('button', {
    class: 'btn btn-danger',
    type: 'button',
    text: 'Delete',
    onclick: async () => {
      if (!confirm(`Delete "${item.title}"?`)) return;
      expandedIds.delete(item.id);
      await store.removeItem(item.id);
      flashSaved('Deleted');
      renderItems();
    },
  });

  return el(
    'div',
    { class: `item${item.archived ? ' archived' : ''}` },
    head,
    el(
      'div',
      { class: 'item-details' },
      el('div', { class: 'item-details-grid' }, ...fields),
      el('div', { class: 'item-details-foot' }, el('div', { class: 'check-row' }, ...toggles), delBtn),
    ),
  );
}

async function update(id, patch) {
  await store.updateItem(id, patch);
  lastSavedItemId = id;
  clearTimeout(itemSavedTimer);
  itemSavedTimer = setTimeout(() => {
    lastSavedItemId = null;
    renderItems();
  }, 2000);
  flashSaved();
  renderItems();
}

// ---- backup & restore (Merge vs Replace all) ----
let importMode = 'merge';
const importFile = document.getElementById('importFile');

document.getElementById('exportBtn').addEventListener('click', () => {
  const snap = store.getSnapshot();
  const payload = {
    app: 'remindr',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    settings: snap.settings,
    items: snap.items,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: `remindr-export-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
});

document.getElementById('importMergeBtn').addEventListener('click', () => {
  importMode = 'merge';
  importFile.click();
});
document.getElementById('importReplaceBtn').addEventListener('click', () => {
  importMode = 'replace';
  importFile.click();
});

importFile.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  const report = document.getElementById('importReport');
  report.className = 'msg';
  try {
    const data = JSON.parse(await file.text());
    const incoming = Array.isArray(data.items) ? data.items : [];
    const valid = [];
    const skipped = [];
    for (const raw of incoming) {
      const v = validateItem(raw);
      if (!v.ok) {
        skipped.push(`${raw?.title || raw?.id || '(untitled)'}: ${v.errors.join('; ')}`);
        continue;
      }
      const clean = { ...raw };
      if ('url' in clean) clean.url = sanitizeUrl(clean.url);
      if ('siteUrl' in clean) clean.siteUrl = sanitizeUrl(clean.siteUrl);
      valid.push(clean);
    }

    if (importMode === 'replace') {
      const settings = normalizeSettings(data.settings);
      const ok = confirm(
        `Replace ALL current Remindr data with ${valid.length} item${valid.length === 1 ? '' : 's'}${skipped.length ? ` (skipping ${skipped.length} invalid)` : ''}?`,
      );
      if (!ok) return;
      await store.mutate((d) => {
        d.items = valid;
        d.settings = settings;
      });
      report.textContent = `Replaced with ${valid.length} items ✓${skipped.length ? ` — skipped: ${skipped.join(' | ')}` : ''}`;
      report.classList.add('ok');
      populateSettingsForm();
    } else {
      const added = await store.mutate((d) => {
        const ids = new Set(d.items.map((i) => i.id));
        const probKeys = new Set(
          d.items.filter((i) => i.type === 'problem').map((i) => problemKeyFromUrl(i.url)).filter(Boolean),
        );
        let count = 0;
        for (const it of valid) {
          if (ids.has(it.id)) continue;
          if (it.type === 'problem') {
            const pk = problemKeyFromUrl(it.url);
            if (pk && probKeys.has(pk)) continue;
            if (pk) probKeys.add(pk);
          }
          d.items.push(it);
          ids.add(it.id);
          count++;
        }
        return count;
      });
      const dupes = valid.length - added;
      report.textContent = `Merged ${added} new item${added === 1 ? '' : 's'}${dupes ? ` (${dupes} duplicate${dupes === 1 ? '' : 's'} skipped)` : ''}${skipped.length ? ` · ${skipped.length} invalid skipped` : ''} ✓`;
      report.classList.add('ok');
    }

    renderSyncStatus();
    renderItems();
  } catch (err) {
    report.textContent = `Import failed: ${err.message}`;
    report.classList.add('err');
  }
});

// ---- boot ----
bindSettingsForm();
renderItems();
renderSyncStatus();
store.subscribe(() => {
  applyTheme(store.getSnapshot().settings.theme);
  renderSyncStatus();
  renderItems();
});
