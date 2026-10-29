// Dev-only: regenerate preview/*.html from the real pages in src/ui/*,
// rewriting asset paths for the preview directory and injecting the
// chrome-stub. Run after editing any page markup: node tools/build-previews.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const PAGES = [
  ['src/ui/popup/popup.html', 'preview/popup-preview.html'],
  ['src/ui/quickadd/quickadd.html', 'preview/quickadd-preview.html'],
  ['src/ui/options/options.html', 'preview/options-preview.html'],
  ['src/ui/digest/digest.html', 'preview/digest-preview.html'],
];

const STUB = '<script src="chrome-stub.js"></script>';

for (const [src, dest] of PAGES) {
  let html = readFileSync(join(ROOT, src), 'utf8');
  // cross-page assets first (shared modules + digest stylesheet)
  html = html.replaceAll('../shared/', '../src/ui/shared/').replaceAll('../digest/', '../src/ui/digest/');
  // then rewrite page-local asset URLs (skip absolute/already-relative ones)
  const dir = src.split('/')[2];
  html = html.replace(/(href|src)="(?!https?:|\/\/|\.\.\/|\/|#)([^"]+)"/g, `$1="../src/ui/${dir}/$2"`);
  // inject stub right after <body> so it runs before the module scripts
  html = html.replace('<body>', '<body>\n  ' + STUB);
  writeFileSync(join(ROOT, dest), html);
  console.log('preview written:', dest);
}
