import * as store from '../../storage/storage.js';
import { normalizeSettings, validateItem, ITEM_TYPES } from '../../core/schema.js';
import { parseLadderInput } from '../../modules/problems.js';
import { formatDateTimeMs } from '../../core/time.js';
import { scheduleLabel } from '../../core/habits.js';
import { el } from '../shared/dom.js';

const saved = document.getElementById('saved');
let savedTimer = null;
function flashSaved() {
  saved.textContent = 'Saved ✓';
  saved.classList.add('show');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => saved.classList.remove('show'), 1500);
}

await store.init();
const snap = store.getSnapshot();

// ---- settings binding: every control auto-saves (debounced) ----
let saveTimer = null;
function queueSettingsSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveSettings, 400);
}

function saveSettings() {
  const ladderText = document.getElementById('ladder').value.trim();
  const ladder = parseLadderInput(ladderText);
  const contestLeads = parseLadderInput(document.getElementById('contestLeads').value) || [];

  const digestSections = {};
  for (const box of document.querySelectorAll('#digestSections input')) {
    digestSections[box.value] = box.checked;
  }

  const patch = {
    globalLadder: ladder || [],
    platforms: {
      codeforces: document.getElementById('pfCodeforces').checked,
      leetcode: document.getElementById('pfLeetcode').checked,
    },
    notifications: {
      animeLeadMinutes: Math.max(1, Number(document.getElementById('animeLead').value) || 10),
      contestLeadMinutes: contestLeads.length ? contestLeads : [1440, 30],
      remindAllContests: document.getElementById('remindAll').checked,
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
      renderItems(); // ladder changes affect problem stage display
    })
    .catch((err) => (saved.textContent = `Save failed: ${err.message}`));
}

function bindSettingsForm() {
  const s = store.getSnapshot().settings;
  document.getElementById('ladder').value = s.globalLadder.join(', ');
  document.getElementById('pfCodeforces').checked = s.platforms.codeforces;
  document.getElementById('pfLeetcode').checked = s.platforms.leetcode;
  document.getElementById('animeLead').value = s.notifications.animeLeadMinutes;
  document.getElementById('contestLeads').value = s.notifications.contestLeadMinutes.join(', ');
  document.getElementById('remindAll').checked = s.notifications.remindAllContests;
  document.getElementById('digestEnabled').checked = s.digest.enabled;
  document.getElementById('digestTime').value = s.digest.time;
  document.getElementById('eveningEnabled').checked = s.digest.evening.enabled;
  document.getElementById('eveningTime').value = s.digest.evening.time;
  for (const box of document.querySelectorAll('#digestSections input')) {
    box.checked = !!s.digest.sections[box.value];
  }
  for (const input of document.querySelectorAll('section input, section select')) {
    input.addEventListener('change', queueSettingsSave);
  }
}

// ---- items management ----
const itemsRoot = document.getElementById('items');
const TYPE_LABELS = { problem: 'Practice problems', anime: 'Anime', contest: 'Contests', habit: 'Habits', task: 'Tasks & deadlines' };

function renderItems() {
  const items = store.getSnapshot().items;
  document.getElementById('itemCount').textContent = String(items.length);

  const groups = Object.fromEntries(ITEM_TYPES.map((t) => [t, []]));
  for (const item of items) (groups[item.type] ||= []).push(item);

  const blocks = [];
  for (const type of ITEM_TYPES) {
    const group = groups[type];
    if (!group.length) continue;
    blocks.push(el('div', { class: 'type-head', text: TYPE_LABELS[type] }));
    blocks.push(...group.map(itemRow));
  }
  if (!blocks.length) {
    itemsRoot.replaceChildren(el('div', { class: 'empty', text: 'No items yet — use the popup’s “+ Add” button.' }));
    return;
  }
  itemsRoot.replaceChildren(...blocks);
}

function itemRow(item) {
  const titleInput = el('input', { type: 'text', value: item.title });
  titleInput.addEventListener('change', () => update(item.id, { title: titleInput.value }));

  const del = el('button', { class: 'btn btn-ghost', type: 'button', text: 'Delete', onclick: deleteItem });
  async function deleteItem() {
    if (!confirm(`Delete "${item.title}"?`)) return;
    await store.removeItem(item.id);
    renderItems();
  }

  const controls = [el('span', { class: 'chip', text: metaChip(item) }), ...typeControls(item)];

  const row = el(
    'div',
    { class: `item${item.archived ? ' archived' : ''}` },
    titleInput,
    del,
    el('div', { class: 'controls' }, ...controls),
  );
  return row;
}

function metaChip(item) {
  switch (item.type) {
    case 'problem':
      return `stage ${item.stage + 1} · ${new Date(item.dueAt).toLocaleDateString()}`;
    case 'anime':
      return item.nextAiringAt ? `EP ${item.nextEpisode} · ${formatDateTimeMs(item.nextAiringAt)}` : 'unscheduled';
    case 'contest':
      return formatDateTimeMs(item.startAt);
    case 'habit':
      return scheduleLabel(item.schedule) || 'habit';
    case 'task':
      return (item.done ? 'done · ' : '') + formatDateTimeMs(item.dueAt);
    default:
      return item.type;
  }
}

function typeControls(item) {
  const out = [];

  if (item.type === 'problem') {
    const ladderInput = el('input', {
      type: 'text',
      value: item.ladder ? item.ladder.join(', ') : '',
      placeholder: `global (${store.getSnapshot().settings.globalLadder.join(', ')})`,
      title: 'Custom ladder — blank uses the global ladder',
    });
    ladderInput.addEventListener('change', () => {
      const text = ladderInput.value.trim();
      const ladder = parseLadderInput(text);
      if (text && !ladder) {
        alert('Ladder must be positive day counts, e.g. "1, 3, 7".');
        ladderInput.value = item.ladder ? item.ladder.join(', ') : '';
        return;
      }
      update(item.id, { ladder });
    });
    out.push(el('span', { text: 'ladder:' }), ladderInput);
  }

  if (item.type === 'anime') {
    const lead = el('input', {
      type: 'number',
      min: 1,
      max: 720,
      value: item.notifyLeadMinutes ?? '',
      placeholder: 'default',
      title: 'Lead time override in minutes — blank uses the global setting',
    });
    lead.addEventListener('change', () => {
      const v = lead.value === '' ? null : Math.max(1, Number(lead.value) || null);
      update(item.id, { notifyLeadMinutes: v });
    });
    out.push(el('span', { text: 'lead:' }), lead, el('span', { text: 'min' }));
  }

  if (item.type === 'contest') {
    const star = el('input', { type: 'checkbox' });
    star.checked = !!item.starred;
    star.addEventListener('change', () => update(item.id, { starred: star.checked }));
    out.push(el('label', { class: 'check' }, star, 'starred'));
  }

  const archived = el('input', { type: 'checkbox' });
  archived.checked = !!item.archived;
  archived.addEventListener('change', () => update(item.id, { archived: archived.checked }).then(renderItems));
  out.push(el('label', { class: 'check' }, archived, 'archived'));

  return out;
}

async function update(id, patch) {
  await store.updateItem(id, patch);
  flashSaved();
  renderItems();
}

// ---- import / export ----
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

document.getElementById('importBtn').addEventListener('click', () => document.getElementById('importFile').click());

document.getElementById('importFile').addEventListener('change', async (e) => {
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
    for (const it of incoming) {
      const v = validateItem(it);
      if (v.ok) valid.push(it);
      else skipped.push(`${it?.title || it?.id || '(untitled)'}: ${v.errors.join('; ')}`);
    }
    const settings = normalizeSettings(data.settings);
    const answer = confirm(
      `Import ${valid.length} items${skipped.length ? ` (skipping ${skipped.length} invalid)` : ''}?\n\nThis REPLACES all current Remindr data.`,
    );
    if (!answer) return;
    await store.mutate((d) => {
      d.items = valid;
      d.settings = settings;
    });
    report.textContent = `Imported ${valid.length} items ✓${skipped.length ? ` — skipped: ${skipped.join(' | ')}` : ''}`;
    renderItems();
  } catch (err) {
    report.textContent = `Import failed: ${err.message}`;
    report.classList.add('err');
  }
});

// ---- boot ----
bindSettingsForm();
renderItems();
