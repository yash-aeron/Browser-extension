import * as store from '../../storage/storage.js';
import * as problems from '../../modules/problems.js';
import * as anime from '../../modules/anime.js';
import * as contests from '../../modules/contests.js';
import * as tasks from '../../modules/tasks.js';
import * as habits from '../../modules/habits.js';
import { wallTimeToEpoch, systemTz } from '../../core/time.js';
import { relativeInLabel } from '../../core/time.js';
import { el } from '../shared/dom.js';

const msg = document.getElementById('msg');
function setMsg(text, kind = '') {
  msg.textContent = text;
  msg.className = `msg ${kind}`;
}

// ---- type tabs ----
const tabs = document.querySelectorAll('.type-tab');
const forms = {
  problem: document.getElementById('form-problem'),
  anime: document.getElementById('form-anime'),
  contest: document.getElementById('form-contest'),
  task: document.getElementById('form-task'),
  habit: document.getElementById('form-habit'),
};
tabs.forEach((tab) =>
  tab.addEventListener('click', () => {
    tabs.forEach((t) => t.classList.toggle('active', t === tab));
    for (const [name, form] of Object.entries(forms)) form.hidden = name !== tab.dataset.form;
    setMsg('');
  }),
);

// ---- problem form ----
const titleInput = document.getElementById('title');
const urlInput = document.getElementById('url');
const platformSelect = document.getElementById('platform');
const difficultySelect = document.getElementById('difficulty');
const firstDueSelect = document.getElementById('firstDue');
const ladderInput = document.getElementById('ladder');
const notesInput = document.getElementById('notes');

let platformTouched = false;
platformSelect.addEventListener('change', () => (platformTouched = true));

// Auto-detect the platform from the URL until the user picks one manually.
urlInput.addEventListener('input', () => {
  if (platformTouched) return;
  const detected = problems.detectPlatform(urlInput.value);
  if (detected !== 'other') platformSelect.value = detected;
});

// Prefill from query params (context menu: "Add this page as a practice problem").
{
  const params = new URLSearchParams(location.search);
  const title = params.get('title');
  const url = params.get('url');
  const notes = params.get('notes');
  if (title) titleInput.value = title;
  if (url) {
    urlInput.value = url;
    const detected = problems.detectPlatform(url);
    if (detected !== 'other') {
      platformSelect.value = detected;
      platformTouched = true;
    }
  }
  if (notes) notesInput.value = notes;
  if (title || url) {
    setMsg('Pre-filled from the page — adjust and add.');
    showTab('problem');
  }
}

function showTab(name) {
  const tab = [...tabs].find((t) => t.dataset.form === name);
  if (tab) tab.click();
}

forms.problem.addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = titleInput.value.trim();
  if (!title) {
    setMsg('Title is required.', 'err');
    titleInput.focus();
    return;
  }

  const ladderText = ladderInput.value.trim();
  const ladder = problems.parseLadderInput(ladderText);
  if (ladderText && !ladder) {
    setMsg('Ladder must be positive day counts, e.g. "1, 3, 7".', 'err');
    ladderInput.focus();
    return;
  }

  try {
    await store.init();
    await problems.addProblem({
      title,
      url: urlInput.value.trim(),
      platform: platformSelect.value,
      difficulty: difficultySelect.value,
      notes: notesInput.value,
      ladder,
      firstDueInDays: Number(firstDueSelect.value),
    });
    const days = Number(firstDueSelect.value);
    setMsg(days === 0 ? 'Added ✓ — due today' : `Added ✓ — first review in ${days} day${days > 1 ? 's' : ''}`, 'ok');
    forms.problem.reset();
    platformTouched = false;
    titleInput.focus();
  } catch (err) {
    setMsg(`Failed to save: ${err.message}`, 'err');
  }
});

// ---- anime form ----
const animeSearchInput = document.getElementById('animeSearch');
const animeResults = document.getElementById('animeResults');
let lastResults = []; // cached search results so rows can re-render after add/remove

function watchlistIds() {
  return new Set(
    store
      .getSnapshot()
      .items.filter((i) => i.type === 'anime' && !i.archived && Number.isFinite(i.anilistId))
      .map((i) => i.anilistId),
  );
}

function renderAnimeResults(results) {
  if (!results.length) {
    animeResults.replaceChildren(el('p', { class: 'muted', text: 'No results.' }));
    return;
  }
  const added = watchlistIds();
  animeResults.replaceChildren(
    ...results.map((r) =>
      el(
        'div',
        { class: 'result' },
        r.coverImage ? el('img', { src: r.coverImage, alt: '' }) : null,
        el(
          'div',
          { class: 'info' },
          el('div', { class: 'name', text: r.title }),
          el('div', {
            class: 'air',
            text: r.nextAiringAt
              ? `EP ${r.nextEpisode} ${relativeInLabel(r.nextAiringAt, Date.now())}`
              : r.status === 'FINISHED'
                ? 'finished airing'
                : 'not yet scheduled',
          }),
        ),
        added.has(r.anilistId)
          ? el('button', {
              class: 'btn',
              type: 'button',
              text: '✓ In watchlist — remove?',
              title: 'Click to remove from your watchlist',
              onclick: (ev) => toggleAnime(r, ev.target),
            })
          : el('button', {
              class: 'btn btn-primary',
              type: 'button',
              text: '+ Watchlist',
              onclick: (ev) => toggleAnime(r, ev.target),
            }),
      ),
    ),
  );
}

async function toggleAnime(mapped, button) {
  try {
    const added = watchlistIds().has(mapped.anilistId);
    if (added) {
      const item = store
        .getSnapshot()
        .items.find((i) => i.type === 'anime' && i.anilistId === mapped.anilistId);
      await anime.removeAnime(item.id);
      setMsg(`Removed "${mapped.title}" from your watchlist.`, 'ok');
      button.textContent = '+ Watchlist';
      button.className = 'btn btn-primary';
      button.title = '';
    } else {
      button.disabled = true;
      button.textContent = 'Adding…';
      await anime.addAnime(mapped);
      setMsg(`Added "${mapped.title}" to your watchlist ✓`, 'ok');
      button.disabled = false;
      button.textContent = '✓ In watchlist — remove?';
      button.title = 'Click to remove from your watchlist';
      button.className = 'btn';
      // lead times etc. are configurable in Options
      document.getElementById('animeOpenOptions').hidden = false;
    }
    renderAnimeResults(lastResults);
  } catch (err) {
    button.disabled = false;
    setMsg(`Failed: ${err.message}`, 'err');
  }
}

document.getElementById('animeOpenOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());

async function runAnimeSearch() {
  const term = animeSearchInput.value.trim();
  if (!term) return;
  setMsg('Searching AniList…');
  animeResults.replaceChildren(el('p', { class: 'muted', text: 'Searching…' }));
  try {
    await store.init();
    const res = await anime.searchAnime(term);
    if (!res.ok) {
      setMsg(`AniList search failed: ${res.error}`, 'err');
      animeResults.replaceChildren(el('p', { class: 'muted', text: 'Search failed — check your connection and try again.' }));
      return;
    }
    lastResults = res.results;
    setMsg(res.results.length ? `${res.results.length} results` : 'No results.', res.results.length ? 'ok' : '');
    renderAnimeResults(res.results);
  } catch (err) {
    setMsg(`Search failed: ${err.message}`, 'err');
  }
}

document.getElementById('animeSearchBtn').addEventListener('click', runAnimeSearch);
animeSearchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    runAnimeSearch();
  }
});

// ---- contest (manual) form ----
forms.contest.addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = document.getElementById('cTitle').value.trim();
  const startRaw = document.getElementById('cStart').value;
  if (!title || !startRaw) {
    setMsg('Title and start time are required.', 'err');
    return;
  }
  const startAt = new Date(startRaw).getTime(); // datetime-local parses as local time
  if (!Number.isFinite(startAt)) {
    setMsg('Could not parse the start time.', 'err');
    return;
  }
  try {
    await store.init();
    await contests.addManualContest({
      title,
      url: document.getElementById('cUrl').value.trim(),
      startAt,
      durationHours: Number(document.getElementById('cDuration').value) || 2,
    });
    setMsg(`Added "${title}" ✓ — starred, reminders on`, 'ok');
    forms.contest.reset();
  } catch (err) {
    setMsg(`Failed to save: ${err.message}`, 'err');
  }
});

// ---- task form ----
const tWhen = document.getElementById('tWhen');
const tDate = document.getElementById('tDate');
// Keep the two mutually exclusive: typing in one clears the other.
tWhen.addEventListener('input', () => (tDate.value = ''));
tDate.addEventListener('input', () => (tWhen.value = ''));

forms.task.addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = document.getElementById('tTitle').value.trim();
  if (!title) {
    setMsg('Title is required.', 'err');
    return;
  }

  let dueAt = null;
  let hasTime = true;
  if (tWhen.value) {
    dueAt = new Date(tWhen.value).getTime(); // datetime-local parses as local time
  } else if (tDate.value) {
    const [y, m, d] = tDate.value.split('-').map(Number);
    if (y && m && d) {
      dueAt = wallTimeToEpoch(y, m, d, 0, 0, systemTz()); // local midnight of the due day
      hasTime = false;
    }
  }
  if (!Number.isFinite(dueAt)) {
    setMsg('Pick a time or an all-day date.', 'err');
    return;
  }

  try {
    await store.init();
    await tasks.addTask({ title, dueAt, hasTime, notes: document.getElementById('tNotes').value });
    setMsg(`Added "${title}" ✓`, 'ok');
    forms.task.reset();
  } catch (err) {
    setMsg(`Failed to save: ${err.message}`, 'err');
  }
});

// ---- habit form ----
const hKind = document.getElementById('hKind');
const hDaysBox = document.getElementById('hDaysBox');
const hIntervalBox = document.getElementById('hIntervalBox');
hKind.addEventListener('change', () => {
  hDaysBox.hidden = hKind.value !== 'weekly';
  hIntervalBox.hidden = hKind.value !== 'interval';
});

forms.habit.addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = document.getElementById('hTitle').value.trim();
  if (!title) {
    setMsg('Title is required.', 'err');
    return;
  }

  let schedule = { kind: 'daily' };
  if (hKind.value === 'weekly') {
    const days = [...document.querySelectorAll('#hDays input:checked')].map((c) => Number(c.value));
    if (!days.length) {
      setMsg('Pick at least one day.', 'err');
      return;
    }
    schedule = { kind: 'weekly', days };
  } else if (hKind.value === 'interval') {
    const everyDays = Math.floor(Number(document.getElementById('hInterval').value));
    if (!Number.isFinite(everyDays) || everyDays < 1) {
      setMsg('Interval must be at least 1 day.', 'err');
      return;
    }
    schedule = { kind: 'interval', everyDays };
  }

  try {
    await store.init();
    await habits.addHabit({ title, schedule, notes: document.getElementById('hNotes').value });
    setMsg(`Added "${title}" ✓`, 'ok');
    forms.habit.reset();
  } catch (err) {
    setMsg(`Failed to save: ${err.message}`, 'err');
  }
});
