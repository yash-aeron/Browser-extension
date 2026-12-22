// Item factories, validation, settings defaults and migrations.
// Pure — no chrome.*. This is the single definition of the data shape;
// storage.js persists whatever these produce, import (stage g) validates
// through validateItem before writing.

export const SCHEMA_VERSION = 1;
export const DAY_MS = 86_400_000;
export const DEFAULT_LADDER = [1, 3, 7, 14, 30];

export const ITEM_TYPES = ['problem', 'anime', 'contest', 'habit', 'task'];
export const DIFFICULTIES = ['none', 'easy', 'medium', 'hard'];
export const THEMES = ['system', 'light', 'dark'];

export const DEFAULT_SETTINGS = {
  schemaVersion: SCHEMA_VERSION,
  theme: 'system',
  globalLadder: [...DEFAULT_LADDER],
  platforms: { codeforces: true, leetcode: true },
  notifications: {
    animeLeadMinutes: 10,
    contestLeadMinutes: [1440, 30], // 1 day and 30 minutes before
    remindAllContests: false,
    snoozeMinutes: 60, // Snooze button length (5 min – 24 h)
  },
  digest: {
    enabled: true,
    time: '08:00',
    sections: { problems: true, anime: true, contests: true, habits: true, tasks: true },
    evening: { enabled: false, time: '20:00' },
  },
  // Usernames whose accepted solves are auto-imported as practice problems
  // ('' = off). See core/auto-import.js and modules/solved-sync.js.
  autoImport: { leetcode: '', codeforces: '', gfg: '' },
};

/** Fill any missing settings (nested) with defaults. */
export function normalizeSettings(partial = {}) {
  const d = DEFAULT_SETTINGS;
  const p = partial || {};
  return {
    schemaVersion: SCHEMA_VERSION,
    theme: THEMES.includes(p.theme) ? p.theme : d.theme,
    globalLadder:
      Array.isArray(p.globalLadder) && p.globalLadder.length
        ? p.globalLadder.map(Number)
        : [...d.globalLadder],
    platforms: { ...d.platforms, ...(p.platforms || {}) },
    notifications: { ...d.notifications, ...(p.notifications || {}) },
    digest: {
      ...d.digest,
      ...(p.digest || {}),
      sections: { ...d.digest.sections, ...(p.digest?.sections || {}) },
      evening: { ...d.digest.evening, ...(p.digest?.evening || {}) },
    },
    autoImport: { ...d.autoImport, ...(p.autoImport || {}) },
  };
}

export function sanitizeUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? raw : '';
  } catch {
    return '';
  }
}

export function uid() {
  return globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

const base = (now) => ({ createdAt: now, updatedAt: now, archived: false });

/**
 * Spaced-repetition practice problem. `firstDueInDays` defaults to the first
 * rung of the ladder (adding a problem = you just solved it, so the first
 * review comes in 1 day); pass 0 to make it due immediately.
 */
export function createProblem(input, now = Date.now()) {
  const ladder = input.ladder ?? null;
  const firstIn = input.firstDueInDays ?? (ladder ?? DEFAULT_LADDER)[0];
  return {
    id: uid(),
    type: 'problem',
    ...base(now),
    title: input.title,
    url: input.url || '',
    platform: input.platform || 'other',
    difficulty: input.difficulty || 'none',
    notes: input.notes || '',
    ladder,
    stage: 0,
    dueAt: now + firstIn * DAY_MS,
    lastReviewedAt: null,
    reviewCount: 0,
    snoozedUntil: null,
  };
}

export function createAnime(input, now = Date.now()) {
  return {
    id: uid(),
    type: 'anime',
    ...base(now),
    title: input.title,
    anilistId: input.anilistId,
    siteUrl: input.siteUrl || '',
    coverImage: input.coverImage || null,
    // refreshed from AniList by the background job (stage c)
    nextEpisode: null,
    nextAiringAt: null,
    lastRefreshedAt: null,
    notifyLeadMinutes: input.notifyLeadMinutes ?? null, // null → settings default
  };
}

export function createContest(input, now = Date.now()) {
  return {
    id: uid(),
    type: 'contest',
    ...base(now),
    platform: input.platform,
    externalId: input.externalId,
    title: input.title,
    url: input.url || '',
    startAt: input.startAt,
    durationSeconds: input.durationSeconds,
    starred: !!input.starred,
  };
}

export function createHabit(input, now = Date.now()) {
  return {
    id: uid(),
    type: 'habit',
    ...base(now),
    title: input.title,
    notes: input.notes || '',
    schedule: input.schedule, // {kind:'daily'} | {kind:'weekly',days:[0..6]} | {kind:'interval',everyDays:n}
    streak: 0,
    bestStreak: 0,
    lastDoneDate: null,
    prevStreak: null,
    prevBestStreak: null,
    prevLastDoneDate: null,
  };
}

export function createTask(input, now = Date.now()) {
  return {
    id: uid(),
    type: 'task',
    ...base(now),
    title: input.title,
    notes: input.notes || '',
    dueAt: input.dueAt,
    hasTime: input.hasTime ?? true, // false → all-day deadline
    done: false,
    doneAt: null,
    snoozedUntil: null,
  };
}

const num = (v) => typeof v === 'number' && Number.isFinite(v);

/** Structural validation used by import (stage g) and as a factory sanity net. */
export function validateItem(it) {
  const errors = [];
  if (!it || typeof it !== 'object') return { ok: false, errors: ['not an object'] };
  if (typeof it.id !== 'string' || !it.id) errors.push('missing id');
  if (!ITEM_TYPES.includes(it.type)) errors.push(`unknown type ${it.type}`);
  if (typeof it.title !== 'string' || !it.title.trim()) errors.push('missing title');

  switch (it.type) {
    case 'problem':
      if (!num(it.dueAt)) errors.push('problem: dueAt must be a number');
      if (!Number.isInteger(it.stage) || it.stage < 0) errors.push('problem: stage must be a non-negative integer');
      if (it.ladder !== null && it.ladder !== undefined) {
        if (!Array.isArray(it.ladder) || !it.ladder.every((n) => num(n) && n > 0)) {
          errors.push('problem: ladder must be an array of positive day counts');
        }
      }
      break;
    case 'anime':
      if (!num(it.anilistId)) errors.push('anime: anilistId must be a number');
      break;
    case 'contest':
      if (!num(it.startAt)) errors.push('contest: startAt must be a number');
      if (!num(it.durationSeconds)) errors.push('contest: durationSeconds must be a number');
      if (typeof it.externalId !== 'string' || !it.externalId) errors.push('contest: missing externalId');
      break;
    case 'habit':
      if (!it.schedule || typeof it.schedule !== 'object') errors.push('habit: missing schedule');
      else if (it.schedule.kind === 'weekly') {
        if (!Array.isArray(it.schedule.days) || it.schedule.days.length === 0) {
          errors.push('habit: weekly schedule needs days');
        }
      } else if (it.schedule.kind === 'interval') {
        if (!num(it.schedule.everyDays) || it.schedule.everyDays <= 0) {
          errors.push('habit: interval schedule needs everyDays > 0');
        }
      } else if (it.schedule.kind !== 'daily') {
        errors.push('habit: unknown schedule kind');
      }
      break;
    case 'task':
      if (!num(it.dueAt)) errors.push('task: dueAt must be a number');
      break;
  }
  return { ok: errors.length === 0, errors };
}
