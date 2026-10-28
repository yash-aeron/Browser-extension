import * as store from '../../storage/storage.js';
import { buildDigest } from '../../core/digest.js';
import { systemTz, localDateKey } from '../../core/time.js';
import { renderDigestInto } from '../shared/digest-view.js';

const view = document.getElementById('view');

async function render() {
  const snap = store.getSnapshot();
  const digest = buildDigest(snap.items, snap.settings, Date.now(), systemTz());
  document.getElementById('heading').textContent = `Daily digest — ${digest.dateKey}`;
  renderDigestInto(view, digest);
}

try {
  await store.init();
  await render();
  // Keep it honest while the tab sits open.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) store.refresh().then(render).catch(() => {});
  });
  setInterval(() => void store.refresh().then(render).catch(() => {}), 60_000);
} catch (err) {
  view.replaceChildren(document.createTextNode(`Failed to load digest: ${err.message}`));
}
