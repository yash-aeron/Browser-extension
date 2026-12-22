import * as store from '../../storage/storage.js';
import { buildDigest } from '../../core/digest.js';
import { systemTz } from '../../core/time.js';
import { renderDigestInto } from '../shared/digest-view.js';
import { applyTheme } from '../shared/theme.js';

const view = document.getElementById('view');
const longDateFmt = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

document.getElementById('openAdd').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('src/ui/quickadd/quickadd.html') });
});
document.getElementById('openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());

function render() {
  const snap = store.getSnapshot();
  applyTheme(snap.settings.theme);
  const now = Date.now();
  const digest = buildDigest(snap.items, snap.settings, now, systemTz());
  document.getElementById('heading').textContent = 'Daily digest';
  document.getElementById('subhead').textContent = longDateFmt.format(now);
  renderDigestInto(view, digest);
}

try {
  await store.init();
  render();
  store.subscribe(() => render());
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) store.refresh().then(render).catch(() => {});
  });
  setInterval(() => void store.refresh().then(render).catch(() => {}), 60_000);
} catch (err) {
  view.replaceChildren(document.createTextNode(`Failed to load digest: ${err.message}`));
}
