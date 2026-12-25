// Adds the same icon set to every Light / Dark / System control, whether it
// lives on the landing menu or in the Studio menu. Buttons are decorated in
// place; re-running updates only the icon node, never the parent controls.

import type { ThemePreference } from './theme';

const ICONS: Record<ThemePreference, string> = {
  light: `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>`,
  dark: `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </svg>`,
  system: `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </svg>`,
};

function isMode(value: string | undefined): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function decorateThemeModeIcons(root: ParentNode = document): void {
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-theme-mode]')) {
    const mode = button.dataset.themeMode;
    if (!isMode(mode)) continue;

    let icon = button.querySelector<HTMLElement>('.themeModeIcon');
    if (!icon) {
      icon = document.createElement('span');
      icon.className = 'themeModeIcon';
      icon.setAttribute('aria-hidden', 'true');
      button.prepend(icon);
    }
    if (icon.dataset.mode !== mode) {
      icon.dataset.mode = mode;
      icon.innerHTML = ICONS[mode].trim();
    }
  }
}
