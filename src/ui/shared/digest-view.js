// Shared digest renderer used by both the popup "Digest" tab and the
// full-page digest view. Consumes the pure buildDigest() output.

import { formatTimeMs, relativeInLabel } from '../../core/time.js';
import { scheduleLabel } from '../../core/habits.js';
import { el, safeHref } from './dom.js';
import { icon } from './icons.js';

const ACCENTS = {
  problem: 'var(--c-problem)',
  problems: 'var(--c-problem)',
  anime: 'var(--c-anime)',
  contest: 'var(--c-contest)',
  contests: 'var(--c-contest)',
  habit: 'var(--c-habit)',
  habits: 'var(--c-habit)',
  task: 'var(--c-task)',
  tasks: 'var(--c-task)',
};

const SOFT_ACCENTS = {
  problem: 'var(--c-problem-soft)',
  problems: 'var(--c-problem-soft)',
  anime: 'var(--c-anime-soft)',
  contest: 'var(--c-contest-soft)',
  contests: 'var(--c-contest-soft)',
  habit: 'var(--c-habit-soft)',
  habits: 'var(--c-habit-soft)',
  task: 'var(--c-task-soft)',
  tasks: 'var(--c-task-soft)',
};

function row(entry, now) {
  const item = entry.item;
  let time = '';
  let href = null;
  let sub = '';

  switch (item.type) {
    case 'problem':
      time = formatTimeMs(item.dueAt);
      href = safeHref(item.url);
      sub = `${item.platform}${item.difficulty !== 'none' ? ' · ' + item.difficulty : ''}${entry.overdue ? ' · overdue' : ''}`;
      break;
    case 'anime':
      time = formatTimeMs(entry.airAt);
      href = safeHref(item.siteUrl);
      sub = `EP ${item.nextEpisode ?? '?'} · ${relativeInLabel(entry.airAt, now)}`;
      break;
    case 'contest':
      time = formatTimeMs(item.startAt);
      href = safeHref(item.url);
      sub = `${item.platform}${item.starred ? ' · ★' : ''}`;
      break;
    case 'habit':
      time = '—';
      sub = `${scheduleLabel(item.schedule) || 'habit'}${item.streak ? ` · 🔥 ${item.streak}` : ''}${entry.doneToday ? ' · done' : ''}`;
      break;
    case 'task':
      time = item.hasTime ? formatTimeMs(item.dueAt) : 'all day';
      sub = entry.state === 'overdue' ? 'overdue' : entry.state === 'due-soon' ? 'due soon' : '';
      break;
  }

  const title = href
    ? el('a', { href, target: '_blank', rel: 'noreferrer', text: item.title })
    : el('span', { text: item.title });
  const accent = ACCENTS[item.type] || 'var(--accent)';
  const isOverdue = !!(entry.overdue || entry.state === 'overdue');

  return el(
    'div',
    {
      class: `digest-row${isOverdue ? ' overdue' : ''}`,
      style: `--type: ${isOverdue ? 'var(--c-danger)' : accent}`,
    },
    el('span', { class: 'digest-marker' }),
    el('span', { class: 'digest-time', text: time }),
    el(
      'div',
      { class: 'digest-main' },
      el('span', { class: 'digest-title' }, title),
      sub ? el('span', { class: 'digest-sub', text: sub }) : null,
    ),
  );
}

const LABELS = [
  ['problems', 'Problems to review', 'problem'],
  ['anime', 'Anime airing', 'anime'],
  ['contests', 'Contests', 'contest'],
  ['habits', 'Habits', 'habit'],
  ['tasks', 'Tasks & deadlines', 'task'],
];

function section(label, iconName, entries, accent, softAccent, now, extraClass = '') {
  return el(
    'div',
    { class: `digest-section ${extraClass}`.trim(), style: `--type: ${accent}; --type-soft: ${softAccent}` },
    el(
      'div',
      { class: `digest-section-head ${extraClass}`.trim() },
      icon(iconName),
      el('span', { text: label }),
      el('span', { class: 'count', text: String(entries.length) }),
    ),
    el('div', { class: 'digest-list' }, ...entries.map((e) => row(e, now))),
  );
}

export function renderDigestInto(container, digest, { onOpenFull, compact = false } = {}) {
  const now = Date.now();
  const wrapper = el('div', { class: compact ? 'digest-wrap digest-compact' : 'digest-wrap' });

  const summaryRow = el(
    'div',
    { class: 'digest-summary-row' },
    el('p', { class: 'digest-summary' }, icon('digest'), el('span', { text: digest.summary })),
    onOpenFull
      ? el(
          'button',
          { class: 'btn', type: 'button', onclick: onOpenFull, title: 'Open full digest page' },
          'Full view',
          icon('external'),
        )
      : null,
  );

  const blocks = [summaryRow];

  // View-layer dedup: overdue items appear once under Overdue, not twice.
  const overdueEntries = [...digest.overdue.problems, ...digest.overdue.tasks];
  const overdueIds = new Set(overdueEntries.map((e) => e.item.id));
  if (overdueEntries.length) {
    blocks.push(
      section('Overdue', 'alert', overdueEntries, 'var(--c-danger)', 'var(--c-danger-soft)', now, 'overdue'),
    );
  }

  let pushed = false;
  for (const [key, label, iconName] of LABELS) {
    const raw = digest.sections[key];
    if (!raw?.length) continue;
    const entries = key === 'problems' || key === 'tasks' ? raw.filter((e) => !overdueIds.has(e.item.id)) : raw;
    if (!entries.length) continue;
    pushed = true;
    blocks.push(section(label, iconName, entries, ACCENTS[key], SOFT_ACCENTS[key], now));
  }
  if (!pushed && !overdueEntries.length) {
    blocks.push(el('div', { class: 'digest-empty', text: 'Nothing due today.' }));
  }

  blocks.push(
    el(
      'div',
      { class: 'digest-tomorrow-head' },
      el('span', { text: 'Tomorrow' }),
      el('span', { class: 'muted', text: digest.tomorrow.summary }),
    ),
  );

  let tm = false;
  for (const [key, label, iconName] of LABELS) {
    const entries = digest.tomorrow.sections[key];
    if (!entries?.length) continue;
    tm = true;
    blocks.push(section(label, iconName, entries, ACCENTS[key], SOFT_ACCENTS[key], now));
  }
  if (!tm) blocks.push(el('div', { class: 'digest-empty', text: 'Nothing scheduled for tomorrow.' }));

  wrapper.replaceChildren(...blocks);
  container.replaceChildren(wrapper);
}
