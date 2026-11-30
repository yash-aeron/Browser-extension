// Shared digest renderer used by both the popup "Digest" tab and the
// full-page digest view. Consumes the pure buildDigest() output.

import { formatTimeMs, relativeInLabel } from '../../core/time.js';
import { scheduleLabel } from '../../core/habits.js';
import { el } from './dom.js';
import { icon } from './icons.js';

const ACCENTS = {
  problems: 'var(--c-problem)',
  anime: 'var(--c-anime)',
  contests: 'var(--c-contest)',
  habits: 'var(--c-habit)',
  tasks: 'var(--c-task)',
};

function row(entry) {
  const item = entry.item;
  let time = '';
  let href = null;
  let sub = '';

  switch (item.type) {
    case 'problem':
      time = formatTimeMs(item.dueAt);
      href = item.url || null;
      sub = `${item.platform}${item.difficulty !== 'none' ? ' · ' + item.difficulty : ''}${entry.overdue ? ' · overdue' : ''}`;
      break;
    case 'anime':
      time = formatTimeMs(entry.airAt);
      href = item.siteUrl || null;
      sub = `EP ${item.nextEpisode ?? '?'} · ${relativeInLabel(entry.airAt, Date.now())}`;
      break;
    case 'contest':
      time = formatTimeMs(item.startAt);
      href = item.url || null;
      sub = `${item.platform}${item.starred ? ' · ★' : ''}`;
      break;
    case 'habit':
      time = '—';
      sub = `${scheduleLabel(item.schedule) || 'habit'}${item.streak ? ` · 🔥 ${item.streak}` : ''}${entry.doneToday ? ' · done ✓' : ''}`;
      break;
    case 'task':
      time = item.hasTime ? formatTimeMs(item.dueAt) : 'all day';
      sub = entry.state === 'overdue' ? 'overdue' : entry.state === 'due-soon' ? 'due soon' : '';
      break;
  }

  const title = href
    ? el('a', { href, target: '_blank', rel: 'noreferrer', text: item.title })
    : el('span', { class: 'title-plain', text: item.title });
  return el(
    'div',
    {
      class: `digest-row${entry.overdue || entry.state === 'overdue' ? ' overdue' : ''}`,
      style: `--type: ${ACCENTS[item.type] || 'var(--accent)'}`,
    },
    el('span', { class: 'digest-time', text: time }),
    el('span', { class: 'digest-title' }, title),
    sub ? el('span', { class: 'muted', text: sub }) : null,
  );
}

const LABELS = [
  ['problems', 'Problems to review', 'problem'],
  ['anime', 'Anime airing', 'anime'],
  ['contests', 'Contests', 'contest'],
  ['habits', 'Habits', 'habit'],
  ['tasks', 'Tasks & deadlines', 'task'],
];

function section(label, iconName, entries, accent, extraClass = '') {
  return el(
    'div',
    { class: `section ${extraClass}`.trim(), style: `--type: ${accent}` },
    el(
      'div',
      { class: `section-head ${extraClass}`.trim() },
      icon(iconName),
      el('span', { text: label }),
      el('span', { class: 'count', text: String(entries.length) }),
    ),
    ...entries.map(row),
  );
}

export function renderDigestInto(container, digest) {
  const blocks = [el('p', { class: 'digest-summary' }, digest.summary)];

  const overdueCount = digest.overdue.problems.length + digest.overdue.tasks.length;
  if (overdueCount) {
    blocks.push(
      section(
        'Overdue',
        'task',
        [...digest.overdue.problems, ...digest.overdue.tasks],
        'var(--c-danger)',
        'overdue',
      ),
    );
  }

  let pushed = false;
  for (const [key, label, iconName] of LABELS) {
    const entries = digest.sections[key];
    if (!entries?.length) continue;
    pushed = true;
    blocks.push(section(label, iconName, entries, ACCENTS[key]));
  }
  if (!pushed) blocks.push(el('p', { class: 'muted', text: 'Nothing due today. 🎉' }));

  blocks.push(el('h2', {}, 'Tomorrow', el('span', { class: 'muted', text: digest.tomorrow.summary })));
  let tm = false;
  for (const [key, label, iconName] of LABELS) {
    const entries = digest.tomorrow.sections[key];
    if (!entries?.length) continue;
    tm = true;
    blocks.push(section(label, iconName, entries, ACCENTS[key]));
  }
  if (!tm) blocks.push(el('p', { class: 'muted', text: 'Nothing scheduled.' }));

  container.replaceChildren(...blocks);
}
