// Smart Scenes, Shadow & Photography Effects panel embedded inside the
// unified Photo workspace. Owns scene gallery, custom background upload,
// product placement, silhouette shadow, non-destructive photography effects,
// and live Canvas 2D compositing onto #sceneStage.
//
// Scene, Shadow, and Photography Effects all start OFF by default and appear
// as toggleable layers in the Photo sidebar's Layers block.

import {
  SCENE_CATEGORY_LABELS,
  SCENE_CATEGORY_OPTIONS,
  filterScenes,
  sceneById,
  sceneCardState,
  type Scene,
  type SceneCategoryFilter,
  type ScenePlacement,
  type SceneShadow,
} from './catalog';
import { SceneAssetCache } from './assets';
import { composeScene, type SceneImage } from './compositor';
import { createCanvasSurface, drawScene, type SceneDrawInput } from './scene-render';
import {
  DEFAULT_SHADOW_COLOR,
  clampAdjustments,
  productRect,
  resolveOutputSize,
  sizePresetById,
} from './placement';
import type { ScenePresetSettings } from '../automation/preset-types';
import {
  applyEffectsLook,
  initialSceneState,
  normalizeSceneFormat,
  resetSceneEffect,
  resetSceneEffects,
  sceneRenderKey,
  selectCategory,
  selectScene,
  setBackdrop,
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
import { sceneFormatSupported } from './scene-export';
import { SCENE_SIZE_PRESETS } from './placement';
import { toRgba, type BackgroundChoice } from '../background-removal/background-color';

export interface PhotoBackgroundContext {
  background: BackgroundChoice;
  bgVisible: boolean;
  productVisible: boolean;
  /** True while an inline product tool owns the visible cut-out. */
  hideProduct?: boolean;
}

export interface SceneCompositeSummary {
  sceneEnabled: boolean;
  shadowEnabled: boolean;
  effectsEnabled: boolean;
  /** Layer-eye state; hidden layers keep their tool enabled. */
  sceneVisible: boolean;
  shadowVisible: boolean;
  effectsVisible: boolean;
  sceneLabel: string;
  lookLabel: string;
  /** Thumbnail of the scene actually shown, for the Photo layer swatch. */
  sceneThumbnail: string;
}

export interface ScenePanelOptions {
  /** Container for the scene categories, gallery, custom upload, and packs. */
  root: HTMLElement;
  /** Preview stage overlaid in #outputBox when any composite layer is active. */
  stage: HTMLElement;
  /** Tool containers inside the unified Photo sidebar. */
  menus: {
    adjust: HTMLElement;
    shadow: HTMLElement;
    background: HTMLElement;
    effects: HTMLElement;
    export?: HTMLElement;
  };
  /** The current transparent cut-out, or null before the first result. */
  getProduct: () => HTMLCanvasElement | null;
  /** Current Photo-level background choice and layer visibility flags. */
  getPhotoBackground?: () => PhotoBackgroundContext;
  /** Fires whenever composite layer flags or selections change. */
  onStateChange?: (summary: SceneCompositeSummary) => void;
  /** Called after a successful composite draw (including hidden compare renders). */
  onRender?: () => void;
  /** Optional legacy callback kept for caller compatibility. */
  onCloseDrawer?: () => void;
  /** Triggered by "Remove scene". */
  onExit?: () => void;
  log?: (message: string) => void;
}

export interface ScenePanel {
  open(): void;
  close(): void;
  isOpen(): boolean;
  /** True when at least one of Scene, Shadow, or Photography Effects is enabled. */
  isCompositeActive(): boolean;
  isSceneEnabled(): boolean;
  isShadowEnabled(): boolean;
  isEffectsEnabled(): boolean;
  isSceneVisible(): boolean;
  isShadowVisible(): boolean;
  isEffectsVisible(): boolean;
  setSceneEnabled(enabled: boolean): void;
  setShadowEnabled(enabled: boolean): void;
  setEffectsEnabled(enabled: boolean): void;
  setSceneVisible(visible: boolean): void;
  setShadowVisible(visible: boolean): void;
  setEffectsVisible(visible: boolean): void;
  getSummary(): SceneCompositeSummary;
  /** Product rect inside the current preview frame, for inline editor overlays. */
  getProductRect(): { x: number; y: number; width: number; height: number } | null;
  /** Last rendered composite canvas, even while the stage is hidden for compare. */
  getSnapshot(): HTMLCanvasElement | null;
  /** True once a composite has rendered for the current product. */
  hasScene(): boolean;
  /** Re-reads the scene thumbnails and backgrounds (e.g. after an offline load). */
  reloadAssets(): void;
  /** Re-reads the cut-out (`force` invalidates cached preview bitmap). */
  refreshProduct(force?: boolean): void;
  /** Serialises scene/shadow/effects settings for Automation presets. */
  getPresetSettings(): ScenePresetSettings;
  /** Applies a saved preset payload from Automation. */
  applyPresetSettings(settings: ScenePresetSettings, enableScene?: boolean): void;
  /** Renders the active composite (Scene / Shadow / Effects) at exact px size. */
  renderFrame(width: number, height: number): Promise<HTMLCanvasElement | null>;
  dispose(): void;
}

const PREVIEW_MAX_SIDE = 960;
const PREVIEW_PRODUCT_MAX_SIDE = 1200;

const PHOTO_STANDALONE_PLACEMENT: ScenePlacement = {
  x: 0.5,
  y: 0.5,
  maxWidth: 0.94,
  maxHeight: 0.94,
};

const PHOTO_STANDALONE_SHADOW: SceneShadow = {
  enabled: false,
  blur: 18,
  offsetX: 12,
  offsetY: 16,
  opacity: 0.34,
};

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
    <div class="sceneSectionControls">
      <div class="sceneMenuHead">
        <span class="sceneMenuSub">Static environments</span>
        <label class="sceneSwitch">
          <input id="sceneLayerToggle" type="checkbox" />
          <span class="sceneSwitchTrack" aria-hidden="true"></span>
          <span id="sceneLayerSwitchText" class="sceneSwitchText">Off</span>
        </label>
      </div>
      <div id="sceneCategories" class="sceneCategories" role="group" aria-label="Filter scenes by category"></div>
      <div class="sceneScroll">
        <div id="sceneGallery" class="sceneGallery" role="group" aria-label="Free scenes"></div>

        <div class="sceneCustomUpload">
          <input id="sceneCustomFile" type="file" accept="image/png,image/jpeg,image/webp" hidden />
          <button id="sceneCustomBtn" type="button" class="sceneCustomBtn">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-upload" /></svg>
            <span>Use a background from my device</span>
          </button>
          <button id="sceneCustomClear" type="button" class="sceneCustomClear" hidden>Remove custom background</button>
          <p class="sceneCustomHint">PNG, JPG or WebP. Stays in this browser session.</p>
        </div>
      </div>
      <p id="sceneStatus" class="sceneStatus" role="status" aria-live="polite"></p>
    </div>
  `;
}

function adjustMenuTemplate(): string {
  return `
    <div class="sceneMenuHead">
      <h5>Placement &amp; scale</h5>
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
  `;
}

function shadowMenuTemplate(): string {
  return `
    <div class="sceneMenuHead">
      <h5>Cast shadow</h5>
      <label class="sceneSwitch">
        <input id="sceneShadowToggle" type="checkbox" />
        <span class="sceneSwitchTrack" aria-hidden="true"></span>
        <span id="sceneShadowSwitchText" class="sceneSwitchText">Off</span>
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
    <div class="sceneControl">
      <div class="sceneControlLabel"><label for="sceneShadowColor">Colour</label><span id="sceneShadowColorValue" class="sceneControlValue">#000000</span></div>
      <div class="sceneColorRow">
        <input id="sceneShadowColor" type="color" value="#000000" />
        <button id="sceneShadowColorDefault" type="button" class="sceneResetBtn" title="Reset to the default black shadow">Default</button>
      </div>
    </div>
    <p class="sceneMenuHint">Base flattens the shadow onto the product silhouette. Colour tints it; black is the default.</p>
  `;
}

function backgroundMenuTemplate(): string {
  return `
    <div class="sceneMenuHead"><h5>Frame &amp; fit</h5></div>
    <label class="sceneField" for="sceneSize">
      <span>Canvas ratio</span>
      <select id="sceneSize" class="sceneSelect"></select>
    </label>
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
    <button id="sceneClear" type="button" class="sceneClearBtn">Disable scene layer</button>
  `;
}

interface EffectSliderSpec {
  id: EffectSliderId;
  label: string;
  min: number;
  max: number;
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
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-reset" /></svg>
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
    <div class="sceneEffectsToolbar">
      <label class="sceneSwitch">
        <input id="sceneEffectsToggle" type="checkbox" />
        <span class="sceneSwitchTrack" aria-hidden="true"></span>
        <span id="sceneEffectsSwitchText" class="sceneSwitchText">Off</span>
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
  if (menus.export) menus.export.innerHTML = '';

  const must = <T extends HTMLElement>(id: string): T => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Scene panel element missing: #${id}`);
    return el as T;
  };

  const stageEl = stage;
  const canvas = must<HTMLCanvasElement>('sceneCanvas');
  const emptyEl = must<HTMLElement>('sceneEmpty');
  const statusEl = must<HTMLElement>('sceneStatus');
  const sceneLayerToggle = must<HTMLInputElement>('sceneLayerToggle');
  const sceneLayerSwitchText = must<HTMLElement>('sceneLayerSwitchText');
  const categoriesEl = must<HTMLElement>('sceneCategories');
  const galleryEl = must<HTMLElement>('sceneGallery');
  const customFileInput = must<HTMLInputElement>('sceneCustomFile');
  const customBtn = must<HTMLButtonElement>('sceneCustomBtn');
  const customClearBtn = must<HTMLButtonElement>('sceneCustomClear');
  const sizeSelect = must<HTMLSelectElement>('sceneSize');
  const resetBtn = must<HTMLButtonElement>('sceneReset');
  const clearBtn = must<HTMLButtonElement>('sceneClear');
  const posXInput = must<HTMLInputElement>('scenePosX');
  const posYInput = must<HTMLInputElement>('scenePosY');
  const scaleInput = must<HTMLInputElement>('sceneScale');
  const shadowToggle = must<HTMLInputElement>('sceneShadowToggle');
  const shadowSwitchText = must<HTMLElement>('sceneShadowSwitchText');
  const shadowOpacityInput = must<HTMLInputElement>('sceneShadowOpacity');
  const shadowBlurInput = must<HTMLInputElement>('sceneShadowBlur');
  const shadowAngleInput = must<HTMLInputElement>('sceneShadowAngle');
  const shadowDistanceInput = must<HTMLInputElement>('sceneShadowDistance');
  const shadowBaseInput = must<HTMLInputElement>('sceneShadowBase');
  const shadowColorInput = must<HTMLInputElement>('sceneShadowColor');
  const shadowColorDefaultBtn = must<HTMLButtonElement>('sceneShadowColorDefault');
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
  const shadowColorValue = must<HTMLElement>('sceneShadowColorValue');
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

  // Scene, Shadow, and Photography Effects all start DISABLED by default.
  const baseInitial = initialSceneState();
  let state: SceneEditorState = {
    ...baseInitial,
    adjustments: {
      ...baseInitial.adjustments,
      shadow: { ...baseInitial.adjustments.shadow, enabled: false },
    },
    effects: {
      ...baseInitial.effects,
      enabled: false,
    },
  };
  let sceneEnabled = false;
  let sceneVisible = true;
  let shadowVisible = true;
  let effectsVisible = true;
  let open = false;
  let disposed = false;
  let galleryBuilt = false;
  let renderToken = 0;
  let rafId = 0;
  let lastKey = '';
  let renderCount = 0;
  let comparing = false;
  let galleryRetry = 0;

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

  function isCompositeActive(): boolean {
    return sceneEnabled || state.adjustments.shadow.enabled || state.effects.enabled;
  }

  function getSummary(): SceneCompositeSummary {
    const scene = currentScene();
    return {
      sceneEnabled,
      shadowEnabled: state.adjustments.shadow.enabled,
      effectsEnabled: state.effects.enabled,
      sceneVisible,
      shadowVisible,
      effectsVisible,
      sceneLabel: customBackground ? (customBackgroundName ?? 'Custom') : scene.name,
      lookLabel: effectsLookLabel(state.effects),
      sceneThumbnail: customBackground
        ? (customBackgroundUrl ?? scene.thumbnail)
        : scene.thumbnail,
    };
  }

  function getProductRect(): { x: number; y: number; width: number; height: number } | null {
    const product = productSource;
    if (!product || product.width <= 0 || product.height <= 0) return null;
    const size = previewSize();
    const layerCtx = resolveLayerComposeContext(options.getPhotoBackground?.());
    return productRect(
      layerCtx.placement,
      state.adjustments,
      size.width,
      size.height,
      product.width / product.height,
    );
  }

  function notifyStateChange(): void {
    options.onStateChange?.(getSummary());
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
      sceneEnabled = true;
      sceneVisible = true;
      lastKey = '';
      updateCustomUi();
      syncControls();
      notifyStateChange();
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

  function resolvedFrameDimensions(): { width: number; height: number } {
    if (sceneEnabled && sceneVisible) return resolveOutputSize(state.sizePresetId);
    const p = productSource;
    if (p && p.width > 0 && p.height > 0) {
      return { width: p.width, height: p.height };
    }
    return resolveOutputSize(state.sizePresetId);
  }

  function updateStageMeta(): void {
    const size = resolvedFrameDimensions();
    canvas.style.aspectRatio = `${size.width} / ${size.height}`;
  }

  function syncControls(): void {
    const a = state.adjustments;
    sceneLayerToggle.checked = sceneEnabled;
    sceneLayerSwitchText.textContent = sceneEnabled ? 'On' : 'Off';
    clearBtn.disabled = !sceneEnabled;
    fitSelect.disabled = !sceneEnabled;
    sizeSelect.disabled = !sceneEnabled;
    backdropInput.disabled = !sceneEnabled;
    posXInput.value = String(Math.round(a.offsetX * 100));
    posYInput.value = String(Math.round(a.offsetY * 100));
    scaleInput.value = String(Math.round(a.scale * 100));
    shadowToggle.checked = a.shadow.enabled;
    shadowSwitchText.textContent = a.shadow.enabled ? 'On' : 'Off';
    shadowOpacityInput.value = String(Math.round(a.shadow.opacity * 100));
    shadowBlurInput.value = String(Math.round(a.shadow.blur * 100));
    shadowAngleInput.value = String(Math.round(a.shadow.angle));
    shadowDistanceInput.value = String(Math.round(a.shadow.offset * 100));
    shadowBaseInput.value = String(Math.round(a.shadow.base * 100));
    shadowColorInput.value = a.shadow.color;
    fitSelect.value = a.fit;
    backdropInput.value = state.backdrop;
    sizeSelect.value = state.sizePresetId;
    posXValue.textContent = `${Math.round(a.offsetX * 100)}`;
    posYValue.textContent = `${Math.round(a.offsetY * 100)}`;
    scaleValue.textContent = `${Math.round(a.scale * 100)}%`;
    shadowOpacityValue.textContent = `${Math.round(a.shadow.opacity * 100)}%`;
    shadowBlurValue.textContent = `${Math.round(a.shadow.blur * 100)}%`;
    shadowAngleValue.textContent = `${a.shadow.angle > 0 ? '+' : ''}${Math.round(a.shadow.angle)}°`;
    shadowDistanceValue.textContent = `${Math.round(a.shadow.offset * 100)}%`;
    shadowBaseValue.textContent = `${Math.round(a.shadow.base * 100)}%`;
    shadowColorValue.textContent = a.shadow.color.toUpperCase();
    shadowOpacityInput.disabled = !a.shadow.enabled;
    shadowBlurInput.disabled = !a.shadow.enabled;
    shadowAngleInput.disabled = !a.shadow.enabled;
    shadowDistanceInput.disabled = !a.shadow.enabled;
    shadowBaseInput.disabled = !a.shadow.enabled;
    shadowColorInput.disabled = !a.shadow.enabled;
    shadowColorDefaultBtn.disabled = !a.shadow.enabled;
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
    effectsSwitchText.textContent = effects.enabled ? 'On' : 'Off';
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
    let next = applyEffectsLook(state, lookId);
    if (!next.effects.enabled) {
      next = updateEffectsEnabled(next, true);
    }
    if (next === state) return;
    applyState(next, { sync: true, force: true });
    const preset = LOOK_PRESETS.find((item) => item.id === lookId);
    if (preset) {
      setStatus(`${preset.label} applied.`);
      log(`Photography effects: ${preset.label}`);
    }
  }

  function setEffectValue(id: EffectSliderId, value: number): void {
    let next =
      id in state.effects.tone
        ? updateEffectsTone(state, { [id]: value } as Partial<ToneControls>)
        : id in state.effects.lighting
          ? updateEffectsLighting(state, { [id]: value } as Partial<LightingControls>)
          : updateEffectsFinishing(state, { [id]: value } as Partial<FinishingControls>);
    if (!next.effects.enabled) {
      next = updateEffectsEnabled(next, true);
    }
    applyState(next, { sync: true });
  }

  function setComparing(value: boolean): void {
    if (comparing === value) return;
    comparing = value;
    effectsCompareBtn.setAttribute('aria-pressed', String(value));
    effectsCompareBtn.classList.toggle('is-active', value);
    if (open && isCompositeActive()) scheduleRender(true);
  }

  function updateRootData(): void {
    root.dataset.sceneId = state.sceneId;
    root.dataset.sceneEnabled = String(sceneEnabled);
    root.dataset.sceneVisible = String(sceneVisible);
    root.dataset.shadowVisible = String(shadowVisible);
    root.dataset.effectsVisible = String(effectsVisible);
    root.dataset.category = state.category;
    root.dataset.format = state.format;
    root.dataset.size = state.sizePresetId;
    root.dataset.effects = state.effects.enabled ? 'on' : 'off';
    root.dataset.shadow = state.adjustments.shadow.enabled ? 'on' : 'off';
    root.dataset.look = state.effects.activeLookId ?? 'custom';
    root.dataset.renders = String(renderCount);
    root.dataset.open = String(open);
  }

  function applyState(
    next: SceneEditorState,
    opts: { sync?: boolean; force?: boolean; interactive?: boolean } = {},
  ): void {
    if (next === state && !opts.force) return;
    state = next;
    updateRootData();
    if (opts.sync) syncControls();
    else updateStageMeta();
    notifyStateChange();
    if (open && isCompositeActive()) {
      if (opts.interactive) scheduleInteractiveRender();
      else scheduleRender(opts.force === true);
    } else if (open) {
      renderToken += 1;
      setLoading(false);
    }
  }

  function setSceneEnabled(enabled: boolean): void {
    if (sceneEnabled === enabled) return;
    sceneEnabled = enabled;
    if (enabled) sceneVisible = true;
    lastKey = '';
    updateRootData();
    syncControls();
    notifyStateChange();
    if (open && isCompositeActive()) scheduleRender(true);
  }

  function setSceneVisible(visible: boolean): void {
    if (sceneVisible === visible) return;
    sceneVisible = visible;
    lastKey = '';
    updateRootData();
    updateStageMeta();
    notifyStateChange();
    if (open && isCompositeActive()) scheduleRender(true);
  }

  function setShadowVisible(visible: boolean): void {
    if (shadowVisible === visible) return;
    shadowVisible = visible;
    lastKey = '';
    updateRootData();
    notifyStateChange();
    if (open && isCompositeActive()) scheduleRender(true);
  }

  function setEffectsVisible(visible: boolean): void {
    if (effectsVisible === visible) return;
    effectsVisible = visible;
    lastKey = '';
    updateRootData();
    notifyStateChange();
    if (open && isCompositeActive()) scheduleRender(true);
  }

  function setShadowEnabled(enabled: boolean): void {
    if (state.adjustments.shadow.enabled === enabled) return;
    if (enabled) shadowVisible = true;
    lastKey = '';
    applyState(updateShadow(state, { enabled }), { sync: true, force: true });
  }

  function setEffectsEnabled(enabled: boolean): void {
    if (state.effects.enabled === enabled) return;
    if (enabled) effectsVisible = true;
    lastKey = '';
    applyState(updateEffectsEnabled(state, enabled), { sync: true, force: true });
  }

  // ——— Gallery ———

  function updateCategoryButtons(): void {
    for (const button of categoriesEl.querySelectorAll<HTMLButtonElement>('.sceneCategory')) {
      button.setAttribute('aria-pressed', String(button.dataset.category === state.category));
    }
  }

  function updateGallerySelection(): void {
    for (const card of galleryEl.querySelectorAll<HTMLButtonElement>('.sceneCard')) {
      const selected = sceneEnabled && card.dataset.sceneId === state.sceneId;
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
      card.setAttribute('aria-pressed', String(sceneEnabled && scene.id === state.sceneId));
      card.title =
        cardState === 'unavailable'
          ? `${scene.name} — background image unavailable`
          : `${scene.name} · ${SCENE_CATEGORY_LABELS[scene.category]}`;

      const thumb = createEl('span', 'sceneCardThumb');
      const img = document.createElement('img');
      img.src = galleryRetry ? `${scene.thumbnail}?retry=${galleryRetry}` : scene.thumbnail;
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
      check.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#icon-check" /></svg>';

      card.append(thumb, body, check);
      if (cardState === 'free') {
        card.addEventListener('click', () => chooseScene(scene.id));
      }
      if (sceneEnabled && scene.id === state.sceneId) card.classList.add('is-selected');
      galleryEl.appendChild(card);
    }
    galleryEl.dataset.count = String(scenes.length);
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
    const enabling = !sceneEnabled;
    sceneEnabled = true;
    sceneVisible = true;
    if (customBackground) {
      clearCustomBackground();
      lastKey = '';
    }
    if (next === state && !enabling) {
      updateGallerySelection();
      return;
    }
    lastKey = '';
    applyState(next, { sync: true, force: true });
    updateGallerySelection();
    const scene = sceneById(sceneId);
    setStatus(scene ? `${scene.name} applied.` : '');
    if (scene) log(`Scene: ${scene.name} (${SCENE_CATEGORY_LABELS[scene.category]})`);
  }

  // ——— Preview ———

  function previewSize(): { width: number; height: number } {
    const size = resolvedFrameDimensions();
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

  function resolveLayerComposeContext(photoBg: PhotoBackgroundContext | undefined): {
    transparent: boolean;
    backdrop: string;
    placement: ScenePlacement;
    shadow: SceneShadow;
  } {
    if (sceneEnabled && sceneVisible) {
      const scene = currentScene();
      return {
        transparent: false,
        backdrop: state.backdrop,
        placement: scene.placement,
        shadow: shadowVisible ? scene.shadow : { ...scene.shadow, enabled: false },
      };
    }
    const bgVisible = photoBg?.bgVisible ?? true;
    const choice = photoBg?.background;
    const hasSolidColor = bgVisible && choice && choice.kind === 'color' && choice.alpha > 0;
    return {
      transparent: !hasSolidColor,
      backdrop: hasSolidColor ? toRgba(choice) : state.backdrop,
      placement: PHOTO_STANDALONE_PLACEMENT,
      shadow: shadowVisible ? PHOTO_STANDALONE_SHADOW : { ...PHOTO_STANDALONE_SHADOW, enabled: false },
    };
  }

  function compositeKey(renderState: SceneEditorState, width: number, height: number, photoBg?: PhotoBackgroundContext): string {
    const bgKey = photoBg
      ? `${photoBg.bgVisible ? 1 : 0}:${photoBg.productVisible ? 1 : 0}:${photoBg.hideProduct ? 1 : 0}:${photoBg.background.kind}:${photoBg.background.hex}:${photoBg.background.alpha}`
      : 'default';
    return `${sceneEnabled ? 'scene' : 'photo'}|${sceneVisible ? 1 : 0}|${shadowVisible ? 1 : 0}|${effectsVisible ? 1 : 0}|${bgKey}|${customBackgroundSessionId ?? ''}|${sceneRenderKey(renderState, width, height, productRevision)}`;
  }

  async function renderPreview(force: boolean): Promise<void> {
    if (disposed || !open || !isCompositeActive()) return;
    const product = productSource;
    if (!product) {
      showStageMessage('Process a photo first — your cut-out appears here.');
      return;
    }
    showStageMessage(null);
    const size = previewSize();
    const renderState = comparing
      ? { ...state, effects: { ...state.effects, enabled: false } }
      : effectsVisible
        ? state
        : { ...state, effects: { ...state.effects, enabled: false } };
    const photoBg = options.getPhotoBackground?.();
    const key = compositeKey(renderState, size.width, size.height, photoBg);
    if (!force && key === lastKey) return;
    const token = ++renderToken;
    setLoading(true);

    const scene = currentScene();
    const background = sceneEnabled && sceneVisible
      ? (customBackground ?? (await assets.get(scene.background)))
      : null;
    if (token !== renderToken || disposed) return;
    if (sceneEnabled && sceneVisible && !background) {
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

    const layerCtx = resolveLayerComposeContext(photoBg);

    try {
      const scratch = document.createElement('canvas');
      const result = await composeScene(scratch, {
        width: size.width,
        height: size.height,
        product: productImage,
        background,
        placement: layerCtx.placement,
        adjustments: state.adjustments,
        shadow: layerCtx.shadow,
        backdrop: layerCtx.backdrop,
        transparent: layerCtx.transparent,
        effects: renderState.effects,
        hideProduct: photoBg?.hideProduct === true || photoBg?.productVisible === false,
      });
      if (token !== renderToken || disposed) return;
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not create a 2D canvas context');
      ctx.clearRect(0, 0, size.width, size.height);
      if (photoBg?.productVisible !== false || (sceneEnabled && sceneVisible)) {
        ctx.drawImage(scratch, 0, 0);
      } else if (!layerCtx.transparent) {
        ctx.fillStyle = layerCtx.backdrop;
        ctx.fillRect(0, 0, size.width, size.height);
      }
      lastKey = key;
      renderCount += 1;
      root.dataset.renderMode = result.mode;
      root.dataset.renderMs = result.ms.toFixed(1);
      updateRootData();
      const output = resolvedFrameDimensions();
      const modeLabel = sceneEnabled && sceneVisible
        ? (customBackground ? 'Custom background' : scene.name)
        : [
            shadowVisible && state.adjustments.shadow.enabled ? 'Shadow' : '',
            effectsVisible && state.effects.enabled ? effectsLookLabel(state.effects) : '',
          ]
            .filter(Boolean)
            .join(' + ');
      setStatus(`${modeLabel || 'Photo'} · ${output.width} × ${output.height}`);
      options.onRender?.();
    } catch (err) {
      showStageMessage('The preview could not be rendered.');
      setStatus(err instanceof Error ? err.message : 'Composite failed.');
    } finally {
      if (token === renderToken) setLoading(false);
    }
  }

  function renderInteractiveFrame(): void {
    if (disposed || !open || !isCompositeActive()) return;
    const product = productSource;
    if (!product) return;
    const scene = currentScene();
    const background = sceneEnabled && sceneVisible
      ? (customBackground ?? assets.peek(scene.background))
      : null;
    if (sceneEnabled && sceneVisible && !background) {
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
      : effectsVisible
        ? state
        : { ...state, effects: { ...state.effects, enabled: false } };
    const photoBg = options.getPhotoBackground?.();
    const layerCtx = resolveLayerComposeContext(photoBg);
    const key = compositeKey(renderState, size.width, size.height, photoBg);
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
        background: background as CanvasImageSource | null,
        backgroundWidth: background?.width ?? 0,
        backgroundHeight: background?.height ?? 0,
        placement: layerCtx.placement,
        adjustments: state.adjustments,
        shadow: layerCtx.shadow,
        backdrop: layerCtx.backdrop,
        transparent: layerCtx.transparent,
        effects: renderState.effects,
        hideProduct: photoBg?.hideProduct === true || photoBg?.productVisible === false,
      };
      drawScene(ctx, input, createCanvasSurface);
      lastKey = key;
      renderCount += 1;
      root.dataset.renderMode = 'interactive';
      root.dataset.renderMs = '0.0';
      updateRootData();
      options.onRender?.();
    } catch {
      scheduleRender(true);
    }
  }

  function scheduleInteractiveRender(): void {
    if (!open || disposed || !isCompositeActive()) return;
    renderToken += 1;
    setLoading(false);
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      renderInteractiveFrame();
    });
  }

  function scheduleRender(force = false): void {
    if (!open || disposed || !isCompositeActive()) return;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      void renderPreview(force);
    });
  }

  // ——— Drag to place ———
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
    if (!open || !productSource || !isCompositeActive() || event.button !== 0) return;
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

  /**
   * Composites the active state (Scene + Shadow + Photography Effects, or Photo
   * backdrop + Shadow/Effects) at an arbitrary size for Export.
   */
  async function renderFrame(width: number, height: number): Promise<HTMLCanvasElement | null> {
    refreshProduct();
    const product = productSource;
    if (!product) return null;
    const scene = currentScene();
    const background = sceneEnabled && sceneVisible
      ? (customBackground ?? (await assets.get(scene.background)))
      : null;
    if (sceneEnabled && sceneVisible && !background) return null;
    const photoBg = options.getPhotoBackground?.();
    const layerCtx = resolveLayerComposeContext(photoBg);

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
        placement: layerCtx.placement,
        adjustments: state.adjustments,
        shadow: layerCtx.shadow,
        backdrop: layerCtx.backdrop,
        transparent: layerCtx.transparent,
        effects: effectsVisible ? state.effects : { ...state.effects, enabled: false },
        hideProduct: photoBg?.hideProduct === true || photoBg?.productVisible === false,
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

  sceneLayerToggle.addEventListener('change', () => {
    setSceneEnabled(sceneLayerToggle.checked);
    updateGallerySelection();
    setStatus(sceneEnabled ? `${currentScene().name} enabled.` : 'Scene layer off.');
  });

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
    setShadowEnabled(shadowToggle.checked);
    setStatus(shadowToggle.checked ? 'Shadow layer on.' : 'Shadow layer off.');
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
  shadowColorInput.addEventListener('input', () => {
    applyState(updateShadow(state, { color: shadowColorInput.value }), {
      sync: true,
      interactive: true,
      force: true,
    });
  });
  shadowColorDefaultBtn.addEventListener('click', () => {
    applyState(updateShadow(state, { color: DEFAULT_SHADOW_COLOR }), { sync: true, force: true });
    setStatus('Shadow colour reset to default.');
  });
  fitSelect.addEventListener('change', () => {
    applyState(updateAdjustments(state, { fit: fitSelect.value === 'contain' ? 'contain' : 'cover' }), { sync: true });
  });
  backdropInput.addEventListener('input', () => {
    applyState(setBackdrop(state, backdropInput.value), { sync: true });
  });
  resetBtn.addEventListener('click', () => {
    const prevShadowEnabled = state.adjustments.shadow.enabled;
    const reset = updateShadow(resetAdjustments(state), { enabled: prevShadowEnabled });
    applyState(reset, { sync: true, force: true });
    setStatus('Positioning reset.');
  });
  sizeSelect.addEventListener('change', () => {
    applyState(setSizePreset(state, sizeSelect.value), { sync: true, force: true });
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
    notifyStateChange();
    setStatus('Custom background removed.');
    scheduleRender(true);
  });
  effectsToggle.addEventListener('change', () => {
    setEffectsEnabled(effectsToggle.checked);
    setStatus(effectsToggle.checked ? 'Photography effects on.' : 'Photography effects off.');
  });
  effectsResetBtn.addEventListener('click', () => {
    const prevEnabled = state.effects.enabled;
    const reset = updateEffectsEnabled(resetSceneEffects(state), prevEnabled);
    applyState(reset, { sync: true, force: true });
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

  clearBtn.addEventListener('click', () => {
    clearCustomBackground();
    setSceneEnabled(false);
    updateGallerySelection();
    options.onExit?.();
  });

  function refreshProduct(force = false): void {
    if (disposed) return;
    const product = options.getProduct();
    if (product === productSource && !force) {
      updateStageMeta();
      if (open && isCompositeActive()) scheduleRender(true);
      return;
    }
    productSource = product;
    productRevision += 1;
    renderCount = 0;
    lastKey = '';
    closePreviewProduct();
    updateStageMeta();
    if (!product) {
      showStageMessage('Process a photo first — your cut-out appears here.');
      return;
    }
    showStageMessage(null);
    if (open && isCompositeActive()) scheduleRender(true);
  }

  /** Clears the asset cache/failures and rebuilds the gallery so an offline
   *  load can be retried without reloading the page. */
  function reloadAssets(): void {
    assets.reset();
    galleryRetry = Date.now();
    lastKey = '';
    renderGallery();
    updateGallerySelection();
    setStatus('Reloading scene images…');
    if (open && isCompositeActive()) scheduleRender(true);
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

  function applyPresetSettings(settings: ScenePresetSettings, enableScene = true): void {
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
    sceneEnabled = enableScene;
    if (enableScene) sceneVisible = true;
    if (next.adjustments.shadow.enabled) shadowVisible = true;
    if (next.effects.enabled) effectsVisible = true;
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
    setStatus(customNotice || (enableScene ? `${sceneName} applied.` : 'Scene preset loaded.'));
  }

  updateRootData();
  syncControls();
  updateCustomUi();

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
      refreshProduct();
      if (isCompositeActive()) scheduleRender(true);
    },
    close(): void {
      open = false;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      updateRootData();
    },
    isOpen: () => open,
    isCompositeActive,
    isSceneEnabled: () => sceneEnabled,
    isShadowEnabled: () => state.adjustments.shadow.enabled,
    isEffectsEnabled: () => state.effects.enabled,
    isSceneVisible: () => sceneVisible,
    isShadowVisible: () => shadowVisible,
    isEffectsVisible: () => effectsVisible,
    setSceneEnabled,
    setShadowEnabled,
    setEffectsEnabled,
    setSceneVisible,
    setShadowVisible,
    setEffectsVisible,
    getSummary,
    getProductRect,
    getSnapshot: () => (renderCount > 0 ? canvas : null),
    hasScene: () => Boolean(productSource) && renderCount > 0 && isCompositeActive(),
    reloadAssets,
    refreshProduct,
    getPresetSettings,
    applyPresetSettings,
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
