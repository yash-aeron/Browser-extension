// Inline SVG icon set (stroke = currentColor) so every view can tint icons
// with the per-type accent. Each icon is a 16×16 viewBox string.

const wrap = (inner) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

export const icons = {
  problem: wrap(
    '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8M12 18v3"/><path d="M7 9l3 3-3 3M12 15h5"/>',
  ),
  anime: wrap(
    '<rect x="2" y="4" width="20" height="14" rx="3"/><path d="M9 8.5l6 3.5-6 3.5z" fill="currentColor" stroke="none"/><path d="M6 21h12"/>',
  ),
  contest: wrap(
    '<path d="M7 4h10v6a5 5 0 0 1-10 0z"/><path d="M7 6H4a3 3 0 0 0 3 5M17 6h3a3 3 0 0 1-3 5"/><path d="M12 15v3M8 21h8M9 18h6"/>',
  ),
  habit: wrap(
    '<path d="M12 3c1 3-3 4.5-3 8a3.5 3.5 0 0 0 7 0c0-2-1-3-1-3s3 1.5 3 5a6 6 0 0 1-12 0c0-5 5-6 6-10z"/>',
  ),
  task: wrap(
    '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  ),
  digest: wrap(
    '<path d="M12 3v2M5.6 5.6l1.4 1.4M3 12h2M19 12h2M17 7l1.4-1.4"/><path d="M6 15a6 6 0 0 1 12 0"/><path d="M3 19h18"/>',
  ),
  bell: wrap(
    '<path d="M18 9a6 6 0 1 0-12 0c0 6-2 7-2 7h16s-2-1-2-7"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/>',
  ),
  plus: wrap('<path d="M12 5v14M5 12h14"/>'),
  gear: wrap(
    '<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.09a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.09a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1z"/>',
  ),
  star: wrap('<path d="M12 3l2.7 5.7 6.3.8-4.6 4.3 1.2 6.2-5.6-3.1-5.6 3.1 1.2-6.2L3 9.5l6.3-.8z"/>'),
  clock: wrap('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>'),
};

/** A span with an inline svg — sized via CSS (.icon). */
export function icon(name, cls = 'icon') {
  const span = document.createElement('span');
  span.className = cls;
  span.innerHTML = icons[name] || '';
  return span;
}
