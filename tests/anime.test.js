import { describe, it, expect, vi, afterEach } from 'vitest';
import { mapMedia } from '../src/api/anilist.js';
import { notificationsToFire } from '../src/core/notify.js';
import { itemsDueToday } from '../src/core/due.js';
import { relativeInLabel } from '../src/core/time.js';

const UTC = 'UTC';
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 24, 12);

describe('mapMedia (AniList → item shape)', () => {
  it('maps a currently-airing show', () => {
    const m = mapMedia({
      id: 154587,
      title: { romaji: 'Sousou no Frieren', english: 'Frieren' },
      siteUrl: 'https://anilist.co/anime/154587',
      coverImage: { medium: 'https://s4.anilist.co/x.jpg' },
      episodes: 28,
      status: 'RELEASING',
      nextAiringEpisode: { episode: 8, airingAt: Math.floor(NOW / 1000) + 3600 },
    });
    expect(m).toEqual({
      anilistId: 154587,
      title: 'Frieren',
      siteUrl: 'https://anilist.co/anime/154587',
      coverImage: 'https://s4.anilist.co/x.jpg',
      episodesTotal: 28,
      status: 'RELEASING',
      nextEpisode: 8,
      nextAiringAt: NOW + 3600_000,
    });
  });

  it('prefers the english title and handles finished shows (no airing data)', () => {
    const m = mapMedia({ id: 1, title: { romaji: 'Cowboy Bebop' }, status: 'FINISHED' });
    expect(m.title).toBe('Cowboy Bebop');
    expect(m.nextEpisode).toBeNull();
    expect(m.nextAiringAt).toBeNull();
  });

  it('returns null for null input', () => {
    expect(mapMedia(null)).toBeNull();
  });
});

const animeItem = (over = {}) => ({
  id: 'a1',
  type: 'anime',
  title: 'Frieren',
  anilistId: 154587,
  archived: false,
  nextEpisode: 8,
  nextAiringAt: NOW + 30 * 60_000, // airs in 30 min
  notifyLeadMinutes: null, // → settings default
  ...over,
});

describe('notificationsToFire — anime lead window', () => {
  const settings = { notifications: { animeLeadMinutes: 10 } };

  it('fires when now is inside the lead window before airing', () => {
    const [entry] = notificationsToFire([animeItem({ nextAiringAt: NOW + 8 * 60_000 })], settings, NOW, UTC);
    expect(entry.key).toBe('anime:154587:8:10');
    expect(entry.title).toBe('Frieren');
    expect(entry.message).toBe('Episode 8 airs in 8m');
  });

  it('stays quiet before the lead window', () => {
    expect(notificationsToFire([animeItem({ nextAiringAt: NOW + 60 * 60_000 })], settings, NOW, UTC)).toHaveLength(0);
  });

  it('stays quiet once the episode has aired', () => {
    expect(notificationsToFire([animeItem({ nextAiringAt: NOW - 60_000 })], settings, NOW, UTC)).toHaveLength(0);
  });

  it('a per-item lead override wins over the global setting', () => {
    const [entry] = notificationsToFire(
      [animeItem({ nextAiringAt: NOW + 45 * 60_000, notifyLeadMinutes: 60 })],
      settings,
      NOW,
      UTC,
    );
    expect(entry.key).toBe('anime:154587:8:60');
  });

  it('never fires when the lead is zero/disabled', () => {
    expect(
      notificationsToFire([animeItem({ nextAiringAt: NOW + 60_000 })], { notifications: { animeLeadMinutes: 0 } }, NOW, UTC),
    ).toHaveLength(0);
  });

  it('keys include the episode number so the next episode can notify again', () => {
    const at = NOW + 5 * 60_000;
    const a = notificationsToFire([animeItem({ nextEpisode: 8, nextAiringAt: at })], settings, NOW, UTC);
    const b = notificationsToFire([animeItem({ nextEpisode: 9, nextAiringAt: at })], settings, NOW, UTC);
    expect(a[0].key).toBe('anime:154587:8:10');
    expect(b[0].key).toBe('anime:154587:9:10');
  });
});

describe('itemsDueToday — anime', () => {
  const settings = {};

  it('includes episodes airing today, sorted by time; excludes tomorrow and stale past', () => {
    const { sections, totalDue } = itemsDueToday(
      [
        animeItem({ id: 'later', nextAiringAt: Date.UTC(2026, 9, 24, 20) }),
        animeItem({ id: 'earlier', nextAiringAt: Date.UTC(2026, 9, 24, 1) }),
        animeItem({ id: 'tomorrow', nextAiringAt: Date.UTC(2026, 9, 25, 1) }),
        animeItem({ id: 'stale', nextAiringAt: Date.UTC(2026, 9, 23, 1) }), // refresh lapsed
        animeItem({ id: 'archived', nextAiringAt: Date.UTC(2026, 9, 24, 20), archived: true }),
      ],
      settings,
      NOW,
      UTC,
    );
    expect(sections.anime.map((e) => e.item.id)).toEqual(['earlier', 'later']);
    expect(sections.anime[0].airAt).toBe(Date.UTC(2026, 9, 24, 1));
    expect(totalDue).toBe(2);
  });
});

describe('relativeInLabel', () => {
  it('formats minutes / hours / days', () => {
    expect(relativeInLabel(NOW + 45 * 60_000, NOW)).toBe('in 45m');
    expect(relativeInLabel(NOW + 3 * 3600_000, NOW)).toBe('in 3h');
    expect(relativeInLabel(NOW + 3 * 3600_000 + 30 * 60_000, NOW)).toBe('in 3h 30m');
    expect(relativeInLabel(NOW + 2 * DAY, NOW)).toBe('in 2d');
    expect(relativeInLabel(NOW - 5, NOW)).toBe('now');
  });
});

describe('anime module dedup & partial errors', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('prevents duplicate active entries for the same anilistId and propagates partial batch errors', async () => {
    const areas = { local: new Map(), sync: new Map() };
    const area = (map) => ({
      async get(key) { return map.has(key) ? { [key]: structuredClone(map.get(key)) } : {}; },
      async set(obj) { for (const [k, v] of Object.entries(obj)) map.set(k, structuredClone(v)); },
    });
    vi.stubGlobal('chrome', {
      storage: { local: area(areas.local), sync: area(areas.sync), onChanged: { addListener() {} } },
    });
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      calls++;
      // Call 1: addAnime immediate schedule fetch (dup returns early without fetching).
      // Call 2: batch fails (404). Call 3: fallback succeeds for 101. Call 4: fallback 404 for 999.
      if (calls === 1) return { ok: true, status: 200, json: async () => ({ data: { Media: { id: 101, nextAiringEpisode: { episode: 2, airingAt: Math.floor(NOW / 1000) + 3600 } } } }) };
      if (calls === 2) return { ok: false, status: 404, json: async () => ({}) };
      if (calls === 3) return { ok: true, status: 200, json: async () => ({ data: { Media: { id: 101, nextAiringEpisode: { episode: 3, airingAt: Math.floor(NOW / 1000) + 7200 } } } }) };
      return { ok: false, status: 404, json: async () => ({}) };
    }));

    vi.resetModules();
    const store = await import('../src/storage/storage.js');
    const mod = await import('../src/modules/anime.js');
    await store.init();

    const first = await mod.addAnime({ anilistId: 101, title: 'Show A', siteUrl: 'https://anilist.co/anime/101' });
    const dup = await mod.addAnime({ anilistId: 101, title: 'Show A', siteUrl: 'https://anilist.co/anime/101' });
    expect(dup.id).toBe(first.id);
    expect(store.getSnapshot().items.filter((i) => i.type === 'anime')).toHaveLength(1);

    await store.addItem({
      id: 'bad-anime', type: 'anime', title: 'Deleted Show', anilistId: 999, archived: false,
      nextEpisode: null, nextAiringAt: null, lastRefreshedAt: null, notifyLeadMinutes: null,
    });
    const res = await mod.refreshAiringSchedules(NOW);
    expect(res.ok).toBe(false);
    expect(res.updated).toBe(1);
    expect(res.error).toBe('HTTP 404');
  });
});
