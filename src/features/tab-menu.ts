// Shared controller for the Studio tab action menus (Photo, Library,
// Automation). The button and menu stay in the DOM across tab changes; only
// `hidden` and ARIA state change, so switching tabs never remounts the frame.

export interface TabMenuOptions {
  wrap?: HTMLElement | null;
  button: HTMLButtonElement | null;
  menu: HTMLElement | null;
  onOpen?: () => void;
  onClose?: () => void;
}

export interface TabMenu {
  close(): void;
  toggle(): void;
  setActive(active: boolean): void;
  isOpen(): boolean;
}

let openMenu: TabMenu | null = null;

export function createTabMenu(options: TabMenuOptions): TabMenu {
  const { wrap, button, menu } = options;

  const api: TabMenu = {
    close(): void {
      if (!menu) return;
      const wasOpen = !menu.hidden;
      menu.hidden = true;
      button?.setAttribute('aria-expanded', 'false');
      if (openMenu === api) openMenu = null;
      if (wasOpen) options.onClose?.();
    },
    toggle(): void {
      if (!menu) return;
      if (menu.hidden) {
        openMenu?.close();
        menu.hidden = false;
        button?.setAttribute('aria-expanded', 'true');
        openMenu = api;
        options.onOpen?.();
      } else {
        api.close();
      }
    },
    isOpen: () => Boolean(menu && !menu.hidden),
    setActive(active: boolean): void {
      if (wrap) wrap.hidden = !active;
      if (!active) api.close();
    },
  };

  button?.addEventListener('click', (event) => {
    event.stopPropagation();
    api.toggle();
  });
  menu?.addEventListener('click', (event) => event.stopPropagation());
  document.addEventListener('click', () => api.close());
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu && !menu.hidden) {
      api.close();
      button?.focus();
    }
  });

  return api;
}
