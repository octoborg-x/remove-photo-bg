// Export panel inside the merged Photo sidebar:
// 1. Custom dimensions (width x height, aspect lock, format, single download)
// 2. Platform dimensions (social presets ZIP export across Photo or Scene/Composite)

import { createZipBlob, dataUrlToBytes } from '../background-removal/zip';
import {
  EXPORT_FORMATS,
  canEncode,
  canvasToDataUrl,
  exportFormatInfo,
  isExportFormat,
  type ExportFormat,
} from '../background-removal/export-image';
import { DEFAULT_BACKGROUND, type BackgroundChoice } from '../background-removal/background-color';
import {
  SOCIAL_PLATFORMS,
  defaultSocialPlatform,
  socialAspectRatio,
  socialExportFileName,
  socialFormatById,
  socialPlatformById,
  socialPreviewSize,
  socialZipFileName,
  type SocialPlatform,
} from './social-formats';
import type { SocialPresetSettings } from '../automation/preset-types';

export type SocialSourceKind = 'photo' | 'scene';

const CUSTOM_MAX_SIDE = 8192;

export interface SocialPanelOptions {
  root: HTMLElement;
  /** The current cut-out, or null before the first result. */
  getProduct: () => HTMLCanvasElement | null;
  /** The active composite canvas, or null when Scene/Shadow/Effects are off. */
  getScene?: () => HTMLCanvasElement | null;
  /** True when Scene, Shadow, or Photography Effects are active. */
  isCompositeActive?: () => boolean;
  /** Photo-level background fill for plain cut-out / custom exports. */
  getPhotoBackground?: () => { background: BackgroundChoice; bgVisible: boolean };
  /** Renders the active composite (Scene / Shadow / Effects) at exact size. */
  renderScene?: (width: number, height: number) => Promise<HTMLCanvasElement | null>;
  /** Jump to the Photo tab when no cut-out is ready yet. */
  onGoToPhoto?: () => void;
  /** Ask the user for a file name before downloading; null cancels. */
  promptFilename: (defaultName: string) => Promise<string | null>;
  log?: (message: string) => void;
}

export interface SocialPanel {
  /** The cut-out or composite changed (new run, edit, layer toggle). */
  refreshSource(): void;
  /** Read current Platform export settings as a serializable preset payload. */
  getPresetSettings(): SocialPresetSettings;
  /** Apply a saved Social preset payload to the panel. */
  applyPresetSettings(settings: SocialPresetSettings): void;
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
  const formatOptions = EXPORT_FORMATS.map((fmt) => {
    const supported = canEncode(fmt.id);
    return `<option value="${fmt.id}"${supported ? '' : ' disabled'}>${fmt.label}${supported ? '' : ' (unsupported)'}</option>`;
  }).join('');

  return `
    <div class="socialPanelInner exportPanelInner">
      <section class="socialSection exportCustomSection" aria-labelledby="exportCustomHeading">
        <div class="socialSourceHead">
          <h4 id="exportCustomHeading" class="socialSectionTitle">1. Custom dimensions</h4>
          <label class="exportCustomLockLabel">
            <input id="exportCustomLock" type="checkbox" checked />
            <span>Lock ratio</span>
          </label>
          <label class="exportCustomEnableLabel" title="Enable custom dimensions and disable platform exports">
            <input id="exportCustomEnable" type="checkbox" checked />
            <span>Enable custom</span>
          </label>
        </div>
        <div class="exportCustomDimsRow" id="exportCustomDimsRow">
          <label class="socialField exportDimField" for="exportCustomWidth">
            <span>Width (px)</span>
            <input id="exportCustomWidth" class="exportDimInput" type="number" min="1" max="${CUSTOM_MAX_SIDE}" step="1" value="1080" />
          </label>
          <span class="exportDimTimes" aria-hidden="true">×</span>
          <label class="socialField exportDimField" for="exportCustomHeight">
            <span>Height (px)</span>
            <input id="exportCustomHeight" class="exportDimInput" type="number" min="1" max="${CUSTOM_MAX_SIDE}" step="1" value="1080" />
          </label>
        </div>
        <div class="exportCustomActionRow" id="exportCustomActionRow">
          <label class="socialField exportFormatField" for="exportCustomFormat">
            <span>Format</span>
            <select id="exportCustomFormat" class="socialSelect">${formatOptions}</select>
          </label>
          <button id="exportCustomBtn" type="button" class="socialExportBtn btn-obsidian exportCustomBtn" disabled>
            Download
          </button>
        </div>
      </section>

      <div class="exportDivider" aria-hidden="true"></div>

      <section class="socialSection" aria-labelledby="socialSourceHeading">
        <div class="socialSourceHead">
          <h4 id="socialSourceHeading" class="socialSectionTitle">2. Platform dimensions</h4>
          <div id="socialSourceSwitch" class="socialSourceSwitch" role="group" aria-label="Choose the export source">
            <button type="button" class="socialSourceOption" data-source="photo" aria-pressed="true">Photo</button>
            <button type="button" class="socialSourceOption" data-source="scene" aria-pressed="false">Scene</button>
          </div>
        </div>
        <div id="socialSource" class="socialSourceCard" data-ready="false" data-source="photo">
          <span class="socialSourceThumb"><canvas id="socialSourceCanvas" width="72" height="72"></canvas></span>
          <span class="socialSourceBody">
            <span id="socialSourceTitle" class="socialSourceTitle">No photo ready</span>
            <span id="socialSourceHint" class="socialSourceHint">Process a photo first.</span>
            <span class="socialSourceActions">
              <button id="socialGoPhoto" type="button" class="panelLockGoBtn" hidden>Choose photo</button>
            </span>
          </span>
        </div>
      </section>

      <div class="socialSelectors">
        <label class="socialField" for="socialPlatform">
          <span>Platform</span>
          <select id="socialPlatform" class="socialSelect">${platformOptions}</select>
        </label>
      </div>

      <section class="socialSection" aria-labelledby="socialSizesHeading">
        <div class="socialSizesHead">
          <h4 id="socialSizesHeading" class="socialSectionTitle">Available presets</h4>
          <div class="socialSizesTools">
            <label class="socialSelectAll"><input id="socialSelectAll" type="checkbox" /> Select all</label>
            <span id="socialSelectionCount" class="socialSelectionCount">0 / 0</span>
          </div>
        </div>
        <div id="socialGrid" class="socialGrid" role="group" aria-label="Platform dimensions"></div>
      </section>

      <div class="socialActions">
        <button id="socialExport" type="button" class="socialExportBtn btn-obsidian" disabled>
          Export selected as ZIP
        </button>
      </div>
      <p id="socialStatus" class="socialStatus" role="status" aria-live="polite"></p>
    </div>
  `;
}

export function createSocialPanel(options: SocialPanelOptions): SocialPanel {
  const { root } = options;
  root.innerHTML = template();

  const must = <T extends HTMLElement>(id: string): T => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Export panel element missing: #${id}`);
    return el as T;
  };

  const customWidthEl = must<HTMLInputElement>('exportCustomWidth');
  const customHeightEl = must<HTMLInputElement>('exportCustomHeight');
  const customLockEl = must<HTMLInputElement>('exportCustomLock');
  const customFormatEl = must<HTMLSelectElement>('exportCustomFormat');
  const customExportBtn = must<HTMLButtonElement>('exportCustomBtn');
  const customEnableEl = must<HTMLInputElement>('exportCustomEnable');
  const customDimsRowEl = must<HTMLElement>('exportCustomDimsRow');
  const customActionRowEl = must<HTMLElement>('exportCustomActionRow');

  const platformSelect = must<HTMLSelectElement>('socialPlatform');
  const gridEl = must<HTMLElement>('socialGrid');
  const selectAllEl = must<HTMLInputElement>('socialSelectAll');
  const countEl = must<HTMLElement>('socialSelectionCount');
  const exportBtn = must<HTMLButtonElement>('socialExport');
  const statusEl = must<HTMLElement>('socialStatus');
  const sourceEl = must<HTMLElement>('socialSource');
  const sourceCanvas = must<HTMLCanvasElement>('socialSourceCanvas');
  const sourceTitleEl = must<HTMLElement>('socialSourceTitle');
  const sourceHintEl = must<HTMLElement>('socialSourceHint');
  const sourceSwitchEl = must<HTMLElement>('socialSourceSwitch');
  const goPhotoBtn = must<HTMLButtonElement>('socialGoPhoto');
  const sourceOptions = Array.from(
    sourceSwitchEl.querySelectorAll<HTMLButtonElement>('.socialSourceOption'),
  );

  const selected = new Set<string>();
  let platform: SocialPlatform = defaultSocialPlatform();
  let sourceKind: SocialSourceKind = 'photo';
  let exporting = false;
  let cachedProduct: HTMLCanvasElement | null = null;
  let cachedScene: HTMLCanvasElement | null = null;
  let customAspect = 1;
  let customDimsSeeded = false;

  const log = (message: string): void => options.log?.(message);
  const setStatus = (message: string): void => {
    statusEl.textContent = message;
  };

  function currentSource(): HTMLCanvasElement | null {
    return sourceKind === 'scene' ? cachedScene : cachedProduct;
  }

  function clampDim(val: number, fallback: number): number {
    if (!Number.isFinite(val)) return fallback;
    return Math.max(1, Math.min(CUSTOM_MAX_SIDE, Math.round(val)));
  }

  function drawContained(
    target: HTMLCanvasElement,
    source: HTMLCanvasElement,
    width: number,
    height: number,
  ): void {
    target.width = width;
    target.height = height;
    const ctx = target.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    const scale = Math.min(width / source.width, height / source.height);
    const drawW = source.width * scale;
    const drawH = source.height * scale;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, (width - drawW) / 2, (height - drawH) / 2, drawW, drawH);
  }

  function syncSourceUi(): void {
    for (const option of sourceOptions) {
      const kind = option.dataset.source === 'scene' ? 'scene' : 'photo';
      const available = kind === 'scene' ? Boolean(cachedScene) : Boolean(cachedProduct);
      option.disabled = !available;
      option.setAttribute('aria-pressed', String(kind === sourceKind));
    }
    sourceEl.dataset.source = sourceKind;
    sourceEl.dataset.ready = String(Boolean(currentSource()));
    customExportBtn.disabled = exporting || !currentSource();
  }

  function syncCustomDimsToSource(source: HTMLCanvasElement | null): void {
    if (!source || source.width <= 0 || source.height <= 0) {
      customDimsSeeded = false;
      return;
    }
    customAspect = source.width / source.height;
    if (!customDimsSeeded) {
      customWidthEl.value = String(source.width);
      customHeightEl.value = String(source.height);
      customDimsSeeded = true;
    }
  }

  function refreshSource(): void {
    cachedProduct = options.getProduct();
    cachedScene = options.getScene?.() ?? null;
    if (options.isCompositeActive?.() && cachedScene) {
      sourceKind = 'scene';
    } else if (sourceKind === 'scene' && !cachedScene && cachedProduct) {
      sourceKind = 'photo';
    }
    syncSourceUi();

    const source = currentSource();
    syncCustomDimsToSource(source);
    const isScene = sourceKind === 'scene';
    goPhotoBtn.hidden = Boolean(cachedProduct) || !options.onGoToPhoto;
    if (source) {
      sourceTitleEl.textContent = isScene ? 'Scene / composite' : 'Photo cut-out';
      sourceHintEl.textContent = isScene
        ? 'Active layers included at selected size'
        : `${source.width} × ${source.height} — ready to export`;
      drawContained(sourceCanvas, source, 72, 72);
    } else {
      sourceTitleEl.textContent = 'No photo ready';
      sourceHintEl.textContent = cachedProduct
        ? 'Turn on Scene, Shadow, or Effects to export composite.'
        : 'Process a photo first.';
      const ctx = sourceCanvas.getContext('2d');
      ctx?.clearRect(0, 0, sourceCanvas.width, sourceCanvas.height);
    }
    renderGrid();
  }

  function renderGrid(): void {
    const source = currentSource();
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

      if (source) {
        const size = socialPreviewSize(format);
        drawContained(canvas, source, size.width, size.height);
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
    exportBtn.disabled = exporting || count === 0 || !currentSource() || customEnableEl.checked;
    exportBtn.textContent = exporting
      ? 'Preparing ZIP…'
      : `Export ${count || ''} selected as ZIP`.replace(/\s+/g, ' ');
    customExportBtn.disabled = exporting || !currentSource() || !customEnableEl.checked;
  }

  function choosePlatform(id: string): void {
    platform = socialPlatformById(id) ?? defaultSocialPlatform();
    selected.clear();
    renderGrid();
  }

  function chooseSource(kind: SocialSourceKind): void {
    if (kind === 'scene' && !cachedScene) return;
    if (kind === 'photo' && !cachedProduct) return;
    if (sourceKind === kind) return;
    sourceKind = kind;
    setStatus('');
    refreshSource();
  }

  async function renderAtSize(
    source: HTMLCanvasElement,
    kind: SocialSourceKind,
    width: number,
    height: number,
  ): Promise<HTMLCanvasElement> {
    if ((kind === 'scene' || options.isCompositeActive?.()) && options.renderScene) {
      const rendered = await options.renderScene(width, height);
      if (rendered) return rendered;
    }
    const canvas = document.createElement('canvas');
    drawContained(canvas, source, width, height);
    return canvas;
  }

  async function exportCustom(): Promise<void> {
    if (exporting) return;
    const source = currentSource();
    if (!source) return;
    const width = clampDim(Number(customWidthEl.value), source.width);
    const height = clampDim(Number(customHeightEl.value), source.height);
    customWidthEl.value = String(width);
    customHeightEl.value = String(height);

    const rawFmt = customFormatEl.value;
    const format: ExportFormat = isExportFormat(rawFmt) && canEncode(rawFmt) ? rawFmt : 'png';
    const info = exportFormatInfo(format);

    const base = await options.promptFilename(`export-${width}x${height}`);
    if (!base) return;

    exporting = true;
    setStatus('');
    updateSelection();
    root.setAttribute('aria-busy', 'true');
    try {
      const canvas = await renderAtSize(source, sourceKind, width, height);
      const photoBg = options.getPhotoBackground?.();
      const bg: BackgroundChoice =
        sourceKind === 'photo' && photoBg?.bgVisible && photoBg.background
          ? photoBg.background
          : DEFAULT_BACKGROUND;
      const dataUrl = canvasToDataUrl(canvas, format, bg);
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `${base.replace(/\.[^.]+$/, '')}.${info.extension}`;
      link.click();
      setStatus(`Downloaded ${width} × ${height} ${info.label}.`);
      log(`Custom export: ${width}×${height} ${info.label}.`);
    } catch (err) {
      setStatus(err instanceof Error ? `Export failed: ${err.message}` : 'Export failed.');
    } finally {
      exporting = false;
      updateSelection();
      root.removeAttribute('aria-busy');
    }
  }

  async function exportSelected(): Promise<void> {
    if (exporting) return;
    const source = currentSource();
    const kind = sourceKind;
    const formats = platform.formats.filter((format) => selected.has(format.id));
    if (!source || !formats.length) return;
    const base = await options.promptFilename(`${platform.id}-sizes`);
    if (!base) return;
    exporting = true;
    setStatus('');
    updateSelection();
    root.setAttribute('aria-busy', 'true');
    try {
      const entries: { name: string; data: Uint8Array }[] = [];
      for (const format of formats) {
        const canvas = await renderAtSize(source, kind, format.width, format.height);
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
      setStatus(`Exported ${entries.length} ${kind} size${entries.length === 1 ? '' : 's'}.`);
      log(`Platform export: ${entries.length} size(s) for ${platform.label} (${kind}).`);
    } catch (err) {
      setStatus(err instanceof Error ? `Export failed: ${err.message}` : 'Export failed.');
    } finally {
      exporting = false;
      updateSelection();
      root.removeAttribute('aria-busy');
    }
  }

  customWidthEl.addEventListener('input', () => {
    const w = clampDim(Number(customWidthEl.value), 1);
    if (customLockEl.checked && customAspect > 0) {
      customHeightEl.value = String(clampDim(w / customAspect, 1));
    }
  });
  customHeightEl.addEventListener('input', () => {
    const h = clampDim(Number(customHeightEl.value), 1);
    if (customLockEl.checked && customAspect > 0) {
      customWidthEl.value = String(clampDim(h * customAspect, 1));
    }
  });
  customLockEl.addEventListener('change', () => {
    const w = clampDim(Number(customWidthEl.value), 1080);
    const h = clampDim(Number(customHeightEl.value), 1080);
    if (w > 0 && h > 0) customAspect = w / h;
  });
  customExportBtn.addEventListener('click', () => void exportCustom());

  function toggleCustomEnabled(enabled: boolean): void {
    customDimsRowEl.style.display = enabled ? 'flex' : 'none';
    customActionRowEl.style.display = enabled ? 'flex' : 'none';
    customWidthEl.disabled = !enabled;
    customHeightEl.disabled = !enabled;
    customLockEl.disabled = !enabled;
    customFormatEl.disabled = !enabled;
    customExportBtn.disabled = !enabled || !currentSource();
    // Disable social platform fields when custom is enabled
    platformSelect.disabled = enabled;
    selectAllEl.disabled = enabled;
    exportBtn.disabled = enabled || exporting || !currentSource();
    // Visual indication
    sourceSwitchEl.style.opacity = enabled ? '0.4' : '1';
    sourceSwitchEl.style.pointerEvents = enabled ? 'none' : 'auto';
    gridEl.style.opacity = enabled ? '0.4' : '1';
    gridEl.style.pointerEvents = enabled ? 'none' : 'auto';
  }

  customEnableEl.addEventListener('change', () => {
    toggleCustomEnabled(customEnableEl.checked);
  });
  // Initialize state
  toggleCustomEnabled(customEnableEl.checked);

  for (const option of sourceOptions) {
    option.addEventListener('click', () => {
      chooseSource(option.dataset.source === 'scene' ? 'scene' : 'photo');
    });
  }
  platformSelect.addEventListener('change', () => choosePlatform(platformSelect.value));
  selectAllEl.addEventListener('change', () => {
    selected.clear();
    if (selectAllEl.checked) {
      for (const format of platform.formats) selected.add(format.id);
    }
    renderGrid();
  });
  exportBtn.addEventListener('click', () => void exportSelected());

  function getPresetSettings(): SocialPresetSettings {
    const formatIds = platform.formats
      .filter((format) => selected.has(format.id))
      .map((format) => format.id);
    return {
      platformId: platform.id,
      formatIds: formatIds.length ? formatIds : [platform.formats[0]?.id ?? ''],
      source: sourceKind,
    };
  }

  function applyPresetSettings(settings: SocialPresetSettings): void {
    platform = socialPlatformById(settings.platformId) ?? defaultSocialPlatform();
    platformSelect.value = platform.id;
    selected.clear();
    for (const formatId of settings.formatIds) {
      if (socialFormatById(platform, formatId)) {
        selected.add(formatId);
      }
    }
    if (selected.size === 0 && platform.formats[0]) {
      selected.add(platform.formats[0].id);
    }
    if (settings.source === 'scene' && cachedScene) {
      sourceKind = 'scene';
    } else {
      sourceKind = 'photo';
    }
    refreshSource();
    if (settings.source === 'scene' && !cachedScene) {
      setStatus(`Loaded ${platform.label} preset (enable Scene to switch source to Scene).`);
    } else {
      setStatus(`Applied ${platform.label} preset (${selected.size} size${selected.size === 1 ? '' : 's'}).`);
    }
  }

  goPhotoBtn.addEventListener('click', () => options.onGoToPhoto?.());

  selected.add(platform.formats[0]?.id ?? '');
  syncSourceUi();
  renderGrid();

  return { refreshSource, getPresetSettings, applyPresetSettings };
}
