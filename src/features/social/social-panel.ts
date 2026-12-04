// Social export panel: pick the photo cut-out or the scene composite, a
// platform and a set of sizes, then download the chosen renders as one ZIP.

import { createZipBlob, dataUrlToBytes } from '../background-removal/zip';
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
import { presetStore, type PresetStore } from '../automation/preset-store';
import type { SocialPresetSettings } from '../automation/preset-types';

export type SocialSourceKind = 'photo' | 'scene';

export interface SocialPanelOptions {
  root: HTMLElement;
  /** The current cut-out, or null before the first result. */
  getProduct: () => HTMLCanvasElement | null;
  /** The last scene composite, or null until the Scene tab has rendered one. */
  getScene?: () => HTMLCanvasElement | null;
  /** Renders the current scene at an arbitrary size, for full-resolution exports. */
  renderScene?: (width: number, height: number) => Promise<HTMLCanvasElement | null>;
  /** Shared browser preset store. */
  store?: PresetStore;
  /** Called after a Social preset is saved so Automation stays in sync. */
  onPresetSaved?: () => void;
  /** Jump to the Photo tab when no cut-out is ready yet. */
  onGoToPhoto?: () => void;
  /** Ask the user for a file name before downloading; null cancels. */
  promptFilename: (defaultName: string) => Promise<string | null>;
  log?: (message: string) => void;
}

export interface SocialPanel {
  /** The cut-out or scene changed (new run, retouch, restored result). */
  refreshSource(): void;
  /** Read current Social export settings as a serializable preset payload. */
  getPresetSettings(): SocialPresetSettings;
  /** Apply a saved Social preset payload to the panel. */
  applyPresetSettings(settings: SocialPresetSettings): void;
  /** Refresh the saved Social presets dropdown. */
  refreshPresets(selectId?: string): void;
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
      <section class="socialSection" aria-labelledby="socialSourceHeading">
        <div class="socialSourceHead">
          <h4 id="socialSourceHeading" class="socialSectionTitle">1. Photo or scene <span class="socialRequired">Required</span></h4>
          <div id="socialSourceSwitch" class="socialSourceSwitch" role="group" aria-label="Choose the export source">
            <button type="button" class="socialSourceOption" data-source="photo" aria-pressed="true">Photo</button>
            <button type="button" class="socialSourceOption" data-source="scene" aria-pressed="false">Scene</button>
          </div>
        </div>
        <div id="socialSource" class="socialSourceCard" data-ready="false" data-source="photo">
          <span class="socialSourceThumb"><canvas id="socialSourceCanvas" width="96" height="96"></canvas></span>
          <span class="socialSourceBody">
            <span id="socialSourceTitle" class="socialSourceTitle">No photo or scene selected</span>
            <span id="socialSourceHint" class="socialSourceHint">Process a photo in the Photo tab first.</span>
            <span class="socialSourceActions">
              <button id="socialGoPhoto" type="button" class="panelLockGoBtn" hidden>Open Photo tab</button>
            </span>
          </span>
        </div>
      </section>

      <section class="presetBar" aria-label="Social export presets">
        <div class="presetBarHead">
          <h5 class="presetBarTitle">Social export presets</h5>
        </div>
        <div class="presetBarRow">
          <select id="socialPresetSelect" aria-label="Saved social export presets"></select>
          <button id="socialPresetApply" type="button" class="presetBarBtn">Apply</button>
          <input id="socialPresetName" type="text" maxlength="80" placeholder="Preset name..." aria-label="New social preset name" />
          <button id="socialPresetSave" type="button" class="presetBarBtn presetBarBtn--primary">Save</button>
        </div>
        <p id="socialPresetStatus" class="presetBarStatus" role="status" aria-live="polite"></p>
      </section>

      <div class="socialSelectors">
        <label class="socialField" for="socialPlatform">
          <span>2. Platform</span>
          <select id="socialPlatform" class="socialSelect">${platformOptions}</select>
        </label>
      </div>

      <section class="socialSection" aria-labelledby="socialSizesHeading">
        <div class="socialSizesHead">
          <h4 id="socialSizesHeading" class="socialSectionTitle">3. Available dimensions</h4>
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
      <p id="socialStatus" class="socialStatus" role="status" aria-live="polite"></p>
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
  const presetSelect = must<HTMLSelectElement>('socialPresetSelect');
  const presetApplyBtn = must<HTMLButtonElement>('socialPresetApply');
  const presetNameInput = must<HTMLInputElement>('socialPresetName');
  const presetSaveBtn = must<HTMLButtonElement>('socialPresetSave');
  const presetStatusEl = must<HTMLElement>('socialPresetStatus');
  const store = options.store ?? presetStore;
  const sourceOptions = Array.from(
    sourceSwitchEl.querySelectorAll<HTMLButtonElement>('.socialSourceOption'),
  );

  const selected = new Set<string>();
  let platform: SocialPlatform = defaultSocialPlatform();
  let sourceKind: SocialSourceKind = 'photo';
  let exporting = false;
  // Cached so the panel can be built before the studio's result canvas exists
  // (`getProduct` is a closure declared later in main.ts).
  let cachedProduct: HTMLCanvasElement | null = null;
  let cachedScene: HTMLCanvasElement | null = null;

  const log = (message: string): void => options.log?.(message);
  const setStatus = (message: string): void => {
    statusEl.textContent = message;
  };

  function currentSource(): HTMLCanvasElement | null {
    return sourceKind === 'scene' ? cachedScene : cachedProduct;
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
  }

  function refreshSource(): void {
    cachedProduct = options.getProduct();
    cachedScene = options.getScene?.() ?? null;
    // Losing the scene (new photo, cleared result) must not leave the panel
    // pointing at an empty source.
    if (sourceKind === 'scene' && !cachedScene && cachedProduct) sourceKind = 'photo';
    syncSourceUi();

    const source = currentSource();
    const isScene = sourceKind === 'scene';
    goPhotoBtn.hidden = Boolean(cachedProduct) || !options.onGoToPhoto;
    if (source) {
      sourceTitleEl.textContent = isScene ? 'Scene composite' : 'Photo cut-out';
      sourceHintEl.textContent = isScene
        ? 'Background included — exports at the selected size'
        : `${source.width} × ${source.height} — transparent, ready to export`;
      drawContained(sourceCanvas, source, 96, 96);
    } else {
      sourceTitleEl.textContent = 'No photo or scene selected';
      sourceHintEl.textContent = cachedProduct
        ? 'Open the Scene tab to build a scene first.'
        : 'Process a photo in the Photo tab first.';
      const ctx = sourceCanvas.getContext('2d');
      ctx?.clearRect(0, 0, sourceCanvas.width, sourceCanvas.height);
    }
    refreshPresets();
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
    exportBtn.disabled = exporting || count === 0 || !currentSource();
    exportBtn.textContent = exporting
      ? 'Preparing ZIP…'
      : `Export ${count || ''} selected as ZIP`.replace(/\s+/g, ' ');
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

  async function renderFormat(
    source: HTMLCanvasElement,
    kind: SocialSourceKind,
    format: SocialPlatform['formats'][number],
  ): Promise<HTMLCanvasElement> {
    if (kind === 'scene' && options.renderScene) {
      const rendered = await options.renderScene(format.width, format.height);
      if (rendered) return rendered;
    }
    const canvas = document.createElement('canvas');
    drawContained(canvas, source, format.width, format.height);
    return canvas;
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
        const canvas = await renderFormat(source, kind, format);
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
      log(`Social export: ${entries.length} size(s) for ${platform.label} (${kind}).`);
    } catch (err) {
      setStatus(err instanceof Error ? `Export failed: ${err.message}` : 'Export failed.');
    } finally {
      exporting = false;
      updateSelection();
      root.removeAttribute('aria-busy');
    }
  }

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
      setStatus(`Loaded ${platform.label} preset (render a Scene to switch source to Scene).`);
    } else {
      setStatus(`Applied ${platform.label} preset (${selected.size} size${selected.size === 1 ? '' : 's'}).`);
    }
  }

  function refreshPresets(selectId?: string): void {
    const presets = store.list('social');
    const prev = selectId ?? presetSelect.value;
    presetSelect.innerHTML = '';
    if (presets.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No saved social presets';
      presetSelect.appendChild(opt);
      presetSelect.disabled = true;
      presetApplyBtn.disabled = true;
      return;
    }
    presetSelect.disabled = false;
    presetApplyBtn.disabled = false;
    for (const preset of presets) {
      const opt = document.createElement('option');
      opt.value = preset.id;
      opt.textContent = preset.name;
      presetSelect.appendChild(opt);
    }
    if (prev && presets.some((p) => p.id === prev)) presetSelect.value = prev;
  }

  goPhotoBtn.addEventListener('click', () => options.onGoToPhoto?.());
  presetApplyBtn.addEventListener('click', () => {
    const id = presetSelect.value;
    if (!id) return;
    const preset = store.get(id);
    if (!preset || preset.kind !== 'social') return;
    applyPresetSettings(preset.settings);
    presetStatusEl.textContent = `Applied "${preset.name}".`;
    log(`Social preset applied: ${preset.name}`);
  });
  presetSaveBtn.addEventListener('click', () => {
    const fallbackName = `${platform.label} (${selected.size || 1})`;
    const name = presetNameInput.value.trim() || fallbackName;
    const saved = store.create('social', name, getPresetSettings());
    presetNameInput.value = '';
    refreshPresets(saved.id);
    presetStatusEl.textContent = `Saved "${saved.name}".`;
    options.onPresetSaved?.();
    log(`Social preset saved: ${saved.name}`);
  });

  selected.add(platform.formats[0]?.id ?? '');
  // Build the initial grid without touching `getProduct` / `getScene`: those
  // closures read `lastResultCanvas`, which is still in its temporal dead zone
  // while main.ts builds the panel. `renderStudioView` refreshes on first open.
  syncSourceUi();
  refreshPresets();
  renderGrid();

  return { refreshSource, getPresetSettings, applyPresetSettings, refreshPresets };
}
