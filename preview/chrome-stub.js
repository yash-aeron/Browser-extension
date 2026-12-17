// Dev-only demo data + chrome.* stub for the preview pages. Installed BEFORE
// the module scripts run, so the real extension code renders unmodified.
(function () {
  const MIN = 60_000;
  const HOUR = 3_600_000;
  const DAY = 86_400_000;
  const now = Date.now();

  const sod = new Date();
  sod.setHours(0, 0, 0, 0);
  const sodMs = sod.getTime();
  const pad = (n) => String(n).padStart(2, '0');
  const keyOf = (ms) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const todayKey = keyOf(now);
  const contestToday = sodMs + 18 * HOUR > now ? sodMs + 18 * HOUR : sodMs + 42 * HOUR;

  const items = [
    {
      id: 'demo-p1', type: 'problem', title: 'Two Sum', archived: false,
      createdAt: now - 3 * DAY, updatedAt: now - DAY, url: 'https://leetcode.com/problems/two-sum/',
      platform: 'leetcode', difficulty: 'medium', notes: 'Hash map, one pass.',
      ladder: null, stage: 1, dueAt: now + 2 * HOUR, lastReviewedAt: now - DAY, reviewCount: 2, snoozedUntil: null,
    },
    {
      id: 'demo-p2', type: 'problem', title: 'Binary search on answer', archived: false,
      createdAt: now - 5 * DAY, updatedAt: now - 2 * DAY, url: 'https://codeforces.com/problemset/problem/1900/C2',
      platform: 'codeforces', difficulty: 'hard', notes: '',
      ladder: [1, 2, 4, 8, 16], stage: 0, dueAt: now - 26 * HOUR, lastReviewedAt: null, reviewCount: 0, snoozedUntil: null,
    },
    {
      id: 'demo-p3', type: 'problem', title: 'LRU cache design', archived: false,
      createdAt: now - 20 * DAY, updatedAt: now - 4 * DAY, url: 'https://leetcode.com/problems/lru-cache/',
      platform: 'leetcode', difficulty: 'medium', notes: '',
      ladder: null, stage: 3, dueAt: now + 3 * DAY, lastReviewedAt: now - 4 * DAY, reviewCount: 6, snoozedUntil: null,
    },
    {
      id: 'demo-a1', type: 'anime', title: 'Frieren: Beyond Journey\u2019s End', archived: false,
      createdAt: now - 30 * DAY, updatedAt: now - 30 * MIN, anilistId: 154587,
      siteUrl: 'https://anilist.co/anime/154587', coverImage: null,
      nextEpisode: 28, nextAiringAt: now + 40 * MIN, lastRefreshedAt: now - 30 * MIN, notifyLeadMinutes: null,
    },
    {
      id: 'demo-a2', type: 'anime', title: 'One Piece', archived: false,
      createdAt: now - 200 * DAY, updatedAt: now - 30 * MIN, anilistId: 21,
      siteUrl: 'https://anilist.co/anime/21', coverImage: null,
      nextEpisode: 1128, nextAiringAt: sodMs + 21 * HOUR + 30 * MIN, lastRefreshedAt: now - 30 * MIN, notifyLeadMinutes: null,
    },
    {
      id: 'demo-c1', type: 'contest', title: 'Codeforces Round 1005 (Div. 2)', archived: false,
      createdAt: now - 2 * DAY, updatedAt: now - 2 * HOUR, platform: 'codeforces', externalId: '2105',
      url: 'https://codeforces.com/contests/2105', startAt: contestToday, durationSeconds: 8100, starred: true,
    },
    {
      id: 'demo-c2', type: 'contest', title: 'Weekly Contest 481', archived: false,
      createdAt: now - 2 * DAY, updatedAt: now - 2 * HOUR, platform: 'leetcode', externalId: 'weekly-contest-481',
      url: 'https://leetcode.com/contest/weekly-contest-481/', startAt: sodMs + DAY + 14 * HOUR + 30 * MIN,
      durationSeconds: 5400, starred: false,
    },
    {
      id: 'demo-h1', type: 'habit', title: 'Read 20 pages', archived: false,
      createdAt: now - 12 * DAY, updatedAt: now - DAY, notes: '',
      schedule: { kind: 'daily' }, streak: 5, bestStreak: 9, lastDoneDate: keyOf(now - DAY),
    },
    {
      id: 'demo-h2', type: 'habit', title: 'Morning stretch', archived: false,
      createdAt: now - 40 * DAY, updatedAt: now - 3 * HOUR, notes: '',
      schedule: { kind: 'weekly', days: [1, 3, 5, 6] }, streak: 3, bestStreak: 11, lastDoneDate: null,
    },
    {
      id: 'demo-t1', type: 'task', title: 'Submit expense report', archived: false,
      createdAt: now - 4 * DAY, updatedAt: now - 4 * DAY, notes: 'Scan receipts first',
      dueAt: now + 90 * MIN, hasTime: true, done: false, doneAt: null, snoozedUntil: null,
    },
    {
      id: 'demo-t2', type: 'task', title: 'Water the plants', archived: false,
      createdAt: now - 6 * DAY, updatedAt: now - 6 * DAY, notes: '',
      dueAt: now - 20 * HOUR, hasTime: true, done: false, doneAt: null, snoozedUntil: null,
    },
  ];

  const settings = {
    schemaVersion: 1,
    globalLadder: [1, 3, 7, 14, 30],
    platforms: { codeforces: true, leetcode: true },
    notifications: { animeLeadMinutes: 10, contestLeadMinutes: [1440, 30], remindAllContests: false },
    digest: {
      enabled: true, time: '08:00',
      sections: { problems: true, anime: true, contests: true, habits: true, tasks: true },
      evening: { enabled: false, time: '20:00' },
    },
  };

  // Persist across page navigations within this tab (sessionStorage), so
  // adds/edits survive moving between preview pages — like the real extension.
  const STORE_KEY = 'remindr-preview-storage-v1';
  let saved = null;
  try {
    saved = JSON.parse(sessionStorage.getItem(STORE_KEY) || 'null');
  } catch {}

  const areas = {
    local: new Map(Object.entries(saved?.local || {})),
    sync: new Map(Object.entries(saved?.sync || {})),
  };
  if (!saved) {
    areas.local.set('remindr.items', items);
    areas.local.set(
      'remindr.state',
      { fired: {}, lastDigestDate: todayKey, lastEveningDigestDate: null },
    );
    areas.local.set('remindr.cache', {
      anilist: { fetchedAt: now - 30 * MIN, ok: true, error: null },
      codeforces: { fetchedAt: now - 2 * HOUR, ok: true, error: null },
      leetcode: { fetchedAt: now - 2 * HOUR, ok: true, error: null },
    });
    areas.sync.set('remindr.settings', settings);
  }

  function persist() {
    try {
      sessionStorage.setItem(
        STORE_KEY,
        JSON.stringify({ local: Object.fromEntries(areas.local), sync: Object.fromEntries(areas.sync) }),
      );
    } catch {}
  }

  const area = (map) => ({
    async get(key) {
      return map.has(key) ? { [key]: structuredClone(map.get(key)) } : {};
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) map.set(k, structuredClone(v));
      persist();
    },
  });

  window.chrome = {
    storage: { local: area(areas.local), sync: area(areas.sync), onChanged: { addListener() {} } },
    runtime: {
      getURL: (p) => '../' + p,
      openOptionsPage() {
        window.location.assign('options-preview.html');
      },
      lastError: null,
    },
    tabs: { create(o) { window.open(o.url, '_blank'); }, get: async () => ({}) },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
    alarms: { getAll: async () => [], create() {} },
    contextMenus: { create() {} },
    notifications: { create(o, cb) { cb && cb(); }, clear(o, cb) { cb && cb(); } },
  };

  // Preview-only: route the three API hosts through the dev server proxy,
  // since browsers may block cross-origin requests outside the extension
  // sandbox. The real extension fetches directly (host_permissions).
  const nativeFetch = window.fetch.bind(window);
  const PROXIED = {
    'https://graphql.anilist.co': 'http://127.0.0.1:8123/proxy/anilist',
    'https://codeforces.com': 'http://127.0.0.1:8123/proxy/codeforces',
    'https://leetcode.com': 'http://127.0.0.1:8123/proxy/leetcode',
    'https://practiceapi.geeksforgeeks.org': 'http://127.0.0.1:8123/proxy/gfg',
  };
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input?.url || '';
    for (const [host, proxy] of Object.entries(PROXIED)) {
      if (url.startsWith(host + '/')) {
        return nativeFetch(url.replace(host, proxy), init);
      }
    }
    return nativeFetch(input, init);
  };
})();
