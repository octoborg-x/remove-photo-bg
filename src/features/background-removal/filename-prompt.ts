// A small modal that asks the user for a download name before the browser
// starts a file save. Returns null when the user cancels.

export interface FilenamePromptOptions {
  /** Pre-filled, editable name without the extension. */
  defaultName: string;
  title?: string;
  confirmLabel?: string;
}

export type FilenamePrompt = (options: FilenamePromptOptions) => Promise<string | null>;

const PROMPT_MARKUP = `
  <div class="filenamePromptCard" role="dialog" aria-modal="true" aria-labelledby="filenamePromptTitle">
    <h3 id="filenamePromptTitle" class="filenamePromptTitle">Name your file</h3>
    <label class="filenamePromptField" for="filenamePromptInput">
      <span>File name</span>
      <input id="filenamePromptInput" type="text" autocomplete="off" spellcheck="false" />
    </label>
    <p class="filenamePromptHint">The file extension is added automatically.</p>
    <div class="filenamePromptActions">
      <button id="filenamePromptCancel" type="button" class="filenamePromptCancel">Cancel</button>
      <button id="filenamePromptConfirm" type="button" class="filenamePromptConfirm btn-obsidian">Download</button>
    </div>
  </div>
`;

export function createFilenamePrompt(host: HTMLElement): FilenamePrompt {
  const overlay = document.createElement('div');
  overlay.className = 'filenamePrompt';
  overlay.hidden = true;
  overlay.innerHTML = PROMPT_MARKUP;
  host.appendChild(overlay);

  const titleEl = overlay.querySelector<HTMLElement>('#filenamePromptTitle')!;
  const input = overlay.querySelector<HTMLInputElement>('#filenamePromptInput')!;
  const cancelBtn = overlay.querySelector<HTMLButtonElement>('#filenamePromptCancel')!;
  const confirmBtn = overlay.querySelector<HTMLButtonElement>('#filenamePromptConfirm')!;

  let resolvePrompt: ((value: string | null) => void) | null = null;
  let previousFocus: HTMLElement | null = null;

  function close(value: string | null): void {
    if (!resolvePrompt) return;
    const resolve = resolvePrompt;
    resolvePrompt = null;
    overlay.hidden = true;
    previousFocus?.focus();
    previousFocus = null;
    resolve(value);
  }

  function confirm(): void {
    const value = input.value.trim();
    close(value || null);
  }

  cancelBtn.addEventListener('click', () => close(null));
  confirmBtn.addEventListener('click', confirm);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      confirm();
    }
  });
  overlay.addEventListener('pointerdown', (event) => {
    if (event.target === overlay) close(null);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !overlay.hidden) {
      event.stopImmediatePropagation();
      close(null);
    }
  });

  return (options) => {
    // A second request replaces the first; the old promise resolves as cancel.
    if (resolvePrompt) close(null);
    previousFocus = document.activeElement as HTMLElement | null;
    titleEl.textContent = options.title ?? 'Name your file';
    confirmBtn.textContent = options.confirmLabel ?? 'Download';
    input.value = options.defaultName;
    overlay.hidden = false;
    input.focus();
    input.select();
    return new Promise<string | null>((resolve) => {
      resolvePrompt = resolve;
    });
  };
}
