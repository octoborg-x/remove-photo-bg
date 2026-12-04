// The Smart Scenes editor, embedded in the Photo view: the library is a drawer
// over the stage, the composite paints into the photo frame, and the product,
// shadow and background controls are dropdowns in the result actions.
//
// It owns only scene UI state and rendering. The transparent cut-out is read
// through `getProduct()` (the existing result canvas), so switching scenes never
// re-runs background removal and the source alpha is never modified.

import {
  PREMIUM_PACKS,
  SCENE_CATEGORY_LABELS,
  SCENE_CATEGORY_OPTIONS,
  filterScenes,
  premiumBadgeLabel,
  sceneById,
  sceneCardState,
  type Scene,
  type SceneCategoryFilter,
  type ScenePack,
} from './catalog';
import { SceneAssetCache } from './assets';
import { composeScene, type SceneImage } from './compositor';
import { createCanvasSurface, drawScene, type SceneDrawInput } from './scene-render';
import { SCENE_SIZE_PRESETS, clampAdjustments, resolveOutputSize, sizePresetById } from './placement';
import {
  presetStore,
  type PresetStore,
} from '../automation/preset-store';
import type { ScenePresetSettings } from '../automation/preset-types';
import {
  SCENE_EXPORT_FORMATS,
  applyEffectsLook,
  initialSceneState,
  isTransparentExport,
  normalizeSceneFormat,
  resetSceneEffect,
  resetSceneEffects,
  sceneExportFileName,
  sceneFormatInfo,
  sceneRenderKey,
  selectCategory,
  selectScene,
  setBackdrop,
  setSceneFormat,
  setSizePreset,
  updateAdjustments,
  updateEffectsEnabled,
  updateEffectsFinishing,
  updateEffectsLighting,
  updateEffectsTone,
  updateShadow,
  resetAdjustments,
  type SceneEditorState,
} from './scene-editor';
import { LOOK_PRESETS } from './effects/effect-presets';
import { clampEffects, effectsLookLabel } from './effects/effect-state';
import type {
  EffectSliderId,
  FinishingControls,
  LightingControls,
  SceneEffectsState,
  ToneControls,
} from './effects/effect-types';
import { encodeSceneCanvas, sceneFormatSupported, triggerDownload } from './scene-export';

export interface ScenePanelOptions {
  /** The scrolling part of the library: title, categories, gallery, packs. */
  root: HTMLElement;
  /** The preview stage that sits over the photo frame. */
  stage: HTMLElement;
  /** Panels for the product, shadow, background, effects and export tools. */
  menus: {
    adjust: HTMLElement;
    shadow: HTMLElement;
    background: HTMLElement;
    effects: HTMLElement;
    export: HTMLElement;
  };
  /** The current transparent cut-out, or null before the first result. */
  getProduct: () => HTMLCanvasElement | null;
  /** Shared browser preset store. */
  store?: PresetStore;
  /** Called after a Scene preset is saved so Automation stays in sync. */
  onPresetSaved?: () => void;
  /** The drawer's close button: keep the scene, hide the library. */
  onCloseDrawer?: () => void;
  /** "Remove scene": leave scene mode and show the plain cut-out. */
  onExit?: () => void;
  log?: (message: string) => void;
}

export interface ScenePanel {
  /** Scene mode turned on: the preview paints over the photo. */
  open(): void;
  /** Scene mode turned off. */
  close(): void;
  isOpen(): boolean;
  /** True once a scene has actually been composited for the current product. */
  hasScene(): boolean;
  /** The cut-out changed (new run, retouch, restored bulk result). `force`
   *  invalidates the cached product even when the canvas identity is unchanged. */
  refreshProduct(force?: boolean): void;
  /** Read current scene state as a serializable preset payload. */
  getPresetSettings(): ScenePresetSettings;
  /** Apply a saved scene preset payload to the editor. */
  applyPresetSettings(settings: ScenePresetSettings): void;
  /** Refresh the saved scene presets dropdown. */
  refreshPresets(selectId?: string): void;
  /**
   * Renders the current scene at an arbitrary size for another export surface
   * (the Social tab). Returns null before the first cut-out or when the scene
   * background is unavailable.
   */
  renderFrame(width: number, height: number): Promise<HTMLCanvasElement | null>;
  dispose(): void;
}

const PREVIEW_MAX_SIDE = 960;
const PREVIEW_PRODUCT_MAX_SIDE = 1200;

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function template(): string {
  return `
    <div class="sceneDrawerHead">
      <div class="sceneDrawerTitle">
        <h4>Scenes</h4>
        <span class="sceneCatalogBadge">Free pack · 12</span>
      </div>
      <div class="sceneDrawerDock" role="group" aria-label="Dock the scene library">
        <button type="button" class="sceneDockBtn" data-scene-library-dock="left" aria-label="Dock the library at the left" title="Dock left">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" />
          </svg>
        </button>
        <button type="button" class="sceneDockBtn" data-scene-library-dock="right" aria-label="Dock the library at the right" title="Dock right">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" />
          </svg>
        </button>
        <button type="button" class="sceneDockBtn" data-scene-library-dock="bottom" aria-label="Dock the library at the bottom" title="Dock bottom">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 15h18" />
          </svg>
        </button>
      </div>
      <button id="sceneDrawerClose" type="button" class="sceneDrawerClose" aria-label="Close the scene library" title="Close">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M18 6 6 18" /><path d="m6 6 12 12" />
        </svg>
      </button>
    </div>
    <div id="sceneCategories" class="sceneCategories" role="group" aria-label="Filter scenes by category"></div>
    <div class="sceneScroll">
      <div id="sceneGallery" class="sceneGallery" role="group" aria-label="Free scenes"></div>

      <section class="presetBar" aria-label="Scene presets">
        <div class="presetBarHead">
          <h5 class="presetBarTitle">Scene presets</h5>
        </div>
        <div class="presetBarRow">
          <select id="scenePresetSelect" aria-label="Saved scene presets"></select>
          <button id="scenePresetApply" type="button" class="presetBarBtn">Apply</button>
        </div>
        <div class="presetBarRow">
          <input id="scenePresetName" type="text" maxlength="80" placeholder="Save scene setup as..." aria-label="New scene preset name" />
          <button id="scenePresetSave" type="button" class="presetBarBtn presetBarBtn--primary">Save</button>
        </div>
        <p id="scenePresetStatus" class="presetBarStatus" role="status" aria-live="polite"></p>
      </section>

      <div class="scenePremiumHead">
        <h4>Premium collections</h4>
        <span class="scenePremiumBadge">Coming Soon</span>
      </div>
      <p class="scenePremiumNote">Concept artwork is being prepared. Shown for preview only — nothing here can be used yet.</p>
      <div id="scenePremium" class="scenePremium" role="group" aria-label="Locked premium collections"></div>
    </div>

    <div class="sceneCustomUpload">
      <input id="sceneCustomFile" type="file" accept="image/png,image/jpeg,image/webp" hidden />
      <button id="sceneCustomBtn" type="button" class="sceneCustomBtn">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 16V4" />
          <path d="m7 9 5-5 5 5" />
          <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
        </svg>
        <span>Use a background from my device</span>
      </button>
      <button id="sceneCustomClear" type="button" class="sceneCustomClear" hidden>Remove custom background</button>
      <p class="sceneCustomHint">PNG, JPG or WebP. The image stays in this browser session.</p>
    </div>

  `;
}

function exportTemplate(): string {
  return `
    <div class="sceneMenuHead">
      <h5>Download scene</h5>
    </div>
    <p class="sceneMenuHint">Pick a format and size, then download the scene composite.</p>
    <div class="sceneExportBar">
      <label class="sceneField" for="sceneFormat">
        <span>Format</span>
        <select id="sceneFormat" class="sceneSelect"></select>
      </label>
      <label class="sceneField" for="sceneSize">
        <span>Size</span>
        <select id="sceneSize" class="sceneSelect"></select>
      </label>
      <button id="sceneDownload" type="button" class="sceneDownload btn-obsidian">Download scene</button>
    </div>
    <p id="sceneStatus" class="sceneStatus" role="status" aria-live="polite"></p>
  `;
}

function adjustMenuTemplate(): string {
  return `
    <div class="sceneMenuHead">
      <h5>Adjust product</h5>
      <button id="sceneReset" type="button" class="sceneResetBtn">Reset</button>
    </div>
    <div class="sceneControl">
      <div class="sceneControlLabel"><label for="scenePosX">Horizontal</label><span id="scenePosXValue" class="sceneControlValue">0</span></div>
      <input id="scenePosX" type="range" min="-45" max="45" step="1" value="0" />
    </div>
    <div class="sceneControl">
      <div class="sceneControlLabel"><label for="scenePosY">Vertical</label><span id="scenePosYValue" class="sceneControlValue">0</span></div>
      <input id="scenePosY" type="range" min="-45" max="45" step="1" value="0" />
    </div>
    <div class="sceneControl">
      <div class="sceneControlLabel"><label for="sceneScale">Scale</label><span id="sceneScaleValue" class="sceneControlValue">100%</span></div>
      <input id="sceneScale" type="range" min="40" max="160" step="1" value="100" />
    </div>
    <p class="sceneMenuHint">Tip: drag the product in the photo to place it.</p>
  `;
}

function shadowMenuTemplate(): string {
  return `
    <div class="sceneMenuHead">
      <h5>Shadow</h5>
      <label class="sceneSwitch">
        <input id="sceneShadowToggle" type="checkbox" checked />
        <span class="sceneSwitchTrack" aria-hidden="true"></span>
        <span class="sceneSwitchText">On</span>
      </label>
    </div>
    <div class="sceneControl">
      <div class="sceneControlLabel"><label for="sceneShadowOpacity">Opacity</label><span id="sceneShadowOpacityValue" class="sceneControlValue">100%</span></div>
      <input id="sceneShadowOpacity" type="range" min="0" max="200" step="5" value="100" />
    </div>
    <div class="sceneControl">
      <div class="sceneControlLabel"><label for="sceneShadowBlur">Blur</label><span id="sceneShadowBlurValue" class="sceneControlValue">100%</span></div>
      <input id="sceneShadowBlur" type="range" min="0" max="200" step="5" value="100" />
    </div>
    <div class="sceneControl">
      <div class="sceneControlLabel"><label for="sceneShadowAngle">Angle</label><span id="sceneShadowAngleValue" class="sceneControlValue">0°</span></div>
      <input id="sceneShadowAngle" type="range" min="-180" max="180" step="1" value="0" />
    </div>
    <div class="sceneControl">
      <div class="sceneControlLabel"><label for="sceneShadowDistance">Distance</label><span id="sceneShadowDistanceValue" class="sceneControlValue">100%</span></div>
      <input id="sceneShadowDistance" type="range" min="0" max="200" step="5" value="100" />
    </div>
    <div class="sceneControl">
      <div class="sceneControlLabel"><label for="sceneShadowBase">Base</label><span id="sceneShadowBaseValue" class="sceneControlValue">50%</span></div>
      <input id="sceneShadowBase" type="range" min="0" max="100" step="5" value="50" />
    </div>
    <p class="sceneMenuHint">Base flattens the shadow onto the product so they stay in contact.</p>
  `;
}

function backgroundMenuTemplate(): string {
  return `
    <div class="sceneMenuHead"><h5>Background</h5></div>
    <label class="sceneField" for="sceneFit">
      <span>Fit</span>
      <select id="sceneFit" class="sceneSelect">
        <option value="cover">Cover — fill the frame</option>
        <option value="contain">Contain — show the whole scene</option>
      </select>
    </label>
    <label class="sceneField sceneField--color" for="sceneBackdrop">
      <span>Backdrop colour</span>
      <input id="sceneBackdrop" type="color" value="#f4f4f5" />
    </label>
    <button id="sceneClear" type="button" class="sceneClearBtn">Remove scene</button>
  `;
}

interface EffectSliderSpec {
  id: EffectSliderId;
  label: string;
  min: number;
  max: number;
  /** 'percent' renders `42%`, 'signed' renders `+12` / `0` / `-8`. */
  display: 'percent' | 'signed';
}

const LIGHTING_SLIDERS: readonly EffectSliderSpec[] = [
  { id: 'softLight', label: 'Soft light', min: 0, max: 100, display: 'percent' },
  { id: 'warmLight', label: 'Warm light', min: 0, max: 100, display: 'percent' },
  { id: 'coolLight', label: 'Cool light', min: 0, max: 100, display: 'percent' },
  { id: 'rimLight', label: 'Rim light', min: 0, max: 100, display: 'percent' },
];

const TONE_SLIDERS: readonly EffectSliderSpec[] = [
  { id: 'exposure', label: 'Exposure', min: -100, max: 100, display: 'signed' },
  { id: 'contrast', label: 'Contrast', min: -100, max: 100, display: 'signed' },
  { id: 'highlights', label: 'Highlights', min: -100, max: 100, display: 'signed' },
  { id: 'shadows', label: 'Shadows', min: -100, max: 100, display: 'signed' },
  { id: 'temperature', label: 'Temperature', min: -100, max: 100, display: 'signed' },
  { id: 'tint', label: 'Tint', min: -100, max: 100, display: 'signed' },
  { id: 'saturation', label: 'Saturation', min: -100, max: 100, display: 'signed' },
  { id: 'vibrance', label: 'Vibrance', min: -100, max: 100, display: 'signed' },
];

const FINISHING_SLIDERS: readonly EffectSliderSpec[] = [
  { id: 'vignette', label: 'Vignette', min: 0, max: 100, display: 'percent' },
  { id: 'grain', label: 'Film grain', min: 0, max: 100, display: 'percent' },
];

const EFFECT_SLIDERS: readonly EffectSliderSpec[] = [
  ...LIGHTING_SLIDERS,
  ...TONE_SLIDERS,
  ...FINISHING_SLIDERS,
];

function effectDomId(id: EffectSliderId): string {
  return `sceneEffect${id[0].toUpperCase()}${id.slice(1)}`;
}

function effectSliderTemplate(spec: EffectSliderSpec): string {
  const id = effectDomId(spec.id);
  return `
    <div class="sceneControl" data-effect-control="${spec.id}">
      <div class="sceneControlLabel">
        <label for="${id}">${spec.label}</label>
        <span class="sceneControlValueWrap">
          <span id="${id}Value" class="sceneControlValue">0</span>
          <button type="button" class="sceneEffectReset" data-effect-reset="${spec.id}" aria-label="Reset ${spec.label}" title="Reset ${spec.label}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4v6h6" /><path d="M4.5 10a8 8 0 1 1 1.7 8.3" /></svg>
          </button>
        </span>
      </div>
      <input id="${id}" type="range" min="${spec.min}" max="${spec.max}" step="1" value="0" />
    </div>`;
}

function effectGroupTemplate(sliders: readonly EffectSliderSpec[]): string {
  return sliders.map(effectSliderTemplate).join('');
}

function effectsMenuTemplate(): string {
  return `
    <div class="sceneMenuHead sceneEffectsHead">
      <div class="sceneEffectsHeadText">
        <h5>Photography effects</h5>
        <p class="sceneMenuHint">Refine lighting, tone and lens character</p>
      </div>
    </div>
    <div class="sceneEffectsToolbar">
      <label class="sceneSwitch">
        <input id="sceneEffectsToggle" type="checkbox" checked />
        <span class="sceneSwitchTrack" aria-hidden="true"></span>
        <span id="sceneEffectsSwitchText" class="sceneSwitchText">Effects on</span>
      </label>
      <button id="sceneEffectsReset" type="button" class="sceneResetBtn">Reset effects</button>
    </div>
    <div class="sceneEffectsCompareRow">
      <button id="sceneEffectsCompare" type="button" class="sceneCompareBtn" aria-pressed="false">Hold to compare</button>
      <span id="sceneEffectsLookState" class="sceneEffectsLookState">Custom</span>
    </div>
    <h6 class="sceneEffectsGroupTitle">Looks</h6>
    <div id="sceneLooks" class="sceneLooks" role="group" aria-label="Look presets"></div>
    <h6 class="sceneEffectsGroupTitle">Lighting</h6>
    <div class="sceneEffectsGroup">${effectGroupTemplate(LIGHTING_SLIDERS)}</div>
    <h6 class="sceneEffectsGroupTitle">Tone</h6>
    <div class="sceneEffectsGroup">${effectGroupTemplate(TONE_SLIDERS)}</div>
    <h6 class="sceneEffectsGroupTitle">Lens &amp; finish</h6>
    <div class="sceneEffectsGroup">${effectGroupTemplate(FINISHING_SLIDERS)}</div>
  `;
}

export function createScenePanel(options: ScenePanelOptions): ScenePanel {
  const { root, stage, menus } = options;
  root.classList.add('sceneEditor');
  root.innerHTML = template();
  menus.adjust.innerHTML = adjustMenuTemplate();
  menus.shadow.innerHTML = shadowMenuTemplate();
  menus.background.innerHTML = backgroundMenuTemplate();
  menus.effects.innerHTML = effectsMenuTemplate();
  menus.export.innerHTML = exportTemplate();

  const must = <T extends HTMLElement>(id: string): T => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Scene panel element missing: #${id}`);
    return el as T;
  };

  const stageEl = stage;
  const canvas = must<HTMLCanvasElement>('sceneCanvas');
  const emptyEl = must<HTMLElement>('sceneEmpty');
  const statusEl = must<HTMLElement>('sceneStatus');
  const categoriesEl = must<HTMLElement>('sceneCategories');
  const galleryEl = must<HTMLElement>('sceneGallery');
  const premiumEl = must<HTMLElement>('scenePremium');
  const customFileInput = must<HTMLInputElement>('sceneCustomFile');
  const customBtn = must<HTMLButtonElement>('sceneCustomBtn');
  const customClearBtn = must<HTMLButtonElement>('sceneCustomClear');
  const formatSelect = must<HTMLSelectElement>('sceneFormat');
  const sizeSelect = must<HTMLSelectElement>('sceneSize');
  const downloadBtn = must<HTMLButtonElement>('sceneDownload');
  const drawerCloseBtn = must<HTMLButtonElement>('sceneDrawerClose');
  const resetBtn = must<HTMLButtonElement>('sceneReset');
  const clearBtn = must<HTMLButtonElement>('sceneClear');
  const posXInput = must<HTMLInputElement>('scenePosX');
  const posYInput = must<HTMLInputElement>('scenePosY');
  const scaleInput = must<HTMLInputElement>('sceneScale');
  const shadowToggle = must<HTMLInputElement>('sceneShadowToggle');
  const shadowOpacityInput = must<HTMLInputElement>('sceneShadowOpacity');
  const shadowBlurInput = must<HTMLInputElement>('sceneShadowBlur');
  const shadowAngleInput = must<HTMLInputElement>('sceneShadowAngle');
  const shadowDistanceInput = must<HTMLInputElement>('sceneShadowDistance');
  const shadowBaseInput = must<HTMLInputElement>('sceneShadowBase');
  const fitSelect = must<HTMLSelectElement>('sceneFit');
  const backdropInput = must<HTMLInputElement>('sceneBackdrop');
  const posXValue = must<HTMLElement>('scenePosXValue');
  const posYValue = must<HTMLElement>('scenePosYValue');
  const scaleValue = must<HTMLElement>('sceneScaleValue');
  const shadowOpacityValue = must<HTMLElement>('sceneShadowOpacityValue');
  const shadowBlurValue = must<HTMLElement>('sceneShadowBlurValue');
  const shadowAngleValue = must<HTMLElement>('sceneShadowAngleValue');
  const shadowDistanceValue = must<HTMLElement>('sceneShadowDistanceValue');
  const shadowBaseValue = must<HTMLElement>('sceneShadowBaseValue');
  const effectsToggle = must<HTMLInputElement>('sceneEffectsToggle');
  const effectsSwitchText = must<HTMLElement>('sceneEffectsSwitchText');
  const effectsResetBtn = must<HTMLButtonElement>('sceneEffectsReset');
  const effectsCompareBtn = must<HTMLButtonElement>('sceneEffectsCompare');
  const effectsLookState = must<HTMLElement>('sceneEffectsLookState');
  const looksEl = must<HTMLElement>('sceneLooks');
  const effectControls = new Map<
    EffectSliderId,
    { spec: EffectSliderSpec; input: HTMLInputElement; valueEl: HTMLElement }
  >();
  for (const spec of EFFECT_SLIDERS) {
    const id = effectDomId(spec.id);
    effectControls.set(spec.id, {
      spec,
      input: must<HTMLInputElement>(id),
      valueEl: must<HTMLElement>(`${id}Value`),
    });
  }
  for (const preset of LOOK_PRESETS) {
    const button = createEl('button', 'sceneLookBtn');
    button.type = 'button';
    button.dataset.lookId = preset.id;
    button.setAttribute('aria-pressed', 'false');
    button.title = preset.description;
    button.append(
      createEl('span', 'sceneLookName', preset.label),
      createEl('span', 'sceneLookDesc', preset.description),
    );
    button.addEventListener('click', () => chooseLook(preset.id));
    looksEl.appendChild(button);
  }

  const presetSelect = must<HTMLSelectElement>('scenePresetSelect');
  const presetApplyBtn = must<HTMLButtonElement>('scenePresetApply');
  const presetNameInput = must<HTMLInputElement>('scenePresetName');
  const presetSaveBtn = must<HTMLButtonElement>('scenePresetSave');
  const presetStatusEl = must<HTMLElement>('scenePresetStatus');
  const store = options.store ?? presetStore;

  let state = initialSceneState();
  let open = false;
  let disposed = false;
  let galleryBuilt = false;
  let renderToken = 0;
  let rafId = 0;
  let lastKey = '';
  let renderCount = 0;
  let exporting = false;
  let comparing = false;

  const assets = new SceneAssetCache();
  let productSource: HTMLCanvasElement | null = null;
  let productRevision = 0;
  let previewProductBitmap: ImageBitmap | null = null;
  let previewProductRevision = -1;
  let customBackground: SceneImage | null = null;
  let customBackgroundUrl: string | null = null;
  let customBackgroundName: string | null = null;
  let customBackgroundSessionId: string | null = null;

  const log = (message: string): void => options.log?.(message);

  function currentScene(): Scene {
    return sceneById(state.sceneId) ?? sceneById(initialSceneState().sceneId)!;
  }

  function setStatus(message: string): void {
    statusEl.textContent = message;
  }

  function showStageMessage(message: string | null): void {
    emptyEl.hidden = message === null;
    if (message !== null) {
      const p = emptyEl.querySelector('p');
      if (p) p.textContent = message;
    }
  }

  function setLoading(value: boolean): void {
    stageEl.dataset.loading = value ? 'true' : 'false';
  }

  function updateCustomUi(): void {
    customClearBtn.hidden = !customBackground;
    customBtn.dataset.active = String(Boolean(customBackground));
    root.dataset.custom = String(Boolean(customBackground));
  }

  function clearCustomBackground(): void {
    if (customBackgroundUrl) URL.revokeObjectURL(customBackgroundUrl);
    customBackgroundUrl = null;
    customBackground = null;
    customBackgroundName = null;
    customBackgroundSessionId = null;
    updateCustomUi();
  }

  async function useCustomBackground(file: File): Promise<void> {
    if (customBackgroundUrl) URL.revokeObjectURL(customBackgroundUrl);
    const url = URL.createObjectURL(file);
    customBackgroundUrl = url;
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      await img.decode();
      if (!img.naturalWidth || !img.naturalHeight) throw new Error('empty image');
      customBackground = img;
      customBackgroundName = file.name;
      customBackgroundSessionId = `custom-${Date.now().toString(36)}`;
      lastKey = '';
      updateCustomUi();
      setStatus(`Custom background: ${file.name}`);
      log(`Scene custom background: ${file.name}`);
      scheduleRender(true);
    } catch {
      URL.revokeObjectURL(url);
      customBackgroundUrl = null;
      customBackground = null;
      customBackgroundName = null;
      customBackgroundSessionId = null;
      updateCustomUi();
      setStatus('That image could not be used as a background.');
    }
  }

  function updateStageMeta(): void {
    const size = resolveOutputSize(state.sizePresetId);
    canvas.style.aspectRatio = `${size.width} / ${size.height}`;
  }

  function updateExportAvailability(): void {
    const hasProduct = Boolean(productSource);
    downloadBtn.disabled = !hasProduct || exporting;
    downloadBtn.textContent = exporting ? 'Preparing…' : 'Download scene';
    downloadBtn.setAttribute('aria-busy', String(exporting));
  }

  function syncControls(): void {
    const a = state.adjustments;
    posXInput.value = String(Math.round(a.offsetX * 100));
    posYInput.value = String(Math.round(a.offsetY * 100));
    scaleInput.value = String(Math.round(a.scale * 100));
    shadowToggle.checked = a.shadow.enabled;
    shadowOpacityInput.value = String(Math.round(a.shadow.opacity * 100));
    shadowBlurInput.value = String(Math.round(a.shadow.blur * 100));
    shadowAngleInput.value = String(Math.round(a.shadow.angle));
    shadowDistanceInput.value = String(Math.round(a.shadow.offset * 100));
    shadowBaseInput.value = String(Math.round(a.shadow.base * 100));
    fitSelect.value = a.fit;
    backdropInput.value = state.backdrop;
    formatSelect.value = state.format;
    sizeSelect.value = state.sizePresetId;
    posXValue.textContent = `${Math.round(a.offsetX * 100)}`;
    posYValue.textContent = `${Math.round(a.offsetY * 100)}`;
    scaleValue.textContent = `${Math.round(a.scale * 100)}%`;
    shadowOpacityValue.textContent = `${Math.round(a.shadow.opacity * 100)}%`;
    shadowBlurValue.textContent = `${Math.round(a.shadow.blur * 100)}%`;
    shadowAngleValue.textContent = `${a.shadow.angle > 0 ? '+' : ''}${Math.round(a.shadow.angle)}°`;
    shadowDistanceValue.textContent = `${Math.round(a.shadow.offset * 100)}%`;
    shadowBaseValue.textContent = `${Math.round(a.shadow.base * 100)}%`;
    shadowOpacityInput.disabled = !a.shadow.enabled;
    shadowBlurInput.disabled = !a.shadow.enabled;
    shadowAngleInput.disabled = !a.shadow.enabled;
    shadowDistanceInput.disabled = !a.shadow.enabled;
    shadowBaseInput.disabled = !a.shadow.enabled;
    stageEl.dataset.shadows = a.shadow.enabled ? 'on' : 'off';
    syncEffectsControls();
    updateStageMeta();
  }

  // ——— Photography effects ———

  function formatEffectValue(spec: EffectSliderSpec, value: number): string {
    if (spec.display === 'percent') return `${Math.round(value)}%`;
    return value > 0 ? `+${Math.round(value)}` : String(Math.round(value));
  }

  function readEffectValue(effects: SceneEffectsState, id: EffectSliderId): number {
    if (id in effects.tone) return effects.tone[id as keyof ToneControls];
    if (id in effects.lighting) return effects.lighting[id as keyof LightingControls];
    return effects.finishing[id as 'vignette' | 'grain'];
  }

  function syncEffectsControls(): void {
    const effects = state.effects;
    effectsToggle.checked = effects.enabled;
    effectsSwitchText.textContent = effects.enabled ? 'Effects on' : 'Effects off';
    effectsLookState.textContent = effectsLookLabel(effects);
    effectsLookState.dataset.look = effects.activeLookId ?? 'custom';
    for (const button of looksEl.querySelectorAll<HTMLButtonElement>('.sceneLookBtn')) {
      const selected = button.dataset.lookId === effects.activeLookId;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    for (const { spec, input, valueEl } of effectControls.values()) {
      const value = readEffectValue(effects, spec.id);
      input.value = String(Math.round(value));
      valueEl.textContent = formatEffectValue(spec, value);
    }
    menus.effects.dataset.enabled = String(effects.enabled);
  }

  function chooseLook(lookId: string): void {
    const next = applyEffectsLook(state, lookId);
    if (next === state) return;
    applyState(next, { sync: true, force: true });
    const preset = LOOK_PRESETS.find((item) => item.id === lookId);
    if (preset) {
      setStatus(`${preset.label} applied.`);
      log(`Scene effects: ${preset.label}`);
    }
  }

  function setEffectValue(id: EffectSliderId, value: number): void {
    const next =
      id in state.effects.tone
        ? updateEffectsTone(state, { [id]: value } as Partial<ToneControls>)
        : id in state.effects.lighting
          ? updateEffectsLighting(state, { [id]: value } as Partial<LightingControls>)
          : updateEffectsFinishing(state, { [id]: value } as Partial<FinishingControls>);
    applyState(next, { sync: true });
  }

  function setComparing(value: boolean): void {
    if (comparing === value) return;
    comparing = value;
    effectsCompareBtn.setAttribute('aria-pressed', String(value));
    effectsCompareBtn.classList.toggle('is-active', value);
    if (open) scheduleRender(true);
  }

  function updateRootData(): void {
    root.dataset.sceneId = state.sceneId;
    root.dataset.category = state.category;
    root.dataset.format = state.format;
    root.dataset.size = state.sizePresetId;
    root.dataset.effects = state.effects.enabled ? 'on' : 'off';
    root.dataset.look = state.effects.activeLookId ?? 'custom';
    root.dataset.renders = String(renderCount);
    root.dataset.open = String(open);
  }

  function applyState(
    next: SceneEditorState,
    opts: { sync?: boolean; force?: boolean; interactive?: boolean } = {},
  ): void {
    if (next === state) return;
    state = next;
    updateRootData();
    if (opts.sync) syncControls();
    else updateStageMeta();
    if (opts.interactive) scheduleInteractiveRender();
    else scheduleRender(opts.force === true);
  }

  // ——— Gallery ———

  function updateCategoryButtons(): void {
    for (const button of categoriesEl.querySelectorAll<HTMLButtonElement>('.sceneCategory')) {
      button.setAttribute('aria-pressed', String(button.dataset.category === state.category));
    }
  }

  function updateGallerySelection(): void {
    for (const card of galleryEl.querySelectorAll<HTMLButtonElement>('.sceneCard')) {
      const selected = card.dataset.sceneId === state.sceneId;
      card.classList.toggle('is-selected', selected);
      card.setAttribute('aria-pressed', String(selected));
    }
  }

  function renderGallery(): void {
    galleryEl.innerHTML = '';
    const scenes = filterScenes(state.category);
    for (const scene of scenes) {
      const cardState = sceneCardState(scene, assets.failed);
      const card = createEl('button', 'sceneCard');
      card.type = 'button';
      card.dataset.sceneId = scene.id;
      card.dataset.state = cardState;
      card.disabled = cardState !== 'free';
      card.setAttribute('aria-pressed', String(scene.id === state.sceneId));
      card.title =
        cardState === 'unavailable'
          ? `${scene.name} — background image unavailable`
          : `${scene.name} · ${SCENE_CATEGORY_LABELS[scene.category]}`;

      const thumb = createEl('span', 'sceneCardThumb');
      const img = document.createElement('img');
      img.src = scene.thumbnail;
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.width = 240;
      img.height = 180;
      thumb.appendChild(img);
      if (cardState === 'unavailable') {
        const chip = createEl('span', 'sceneCardChip', 'Unavailable');
        thumb.appendChild(chip);
      }

      const body = createEl('span', 'sceneCardBody');
      body.appendChild(createEl('span', 'sceneCardName', scene.name));
      body.appendChild(createEl('span', 'sceneCardCategory', SCENE_CATEGORY_LABELS[scene.category]));
      const check = createEl('span', 'sceneCardCheck');
      check.setAttribute('aria-hidden', 'true');
      check.textContent = '✓';

      card.append(thumb, body, check);
      if (cardState === 'free') {
        card.addEventListener('click', () => chooseScene(scene.id));
      }
      if (scene.id === state.sceneId) card.classList.add('is-selected');
      galleryEl.appendChild(card);
    }
    galleryEl.dataset.count = String(scenes.length);
  }

  function renderPremium(): void {
    premiumEl.innerHTML = '';
    for (const pack of PREMIUM_PACKS) {
      premiumEl.appendChild(premiumCard(pack));
    }
  }

  function premiumCard(pack: ScenePack): HTMLButtonElement {
    const card = createEl('button', 'scenePackCard');
    card.type = 'button';
    card.disabled = true;
    card.dataset.packId = pack.id;
    card.dataset.badge = premiumBadgeLabel(pack);
    card.title = `${pack.name} — ${pack.description} (${premiumBadgeLabel(pack)}, not available yet)`;
    card.setAttribute('aria-disabled', 'true');

    const thumb = createEl('span', 'scenePackThumb');
    thumb.style.setProperty('--pack-a', pack.accent[0]);
    thumb.style.setProperty('--pack-b', pack.accent[1]);
    const lock = createEl('span', 'scenePackLock');
    lock.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
    const badge = createEl('span', `scenePackBadge scenePackBadge--${pack.badge.toLowerCase()}`, premiumBadgeLabel(pack));
    thumb.append(lock, badge);

    const body = createEl('span', 'scenePackBody');
    body.appendChild(createEl('span', 'scenePackName', pack.name));
    body.appendChild(createEl('span', 'scenePackDesc', pack.description));

    card.append(thumb, body);
    return card;
  }

  function buildCatalog(): void {
    categoriesEl.innerHTML = '';
    for (const option of SCENE_CATEGORY_OPTIONS) {
      const button = createEl('button', 'sceneCategory', option.label);
      button.type = 'button';
      button.dataset.category = option.id;
      button.setAttribute('aria-pressed', String(option.id === state.category));
      button.addEventListener('click', () => chooseCategory(option.id));
      categoriesEl.appendChild(button);
    }
    renderGallery();
    renderPremium();
    galleryBuilt = true;
  }

  function chooseCategory(category: SceneCategoryFilter): void {
    const next = selectCategory(state, category);
    if (next === state) return;
    state = next;
    updateRootData();
    updateCategoryButtons();
    renderGallery();
    updateGallerySelection();
  }

  function chooseScene(sceneId: string): void {
    const next = selectScene(state, sceneId);
    if (next === state) return;
    // Picking a library scene is an explicit choice, so drop a custom upload.
    if (customBackground) {
      clearCustomBackground();
      lastKey = '';
    }
    applyState(next, { sync: true, force: true });
    updateGallerySelection();
    const scene = sceneById(sceneId);
    setStatus(scene ? `${scene.name} applied.` : '');
    // On a phone the library covers most of the stage, so picking a scene gets
    // out of the way and shows the result.
    if (window.matchMedia('(max-width: 639px)').matches) options.onCloseDrawer?.();
    if (scene) log(`Scene: ${scene.name} (${SCENE_CATEGORY_LABELS[scene.category]})`);
  }

  // ——— Preview ———

  function previewSize(): { width: number; height: number } {
    const size = resolveOutputSize(state.sizePresetId);
    const scale = Math.min(1, PREVIEW_MAX_SIDE / Math.max(size.width, size.height));
    return {
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
    };
  }

  function closePreviewProduct(): void {
    previewProductBitmap?.close();
    previewProductBitmap = null;
    previewProductRevision = -1;
  }

  async function previewProduct(): Promise<SceneImage | null> {
    if (!productSource) return null;
    if (previewProductBitmap && previewProductRevision === productRevision) return previewProductBitmap;
    const longest = Math.max(productSource.width, productSource.height);
    if (typeof createImageBitmap !== 'function') return productSource;
    try {
      if (longest <= PREVIEW_PRODUCT_MAX_SIDE) {
        previewProductBitmap = await createImageBitmap(productSource);
      } else {
        const scale = PREVIEW_PRODUCT_MAX_SIDE / longest;
        const scratch = document.createElement('canvas');
        scratch.width = Math.max(1, Math.round(productSource.width * scale));
        scratch.height = Math.max(1, Math.round(productSource.height * scale));
        const ctx = scratch.getContext('2d');
        if (!ctx) return productSource;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(productSource, 0, 0, scratch.width, scratch.height);
        previewProductBitmap = await createImageBitmap(scratch);
      }
      previewProductRevision = productRevision;
      return previewProductBitmap;
    } catch {
      return productSource;
    }
  }

  async function renderPreview(force: boolean): Promise<void> {
    if (disposed || !open) return;
    const product = productSource;
    if (!product) {
      showStageMessage('Process a photo first — your cut-out appears here.');
      updateExportAvailability();
      return;
    }
    showStageMessage(null);
    const size = previewSize();
    // Compare bypasses effects for the frame only; the stored values never change.
    const renderState = comparing
      ? { ...state, effects: { ...state.effects, enabled: false } }
      : state;
    const key = sceneRenderKey(renderState, size.width, size.height, productRevision);
    if (!force && key === lastKey) return;
    const token = ++renderToken;
    setLoading(true);

    const scene = currentScene();
    const background = customBackground ?? (await assets.get(scene.background));
    if (token !== renderToken || disposed) return;
    if (!background) {
      setLoading(false);
      showStageMessage('This scene image is unavailable. Pick another scene.');
      setStatus(`${scene.name} could not be loaded.`);
      renderGallery();
      updateGallerySelection();
      return;
    }
    const productImage = await previewProduct();
    if (token !== renderToken || disposed) return;
    if (!productImage) {
      setLoading(false);
      showStageMessage('This cut-out could not be prepared.');
      return;
    }

    try {
      const scratch = document.createElement('canvas');
      const result = await composeScene(scratch, {
        width: size.width,
        height: size.height,
        product: productImage,
        background,
        placement: scene.placement,
        adjustments: state.adjustments,
        shadow: scene.shadow,
        backdrop: state.backdrop,
        transparent: false,
        effects: renderState.effects,
      });
      if (token !== renderToken || disposed) return;
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not create a 2D canvas context');
      ctx.clearRect(0, 0, size.width, size.height);
      ctx.drawImage(scratch, 0, 0);
      lastKey = key;
      renderCount += 1;
      root.dataset.renderMode = result.mode;
      root.dataset.renderMs = result.ms.toFixed(1);
      updateRootData();
      const output = resolveOutputSize(state.sizePresetId);
      setStatus(`${customBackground ? 'Custom background' : scene.name} · ${output.width} × ${output.height} export`);
    } catch (err) {
      showStageMessage('The scene preview could not be rendered.');
      setStatus(err instanceof Error ? err.message : 'Scene preview failed.');
    } finally {
      if (token === renderToken) setLoading(false);
    }
  }

  /**
   * Draws the current frame synchronously on the main thread from already
   * decoded sources. Dragging the product must never wait for a worker round
   * trip or show the "Applying scene…" hint, so the drag path skips both.
   */
  function renderInteractiveFrame(): void {
    if (disposed || !open) return;
    const product = productSource;
    if (!product) return;
    const scene = currentScene();
    const background = customBackground ?? assets.peek(scene.background);
    if (!background) {
      scheduleRender(true);
      return;
    }
    const productImage: SceneImage =
      previewProductBitmap && previewProductRevision === productRevision
        ? previewProductBitmap
        : product;
    const size = previewSize();
    const renderState = comparing
      ? { ...state, effects: { ...state.effects, enabled: false } }
      : state;
    const key = sceneRenderKey(renderState, size.width, size.height, productRevision);
    try {
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not create a 2D canvas context');
      const input: SceneDrawInput = {
        width: size.width,
        height: size.height,
        product: productImage as CanvasImageSource,
        productWidth: productImage.width,
        productHeight: productImage.height,
        background: background as CanvasImageSource,
        backgroundWidth: background.width,
        backgroundHeight: background.height,
        placement: scene.placement,
        adjustments: state.adjustments,
        shadow: scene.shadow,
        backdrop: state.backdrop,
        transparent: false,
        effects: renderState.effects,
      };
      drawScene(ctx, input, createCanvasSurface);
      lastKey = key;
      renderCount += 1;
      root.dataset.renderMode = 'interactive';
      root.dataset.renderMs = '0.0';
      updateRootData();
    } catch {
      scheduleRender(true);
    }
  }

  function scheduleInteractiveRender(): void {
    if (!open || disposed) return;
    // A worker render started before the drag would land with stale offsets;
    // cancel it and hide any hint it raised.
    renderToken += 1;
    setLoading(false);
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      renderInteractiveFrame();
    });
  }

  function scheduleRender(force = false): void {
    if (!open || disposed) return;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      void renderPreview(force);
    });
  }

  // ——— Drag to place ———
  // Dragging the product on the stage writes the same offsets as the sliders,
  // so the two controls stay in sync. Drag frames draw synchronously from the
  // cached background and product, so the product follows the pointer instantly.
  let dragPointer: number | null = null;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragBaseX = 0;
  let dragBaseY = 0;

  function endDrag(event: PointerEvent): void {
    if (dragPointer === null || event.pointerId !== dragPointer) return;
    dragPointer = null;
    delete canvas.dataset.dragging;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (!open || !productSource || event.button !== 0) return;
    dragPointer = event.pointerId;
    dragStartX = event.clientX;
    dragStartY = event.clientY;
    dragBaseX = state.adjustments.offsetX;
    dragBaseY = state.adjustments.offsetY;
    canvas.setPointerCapture(event.pointerId);
    canvas.dataset.dragging = 'true';
    event.preventDefault();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (dragPointer === null || event.pointerId !== dragPointer) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dx = (event.clientX - dragStartX) / rect.width;
    const dy = (event.clientY - dragStartY) / rect.height;
    applyState(updateAdjustments(state, { offsetX: dragBaseX + dx, offsetY: dragBaseY + dy }), {
      sync: true,
      interactive: true,
    });
  });
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  // ——— Export ———

  async function exportScene(): Promise<void> {
    if (exporting) return;
    const product = productSource;
    if (!product) return;
    const scene = currentScene();
    const size = resolveOutputSize(state.sizePresetId);
    const format = normalizeSceneFormat(state.format, sceneFormatSupported('webp-scene'));
    const info = sceneFormatInfo(format);
    exporting = true;
    updateExportAvailability();
    root.setAttribute('aria-busy', 'true');
    setStatus('Rendering export…');
    try {
      const transparent = isTransparentExport(format);
      const background = transparent ? null : customBackground ?? (await assets.get(scene.background));
      if (!transparent && !background) {
        setStatus('This scene image is unavailable, so the export was cancelled.');
        renderGallery();
        return;
      }
      let productImage: SceneImage = product;
      if (typeof createImageBitmap === 'function') {
        productImage = await createImageBitmap(product);
      }
      try {
        const target = document.createElement('canvas');
        await composeScene(target, {
          width: size.width,
          height: size.height,
          product: productImage,
          background,
          placement: scene.placement,
          adjustments: state.adjustments,
          shadow: scene.shadow,
          backdrop: state.backdrop,
          transparent,
          effects: state.effects,
        });
        const dataUrl = encodeSceneCanvas(target, format, state.backdrop);
        const exportBase = customBackground ? 'custom-background' : state.sceneId;
        triggerDownload(dataUrl, sceneExportFileName(exportBase, state.sizePresetId, format));
        setStatus(`Exported ${info.label} at ${size.width} × ${size.height}.`);
        log(`Scene export: ${customBackground ? 'Custom background' : scene.name} · ${info.label} · ${size.width}×${size.height}`);
      } finally {
        if (typeof ImageBitmap !== 'undefined' && productImage instanceof ImageBitmap) productImage.close();
      }
    } catch (err) {
      setStatus(err instanceof Error ? `Export failed: ${err.message}` : 'Export failed.');
    } finally {
      exporting = false;
      updateExportAvailability();
      root.removeAttribute('aria-busy');
    }
  }

  /**
   * Composites the current scene at an arbitrary size. The Social tab uses it
   * so a scene export is rendered at the requested platform resolution instead
   * of being upscaled from the preview canvas.
   */
  async function renderFrame(width: number, height: number): Promise<HTMLCanvasElement | null> {
    refreshProduct();
    const product = productSource;
    if (!product) return null;
    const scene = currentScene();
    const background = customBackground ?? (await assets.get(scene.background));
    if (!background) return null;
    let productImage: SceneImage = product;
    if (typeof createImageBitmap === 'function') {
      productImage = await createImageBitmap(product);
    }
    try {
      const target = document.createElement('canvas');
      await composeScene(target, {
        width,
        height,
        product: productImage,
        background,
        placement: scene.placement,
        adjustments: state.adjustments,
        shadow: scene.shadow,
        backdrop: state.backdrop,
        transparent: false,
        effects: state.effects,
      });
      return target;
    } finally {
      if (typeof ImageBitmap !== 'undefined' && productImage instanceof ImageBitmap) productImage.close();
    }
  }

  // ——— Wiring ———

  for (const preset of SCENE_SIZE_PRESETS) {
    const option = document.createElement('option');
    option.value = preset.id;
    option.textContent = preset.label;
    sizeSelect.appendChild(option);
  }
  for (const format of SCENE_EXPORT_FORMATS) {
    const option = document.createElement('option');
    const supported = sceneFormatSupported(format.id);
    option.value = format.id;
    option.textContent = supported ? format.label : `${format.label} (not supported)`;
    option.disabled = !supported;
    option.title = format.description;
    formatSelect.appendChild(option);
  }

  posXInput.addEventListener('input', () => {
    applyState(updateAdjustments(state, { offsetX: Number(posXInput.value) / 100 }), {
      sync: true,
      interactive: true,
    });
  });
  posYInput.addEventListener('input', () => {
    applyState(updateAdjustments(state, { offsetY: Number(posYInput.value) / 100 }), {
      sync: true,
      interactive: true,
    });
  });
  scaleInput.addEventListener('input', () => {
    applyState(updateAdjustments(state, { scale: Number(scaleInput.value) / 100 }), {
      sync: true,
      interactive: true,
    });
  });
  shadowToggle.addEventListener('change', () => {
    applyState(updateShadow(state, { enabled: shadowToggle.checked }), {
      sync: true,
      interactive: true,
    });
  });
  shadowOpacityInput.addEventListener('input', () => {
    applyState(updateShadow(state, { opacity: Number(shadowOpacityInput.value) / 100 }), {
      sync: true,
      interactive: true,
    });
  });
  shadowBlurInput.addEventListener('input', () => {
    applyState(updateShadow(state, { blur: Number(shadowBlurInput.value) / 100 }), {
      sync: true,
      interactive: true,
    });
  });
  shadowAngleInput.addEventListener('input', () => {
    applyState(updateShadow(state, { angle: Number(shadowAngleInput.value) }), {
      sync: true,
      interactive: true,
    });
  });
  shadowDistanceInput.addEventListener('input', () => {
    applyState(updateShadow(state, { offset: Number(shadowDistanceInput.value) / 100 }), {
      sync: true,
      interactive: true,
    });
  });
  shadowBaseInput.addEventListener('input', () => {
    applyState(updateShadow(state, { base: Number(shadowBaseInput.value) / 100 }), {
      sync: true,
      interactive: true,
    });
  });
  fitSelect.addEventListener('change', () => {
    applyState(updateAdjustments(state, { fit: fitSelect.value === 'contain' ? 'contain' : 'cover' }), { sync: true });
  });
  backdropInput.addEventListener('input', () => {
    applyState(setBackdrop(state, backdropInput.value), { sync: true });
  });
  resetBtn.addEventListener('click', () => {
    applyState(resetAdjustments(state), { sync: true, force: true });
    setStatus('Positioning reset.');
  });
  sizeSelect.addEventListener('change', () => {
    applyState(setSizePreset(state, sizeSelect.value), { sync: true, force: true });
  });
  formatSelect.addEventListener('change', () => {
    applyState(setSceneFormat(state, formatSelect.value as SceneEditorState['format'], sceneFormatSupported('webp-scene')), { sync: true });
    setStatus(sceneFormatInfo(state.format).description);
  });
  customBtn.addEventListener('click', () => customFileInput.click());
  customFileInput.addEventListener('change', () => {
    const file = customFileInput.files?.[0];
    customFileInput.value = '';
    if (file) void useCustomBackground(file);
  });
  customClearBtn.addEventListener('click', () => {
    clearCustomBackground();
    lastKey = '';
    setStatus('Custom background removed.');
    scheduleRender(true);
  });
  effectsToggle.addEventListener('change', () => {
    applyState(updateEffectsEnabled(state, effectsToggle.checked), { sync: true, force: true });
    setStatus(effectsToggle.checked ? 'Effects on.' : 'Effects off — values kept.');
  });
  effectsResetBtn.addEventListener('click', () => {
    applyState(resetSceneEffects(state), { sync: true, force: true });
    setStatus('Effects reset.');
  });
  for (const { spec, input } of effectControls.values()) {
    input.addEventListener('input', () => setEffectValue(spec.id, Number(input.value)));
  }
  menus.effects.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const reset = target.closest<HTMLElement>('[data-effect-reset]');
    const id = reset?.dataset.effectReset;
    if (!id) return;
    applyState(resetSceneEffect(state, id), { sync: true, force: true });
  });
  effectsCompareBtn.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    setComparing(true);
    try {
      effectsCompareBtn.setPointerCapture(event.pointerId);
    } catch {
      /* synthetic pointer events have no active pointer to capture */
    }
  });
  effectsCompareBtn.addEventListener('pointerup', () => setComparing(false));
  effectsCompareBtn.addEventListener('pointercancel', () => setComparing(false));
  effectsCompareBtn.addEventListener('keydown', (event) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    setComparing(true);
  });
  effectsCompareBtn.addEventListener('keyup', (event) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    setComparing(false);
  });
  effectsCompareBtn.addEventListener('blur', () => setComparing(false));

  downloadBtn.addEventListener('click', () => void exportScene());
  drawerCloseBtn.addEventListener('click', () => options.onCloseDrawer?.());
  clearBtn.addEventListener('click', () => options.onExit?.());

  function refreshProduct(force = false): void {
    if (disposed) return;
    const product = options.getProduct();
    if (product === productSource && !force) {
      updateExportAvailability();
      return;
    }
    productSource = product;
    productRevision += 1;
    // A scene rendered for the previous cut-out must not count as available.
    renderCount = 0;
    lastKey = '';
    closePreviewProduct();
    updateExportAvailability();
    if (!product) {
      showStageMessage('Process a photo first — your cut-out appears here.');
      return;
    }
    showStageMessage(null);
    scheduleRender(true);
  }

  function getPresetSettings(): ScenePresetSettings {
    return {
      sceneId: state.sceneId,
      adjustments: {
        ...state.adjustments,
        shadow: { ...state.adjustments.shadow },
      },
      backdrop: state.backdrop,
      sizePresetId: state.sizePresetId,
      format: state.format,
      effects: {
        enabled: state.effects.enabled,
        activeLookId: state.effects.activeLookId,
        lighting: { ...state.effects.lighting },
        tone: { ...state.effects.tone },
        finishing: { ...state.effects.finishing },
      },
      customBackground:
        customBackground && customBackgroundSessionId
          ? { name: customBackgroundName ?? 'Custom background', sessionId: customBackgroundSessionId }
          : null,
    };
  }

  function applyPresetSettings(settings: ScenePresetSettings): void {
    const resolvedScene = sceneById(settings.sceneId)?.id ?? initialSceneState().sceneId;
    const next: SceneEditorState = {
      ...state,
      sceneId: resolvedScene,
      adjustments: clampAdjustments({
        ...settings.adjustments,
        shadow: { ...settings.adjustments.shadow },
      }),
      backdrop: settings.backdrop,
      sizePresetId: sizePresetById(settings.sizePresetId).id,
      format: normalizeSceneFormat(settings.format, sceneFormatSupported('webp-scene')),
      effects: clampEffects(settings.effects),
    };
    let customNotice = '';
    if (settings.customBackground) {
      if (!customBackground || customBackgroundSessionId !== settings.customBackground.sessionId) {
        if (customBackground) clearCustomBackground();
        customNotice = `Custom background "${settings.customBackground.name}" is session-only — using catalogue scene.`;
      }
    } else if (customBackground) {
      clearCustomBackground();
    }
    lastKey = '';
    applyState(next, { sync: true, force: true });
    updateGallerySelection();
    updateCategoryButtons();
    const sceneName = sceneById(resolvedScene)?.name ?? resolvedScene;
    presetStatusEl.textContent = customNotice || `Applied "${sceneName}".`;
    setStatus(customNotice || `${sceneName} preset applied.`);
  }

  function refreshPresets(selectId?: string): void {
    const presets = store.list('scene');
    const prev = selectId ?? presetSelect.value;
    presetSelect.innerHTML = '';
    if (presets.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No saved scene presets';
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

  presetApplyBtn.addEventListener('click', () => {
    const id = presetSelect.value;
    if (!id) return;
    const preset = store.get(id);
    if (!preset || preset.kind !== 'scene') return;
    applyPresetSettings(preset.settings);
    presetStatusEl.textContent = `Applied "${preset.name}".`;
    log(`Scene preset applied: ${preset.name}`);
  });

  presetSaveBtn.addEventListener('click', () => {
    const fallbackName = customBackgroundName
      ? `Custom · ${customBackgroundName.replace(/\.[^.]+$/, '')}`
      : currentScene().name;
    const name = presetNameInput.value.trim() || fallbackName;
    const saved = store.create('scene', name, getPresetSettings());
    presetNameInput.value = '';
    refreshPresets(saved.id);
    presetStatusEl.textContent = `Saved "${saved.name}".`;
    options.onPresetSaved?.();
    log(`Scene preset saved: ${saved.name}`);
  });

  updateRootData();
  syncControls();
  updateExportAvailability();
  updateCustomUi();
  refreshPresets();

  return {
    open(): void {
      if (disposed) return;
      open = true;
      if (!galleryBuilt) buildCatalog();
      updateRootData();
      updateGallerySelection();
      updateCategoryButtons();
      syncEffectsControls();
      updateStageMeta();
      refreshPresets();
      refreshProduct();
      scheduleRender(true);
    },
    close(): void {
      open = false;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      updateRootData();
    },
    isOpen: () => open,
    hasScene: () => Boolean(productSource) && renderCount > 0,
    refreshProduct,
    getPresetSettings,
    applyPresetSettings,
    refreshPresets,
    renderFrame,
    dispose(): void {
      disposed = true;
      open = false;
      if (rafId) cancelAnimationFrame(rafId);
      closePreviewProduct();
      clearCustomBackground();
      assets.clear();
    },
  };
}
