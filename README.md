# Remindr

A personal reminder hub as a Chrome extension (Manifest V3, plain HTML/CSS/JS,
no framework, **no build step**). Everything runs straight from source.

Reminder types — all stored as one generic model with a `type` field:

- **Practice problems** — spaced repetition with an editable interval ladder
  (Reviewed advances a rung, Struggled steps back, Easy skips one)
- **Auto-import of solved problems** — enter your LeetCode / Codeforces /
  GeeksforGeeks usernames in Options; every 30 min accepted solves are added
  to the ladder automatically, and re-solving a problem that is due counts
  as a review. The first sync imports recent history (≤ 50 per platform),
  first reviews spread 5/day
- **Anime airing** — AniList watchlist, next episode in your local timezone,
  notification at a configurable lead time
- **Coding contests** — Codeforces (official API) + LeetCode (unofficial,
  best-effort) synced every 6 h, starred-contest reminders at 1 day and
  30 minutes, manual-add fallback for anything else
- **Habits** — daily / weekly (pick days) / custom interval, with streaks
- **Tasks & deadlines** — one-off, with escalating due-soon / overdue states
- **Daily digest** — morning notification + view summarizing the day, with a
  tomorrow preview, an overdue section, and an optional evening preview

## Screenshots

| Today Popup | Daily Digest |
| --- | --- |
| ![Remindr popup view](docs/screenshots/popup.png) | ![Remindr daily digest view](docs/screenshots/digest.png) |

![Remindr options page](docs/screenshots/options.png)

## Setup (load unpacked)

1. Open `chrome://extensions`.
2. Toggle **Developer mode** (top right).
3. Click **Load unpacked** and select this folder (`Browser-extension`).
4. Pin "Remindr" from the puzzle-piece menu so the badge is visible.

After editing files, hit ↻ on the extension card (and reopen the popup).

## Development

```bash
npm install   # once — pulls Vitest (dev-only; the extension never needs it)
npm test      # run the unit tests (pure core modules, storage module)
npm run icons # regenerate icons/ (dev-only, needs Node)
node tools/api-smoke.mjs   # live smoke test of the AniList/Codeforces/LeetCode/GfG adapters
                           # (SMOKE_CF_USER / SMOKE_LC_USER / SMOKE_GFG_USER pick the handles)
```

### Preview outside Chrome (dev-only)

The `preview/` pages run the real UI in a normal browser against a stubbed
`chrome.storage` seeded with demo data — handy for styling and quick checks:

```bash
node tools/preview-server.mjs   # → http://127.0.0.1:8123/preview/
```

`/preview/popup-preview.html`, `quickadd-preview.html`, `options-preview.html`,
`digest-preview.html`. The preview server also proxies the three API hosts
(`/proxy/…`) because browsers may block cross-origin calls outside the
extension sandbox — the real extension needs no proxy (host permissions).

## Architecture

```
src/
├─ core/            ★ PURE modules — no chrome.*, no DOM. 100% unit-tested.
│  ├─ schema.js     item factories + validation + settings defaults
│  ├─ time.js       DST-correct wall-clock math, local date keys
│  ├─ spaced-repetition.js  ladder math (reviewed/struggled/easy)
│  ├─ due.js        "what is due today / on day X", task states
│  ├─ habits.js     schedule + streak math
│  ├─ notify.js     "which notifications should fire right now"
│  ├─ auto-import.js  solved-problem import planner (add / review / cursor)
│  └─ digest.js     digest builder (summary, sections, tomorrow, overdue)
├─ storage/storage.js   the ONLY module that touches chrome.storage
├─ api/             HTTP adapters (AniList, Codeforces, LeetCode, GfG) + fetch helper
├─ modules/         per-type behavior: pure core ⇄ storage ⇄ api
├─ background/      service worker, alarms, notification glue
└─ ui/              popup (Today/Digest), quick-add, digest page, options
```

Design principles:

- **Deep pure core.** All scheduling decisions ("what fires now?", "what's due
  today?") are pure functions taking `(items, settings, now, timezone)`. The
  service worker, popup, digest page and options page are thin adapters over
  the same functions, so they can never disagree.
- **One storage seam.** `storage.js` is the only reader/writer of
  `chrome.storage`; everything else works on a snapshot and mutates through a
  serialized read-modify-write (`mutate(recipe)`). Settings live in
  `chrome.storage.sync` (small, roams); items + scheduler state + cache
  metadata live in `chrome.storage.local`.
- **Ephemeral-worker-proof.** Alarms are re-registered idempotently on
  startup/install; no in-memory state is ever trusted. Notification dedup uses
  a `state.fired` ledger persisted in storage — the same day's digest can never
  send twice, and a digest missed while Chrome was closed fires on the first
  tick after startup.
- **Timezones.** Instants are stored as epoch-ms UTC; calendar math (streaks,
  digests, "today") uses LOCAL date keys computed via `Intl` with explicit
  IANA zones, so DST transitions are handled (and tested).
- **Graceful APIs.** One dead source never breaks a module: fetch failures
  degrade to stale data plus a "last updated / ⚠ error" label
  (`remindr.cache.<source>`), and contest/anime data is materialized into
  items so views and notifications keep working offline.

### Storage schema (v1)

`remindr.settings` (sync): global ladder, platform toggles, notification
settings (anime lead, contest leads, remind-all), digest settings (enabled,
time, sections, evening preview), `autoImport` usernames
(`{leetcode, codeforces, gfg}`, `''` = off).

`remindr.items` (local): one array of items sharing the base
`{ id, type, title, createdAt, updatedAt, archived }`, discriminated by
`type`:

| type | extra fields |
|---|---|
| `problem` | url, platform, difficulty, notes, ladder (null → global), stage, dueAt, lastReviewedAt, reviewCount, snoozedUntil |
| `anime` | anilistId, siteUrl, coverImage, nextEpisode, nextAiringAt, lastRefreshedAt, notifyLeadMinutes (null → global) |
| `contest` | platform, externalId, url, startAt, durationSeconds, starred |
| `habit` | notes, schedule `{kind:'daily'} \| {kind:'weekly',days:[0-6]} \| {kind:'interval',everyDays}`, streak, bestStreak, lastDoneDate (local date key) |
| `task` | notes, dueAt, hasTime (false → all-day, runs to end of day), done, doneAt, snoozedUntil |

`remindr.state` (local): `fired` ledger (notification dedup keys),
`lastDigestDate`, `lastEveningDigestDate`, `solvedSync`
(`{<platform>: {handle, cursor}}` — newest solve already imported; a changed
handle restarts with a history import).

`remindr.cache` (local): per-source `{ fetchedAt, ok, error }` (including
`leetcodeSolved`, `codeforcesSolved`, `gfgSolved`) for freshness labels — responses themselves are not cached, they are merged into items.

## How to add a new reminder type

The generic model means no schema surgery. For a hypothetical `book` type:

1. **Factory + validation** — add a `createBook(input)` in
   `src/core/schema.js` (reuse `base(now)`) and a `case 'book':` in
   `validateItem`. Add `'book'` to `ITEM_TYPES`.
2. **Due logic** — in `src/core/due.js`'s `collectSections`, decide when a
   book appears in Today, and what flags the view needs
   (e.g. `sections.books.push({ item, pagesLeft })`). Add the bucket to
   `sections` and to the badge sum.
3. **Notifications** — in `src/core/notify.js`, push an entry
   `{ key: 'book:<id>:<qualifier>', itemId, type, title, message }` when it
   should fire. The key must be stable across ticks (dedup) but change when
   re-notifying (include a date key or counter). Always set `itemId` and
   `type`: the notification id (`notificationId()`) carries them, so click
   handling never has to parse the key. Pick buttons in
   `background/notifications.js` `buttonsFor()` and wire their action in
   `handleNotificationClick`.
4. **Digest** — add a row to `SECTION_META` in `src/core/digest.js`
   (`['books', 'book', 'books']`) and one to the section labels in the
   digest renderer.
5. **UI** — a card renderer in `popup.js` (register it in `SECTION_LABELS`),
   a form tab in `src/ui/quickadd/`, and — if it needs API sync — an adapter
   in `src/api/` plus a refresh call in `background/scheduler.js`
   (`handleRefresh` / `refreshStaleSources`).
6. **Tests** — cover the pure pieces (due entries, notification keys, digest
   counts) in `tests/`.

Nothing else changes: storage, alarms, the badge, and the digest pick the new
type up automatically because everything reads the same items array.

## Permissions (and why each exists)

| Permission | Why |
|---|---|
| `storage` | items (`local`), settings (`sync`), scheduler state, cache metadata |
| `alarms` | the 1-minute tick, 6-hour API refreshes, 30-minute solved-problem sync |
| `notifications` | reminders with Done / Snooze buttons, digest notification |
| `contextMenus` | "Add this page as a practice problem" right-click item |
| `activeTab` | read the current tab's title+URL when that menu item is clicked (granted by the click itself — no `tabs` permission) |
| host: `graphql.anilist.co`, `codeforces.com`, `leetcode.com`, `practiceapi.geeksforgeeks.org` | exactly the APIs fetched; nothing else |

No scripting, no browsing history, no remote code — all logic is local.

## Known limitations

- Solved-problem auto-import reads PUBLIC profile data by username — no
  login, no cookies. LeetCode only exposes the last 20 accepted solves, so
  more than 20 solves between two syncs (30 min) can be missed. LeetCode and
  GfG endpoints are unofficial and may break; the options page shows the
  error per platform. GfG times are assumed to be IST, and GfG reports one
  time per problem, so re-solving an old GfG problem may not register as a
  review. Problems from other sites still use + Add or the right-click menu.
- LeetCode contest sync is unofficial and best-effort; if it breaks, manual
  contest add still works and the UI shows the sync error.
- Two contexts mutating items within the same few milliseconds could
  last-write-win (single-user extension; storage change events keep contexts
  otherwise coherent).
- Snooze duration is fixed at 1 hour (per the notification button); longer
  snoozes via a future options setting.
