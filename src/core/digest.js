// Pure daily-digest builder. Produces the notification summary text AND the
// full structured view data (today grouped by type, tomorrow preview,
// overdue), so the notification can never disagree with the digest page.

import { itemsDueToday, itemsDueOn } from './due.js';
import { localDateKey, dateKeyPlus } from './time.js';

const SECTION_META = [
  ['problems', 'problem to review', 'problems to review'],
  ['anime', 'anime airing', 'anime airing'],
  ['contests', 'contest', 'contests'],
  ['habits', 'habit', 'habits'],
  ['tasks', 'task', 'tasks'],
];

function countSummary(sections, enabled) {
  const counts = [];
  for (const [key, singular, plural] of SECTION_META) {
    if (enabled && !enabled[key]) continue;
    let entries = sections[key] || [];
    if (key === 'habits') entries = entries.filter((e) => !e.doneToday);
    if (!entries.length) continue;
    const word = entries.length === 1 ? singular : plural;
    counts.push(`${entries.length} ${word}`);
  }
  return counts.length ? counts.join(', ') : 'nothing due';
}

/**
 * Build today's digest. Sections honor settings.digest.sections; completed
 * habits drop out. Returns:
 *   { dateKey, summary, sections: {type: entries}, tomorrow: {dateKey, summary, sections}, overdue: {problems, tasks} }
 */
export function buildDigest(items, settings, nowMs, tz) {
  const digestSettings = settings?.digest || {};
  const enabled = digestSettings.sections || {};

  const today = itemsDueToday(items, settings, nowMs, tz);
  const tomorrow = itemsDueOn(items, settings, nowMs, 1, tz);

  const sections = {};
  for (const [key] of SECTION_META) {
    if (!enabled[key]) continue;
    let entries = today.sections[key];
    if (key === 'habits') entries = entries.filter((e) => !e.doneToday);
    if (entries.length) sections[key] = entries;
  }

  const overdue = {
    problems: today.sections.problems.filter((e) => e.overdue),
    tasks: today.sections.tasks.filter((e) => e.state === 'overdue'),
  };

  const todayKey = localDateKey(nowMs, tz);
  return {
    dateKey: todayKey,
    summary: countSummary(today.sections, enabled),
    sections,
    tomorrow: {
      dateKey: dateKeyPlus(todayKey, 1),
      summary: countSummary(tomorrow.sections, enabled),
      sections: tomorrow.sections,
    },
    overdue,
  };
}

/** Notification summary for the evening "tomorrow preview" digest. */
export function buildTomorrowSummary(items, settings, nowMs, tz) {
  const tomorrow = itemsDueOn(items, settings, nowMs, 1, tz);
  return countSummary(tomorrow.sections, settings?.digest?.sections || {});
}
