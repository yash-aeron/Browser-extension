// Popup view: Strict 420×600 Refined Neo-Brutalist panel with Today,
// Upcoming (7-day timeline), Digest, live-count filters, expandable search,
// overdue quick-filter, inline Quick-Add drawer, theme toggle, sync, and undo.

import * as store from '../../storage/storage.js';
import { itemsDueToday, itemsUpcoming } from '../../core/due.js';
import { buildDigest } from '../../core/digest.js';
import {
  relativeDueLabel,
  relativeInLabel,
  formatTimeMs,
  formatDateTimeMs,
  formatDateKeyLabel,
  localDateKey,
  dateKeyPlus,
  wallTimeToEpoch,
  systemTz,
} from '../../core/time.js';
import { effectiveLadder, previewNextDays } from '../../core/spaced-repetition.js';
import { scheduleLabel } from '../../core/habits.js';
import * as problems from '../../modules/problems.js';
import * as contests from '../../modules/contests.js';
import * as habits from '../../modules/habits.js';
import * as tasks from '../../modules/tasks.js';
import * as anime from '../../modules/anime.js';
import { lastUpdatedLabel } from '../../api/cache.js';
import { renderDigestInto } from '../shared/digest-view.js';
import { el, safeHref } from '../shared/dom.js';
import { icon, icons } from '../shared/icons.js';
import { applyTheme, cycleTheme, themeLabel, themeIconName } from '../shared/theme.js';

const view = document.getElementById('view');
const toolbar = document.getElementById('toolbar');
const searchWrap = document.getElementById('searchWrap');
const searchToggle = document.getElementById('searchToggle');
const searchInput = document.getElementById('searchInput');
const toastEl = document.getElementById('toast');
const toastText = document.getElementById('toastText');
const toastUndo = document.getElementById('toastUndo');
const drawer = document.getElementById('drawer');
const drawerBackdrop = document.getElementById('drawerBackdrop');
const drawerBody = document.getElementById('drawerBody');
const syncBtn = document.getElementById('syncBtn');
const themeBtn = document.getElementById('themeBtn');

const SECTION_META = {
  problems: { label: 'Practice problems', icon: 'problem', accent: 'var(--c-problem)', soft: 'var(--c-problem-soft)' },
  anime: { label: 'Anime airing', icon: 'anime', accent: 'var(--c-anime)', soft: 'var(--c-anime-soft)' },
  contests: { label: 'Contests', icon: 'contest', accent: 'var(--c-contest)', soft: 'var(--c-contest-soft)' },
  habits: { label: 'Habits', icon: 'habit', accent: 'var(--c-habit)', soft: 'var(--c-habit-soft)' },
  tasks: { label: 'Tasks & deadlines', icon: 'task', accent: 'var(--c-task)', soft: 'var(--c-task-soft)' },
};

const FILTER_LABELS = {
  all: 'All',
  problems: 'Problems',
  anime: 'Anime',
  contests: 'Contests',
  habits: 'Habits',
  tasks: 'Tasks',
};

const TYPE_TO_GROUP = {
  problem: 'problems',
  anime: 'anime',
  contest: 'contests',
  habit: 'habits',
  task: 'tasks',
};

const PLATFORM_OPTIONS = [
  ['leetcode', 'LeetCode'],
  ['codeforces', 'Codeforces'],
  ['gfg', 'GeeksforGeeks'],
  ['atcoder', 'AtCoder'],
  ['other', 'Other'],
];

const DIFFICULTY_OPTIONS = [
  ['none', '—'],
  ['easy', 'Easy'],
  ['medium', 'Medium'],
  ['hard', 'Hard'],
];

let activeTab = 'today';
let activeFilter = 'all';
let overdueOnly = false;
let searchOpen = false;
let searchQuery = '';
let watchlistOpen = false;
let drawerType = 'problem';
let toastTimer = null;
let undoSnapshot = null;

// Static icons — preserve .brand-mark wrapper!
document.getElementById('brandIcon').append(icon('bell'));
syncBtn.append(icon('sync'));
document.getElementById('openOptions').append(icon('gear'));
document.getElementById('plusIcon').replaceWith(icon('plus'));
searchToggle.append(icon('search'));
document.getElementById('searchIcon').append(icon('search'));
document.getElementById('closeDrawer').append(icon('close'));

const tabButtons = [...document.querySelectorAll('.tab')];
const filterButtons = [...document.querySelectorAll('.filter-chip')];
const drawerTabButtons = [...document.querySelectorAll('.drawer-tab')];
for (const dt of drawerTabButtons) dt.prepend(icon(dt.dataset.dtype));

function updateThemeButton(theme) {
  applyTheme(theme);
  themeBtn.replaceChildren(icon(themeIconName(theme)));
  themeBtn.title = `Theme: ${themeLabel(theme)} (click to switch)`;
}

function setSearchOpen(open) {
  searchOpen = open;
  searchWrap.hidden = !open;
  searchToggle.classList.toggle('active', open);
  searchToggle.setAttribute('aria-expanded', String(open));
  if (open) searchInput.focus();
  else {
    searchInput.value = '';
    searchQuery = '';
    render();
  }
}

searchToggle.addEventListener('click', () => setSearchOpen(!searchOpen));

function setTab(tabName) {
  activeTab = tabName;
  overdueOnly = false;
  if (tabName === 'upcoming' && activeFilter === 'habits') activeFilter = 'all';
  for (const t of tabButtons) {
    const active = t.dataset.tab === tabName;
    t.classList.toggle('active', active);
    t.setAttribute('aria-selected', String(active));
  }
  toolbar.hidden = tabName === 'digest';
  render();
}

for (const tab of tabButtons) tab.addEventListener('click', () => setTab(tab.dataset.tab));

for (const chip of filterButtons) {
  chip.addEventListener('click', () => {
    activeFilter = chip.dataset.filter;
    overdueOnly = false;
    for (const c of filterButtons) c.classList.toggle('active', c === chip);
    render();
  });
}

searchInput.addEventListener('input', () => {
  searchQuery = searchInput.value.trim().toLowerCase();
  render();
});

themeBtn.addEventListener('click', async () => {
  const cur = store.getSnapshot().settings.theme || 'system';
  const next = cycleTheme(cur);
  updateThemeButton(next);
  await store.patchSettings({ theme: next });
});

syncBtn.addEventListener('click', async () => {
  if (syncBtn.disabled) return;
  syncBtn.disabled = true;
  syncBtn.classList.add('spinning');
  try {
    if (chrome.runtime?.sendMessage) {
      await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'remindr:sync-all' }, () => resolve());
      });
    }
    await store.refresh();
    showToast('Synced all sources');
  } catch (err) {
    showToast(`Sync failed: ${err.message}`);
  } finally {
    syncBtn.disabled = false;
    syncBtn.classList.remove('spinning');
    render();
  }
});

document.getElementById('openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());
document.getElementById('quickAddBtn').addEventListener('click', () => openDrawer());
document.getElementById('closeDrawer').addEventListener('click', closeDrawer);
drawerBackdrop.addEventListener('click', closeDrawer);
document.getElementById('openFullAdd').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL(`src/ui/quickadd/quickadd.html?type=${drawerType}`) });
});

for (const dt of drawerTabButtons) {
  dt.addEventListener('click', () => {
    drawerType = dt.dataset.dtype;
    for (const b of drawerTabButtons) b.classList.toggle('active', b === dt);
    renderDrawerForm();
  });
}

toastUndo.addEventListener('click', async () => {
  if (!undoSnapshot) return;
  const restore = undoSnapshot;
  undoSnapshot = null;
  hideToast();
  await store.restoreItem(restore);
  render();
  showToast('Undone');
});

document.addEventListener('keydown', (e) => {
  const tag = e.target?.tagName;
  const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

  if (e.key === 'Escape') {
    if (!drawer.hidden) {
      closeDrawer();
      e.preventDefault();
    } else if (searchOpen || searchInput.value) {
      setSearchOpen(false);
      e.preventDefault();
    }
    return;
  }
  if (inInput) return;

  if (e.key === '1') setTab('today');
  else if (e.key === '2') setTab('upcoming');
  else if (e.key === '3') setTab('digest');
  else if (e.key === '/') {
    if (activeTab === 'digest') setTab('today');
    setSearchOpen(true);
    e.preventDefault();
  } else if (e.key.toLowerCase() === 'n') {
    if (drawer.hidden) openDrawer();
    else closeDrawer();
    e.preventDefault();
  }
});

init();

async function init() {
  document.getElementById('dateLine').textContent = new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(new Date());
  try {
    await store.init();
  } catch (err) {
    view.replaceChildren(el('div', { class: 'error', text: `Failed to load storage: ${err.message}` }));
    return;
  }
  updateThemeButton(store.getSnapshot().settings.theme);
  store.subscribe(() => {
    updateThemeButton(store.getSnapshot().settings.theme);
    render();
  });
  render();
}

function showToast(text, prevItem = null) {
  clearTimeout(toastTimer);
  toastText.textContent = text;
  undoSnapshot = prevItem ? structuredClone(prevItem) : null;
  toastUndo.hidden = !undoSnapshot;
  toastEl.hidden = false;
  toastTimer = setTimeout(hideToast, undoSnapshot ? 5000 : 2400);
}

function hideToast() {
  clearTimeout(toastTimer);
  toastEl.hidden = true;
  undoSnapshot = null;
}

function matchesSearch(item) {
  if (!searchQuery) return true;
  const hay = `${item.title || ''} ${item.platform || ''} ${item.notes || ''} ${item.difficulty || ''}`.toLowerCase();
  return hay.includes(searchQuery);
}

function updateTabBadges(totalDue, upcomingTotal) {
  const todayBadge = document.getElementById('todayCount');
  const upBadge = document.getElementById('upcomingCount');
  todayBadge.textContent = String(totalDue > 99 ? '99+' : totalDue);
  todayBadge.hidden = totalDue === 0;
  upBadge.textContent = String(upcomingTotal > 99 ? '99+' : upcomingTotal);
  upBadge.hidden = upcomingTotal === 0;
}

function updateFilterChips(counts) {
  for (const chip of filterButtons) {
    const key = chip.dataset.filter;
    chip.hidden = activeTab === 'upcoming' && key === 'habits';
    chip.classList.toggle('active', !overdueOnly && activeFilter === key);
    const n = counts[key] ?? 0;
    chip.replaceChildren(
      el('span', { text: FILTER_LABELS[key] || key }),
      n > 0 ? el('span', { class: 'fcount', text: String(n) }) : null,
    );
  }
}

function render() {
  const snap = store.getSnapshot();
  const tz = systemTz();
  const now = Date.now();
  const today = itemsDueToday(snap.items, snap.settings, now, tz);
  const upcoming = itemsUpcoming(snap.items, snap.settings, now, 7, tz);
  updateTabBadges(today.totalDue, upcoming.total);

  if (activeTab === 'upcoming') {
    updateFilterChips({
      all: upcoming.total,
      problems: upcoming.problems.length,
      anime: upcoming.anime.length,
      contests: upcoming.contests.length,
      habits: 0,
      tasks: upcoming.tasks.length,
    });
    return renderUpcoming(upcoming, now, tz);
  }

  if (activeTab === 'digest') return renderDigest(snap, now, tz);

  updateFilterChips({
    all: today.totalDue,
    problems: today.sections.problems.length,
    anime: today.sections.anime.length,
    contests: today.sections.contests.length,
    habits: today.sections.habits.length,
    tasks: today.sections.tasks.length,
  });
  return renderToday(today, snap, now, tz);
}

function renderDigest(snap, now, tz) {
  const digest = buildDigest(snap.items, snap.settings, now, tz);
  renderDigestInto(view, digest, {
    compact: true,
    onOpenFull: () => chrome.tabs.create({ url: chrome.runtime.getURL('src/ui/digest/digest.html') }),
  });
}

function renderToday(today, snap, now, tz) {
  const { sections, totalDue } = today;
  const blocks = [];
  if (!searchQuery && activeFilter === 'all') {
    blocks.push(summaryBanner(sections, totalDue, now));
  }

  let shownSections = 0;
  for (const [key, meta] of Object.entries(SECTION_META)) {
    if (overdueOnly && key !== 'problems' && key !== 'tasks') continue;
    if (!overdueOnly && activeFilter !== 'all' && activeFilter !== key) continue;

    let entries = sections[key].filter((e) => matchesSearch(e.item));
    if (overdueOnly) {
      entries = entries.filter((e) => (key === 'problems' ? e.overdue : e.state === 'overdue'));
    }

    const alsoWatched =
      !overdueOnly && key === 'anime'
        ? snap.items.filter(
            (i) =>
              i.type === 'anime' &&
              !i.archived &&
              !sections.anime.some((e) => e.item.id === i.id) &&
              matchesSearch(i),
          )
        : [];
    if (!entries.length && !alsoWatched.length) continue;
    shownSections++;

    const cardFn = {
      problems: problemCard,
      anime: animeCard,
      contests: contestCard,
      habits: habitCard,
      tasks: taskCard,
    }[key];

    const extra = [];
    if (key === 'anime' && alsoWatched.length) {
      const list = el(
        'div',
        { class: 'watch-list', hidden: !watchlistOpen && !searchQuery },
        ...alsoWatched.map((i) => watchRow(i, now)),
      );
      const toggle = el(
        'button',
        {
          class: 'watch-toggle',
          type: 'button',
          'aria-expanded': String(watchlistOpen || !!searchQuery),
          onclick: () => {
            watchlistOpen = !watchlistOpen;
            list.hidden = !watchlistOpen;
            toggle.setAttribute('aria-expanded', String(watchlistOpen));
          },
        },
        icon('chevronDown'),
        `Watchlist (${alsoWatched.length})`,
      );
      extra.push(toggle, list);
    }

    blocks.push(
      el(
        'div',
        { class: 'section', style: `--type: ${meta.accent}; --type-soft: ${meta.soft}` },
        el(
          'div',
          { class: 'section-head' },
          icon(meta.icon),
          el('span', { text: meta.label }),
          el('span', { class: 'count', text: String(entries.length) }),
          key === 'anime' ? el('span', { class: 'freshness', text: lastUpdatedLabel(snap.cache.anilist?.fetchedAt, now) }) : null,
          key === 'contests' ? contestCacheLabel(snap.cache, now) : null,
        ),
        ...entries.map((entry) => cardFn(entry, snap, now, tz)),
        ...extra,
      ),
    );
  }

  if (shownSections === 0) {
    const filtered = !!searchQuery || activeFilter !== 'all' || overdueOnly;
    blocks.push(
      el(
        'div',
        { class: 'empty' },
        el('div', { class: 'empty-icon' }, icon(filtered ? 'search' : 'check')),
        el('div', { class: 'empty-title', text: filtered ? 'No matches' : 'All clear' }),
        el('div', {
          class: 'empty-sub',
          text: filtered
            ? 'Try a different filter or clear your search.'
            : 'Nothing due today. Enjoy the calm or add something new.',
        }),
        filtered
          ? el('button', {
              class: 'btn',
              type: 'button',
              text: 'Clear filters',
              onclick: () => {
                overdueOnly = false;
                activeFilter = 'all';
                setSearchOpen(false);
              },
            })
          : el('button', { class: 'btn btn-primary', type: 'button', text: '+ Quick add', onclick: () => openDrawer() }),
      ),
    );
  }

  view.replaceChildren(...blocks);
}

function summaryBanner(sections, totalDue, now) {
  const overdueCount =
    sections.problems.filter((e) => e.overdue).length + sections.tasks.filter((e) => e.state === 'overdue').length;
  const habitsTotal = sections.habits.length;
  const habitsDone = sections.habits.filter((h) => h.doneToday).length;
  const pendingHabits = habitsTotal - habitsDone;
  const totalScheduled = totalDue + habitsDone;
  const pct = totalScheduled > 0 ? Math.round((habitsDone / totalScheduled) * 100) : 0;

  const timed = [
    ...sections.anime.map((e) => ({ at: e.airAt, label: `EP ${e.item.nextEpisode} · ${e.item.title}` })),
    ...sections.contests.map((e) => ({ at: e.item.startAt, label: e.item.title })),
    ...sections.tasks.filter((e) => e.item.hasTime).map((e) => ({ at: e.item.dueAt, label: e.item.title })),
  ];
  const nextTimed = timed.filter((f) => f.at > now).sort((a, b) => a.at - b.at)[0];

  let subText = 'Everything caught up for today';
  if (totalDue > 0) {
    if (nextTimed) subText = `Next: ${nextTimed.label} · ${relativeInLabel(nextTimed.at, now)}`;
    else if (pendingHabits > 0) subText = `${pendingHabits} habit${pendingHabits === 1 ? '' : 's'} remaining`;
    else subText = `${totalDue} item${totalDue === 1 ? '' : 's'} ready when you are`;
  }

  return el(
    'div',
    { class: `summary-banner${totalDue === 0 ? ' is-clear' : ''}` },
    el(
      'div',
      { class: 'summary-top' },
      el('div', { class: 'summary-num', text: String(totalDue) }),
      el(
        'div',
        { class: 'summary-info' },
        el(
          'div',
          { class: 'summary-title' },
          el('span', { text: totalDue === 0 ? 'All caught up' : totalDue === 1 ? 'item due today' : 'items due today' }),
          overdueCount > 0
            ? el('button', {
                class: `overdue-pill${overdueOnly ? ' active' : ''}`,
                type: 'button',
                text: `${overdueCount} overdue`,
                title: overdueOnly ? 'Show all due items' : 'Filter to overdue items',
                onclick: () => {
                  overdueOnly = !overdueOnly;
                  render();
                },
              })
            : null,
        ),
        el('div', { class: 'summary-sub', text: subText }),
      ),
    ),
    habitsDone > 0 && totalScheduled > 0
      ? el(
          'div',
          { class: 'progress-track', title: `${habitsDone}/${totalScheduled} done today` },
          el('div', { class: 'progress-fill', style: `width: ${pct}%` }),
        )
      : null,
  );
}

function card(iconName, accentVar, softVar, extraClass, ...body) {
  return el(
    'div',
    { class: `card ${extraClass || ''}`.trim(), style: `--type: ${accentVar}; --type-soft: ${softVar}` },
    el('span', { class: 'type-badge' }, icon(iconName)),
    el('div', { class: 'card-body' }, ...body),
  );
}

function titleNode(item, urlField = 'url') {
  const href = safeHref(item[urlField]);
  return href
    ? el('a', { href, target: '_blank', rel: 'noreferrer', text: item.title })
    : el('span', { class: 'title-plain', text: item.title });
}

function problemCard({ item, overdue }, snap, now, tz) {
  const ladder = effectiveLadder(item, snap.settings.globalLadder);
  const nextDays = previewNextDays(item, snap.settings.globalLadder);
  const label = relativeDueLabel(item.dueAt, now, tz);
  const gradeBtn = (g, text, days, primary = false) =>
    el(
      'button',
      {
        class: `btn ${primary ? 'btn-action-main' : 'btn-action-subtle'}`,
        type: 'button',
        onclick: () => actWithUndo(() => problems.gradeProblem(item.id, g), item, `Graded "${item.title}" (${g})`),
      },
      el('span', { text }),
      el('span', { class: 'btn-interval', text: `+${days}d` }),
    );

  const pips = ladder.map((_, i) => el('span', { class: `ladder-pip${i <= item.stage ? ' on' : ''}` }));

  return card(
    'problem',
    'var(--c-problem)',
    'var(--c-problem-soft)',
    overdue ? 'is-overdue' : '',
    el('div', { class: 'title-row' }, titleNode(item), el('span', { class: `due ${overdue ? 'overdue' : 'today'}`, text: label })),
    el(
      'div',
      { class: 'meta' },
      el('span', { class: 'chip chip-type', text: item.platform }),
      item.difficulty !== 'none' ? el('span', {}, el('span', { class: `diff-dot ${item.difficulty}` }), item.difficulty) : null,
      el('span', { class: 'ladder-mini', title: `Stage ${item.stage + 1} of ${ladder.length}` }, ...pips),
      item.reviewCount ? el('span', { text: `${item.reviewCount} rev` }) : null,
    ),
    item.notes ? el('div', { class: 'note-preview', text: item.notes, title: item.notes }) : null,
    el(
      'div',
      { class: 'actions' },
      gradeBtn('reviewed', 'Reviewed', nextDays.reviewed, true),
      gradeBtn('struggled', 'Hard', nextDays.struggled),
      gradeBtn('easy', 'Easy', nextDays.easy),
      el(
        'span',
        { class: 'actions-end' },
        el(
          'button',
          {
            class: 'icon-mini',
            type: 'button',
            title: 'Snooze',
            'aria-label': 'Snooze problem',
            onclick: () => actWithUndo(() => problems.snoozeProblem(item.id), item, `Snoozed "${item.title}"`),
          },
          icon('clock'),
        ),
        el(
          'button',
          {
            class: 'icon-mini danger',
            type: 'button',
            title: 'Archive',
            'aria-label': 'Archive problem',
            onclick: () => actWithUndo(() => store.archiveItem(item.id, true), item, `Archived "${item.title}"`),
          },
          icon('archive'),
        ),
      ),
    ),
  );
}

function animeCard({ item, airAt }, _snap, now) {
  const soon = airAt > now && airAt - now < 60 * 60_000;
  return card(
    'anime',
    'var(--c-anime)',
    'var(--c-anime-soft)',
    '',
    el(
      'div',
      { class: 'title-row' },
      titleNode(item, 'siteUrl'),
      el(
        'span',
        { class: 'title-row-right' },
        el('span', { class: `due ${soon ? 'soon pill-live' : 'today'}`, text: airAt < now ? 'aired' : relativeInLabel(airAt, now) }),
        removeAnimeBtn(item),
      ),
    ),
    el(
      'div',
      { class: 'meta' },
      el('span', { class: 'chip chip-type', text: `EP ${item.nextEpisode ?? '?'}` }),
      el('span', { text: `airs ${formatTimeMs(airAt)}` }),
    ),
  );
}

function watchRow(item, now) {
  let status;
  if (item.nextAiringAt > now) status = `EP ${item.nextEpisode} · ${relativeInLabel(item.nextAiringAt, now)}`;
  else if (Number.isFinite(item.nextAiringAt)) status = 'between eps';
  else status = 'unscheduled';
  return el(
    'div',
    { class: 'watch-row' },
    el('span', { class: 'watch-status', text: status }),
    titleNode(item, 'siteUrl'),
    removeAnimeBtn(item),
  );
}

function removeAnimeBtn(item) {
  return el(
    'button',
    {
      class: 'icon-mini danger',
      type: 'button',
      title: 'Remove from watchlist',
      'aria-label': `Remove ${item.title}`,
      onclick: () => actWithUndo(() => anime.removeAnime(item.id), item, `Removed "${item.title}"`),
    },
    icon('close'),
  );
}

function contestCard({ item }, _snap, now) {
  const isLive = item.startAt <= now;
  const star = el('button', {
    class: `star-btn${item.starred ? ' on' : ''}`,
    type: 'button',
    title: item.starred ? 'Starred — reminders on' : 'Star for reminders',
    'aria-label': item.starred ? 'Unstar contest' : 'Star contest',
    html: item.starred ? icons.starFilled : icons.star,
    onclick: () => act(() => contests.toggleStar(item.id)),
  });
  return card(
    'contest',
    'var(--c-contest)',
    'var(--c-contest-soft)',
    '',
    el('div', { class: 'title-row' }, titleNode(item), star),
    el(
      'div',
      { class: 'meta' },
      el('span', { class: 'chip chip-type', text: item.platform }),
      isLive
        ? el('span', { class: 'due live pill-live', text: 'Live now' })
        : el('span', { text: `${formatTimeMs(item.startAt)} · ${relativeInLabel(item.startAt, now)}` }),
      el('span', { text: formatDuration(item.durationSeconds) }),
    ),
  );
}

function formatDuration(seconds) {
  const h = Math.round(seconds / 3600);
  return h >= 1 ? `${h}h` : `${Math.round(seconds / 60)}m`;
}

function contestCacheLabel(cache, now) {
  const labels = [];
  let hasError = false;
  for (const [key, short] of [
    ['codeforces', 'CF'],
    ['leetcode', 'LC'],
  ]) {
    const c = cache[key];
    if (!c) continue;
    if (c.error) hasError = true;
    if (c.fetchedAt) labels.push({ short, text: lastUpdatedLabel(c.fetchedAt, now).replace('updated ', '') });
  }
  if (!labels.length) return null;
  const unique = new Set(labels.map((l) => l.text));
  const display =
    unique.size === 1 ? `synced ${labels[0].text}` : labels.map((l) => `${l.short} ${l.text}`).join(' · ');
  return el('span', { class: 'freshness', text: `${hasError ? '⚠ ' : ''}${display}` });
}

function habitCard({ item, doneToday }) {
  const streak = item.streak > 0 ? el('span', { class: 'chip chip-type', text: `🔥 ${item.streak}` }) : null;
  return card(
    'habit',
    'var(--c-habit)',
    'var(--c-habit-soft)',
    doneToday ? 'is-done' : '',
    el('div', { class: 'title-row' }, el('span', { class: 'title-plain', text: item.title }), streak),
    el(
      'div',
      { class: 'meta' },
      el('span', { text: scheduleLabel(item.schedule) || 'habit' }),
      item.bestStreak > 0 ? el('span', { text: `best ${item.bestStreak}` }) : null,
    ),
    el(
      'div',
      { class: 'actions' },
      doneToday
        ? el(
            'button',
            {
              class: 'btn btn-action-subtle',
              type: 'button',
              onclick: () => actWithUndo(() => habits.uncompleteHabit(item.id), item, `Unchecked "${item.title}"`),
            },
            icon('undo'),
            'Undo today',
          )
        : el(
            'button',
            {
              class: 'btn btn-action-main',
              type: 'button',
              onclick: () => actWithUndo(() => habits.completeHabit(item.id), item, `Completed "${item.title}"`),
            },
            icon('check'),
            'Done',
          ),
    ),
  );
}

const TASK_STATE_LABEL = { 'due-soon': 'due soon', overdue: 'overdue', upcoming: 'today' };

function taskCard({ item, state }) {
  const isOverdue = state === 'overdue';
  return card(
    'task',
    'var(--c-task)',
    'var(--c-task-soft)',
    isOverdue ? 'is-overdue' : '',
    el(
      'div',
      { class: 'title-row' },
      titleNode(item),
      el('span', { class: `due ${isOverdue ? 'overdue' : 'today'}`, text: TASK_STATE_LABEL[state] || state }),
    ),
    el('div', { class: 'meta' }, el('span', { text: item.hasTime ? formatDateTimeMs(item.dueAt) : 'all day' })),
    item.notes ? el('div', { class: 'note-preview', text: item.notes, title: item.notes }) : null,
    el(
      'div',
      { class: 'actions' },
      el(
        'button',
        {
          class: 'btn btn-action-main',
          type: 'button',
          onclick: () => actWithUndo(() => tasks.completeTask(item.id), item, `Completed "${item.title}"`),
        },
        icon('check'),
        'Done',
      ),
      el(
        'button',
        {
          class: 'btn btn-action-subtle',
          type: 'button',
          onclick: () => actWithUndo(() => tasks.snoozeTask(item.id), item, `Snoozed "${item.title}"`),
        },
        icon('clock'),
        'Snooze',
      ),
    ),
  );
}

function renderUpcoming(upcoming, now, tz) {
  const tomorrowKey = dateKeyPlus(localDateKey(now, tz), 1);
  const groups = [];

  for (const { dateKey, entries } of upcoming.byDate) {
    const filtered = entries.filter((e) => {
      const groupKey = TYPE_TO_GROUP[e.type];
      if (activeFilter !== 'all' && activeFilter !== groupKey) return false;
      return matchesSearch(e.item);
    });
    if (!filtered.length) continue;

    const dayLabel = dateKey === tomorrowKey ? `Tomorrow · ${formatDateKeyLabel(dateKey)}` : formatDateKeyLabel(dateKey);
    groups.push(
      el(
        'div',
        { class: 'day-group' },
        el('div', { class: 'day-head' }, el('span', { text: dayLabel }), el('span', { class: 'count', text: `${filtered.length}` })),
        ...filtered.map((entry) => upcomingRow(entry)),
      ),
    );
  }

  if (!groups.length) {
    view.replaceChildren(
      el(
        'div',
        { class: 'empty' },
        el('div', { class: 'empty-icon' }, icon('calendar')),
        el('div', { class: 'empty-title', text: 'Nothing upcoming' }),
        el('div', { class: 'empty-sub', text: 'No contests, episodes, reviews, or tasks in the next 7 days.' }),
        el('button', { class: 'btn', type: 'button', text: 'Sync now', onclick: () => syncBtn.click() }),
      ),
    );
    return;
  }

  view.replaceChildren(...groups);
}

function upcomingRow({ type, at, item }) {
  const meta = SECTION_META[TYPE_TO_GROUP[type]];
  const timeText = type === 'task' && !item.hasTime ? 'all day' : formatTimeMs(at);
  const urlField = type === 'anime' ? 'siteUrl' : 'url';
  const subParts = [];
  if (type === 'contest') subParts.push(item.platform, formatDuration(item.durationSeconds));
  else if (type === 'anime') subParts.push(`EP ${item.nextEpisode ?? '?'}`);
  else if (type === 'problem') subParts.push(item.platform, item.difficulty !== 'none' ? item.difficulty : '');
  else if (type === 'task') subParts.push(item.notes || 'task');

  const rightControl =
    type === 'contest'
      ? el('button', {
          class: `star-btn${item.starred ? ' on' : ''}`,
          type: 'button',
          title: item.starred ? 'Starred — reminders on' : 'Star for reminders',
          'aria-label': item.starred ? 'Unstar contest' : 'Star contest',
          html: item.starred ? icons.starFilled : icons.star,
          onclick: () => act(() => contests.toggleStar(item.id)),
        })
      : null;

  const href = safeHref(item[urlField]);
  const titleEl = href
    ? el('a', { class: 'up-title', href, target: '_blank', rel: 'noreferrer', text: item.title, title: item.title })
    : el('span', { class: 'up-title', text: item.title, title: item.title });

  return el(
    'div',
    { class: 'up-row', style: `--type: ${meta.accent}; --type-soft: ${meta.soft}` },
    el('span', { class: 'type-badge' }, icon(meta.icon)),
    el('span', { class: 'up-time', text: timeText }),
    el('div', { class: 'up-body' }, titleEl, el('div', { class: 'up-meta', text: subParts.filter(Boolean).join(' · ') })),
    rightControl,
  );
}

async function act(fn) {
  try {
    await fn();
  } catch (err) {
    console.error('[remindr] action failed:', err);
    showToast(`Failed: ${err.message}`);
  }
  render();
}

async function actWithUndo(fn, prevItem, message) {
  try {
    await fn();
    showToast(message, prevItem);
  } catch (err) {
    console.error('[remindr] action failed:', err);
    showToast(`Failed: ${err.message}`);
  }
  render();
}

// ---- Inline Quick-Add Drawer (unified order & Title Case with quickadd.html) ----
function openDrawer(type = drawerType) {
  drawerType = type;
  for (const b of drawerTabButtons) b.classList.toggle('active', b.dataset.dtype === type);
  drawerBackdrop.hidden = false;
  drawer.hidden = false;
  renderDrawerForm();
}

function closeDrawer() {
  drawerBackdrop.hidden = true;
  drawer.hidden = true;
}

async function getActiveTabInfo() {
  try {
    if (!chrome.tabs?.query) return null;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url || !/^https?:\/\//i.test(tab.url)) return null;
    return { title: tab.title || '', url: tab.url };
  } catch {
    return null;
  }
}

function renderDrawerForm() {
  const msgNode = el('div', { class: 'drawer-msg', role: 'status' });
  const setMsg = (text, kind = '') => {
    msgNode.textContent = text;
    msgNode.className = `drawer-msg ${kind}`;
  };

  if (drawerType === 'problem') {
    const title = el('input', { type: 'text', placeholder: 'Two Sum', autocomplete: 'off' });
    const url = el('input', { type: 'url', placeholder: 'https://leetcode.com/problems/…', autocomplete: 'off' });
    const platform = el('select', {}, ...PLATFORM_OPTIONS.map(([v, label]) => el('option', { value: v, text: label })));
    const difficulty = el('select', {}, ...DIFFICULTY_OPTIONS.map(([v, label]) => el('option', { value: v, text: label })));
    const firstDue = el(
      'select',
      {},
      el('option', { value: '1', text: 'Tomorrow (1 day)', selected: true }),
      el('option', { value: '0', text: 'Today' }),
      el('option', { value: '3', text: 'In 3 days' }),
      el('option', { value: '7', text: 'In 1 week' }),
    );
    url.addEventListener('input', () => {
      const det = problems.detectPlatform(url.value);
      if (det !== 'other') platform.value = det;
    });
    const useTab = el(
      'button',
      {
        class: 'btn',
        type: 'button',
        onclick: async () => {
          const info = await getActiveTabInfo();
          if (!info) return setMsg('No web tab active.', 'err');
          title.value = info.title;
          url.value = info.url;
          const det = problems.detectPlatform(info.url);
          if (det !== 'other') platform.value = det;
          setMsg('Prefilled from current tab.', 'ok');
        },
      },
      icon('link'),
      'Current tab',
    );

    const form = el(
      'form',
      {
        onsubmit: async (e) => {
          e.preventDefault();
          const t = title.value.trim();
          if (!t) return setMsg('Title is required.', 'err');
          await problems.addProblem({
            title: t,
            url: url.value.trim(),
            platform: platform.value,
            difficulty: difficulty.value,
            firstDueInDays: Number(firstDue.value),
          });
          closeDrawer();
          showToast(`Added "${t}"`);
          render();
        },
      },
      el('label', { text: 'Title *' }),
      title,
      el('label', { text: 'URL' }),
      url,
      el(
        'div',
        { class: 'drawer-row2' },
        el('div', {}, el('label', { text: 'Platform' }), platform),
        el('div', {}, el('label', { text: 'Difficulty' }), difficulty),
      ),
      el('label', { text: 'First review' }),
      firstDue,
      msgNode,
      el('div', { class: 'drawer-actions' }, useTab, el('button', { class: 'btn btn-primary', type: 'submit', text: 'Add problem' })),
    );
    drawerBody.replaceChildren(form);
    title.focus();
    return;
  }

  if (drawerType === 'task') {
    const title = el('input', { type: 'text', placeholder: 'Submit assignment…', autocomplete: 'off' });
    const due = el('input', { type: 'datetime-local' });
    const date = el('input', { type: 'date', value: localDateKey(Date.now(), systemTz()) });
    due.addEventListener('input', () => (date.value = ''));
    date.addEventListener('input', () => (due.value = ''));
    const notes = el('input', { type: 'text', placeholder: 'Optional note or link' });
    const useTab = el(
      'button',
      {
        class: 'btn',
        type: 'button',
        onclick: async () => {
          const info = await getActiveTabInfo();
          if (!info) return setMsg('No web tab active.', 'err');
          title.value = info.title;
          notes.value = info.url;
          setMsg('Prefilled from current tab.', 'ok');
        },
      },
      icon('link'),
      'Current tab',
    );

    const form = el(
      'form',
      {
        onsubmit: async (e) => {
          e.preventDefault();
          const t = title.value.trim();
          if (!t) return setMsg('Title is required.', 'err');
          let dueAt = null;
          let hasTime = true;
          if (due.value) dueAt = new Date(due.value).getTime();
          else if (date.value) {
            const [y, m, d] = date.value.split('-').map(Number);
            dueAt = wallTimeToEpoch(y, m, d, 0, 0, systemTz());
            hasTime = false;
          }
          if (!Number.isFinite(dueAt)) return setMsg('Pick a time or date.', 'err');
          await tasks.addTask({ title: t, dueAt, hasTime, notes: notes.value.trim() });
          closeDrawer();
          showToast(`Added "${t}"`);
          render();
        },
      },
      el('label', { text: 'Title *' }),
      title,
      el('div', { class: 'drawer-row2' }, el('div', {}, el('label', { text: 'Time' }), due), el('div', {}, el('label', { text: 'Or all-day' }), date)),
      el('label', { text: 'Notes / link' }),
      notes,
      msgNode,
      el('div', { class: 'drawer-actions' }, useTab, el('button', { class: 'btn btn-primary', type: 'submit', text: 'Add task' })),
    );
    drawerBody.replaceChildren(form);
    title.focus();
    return;
  }

  if (drawerType === 'habit') {
    const title = el('input', { type: 'text', placeholder: 'Read 20 pages', autocomplete: 'off' });
    const kind = el(
      'select',
      {},
      el('option', { value: 'daily', text: 'Daily', selected: true }),
      el('option', { value: 'weekly', text: 'Weekly' }),
      el('option', { value: 'interval', text: 'Every N days' }),
    );
    const interval = el('input', { type: 'number', min: 1, value: 3 });
    const intervalBox = el('div', { hidden: true }, el('label', { text: 'Every N days' }), interval);
    const dayChecks = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, idx) => {
      const cb = el('input', { type: 'checkbox', value: String(idx), checked: idx >= 1 && idx <= 5 });
      return el('label', { class: 'drawer-day' }, cb, d);
    });
    const daysBox = el('div', { hidden: true }, el('label', { text: 'On days' }), el('div', { class: 'drawer-days' }, ...dayChecks));
    kind.addEventListener('change', () => {
      daysBox.hidden = kind.value !== 'weekly';
      intervalBox.hidden = kind.value !== 'interval';
    });

    const form = el(
      'form',
      {
        onsubmit: async (e) => {
          e.preventDefault();
          const t = title.value.trim();
          if (!t) return setMsg('Title is required.', 'err');
          let schedule = { kind: 'daily' };
          if (kind.value === 'weekly') {
            const days = dayChecks.map((l) => l.querySelector('input')).filter((c) => c.checked).map((c) => Number(c.value));
            if (!days.length) return setMsg('Pick at least one day.', 'err');
            schedule = { kind: 'weekly', days };
          } else if (kind.value === 'interval') {
            const everyDays = Math.floor(Number(interval.value));
            if (!Number.isFinite(everyDays) || everyDays < 1) return setMsg('Interval must be ≥ 1.', 'err');
            schedule = { kind: 'interval', everyDays };
          }
          await habits.addHabit({ title: t, schedule });
          closeDrawer();
          showToast(`Added "${t}"`);
          render();
        },
      },
      el('label', { text: 'Title *' }),
      title,
      el('label', { text: 'Repeats' }),
      kind,
      daysBox,
      intervalBox,
      msgNode,
      el('div', { class: 'drawer-actions' }, el('span'), el('button', { class: 'btn btn-primary', type: 'submit', text: 'Add habit' })),
    );
    drawerBody.replaceChildren(form);
    title.focus();
    return;
  }

  if (drawerType === 'anime') {
    const q = el('input', { type: 'search', placeholder: 'Search AniList (e.g. Frieren)…', autocomplete: 'off' });
    const resultsBox = el('div', { class: 'drawer-results' });
    const doSearch = async () => {
      const term = q.value.trim();
      if (!term) return;
      setMsg('Searching AniList…');
      const res = await anime.searchAnime(term);
      if (!res.ok) return setMsg(res.error || 'Search failed', 'err');
      setMsg(`${res.results.length} results`, 'ok');
      const tracked = new Set(store.getSnapshot().items.filter((i) => i.type === 'anime' && !i.archived).map((i) => i.anilistId));
      resultsBox.replaceChildren(
        ...res.results.slice(0, 6).map((r) => {
          const btn = el('button', {
            class: `btn ${tracked.has(r.anilistId) ? 'btn-action-subtle' : 'btn-primary'}`,
            type: 'button',
            text: tracked.has(r.anilistId) ? 'Tracked' : '+ Add',
            disabled: tracked.has(r.anilistId),
            onclick: async () => {
              btn.disabled = true;
              btn.textContent = '…';
              await anime.addAnime(r);
              btn.textContent = 'Tracked';
              showToast(`Tracking "${r.title}"`);
              render();
            },
          });
          return el(
            'div',
            { class: 'drawer-result' },
            r.coverImage ? el('img', { src: r.coverImage, alt: '' }) : null,
            el(
              'div',
              { class: 'drawer-result-info' },
              el('div', { class: 'drawer-result-name', text: r.title }),
              el('div', {
                class: 'drawer-result-air',
                text: r.nextAiringAt ? `EP ${r.nextEpisode} ${relativeInLabel(r.nextAiringAt, Date.now())}` : r.status || 'unscheduled',
              }),
            ),
            btn,
          );
        }),
      );
    };
    const searchBtn = el('button', { class: 'btn', type: 'button', text: 'Search', onclick: doSearch });
    q.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        doSearch();
      }
    });
    drawerBody.replaceChildren(el('label', { text: 'AniList search' }), el('div', { class: 'drawer-search-row' }, q, searchBtn), msgNode, resultsBox);
    q.focus();
    return;
  }

  if (drawerType === 'contest') {
    const title = el('input', { type: 'text', placeholder: 'AtCoder Beginner Contest…', autocomplete: 'off' });
    const url = el('input', { type: 'url', placeholder: 'https://…', autocomplete: 'off' });
    const start = el('input', { type: 'datetime-local' });
    const dur = el('input', { type: 'number', min: 0.5, step: 0.5, value: 2 });
    const form = el(
      'form',
      {
        onsubmit: async (e) => {
          e.preventDefault();
          const t = title.value.trim();
          const startAt = start.value ? new Date(start.value).getTime() : NaN;
          if (!t || !Number.isFinite(startAt)) return setMsg('Title and start time required.', 'err');
          await contests.addManualContest({ title: t, url: url.value.trim(), startAt, durationHours: Number(dur.value) || 2 });
          closeDrawer();
          showToast(`Added "${t}" (starred)`);
          render();
        },
      },
      el('label', { text: 'Title *' }),
      title,
      el('label', { text: 'URL' }),
      url,
      el('div', { class: 'drawer-row2' }, el('div', {}, el('label', { text: 'Starts *' }), start), el('div', {}, el('label', { text: 'Duration (h)' }), dur)),
      msgNode,
      el('div', { class: 'drawer-actions' }, el('span'), el('button', { class: 'btn btn-primary', type: 'submit', text: 'Add contest' })),
    );
    drawerBody.replaceChildren(form);
    title.focus();
  }
}
