// Popup "Today" view: everything due or airing today, grouped by type, with
// one-click actions. Reads through the storage module + pure due queries only.

import * as store from '../../storage/storage.js';
import { itemsDueToday } from '../../core/due.js';
import { buildDigest } from '../../core/digest.js';
import { relativeDueLabel, relativeInLabel, formatTimeMs, formatDateTimeMs, systemTz } from '../../core/time.js';
import { effectiveLadder } from '../../core/spaced-repetition.js';
import * as problems from '../../modules/problems.js';
import * as contests from '../../modules/contests.js';
import * as habits from '../../modules/habits.js';
import * as tasks from '../../modules/tasks.js';
import * as anime from '../../modules/anime.js';
import { scheduleLabel } from '../../core/habits.js';
import { lastUpdatedLabel } from '../../api/cache.js';
import { renderDigestInto } from '../shared/digest-view.js';
import { el } from '../shared/dom.js';
import { icon, icons } from '../shared/icons.js';

const view = document.getElementById('view');
const SECTION_META = {
  problems: { label: 'Practice problems', icon: 'problem', accent: 'var(--c-problem)' },
  anime: { label: 'Anime airing', icon: 'anime', accent: 'var(--c-anime)' },
  contests: { label: 'Contests', icon: 'contest', accent: 'var(--c-contest)' },
  habits: { label: 'Habits', icon: 'habit', accent: 'var(--c-habit)' },
  tasks: { label: 'Tasks & deadlines', icon: 'task', accent: 'var(--c-task)' },
};
const CARD_ICON = { problem: 'problem', anime: 'anime', contest: 'contest', habit: 'habit', task: 'task' };

let activeTab = 'today';
const tabs = document.querySelectorAll('.tab');
tabs.forEach((tab) =>
  tab.addEventListener('click', () => {
    activeTab = tab.dataset.tab;
    tabs.forEach((t) => t.classList.toggle('active', t === tab));
    render();
  }),
);

init();

async function init() {
  document.getElementById('dateLine').textContent = new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  }).format(new Date());
  try {
    await store.init();
  } catch (err) {
    view.replaceChildren(el('div', { class: 'error', text: `Failed to load storage: ${err.message}` }));
    return;
  }
  document.getElementById('quickAdd').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/ui/quickadd/quickadd.html') });
  });
  document.getElementById('openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());
  render();
}

function render() {
  return activeTab === 'digest' ? renderDigest() : renderToday();
}

function renderDigest() {
  const snap = store.getSnapshot();
  const digest = buildDigest(snap.items, snap.settings, Date.now(), systemTz());
  renderDigestInto(view, digest);
}

function renderToday() {
  const snap = store.getSnapshot();
  const tz = systemTz();
  const now = Date.now();
  const { sections, totalDue } = itemsDueToday(snap.items, snap.settings, now, tz);

  const blocks = [summaryBanner(sections, totalDue, now)];

  for (const [key, meta] of Object.entries(SECTION_META)) {
    const entries = sections[key];
    // anime also renders when nothing airs today but the watchlist is non-empty
    const alsoWatched =
      key === 'anime'
        ? snap.items.filter(
            (i) => i.type === 'anime' && !i.archived && !entries.some((e) => e.item.id === i.id),
          )
        : [];
    if (!entries.length && !alsoWatched.length) continue;
    const cardFn = {
      problems: problemCard,
      anime: animeCard,
      contests: contestCard,
      habits: habitCard,
      tasks: taskCard,
    }[key];
    const extra = [];
    if (key === 'anime' && alsoWatched.length) {
      extra.push(el('div', { class: 'watch-head', text: `On your watchlist · ${alsoWatched.length}` }));
      extra.push(...alsoWatched.map((i) => watchRow(i, now)));
    }
    blocks.push(
      el(
        'div',
        { class: 'section', style: `--type: ${meta.accent}` },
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

  if (blocks.length === 1) {
    view.replaceChildren(
      el(
        'div',
        { class: 'empty' },
        el('div', { class: 'big', text: '🎉' }),
        el('div', { class: 'headline', text: 'All clear' }),
        el('div', { text: 'Nothing due today. Enjoy the calm — or add a problem and keep the streak alive.' }),
      ),
    );
    return;
  }
  view.replaceChildren(...blocks);
}

function summaryBanner(sections, totalDue, now) {
  const flat = [
    ...sections.problems.map((e) => ({ at: e.item.dueAt, label: e.item.title })),
    ...sections.anime.map((e) => ({ at: e.airAt, label: `EP ${e.item.nextEpisode} · ${e.item.title}` })),
    ...sections.contests.map((e) => ({ at: e.item.startAt, label: e.item.title })),
    ...sections.tasks.map((e) => ({ at: e.item.dueAt, label: e.item.title })),
  ];
  const next = flat.filter((f) => f.at > now).sort((a, b) => a.at - b.at)[0];
  return el(
    'div',
    { class: 'summary-banner' },
    el('div', { class: 'summary-num', text: String(totalDue) }),
    el(
      'div',
      { class: 'summary-text' },
      el('strong', { text: totalDue === 1 ? 'item due today' : 'items due today' }),
      next ? el('div', {}, `Next up: ${next.label} · ${relativeInLabel(next.at, now)}`) : el('div', {}, 'All done for today'),
    ),
  );
}

function card(item, iconName, accentVar, ...body) {
  return el(
    'div',
    { class: 'card', style: `--type: ${accentVar}` },
    el('span', { class: 'type-badge' }, icon(iconName)),
    el('div', { class: 'card-body' }, ...body),
  );
}

function problemCard({ item, overdue }, snap, now, tz) {
  const ladder = effectiveLadder(item, snap.settings.globalLadder);
  const label = relativeDueLabel(item.dueAt, now, tz);
  const title = item.url
    ? el('a', { href: item.url, target: '_blank', rel: 'noreferrer', text: item.title })
    : el('span', { class: 'title-plain', text: item.title });
  const grade = (g, text) =>
    el('button', { class: 'btn btn-primary-mini', type: 'button', text, onclick: () => act(() => problems.gradeProblem(item.id, g)) });

  return card(
    item,
    'problem',
    'var(--c-problem)',
    el('div', { class: 'title-row' }, title, el('span', { class: `due ${overdue ? 'overdue' : 'today'}`, text: label })),
    el(
      'div',
      { class: 'meta' },
      el('span', { class: 'chip chip-type', text: item.platform }),
      item.difficulty !== 'none'
        ? el('span', {}, el('span', { class: `diff-dot ${item.difficulty}` }), item.difficulty)
        : null,
      el('span', { text: `stage ${item.stage + 1}/${ladder.length} → +${ladder[Math.min(item.stage + 1, ladder.length - 1)]}d` }),
      item.reviewCount ? el('span', { text: `${item.reviewCount} reviews` }) : null,
    ),
    el(
      'div',
      { class: 'actions' },
      grade('reviewed', 'Reviewed ✓'),
      grade('struggled', 'Struggled'),
      grade('easy', 'Easy ⏩'),
      el('button', { class: 'btn btn-ghost', type: 'button', text: 'Snooze', onclick: () => act(() => problems.snoozeProblem(item.id)) }),
    ),
  );
}

function animeCard({ item, airAt }, snap, now) {
  const soon = airAt > now && airAt - now < 60 * 60_000;
  const title = item.siteUrl
    ? el('a', { href: item.siteUrl, target: '_blank', rel: 'noreferrer', text: item.title })
    : el('span', { class: 'title-plain', text: item.title });
  return card(
    item,
    'anime',
    'var(--c-anime)',
    el(
      'div',
      { class: 'title-row' },
      title,
      el(
        'span',
        { class: 'title-row-right' },
        el('span', { class: `due today${soon ? ' pill-live' : ''}`, text: relativeInLabel(airAt, now) }),
        removeBtn(item),
      ),
    ),
    el(
      'div',
      { class: 'meta' },
      el('span', { class: 'chip chip-type', text: `EP ${item.nextEpisode ?? '?'}` }),
      el('span', { text: `airs ${formatTimeMs(airAt)}` }),
      airAt < now ? el('span', { text: 'aired' }) : null,
    ),
  );
}

/** Compact watchlist row for a show that is not airing today. */
function watchRow(item, now) {
  const title = item.siteUrl
    ? el('a', { href: item.siteUrl, target: '_blank', rel: 'noreferrer', text: item.title })
    : el('span', { class: 'title-plain', text: item.title });
  let status;
  if (item.nextAiringAt > now) status = `EP ${item.nextEpisode} · ${relativeInLabel(item.nextAiringAt, now)}`;
  else if (Number.isFinite(item.nextAiringAt)) status = 'between episodes';
  else status = 'not yet scheduled';
  return el(
    'div',
    { class: 'watch-row' },
    el('span', { class: 'watch-status', text: status }),
    title,
    removeBtn(item),
  );
}

function removeBtn(item) {
  return el('button', {
    class: 'x-btn',
    type: 'button',
    text: '✕',
    title: 'Remove from watchlist',
    onclick: () => act(() => anime.removeAnime(item.id)),
  });
}

function contestCard({ item }, snap, now) {
  const title = item.url
    ? el('a', { href: item.url, target: '_blank', rel: 'noreferrer', text: item.title })
    : el('span', { class: 'title-plain', text: item.title });
  const star = el('button', {
    class: `star-btn${item.starred ? ' on' : ''}`,
    type: 'button',
    title: item.starred ? 'Starred — reminders on' : 'Star for reminders',
    html: icons.star,
    onclick: () => act(() => contests.toggleStar(item.id)),
  });
  return card(
    item,
    'contest',
    'var(--c-contest)',
    el('div', { class: 'title-row' }, title, star),
    el(
      'div',
      { class: 'meta' },
      el('span', { class: 'chip chip-type', text: item.platform }),
      el('span', { text: `starts ${formatTimeMs(item.startAt)} · ${relativeInLabel(item.startAt, now)}` }),
      el('span', { text: formatDuration(item.durationSeconds) }),
      item.starred ? el('span', { class: 'chip chip-type', text: 'reminders on' }) : null,
    ),
  );
}

function formatDuration(seconds) {
  const h = Math.round(seconds / 3600);
  return h >= 1 ? `${h}h` : `${Math.round(seconds / 60)}m`;
}

function contestCacheLabel(cache, now) {
  const parts = [];
  let hasError = false;
  for (const name of ['codeforces', 'leetcode']) {
    const c = cache[name];
    if (!c) continue;
    if (c.error) hasError = true;
    if (c.fetchedAt) parts.push(lastUpdatedLabel(c.fetchedAt, now).replace('updated ', ''));
  }
  if (!parts.length) return null;
  return el('span', { class: 'freshness', text: `${hasError ? '⚠ ' : ''}${parts.join(' · ')}` });
}

function habitCard({ item, doneToday }) {
  const streak = item.streak > 0 ? el('span', { class: 'chip chip-type', text: `🔥 ${item.streak}` }) : null;
  return card(
    item,
    'habit',
    'var(--c-habit)',
    el('div', { class: 'title-row' }, el('span', { class: 'title-plain', text: item.title }), streak),
    el('div', { class: 'meta' }, el('span', { text: scheduleLabel(item.schedule) || 'habit' })),
    el(
      'div',
      { class: 'actions' },
      doneToday
        ? el('span', { class: 'chip', text: 'done today ✓' })
        : el('button', {
            class: 'btn btn-primary-mini',
            type: 'button',
            text: 'Done ✓',
            onclick: () => act(() => habits.completeHabit(item.id)),
          }),
    ),
  );
}

const TASK_STATE_LABEL = { 'due-soon': 'due soon', overdue: 'overdue', upcoming: 'upcoming' };

function taskCard({ item, state }) {
  return card(
    item,
    'task',
    'var(--c-task)',
    el(
      'div',
      { class: 'title-row' },
      el('span', { class: 'title-plain', text: item.title }),
      el('span', { class: `due ${state === 'overdue' ? 'overdue' : 'today'}`, text: TASK_STATE_LABEL[state] || state }),
    ),
    el('div', { class: 'meta' }, el('span', { text: formatDateTimeMs(item.dueAt) }), item.notes ? el('span', { text: item.notes }) : null),
    el(
      'div',
      { class: 'actions' },
      el('button', {
        class: 'btn btn-primary-mini',
        type: 'button',
        text: 'Done ✓',
        onclick: () => act(() => tasks.completeTask(item.id)),
      }),
      el('button', {
        class: 'btn btn-ghost',
        type: 'button',
        text: 'Snooze',
        onclick: () => act(() => tasks.snoozeTask(item.id)),
      }),
    ),
  );
}

async function act(fn) {
  try {
    await fn();
  } catch (err) {
    console.error('[remindr] action failed:', err);
  }
  render();
}
