// Shared theme helper: applies 'system' | 'light' | 'dark' to <html>.

import { THEMES } from '../../core/schema.js';

export function applyTheme(theme = 'system') {
  const root = document.documentElement;
  if (theme === 'light' || theme === 'dark') {
    root.dataset.theme = theme;
  } else {
    delete root.dataset.theme;
  }
}

export function cycleTheme(current = 'system') {
  const idx = THEMES.indexOf(current);
  return THEMES[(idx + 1) % THEMES.length];
}

export function themeLabel(theme = 'system') {
  if (theme === 'light') return 'Light';
  if (theme === 'dark') return 'Dark';
  return 'System';
}

export function themeIconName(theme = 'system') {
  if (theme === 'light') return 'sun';
  if (theme === 'dark') return 'moon';
  return 'monitor';
}
