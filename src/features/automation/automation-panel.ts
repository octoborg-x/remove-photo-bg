// The Automation tab workspace: a live center sample preview paired with a
// preselections + batch-queue sidebar. Users preselect Photo, Scene, and Social
// options, preview them live on a sample (or active cut-out), manage saved
// workflow sets inside Automation, and assemble any number of images from the
// Library plus local files or a folder. The runner is live for every plan: it
// asks the host for one cut-out per queued image (the free model on this
// device), composites the preselections and downloads the batch as a ZIP.

import {
  AUTOMATION_MAX_CONCURRENCY,
  FREE_BATCH_LIMIT,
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
import { presetStore, type PresetStore } from './preset-store';
import type {
  AutomationPreset,
  PhotoPresetSettings,
  Preset,
  ScenePresetSettings,
  SocialPresetSettings,
} from './preset-types';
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
import { applyLook } from '../scenes/effects/effect-state';
import { defaultEffects } from '../scenes/effects/effect-types';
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
  socialAspectRatio,
  socialPlatformById,
} from '../social/social-formats';

export interface AutomationPreselectionBundle {
  photo: PhotoPresetSettings;
  sceneEnabled: boolean;
  scene: ScenePresetSettings;
  social: SocialPresetSettings;
}

export interface AutomationPanelOptions {
  root: HTMLElement;
  store?: PresetStore;
  /** Current transparent cut-out canvas from Studio, if available. */
  getProduct?: () => HTMLCanvasElement | null;
  /** Current Session Library entries available to select into Automation. */
  getLibraryItems?: () => AutomationLibrarySource[];
  /** Sync the active Studio Photo settings as starting preselections. */
  getPhotoSettings?: () => PhotoPresetSettings;
  /** Sync the active Studio Scene settings as starting preselections. */
  getSceneSettings?: () => ScenePresetSettings;
  /** Sync the active Studio Social settings as starting preselections. */
  getSocialSettings?: () => SocialPresetSettings;
  /** Apply the full preselected Photo + Scene + Social bundle to Studio tabs. */
  onApplyPreselections?: (bundle: AutomationPreselectionBundle) => void;
  /** Apply a saved preset (or composite workflow) directly into Studio. */
  onApplyPreset?: (preset: Preset) => void;
  /** Log status message to Studio console. */
  log?: (message: string) => void;
  /** Produce the transparent cut-out for one queued image (runs the model). */
  cutoutForItem?: (item: AutomationQueueItem) => Promise<HTMLCanvasElement | null>;
  /** Current plan: a free batch is capped, a VIP batch is not. */
  getPlan?: () => Plan;
}

export interface AutomationPanel {
  refresh(): void;
  addLibraryItems(items: readonly AutomationLibrarySource[]): {
    added: number;
    skippedOverflow: number;
    skippedDuplicate: number;
  };
  getQueue(): readonly AutomationQueueItem[];
}

interface SampleOption {
  id: string;
  label: string;
  src: string;
}

const SAMPLE_OPTIONS: readonly SampleOption[] = [
  { id: 'perfume', label: 'Sample · Perfume Bottle', src: './demo/perfume-bottle-after.webp' },
  { id: 'watch', label: 'Sample · Wristwatch', src: './demo/wristwatch-after.webp' },
  { id: 'coffee', label: 'Sample · Coffee Machine', src: './demo/coffee-machine-after.webp' },
];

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

function initialBundle(): AutomationPreselectionBundle {
  const defaultPlatform = defaultSocialPlatform();
  return {
    photo: {
      mask: { ...DEFAULT_MASK_ADJUST },
      background: { ...DEFAULT_BACKGROUND },
      format: 'png',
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
      formatIds: [defaultPlatform.formats[0]?.id ?? 'square'],
      source: 'scene',
    },
  };
}

function template(): string {
  const sampleOpts = SAMPLE_OPTIONS.map(
    (s) => `<option value="${s.id}">${s.label}</option>`,
  ).join('');
  const formatOpts = EXPORT_FORMATS.map(
    (f) => `<option value="${f.id}">${f.label}</option>`,
  ).join('');
  const sceneOpts = FREE_SCENES.map(
    (s) => `<option value="${s.id}">${s.name}</option>`,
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

  return `
    <div id="automationWorkspace" class="automationWorkspace" data-automation-state="available">
      <div class="automationStageCol">
        <div class="automationStageBar">
          <div class="automationStageBarLeft">
            <h3 class="automationTitle">Automation</h3>
            <span id="automationSummaryPill" class="automationSummaryPill">PNG · Transparent</span>
          </div>
          <label class="automationSampleField" for="automationSampleSelect">
            <span>Preview</span>
            <select id="automationSampleSelect" aria-label="Sample preview image">
              ${sampleOpts}
              <option value="active">Active Studio cut-out</option>
            </select>
          </label>
        </div>

        <div id="automationPreviewStage" class="automationPreviewStage">
          <canvas
            id="automationPreviewCanvas"
            class="automationPreviewCanvas"
            width="900"
            height="680"
            aria-label="Automation live sample preview"
          ></canvas>
          <div id="automationSocialFrame" class="automationSocialFrame" hidden>
            <span id="automationSocialFrameLabel" class="automationSocialFrameLabel"></span>
          </div>
        </div>

        <div class="automationStageFoot">
          <div class="automationSavedRow">
            <select id="automationSavedSelect" aria-label="Saved automation sets"></select>
            <button id="automationLoadSetBtn" type="button" class="automationBtn">Load</button>
            <input
              id="automationSetName"
              type="text"
              maxlength="80"
              placeholder="Save preset set as..."
              aria-label="Preset set name"
            />
            <button id="automationSaveSetBtn" type="button" class="automationBtn">Save set</button>
            <button id="automationDeleteSetBtn" type="button" class="automationBtn automationBtn--danger">Delete</button>
          </div>
          <div class="automationFootActions">
            <button id="automationApplyStudioBtn" type="button" class="automationBtn automationBtn--primary">
              Apply to Studio tabs
            </button>
            <button
              id="automationStartBtn"
              type="button"
              class="automationStartBtn btn-obsidian"
              disabled
              aria-describedby="automationBatchNote"
              title="Queue at least one image to start"
            >
              Start batch
            </button>
          </div>
        </div>
        <p id="automationFeedback" class="automationFeedback" role="status" aria-live="polite"></p>
      </div>

      <aside class="automationSidebar" aria-label="Automation preselections and batch queue">
        <div class="automationSidebarHead">
          <span class="automationSidebarTitle">Preselections &amp; Batch</span>
          <span id="automationQueueBadge" class="automationQueueBadge">0</span>
        </div>

        <div class="automationSidebarBody">
          <!-- Batch queue: Library + direct folder/files -->
          <details id="automationQueueSection" class="automationAcc" open>
            <summary class="automationAccHead">
              <span>Batch images</span>
              <span id="automationQueueCount" class="automationAccMeta">0</span>
            </summary>
            <div class="automationAccBody">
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

              <div class="automationQueueListHead">
                <span>Queued batch</span>
                <button id="automationClearQueueBtn" type="button" class="automationMiniBtn" disabled>Clear</button>
              </div>
              <ul id="automationQueueList" class="automationQueueList"></ul>
            </div>
          </details>

          <!-- Photo Preselections -->
          <details id="automationPhotoSection" class="automationAcc" open>
            <summary class="automationAccHead">
              <span>Photo settings</span>
              <span id="automationPhotoMeta" class="automationAccMeta">PNG</span>
            </summary>
            <div class="automationAccBody">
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
          </details>

          <!-- Scene Preselections -->
          <details id="automationSceneSection" class="automationAcc" open>
            <summary class="automationAccHead">
              <span>Scene &amp; effects</span>
              <span id="automationSceneMeta" class="automationAccMeta">On</span>
            </summary>
            <div class="automationAccBody">
              <label class="automationCheckRow">
                <input id="autoSceneEnabled" type="checkbox" checked />
                <span>Composite cut-out into Scene</span>
              </label>

              <div id="autoSceneControls" class="automationSceneControls">
                <label class="automationField" for="autoSceneId">
                  <span>Environment</span>
                  <select id="autoSceneId">${sceneOpts}</select>
                </label>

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
                      <span id="autoShadowOpacityVal" class="automationVal">45%</span>
                    </div>
                    <input id="autoShadowOpacity" type="range" min="0" max="100" step="1" value="45" />
                  </div>
                  <div>
                    <div class="automationRangeRow">
                      <label for="autoShadowAngle">Angle</label>
                      <span id="autoShadowAngleVal" class="automationVal">0°</span>
                    </div>
                    <input id="autoShadowAngle" type="range" min="-180" max="180" step="1" value="0" />
                  </div>
                </div>

                <label class="automationField" for="autoEffectsLook">
                  <span>Photography look</span>
                  <select id="autoEffectsLook">${lookOpts}</select>
                </label>

                <label class="automationCheckRow">
                  <input id="autoEffectsEnabled" type="checkbox" checked />
                  <span>Effects active</span>
                </label>

                <div class="automationSplitRow">
                  <div>
                    <div class="automationRangeRow">
                      <label for="autoEffectsExposure">Exposure</label>
                      <span id="autoEffectsExposureVal" class="automationVal">0</span>
                    </div>
                    <input id="autoEffectsExposure" type="range" min="-50" max="50" step="1" value="0" />
                  </div>
                  <div>
                    <div class="automationRangeRow">
                      <label for="autoEffectsVignette">Vignette</label>
                      <span id="autoEffectsVignetteVal" class="automationVal">0%</span>
                    </div>
                    <input id="autoEffectsVignette" type="range" min="0" max="100" step="1" value="0" />
                  </div>
                </div>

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
          </details>

          <!-- Social Preselections -->
          <details id="automationSocialSection" class="automationAcc" open>
            <summary class="automationAccHead">
              <span>Social dimensions</span>
              <span id="automationSocialMeta" class="automationAccMeta">1 size</span>
            </summary>
            <div class="automationAccBody">
              <div class="automationSplitRow">
                <label class="automationField" for="autoSocialPlatform">
                  <span>Platform</span>
                  <select id="autoSocialPlatform">${socialOpts}</select>
                </label>
                <label class="automationField" for="autoSocialSource">
                  <span>Source</span>
                  <select id="autoSocialSource">
                    <option value="scene">Scene</option>
                    <option value="photo">Photo</option>
                  </select>
                </label>
              </div>
              <div id="autoSocialFormats" class="automationSocialChecks" role="group" aria-label="Social export sizes"></div>
            </div>
          </details>

          <!-- Limits & Notes -->
          <div class="automationLimitsBox">
            <div class="automationLimitRow">
              <span class="automationLimitPlan">Free</span>
              <span class="automationLimitValue">${FREE_BATCH_LIMIT} images</span>
            </div>
            <div class="automationLimitRow">
              <span class="automationLimitPlan">VIP</span>
              <span class="automationLimitValue">Unlimited images</span>
            </div>
            <p id="automationBatchNote" class="automationNote">
              Preselections apply across tabs immediately. The runner processes ${AUTOMATION_MAX_CONCURRENCY} image at a time with the free model on this device.
            </p>
          </div>
        </div>
      </aside>
    </div>
  `;
}

export function createAutomationPanel(options: AutomationPanelOptions): AutomationPanel {
  const store = options.store ?? presetStore;
  options.root.innerHTML = template();

  const must = <T extends HTMLElement>(selector: string): T => {
    const el = options.root.querySelector<T>(selector);
    if (!el) throw new Error(`Automation panel element missing: ${selector}`);
    return el;
  };

  // Stage & preset set controls
  const sampleSelect = must<HTMLSelectElement>('#automationSampleSelect');
  const previewCanvas = must<HTMLCanvasElement>('#automationPreviewCanvas');
  const previewStageEl = must<HTMLElement>('#automationPreviewStage');
  const socialFrameEl = must<HTMLElement>('#automationSocialFrame');
  const socialFrameLabelEl = must<HTMLElement>('#automationSocialFrameLabel');
  const summaryPillEl = must<HTMLElement>('#automationSummaryPill');
  const feedbackEl = must<HTMLElement>('#automationFeedback');
  const savedSelect = must<HTMLSelectElement>('#automationSavedSelect');
  const loadSetBtn = must<HTMLButtonElement>('#automationLoadSetBtn');
  const setNameInput = must<HTMLInputElement>('#automationSetName');
  const saveSetBtn = must<HTMLButtonElement>('#automationSaveSetBtn');
  const deleteSetBtn = must<HTMLButtonElement>('#automationDeleteSetBtn');
  const applyStudioBtn = must<HTMLButtonElement>('#automationApplyStudioBtn');
  const startBtn = must<HTMLButtonElement>('#automationStartBtn');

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

  // Scene preselection controls
  const sceneMetaEl = must<HTMLElement>('#automationSceneMeta');
  const sceneEnabledInput = must<HTMLInputElement>('#autoSceneEnabled');
  const sceneControlsEl = must<HTMLElement>('#autoSceneControls');
  const sceneIdSelect = must<HTMLSelectElement>('#autoSceneId');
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
  const shadowAngleInput = must<HTMLInputElement>('#autoShadowAngle');
  const shadowAngleValEl = must<HTMLElement>('#autoShadowAngleVal');
  const effectsLookSelect = must<HTMLSelectElement>('#autoEffectsLook');
  const effectsEnabledInput = must<HTMLInputElement>('#autoEffectsEnabled');
  const effectsExposureInput = must<HTMLInputElement>('#autoEffectsExposure');
  const effectsExposureValEl = must<HTMLElement>('#autoEffectsExposureVal');
  const effectsVignetteInput = must<HTMLInputElement>('#autoEffectsVignette');
  const effectsVignetteValEl = must<HTMLElement>('#autoEffectsVignetteVal');
  const sceneSizeSelect = must<HTMLSelectElement>('#autoSceneSize');
  const sceneFormatSelect = must<HTMLSelectElement>('#autoSceneFormat');

  // Social preselection controls
  const socialMetaEl = must<HTMLElement>('#automationSocialMeta');
  const socialPlatformSelect = must<HTMLSelectElement>('#autoSocialPlatform');
  const socialSourceSelect = must<HTMLSelectElement>('#autoSocialSource');
  const socialFormatsEl = must<HTMLElement>('#autoSocialFormats');

  const bundle: AutomationPreselectionBundle = initialBundle();
  let queue: AutomationQueueItem[] = [];
  const selectedLibraryIds = new Set<number>();
  const sceneAssets = new SceneAssetCache();
  const sampleCanvasCache = new Map<string, HTMLCanvasElement>();
  let renderToken = 0;
  let rafId = 0;
  let syncedOnce = false;
  let batchRunning = false;
  let batchCancelRequested = false;

  const setFeedback = (message: string): void => {
    feedbackEl.textContent = message;
  };

  function syncFromStudioIfNeeded(): void {
    if (syncedOnce) return;
    syncedOnce = true;
    if (options.getPhotoSettings) {
      const p = options.getPhotoSettings();
      bundle.photo = {
        mask: { ...p.mask },
        background: { ...p.background },
        format: p.format,
      };
    }
    if (options.getSceneSettings) {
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
    if (options.getSocialSettings) {
      const soc = options.getSocialSettings();
      bundle.social = {
        platformId: soc.platformId,
        formatIds: [...soc.formatIds],
        source: soc.source,
      };
    }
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
        if (cb.checked) nextIds.add(fmt.id);
        else nextIds.delete(fmt.id);
        if (nextIds.size === 0) nextIds.add(fmt.id);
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
    maskThresholdInput.value = String(p.mask.threshold);
    maskThresholdValEl.textContent = p.mask.threshold > 0 ? `${p.mask.threshold}%` : 'off';
    maskFeatherInput.value = String(p.mask.feather);
    maskFeatherValEl.textContent = p.mask.feather > 0 ? `${p.mask.feather}px` : 'off';
    bgModeSelect.value = p.background.kind;
    bgColorRowEl.hidden = p.background.kind !== 'color';
    bgColorInput.value = p.background.hex;
    bgAlphaInput.value = String(p.background.alpha);
    bgAlphaValEl.textContent = `${p.background.alpha}%`;
    photoFormatSelect.value = p.format;
    photoMetaEl.textContent = p.format.toUpperCase();

    // Scene
    const s = bundle.scene;
    sceneEnabledInput.checked = bundle.sceneEnabled;
    sceneControlsEl.dataset.disabled = String(!bundle.sceneEnabled);
    for (const ctrl of sceneControlsEl.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')) {
      ctrl.disabled = !bundle.sceneEnabled;
    }
    sceneMetaEl.textContent = bundle.sceneEnabled ? (sceneById(s.sceneId)?.name ?? 'On') : 'Off';
    sceneIdSelect.value = s.sceneId;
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
    shadowAngleInput.value = String(Math.round(s.adjustments.shadow.angle));
    shadowAngleValEl.textContent = `${s.adjustments.shadow.angle > 0 ? '+' : ''}${Math.round(s.adjustments.shadow.angle)}°`;
    effectsLookSelect.value = s.effects.activeLookId ?? '';
    effectsEnabledInput.checked = s.effects.enabled;
    effectsExposureInput.value = String(Math.round(s.effects.tone.exposure));
    effectsExposureValEl.textContent = `${s.effects.tone.exposure > 0 ? '+' : ''}${Math.round(s.effects.tone.exposure)}`;
    effectsVignetteInput.value = String(Math.round(s.effects.finishing.vignette));
    effectsVignetteValEl.textContent = `${Math.round(s.effects.finishing.vignette)}%`;
    sceneSizeSelect.value = s.sizePresetId;
    sceneFormatSelect.value = s.format;

    // Social
    const platform = socialPlatformById(bundle.social.platformId) ?? defaultSocialPlatform();
    socialPlatformSelect.value = platform.id;
    socialSourceSelect.value = bundle.social.source;
    const sizeCount = bundle.social.formatIds.length;
    socialMetaEl.textContent = `${platform.label} · ${sizeCount}`;
    renderSocialFormats();

    // Summary pill + Social aspect frame indicator
    const bgLabel =
      p.background.kind === 'transparent'
        ? 'Transparent'
        : `${p.background.hex.toUpperCase()} ${p.background.alpha}%`;
    const scenePart = bundle.sceneEnabled ? ` · ${sceneById(s.sceneId)?.name ?? 'Scene'}` : '';
    const primaryFmt = platform.formats.find((f) => bundle.social.formatIds.includes(f.id)) ?? platform.formats[0];
    const socialPart = primaryFmt ? ` · ${platform.label} ${primaryFmt.width}×${primaryFmt.height}` : '';
    summaryPillEl.textContent = `${p.format.toUpperCase()} · ${bgLabel}${scenePart}${socialPart}`;

    if (primaryFmt) {
      socialFrameEl.hidden = false;
      socialFrameEl.style.aspectRatio = `${socialAspectRatio(primaryFmt)}`;
      socialFrameLabelEl.textContent = `${platform.label} · ${primaryFmt.label} (${primaryFmt.width}×${primaryFmt.height})`;
    } else {
      socialFrameEl.hidden = true;
    }

    // Active studio cut-out option
    const hasActive = allowExternal ? Boolean(options.getProduct?.()) : false;
    const activeOpt = sampleSelect.querySelector<HTMLOptionElement>('option[value="active"]');
    if (activeOpt) activeOpt.disabled = !hasActive;
    if (sampleSelect.value === 'active' && !hasActive) {
      sampleSelect.value = SAMPLE_OPTIONS[0].id;
    }
  }

  async function loadSampleCanvas(): Promise<HTMLCanvasElement | null> {
    if (sampleSelect.value === 'active') {
      const active = options.getProduct?.();
      if (active) return active;
    }
    const sample = SAMPLE_OPTIONS.find((s) => s.id === sampleSelect.value) ?? SAMPLE_OPTIONS[0];
    const cached = sampleCanvasCache.get(sample.src);
    if (cached) return cached;

    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = sample.src;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || 640;
      canvas.height = img.naturalHeight || 640;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      sampleCanvasCache.set(sample.src, canvas);
      return canvas;
    } catch {
      return null;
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
    const product = await loadSampleCanvas();
    if (token !== renderToken || !product) return;

    const targetSize = sizePresetById(bundle.scene.sizePresetId);
    const maxPreview = 900;
    const baseW = bundle.sceneEnabled ? targetSize.width || 1200 : Math.max(800, product.width);
    const baseH = bundle.sceneEnabled ? targetSize.height || 900 : Math.max(600, product.height);
    const downscale = Math.min(1, maxPreview / Math.max(baseW, baseH));
    const width = Math.max(320, Math.round(baseW * downscale));
    const height = Math.max(240, Math.round(baseH * downscale));

    previewCanvas.width = width;
    previewCanvas.height = height;
    previewCanvas.style.aspectRatio = `${width} / ${height}`;
    const ctx = previewCanvas.getContext('2d');
    if (!ctx) return;

    if (bundle.sceneEnabled) {
      const scene = sceneById(bundle.scene.sceneId) ?? defaultScene();
      const bgImg = await sceneAssets.get(scene.background);
      if (token !== renderToken) return;
      const bgW = bgImg ? (bgImg instanceof HTMLImageElement ? bgImg.naturalWidth : bgImg.width) : 0;
      const bgH = bgImg ? (bgImg instanceof HTMLImageElement ? bgImg.naturalHeight : bgImg.height) : 0;
      const input = {
        ...drawInputFrom(
          width,
          height,
          product,
          null,
          scene.placement,
          bundle.scene.adjustments,
          scene.shadow,
          bundle.scene.backdrop,
          false,
          bundle.scene.effects,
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

  function updateStartButton(): void {
    if (batchRunning) {
      startBtn.disabled = false;
      startBtn.textContent = 'Stop batch';
      startBtn.title = 'Stop after the current image';
      startBtn.dataset.running = 'true';
      return;
    }
    startBtn.textContent = 'Start batch';
    startBtn.dataset.running = 'false';
    startBtn.disabled = queue.length === 0;
    startBtn.title =
      queue.length === 0
        ? 'Queue at least one image to start'
        : `Run ${queue.length} queued image${queue.length === 1 ? '' : 's'}`;
  }

  function outputSpecs(): BatchOutputSpec[] {
    const format: ExportFormat = bundle.sceneEnabled
      ? (bundle.scene.format as ExportFormat)
      : bundle.photo.format;
    const platform = socialPlatformById(bundle.social.platformId) ?? defaultSocialPlatform();
    const formats = platform.formats.filter((f) => bundle.social.formatIds.includes(f.id));
    if (formats.length > 0) {
      return formats.map((f) => ({
        label: `${platform.id}-${f.id}`,
        width: f.width,
        height: f.height,
        format,
      }));
    }
    if (bundle.sceneEnabled) {
      const size = sizePresetById(bundle.scene.sizePresetId);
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

    if (bundle.sceneEnabled) {
      const scene = sceneById(bundle.scene.sceneId) ?? defaultScene();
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
          bundle.scene.adjustments,
          scene.shadow,
          bundle.scene.backdrop,
          false,
          bundle.scene.effects,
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
    for (const spec of outputSpecs()) {
      const canvas = await drawComposite(spec.width, spec.height, product);
      if (!canvas) continue;
      const dataUrl = canvasToDataUrl(
        canvas,
        spec.format,
        bundle.sceneEnabled ? DEFAULT_BACKGROUND : bundle.photo.background,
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

  async function startBatch(): Promise<void> {
    if (batchRunning) {
      batchCancelRequested = true;
      setFeedback('Stopping after the current image…');
      return;
    }
    if (!options.cutoutForItem) {
      setFeedback('The batch runner is not connected to the model.');
      return;
    }
    if (queue.length === 0) {
      setFeedback('Queue at least one image to start.');
      return;
    }
    const plan = options.getPlan?.() ?? 'free';
    const cap = checkBatchSize(plan, queue.length);
    if (!cap.allowed) {
      const over = Number.isFinite(cap.limit) ? queue.length - cap.limit : 0;
      setFeedback(
        `${cap.reason ?? 'That batch is too large.'}${over > 0 ? ` Remove ${over} to start.` : ''}`,
      );
      return;
    }

    const items = [...queue];
    const entries: ZipEntry[] = [];
    let done = 0;
    let archiveBytes = 0;
    let archiveFull = false;
    batchRunning = true;
    batchCancelRequested = false;
    updateStartButton();
    renderQueueUi();
    options.log?.(`Automation batch started: ${items.length} image(s).`);
    try {
      for (let i = 0; i < items.length; i += 1) {
        if (batchCancelRequested) break;
        const item = items[i];
        setFeedback(`Processing ${i + 1} of ${items.length}: ${item.name}…`);
        let product: HTMLCanvasElement | null = null;
        try {
          product = await options.cutoutForItem(item);
        } catch {
          product = null;
        }
        if (!product) {
          options.log?.(`Automation batch: skipped ${item.name} (no cut-out).`);
          continue;
        }
        try {
          const outputs = await composeOutputs(product, item.name);
          for (const output of outputs) archiveBytes += output.data.byteLength;
          entries.push(...outputs);
          done += 1;
        } catch {
          options.log?.(`Automation batch: could not encode ${item.name}.`);
          continue;
        }
        setFeedback(`Processed ${i + 1} of ${items.length}: ${item.name}.`);
        if (archiveBytes > BATCH_ARCHIVE_LIMIT) {
          archiveFull = true;
          options.log?.('Automation batch stopped at the 300 MB archive limit.');
          break;
        }
      }
    } finally {
      batchRunning = false;
      batchCancelRequested = false;
      updateStartButton();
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
    queueBadgeEl.textContent = String(total);
    queueCountEl.textContent = String(total);
    clearQueueBtn.disabled = total === 0 || batchRunning;
    addImagesBtn.disabled = batchRunning;
    addFolderBtn.disabled = batchRunning;
    queueHintEl.textContent = batchRunning
      ? 'Batch running — the queue is locked until it finishes.'
      : total > 0
        ? `${total} queued — add more from Library, a folder, or local files.`
        : 'Select images from Library, or add a folder or local files.';
    updateStartButton();

    queueListEl.innerHTML = '';
    if (queue.length === 0) {
      queueListEl.appendChild(createEl('li', 'automationQueueEmpty', 'No images queued yet.'));
    } else {
      queue.forEach((item, index) => {
        const li = createEl('li', 'automationQueueItem');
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
            `${item.source === 'library' ? 'Library' : 'Disk'} · ${item.width}×${item.height}`,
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

        li.append(thumb, info, removeBtn);
        queueListEl.appendChild(li);
      });
    }
  }

  function renderLibraryPicker(allowExternal = true): void {
    const libraryItems = allowExternal ? (options.getLibraryItems?.() ?? []) : [];
    const liveIds = new Set(libraryItems.map((item) => item.id));
    for (const id of [...selectedLibraryIds]) {
      if (!liveIds.has(id)) selectedLibraryIds.delete(id);
    }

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
    const queuedLibIds = new Set(
      queue.map((q) => q.libraryId).filter((id): id is number => typeof id === 'number'),
    );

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
    const parts: string[] = [];
    if (res.addedCount > 0) parts.push(`Added ${res.addedCount} Library image(s) to Automation.`);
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

  // ——— Saved Preset Sets (inside Automation) ———

  function refreshSavedSets(selectId?: string): void {
    const prev = selectId ?? savedSelect.value;
    const workflows = store.list('automation');
    savedSelect.innerHTML = '';
    if (workflows.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No saved preset sets';
      savedSelect.appendChild(opt);
      savedSelect.disabled = true;
      loadSetBtn.disabled = true;
      deleteSetBtn.disabled = true;
      return;
    }
    savedSelect.disabled = false;
    loadSetBtn.disabled = false;
    deleteSetBtn.disabled = false;
    for (const wf of workflows) {
      const opt = document.createElement('option');
      opt.value = wf.id;
      opt.textContent = wf.name;
      savedSelect.appendChild(opt);
    }
    if (prev && workflows.some((w) => w.id === prev)) savedSelect.value = prev;
  }

  function loadSavedSet(id: string): void {
    const wf = store.get(id) as AutomationPreset | undefined;
    if (!wf || wf.kind !== 'automation') return;
    const photo = store.get(wf.settings.photoPresetId);
    if (photo?.kind === 'photo') {
      bundle.photo = {
        mask: { ...photo.settings.mask },
        background: { ...photo.settings.background },
        format: photo.settings.format,
      };
    }
    const scene = wf.settings.scenePresetId ? store.get(wf.settings.scenePresetId) : undefined;
    if (scene?.kind === 'scene') {
      bundle.sceneEnabled = true;
      bundle.scene = {
        ...scene.settings,
        adjustments: clampAdjustments({
          ...scene.settings.adjustments,
          shadow: { ...scene.settings.adjustments.shadow },
        }),
        effects: {
          enabled: scene.settings.effects.enabled,
          activeLookId: scene.settings.effects.activeLookId,
          lighting: { ...scene.settings.effects.lighting },
          tone: { ...scene.settings.effects.tone },
          finishing: { ...scene.settings.effects.finishing },
        },
      };
    } else {
      bundle.sceneEnabled = false;
    }
    const firstSocial = wf.settings.socialPresetIds
      .map((sid) => store.get(sid))
      .find((p): p is Extract<Preset, { kind: 'social' }> => p?.kind === 'social');
    if (firstSocial) {
      bundle.social = {
        platformId: firstSocial.settings.platformId,
        formatIds: [...firstSocial.settings.formatIds],
        source: firstSocial.settings.source,
      };
    }
    syncControlsToUi();
    schedulePreviewRender();
    setFeedback(`Loaded preset set "${wf.name}".`);
  }

  function saveCurrentSet(): void {
    const sceneName = sceneById(bundle.scene.sceneId)?.name ?? 'Scene';
    const platformName = socialPlatformById(bundle.social.platformId)?.label ?? 'Social';
    const name =
      setNameInput.value.trim() ||
      `${bundle.photo.format.toUpperCase()} · ${bundle.sceneEnabled ? sceneName : 'No Scene'} · ${platformName}`;

    const photoPreset = store.create('photo', `${name} · Photo`, bundle.photo);
    const scenePreset = bundle.sceneEnabled
      ? store.create('scene', `${name} · Scene`, bundle.scene)
      : null;
    const socialPreset = store.create('social', `${name} · Social`, bundle.social);
    const saved = store.create('automation', name, {
      photoPresetId: photoPreset.id,
      scenePresetId: scenePreset?.id ?? null,
      socialPresetIds: [socialPreset.id],
    });
    setNameInput.value = '';
    refreshSavedSets(saved.id);
    setFeedback(`Saved preset set "${saved.name}".`);
    options.log?.(`Automation preset set saved: ${saved.name}`);
  }

  // ——— Event Wiring ———

  sampleSelect.addEventListener('change', () => schedulePreviewRender());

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

  sceneEnabledInput.addEventListener('change', () => {
    bundle.sceneEnabled = sceneEnabledInput.checked;
    syncControlsToUi();
    schedulePreviewRender();
  });
  sceneIdSelect.addEventListener('change', () => {
    bundle.scene.sceneId = sceneIdSelect.value;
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
  shadowAngleInput.addEventListener('input', () => {
    bundle.scene.adjustments = clampAdjustments({
      ...bundle.scene.adjustments,
      shadow: { ...bundle.scene.adjustments.shadow, angle: Number(shadowAngleInput.value) },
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
  effectsExposureInput.addEventListener('input', () => {
    bundle.scene.effects = {
      ...bundle.scene.effects,
      activeLookId: null,
      tone: { ...bundle.scene.effects.tone, exposure: Number(effectsExposureInput.value) },
    };
    syncControlsToUi();
    schedulePreviewRender();
  });
  effectsVignetteInput.addEventListener('input', () => {
    bundle.scene.effects = {
      ...bundle.scene.effects,
      activeLookId: null,
      finishing: { ...bundle.scene.effects.finishing, vignette: Number(effectsVignetteInput.value) },
    };
    syncControlsToUi();
    schedulePreviewRender();
  });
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
      platformId: nextPlatform.id,
      formatIds: [nextPlatform.formats[0]?.id ?? ''],
      source: bundle.social.source,
    };
    syncControlsToUi();
  });
  socialSourceSelect.addEventListener('change', () => {
    bundle.social.source = socialSourceSelect.value === 'photo' ? 'photo' : 'scene';
    syncControlsToUi();
  });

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

  startBtn.addEventListener('click', () => {
    void startBatch();
  });
  saveSetBtn.addEventListener('click', saveCurrentSet);
  loadSetBtn.addEventListener('click', () => {
    if (savedSelect.value) loadSavedSet(savedSelect.value);
  });
  deleteSetBtn.addEventListener('click', () => {
    const id = savedSelect.value;
    if (!id) return;
    const existing = store.get(id);
    if (store.remove(id)) {
      refreshSavedSets();
      setFeedback(`Deleted "${existing?.name ?? 'preset set'}".`);
    }
  });
  applyStudioBtn.addEventListener('click', () => {
    options.onApplyPreselections?.({
      photo: {
        mask: { ...bundle.photo.mask },
        background: { ...bundle.photo.background },
        format: bundle.photo.format,
      },
      sceneEnabled: bundle.sceneEnabled,
      scene: {
        ...bundle.scene,
        adjustments: clampAdjustments({
          ...bundle.scene.adjustments,
          shadow: { ...bundle.scene.adjustments.shadow },
        }),
        effects: {
          enabled: bundle.scene.effects.enabled,
          activeLookId: bundle.scene.effects.activeLookId,
          lighting: { ...bundle.scene.effects.lighting },
          tone: { ...bundle.scene.effects.tone },
          finishing: { ...bundle.scene.effects.finishing },
        },
      },
      social: {
        platformId: bundle.social.platformId,
        formatIds: [...bundle.social.formatIds],
        source: bundle.social.source,
      },
    });
    setFeedback('Applied preselections to Photo, Scene, and Social tabs.');
  });

  function refresh(): void {
    syncFromStudioIfNeeded();
    syncControlsToUi();
    renderQueueUi();
    renderLibraryPicker();
    refreshSavedSets();
    schedulePreviewRender();
  }

  syncControlsToUi(false);
  renderQueueUi();
  renderLibraryPicker(false);
  refreshSavedSets();

  return {
    refresh,
    addLibraryItems,
    getQueue: () => queue,
  };
}
