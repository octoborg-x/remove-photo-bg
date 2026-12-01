// Social export panel: pick a source cut-out, a platform and a set of sizes,
// then download the chosen renders as one ZIP. The panel is currently shown as
// a preview-only tab, so the studio marks the whole panel `inert`; the wiring
// here is complete so shipping it only requires removing it from
// `PREVIEW_ONLY_TABS`.

import { createZipBlob, dataUrlToBytes } from '../background-removal/zip';
import {
  SOCIAL_PLATFORMS,
  defaultSocialPlatform,
  socialAspectRatio,
  socialExportFileName,
  socialPlatformById,
  socialPreviewSize,
  socialZipFileName,
  type SocialPlatform,
} from './social-formats';

export interface SocialPanelOptions {
  root: HTMLElement;
  /** The current cut-out, or null before the first result. */
  getProduct: () => HTMLCanvasElement | null;
  /** Ask the user for a file name before downloading; null cancels. */
  promptFilename: (defaultName: string) => Promise<string | null>;
  log?: (message: string) => void;
}

export interface SocialPanel {
  /** The cut-out changed (new run, retouch, restored result). */
  refreshSource(): void;
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function template(): string {
  const platformOptions = SOCIAL_PLATFORMS.map(
    (platform) => `<option value="${platform.id}">${platform.label}</option>`,
  ).join('');
  return `
    <div class="socialPanelInner">
      <div class="socialSoonBar" role="note">
        <span class="socialSoonBadge">Coming soon</span>
        <p>Preview of the social media exporter. The controls unlock when this tab ships.</p>
      </div>

      <section class="socialSection" aria-labelledby="socialSourceHeading">
        <h4 id="socialSourceHeading" class="socialSectionTitle">1. Photo or scene <span class="socialRequired">Required</span></h4>
        <div id="socialSource" class="socialSourceCard" data-ready="false">
          <span class="socialSourceThumb"><canvas id="socialSourceCanvas" width="96" height="96"></canvas></span>
          <span class="socialSourceBody">
            <span id="socialSourceTitle" class="socialSourceTitle">No photo or scene selected</span>
            <span id="socialSourceHint" class="socialSourceHint">Process a photo in the Photo tab first.</span>
          </span>
        </div>
      </section>

      <div class="socialSelectors">
        <label class="socialField" for="socialPlatform">
          <span>2. Platform</span>
          <select id="socialPlatform" class="socialSelect">${platformOptions}</select>
        </label>
        <label class="socialField" for="socialFormat">
          <span>3. Format &amp; dimension</span>
          <select id="socialFormat" class="socialSelect"></select>
        </label>
      </div>

      <section class="socialSection" aria-labelledby="socialSizesHeading">
        <div class="socialSizesHead">
          <h4 id="socialSizesHeading" class="socialSectionTitle">4. Available dimensions</h4>
          <div class="socialSizesTools">
            <label class="socialSelectAll"><input id="socialSelectAll" type="checkbox" /> Select all</label>
            <span id="socialSelectionCount" class="socialSelectionCount">0 / 0</span>
          </div>
        </div>
        <div id="socialGrid" class="socialGrid" role="group" aria-label="Export dimensions"></div>
      </section>

      <div class="socialActions">
        <button id="socialExport" type="button" class="socialExportBtn btn-obsidian" disabled>
          Export selected as ZIP
        </button>
      </div>
    </div>
  `;
}

export function createSocialPanel(options: SocialPanelOptions): SocialPanel {
  const { root } = options;
  root.innerHTML = template();

  const must = <T extends HTMLElement>(id: string): T => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Social panel element missing: #${id}`);
    return el as T;
  };

  const platformSelect = must<HTMLSelectElement>('socialPlatform');
  const formatSelect = must<HTMLSelectElement>('socialFormat');
  const gridEl = must<HTMLElement>('socialGrid');
  const selectAllEl = must<HTMLInputElement>('socialSelectAll');
  const countEl = must<HTMLElement>('socialSelectionCount');
  const exportBtn = must<HTMLButtonElement>('socialExport');
  const sourceEl = must<HTMLElement>('socialSource');
  const sourceCanvas = must<HTMLCanvasElement>('socialSourceCanvas');
  const sourceTitleEl = must<HTMLElement>('socialSourceTitle');
  const sourceHintEl = must<HTMLElement>('socialSourceHint');

  const selected = new Set<string>();
  let platform: SocialPlatform = defaultSocialPlatform();
  let exporting = false;
  // Cached so the panel can be built before the studio's result canvas exists
  // (`getProduct` is a closure declared later in main.ts).
  let cachedProduct: HTMLCanvasElement | null = null;

  const log = (message: string): void => options.log?.(message);

  function drawContained(
    target: HTMLCanvasElement,
    product: HTMLCanvasElement,
    width: number,
    height: number,
  ): void {
    target.width = width;
    target.height = height;
    const ctx = target.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    const scale = Math.min(width / product.width, height / product.height);
    const drawW = product.width * scale;
    const drawH = product.height * scale;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(product, (width - drawW) / 2, (height - drawH) / 2, drawW, drawH);
  }

  function refreshSource(): void {
    cachedProduct = options.getProduct();
    const product = cachedProduct;
    sourceEl.dataset.ready = String(Boolean(product));
    if (product) {
      sourceTitleEl.textContent = 'Current photo or scene';
      sourceHintEl.textContent = `${product.width} × ${product.height} — ready to export`;
      drawContained(sourceCanvas, product, 96, 96);
    } else {
      sourceTitleEl.textContent = 'No photo or scene selected';
      sourceHintEl.textContent = 'Process a photo in the Photo tab first.';
      const ctx = sourceCanvas.getContext('2d');
      ctx?.clearRect(0, 0, sourceCanvas.width, sourceCanvas.height);
    }
    renderGrid();
  }

  function renderFormatOptions(): void {
    formatSelect.innerHTML = '';
    for (const format of platform.formats) {
      const option = document.createElement('option');
      option.value = format.id;
      option.textContent = `${format.label} — ${format.width} × ${format.height}`;
      formatSelect.appendChild(option);
    }
  }

  function renderGrid(): void {
    const product = cachedProduct;
    gridEl.innerHTML = '';
    for (const format of platform.formats) {
      const card = createEl('label', 'socialCard');
      card.dataset.formatId = format.id;
      card.dataset.checked = String(selected.has(format.id));

      const check = document.createElement('input');
      check.type = 'checkbox';
      check.className = 'socialCardCheck';
      check.checked = selected.has(format.id);
      check.setAttribute('aria-label', `Export ${format.label} (${format.width} × ${format.height})`);
      check.addEventListener('change', () => {
        if (check.checked) selected.add(format.id);
        else selected.delete(format.id);
        card.dataset.checked = String(check.checked);
        updateSelection();
      });
      card.appendChild(check);

      const thumb = createEl('span', 'socialCardThumb');
      thumb.style.aspectRatio = `${socialAspectRatio(format)}`;
      const canvas = document.createElement('canvas');
      canvas.className = 'socialCardCanvas';
      thumb.appendChild(canvas);
      card.appendChild(thumb);

      const meta = createEl('span', 'socialCardMeta');
      meta.appendChild(createEl('span', 'socialCardName', format.label));
      meta.appendChild(
        createEl('span', 'socialCardDims', `${format.width} × ${format.height}`),
      );
      card.appendChild(meta);

      if (product) {
        const size = socialPreviewSize(format);
        drawContained(canvas, product, size.width, size.height);
      }
      gridEl.appendChild(card);
    }
    updateSelection();
  }

  function updateSelection(): void {
    const total = platform.formats.length;
    const count = platform.formats.filter((format) => selected.has(format.id)).length;
    countEl.textContent = `${count} / ${total}`;
    selectAllEl.checked = total > 0 && count === total;
    selectAllEl.indeterminate = count > 0 && count < total;
    exportBtn.disabled = exporting || count === 0 || !cachedProduct;
    exportBtn.textContent = exporting
      ? 'Preparing ZIP…'
      : `Export ${count || ''} selected as ZIP`.replace(/\s+/g, ' ');
  }

  function choosePlatform(id: string): void {
    platform = socialPlatformById(id) ?? defaultSocialPlatform();
    selected.clear();
    renderFormatOptions();
    formatSelect.value = platform.formats[0]?.id ?? '';
    renderGrid();
  }

  function selectOnly(formatId: string): void {
    if (!platform.formats.some((format) => format.id === formatId)) return;
    selected.clear();
    selected.add(formatId);
    renderGrid();
  }

  async function exportSelected(): Promise<void> {
    if (exporting) return;
    const product = options.getProduct();
    const formats = platform.formats.filter((format) => selected.has(format.id));
    if (!product || !formats.length) return;
    const base = await options.promptFilename(`${platform.id}-sizes`);
    if (!base) return;
    exporting = true;
    updateSelection();
    root.setAttribute('aria-busy', 'true');
    try {
      const entries: { name: string; data: Uint8Array }[] = [];
      for (const format of formats) {
        const canvas = document.createElement('canvas');
        drawContained(canvas, product, format.width, format.height);
        const dataUrl = canvas.toDataURL('image/png');
        entries.push({
          name: socialExportFileName(base, platform.id, format, 'png'),
          data: dataUrlToBytes(dataUrl),
        });
      }
      const url = URL.createObjectURL(createZipBlob(entries));
      const link = document.createElement('a');
      link.href = url;
      link.download = socialZipFileName(base);
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      log(`Social export: ${entries.length} size(s) for ${platform.label}.`);
    } finally {
      exporting = false;
      updateSelection();
      root.removeAttribute('aria-busy');
    }
  }

  platformSelect.addEventListener('change', () => choosePlatform(platformSelect.value));
  formatSelect.addEventListener('change', () => selectOnly(formatSelect.value));
  selectAllEl.addEventListener('change', () => {
    selected.clear();
    if (selectAllEl.checked) {
      for (const format of platform.formats) selected.add(format.id);
    }
    renderGrid();
  });
  exportBtn.addEventListener('click', () => void exportSelected());

  renderFormatOptions();
  formatSelect.value = platform.formats[0]?.id ?? '';
  selected.add(platform.formats[0]?.id ?? '');
  renderGrid();

  return { refreshSource };
}
