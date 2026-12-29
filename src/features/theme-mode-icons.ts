// Adds the same icon set to every Light / Dark / System control, whether it
// lives on the landing menu or in the Studio menu. Buttons are decorated in
// place; re-running updates only the icon node, never the parent controls.

import type { ThemePreference } from './theme';

const ICONS: Record<ThemePreference, string> = {
  light: `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-sun" /></svg>`,
  dark: `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-moon" /></svg>`,
  system: `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-monitor" /></svg>`,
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
