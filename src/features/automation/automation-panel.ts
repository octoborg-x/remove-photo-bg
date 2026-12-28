// The Automation tab workspace: a live center sample preview paired with a
// preselections + batch-queue sidebar. Users preselect Photo, Scene, and Social
// options, preview them live on a sample (or active cut-out), manage saved
// workflow sets inside Automation, and assemble any number of images from the
// Library plus local files or a folder. The runner is live for every plan: it
// asks the host for one cut-out per queued image (the free model on this
// device), composites the preselections and downloads the batch as a ZIP.

import {
  AUTOMATION_MAX_CONCURRENCY,
  checkBatchSize,
  type Plan,
} from './automation-limits';
import {
  appendFilesToQueue,
  appendLibraryToQueue,
  isSupportedImageFile,
  removeQueueItem,
  type AutomationLibrarySource,
  type AutomationQueueItem,
} from './automation-queue';
import type {
  AutomationEngineSettings,
  PhotoPresetSettings,
  ScenePresetSettings,
  SocialPresetSettings,
} from './preset-types';
import { DEFAULT_ENGINE_SETTINGS } from './preset-types';
import { formatCreditCents } from '../account/demo-credits';
import { DEFAULT_BACKGROUND, toRgba } from '../background-removal/background-color';
import {
  EXPORT_FORMATS,
  canvasToDataUrl,
  exportFormatInfo,
  type ExportFormat,
} from '../background-removal/export-image';
import { createZipBlob, dataUrlToBytes, type ZipEntry } from '../background-removal/zip';
import { DEFAULT_MASK_ADJUST } from '../background-removal/mask-postprocess';
import { SceneAssetCache } from '../scenes/assets';
import { FREE_SCENES, defaultScene, sceneById } from '../scenes/catalog';
import { LOOK_PRESETS } from '../scenes/effects/effect-presets';
import { applyLook, clampEffects } from '../scenes/effects/effect-state';
import {
  FINISHING_SLIDER_IDS,
  LIGHTING_CONTROL_IDS,
  TONE_CONTROL_IDS,
  defaultEffects,
  type EffectSliderId,
  type FinishingControls,
  type LightingControls,
  type SceneEffectsState,
  type ToneControls,
} from '../scenes/effects/effect-types';
import {
  DEFAULT_ADJUSTMENTS,
  DEFAULT_SIZE_PRESET_ID,
  SCENE_SIZE_PRESETS,
  clampAdjustments,
  sizePresetById,
} from '../scenes/placement';
import {
  DEFAULT_SCENE_BACKDROP,
  DEFAULT_SCENE_FORMAT,
  SCENE_EXPORT_FORMATS,
  type SceneExportFormat,
} from '../scenes/scene-editor';
import { createCanvasSurface, drawInputFrom, drawScene } from '../scenes/scene-render';
import {
  SOCIAL_PLATFORMS,
  defaultSocialPlatform,
  socialPlatformById,
} from '../social/social-formats';

export interface AutomationPreselectionBundle {
  photo: PhotoPresetSettings;
  sceneEnabled: boolean;
  scene: ScenePresetSettings;
  social: SocialPresetSettings;
}

export interface AutomationBatchQuote {
  /** Total demo credit for this batch, handling fee included. */
  cents: number;
  baseCents: number;
  perImageCents: number;
  billableImages: number;
  /** Short human label, e.g. "3 images · BiRefNet Lite". */
  label: string;
  affordable: boolean;
  reason?: string;
}

export interface AutomationBatchCharge extends AutomationBatchQuote {
  ok: boolean;
  chargedCents: number;
}

export interface AutomationPanelOptions {
  root: HTMLElement;
  /** Current transparent cut-out canvas from Studio, if available. */
  getProduct?: () => HTMLCanvasElement | null;
  /** Current Session Library entries available to select into Automation. */
  getLibraryItems?: () => AutomationLibrarySource[];
  /** Sync the active Studio Photo settings as starting preselections. */
  getPhotoSettings?: () => PhotoPresetSettings;
  /** Sync the active Studio Scene settings as starting preselections. */
  getSceneSettings?: () => ScenePresetSettings;
  /** Sync the active Studio Social settings when editor tools follow Studio. */
  getSocialSettings?: () => SocialPresetSettings;
  /**
   * Live Photo-tab scene state. The "Studio cut-out" preview mirrors the Photo
   * tab, so it composites with the scene that is active there instead of the
   * Automation preselection.
   */
  getStudioScene?: () => { enabled: boolean; settings: ScenePresetSettings } | null;
  /** Log status message to Studio console. */
  log?: (message: string) => void;
  /** Surface a blocked or failed batch action outside the status line. */
  notify?: (message: string, kind?: 'info' | 'warn' | 'error') => void;
  /** Produce the transparent cut-out for one queued image (runs the model). */
  cutoutForItem?: (
    item: AutomationQueueItem,
    engine: AutomationEngineSettings,
  ) => Promise<HTMLCanvasElement | null>;
  /** Current run's overall percentage (0–100), or null while indeterminate. */
  getRunPercent?: () => number | null;
  /** Current plan: both plans are uncapped; the limit is kept for future gates. */
  getPlan?: () => Plan;
  /** Quote a batch without spending anything. */
  quoteBatch?: (billableImages: number) => AutomationBatchQuote;
  /**
   * Charge the demo wallet before a batch runs. `billableImages` counts only the
   * items that still need the model; a Library cut-out is composited as-is.
   */
  chargeBatch?: (billableImages: number) => AutomationBatchCharge;
  /** Return the per-image part for queued images the run never reached. */
  refundBatch?: (unusedImages: number, charge: AutomationBatchCharge) => void;
  /** Landing plans / top-up CTA, opened without leaving the batch queue. */
  onTopUp?: () => void;
}

export interface AutomationPanel {
  refresh(): void;
  refreshQuote(): void;
  addLibraryItems(items: readonly AutomationLibrarySource[]): {
    added: number;
    skippedOverflow: number;
    skippedDuplicate: number;
  };
  getQueue(): readonly AutomationQueueItem[];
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

interface EffectSliderSpec {
  id: EffectSliderId;
  label: string;
  min: number;
  max: number;
  signed: boolean;
}

const EFFECT_SLIDER_SPECS: readonly EffectSliderSpec[] = [
  { id: 'softLight', label: 'Soft light', min: 0, max: 100, signed: false },
  { id: 'warmLight', label: 'Warm light', min: 0, max: 100, signed: false },
  { id: 'coolLight', label: 'Cool light', min: 0, max: 100, signed: false },
  { id: 'rimLight', label: 'Rim light', min: 0, max: 100, signed: false },
  { id: 'exposure', label: 'Exposure', min: -100, max: 100, signed: true },
  { id: 'contrast', label: 'Contrast', min: -100, max: 100, signed: true },
  { id: 'highlights', label: 'Highlights', min: -100, max: 100, signed: true },
  { id: 'shadows', label: 'Shadows', min: -100, max: 100, signed: true },
  { id: 'temperature', label: 'Temperature', min: -100, max: 100, signed: true },
  { id: 'tint', label: 'Tint', min: -100, max: 100, signed: true },
  { id: 'saturation', label: 'Saturation', min: -100, max: 100, signed: true },
  { id: 'vibrance', label: 'Vibrance', min: -100, max: 100, signed: true },
  { id: 'vignette', label: 'Vignette', min: 0, max: 100, signed: false },
  { id: 'grain', label: 'Film grain', min: 0, max: 100, signed: false },
];

const EFFECT_SLIDER_IDS: readonly EffectSliderId[] = [
  ...LIGHTING_CONTROL_IDS,
  ...TONE_CONTROL_IDS,
  ...FINISHING_SLIDER_IDS,
];

function effectDomId(id: EffectSliderId): string {
  return `autoEffect${id[0].toUpperCase()}${id.slice(1)}`;
}

function effectSliderTemplate(spec: EffectSliderSpec): string {
  const id = effectDomId(spec.id);
  return `
    <div>
      <div class="automationRangeRow">
        <label for="${id}">${spec.label}</label>
        <span id="${id}Val" class="automationVal">0</span>
      </div>
      <input id="${id}" type="range" min="${spec.min}" max="${spec.max}" step="1" value="0" />
    </div>`;
}

function effectGroupTemplate(ids: readonly EffectSliderId[]): string {
  const specs = ids
    .map((id) => EFFECT_SLIDER_SPECS.find((spec) => spec.id === id))
    .filter((spec): spec is EffectSliderSpec => Boolean(spec));
  return specs.map(effectSliderTemplate).join('');
}

function readEffectValue(effects: SceneEffectsState, id: EffectSliderId): number {
  if (id in effects.tone) return effects.tone[id as keyof ToneControls];
  if (id in effects.lighting) return effects.lighting[id as keyof LightingControls];
  return effects.finishing[id as keyof Pick<FinishingControls, 'vignette' | 'grain'>];
}

function effectDisplay(id: EffectSliderId, value: number): string {
  const spec = EFFECT_SLIDER_SPECS.find((s) => s.id === id);
  const rounded = Math.round(value);
  if (!spec?.signed) return `${rounded}%`;
  return `${rounded > 0 ? '+' : ''}${rounded}`;
}

function initialBundle(): AutomationPreselectionBundle {
  const defaultPlatform = defaultSocialPlatform();
  return {
    photo: {
      mask: { ...DEFAULT_MASK_ADJUST },
      background: { ...DEFAULT_BACKGROUND },
      format: 'png',
      engine: { ...DEFAULT_ENGINE_SETTINGS },
    },
    sceneEnabled: true,
    scene: {
      sceneId: defaultScene().id,
      adjustments: {
        ...DEFAULT_ADJUSTMENTS,
        shadow: { ...DEFAULT_ADJUSTMENTS.shadow },
      },
      backdrop: DEFAULT_SCENE_BACKDROP,
      sizePresetId: DEFAULT_SIZE_PRESET_ID,
      format: DEFAULT_SCENE_FORMAT,
      effects: defaultEffects(),
      customBackground: null,
    },
    social: {
      platformId: defaultPlatform.id,
      formatIds: [],
      customWidth: null,
      customHeight: null,
    },
  };
}

// A range reads best when its value sits at the end of the slider instead of
// above it: relabel each label/value row into a single label + input/value line.
function inlineRangeValues(html: string): string {
  return html.replace(
    /<div class="automationRangeRow">\s*<label for="([^"]+)">([\s\S]*?)<\/label>\s*<span id="([^"]+)" class="automationVal">([\s\S]*?)<\/span>\s*<\/div>\s*(<input\b[^>]*>)/g,
    (_match, forId: string, label: string, valId: string, valText: string, inputTag: string) =>
      `<div class="automationRange"><label for="${forId}">${label}</label><div class="automationRangeLine">${inputTag}<span id="${valId}" class="automationVal">${valText}</span></div></div>`,
  );
}

function template(): string {
  const formatOpts = EXPORT_FORMATS.map(
    (f) => `<option value="${f.id}">${f.label}</option>`,
  ).join('');
  const sizeOpts = SCENE_SIZE_PRESETS.map(
    (s) => `<option value="${s.id}">${s.label}</option>`,
  ).join('');
  const sceneFormatOpts = SCENE_EXPORT_FORMATS.map(
    (f) => `<option value="${f.id}">${f.label}</option>`,
  ).join('');
  const lookOpts = [
    '<option value="">Neutral (original)</option>',
    ...LOOK_PRESETS.map((l) => `<option value="${l.id}">${l.label}</option>`),
  ].join('');
  const socialOpts = SOCIAL_PLATFORMS.map(
    (p) => `<option value="${p.id}">${p.label}</option>`,
  ).join('');

  return inlineRangeValues(`
    <div id="automationWorkspace" class="automationWorkspace" data-automation-state="available" data-step="preview">
      <div class="automationSteps" role="tablist" aria-label="Preview steps">
        <button id="automationStepPreview" type="button" class="automationStepTab" role="tab" data-automation-step="preview" aria-selected="true" aria-controls="automationStageCol">
          <span class="automationStepIndex" aria-hidden="true">1</span>
          <span class="automationStepLabel">Preview</span>
          <span id="automationPreviewDirty" class="automationStepStar" role="img" aria-label="Changes not yet visualized" title="Changes not yet visualized in the preview" hidden>
            <svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
              <path d="M8 1.4v13.2M1.4 8h13.2M3.33 3.33l9.34 9.34M12.67 3.33 3.33 12.67" />
            </svg>
          </span>
        </button>
        <button id="automationStepModel" type="button" class="automationStepTab" role="tab" data-automation-step="model" aria-selected="false" aria-controls="automationStepPanelModel" tabindex="-1">
          <span class="automationStepIndex" aria-hidden="true">2</span>
          <span class="automationStepLabel">Model</span>
        </button>
        <button id="automationStepEditor" type="button" class="automationStepTab" role="tab" data-automation-step="editor" aria-selected="false" aria-controls="automationStepPanelEditor" tabindex="-1">
          <span class="automationStepIndex" aria-hidden="true">3</span>
          <span class="automationStepLabel">Editor</span>
        </button>
        <button id="automationStepBatch" type="button" class="automationStepTab" role="tab" data-automation-step="batch" aria-selected="false" aria-controls="automationStepPanelBatch" tabindex="-1">
          <span class="automationStepIndex" aria-hidden="true">4</span>
          <span class="automationStepLabel">Batch</span>
          <span id="automationQueueBadge" class="automationQueueBadge">0</span>
        </button>
      </div>

      <p id="automationFeedback" class="automationFeedback" role="status" aria-live="polite"></p>

      <div id="automationStageCol" class="automationStageCol" data-step-panel="preview" role="tabpanel" aria-labelledby="automationStepPreview">
        <div class="automationPreviewHead">
          <p id="automationPreviewSyncNote" class="automationPreviewSyncNote" aria-live="polite">
            Preview uses custom Automation settings.
          </p>
          <div class="automationStepActions">
            <button
              id="automationPreviewSyncAll"
              type="button"
              class="automationSyncBtn"
              role="switch"
              aria-checked="false"
              title="Engine and editor tools follow the current Studio settings"
            >
              <svg class="automationSyncIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M4 7h9a4 4 0 0 1 0 8H7" /><path d="m9 4-3 3 3 3" />
                <path d="M20 17h-9a4 4 0 0 1 0-8h6" /><path d="m15 20 3-3-3-3" />
              </svg>
              <span>Sync all</span>
              <span id="automationPreviewSyncAllState" class="libraryMenuState">Off</span>
            </button>
            <button id="automationPreviewDefaultBtn" type="button" class="automationMiniBtn" title="Load the default engine and editor tools">
              Default
            </button>
          </div>
        </div>
        <div id="automationStageBody" class="automationStageBody">
          <div
            id="automationDimsCarousel"
            class="automationDimsCarousel"
            role="list"
            aria-label="Output dimensions"
          ></div>

          <div id="automationPreviewStage" class="automationPreviewStage">
            <canvas
              id="automationPreviewCanvas"
              class="automationPreviewCanvas"
              width="900"
              height="680"
              aria-label="Automation live scene preview"
            ></canvas>
          </div>

          <div
            id="automationSceneCarousel"
            class="automationSceneCarousel"
            aria-label="Scene previews"
          ></div>
        </div>
      </div>

      <section id="automationStepPanelModel" class="automationStepPanel" data-step-panel="model" role="tabpanel" aria-labelledby="automationStepModel" hidden>
        <div class="automationStepHead">
          <div class="automationStepTitleRow">
            <h3 class="automationTitle">Model controls</h3>
            <span id="automationModelMeta" class="automationAccMeta">Free</span>
          </div>
          <div class="automationStepActions">
            <button
              id="automationModelSyncToggle"
              type="button"
              class="automationSyncBtn"
              role="switch"
              aria-checked="false"
              title="Model controls follow the current Studio settings"
            >
              <svg class="automationSyncIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M4 7h9a4 4 0 0 1 0 8H7" /><path d="m9 4-3 3 3 3" />
                <path d="M20 17h-9a4 4 0 0 1 0-8h6" /><path d="m15 20 3-3-3-3" />
              </svg>
              <span>Sync</span>
              <span id="automationModelSyncState" class="libraryMenuState">Off</span>
            </button>
            <button id="automationModelDefaultBtn" type="button" class="automationMiniBtn" title="Load the default Model controls">
              Default
            </button>
          </div>
        </div>
        <p id="automationModelSyncNote" class="automationSyncNote" hidden>
          Model controls follow the current Studio model.
        </p>
        <div id="automationModelBody" class="automationStepBody">
          <div class="automationModelCard">
            <label class="automationField" for="automationModelSelect">
              <span>Model</span>
              <select id="automationModelSelect" aria-describedby="automationModelSummary"></select>
            </label>
            <p id="automationModelSummary" class="automationSmallHint">Loading models…</p>
            <button id="automationAutoModelBtn" type="button" class="automationBtn automationBtn--full">
              Choose best quality / cost
            </button>
          </div>
<div id="automationEngineFields" class="automationEngineFields">
                <p class="automationGroupLabel">Mask</p>

                <div class="automationRangeRow">
                  <label for="autoMaskThreshold">Mask threshold</label>
                  <span id="autoMaskThresholdVal" class="automationVal">off</span>
                </div>
                <input id="autoMaskThreshold" type="range" min="0" max="100" step="1" value="0" />

                <div class="automationRangeRow">
                  <label for="autoMaskFeather">Mask feather</label>
                  <span id="autoMaskFeatherVal" class="automationVal">off</span>
                </div>
                <input id="autoMaskFeather" type="range" min="0" max="64" step="1" value="0" />

                <p class="automationGroupLabel">Engine controls</p>

                <label class="automationField" for="autoTileGrid">
                  <span>Tiling</span>
                  <select id="autoTileGrid">
                    <option value="1">Off — one 512px pass</option>
                    <option value="2">2 × 2 tiles — sharper edges</option>
                    <option value="3">3 × 3 tiles — maximum detail</option>
                    <option value="4">4 × 4 tiles — extreme detail</option>
                  </select>
                </label>

                <label class="automationField" for="autoRefineEnabled">
                  <span>Edge refinement</span>
                  <select id="autoRefineEnabled">
                    <option value="on">On — guided-filter edge sharpening</option>
                    <option value="off">Off — raw Stage-1 mask</option>
                  </select>
                </label>

                <div class="automationRangeRow">
                  <label for="autoRefineStrength">Refine strength</label>
                  <span id="autoRefineStrengthVal" class="automationVal">0.50</span>
                </div>
                <input id="autoRefineStrength" type="range" min="0" max="100" step="1" value="50" />

                <div class="automationRangeRow">
                  <label for="autoRefineSensitivity">Edge sensitivity</label>
                  <span id="autoRefineSensitivityVal" class="automationVal">1.00</span>
                </div>
                <input id="autoRefineSensitivity" type="range" min="5" max="400" step="5" value="100" />

                <label class="automationField" for="autoIslandCleanup">
                  <span>Island cleanup</span>
                  <select id="autoIslandCleanup">
                    <option value="fine">Fine — keep small detail</option>
                    <option value="strict">Strict — remove speckle</option>
                  </select>
                </label>
              </div>
        </div>
      </section>

      <section id="automationStepPanelEditor" class="automationStepPanel" data-step-panel="editor" role="tabpanel" aria-labelledby="automationStepEditor" hidden>
        <div class="automationStepHead">
          <div class="automationStepTitleRow">
            <h3 class="automationTitle">Editor</h3>
            <span id="automationEditorMeta" class="automationAccMeta">Custom</span>
          </div>
          <div class="automationStepActions">
            <button
              id="automationEditorSyncToggle"
              type="button"
              class="automationSyncBtn"
              role="switch"
              aria-checked="false"
              title="Editor tools follow the current Studio settings"
            >
              <svg class="automationSyncIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M4 7h9a4 4 0 0 1 0 8H7" /><path d="m9 4-3 3 3 3" />
                <path d="M20 17h-9a4 4 0 0 1 0-8h6" /><path d="m15 20 3-3-3-3" />
              </svg>
              <span>Sync</span>
              <span id="automationEditorSyncState" class="libraryMenuState">Off</span>
            </button>
            <button id="automationEditorDefaultBtn" type="button" class="automationMiniBtn" title="Load the default Editor tools">
              Default
            </button>
          </div>
        </div>
        <p id="automationEditorSyncNote" class="automationSyncNote" hidden>
          Editor tools follow the current Studio editor.
        </p>
        <div id="automationEditorBody" class="automationStepBody">
          <!-- Photo Preselections -->
          <section id="automationPhotoSection" class="automationAcc">
            <div class="automationAccHead">
              <span>Cut-out</span>
              <span id="automationPhotoMeta" class="automationAccMeta">PNG</span>
            </div>
            <p id="automationPhotoSyncNote" class="automationSyncNote" hidden>
              Synced with the current Studio engine controls.
            </p>
            <div id="automationPhotoBody" class="automationAccBody">
              <label class="automationField" for="autoBgMode">
                <span>Background</span>
                <select id="autoBgMode">
                  <option value="transparent">Transparent</option>
                  <option value="color">Solid / Tinted colour</option>
                </select>
              </label>

              <div id="autoBgColorRow" class="automationColorRow" hidden>
                <input id="autoBgColor" type="color" value="#ffffff" aria-label="Background color" />
                <input id="autoBgAlpha" type="range" min="0" max="100" step="1" value="100" aria-label="Background opacity" />
                <span id="autoBgAlphaVal" class="automationVal">100%</span>
              </div>

              <label class="automationField" for="autoPhotoFormat">
                <span>Export format</span>
                <select id="autoPhotoFormat">${formatOpts}</select>
              </label>

              
            </div>
          </section>
          <!-- Scene Preselections -->
          <section id="automationSceneSection" class="automationAcc">
            <div class="automationAccHead">
              <span>Scene &amp; effects</span>
              <span id="automationSceneMeta" class="automationAccMeta">On</span>
            </div>
            <p id="automationSceneSyncNote" class="automationSyncNote" hidden>
              Synced with the current Studio editor tools.
            </p>
            <div id="automationSceneBody" class="automationAccBody">
              <label class="automationCheckRow">
                <input id="autoSceneEnabled" type="checkbox" checked />
                <span>Composite cut-out into Scene</span>
              </label>

              <div id="autoSceneControls" class="automationSceneControls">
                <p class="automationSmallHint">
                  Pick a scene in the preview carousel above the photo.
                </p>

                <div class="automationSplitRow">
                  <label class="automationField" for="autoSceneFit">
                    <span>Fit</span>
                    <select id="autoSceneFit">
                      <option value="cover">Fill (cover)</option>
                      <option value="contain">Fit (contain)</option>
                    </select>
                  </label>
                  <label class="automationField" for="autoSceneBackdrop">
                    <span>Backdrop</span>
                    <input id="autoSceneBackdrop" type="color" value="#0f172a" />
                  </label>
                </div>

                <div class="automationRangeRow">
                  <label for="autoSceneScale">Scale</label>
                  <span id="autoSceneScaleVal" class="automationVal">100%</span>
                </div>
                <input id="autoSceneScale" type="range" min="40" max="160" step="1" value="100" />

                <div class="automationSplitRow">
                  <div>
                    <div class="automationRangeRow">
                      <label for="autoSceneX">Offset X</label>
                      <span id="autoSceneXVal" class="automationVal">0</span>
                    </div>
                    <input id="autoSceneX" type="range" min="-45" max="45" step="1" value="0" />
                  </div>
                  <div>
                    <div class="automationRangeRow">
                      <label for="autoSceneY">Offset Y</label>
                      <span id="autoSceneYVal" class="automationVal">0</span>
                    </div>
                    <input id="autoSceneY" type="range" min="-45" max="45" step="1" value="0" />
                  </div>
                </div>

                <label class="automationCheckRow">
                  <input id="autoShadowEnabled" type="checkbox" checked />
                  <span>Contact shadow</span>
                </label>
                <div class="automationSplitRow">
                  <div>
                    <div class="automationRangeRow">
                      <label for="autoShadowOpacity">Opacity</label>
                      <span id="autoShadowOpacityVal" class="automationVal">100%</span>
                    </div>
                    <input id="autoShadowOpacity" type="range" min="0" max="200" step="5" value="100" />
                  </div>
                  <div>
                    <div class="automationRangeRow">
                      <label for="autoShadowBlur">Blur</label>
                      <span id="autoShadowBlurVal" class="automationVal">100%</span>
                    </div>
                    <input id="autoShadowBlur" type="range" min="0" max="200" step="5" value="100" />
                  </div>
                </div>
                <div class="automationSplitRow">
                  <div>
                    <div class="automationRangeRow">
                      <label for="autoShadowAngle">Angle</label>
                      <span id="autoShadowAngleVal" class="automationVal">0°</span>
                    </div>
                    <input id="autoShadowAngle" type="range" min="-180" max="180" step="1" value="0" />
                  </div>
                  <div>
                    <div class="automationRangeRow">
                      <label for="autoShadowDistance">Distance</label>
                      <span id="autoShadowDistanceVal" class="automationVal">100%</span>
                    </div>
                    <input id="autoShadowDistance" type="range" min="0" max="200" step="5" value="100" />
                  </div>
                </div>
                <div class="automationRangeRow">
                  <label for="autoShadowBase">Base</label>
                  <span id="autoShadowBaseVal" class="automationVal">50%</span>
                </div>
                <input id="autoShadowBase" type="range" min="0" max="100" step="5" value="50" />

                <label class="automationField" for="autoEffectsLook">
                  <span>Photography look</span>
                  <select id="autoEffectsLook">${lookOpts}</select>
                </label>

                <label class="automationCheckRow">
                  <input id="autoEffectsEnabled" type="checkbox" checked />
                  <span>Effects active</span>
                </label>

                <p class="automationGroupLabel">Lighting</p>
                <div class="automationSplitRow">${effectGroupTemplate(LIGHTING_CONTROL_IDS)}</div>

                <p class="automationGroupLabel">Tone</p>
                <div class="automationSplitRow">${effectGroupTemplate(TONE_CONTROL_IDS)}</div>

                <p class="automationGroupLabel">Lens &amp; finish</p>
                <div class="automationSplitRow">${effectGroupTemplate(FINISHING_SLIDER_IDS)}</div>

                <div class="automationSplitRow">
                  <label class="automationField" for="autoSceneSize">
                    <span>Size</span>
                    <select id="autoSceneSize">${sizeOpts}</select>
                  </label>
                  <label class="automationField" for="autoSceneFormat">
                    <span>Format</span>
                    <select id="autoSceneFormat">${sceneFormatOpts}</select>
                  </label>
                </div>
              </div>
            </div>
          </section>

          <!-- Custom output dimensions, independent of the Social preset -->
          <div class="automationCustomDims">
            <p class="automationGroupLabel">Custom dimensions</p>
            <div class="automationSplitRow">
              <label class="automationField" for="autoSocialCustomWidth">
                <span>Width</span>
                <input
                  id="autoSocialCustomWidth"
                  type="number"
                  min="1"
                  max="8192"
                  step="1"
                  placeholder="Auto"
                />
              </label>
              <label class="automationField" for="autoSocialCustomHeight">
                <span>Height</span>
                <input
                  id="autoSocialCustomHeight"
                  type="number"
                  min="1"
                  max="8192"
                  step="1"
                  placeholder="Auto"
                />
              </label>
            </div>
            <p class="automationSmallHint">
              Adds a custom size beside the Social sizes; leave both empty to use the scene or photo size.
            </p>
          </div>

          <!-- Social Preselections -->
          <section id="automationSocialSection" class="automationAcc">
            <div class="automationAccHead">
              <span>Social dimensions</span>
              <span id="automationSocialMeta" class="automationAccMeta">1 size</span>
            </div>
            <p id="automationSocialSyncNote" class="automationSyncNote" hidden>
              Synced with the current Studio editor tools.
            </p>
            <div id="automationSocialBody" class="automationAccBody">
              <label class="automationField" for="autoSocialPlatform">
                <span>Platform</span>
                <select id="autoSocialPlatform">${socialOpts}</select>
              </label>
              <div id="autoSocialFormats" class="automationSocialChecks" role="group" aria-label="Social export sizes"></div>
            </div>
          </section>

        </div>
      </section>

      <section id="automationStepPanelBatch" class="automationStepPanel" data-step-panel="batch" role="tabpanel" aria-labelledby="automationStepBatch" hidden>
        <div class="automationStepHead">
          <div class="automationStepTitleRow">
            <h3 class="automationTitle">Batch</h3>
            <span id="automationBatchMeta" class="automationAccMeta">0 queued</span>
          </div>
          <button
            id="automationStartBtn"
            type="button"
            class="automationStartBtn"
            disabled
            aria-describedby="automationBatchNote"
            title="Queue at least one image to start"
          >
            <svg class="automationStartIcon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M8 5.14v13.72a1 1 0 0 0 1.53.85l10.3-6.86a1 1 0 0 0 0-1.7L9.53 4.29A1 1 0 0 0 8 5.14Z" />
            </svg>
            <span id="automationStartLabel" class="automationStartLabel">Start batch</span>
          </button>
        </div>
        <div class="automationStepBody">
          <!-- Batch queue: Library + direct folder/files -->
          <section id="automationQueueSection" class="automationAcc">
            <div class="automationAccHead">
              <span>Batch images</span>
              <div class="automationAccHeadEnd">
                <span id="automationQueueCount" class="automationAccMeta">0</span>
                <button
                  id="automationPickerToggle"
                  type="button"
                  class="automationMiniBtn"
                  aria-expanded="true"
                  title="Hide image selection"
                >
                  Hide
                </button>
              </div>
            </div>
            <div class="automationAccBody">
              <div id="automationPicker" class="automationPicker">
                <p id="automationQueueHint" class="automationSmallHint">
                  Add images from Library, a folder, or local files. The batch runs one image at a time.
                </p>

                <div class="automationDiskRow">
                  <input
                    id="automationFilesInput"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    hidden
                  />
                  <input
                    id="automationFolderInput"
                    type="file"
                    webkitdirectory
                    multiple
                    hidden
                  />
                  <button id="automationAddImagesBtn" type="button" class="automationBtn automationBtn--full">
                    + Add images
                  </button>
                  <button id="automationAddFolderBtn" type="button" class="automationBtn automationBtn--full">
                    + Add folder
                  </button>
                </div>

                <div class="automationLibPickerBox">
                  <div class="automationLibPickerHead">
                    <span>From Library</span>
                    <div class="automationLibPickerBtns">
                      <button id="automationLibSelectAllBtn" type="button" class="automationMiniBtn">All</button>
                      <button id="automationAddLibraryBtn" type="button" class="automationMiniBtn automationMiniBtn--accent">
                        Add selected
                      </button>
                    </div>
                  </div>
                  <div id="automationLibraryList" class="automationLibraryList"></div>
                </div>
              </div>

              <div class="automationQueueListHead">
                <span>Queued batch</span>
                <div class="automationQueueHeadEnd">
                  <span id="automationBatchTotal" class="automationBatchTotal" aria-live="polite" hidden>0%</span>
                  <button id="automationClearQueueBtn" type="button" class="automationMiniBtn" disabled>Clear</button>
                </div>
              </div>
              <ul id="automationQueueList" class="automationQueueList"></ul>
            </div>
          </section>

          <!-- Limits & Notes -->
          <div class="automationLimitsBox">
            <div class="automationLimitRow">
              <span class="automationLimitPlan">All plans</span>
              <span class="automationLimitValue">Unlimited images</span>
            </div>
            <div id="automationQuote" class="automationQuote" aria-live="polite">
              <span class="automationQuoteLabel">Batch quote</span>
              <span id="automationQuoteValue" class="automationQuoteValue">Queue an image</span>
            </div>
            <button id="automationTopUpBtn" type="button" class="automationTopUpBtn" hidden>
              Raise limit or go VIP
            </button>
            <p id="automationBatchNote" class="automationNote">
              Only images that still need the model are charged. The runner processes ${AUTOMATION_MAX_CONCURRENCY} image at a time; editing and free-model removal stay free.
            </p>
          </div>
        </div>
      </section>
    </div>
  `);
}

export function createAutomationPanel(options: AutomationPanelOptions): AutomationPanel {
  options.root.innerHTML = template();

  const must = <T extends HTMLElement>(selector: string): T => {
    const el = options.root.querySelector<T>(selector);
    if (!el) throw new Error(`Automation panel element missing: ${selector}`);
    return el;
  };
  // Steps are the four interfaces of the preview workspace, in reading order:
  // Preview, Model, Editor, Batch.
  const workspaceEl = must<HTMLElement>('#automationWorkspace');
  const stepTabs = Array.from(
    options.root.querySelectorAll<HTMLButtonElement>('[data-automation-step]'),
  );
  const stepPanels = Array.from(
    options.root.querySelectorAll<HTMLElement>('[data-step-panel]'),
  );

  // Stage & preview controls
  const previewCanvas = must<HTMLCanvasElement>('#automationPreviewCanvas');
  const previewStageEl = must<HTMLElement>('#automationPreviewStage');
  const dimsCarouselEl = must<HTMLElement>('#automationDimsCarousel');
  const sceneCarouselEl = must<HTMLElement>('#automationSceneCarousel');
  const feedbackEl = must<HTMLElement>('#automationFeedback');
  const previewStarEl = must<HTMLElement>('#automationPreviewDirty');
  const startBtn = must<HTMLButtonElement>('#automationStartBtn');
  const startLabelEl = must<HTMLElement>('#automationStartLabel');
  const quoteValueEl = must<HTMLElement>('#automationQuoteValue');
  const topUpBtn = must<HTMLButtonElement>('#automationTopUpBtn');
  const batchMetaEl = must<HTMLElement>('#automationBatchMeta');

  // The Model and Editor steps own their Sync / Default controls.
  const modelSyncToggle = must<HTMLButtonElement>('#automationModelSyncToggle');
  const modelSyncState = must<HTMLElement>('#automationModelSyncState');
  const modelDefaultBtn = must<HTMLButtonElement>('#automationModelDefaultBtn');
  const engineFieldsEl = must<HTMLElement>('#automationEngineFields');
  const modelBodyEl = must<HTMLElement>('#automationModelBody');
  const modelSyncNoteEl = must<HTMLElement>('#automationModelSyncNote');
  const editorSyncToggle = must<HTMLButtonElement>('#automationEditorSyncToggle');
  const editorSyncState = must<HTMLElement>('#automationEditorSyncState');
  const editorDefaultBtn = must<HTMLButtonElement>('#automationEditorDefaultBtn');
  const editorBodyEl = must<HTMLElement>('#automationEditorBody');
  const editorSyncNoteEl = must<HTMLElement>('#automationEditorSyncNote');
  const previewSyncAllToggle = must<HTMLButtonElement>('#automationPreviewSyncAll');
  const previewSyncAllState = must<HTMLElement>('#automationPreviewSyncAllState');
  const previewSyncNoteEl = must<HTMLElement>('#automationPreviewSyncNote');
  const previewDefaultBtn = must<HTMLButtonElement>('#automationPreviewDefaultBtn');

  // Batch queue controls (Library + files/folder)
  const queueBadgeEl = must<HTMLElement>('#automationQueueBadge');
  const queueCountEl = must<HTMLElement>('#automationQueueCount');
  const queueHintEl = must<HTMLElement>('#automationQueueHint');
  const filesInput = must<HTMLInputElement>('#automationFilesInput');
  const folderInput = must<HTMLInputElement>('#automationFolderInput');
  const addImagesBtn = must<HTMLButtonElement>('#automationAddImagesBtn');
  const addFolderBtn = must<HTMLButtonElement>('#automationAddFolderBtn');
  const libraryListEl = must<HTMLElement>('#automationLibraryList');
  const libSelectAllBtn = must<HTMLButtonElement>('#automationLibSelectAllBtn');
  const addLibraryBtn = must<HTMLButtonElement>('#automationAddLibraryBtn');
  const queueListEl = must<HTMLElement>('#automationQueueList');
  const clearQueueBtn = must<HTMLButtonElement>('#automationClearQueueBtn');
  const pickerEl = must<HTMLElement>('#automationPicker');
  const pickerToggleBtn = must<HTMLButtonElement>('#automationPickerToggle');
  const batchTotalEl = must<HTMLElement>('#automationBatchTotal');

  // Photo preselection controls
  const photoMetaEl = must<HTMLElement>('#automationPhotoMeta');
  const maskThresholdInput = must<HTMLInputElement>('#autoMaskThreshold');
  const maskThresholdValEl = must<HTMLElement>('#autoMaskThresholdVal');
  const maskFeatherInput = must<HTMLInputElement>('#autoMaskFeather');
  const maskFeatherValEl = must<HTMLElement>('#autoMaskFeatherVal');
  const bgModeSelect = must<HTMLSelectElement>('#autoBgMode');
  const bgColorRowEl = must<HTMLElement>('#autoBgColorRow');
  const bgColorInput = must<HTMLInputElement>('#autoBgColor');
  const bgAlphaInput = must<HTMLInputElement>('#autoBgAlpha');
  const bgAlphaValEl = must<HTMLElement>('#autoBgAlphaVal');
  const photoFormatSelect = must<HTMLSelectElement>('#autoPhotoFormat');
  const tileGridSelect = must<HTMLSelectElement>('#autoTileGrid');
  const refineEnabledSelect = must<HTMLSelectElement>('#autoRefineEnabled');
  const refineStrengthInput = must<HTMLInputElement>('#autoRefineStrength');
  const refineStrengthValEl = must<HTMLElement>('#autoRefineStrengthVal');
  const refineSensitivityInput = must<HTMLInputElement>('#autoRefineSensitivity');
  const refineSensitivityValEl = must<HTMLElement>('#autoRefineSensitivityVal');
  const islandCleanupSelect = must<HTMLSelectElement>('#autoIslandCleanup');

  // Scene preselection controls
  const sceneMetaEl = must<HTMLElement>('#automationSceneMeta');
  const sceneEnabledInput = must<HTMLInputElement>('#autoSceneEnabled');
  const sceneControlsEl = must<HTMLElement>('#autoSceneControls');
  const sceneFitSelect = must<HTMLSelectElement>('#autoSceneFit');
  const sceneBackdropInput = must<HTMLInputElement>('#autoSceneBackdrop');
  const sceneScaleInput = must<HTMLInputElement>('#autoSceneScale');
  const sceneScaleValEl = must<HTMLElement>('#autoSceneScaleVal');
  const sceneXInput = must<HTMLInputElement>('#autoSceneX');
  const sceneXValEl = must<HTMLElement>('#autoSceneXVal');
  const sceneYInput = must<HTMLInputElement>('#autoSceneY');
  const sceneYValEl = must<HTMLElement>('#autoSceneYVal');
  const shadowEnabledInput = must<HTMLInputElement>('#autoShadowEnabled');
  const shadowOpacityInput = must<HTMLInputElement>('#autoShadowOpacity');
  const shadowOpacityValEl = must<HTMLElement>('#autoShadowOpacityVal');
  const shadowBlurInput = must<HTMLInputElement>('#autoShadowBlur');
  const shadowBlurValEl = must<HTMLElement>('#autoShadowBlurVal');
  const shadowAngleInput = must<HTMLInputElement>('#autoShadowAngle');
  const shadowAngleValEl = must<HTMLElement>('#autoShadowAngleVal');
  const shadowDistanceInput = must<HTMLInputElement>('#autoShadowDistance');
  const shadowDistanceValEl = must<HTMLElement>('#autoShadowDistanceVal');
  const shadowBaseInput = must<HTMLInputElement>('#autoShadowBase');
  const shadowBaseValEl = must<HTMLElement>('#autoShadowBaseVal');
  const effectsLookSelect = must<HTMLSelectElement>('#autoEffectsLook');
  const effectsEnabledInput = must<HTMLInputElement>('#autoEffectsEnabled');
  const effectInputs = new Map<EffectSliderId, HTMLInputElement>();
  const effectValueEls = new Map<EffectSliderId, HTMLElement>();
  for (const id of EFFECT_SLIDER_IDS) {
    effectInputs.set(id, must<HTMLInputElement>(`#${effectDomId(id)}`));
    effectValueEls.set(id, must<HTMLElement>(`#${effectDomId(id)}Val`));
  }
  const sceneSizeSelect = must<HTMLSelectElement>('#autoSceneSize');
  const sceneFormatSelect = must<HTMLSelectElement>('#autoSceneFormat');

  // Social preselection controls
  const socialMetaEl = must<HTMLElement>('#automationSocialMeta');
  const socialPlatformSelect = must<HTMLSelectElement>('#autoSocialPlatform');
  const socialCustomWidthInput = must<HTMLInputElement>('#autoSocialCustomWidth');
  const socialCustomHeightInput = must<HTMLInputElement>('#autoSocialCustomHeight');
  const socialFormatsEl = must<HTMLElement>('#autoSocialFormats');

  const bundle: AutomationPreselectionBundle = initialBundle();
  let queue: AutomationQueueItem[] = [];
  const selectedLibraryIds = new Set<number>();
  const sceneAssets = new SceneAssetCache();
  let renderToken = 0;
  let rafId = 0;
  let queueListSignature = '';
  let libraryPickerSignature = '';
  let dimsSignature = '';
  let sceneCarouselSignature = '';
  let syncedOnce = false;
  let batchRunning = false;
  let batchCancelRequested = false;
  let pickerCollapsed = false;
  let batchTotalCount = 0;
  let batchDoneCount = 0;
  let batchActiveId: string | null = null;
  let batchActivePercent = 0;
  let batchActiveStartedAt = 0;
  let batchActiveFillEl: HTMLElement | null = null;
  const batchDoneIds = new Set<string>();
  const batchFailedIds = new Set<string>();
  let modelSync = false;
  let editorSync = false;
  let previewDirty = false;
  let previewSourceChosen = false;
  let activeSpecIndex = 0;
  let lastActiveProduct: HTMLCanvasElement | null = null;

  const setFeedback = (message: string): void => {
    feedbackEl.textContent = message;
  };

  // ——— Preview freshness star ———
  // Editing a config control updates the Automation bundle, but a few settings
  // (mask, engine, export) never reach the live sample. A star on the Preview
  // tab mirrors an editor's unsaved marker: it clears once the user opens it.
  function updatePreviewStar(): void {
    previewStarEl.hidden = !previewDirty;
  }

  function markPreviewDirty(): void {
    if (previewDirty) return;
    previewDirty = true;
    updatePreviewStar();
  }

  // ——— Steps ———

  type AutomationStep = 'preview' | 'model' | 'editor' | 'batch';

  function setStep(step: AutomationStep): void {
    workspaceEl.dataset.step = step;
    for (const tab of stepTabs) {
      const on = tab.dataset.automationStep === step;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
    }
    for (const panel of stepPanels) panel.hidden = panel.dataset.stepPanel !== step;
    if (step === 'preview') {
      // Opening Preview acknowledges the config changes it shows.
      if (previewDirty) {
        previewDirty = false;
        updatePreviewStar();
      }
      schedulePreviewRender();
    }
  }

  for (const tab of stepTabs) {
    tab.addEventListener('click', () => {
      const step = tab.dataset.automationStep as AutomationStep | undefined;
      if (step) setStep(step);
    });
    tab.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const index = stepTabs.indexOf(tab);
      const delta = event.key === 'ArrowRight' ? 1 : stepTabs.length - 1;
      const next = stepTabs[(index + delta) % stepTabs.length];
      next.focus();
      const step = next.dataset.automationStep as AutomationStep | undefined;
      if (step) setStep(step);
    });
  }

  function applyStudioPhotoSettings(): void {
    if (!options.getPhotoSettings) return;
    const p = options.getPhotoSettings();
    bundle.photo = {
      mask: { ...p.mask },
      background: { ...p.background },
      format: p.format,
      engine: { ...p.engine },
    };
  }

  function applyStudioModelSettings(): void {
    if (!options.getPhotoSettings) return;
    bundle.photo.engine = { ...options.getPhotoSettings().engine };
  }

  function applyStudioSceneSettings(): void {
    if (!options.getSceneSettings) return;
    const s = options.getSceneSettings();
    bundle.scene = {
      ...s,
      adjustments: clampAdjustments({ ...s.adjustments, shadow: { ...s.adjustments.shadow } }),
      effects: {
        enabled: s.effects.enabled,
        activeLookId: s.effects.activeLookId,
        lighting: { ...s.effects.lighting },
        tone: { ...s.effects.tone },
        finishing: { ...s.effects.finishing },
      },
    };
  }

  function applyStudioSocialSettings(): void {
    if (!options.getSocialSettings) return;
    const soc = options.getSocialSettings();
    bundle.social = {
      platformId: soc.platformId,
      formatIds: [...soc.formatIds],
      customWidth: soc.customWidth,
      customHeight: soc.customHeight,
    };
  }

  function syncFromStudioIfNeeded(): void {
    if (syncedOnce) return;
    syncedOnce = true;
    applyStudioPhotoSettings();
    applyStudioSceneSettings();
  }

  function applySyncUi(): void {
    modelSyncToggle.setAttribute('aria-checked', String(modelSync));
    modelSyncToggle.dataset.off = String(!modelSync);
    modelSyncState.textContent = modelSync ? 'On' : 'Off';
    modelBodyEl.dataset.synced = String(modelSync);
    engineFieldsEl.dataset.synced = String(modelSync);
    modelSyncNoteEl.hidden = !modelSync;
    editorSyncToggle.setAttribute('aria-checked', String(editorSync));
    editorSyncToggle.dataset.off = String(!editorSync);
    editorSyncState.textContent = editorSync ? 'On' : 'Off';
    editorBodyEl.dataset.synced = String(editorSync);
    editorSyncNoteEl.hidden = !editorSync;
    const allSynced = modelSync && editorSync;
    previewSyncAllToggle.setAttribute('aria-checked', String(allSynced));
    previewSyncAllToggle.dataset.off = String(!allSynced);
    previewSyncAllState.textContent = allSynced ? 'On' : 'Off';
    previewSyncNoteEl.textContent = allSynced
      ? 'Engine and editor tools follow the current Studio.'
      : modelSync
        ? 'Engine controls follow the current Studio model.'
        : editorSync
          ? 'Editor tools follow the current Studio editor.'
          : 'Preview uses custom Automation settings.';
  }

  function setModelSync(on: boolean): void {
    modelSync = on;
    if (on) applyStudioModelSettings();
    applySyncUi();
    syncControlsToUi();
    schedulePreviewRender();
    markPreviewDirty();
    setFeedback(
      on
        ? 'Model controls follow the current Studio model.'
        : 'Model controls are custom — edit them in the Model step.',
    );
  }

  function setEditorSync(on: boolean): void {
    if (on) {
      previewSourceChosen = false;
      applyStudioSceneSettings();
      applyStudioSocialSettings();
    } else if (!previewSourceChosen) {
      // Detaching from the live Studio mirror must keep the scene that is on
      // screen instead of falling back to the bundle's stale default.
      const studio = options.getStudioScene?.() ?? null;
      if (studio?.enabled) {
        applyStudioSceneSettings();
        bundle.sceneEnabled = true;
      }
      applyStudioSocialSettings();
      previewSourceChosen = true;
    }
    editorSync = on;
    applySyncUi();
    syncControlsToUi();
    schedulePreviewRender();
    markPreviewDirty();
    setFeedback(
      on
        ? 'Editor tools follow the current Studio editor.'
        : 'Editor tools are custom — edit them in the Editor step.',
    );
  }

  function loadModelDefaults(): void {
    modelSync = false;
    bundle.photo.engine = { ...DEFAULT_ENGINE_SETTINGS };
    applySyncUi();
    syncControlsToUi();
    schedulePreviewRender();
    markPreviewDirty();
    setFeedback('Loaded default model controls.');
  }

  // An edit is a custom value: Sync is only "on" while the step still mirrors
  // the Studio, so detach it instead of hiding the controls.
  function detachModelSync(): void {
    if (!modelSync) return;
    modelSync = false;
    applySyncUi();
  }

  function detachEditorSync(): void {
    if (!editorSync) return;
    editorSync = false;
    applySyncUi();
  }

  function loadEditorDefaults(): void {
    editorSync = false;
    const init = initialBundle();
    bundle.sceneEnabled = init.sceneEnabled;
    bundle.scene = init.scene;
    bundle.social = init.social;
    applySyncUi();
    syncControlsToUi();
    schedulePreviewRender();
    markPreviewDirty();
    setFeedback('Loaded default editor tools.');
  }

  // Preview's single switch mirrors both steps at once, so a user who wants the
  // whole output to follow Studio does not have to visit Model and Editor.
  function setAllSync(on: boolean): void {
    modelSync = on;
    editorSync = on;
    if (on) {
      previewSourceChosen = false;
      applyStudioModelSettings();
      applyStudioSceneSettings();
      applyStudioSocialSettings();
    } else if (!previewSourceChosen) {
      const studio = options.getStudioScene?.() ?? null;
      if (studio?.enabled) {
        applyStudioSceneSettings();
        bundle.sceneEnabled = true;
      }
      applyStudioSocialSettings();
      previewSourceChosen = true;
    }
    applySyncUi();
    syncControlsToUi();
    schedulePreviewRender();
    setFeedback(
      on
        ? 'Engine and editor tools follow the current Studio.'
        : 'Engine and editor tools are custom — edit them in Model and Editor.',
    );
  }

  function loadAllDefaults(): void {
    modelSync = false;
    editorSync = false;
    bundle.photo.engine = { ...DEFAULT_ENGINE_SETTINGS };
    const init = initialBundle();
    bundle.sceneEnabled = init.sceneEnabled;
    bundle.scene = init.scene;
    bundle.social = init.social;
    applySyncUi();
    syncControlsToUi();
    schedulePreviewRender();
    setFeedback('Loaded default engine and editor tools.');
  }

  function setEffectValue(id: EffectSliderId, value: number): void {
    const effects = bundle.scene.effects;
    const patch: Partial<SceneEffectsState> = { activeLookId: null };
    if (id in effects.tone) {
      patch.tone = { ...effects.tone, [id]: value } as ToneControls;
    } else if (id in effects.lighting) {
      patch.lighting = { ...effects.lighting, [id]: value } as LightingControls;
    } else {
      patch.finishing = { ...effects.finishing, [id]: value } as FinishingControls;
    }
    bundle.scene.effects = clampEffects({ ...effects, ...patch });
    syncControlsToUi();
    schedulePreviewRender();
  }

  function renderSocialFormats(): void {
    const platform = socialPlatformById(bundle.social.platformId) ?? defaultSocialPlatform();
    const checked = new Set(bundle.social.formatIds);
    socialFormatsEl.innerHTML = '';
    for (const fmt of platform.formats) {
      const label = createEl('label', 'automationSocialCheck');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = fmt.id;
      cb.checked = checked.has(fmt.id);
      cb.addEventListener('change', () => {
        const nextIds = new Set(bundle.social.formatIds);
        if (cb.checked) {
          nextIds.add(fmt.id);
        } else {
          nextIds.delete(fmt.id);
        }
        cb.checked = nextIds.has(fmt.id);
        bundle.social.formatIds = platform.formats
          .filter((f) => nextIds.has(f.id))
          .map((f) => f.id);
        syncControlsToUi();
        schedulePreviewRender();
      });
      label.append(cb, document.createTextNode(`${fmt.label} (${fmt.width}×${fmt.height})`));
      socialFormatsEl.appendChild(label);
    }
  }

  function syncControlsToUi(allowExternal = true): void {
    // Photo
    const p = bundle.photo;
    const sceneApplied = previewScene().enabled;
    maskThresholdInput.value = String(p.mask.threshold);
    maskThresholdValEl.textContent = p.mask.threshold > 0 ? `${p.mask.threshold}%` : 'off';
    maskFeatherInput.value = String(p.mask.feather);
    maskFeatherValEl.textContent = p.mask.feather > 0 ? `${p.mask.feather}px` : 'off';
    bgModeSelect.value = p.background.kind;
    bgColorRowEl.hidden = p.background.kind !== 'color';
    bgColorInput.value = p.background.hex;
    bgAlphaInput.value = String(p.background.alpha);
    bgAlphaValEl.textContent = `${p.background.alpha}%`;
    // A composite scene paints its own background, so the custom background
    // controls are inert while it is enabled.
    bgModeSelect.disabled = sceneApplied;
    bgColorInput.disabled = sceneApplied;
    bgAlphaInput.disabled = sceneApplied;
    photoFormatSelect.value = p.format;
    photoMetaEl.textContent = p.format.toUpperCase();
    tileGridSelect.value = String(p.engine.tileGrid);
    refineEnabledSelect.value = p.engine.refineEnabled ? 'on' : 'off';
    refineStrengthInput.value = String(Math.round(p.engine.refineStrength * 100));
    refineStrengthValEl.textContent = p.engine.refineStrength.toFixed(2);
    refineSensitivityInput.value = String(Math.round(p.engine.refineEdgeSensitivity * 100));
    refineSensitivityValEl.textContent = p.engine.refineEdgeSensitivity.toFixed(2);
    islandCleanupSelect.value = p.engine.islandCleanup;

    // Scene
    const s = bundle.scene;
    const sceneState = previewScene();
    const fromStudio = !previewSourceChosen && Boolean(options.getStudioScene?.()?.enabled);
    sceneEnabledInput.checked = bundle.sceneEnabled;
    sceneControlsEl.dataset.disabled = String(!bundle.sceneEnabled);
    for (const ctrl of sceneControlsEl.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')) {
      ctrl.disabled = !bundle.sceneEnabled;
    }
    sceneMetaEl.textContent = sceneState.enabled
      ? `${fromStudio ? 'Studio · ' : ''}${sceneById(sceneState.settings.sceneId)?.name ?? 'On'}`
      : 'Off';
    sceneFitSelect.value = s.adjustments.fit;
    sceneBackdropInput.value = s.backdrop;
    sceneScaleInput.value = String(Math.round(s.adjustments.scale * 100));
    sceneScaleValEl.textContent = `${Math.round(s.adjustments.scale * 100)}%`;
    sceneXInput.value = String(Math.round(s.adjustments.offsetX * 100));
    sceneXValEl.textContent = `${Math.round(s.adjustments.offsetX * 100)}`;
    sceneYInput.value = String(Math.round(s.adjustments.offsetY * 100));
    sceneYValEl.textContent = `${Math.round(s.adjustments.offsetY * 100)}`;
    shadowEnabledInput.checked = s.adjustments.shadow.enabled;
    shadowOpacityInput.value = String(Math.round(s.adjustments.shadow.opacity * 100));
    shadowOpacityValEl.textContent = `${Math.round(s.adjustments.shadow.opacity * 100)}%`;
    shadowBlurInput.value = String(Math.round(s.adjustments.shadow.blur * 100));
    shadowBlurValEl.textContent = `${Math.round(s.adjustments.shadow.blur * 100)}%`;
    shadowAngleInput.value = String(Math.round(s.adjustments.shadow.angle));
    shadowAngleValEl.textContent = `${s.adjustments.shadow.angle > 0 ? '+' : ''}${Math.round(s.adjustments.shadow.angle)}°`;
    shadowDistanceInput.value = String(Math.round(s.adjustments.shadow.offset * 100));
    shadowDistanceValEl.textContent = `${Math.round(s.adjustments.shadow.offset * 100)}%`;
    shadowBaseInput.value = String(Math.round(s.adjustments.shadow.base * 100));
    shadowBaseValEl.textContent = `${Math.round(s.adjustments.shadow.base * 100)}%`;
    effectsLookSelect.value = s.effects.activeLookId ?? '';
    effectsEnabledInput.checked = s.effects.enabled;
    for (const id of EFFECT_SLIDER_IDS) {
      const value = readEffectValue(s.effects, id);
      const input = effectInputs.get(id);
      const valueEl = effectValueEls.get(id);
      if (input) input.value = String(Math.round(value));
      if (valueEl) valueEl.textContent = effectDisplay(id, value);
    }
    sceneSizeSelect.value = s.sizePresetId;
    sceneFormatSelect.value = s.format;

    // Social
    const platform = socialPlatformById(bundle.social.platformId) ?? defaultSocialPlatform();
    socialPlatformSelect.value = platform.id;
    socialCustomWidthInput.value =
      bundle.social.customWidth === null ? '' : String(bundle.social.customWidth);
    socialCustomHeightInput.value =
      bundle.social.customHeight === null ? '' : String(bundle.social.customHeight);
    const sizeCount = bundle.social.formatIds.length;
    socialMetaEl.textContent =
      sizeCount > 0 ? `${platform.label} · ${sizeCount}` : 'No social sizes';
    renderSocialFormats();

    // Active studio cut-out option: a fresh cut-out becomes the default preview
    // again, even if Scenes was chosen earlier in the session.
    const activeProduct = allowExternal ? options.getProduct?.() ?? null : null;
    if (activeProduct && activeProduct !== lastActiveProduct) previewSourceChosen = false;
    lastActiveProduct = activeProduct;
    renderDimsCarousel();
    renderSceneCarousel();
  }

  function previewProduct(): HTMLCanvasElement | null {
    return options.getProduct?.() ?? null;
  }

  /**
   * The preview mirrors the Photo tab until the user touches an Automation scene
   * control; after that the Automation preselection is in charge, so the control
   * they just moved is the one the preview and batch use.
   */
  function previewScene(): { enabled: boolean; settings: ScenePresetSettings } {
    if (!previewSourceChosen) {
      const studio = options.getStudioScene?.() ?? null;
      if (studio?.enabled) return studio;
    }
    return { enabled: bundle.sceneEnabled, settings: bundle.scene };
  }

  function activeSceneId(): string {
    const scene = previewScene();
    return scene.enabled ? scene.settings.sceneId : bundle.scene.sceneId;
  }

  /**
   * Touching a scene control takes the preview off the Studio cut-out, so the
   * control the user just moved is the one the preview and batch use.
   */
  function takeOverSceneSource(): void {
    if (previewSourceChosen && !editorSync) return;
    // While the preview follows the Studio, the Automation bundle still holds its
    // own defaults. Seed it with the scene on screen first, so the control the
    // user just moved edits that scene instead of jumping to the first default.
    const studio = options.getStudioScene?.() ?? null;
    if (!previewSourceChosen && studio?.enabled) {
      applyStudioSceneSettings();
      bundle.sceneEnabled = true;
    }
    previewSourceChosen = true;
    // A manual scene choice means the Automation preselection is authoritative;
    // otherwise a later refresh re-applies the Studio scene and resets it.
    if (editorSync) {
      editorSync = false;
      applySyncUi();
    }
    sceneCarouselSignature = '';
    renderSceneCarousel();
  }

  function dimensionSpecs(): BatchOutputSpec[] {
    const specs = outputSpecs();
    if (specs.length === 1 && specs[0].width === 0) {
      const product = previewProduct();
      return [
        {
          ...specs[0],
          width: product?.width ?? 0,
          height: product?.height ?? 0,
        },
      ];
    }
    return specs;
  }

  function renderDimsCarousel(): void {
    const specs = dimensionSpecs();
    if (activeSpecIndex >= specs.length) activeSpecIndex = 0;
    const signature = `${specs
      .map((spec) => `${spec.label}:${spec.width}x${spec.height}`)
      .join('|')}#${activeSpecIndex}`;
    if (signature === dimsSignature) return;
    dimsSignature = signature;
    dimsCarouselEl.innerHTML = '';
    dimsCarouselEl.classList.toggle('is-single', specs.length === 1);
    dimsCarouselEl.classList.toggle('is-few', specs.length <= 3);
    specs.forEach((spec, index) => {
      const chip = createEl(
        'button',
        'automationDimChip',
        spec.width > 0 && spec.height > 0 ? `${spec.width}×${spec.height}` : 'Auto',
      );
      chip.type = 'button';
      chip.setAttribute('role', 'listitem');
      chip.classList.toggle('is-active', index === activeSpecIndex);
      chip.setAttribute('aria-pressed', String(index === activeSpecIndex));
      chip.addEventListener('click', () => {
        activeSpecIndex = index;
        dimsSignature = '';
        renderDimsCarousel();
        schedulePreviewRender();
      });
      dimsCarouselEl.appendChild(chip);
    });
    requestAnimationFrame(() => {
      const active = dimsCarouselEl.querySelector<HTMLElement>('.automationDimChip.is-active');
      if (!active) return;
      const left = active.offsetLeft - (dimsCarouselEl.clientWidth - active.clientWidth) / 2;
      dimsCarouselEl.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
    });
  }

  function renderSceneCarousel(): void {
    const selectedId = activeSceneId();
    const signature = `${FREE_SCENES.map((scene) => scene.id).join('|')}#${selectedId}`;
    if (signature === sceneCarouselSignature) return;
    sceneCarouselSignature = signature;
    sceneCarouselEl.innerHTML = '';
    for (const scene of FREE_SCENES) {
      const card = createEl('button', 'automationSceneCard');
      card.type = 'button';
      card.title = scene.name;
      card.setAttribute('aria-pressed', String(scene.id === selectedId));
      card.classList.toggle('is-active', scene.id === selectedId);
      const img = document.createElement('img');
      img.src = scene.thumbnail;
      img.alt = '';
      img.loading = 'lazy';
      const label = createEl('span', 'automationSceneLabel', scene.name);
      card.append(img, label);
      card.addEventListener('click', () => {
        takeOverSceneSource();
        bundle.scene.sceneId = scene.id;
        bundle.sceneEnabled = true;
        syncControlsToUi();
        schedulePreviewRender();
        setFeedback(`Scene preview: ${scene.name}.`);
      });
      sceneCarouselEl.appendChild(card);
    }
  }

  function schedulePreviewRender(): void {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      void renderPreview();
    });
  }

  async function renderPreview(): Promise<void> {
    const token = ++renderToken;
    const product = previewProduct();
    const sceneState = previewScene();
    const specs = dimensionSpecs();
    const activeSpec = specs[Math.min(activeSpecIndex, Math.max(0, specs.length - 1))];
    const targetSize = sizePresetById(sceneState.settings.sizePresetId);
    const baseW =
      activeSpec?.width ||
      (sceneState.enabled ? targetSize.width || 1200 : Math.max(800, product?.width ?? 800));
    const baseH =
      activeSpec?.height ||
      (sceneState.enabled ? targetSize.height || 900 : Math.max(600, product?.height ?? 600));
    // Render the preview at a stable display resolution while keeping the
    // target's aspect ratio. Scaling *up* a small custom size (instead of
    // flooring the canvas at 320×240) keeps it crisp and undistorted; the real
    // export dimensions are applied later by `composeOutputs`.
    const maxPreview = 900;
    const previewScale = maxPreview / Math.max(baseW, baseH);
    const width = Math.max(1, Math.round(baseW * previewScale));
    const height = Math.max(1, Math.round(baseH * previewScale));

    previewCanvas.width = width;
    previewCanvas.height = height;
    previewCanvas.style.aspectRatio = `${width} / ${height}`;
    const ctx = previewCanvas.getContext('2d');
    if (!ctx) return;

    const drawWaiting = (): void => {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = 'rgba(51, 65, 85, 0.85)';
      ctx.font = '600 16px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Waiting for the current photo cut-out…', width / 2, height / 2);
      previewStageEl.dataset.transparent = 'true';
    };

    if (sceneState.enabled) {
      const scene = sceneById(sceneState.settings.sceneId) ?? defaultScene();
      const bgImg = await sceneAssets.get(scene.background);
      if (token !== renderToken) return;
      if (!product) {
        drawWaiting();
        return;
      }
      const bgW = bgImg ? (bgImg instanceof HTMLImageElement ? bgImg.naturalWidth : bgImg.width) : 0;
      const bgH = bgImg ? (bgImg instanceof HTMLImageElement ? bgImg.naturalHeight : bgImg.height) : 0;
      const input = {
        ...drawInputFrom(
          width,
          height,
          product,
          null,
          scene.placement,
          sceneState.settings.adjustments,
          scene.shadow,
          sceneState.settings.backdrop,
          false,
          sceneState.settings.effects,
        ),
        background: bgImg,
        backgroundWidth: bgW,
        backgroundHeight: bgH,
      };
      drawScene(ctx, input, createCanvasSurface);
      previewStageEl.dataset.transparent = 'false';
      return;
    }

    // Photo mode preview: checkerboard or preselected Photo background color/alpha.
    ctx.clearRect(0, 0, width, height);
    const bg = bundle.photo.background;
    if (bg.kind === 'color') {
      ctx.fillStyle = toRgba(bg);
      ctx.fillRect(0, 0, width, height);
      previewStageEl.dataset.transparent = String(bg.alpha < 100);
    } else {
      previewStageEl.dataset.transparent = 'true';
    }
    if (!product) {
      drawWaiting();
      return;
    }
    const pad = 0.08;
    const availW = width * (1 - pad * 2);
    const availH = height * (1 - pad * 2);
    const fitScale = Math.min(availW / product.width, availH / product.height);
    const drawW = product.width * fitScale;
    const drawH = product.height * fitScale;
    ctx.save();
    if (bundle.photo.mask.feather > 0) {
      ctx.filter = `blur(${Math.min(4, bundle.photo.mask.feather * 0.12).toFixed(2)}px)`;
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(product, (width - drawW) / 2, (height - drawH) / 2, drawW, drawH);
    ctx.restore();
  }

  // ——— Batch runner ———

  // The archive is built in memory, so a huge queue must not grow without a
  // ceiling: stop after the image that crosses it and deliver what exists.
  const BATCH_ARCHIVE_LIMIT = 300 * 1024 * 1024;

  interface BatchOutputSpec {
    label: string;
    /** 0 means "the product's own size" (Photo mode without a Social preset). */
    width: number;
    height: number;
    format: ExportFormat;
  }

  let batchQuote: AutomationBatchQuote | null = null;

  function billableImageCount(): number {
    return queue.filter((item) => !item.hasCutout).length;
  }

  function renderBatchQuote(): void {
    const billable = billableImageCount();
    batchQuote = options.quoteBatch?.(billable) ?? null;
    const cap = checkBatchSize(options.getPlan?.() ?? 'free', queue.length);
    const overCap = queue.length > 0 && !cap.allowed;
    if (overCap) {
      const limit = Number.isFinite(cap.limit) ? cap.limit : queue.length;
      quoteValueEl.textContent = `${limit} image limit · remove ${queue.length - limit} to start`;
      quoteValueEl.title = cap.reason ?? 'That batch is too large.';
      quoteValueEl.classList.add('is-blocked');
      topUpBtn.hidden = true;
      return;
    }
    if (!batchQuote) {
      quoteValueEl.textContent = queue.length === 0 ? 'Queue an image' : 'Quote unavailable';
      topUpBtn.hidden = true;
      return;
    }
    if (queue.length === 0) {
      quoteValueEl.textContent = 'Queue an image';
    } else if (batchQuote.billableImages === 0) {
      quoteValueEl.textContent = 'No model runs needed · $0.00';
    } else {
      quoteValueEl.textContent = `${formatCreditCents(batchQuote.cents)} · ${batchQuote.label}`;
    }
    quoteValueEl.title = batchQuote.reason ?? '';
    quoteValueEl.classList.toggle('is-blocked', !batchQuote.affordable);
    topUpBtn.hidden = batchQuote.affordable;
    topUpBtn.title = batchQuote.reason ?? 'Raise the manual limit or view VIP plans';
  }

  function updateStartButton(): void {
    if (batchRunning) {
      startBtn.disabled = false;
      startLabelEl.textContent = 'Stop batch';
      startBtn.title = 'Stop after the current image';
      startBtn.dataset.running = 'true';
      return;
    }
    const blocked = batchQuote !== null && !batchQuote.affordable && batchQuote.billableImages > 0;
    const cap = checkBatchSize(options.getPlan?.() ?? 'free', queue.length);
    const overCap = queue.length > 0 && !cap.allowed;
    const overBy = overCap && Number.isFinite(cap.limit) ? queue.length - cap.limit : 0;
    startLabelEl.textContent = 'Start batch';
    startBtn.dataset.running = 'false';
    startBtn.disabled = queue.length === 0 || blocked || overCap;
    startBtn.title =
      queue.length === 0
        ? 'Queue at least one image to start'
        : overCap
          ? `${cap.reason ?? 'That batch is too large.'}${
              overBy > 0 ? ` Remove ${overBy} to start.` : ''
            }`
          : blocked
            ? (batchQuote?.reason ?? 'Not enough demo credit for this batch')
            : `Run ${queue.length} queued image${queue.length === 1 ? '' : 's'}`;
  }

  function outputSpecs(): BatchOutputSpec[] {
    const sceneState = previewScene();
    const format: ExportFormat = sceneState.enabled
      ? (sceneState.settings.format as ExportFormat)
      : bundle.photo.format;
    const platform = socialPlatformById(bundle.social.platformId) ?? defaultSocialPlatform();
    const formats = platform.formats.filter((f) => bundle.social.formatIds.includes(f.id));
    const specs: BatchOutputSpec[] = formats.map((f) => ({
      label: `${platform.id}-${f.id}`,
      width: f.width,
      height: f.height,
      format,
    }));
    const customW = bundle.social.customWidth;
    const customH = bundle.social.customHeight;
    if (customW && customH && !specs.some((s) => s.width === customW && s.height === customH)) {
      specs.push({ label: `custom-${customW}x${customH}`, width: customW, height: customH, format });
    }
    if (specs.length > 0) return specs;
    if (sceneState.enabled) {
      const size = sizePresetById(sceneState.settings.sizePresetId);
      return [
        {
          label: size.id,
          width: size.width || 1600,
          height: size.height || 1200,
          format,
        },
      ];
    }
    return [{ label: 'cutout', width: 0, height: 0, format }];
  }

  async function drawComposite(
    width: number,
    height: number,
    product: HTMLCanvasElement,
  ): Promise<HTMLCanvasElement | null> {
    const w = Math.max(1, Math.round(width || product.width));
    const h = Math.max(1, Math.round(height || product.height));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const sceneState = previewScene();
    if (sceneState.enabled) {
      const scene = sceneById(sceneState.settings.sceneId) ?? defaultScene();
      const bgImg = await sceneAssets.get(scene.background);
      const bgW = bgImg ? (bgImg instanceof HTMLImageElement ? bgImg.naturalWidth : bgImg.width) : 0;
      const bgH = bgImg ? (bgImg instanceof HTMLImageElement ? bgImg.naturalHeight : bgImg.height) : 0;
      const input = {
        ...drawInputFrom(
          w,
          h,
          product,
          null,
          scene.placement,
          sceneState.settings.adjustments,
          scene.shadow,
          sceneState.settings.backdrop,
          false,
          sceneState.settings.effects,
        ),
        background: bgImg,
        backgroundWidth: bgW,
        backgroundHeight: bgH,
      };
      drawScene(ctx, input, createCanvasSurface);
      return canvas;
    }

    const bg = bundle.photo.background;
    if (bg.kind === 'color') {
      ctx.fillStyle = toRgba(bg);
      ctx.fillRect(0, 0, w, h);
    }
    const pad = 0.08;
    const fit = Math.min(
      (w * (1 - pad * 2)) / product.width,
      (h * (1 - pad * 2)) / product.height,
    );
    const drawW = product.width * fit;
    const drawH = product.height * fit;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(product, (w - drawW) / 2, (h - drawH) / 2, drawW, drawH);
    return canvas;
  }

  function safeName(value: string): string {
    return (
      value
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-z0-9._-]+/gi, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60) || 'photo'
    );
  }

  function uniqueZipName(name: string, used: Set<string>): string {
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    let n = 2;
    while (used.has(`${stem}-${n}${ext}`)) n += 1;
    const next = `${stem}-${n}${ext}`;
    used.add(next);
    return next;
  }

  async function composeOutputs(
    product: HTMLCanvasElement,
    baseName: string,
  ): Promise<ZipEntry[]> {
    const used = new Set<string>();
    const entries: ZipEntry[] = [];
    const sceneState = previewScene();
    for (const spec of outputSpecs()) {
      const canvas = await drawComposite(spec.width, spec.height, product);
      if (!canvas) continue;
      const dataUrl = canvasToDataUrl(
        canvas,
        spec.format,
        sceneState.enabled ? DEFAULT_BACKGROUND : bundle.photo.background,
      );
      const extension = exportFormatInfo(spec.format).extension;
      entries.push({
        name: uniqueZipName(
          `${safeName(baseName)}-${spec.label}-${canvas.width}x${canvas.height}.${extension}`,
          used,
        ),
        data: dataUrlToBytes(dataUrl),
      });
    }
    return entries;
  }

  function resetBatchProgress(): void {
    batchTotalCount = 0;
    batchDoneCount = 0;
    batchActiveId = null;
    batchActivePercent = 0;
    batchActiveFillEl = null;
    batchDoneIds.clear();
    batchFailedIds.clear();
  }

  function batchTotalPercent(): number {
    if (batchTotalCount === 0) return 0;
    const active = batchActiveId ? batchActivePercent / 100 : 0;
    return Math.min(100, Math.round(((batchDoneCount + active) / batchTotalCount) * 100));
  }

  function paintBatchProgress(): void {
    if (batchActiveFillEl) {
      batchActiveFillEl.style.setProperty('--batch-item-progress', `${batchActivePercent}%`);
    }
    if (batchTotalCount > 0) {
      batchTotalEl.hidden = false;
      batchTotalEl.textContent = `${batchTotalPercent()}%`;
    } else {
      batchTotalEl.hidden = true;
      batchTotalEl.textContent = '0%';
    }
  }

  async function startBatch(): Promise<void> {
    if (batchRunning) {
      batchCancelRequested = true;
      setFeedback('Stopping after the current image…');
      return;
    }
    const block = (message: string, kind: 'warn' | 'error' = 'warn'): void => {
      setFeedback(message);
      options.notify?.(message, kind);
    };
    if (!options.cutoutForItem) {
      block('The batch runner is not connected to the model.', 'error');
      return;
    }
    if (queue.length === 0) {
      block('Queue at least one image to start.');
      return;
    }
    const plan = options.getPlan?.() ?? 'free';
    const cap = checkBatchSize(plan, queue.length);
    if (!cap.allowed) {
      const over = Number.isFinite(cap.limit) ? queue.length - cap.limit : 0;
      block(
        `${cap.reason ?? 'That batch is too large.'}${over > 0 ? ` Remove ${over} to start.` : ''}`,
      );
      return;
    }

    const billableTotal = billableImageCount();
    let batchCharge: AutomationBatchCharge | null = null;
    if (options.chargeBatch) {
      let charge: AutomationBatchCharge;
      try {
        charge = options.chargeBatch(billableTotal);
      } catch (err) {
        block(
          `The batch could not be charged: ${err instanceof Error ? err.message : String(err)}`,
          'error',
        );
        return;
      }
      if (!charge.ok) {
        block(charge.reason ?? 'Not enough demo credit for this batch.', 'warn');
        options.log?.(`Automation batch blocked: ${charge.reason ?? 'not enough demo credit'}`);
        return;
      }
      if (charge.chargedCents > 0) batchCharge = charge;
    }

    const items = [...queue];
    const entries: ZipEntry[] = [];
    let done = 0;
    let billableDone = 0;
    let archiveBytes = 0;
    let archiveFull = false;
    batchRunning = true;
    batchCancelRequested = false;
    pickerCollapsed = true;
    resetBatchProgress();
    batchTotalCount = items.length;
    updateStartButton();
    queueListSignature = '';
    renderQueueUi();
    options.log?.(`Automation batch started: ${items.length} image(s).`);

    // Per-item fills follow the run's real percentage when it is available and
    // otherwise advance on a time floor, so a cached/composited item still moves.
    const progressTimer = window.setInterval(() => {
      if (!batchRunning || !batchActiveId) return;
      const real = options.getRunPercent?.();
      const floor = Math.min(90, (performance.now() - batchActiveStartedAt) / 40);
      const next = Math.min(100, Math.max(batchActivePercent, real ?? 0, floor));
      if (next > batchActivePercent) {
        batchActivePercent = next;
        paintBatchProgress();
      }
    }, 120);
    try {
      for (let i = 0; i < items.length; i += 1) {
        if (batchCancelRequested) break;
        const item = items[i];
        const wasBillable = !item.hasCutout;
        batchActiveId = item.id;
        batchActivePercent = 0;
        batchActiveStartedAt = performance.now();
        queueListSignature = '';
        renderQueueUi();
        setFeedback(`Processing ${i + 1} of ${items.length}: ${item.name}…`);
        let product: HTMLCanvasElement | null = null;
        try {
          product = await options.cutoutForItem(item, bundle.photo.engine);
        } catch {
          product = null;
        }
        if (!product) {
          options.log?.(`Automation batch: skipped ${item.name} (no cut-out).`);
          batchFailedIds.add(item.id);
          batchDoneCount += 1;
          batchActiveId = null;
          queueListSignature = '';
          renderQueueUi();
          continue;
        }
        if (wasBillable) billableDone += 1;
        try {
          const outputs = await composeOutputs(product, item.name);
          for (const output of outputs) archiveBytes += output.data.byteLength;
          entries.push(...outputs);
          done += 1;
        } catch {
          options.log?.(`Automation batch: could not encode ${item.name}.`);
          batchFailedIds.add(item.id);
          batchDoneCount += 1;
          batchActiveId = null;
          queueListSignature = '';
          renderQueueUi();
          continue;
        }
        batchDoneIds.add(item.id);
        batchDoneCount += 1;
        batchActiveId = null;
        batchActivePercent = 0;
        queueListSignature = '';
        renderQueueUi();
        setFeedback(`Processed ${i + 1} of ${items.length}: ${item.name}.`);
        if (archiveBytes > BATCH_ARCHIVE_LIMIT) {
          archiveFull = true;
          options.log?.('Automation batch stopped at the 300 MB archive limit.');
          break;
        }
      }
    } finally {
      window.clearInterval(progressTimer);
      batchRunning = false;
      batchCancelRequested = false;
      batchActiveId = null;
      batchActivePercent = 0;
      const unused = Math.max(0, billableTotal - billableDone);
      if (batchCharge && unused > 0) options.refundBatch?.(unused, batchCharge);
      updateStartButton();
      queueListSignature = '';
      renderQueueUi();
      renderLibraryPicker();
    }

    if (entries.length === 0) {
      setFeedback('The batch finished with no output.');
      options.log?.('Automation batch finished with no output.');
      return;
    }
    const url = URL.createObjectURL(createZipBlob(entries));
    const link = document.createElement('a');
    link.href = url;
    link.download = `automation-batch-${entries.length}-files.zip`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    const skipped = items.length - done;
    setFeedback(
      `Batch finished: ${done} image${done === 1 ? '' : 's'}, ${entries.length} file${
        entries.length === 1 ? '' : 's'
      }${skipped > 0 ? `, ${skipped} skipped` : ''}.` +
        (archiveFull ? ' The 300 MB archive limit stopped the run early.' : ''),
    );
    options.log?.(`Automation batch finished: ${done} image(s), ${entries.length} file(s).`);
  }

  // ——— Batch Queue (Library + Folder/Files) ———

  function renderQueueUi(): void {
    const total = queue.length;
    if (!batchRunning && batchTotalCount > 0 && total !== batchTotalCount) resetBatchProgress();
    queueBadgeEl.textContent = String(total);
    queueCountEl.textContent = String(total);
    batchMetaEl.textContent = `${total} queued`;
    clearQueueBtn.disabled = total === 0 || batchRunning;
    addImagesBtn.disabled = batchRunning;
    addFolderBtn.disabled = batchRunning;
    pickerEl.hidden = pickerCollapsed;
    pickerToggleBtn.setAttribute('aria-expanded', String(!pickerCollapsed));
    pickerToggleBtn.textContent = pickerCollapsed ? 'Show' : 'Hide';
    pickerToggleBtn.title = pickerCollapsed ? 'Show image selection' : 'Hide image selection';
    const cap = checkBatchSize(options.getPlan?.() ?? 'free', total);
    const overCap = total > 0 && !cap.allowed;
    const overBy = overCap && Number.isFinite(cap.limit) ? total - cap.limit : 0;
    queueHintEl.textContent = batchRunning
      ? 'Batch running — the queue is locked until it finishes.'
      : overCap
        ? `${cap.reason ?? 'That batch is too large.'}${
            overBy > 0 ? ` Remove ${overBy} to start.` : ''
          }`
        : total > 0
          ? `${total} queued — add more from Library, a folder, or local files.`
          : 'Select images from Library, or add a folder or local files.';
    renderBatchQuote();
    updateStartButton();

    const stateFor = (id: string): string =>
      batchActiveId === id
        ? 'a'
        : batchDoneIds.has(id)
          ? 'd'
          : batchFailedIds.has(id)
            ? 'f'
            : 'p';
    const signature = `${batchRunning ? '1' : '0'}|${pickerCollapsed ? '1' : '0'}|${queue
      .map((item) => `${item.id}:${item.previewUrl}:${stateFor(item.id)}`)
      .join('|')}`;
    if (signature === queueListSignature) {
      paintBatchProgress();
      return;
    }
    queueListSignature = signature;

    queueListEl.innerHTML = '';
    if (queue.length === 0) {
      queueListEl.appendChild(createEl('li', 'automationQueueEmpty', 'No images queued yet.'));
      batchActiveFillEl = null;
    } else {
      queue.forEach((item, index) => {
        const active = batchActiveId === item.id;
        const finished = batchDoneIds.has(item.id);
        const failed = batchFailedIds.has(item.id);
        const li = createEl('li', 'automationQueueItem');
        li.dataset.queueId = item.id;
        li.classList.toggle('is-active', active);
        li.classList.toggle('is-done', finished);
        li.classList.toggle('is-failed', failed);

        const progress = createEl('span', 'automationQueueProgress');
        progress.setAttribute('aria-hidden', 'true');
        progress.style.setProperty(
          '--batch-item-progress',
          `${active ? batchActivePercent : finished ? 100 : 0}%`,
        );

        const thumb = document.createElement('img');
        thumb.className = 'automationQueueThumb';
        thumb.alt = '';
        thumb.src = item.previewUrl;

        const info = createEl('div', 'automationQueueInfo');
        info.appendChild(createEl('span', 'automationQueueName', `${index + 1}. ${item.name}`));
        info.appendChild(
          createEl(
            'span',
            'automationQueueMeta',
            `${item.source === 'library' ? 'Library' : 'Disk'} · ${item.width}×${item.height}${
              active ? ' · Processing…' : finished ? ' · Done' : failed ? ' · Skipped' : ''
            }`,
          ),
        );

        const removeBtn = createEl('button', 'automationQueueRemove', '×');
        removeBtn.type = 'button';
        removeBtn.disabled = batchRunning;
        removeBtn.setAttribute('aria-label', `Remove ${item.name} from Automation queue`);
        removeBtn.addEventListener('click', () => {
          const { nextQueue, removed } = removeQueueItem(queue, item.id);
          queue = nextQueue;
          if (removed && removed.source === 'file' && removed.previewUrl.startsWith('blob:')) {
            URL.revokeObjectURL(removed.previewUrl);
          }
          renderQueueUi();
          renderLibraryPicker();
        });

        li.append(progress, thumb, info, removeBtn);
        queueListEl.appendChild(li);
      });
      batchActiveFillEl = queueListEl.querySelector<HTMLElement>(
        '.automationQueueItem.is-active .automationQueueProgress',
      );
    }
    paintBatchProgress();
  }

  function renderLibraryPicker(allowExternal = true): void {
    const libraryItems = allowExternal ? (options.getLibraryItems?.() ?? []) : [];
    const liveIds = new Set(libraryItems.map((item) => item.id));
    for (const id of [...selectedLibraryIds]) {
      if (!liveIds.has(id)) selectedLibraryIds.delete(id);
    }

    const queuedLibIds = new Set(
      queue.map((q) => q.libraryId).filter((id): id is number => typeof id === 'number'),
    );
    const signature = [
      allowExternal ? '1' : '0',
      batchRunning ? '1' : '0',
      libraryItems
        .map((item) => `${item.id}:${item.name}:${item.previewUrl}:${item.hasCutout ? '1' : '0'}`)
        .join('|'),
      [...queuedLibIds].sort((a, b) => a - b).join(','),
      [...selectedLibraryIds].sort((a, b) => a - b).join(','),
    ].join('~');
    if (signature === libraryPickerSignature) {
      updateLibraryPickerButtons();
      return;
    }
    libraryPickerSignature = signature;

    libraryListEl.innerHTML = '';
    if (libraryItems.length === 0) {
      libraryListEl.appendChild(
        createEl('p', 'automationQueueEmpty', 'No Session Library images yet.'),
      );
      libSelectAllBtn.disabled = true;
      addLibraryBtn.disabled = true;
      return;
    }

    libSelectAllBtn.disabled = false;

    for (const item of libraryItems) {
      const row = createEl('label', 'automationLibRow');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = selectedLibraryIds.has(item.id);
      cb.addEventListener('change', () => {
        if (cb.checked) selectedLibraryIds.add(item.id);
        else selectedLibraryIds.delete(item.id);
        updateLibraryPickerButtons();
      });

      const thumb = document.createElement('img');
      thumb.className = 'automationLibThumb';
      thumb.alt = '';
      thumb.src = item.previewUrl;

      const text = createEl('span', 'automationLibName', item.name);
      const state = createEl(
        'span',
        'automationLibTag',
        queuedLibIds.has(item.id) ? 'Queued' : item.hasCutout ? 'Cut-out' : 'Raw',
      );
      row.append(cb, thumb, text, state);
      libraryListEl.appendChild(row);
    }
    updateLibraryPickerButtons();
  }

  function updateLibraryPickerButtons(): void {
    const libraryItems = options.getLibraryItems?.() ?? [];
    addLibraryBtn.disabled = selectedLibraryIds.size === 0 || batchRunning;
    libSelectAllBtn.textContent =
      libraryItems.length > 0 && selectedLibraryIds.size === libraryItems.length
        ? 'None'
        : 'All';
  }

  function addLibraryItems(items: readonly AutomationLibrarySource[]): {
    added: number;
    skippedOverflow: number;
    skippedDuplicate: number;
  } {
    const res = appendLibraryToQueue(queue, items);
    queue = res.nextQueue;
    renderQueueUi();
    renderLibraryPicker();
    if (res.addedCount > 0) setStep('batch');
    const parts: string[] = [];
    if (res.addedCount > 0) parts.push(`Added ${res.addedCount} Library image(s) to Batch.`);
    if (parts.length > 0) setFeedback(parts.join(' '));
    return {
      added: res.addedCount,
      skippedOverflow: res.skippedOverflow,
      skippedDuplicate: res.skippedDuplicate,
    };
  }

  async function addLocalFiles(rawFiles: File[], fromFolder: boolean): Promise<void> {
    const imageFiles = rawFiles.filter((f) => isSupportedImageFile(f.name, f.type));
    if (imageFiles.length === 0) {
      setFeedback(
        fromFolder
          ? 'No PNG, JPG, or WebP images were found in that folder.'
          : 'Choose PNG, JPG, or WebP images.',
      );
      return;
    }
    const candidates = imageFiles;
    const prepared: {
      id: string;
      name: string;
      width: number;
      height: number;
      previewUrl: string;
      blob: Blob;
    }[] = [];

    for (const file of candidates) {
      const url = URL.createObjectURL(file);
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        prepared.push({
          id: `file-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          width: img.naturalWidth || 0,
          height: img.naturalHeight || 0,
          previewUrl: url,
          blob: file,
        });
      } catch {
        URL.revokeObjectURL(url);
      }
    }

    const res = appendFilesToQueue(queue, prepared);
    queue = res.nextQueue;
    renderQueueUi();
    const skipped = imageFiles.length - res.addedCount;
    setFeedback(
      skipped > 0
        ? `Added ${res.addedCount} image(s) from ${fromFolder ? 'folder' : 'device'}; ${skipped} could not be read.`
        : `Added ${res.addedCount} image(s) from ${fromFolder ? 'folder' : 'device'} (${queue.length} queued).`,
    );
  }

  // ——— Event Wiring ———

  // Capture phase: seed the bundle from the scene on screen before the control's
  // own handler writes the user's change, so the takeover edits that scene.
  sceneControlsEl.addEventListener('input', takeOverSceneSource, true);
  sceneControlsEl.addEventListener('change', takeOverSceneSource, true);

  modelSyncToggle.addEventListener('click', () => setModelSync(!modelSync));
  editorSyncToggle.addEventListener('click', () => setEditorSync(!editorSync));
  previewSyncAllToggle.addEventListener('click', () => setAllSync(!(modelSync && editorSync)));
  modelDefaultBtn.addEventListener('click', loadModelDefaults);
  editorDefaultBtn.addEventListener('click', loadEditorDefaults);
  previewDefaultBtn.addEventListener('click', loadAllDefaults);

  maskThresholdInput.addEventListener('input', () => {
    bundle.photo.mask = { ...bundle.photo.mask, threshold: Number(maskThresholdInput.value) || 0 };
    syncControlsToUi();
    schedulePreviewRender();
  });
  maskFeatherInput.addEventListener('input', () => {
    bundle.photo.mask = { ...bundle.photo.mask, feather: Number(maskFeatherInput.value) || 0 };
    syncControlsToUi();
    schedulePreviewRender();
  });
  bgModeSelect.addEventListener('change', () => {
    bundle.photo.background =
      bgModeSelect.value === 'color'
        ? { kind: 'color', hex: bgColorInput.value || '#ffffff', alpha: Number(bgAlphaInput.value) || 100 }
        : { kind: 'transparent', hex: '#ffffff', alpha: 0 };
    syncControlsToUi();
    schedulePreviewRender();
  });
  bgColorInput.addEventListener('input', () => {
    bundle.photo.background = {
      kind: 'color',
      hex: bgColorInput.value,
      alpha: Number(bgAlphaInput.value) || 100,
    };
    syncControlsToUi();
    schedulePreviewRender();
  });
  bgAlphaInput.addEventListener('input', () => {
    bundle.photo.background = {
      kind: 'color',
      hex: bgColorInput.value || '#ffffff',
      alpha: Number(bgAlphaInput.value) || 0,
    };
    syncControlsToUi();
    schedulePreviewRender();
  });
  photoFormatSelect.addEventListener('change', () => {
    bundle.photo.format = photoFormatSelect.value as ExportFormat;
    syncControlsToUi();
  });
  tileGridSelect.addEventListener('change', () => {
    const grid = Number(tileGridSelect.value);
    bundle.photo.engine = {
      ...bundle.photo.engine,
      tileGrid: (grid === 2 || grid === 3 || grid === 4 ? grid : 1) as AutomationEngineSettings['tileGrid'],
    };
    syncControlsToUi();
  });
  refineEnabledSelect.addEventListener('change', () => {
    bundle.photo.engine = {
      ...bundle.photo.engine,
      refineEnabled: refineEnabledSelect.value !== 'off',
    };
    syncControlsToUi();
  });
  refineStrengthInput.addEventListener('input', () => {
    bundle.photo.engine = {
      ...bundle.photo.engine,
      refineStrength: Math.max(0, Math.min(100, Number(refineStrengthInput.value))) / 100,
    };
    syncControlsToUi();
  });
  refineSensitivityInput.addEventListener('input', () => {
    bundle.photo.engine = {
      ...bundle.photo.engine,
      refineEdgeSensitivity:
        Math.max(5, Math.min(400, Number(refineSensitivityInput.value))) / 100,
    };
    syncControlsToUi();
  });
  islandCleanupSelect.addEventListener('change', () => {
    bundle.photo.engine = {
      ...bundle.photo.engine,
      islandCleanup: islandCleanupSelect.value === 'strict' ? 'strict' : 'fine',
    };
    syncControlsToUi();
  });

  sceneEnabledInput.addEventListener('change', () => {
    bundle.sceneEnabled = sceneEnabledInput.checked;
    takeOverSceneSource();
    syncControlsToUi();
    schedulePreviewRender();
  });
  sceneFitSelect.addEventListener('change', () => {
    bundle.scene.adjustments = clampAdjustments({
      ...bundle.scene.adjustments,
      fit: sceneFitSelect.value === 'contain' ? 'contain' : 'cover',
    });
    schedulePreviewRender();
  });
  sceneBackdropInput.addEventListener('input', () => {
    bundle.scene.backdrop = sceneBackdropInput.value;
    schedulePreviewRender();
  });
  sceneScaleInput.addEventListener('input', () => {
    bundle.scene.adjustments = clampAdjustments({
      ...bundle.scene.adjustments,
      scale: Number(sceneScaleInput.value) / 100,
    });
    syncControlsToUi();
    schedulePreviewRender();
  });
  sceneXInput.addEventListener('input', () => {
    bundle.scene.adjustments = clampAdjustments({
      ...bundle.scene.adjustments,
      offsetX: Number(sceneXInput.value) / 100,
    });
    syncControlsToUi();
    schedulePreviewRender();
  });
  sceneYInput.addEventListener('input', () => {
    bundle.scene.adjustments = clampAdjustments({
      ...bundle.scene.adjustments,
      offsetY: Number(sceneYInput.value) / 100,
    });
    syncControlsToUi();
    schedulePreviewRender();
  });
  shadowEnabledInput.addEventListener('change', () => {
    bundle.scene.adjustments = clampAdjustments({
      ...bundle.scene.adjustments,
      shadow: { ...bundle.scene.adjustments.shadow, enabled: shadowEnabledInput.checked },
    });
    syncControlsToUi();
    schedulePreviewRender();
  });
  shadowOpacityInput.addEventListener('input', () => {
    bundle.scene.adjustments = clampAdjustments({
      ...bundle.scene.adjustments,
      shadow: { ...bundle.scene.adjustments.shadow, opacity: Number(shadowOpacityInput.value) / 100 },
    });
    syncControlsToUi();
    schedulePreviewRender();
  });
  shadowBlurInput.addEventListener('input', () => {
    bundle.scene.adjustments = clampAdjustments({
      ...bundle.scene.adjustments,
      shadow: { ...bundle.scene.adjustments.shadow, blur: Number(shadowBlurInput.value) / 100 },
    });
    syncControlsToUi();
    schedulePreviewRender();
  });
  shadowAngleInput.addEventListener('input', () => {
    bundle.scene.adjustments = clampAdjustments({
      ...bundle.scene.adjustments,
      shadow: { ...bundle.scene.adjustments.shadow, angle: Number(shadowAngleInput.value) },
    });
    syncControlsToUi();
    schedulePreviewRender();
  });
  shadowDistanceInput.addEventListener('input', () => {
    bundle.scene.adjustments = clampAdjustments({
      ...bundle.scene.adjustments,
      shadow: { ...bundle.scene.adjustments.shadow, offset: Number(shadowDistanceInput.value) / 100 },
    });
    syncControlsToUi();
    schedulePreviewRender();
  });
  shadowBaseInput.addEventListener('input', () => {
    bundle.scene.adjustments = clampAdjustments({
      ...bundle.scene.adjustments,
      shadow: { ...bundle.scene.adjustments.shadow, base: Number(shadowBaseInput.value) / 100 },
    });
    syncControlsToUi();
    schedulePreviewRender();
  });
  effectsLookSelect.addEventListener('change', () => {
    const lookId = effectsLookSelect.value;
    bundle.scene.effects = lookId
      ? applyLook(bundle.scene.effects, lookId)
      : defaultEffects();
    syncControlsToUi();
    schedulePreviewRender();
  });
  effectsEnabledInput.addEventListener('change', () => {
    bundle.scene.effects = { ...bundle.scene.effects, enabled: effectsEnabledInput.checked };
    syncControlsToUi();
    schedulePreviewRender();
  });
  for (const id of EFFECT_SLIDER_IDS) {
    const input = effectInputs.get(id);
    input?.addEventListener('input', () => setEffectValue(id, Number(input.value)));
  }
  sceneSizeSelect.addEventListener('change', () => {
    bundle.scene.sizePresetId = sceneSizeSelect.value;
    syncControlsToUi();
    schedulePreviewRender();
  });
  sceneFormatSelect.addEventListener('change', () => {
    bundle.scene.format = sceneFormatSelect.value as SceneExportFormat;
    syncControlsToUi();
  });

  socialPlatformSelect.addEventListener('change', () => {
    const nextPlatform = socialPlatformById(socialPlatformSelect.value) ?? defaultSocialPlatform();
    bundle.social = {
      ...bundle.social,
      platformId: nextPlatform.id,
      formatIds: [],
    };
    syncControlsToUi();
  });

  function updateCustomSocialDims(): void {
    const rawWidth = socialCustomWidthInput.value.trim();
    const rawHeight = socialCustomHeightInput.value.trim();
    const width = Number(rawWidth);
    const height = Number(rawHeight);
    if (rawWidth && rawHeight && Number.isFinite(width) && Number.isFinite(height)) {
      bundle.social.customWidth = Math.round(Math.min(8192, Math.max(1, width)));
      bundle.social.customHeight = Math.round(Math.min(8192, Math.max(1, height)));
    } else {
      bundle.social.customWidth = null;
      bundle.social.customHeight = null;
    }
    dimsSignature = '';
    renderDimsCarousel();
    schedulePreviewRender();
  }

  socialCustomWidthInput.addEventListener('input', updateCustomSocialDims);
  socialCustomHeightInput.addEventListener('input', updateCustomSocialDims);

  // Editing any config control makes the step custom, so Sync switches off.
  // Inputs stay visible (no collapsed body) and the Preview tab gains a star
  // until the user opens it to see the result.
  modelBodyEl.addEventListener(
    'input',
    () => {
      detachModelSync();
      markPreviewDirty();
    },
    true,
  );
  modelBodyEl.addEventListener(
    'change',
    () => {
      detachModelSync();
      markPreviewDirty();
    },
    true,
  );
  editorBodyEl.addEventListener(
    'input',
    () => {
      detachEditorSync();
      markPreviewDirty();
    },
    true,
  );
  editorBodyEl.addEventListener(
    'change',
    () => {
      detachEditorSync();
      markPreviewDirty();
    },
    true,
  );

  addImagesBtn.addEventListener('click', () => filesInput.click());
  addFolderBtn.addEventListener('click', () => folderInput.click());
  filesInput.addEventListener('change', () => {
    const files = Array.from(filesInput.files ?? []);
    filesInput.value = '';
    if (files.length) void addLocalFiles(files, false);
  });
  folderInput.addEventListener('change', () => {
    const files = Array.from(folderInput.files ?? []);
    folderInput.value = '';
    if (files.length) void addLocalFiles(files, true);
  });
  libSelectAllBtn.addEventListener('click', () => {
    const libraryItems = options.getLibraryItems?.() ?? [];
    if (selectedLibraryIds.size === libraryItems.length) {
      selectedLibraryIds.clear();
    } else {
      for (const item of libraryItems) {
        selectedLibraryIds.add(item.id);
      }
    }
    renderLibraryPicker();
  });
  addLibraryBtn.addEventListener('click', () => {
    const libraryItems = options.getLibraryItems?.() ?? [];
    const chosen = libraryItems.filter((item) => selectedLibraryIds.has(item.id));
    if (chosen.length === 0) return;
    addLibraryItems(chosen);
  });
  clearQueueBtn.addEventListener('click', () => {
    for (const item of queue) {
      if (item.source === 'file' && item.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(item.previewUrl);
      }
    }
    queue = [];
    renderQueueUi();
    renderLibraryPicker();
    setFeedback('Cleared Automation batch queue.');
  });
  pickerToggleBtn.addEventListener('click', () => {
    pickerCollapsed = !pickerCollapsed;
    renderQueueUi();
  });

  startBtn.addEventListener('click', () => {
    void startBatch().catch((err) => {
      const message = `Batch failed: ${err instanceof Error ? err.message : String(err)}`;
      batchRunning = false;
      batchCancelRequested = false;
      batchActiveId = null;
      resetBatchProgress();
      updateStartButton();
      queueListSignature = '';
      renderQueueUi();
      renderLibraryPicker();
      setFeedback(message);
      options.notify?.(message, 'error');
      options.log?.(message);
    });
  });
  topUpBtn.addEventListener('click', () => options.onTopUp?.());

  function refresh(): void {
    syncFromStudioIfNeeded();
    if (modelSync) applyStudioModelSettings();
    if (editorSync) {
      applyStudioSceneSettings();
      applyStudioSocialSettings();
    }
    applySyncUi();
    syncControlsToUi();
    renderQueueUi();
    renderLibraryPicker();
    schedulePreviewRender();
  }

  applySyncUi();
  syncControlsToUi(false);
  renderQueueUi();
  renderLibraryPicker(false);
  return {
    refresh,
    refreshQuote: () => {
      renderBatchQuote();
      updateStartButton();
    },
    addLibraryItems,
    getQueue: () => queue,
  };
}
