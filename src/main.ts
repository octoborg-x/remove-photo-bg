// Main thread: orchestrates the Phase 2 product workflow.
// - loads a local test image
// - starts the engine (worker + ORT + the default model) on the first Studio
//   open, not at boot, so the landing page never pays the model's memory
// - sends images to the worker for inference
// - composites the mask and renders/downloads a transparent PNG (and JPG)
import './fonts.css';
import './style.css';
import { initParallelBackground, initScrollAssembly } from './features/landing/ambient-background';
import {
  imageDataToTensor,
  letterboxRect,
  MODEL_SIZE,
} from './features/background-removal/image-preprocess';
import {
  probabilityToMask,
  cropLetterboxMask,
  upscaleMask,
  applyMaskAdjust,
  sharpenAlphaTransition,
  DEFAULT_MASK_ADJUST,
  isMaskAdjust,
  type MaskAdjust,
} from './features/background-removal/mask-postprocess';
import { composeResult, previewSize } from './features/background-removal/composite';
import {
  replayBrushStrokes,
  type BrushStroke,
  type BrushTool,
} from './features/background-removal/brush-edit';
import { rulerLabel, rulerTicks } from './features/background-removal/photo-rulers';
import { createTextTool, type TextTool } from './features/background-removal/text-tool';
import {
  clampTextOverlay,
  drawTextOverlays,
  type TextOverlay,
} from './features/background-removal/text-overlay';
import { autoContourCleanup } from './features/background-removal/contour-cleanup';
import { recoverForegroundMask, despeckleRecoveredMask } from './features/background-removal/mask-recovery';
import { isIslandCleanup, islandFraction } from './features/background-removal/island-cleanup';
import {
  rawMaskStats,
  formatRawMaskStats,
  isSuspectRawMask,
  emptyRawMaskStats,
  type RawMaskStats,
} from './features/diagnostics/raw-mask-stats';
import {
  outputAlphaStats,
  classifyOutputAlpha,
  outputAlphaWarning,
  transitionBandFraction,
  formatOutputAlphaStats,
} from './features/diagnostics/output-alpha';
import {
  buildDiagnosticReport,
  formatDiagnosticReport,
} from './features/diagnostics/diagnostic-report';
import { cropMaskFloat, alphaToBytes, bytesToAlpha, lumaFromRgba, resizeMaskFloat } from './features/background-removal/mask-resize';
import {
  planTiles,
  TileStitcher,
  recommendTiling,
  TILING_MIN_LONG_SIDE,
  type TileGrid,
} from './features/background-removal/tiling';
import { RefinementRunner } from './features/background-removal/refinement-client';
import {
  refinementConfigFromParams,
  resolveRefinementConfig,
  type FastRefinementConfig,
} from './features/background-removal/refinement-config';
import {
  canvasToDataUrl,
  canEncode,
  exportFormatInfo,
  isExportFormat,
  EXPORT_FORMATS,
  DEFAULT_EXPORT_FORMAT,
  type ExportFormat,
} from './features/background-removal/export-image';
import { createZipBlob, dataUrlToBytes } from './features/background-removal/zip';
import {
  initialSession,
  reduceSession,
  summarizeLibrary,
  formatBytes,
  type SessionEntry,
  type SessionState,
} from './features/background-removal/session-library';
import { automationAvailable } from './features/automation/automation-limits';
import {
  validateFileTypeAndSize,
  validateDimensions,
  validateDecodableDimensions,
  sniffImageDimensions,
  uploadLimitsForDevice,
  decodeLimitsForDevice,
  type UploadLimits,
  type ValidationResult,
} from './features/background-removal/image-validation';
import {
  recommendSourceScale,
  type SourceScaleDecision,
} from './features/background-removal/adaptive-downscale';
import {
  ensureAssetCache,
  cachedAssetCount,
  isUrlCached,
  onAssetCacheMessage,
  assetUrl,
  ASSET_BASE,
} from './features/background-removal/asset-cache';
import { describeProgress, phaseForStage } from './features/background-removal/load-progress';
import {
  estimateInferenceMs,
  initialProcPhase,
  overallPercent,
  phaseExpectedMs,
  phaseTerm,
  timeFraction,
  type ProcPhase,
} from './features/background-removal/processing-progress';
import {
  shouldConfirmDownload,
  downloadConfirmationText,
  shouldAutoFetchModel,
  currentConnectionClass,
  connectionChangeAction,
  meteredSwitchNotice,
  readDeviceMobile,
  type ConnectionClass,
} from './features/background-removal/network-preflight';
import {
  detectWebGpu,
  isProviderChoice,
  PROVIDER_LABELS,
  webGpuRuntimeHosted,
} from './features/background-removal/provider-gate';
import {
  loadModelsManifest,
  defaultModelId,
  resolveModelParam,
} from './features/background-removal/model-manifest';
import { initCompareSliders } from './features/compare-slider';
import { initShowcaseGallery } from './features/showcase-gallery';
import { initSupportCarousel } from './features/support-carousel';
import { initCommandPalette } from './features/command-palette';
import { initLandingWorkspace } from './features/workspace-preview';
import { createTabMenu } from './features/tab-menu';
import { decorateThemeModeIcons } from './features/theme-mode-icons';
import {
  isThemePreference,
  THEME_ATTRIBUTE,
  THEME_STORAGE_KEY,
  type ThemePreference,
} from './features/theme';
import {
  DEFAULT_BACKGROUND,
  isBackgroundChoice,
  isTransparent,
  describeChoice,
  formatForChoice,
  toRgba,
  type BackgroundChoice,
} from './features/background-removal/background-color';
import { createColorPicker } from './features/background-removal/color-picker';
import {
  initialStudioView,
  reduceStudio,
  scrubConsoleLine,
  shouldInertSibling,
  stepPhase,
  stepTitle,
  STUDIO_TABS,
  tabContentLocked,
  tabEnabled,
  tabHasEngineControls,
  type StudioTab,
} from './features/background-removal/studio-view';
import { classifyLogLine } from './features/background-removal/console-log';
import {
  createRuntimeLoadTracker,
  sampleRuntimeLoad,
  RUNTIME_LOAD_SAMPLE_MS,
} from './features/background-removal/runtime-load';
import { initAnalyticsUi, type AnalyticsUi } from './features/analytics/ui';
import type { FailureReason } from './features/analytics/events';
import type {
  LoadStage,
  ModelManifestEntry,
  WorkerProgressMessage,
} from './features/background-removal/types';
import {
  createAutomationPanel,
  type AutomationBatchCharge,
  type AutomationBatchQuote,
} from './features/automation/automation-panel';
import type { AutomationQueueItem } from './features/automation/automation-queue';
import {
  VIP_MODELS,
  formatVipBytes,
  vipModelById,
  vipPlanSummary,
  vipQualityLabel,
  type VipModelPlan,
  type VipQualityTier,
} from './domain/models/vip-models';
import {
  AUTOMATION_BATCH_BASE_CENTS,
  DEMO_CREDIT_EVENT,
  automationQuoteCents,
  automationRefundCents,
  availableCreditCents,
  chargeDemoCredit,
  formatCreditCents,
  loadDemoAccount,
  refundDemoCredit,
  setDemoLimit,
  spentCents,
  type DemoAccount,
} from './features/account/demo-credits';
import {
  ENTITLEMENTS_EVENT,
  automationAccess,
  captureCheckout,
  checkoutReturn,
  refreshEntitlements,
  requestEntitledModelDownload,
  startVipCheckout,
} from './features/account/entitlements';
import { isCheckoutProductId } from './domain/pricing/packs';
import type {
  AutomationEngineSettings,
  PhotoPresetSettings,
  ScenePresetSettings,
} from './features/automation/preset-types';
import { createScenePanel } from './features/scenes/scene-panel';
import { createSocialPanel } from './features/social/social-panel';
import { createFilenamePrompt } from './features/background-removal/filename-prompt';
import { createImageEditorDialog } from './features/background-removal/image-editor-dialog';
import {
  cropCanvasToAlphaBBox,
  computeAlphaBBox,
  PRODUCT_BBOX_ALPHA_THRESHOLD,
  alphaBytesFromCanvas,
  canvasFromImageData,
  clampProductOffset,
  cropCanvas,
  cropImageData,
  offsetCanvas,
  previewCanvas,
  resizeCanvas,
  resizeImageData,
  type CropRect,
  type Size,
} from './features/background-removal/image-edit';
import { ensurePersistentStorage } from './storage/quota';
import {
  saveWorkspaceItem,
  loadProjectArtifacts,
  listProjects,
  deleteProject,
  updateProjectMaskSettings,
  type ProjectRecord,
  type ProjectArtifacts,
  type ProjectEditState,
} from './storage/workspace-db';

// Replaced at build/serve time by the build-stamp plugin in vite.config.ts.
declare const __BUILD_ID__: string;

const consoleOutputEl = document.getElementById('consoleOutput')!;
const consoleScrollEl = document.querySelector<HTMLElement>('.consoleScroll')!;
const outputBox = document.getElementById('outputBox')!;
const outputSection = document.getElementById('outputSection')!;
const outputFrameEl = document.getElementById('outputFrame') as HTMLElement | null;
const refineNoticeEl = document.getElementById('refineNotice')!;
const providerToggle = document.getElementById('providerToggle')! as HTMLSelectElement;
const downloadImageBtn = document.getElementById('downloadImage')! as HTMLAnchorElement;
const downloadImageLabelEl = document.getElementById('downloadImageLabel')!;
const formatSelectEl = document.getElementById('exportFormatSelect')! as HTMLSelectElement;
const downloadMenuEl = document.getElementById('downloadMenu')! as HTMLElement;
const downloadMenuBtn = document.getElementById('downloadMenuBtn') as HTMLButtonElement | null;
const providerHint = document.getElementById('providerHint')!;
const maskThresholdInput = document.getElementById('maskThreshold')! as HTMLInputElement;
const maskThresholdValue = document.getElementById('maskThresholdValue')!;
const maskFeatherInput = document.getElementById('maskFeather')! as HTMLInputElement;
const maskFeatherValue = document.getElementById('maskFeatherValue')!;
const dropZone = document.getElementById('dropZone')!;
const limitBytesEl = document.getElementById('limitBytes')!;
const limitSideEl = document.getElementById('limitSide')!;
const processingLabel = document.getElementById('processingLabel')!;
const recoveryEl = document.getElementById('recovery')!;
const netWarnEl = document.getElementById('netWarn')!;
const netWarnText = document.getElementById('netWarnText')!;
const netWarnConfirm = document.getElementById('netWarnConfirm')! as HTMLButtonElement;
const netWarnDismiss = document.getElementById('netWarnDismiss')! as HTMLButtonElement;
const vipDownloadDialogEl = document.getElementById('vipDownloadDialog') as HTMLElement | null;
const vipModelFileBtn = document.getElementById('vipModelFileBtn') as HTMLButtonElement | null;
const vipModelFileInput = document.getElementById('vipModelFileInput') as HTMLInputElement | null;
const vipModelFileStatusEl = document.getElementById('vipModelFileStatus') as HTMLElement | null;
const vipDownloadTitleEl = document.getElementById('vipDownloadTitle');
const vipDownloadSummaryEl = document.getElementById('vipDownloadSummary');
const vipDownloadSizeEl = document.getElementById('vipDownloadSize');
const vipDownloadRamEl = document.getElementById('vipDownloadRam');
const vipDownloadRateEl = document.getElementById('vipDownloadRate');
const vipDownloadLicenseEl = document.getElementById('vipDownloadLicense');
const vipDownloadConfirmBtn = document.getElementById('vipDownloadConfirm') as HTMLButtonElement | null;
const vipDownloadCancelBtn = document.getElementById('vipDownloadCancel') as HTMLButtonElement | null;
const studioUsageBalanceEl = document.getElementById('studioUsageBalance');
const studioUsageLeftEl = document.getElementById('studioUsageLeft');
const studioUsageBarEl = document.getElementById('studioUsageBar');
const studioUsageTrackEl = document.getElementById('studioUsageTrack');
const studioUsageAutomationEl = document.getElementById('studioUsageAutomation');
const studioUsageModelsEl = document.getElementById('studioUsageModels');
const studioUsageNoteEl = document.getElementById('studioUsageNote');
const studioUsageLimitEl = document.getElementById('studioUsageLimit') as HTMLSelectElement | null;
const studioUsageHistoryEl = document.getElementById('studioUsageHistory');
const studioUsageActionEl = document.getElementById('studioUsageAction') as HTMLButtonElement | null;
const toastHost = document.getElementById('toastHost')!;

// ——— Studio layer, editor tabs, processing progress ———
const studioEl = document.getElementById('studio')!;
const studioLaunchBtn = document.getElementById('studioLaunch')! as HTMLButtonElement;
const studioTopBarEl = document.querySelector<HTMLElement>('.studioTopBar');
const studioMenuWrapEl = document.getElementById('studioMenuWrap')! as HTMLElement;
const studioMenuBtn = document.getElementById('studioMenuBtn')! as HTMLButtonElement;
const studioMenuEl = document.getElementById('studioMenu')! as HTMLElement;
const studioExitBtn = document.getElementById('studioExit')! as HTMLButtonElement;
const studioSplashEl = document.getElementById('studioSplash');
const procPctEl = document.getElementById('procPct')!;
const procStageLabelEl = document.getElementById('procStageLabel')!;
const tabButtons: Record<StudioTab, HTMLButtonElement> = {
  step: document.getElementById('tabStep')! as HTMLButtonElement,
  library: document.getElementById('tabLibrary')! as HTMLButtonElement,
  automation: document.getElementById('tabAutomation')! as HTMLButtonElement,
};
const tabPanels: Record<StudioTab, HTMLElement> = {
  step: document.getElementById('panelStep')!,
  library: document.getElementById('panelLibrary')!,
  automation: document.getElementById('panelAutomation')!,
};

// Session library controls (click edit icon to open in Photo).
const libraryFileInput = document.getElementById('libraryFileInput') as HTMLInputElement | null;
const libraryAddImagesBtn = document.getElementById('libraryAddImages') as HTMLButtonElement | null;
const libraryEmptyPickBtn = document.getElementById('libraryEmptyPick') as HTMLButtonElement | null;
const libraryGridEl = document.getElementById('libraryGrid');
const libraryEmptyEl = document.getElementById('libraryEmpty');
const libraryEmptyTextEl = document.getElementById('libraryEmptyText');
const libraryClearBtn = document.getElementById('libraryClear') as HTMLButtonElement | null;
const libraryMenuWrapEl = document.getElementById('libraryMenuWrap');
const libraryMenuBtn = document.getElementById('libraryMenuBtn') as HTMLButtonElement | null;
const libraryMenuEl = document.getElementById('libraryMenu');
const librarySaveToggleEl = document.getElementById('librarySaveToggle') as HTMLButtonElement | null;
// Photo tab kebab: new image, editor mode (action tools + sidebar), rulers.
const photoMenuWrapEl = document.getElementById('photoMenuWrap');
const photoMenuBtn = document.getElementById('photoMenuBtn') as HTMLButtonElement | null;
const photoMenuEl = document.getElementById('photoMenu');
const photoMenuNewEl = document.getElementById('photoMenuNew') as HTMLButtonElement | null;
const photoMenuDownloadEl = document.getElementById('photoMenuDownload') as HTMLButtonElement | null;
const photoEditorModeToggleEl = document.getElementById('photoEditorModeToggle') as HTMLButtonElement | null;
const photoEditorModeStateEl = document.getElementById('photoEditorModeState');
const photoRulersToggleEl = document.getElementById('photoRulersToggle') as HTMLButtonElement | null;
const photoRulersStateEl = document.getElementById('photoRulersState');
const photoTabMenu = createTabMenu({
  wrap: photoMenuWrapEl,
  button: photoMenuBtn,
  menu: photoMenuEl,
});
const libraryTabMenu = createTabMenu({
  wrap: libraryMenuWrapEl,
  button: libraryMenuBtn,
  menu: libraryMenuEl,
});
const librarySaveStateEl = document.getElementById('librarySaveState');
const libraryStatUsedEl = document.getElementById('libraryStatUsed');
const libraryStatLeftEl = document.getElementById('libraryStatLeft');
const libraryStatTotalEl = document.getElementById('libraryStatTotal');
const libraryFilterInput = document.getElementById('libraryFilter') as HTMLInputElement | null;
const librarySelectAllEl = document.getElementById('librarySelectAll') as HTMLInputElement | null;
const librarySendAutomationBtn = document.getElementById('librarySendAutomation') as HTMLButtonElement | null;
const libraryExportSelectedBtn = document.getElementById('libraryExportSelected') as HTMLButtonElement | null;
// Manual play button for an image opened into Photo from the Library.
const inputProcessBtn = document.getElementById('inputProcessBtn') as HTMLButtonElement | null;

// Smart Scenes, Shadow & Photography Effects embedded in the unified Photo sidebar.
const sceneStageEl = document.getElementById('sceneStage')! as HTMLElement;
const sceneCanvasEl = document.getElementById('sceneCanvas') as HTMLCanvasElement | null;
const sceneMenuEls = {
  adjust: document.getElementById('sceneMenuAdjust')! as HTMLElement,
  shadow: document.getElementById('sceneMenuShadow')! as HTMLElement,
  background: document.getElementById('sceneMenuBg')! as HTMLElement,
  effects: document.getElementById('sceneMenuEffects')! as HTMLElement,
};

// ——— Core shared preferences & workspace state (declared before panel wiring) ———
const CONSOLE_PROMPT = '❯';
const LS_PROVIDER = 'remove-bg:provider';
const LS_MODEL = 'remove-bg:model';
const LS_MASK_ADJUST = 'remove-bg:mask-adjust';
const LS_EXPORT_FORMAT = 'remove-bg:export-format';
const LS_BACKGROUND = 'remove-bg:background';

const urlParams = new URLSearchParams(location.search);
const forcedProvider = urlParams.get('provider');
const forcedModel = urlParams.get('model');
const forcedMaxSourceSide = (() => {
  const raw = urlParams.get('maxSourceSide');
  if (raw == null) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
})();

function loadPref<T>(key: string, guard: (v: unknown) => v is T): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return null;
    const parsed: unknown = JSON.parse(raw);
    return guard(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function savePref(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be full/blocked; persistence is a nice-to-have.
  }
}

let models: ModelManifestEntry[] = [];
let selectedModel: ModelManifestEntry | null = null;
let gpuState: Awaited<ReturnType<typeof detectWebGpu>> | null = null;
let runtimeHasWebGpuBundle = false;
let maskAdjust: MaskAdjust = { ...DEFAULT_MASK_ADJUST };

let lastResultCanvas: HTMLCanvasElement | null = null;
let resultRevision = 0;
let lastPreviewCanvas: HTMLCanvasElement | null = null;
let lastResultImageData: ImageData | null = null;
let resultCompareBeforeUrl: string | null = null;
let productOffset = { x: 0, y: 0 };
let exportCache: { canvas: HTMLCanvasElement; revision: number; format: ExportFormat; bg: string; href: string } | null = null;

let photoBgVisible = true;
let photoProductVisible = true;
let inlineProductHidden = false;
let exportFormat: ExportFormat = initExportFormat();
let background: BackgroundChoice = initBackground();

const scenePanel = createScenePanel({
  root: document.getElementById('sceneEditor')!,
  stage: sceneStageEl,
  menus: sceneMenuEls,
  getProduct: () => (textModeOpen && textBaseCanvas ? textBaseCanvas : lastResultCanvas),
  getPhotoBackground: () => ({
    background,
    bgVisible: photoBgVisible,
    productVisible: photoProductVisible,
    hideProduct: inlineProductHidden,
  }),
  onStateChange: () => {
    syncUnifiedLayersUi();
    syncUnifiedStage();
    socialPanel.refreshSource();
    scheduleEditStateSave();
  },
  onRender: () => {
    if (resultCompareOn) renderResultPreview();
  },
  onExit: () => {
    syncUnifiedLayersUi();
    syncUnifiedStage();
  },
  log: (message) => log(message),
});

// The filename prompt lives inside the studio layer so it stays interactive
// while the page behind the studio is inert.
const promptFilename = createFilenamePrompt(studioEl);
const socialPanel = createSocialPanel({
  root: document.getElementById('socialPanel')!,
  getProduct: () => lastResultCanvas,
  getScene: () =>
    scenePanel.isCompositeActive() && scenePanel.hasScene()
      ? (document.getElementById('sceneCanvas') as HTMLCanvasElement | null)
      : null,
  isCompositeActive: () => scenePanel.isCompositeActive(),
  getPhotoBackground: () => ({
    background,
    bgVisible: photoBgVisible,
  }),
  renderScene: (width, height) => scenePanel.renderFrame(width, height),
  onGoToPhoto: () => dropZone.click(),
  promptFilename: (defaultName) => promptFilename({ defaultName }),
  log: (message) => log(message),
});

// Automation workspace: live sample preview + Photo/Scene/Social preselections
// sidebar + batch queue from Library and local disk/folders.
const automationPanel = createAutomationPanel({
  root: document.getElementById('automationPanel')!,
  getProduct: () => lastResultCanvas,
  getLibraryItems: () =>
    session.entries.map((entry) => ({
      id: entry.id,
      name: entry.name,
      width: entry.width,
      height: entry.height,
      previewUrl: entry.resultUrl ?? entry.originalUrl,
      hasCutout: Boolean(entry.resultUrl),
      blob: libraryResultBlobs.get(entry.id) ?? libraryBlobs.get(entry.id),
    })),
  getPhotoSettings: () => getPhotoPresetSettings(),
  getSceneSettings: () => scenePanel.getPresetSettings(),
  getSocialSettings: () => socialPanel.getPresetSettings(),
  getStudioScene: () =>
    scenePanel.isSceneEnabled()
      ? { enabled: true, settings: scenePanel.getPresetSettings() }
      : null,
  cutoutForItem: (item, engine) => automationCutout(item, engine),
  getRunPercent: () => (studioView.running ? studioView.percent : null),
  quoteBatch: (billableImages) => automationBatchQuote(billableImages),
  chargeBatch: (billableImages) => chargeAutomationBatch(billableImages),
  refundBatch: (unusedImages, charge) => refundAutomationBatch(unusedImages, charge),
  onTopUp: () => openPlansPage(),
  getPlan: () => 'free',
  log: (message) => log(message),
  notify: (message, kind = 'info') =>
    showToast(message, { kind, title: kind === 'error' ? 'Batch failed' : 'Automation batch' }),
});
const resultCompareToggleBtn = document.getElementById('resultCompareToggle') as HTMLButtonElement | null;
const stepInputEl = document.getElementById('stepInput')!;
const stepProcessingEl = document.getElementById('stepProcessing')!;
const stepResultEl = document.getElementById('stepResult')!;
const stepResultHeadEl = document.getElementById('stepResultHead')!;
const inputPreviewEl = document.getElementById('inputPreview')!;
const inputPreviewImg = document.getElementById('inputPreviewImg')! as HTMLImageElement;
const bgColorButton = document.getElementById('bgColorButton')! as HTMLButtonElement;
const bgColorSwatch = document.getElementById('bgColorSwatch')!;
const privacyToggle = document.getElementById('privacyToggle')! as HTMLButtonElement;
const privacyStatement = document.getElementById('privacyStatement')!;
const siteHeaderEl = document.getElementById('siteHeader')!;
const studioGridEl = document.querySelector<HTMLElement>('.studioGrid')!;
const consoleToggleBtn = document.getElementById('consoleToggle')! as HTMLButtonElement;
const consoleCloseBtn = document.getElementById('consoleClose')! as HTMLButtonElement;
const deviceReportBtn = document.getElementById('copyReport')! as HTMLButtonElement;
const consoleResizeEl = document.getElementById('consoleResize')!;
const consoleCardEl = document.querySelector<HTMLElement>('.consoleCard')!;
// Result-tab settings sidebar (engine controls). Declared here with the other
// studio refs because renderStudioView() (below) reads the top-bar toggle.
const settingsSidebarEl = document.getElementById('settingsSidebar') as HTMLElement | null;
const sidebarToggleBtn = document.getElementById('sidebarToggle') as HTMLButtonElement | null;
const sidebarCollapseBtn = document.getElementById('sidebarCollapse') as HTMLButtonElement | null;
const sidebarResizeEl = document.getElementById('sidebarResize');
// Header chip: read-only status of the active execution runtime.
const enginePillEl = document.getElementById('enginePill') as HTMLElement | null;
const enginePillLabelEl = document.getElementById('enginePillLabel');
// Rolling estimate of how much of the last few seconds the selected engine ran.
const engineLoad = createRuntimeLoadTracker();
let engineLoadPercent = 0;
// Manual retouch layer (Result tab only): an overlay edit button on the image
// and a floating, draggable brush toolbar over that image.
const resultEditToggleBtn = document.getElementById('resultEditToggle') as HTMLButtonElement | null;
const cropButton = document.getElementById('cropButton') as HTMLButtonElement | null;
const resizeButton = document.getElementById('resizeButton') as HTMLButtonElement | null;
const textButton = document.getElementById('textButton') as HTMLButtonElement | null;
const photoUndoBtn = document.getElementById('photoUndoBtn') as HTMLButtonElement | null;
const photoRedoBtn = document.getElementById('photoRedoBtn') as HTMLButtonElement | null;
// Photo result workspace: the product stage plus the right-hand (bottom on
// phones) tool sidebar. The sidebar holds the layer list and the crop/resize
// fields; its visibility is independent of the engine sidebar on the left.
const photoWorkspaceEl = document.getElementById('photoWorkspace') as HTMLElement | null;
const photoSidebarEl = document.getElementById('photoSidebar') as HTMLElement | null;
const photoSidebarResizeEl = document.getElementById('photoSidebarResize') as HTMLElement | null;
const photoSidebarToggleBtn = document.getElementById('photoSidebarToggle') as HTMLButtonElement | null;
const photoSidebarCloseBtn = document.getElementById('photoSidebarClose') as HTMLButtonElement | null;
const photoSidebarReloadBtn = document.getElementById('photoSidebarReload') as HTMLButtonElement | null;
const layerEffectsToggleBtn = document.getElementById('layerEffectsToggle') as HTMLButtonElement | null;
const photoLayerProductToggleBtn = document.getElementById('photoLayerProductToggle') as HTMLButtonElement | null;
const photoLayerTextToggleBtn = document.getElementById('photoLayerTextToggle') as HTMLButtonElement | null;
const photoLayerTextEditBtn = document.getElementById('photoLayerTextEdit') as HTMLButtonElement | null;
const layerShadowToggleBtn = document.getElementById('layerShadowToggle') as HTMLButtonElement | null;
const layerSceneToggleBtn = document.getElementById('layerSceneToggle') as HTMLButtonElement | null;
const photoLayerSceneEditBtn = document.getElementById('photoLayerSceneEdit') as HTMLButtonElement | null;
const photoLayerBgToggleBtn = document.getElementById('photoLayerBgToggle') as HTMLButtonElement | null;
const sidebarLayersStateEl = document.getElementById('sidebarLayersState');
const sidebarSceneStateEl = document.getElementById('sidebarSceneState');
const sidebarShadowStateEl = document.getElementById('sidebarShadowState');
const sidebarEffectsStateEl = document.getElementById('sidebarEffectsState');
const sidebarSceneAccEl = document.getElementById('sidebarSceneAcc') as HTMLDetailsElement | null;
const photoLayerThumbEl = document.getElementById('photoLayerThumb') as HTMLImageElement | null;
const photoLayerSceneThumbEl = document.getElementById('photoLayerSceneThumb') as HTMLImageElement | null;
const photoRulerLeftEl = document.getElementById('photoRulerLeft') as HTMLElement | null;
const photoRulerBottomEl = document.getElementById('photoRulerBottom') as HTMLElement | null;
const photoStageShellEl = document.querySelector<HTMLElement>('.photoStageShell');
const photoToolPanelEl = document.getElementById('photoToolPanel') as HTMLElement | null;
const photoTextPanelEl = document.getElementById('photoTextPanel') as HTMLElement | null;
const photoActionDockEl = document.getElementById('photoActionDock') as HTMLElement | null;
const photoSidebarTitleEl = photoSidebarEl?.querySelector<HTMLElement>('.photoSidebarTitle') ?? null;
const photoSidebarTitleText = photoSidebarTitleEl?.textContent?.trim() || 'Editor Tools';
// The dock normally sits after the sidebar; keep its home so small-screen
// tools can move into the sidebar container and return afterwards.
const photoActionDockHome = photoActionDockEl?.parentElement ?? null;
const photoActionDockNext = photoActionDockEl?.nextSibling ?? null;
const photoPreviewColEl = document.querySelector<HTMLElement>('.photoPreviewCol');
const retouchPanelEl = document.getElementById('retouchPanel') as HTMLElement | null;
const retouchGripBtn = document.getElementById('retouchGrip') as HTMLButtonElement | null;
const retouchToolbarEl = retouchPanelEl?.querySelector<HTMLElement>('.retouchToolbar') ?? null;
const studioTabBodyEl = document.querySelector<HTMLElement>('.studioTabBody');
const retouchToolButtons: Record<BrushTool, HTMLButtonElement | null> = {
  restore: document.getElementById('retouchRestore') as HTMLButtonElement | null,
  erase: document.getElementById('retouchErase') as HTMLButtonElement | null,
};
const retouchSizeInput = document.getElementById('retouchSize') as HTMLInputElement | null;
const retouchSizeValueEl = document.getElementById('retouchSizeValue');
const retouchFeatherInput = document.getElementById('retouchFeather') as HTMLInputElement | null;
const retouchFeatherValueEl = document.getElementById('retouchFeatherValue');
const retouchAutoCleanupBtn = document.getElementById('retouchAutoCleanup') as HTMLButtonElement | null;
const retouchUndoBtn = document.getElementById('retouchUndo') as HTMLButtonElement | null;
const retouchRedoBtn = document.getElementById('retouchRedo') as HTMLButtonElement | null;
const retouchSaveBtn = document.getElementById('retouchSave') as HTMLButtonElement | null;
const retouchCancelBtn = document.getElementById('retouchCancel') as HTMLButtonElement | null;
const retouchBrushToggleBtn = document.getElementById('retouchBrushToggle') as HTMLButtonElement | null;
const retouchBrushPopoverEl = document.getElementById('retouchBrushPopover') as HTMLElement | null;

function setBrushPopoverOpen(open: boolean): void {
  if (!retouchBrushPopoverEl || !retouchBrushToggleBtn) return;
  retouchBrushPopoverEl.hidden = !open;
  retouchBrushToggleBtn.setAttribute('aria-expanded', String(open));
}

retouchBrushToggleBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  setBrushPopoverOpen(!!retouchBrushPopoverEl?.hidden);
});
document.addEventListener('click', (e) => {
  if (!retouchBrushPopoverEl || retouchBrushPopoverEl.hidden) return;
  if (
    e.target instanceof Node &&
    !retouchBrushPopoverEl.contains(e.target) &&
    e.target !== retouchBrushToggleBtn
  ) {
    setBrushPopoverOpen(false);
  }
});

// The workspace whose width bounds the sidebar drag (it is shared by all tabs).
const resultWorkspaceEl = document.getElementById('studioWorkspace');
// Tiled-inference + edge-refinement engine controls (shared sidebar).
const tilingSelect = document.getElementById('tilingSelect') as HTMLSelectElement | null;
const tilingValueEl = document.getElementById('tilingValue');
const tilingHintEl = document.getElementById('tilingHint');
const tilingAdviceEl = document.getElementById('tilingAdvice');
const tilingApplyBtn = document.getElementById('tilingApply') as HTMLButtonElement | null;
const refineToggle = document.getElementById('refineToggle') as HTMLSelectElement | null;
const refineValueEl = document.getElementById('refineValue');
const refineFieldEl = document.getElementById('refineField');
const refineStrengthInput = document.getElementById('refineStrength') as HTMLInputElement | null;
const refineStrengthValueEl = document.getElementById('refineStrengthValue');
const refineEdgeSensitivityInput = document.getElementById('refineEdgeSensitivity') as HTMLInputElement | null;
const refineEdgeSensitivityValueEl = document.getElementById('refineEdgeSensitivityValue');
const islandCleanupSelect = document.getElementById('islandCleanupSelect') as HTMLSelectElement | null;
const islandCleanupValueEl = document.getElementById('islandCleanupValue');
let studioView = initialStudioView();

// ——— Manual retouch state (declared before the first render) ———
// The session is a working copy of the mask at preview and full resolution. The
// committed result canvases are never touched until Save, so Cancel is exactly
// pixel-for-pixel. Strokes are recorded in the preview canvas's coordinate
// space and replayed onto the full-resolution grid on Save.
let lastResultAlpha: Uint8ClampedArray | null = null;
let retouchSession: RetouchSession | null = null;
let retouchModeOpen = false;
let retouchOverlay: HTMLCanvasElement | null = null;
// Floating toolbar position (viewport pixels). Kept across sessions so the bar
// reopens where the user left it; clamped to the editor on every open/drag.
let retouchPanelPos: { left: number; top: number } | null = null;
let retouchDrag: {
  pointerId: number;
  startX: number;
  startY: number;
  left: number;
  top: number;
} | null = null;
let retouchClampFrame = 0;
const RETOUCH_DEFAULT_SIZE = 48;
const RETOUCH_DEFAULT_FEATHER = 40; // percent
// Read by updateRetouchUi() during the first render, so declared here too.
let resultCompareFigure: HTMLElement | null = null;
let resultCompareOn = false;
let suppressCompareRefresh = false;
// The button whose download menu is open (declared before the first render).
let downloadMenuTrigger: HTMLButtonElement | null = null;

// Text overlay layer. `textBaseCanvas` holds the result before text, so the
// tool can be re-opened and edited without compounding the pixels; the
// flattened `lastResultCanvas` stays the source of truth for export, Scene,
// Library and retouch.
let textOverlays: TextOverlay[] = [];
let textBaseCanvas: HTMLCanvasElement | null = null;
let textBasePreview: HTMLCanvasElement | null = null;
let textModeOpen = false;
let textApplied = false;
let photoTextVisible = true;
let textVisibleSnapshot = true;
let textSessionSnapshot: TextOverlay[] = [];
let textTool: TextTool | null = null;

// ——— Photo-tab history (undo / redo) ———
// One stack covers every pixel-changing edit in the Photo tab (inference, crop,
// resize, text, retouch, a flattened scene) and the layer settings that ride
// with it. The finished pixels are kept as PNG data URLs so a long history does
// not pin dozens of full-resolution RGBA canvases in memory; `imageData` and
// `alpha` are shared references because every edit replaces (never mutates) them.
interface PhotoHistorySnapshot {
  label: string;
  resultUrl: string;
  preview: HTMLCanvasElement;
  imageData: ImageData | null;
  alpha: Uint8ClampedArray | null;
  beforeUrl: string | null;
  textOverlays: TextOverlay[];
  textBaseUrl: string | null;
  textVisible: boolean;
  background: BackgroundChoice;
  scene: ScenePresetSettings;
  sceneEnabled: boolean;
  sceneVisible: boolean;
  shadowVisible: boolean;
  effectsVisible: boolean;
  bgVisible: boolean;
  productVisible: boolean;
  productOffset: { x: number; y: number };
}
const PHOTO_HISTORY_LIMIT = 10;
let photoHistory: PhotoHistorySnapshot[] = [];
let photoHistoryIndex = -1;
let historyApplying = false;

// ——— Session library ———
// The images processed during this browser session. Pure state lives in
// session-library.ts; the blobs (for re-opening an entry) and the display name
// are kept here, on the main thread. Nothing is persisted.
let session: SessionState = initialSession();
const libraryBlobs = new Map<number, Blob>();
// The full-resolution PNG cut-out for every completed library version, kept so
// a version can be re-opened, re-composited on another background and
// downloaded without running inference again.
const libraryResultBlobs = new Map<number, Blob>();
// The library entry the current run's result belongs to. A preview and its
// refined final update the same entry; a fresh re-process adds a new version.
let currentRunStoredEntryId: number | null = null;
// The library entry for the photo currently loaded in the step editor. A photo
// loaded while saving is off has none, so turning saving back on mid-run cannot
// attach its result to an older entry.
let currentPhotoLibraryId: number | null = null;
// Set when re-opening an unprocessed library entry, so its re-run fills that
// entry instead of creating a duplicate.
let pendingLibraryEntryId: number | null = null;
// Guards against a slow PNG encode from an older run landing after a newer run
// has started (the queue is serial, the token is the run identity).
let libraryRunToken = 0;
// When off, new cut-outs are neither added to the library nor written into it.
// The preference is kept so a user who turned saving off is not re-enrolled by a
// reload (the library itself is still session-only and cleared on reload).
const LS_LIBRARY_SAVE = 'remove-bg:library-save';
const LS_PHOTO_EDITOR_MODE = 'remove-bg:photo-editor-mode';
const LS_PHOTO_RULERS = 'remove-bg:photo-rulers';
let librarySavingEnabled =
  loadPref<boolean>(LS_LIBRARY_SAVE, (v): v is boolean => typeof v === 'boolean') ?? true;
// Photo workspace display toggles: editor mode shows the action strip and the
// tool sidebar together; rulers show the pixel rulers around the product.
let photoEditorMode =
  loadPref<boolean>(LS_PHOTO_EDITOR_MODE, (v): v is boolean => typeof v === 'boolean') ?? true;
let photoRulersVisible =
  loadPref<boolean>(LS_PHOTO_RULERS, (v): v is boolean => typeof v === 'boolean') ?? true;
// Library view state: the name filter and the entries ticked for export.
let libraryFilterQuery = '';
const libraryChecked = new Set<number>();

let currentImageName = 'Photo';

// The provider that ACTUALLY executed the last inference ('none' before any run),
// which can differ from `selectedProvider` after a GPU→WASM fallback. Declared
// before renderStudioView() so the runtime chip can read it at first paint.
let actualProvider: 'webgpu' | 'wasm' | 'none' = 'none';
let selectedProvider: 'webgpu' | 'wasm' = 'wasm';

// True between posting a set-model and the worker's load-time/error reply, so a
// second caller (e.g. Remove background after a paused download) never
// double-posts the load. Declared before renderStudioView() so the console icon
// can read it at first paint.
let modelLoadInFlight = false;

// Whether the selected model's bytes are already on this device. A cached model
// still needs a worker session built, but that is a prepare step, not a download:
// the read is set wherever the cache is checked (and by the worker's own
// cache-hit/downloaded stages) so the run never opens on a fake "Download 0%".
let modelCachedOnDevice = false;

// Disclose the real limits in the UI (MVP §6) rather than hardcoding them in the
// markup, so a changed limit never leaves stale copy on the page.
const initialUploadLimits = uploadLimitsForThisDevice();
limitBytesEl.textContent = `${Math.round(initialUploadLimits.maxBytes / 1048576)} MB`;
limitSideEl.textContent = String(initialUploadLimits.maxLongestSide);

// ——— Studio layer + editor tabs ———
// The studio opens as a full-page layer (its own top bar + workspace) launched
// from the header. The editor has one Photo tab, plus the Bulk queue.
function isRmBgProcessing(): boolean {
  return studioView.running;
}

function updateLibraryAddControls(): void {
  // Adding images only appends to the Library, so it stays available while a
  // background-removal run is in progress.
  for (const btn of [libraryAddImagesBtn, libraryEmptyPickBtn]) {
    if (!btn) continue;
    btn.disabled = false;
    btn.setAttribute('aria-label', 'Add images');
    btn.title = 'Add images';
  }
}

function syncUnifiedStage(): void {
  // Crop/resize paint their own product preview over the scene. The text tool
  // relies on the scene's product base, so keep that layer visible behind the
  // DOM glyphs (and feed it the pre-text canvas through `getProduct`).
  inlineProductHidden = photoToolPanelEl ? !photoToolPanelEl.hidden : false;
  const sceneActive =
    studioView.tab === 'step' &&
    studioView.hasResult &&
    scenePanel.isCompositeActive() &&
    !retouchModeOpen;
  const showComposite = sceneActive && !resultCompareOn;
  outputBox.dataset.bgVisible = String(photoBgVisible);
  outputBox.dataset.composite = String(showComposite);
  if (showComposite) {
    sceneStageEl.hidden = false;
    if (!scenePanel.isOpen()) scenePanel.open();
    else scenePanel.refreshProduct();
    if (resultCompareFigure) resultCompareFigure.hidden = true;
  } else {
    if (sceneActive && resultCompareOn) {
      // Keep the hidden scene renderer alive so the compare slider can show the
      // current composite instead of the bare cut-out.
      if (!scenePanel.isOpen()) scenePanel.open();
      else scenePanel.refreshProduct();
    } else if (scenePanel.isOpen()) {
      scenePanel.close();
    }
    sceneStageEl.hidden = true;
    if (resultCompareFigure) resultCompareFigure.hidden = false;
  }
}

function sceneProductDisplayRect(): { left: number; top: number; width: number; height: number } | null {
  if (!scenePanel.isCompositeActive() || sceneStageEl.hidden || !sceneCanvasEl) return null;
  const rect = scenePanel.getProductRect();
  if (!rect) return null;
  const stage = sceneStageEl.getBoundingClientRect();
  const canvas = sceneCanvasEl.getBoundingClientRect();
  if (canvas.width <= 0 || canvas.height <= 0) return null;
  const sx = canvas.width / Math.max(1, sceneCanvasEl.width);
  const sy = canvas.height / Math.max(1, sceneCanvasEl.height);
  return {
    left: canvas.left - stage.left + rect.x * sx,
    top: canvas.top - stage.top + rect.y * sy,
    width: rect.width * sx,
    height: rect.height * sy,
  };
}

function renderStudioView(): void {
  for (const tab of STUDIO_TABS) {
    const selected = studioView.tab === tab;
    const locked = tabContentLocked(studioView, tab);
    tabButtons[tab].setAttribute('aria-selected', String(selected));
    tabButtons[tab].disabled = !tabEnabled(studioView, tab) && !selected;
    tabButtons[tab].classList.toggle('editorTab--locked', locked);
    tabPanels[tab].hidden = !selected;
    tabPanels[tab].inert = locked;
    tabPanels[tab].dataset.locked = String(locked);
    tabPanels[tab].setAttribute('aria-disabled', String(locked));
  }
  const phase = stepPhase(studioView);
  const rmBusy = isRmBgProcessing();
  // Keep every Studio tab interactive while background removal runs, and
  // disable only add-image controls until the current rm-bg run finishes.
  if (photoMenuNewEl) photoMenuNewEl.disabled = rmBusy;
  dropZone.setAttribute('aria-disabled', String(rmBusy));
  dropZone.dataset.disabled = String(rmBusy);
  inputPreviewEl.setAttribute('aria-disabled', String(rmBusy));
  inputPreviewEl.dataset.disabled = String(rmBusy);
  updateLibraryAddControls();

  // Tab action menus live in one reusable frame: each keeps its DOM node and
  // only visibility/ARIA state changes when the active tab changes.
  photoTabMenu.setActive(studioView.tab === 'step');
  libraryTabMenu.setActive(studioView.tab === 'library');
  const stepLabel = tabButtons.step.querySelector<HTMLElement>('.editorTabLabel');
  if (stepLabel) stepLabel.textContent = stepTitle(studioView);
  else tabButtons.step.textContent = stepTitle(studioView);
  stepInputEl.hidden = phase !== 'input';
  stepProcessingEl.hidden = phase !== 'processing';
  stepResultEl.hidden = phase !== 'result';
  stepResultHeadEl.hidden = phase !== 'result' || studioView.tab !== 'step' || !photoEditorMode;
  if (inputProcessBtn) {
    inputProcessBtn.hidden = !(phase === 'input' && studioView.hasInput);
    inputProcessBtn.disabled = rmBusy;
  }
  if (studioView.percent === null) {
    procPctEl.textContent = '—';
  } else {
    procPctEl.textContent = `${studioView.percent}%`;
  }
  consoleCardEl.dataset.running = String(studioView.running);
  updateConsoleBusy();
  refineNoticeEl.hidden = !studioView.refining;
  outputFrameEl?.classList.toggle('is-refining', studioView.refining);
  const engineTab = tabHasEngineControls(studioView.tab);
  // The console and engine sidebar are editor-tab chrome. Their open/closed
  // state is untouched here: CSS hides them off the editor tab, so returning
  // to Photo restores exactly what the user left open.
  studioEl.dataset.engineTab = String(engineTab);
  consoleToggleBtn.disabled = !engineTab;
  if (sidebarToggleBtn) sidebarToggleBtn.disabled = !engineTab;

  syncUnifiedLayersUi();
  syncUnifiedStage();
  if (studioView.tab === 'step') socialPanel.refreshSource();
  if (studioView.tab === 'library') renderLibrary();
  if (studioView.tab === 'automation') automationPanel.refresh();
  updateEnginePill();
  applyAutomationAccess();
  updateDownloadUi();
  updateRetouchUi();
}

function setStudioTab(tab: StudioTab, force = false): void {
  if (!force && !tabEnabled(studioView, tab)) return;
  if (tab === 'automation' && automationAccess() === 'locked') {
    showToast('Automation is a VIP perk. Any one-time pack unlocks it for good.', {
      kind: 'info',
      title: 'VIP required',
      durationMs: 6000,
    });
    return;
  }
  closeDownloadMenu();
  // Retouch belongs to the step result; leaving the step tab discards an open
  // session exactly like Cancel.
  if (retouchModeOpen && tab !== 'step') cancelRetouchMode(true);
  studioView = { ...studioView, tab };
  renderStudioView();
}

/** Automation is unlocked permanently by any VIP purchase. `unknown` (no cached
 *  summary, API unreachable) keeps the tab usable: a failed fetch must not take a
 *  feature away, only a server that explicitly says "no purchase" locks it. */
function applyAutomationAccess(): void {
  const locked = automationAccess() === 'locked';
  const tab = tabButtons.automation;
  tab.classList.toggle('editorTab--vip-locked', locked);
  tab.setAttribute('aria-disabled', String(locked));
  tab.title = locked ? 'VIP pack required' : 'Batch automation';
}

window.addEventListener(ENTITLEMENTS_EVENT, () => {
  applyAutomationAccess();
  renderModelPicker();
  renderDemoUsage();
});

// Unified Photo tab handles Scene, Shadow, Photography Effects and Export
// directly in the collapsible Photo Tools sidebar (#photoSidebar).

function applyStudioView(): void {
  renderStudioView();
  updateReprocessButton();
}

// While an Automation batch drives the studio, the run must not yank the user
// out of the Automation tab: the panel owns the progress line for the batch.
let automationBatchActive = false;

function studioSelectImage(): void {
  studioView = reduceStudio(studioView, { type: 'select-image' });
  if (automationBatchActive) studioView = { ...studioView, tab: 'automation' };
  applyStudioView();
}

function studioRunStart(): void {
  studioView = reduceStudio(studioView, { type: 'run-start' });
  if (automationBatchActive) studioView = { ...studioView, tab: 'automation' };
  applyStudioView();
}

function studioProgress(percent: number | null): void {
  studioView = reduceStudio(studioView, { type: 'progress', percent });
  applyStudioView();
}

function studioPreview(): void {
  studioView = reduceStudio(studioView, { type: 'preview' });
  applyStudioView();
}

function studioResult(): void {
  studioView = reduceStudio(studioView, { type: 'result' });
  applyStudioView();
}

function studioError(): void {
  studioView = reduceStudio(studioView, { type: 'error' });
  applyStudioView();
}

// The studio covers the page, so everything behind it must leave the tab order
// and the accessibility tree. Walking up from the studio and inerting each
// ancestor's siblings covers the whole page (header, footer, other sections)
// without a wrapper element.
function setBackgroundInert(on: boolean): void {
  let node: HTMLElement = studioEl;
  while (node.parentElement) {
    for (const sibling of Array.from(node.parentElement.children)) {
      const el = sibling as HTMLElement;
      if (shouldInertSibling(el.id, el === node)) el.inert = on;
    }
    node = node.parentElement;
  }
}

const STUDIO_SPLASH_MS = 1000;
const STUDIO_SPLASH_FADE_MS = 400;
let studioSplashTimer: number | null = null;
let studioSplashFadeTimer: number | null = null;

function playStudioSplash(): void {
  const splash = studioSplashEl;
  if (!splash) return;
  if (studioSplashTimer != null) window.clearTimeout(studioSplashTimer);
  if (studioSplashFadeTimer != null) window.clearTimeout(studioSplashFadeTimer);
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  splash.hidden = false;
  splash.classList.remove('is-hidden');
  // Restart the sheen and spin animations on every open.
  splash.getBoundingClientRect();
  studioSplashTimer = window.setTimeout(() => {
    splash.classList.add('is-hidden');
    studioSplashFadeTimer = window.setTimeout(() => {
      splash.hidden = true;
      studioSplashFadeTimer = null;
    }, reduced ? 0 : STUDIO_SPLASH_FADE_MS);
    studioSplashTimer = null;
  }, reduced ? 0 : STUDIO_SPLASH_MS);
}

function hideStudioSplash(): void {
  if (studioSplashTimer != null) window.clearTimeout(studioSplashTimer);
  if (studioSplashFadeTimer != null) window.clearTimeout(studioSplashFadeTimer);
  studioSplashTimer = null;
  studioSplashFadeTimer = null;
  if (!studioSplashEl) return;
  studioSplashEl.classList.add('is-hidden');
  studioSplashEl.hidden = true;
}

function openStudio(): void {
  closeMenu();
  setStudioMenuOpen(false);
  // A saved edit is shown even if the manifest/model is still unavailable.
  void ensureWorkspaceRestored();
  // The engine (worker, ORT and the model) starts here, not at boot, so a
  // visitor who only reads the landing page never pays its download or memory.
  void ensureEngineStarted();
  studioEl.classList.add('is-open');
  studioEl.setAttribute('aria-hidden', 'false');
  document.body.classList.add('studio-open');
  document.documentElement.classList.add('studio-open');
  setBackgroundInert(true);
  studioEl.scrollTop = 0;
  renderStudioView();
  playStudioSplash();
  // The workspace has a size again, so a dragged console height can be re-clamped.
  if (consoleHeightPx != null) applyConsoleHeight(consoleHeightPx);
  // A terminal opens on its newest line.
  scrollConsoleToBottom();
  (document.activeElement as HTMLElement | null)?.blur();
  studioMenuBtn.focus();
}

function closeStudio(): void {
  setStudioMenuOpen(false);
  if (document.fullscreenElement === studioEl) void document.exitFullscreen().catch(() => {});
  studioEl.classList.remove('is-open');
  studioEl.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('studio-open');
  document.documentElement.classList.remove('studio-open');
  setBackgroundInert(false);
  hideStudioSplash();
  studioLaunchBtn.focus();
}

function renderUsageHistory(account: DemoAccount): void {
  if (!studioUsageHistoryEl) return;
  studioUsageHistoryEl.replaceChildren();
  const entries = account.history.slice(-3).reverse();
  studioUsageHistoryEl.hidden = entries.length === 0;
  for (const entry of entries) {
    const row = document.createElement('li');
    if (entry.kind === 'refund') row.className = 'is-refund';
    const label = document.createElement('span');
    label.textContent = entry.label;
    label.title = new Date(entry.at).toLocaleString();
    const amount = document.createElement('b');
    amount.textContent = `${entry.kind === 'refund' ? '+' : '−'}${formatCreditCents(entry.cents)}`;
    row.append(label, amount);
    studioUsageHistoryEl.append(row);
  }
}

function renderDemoUsage(account: DemoAccount = loadDemoAccount()): void {
  const granted = Math.max(1, account.initialCents);
  const percent = Math.min(100, Math.max(0, (spentCents(account) / granted) * 100));
  const available = availableCreditCents(account);
  if (studioUsageBalanceEl) studioUsageBalanceEl.textContent = formatCreditCents(account.balanceCents);
  if (studioUsageLeftEl) {
    studioUsageLeftEl.textContent =
      available > 0
        ? `${formatCreditCents(available)} available`
        : account.balanceCents > 0
          ? 'Manual limit reached'
          : 'Demo credit used';
  }
  if (studioUsageBarEl) studioUsageBarEl.style.width = `${percent.toFixed(1)}%`;
  if (studioUsageTrackEl) {
    studioUsageTrackEl.setAttribute('aria-valuenow', String(Math.round(percent)));
    studioUsageTrackEl.setAttribute(
      'aria-valuetext',
      `${formatCreditCents(spentCents(account))} of ${formatCreditCents(account.initialCents)} used`,
    );
  }
  if (studioUsageAutomationEl) studioUsageAutomationEl.textContent = formatCreditCents(account.automationCents);
  if (studioUsageModelsEl) studioUsageModelsEl.textContent = formatCreditCents(account.modelCents);
  if (studioUsageLimitEl) {
    const value = String(account.limitCents);
    if (![...studioUsageLimitEl.options].some((option) => option.value === value)) {
      studioUsageLimitEl.add(new Option(formatCreditCents(account.limitCents), value));
    }
    studioUsageLimitEl.value = value;
  }
  renderUsageHistory(account);
  if (studioUsageNoteEl) {
    studioUsageNoteEl.textContent =
      account.balanceCents <= 0
        ? 'Demo credit used. Editing and free-model removal stay free.'
        : available <= 0
          ? 'Manual limit reached. Raise it or use the free model.'
          : 'Only batches and successful premium runs charge. Editing and free-model removal stay free.';
  }
  if (studioUsageActionEl) {
    studioUsageActionEl.hidden = available > 0;
    studioUsageActionEl.textContent =
      account.balanceCents > 0 ? 'Raise limit or go VIP' : 'Top up or go VIP';
  }
}

/** Opens the landing plans in a new tab so the studio queue is not lost. */
function openPlansPage(): void {
  const link = document.createElement('a');
  link.href = `${window.location.pathname}#plans`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.append(link);
  link.click();
  link.remove();
}

studioUsageLimitEl?.addEventListener('change', () => {
  setDemoLimit(Number(studioUsageLimitEl.value));
  automationPanel.refreshQuote();
});

studioUsageActionEl?.addEventListener('click', () => {
  setStudioMenuOpen(false);
  openPlansPage();
});

window.addEventListener(DEMO_CREDIT_EVENT, () => {
  renderDemoUsage();
  automationPanel.refreshQuote();
});
renderDemoUsage();

function setStudioMenuOpen(open: boolean): void {
  studioMenuEl.hidden = !open;
  studioMenuBtn.setAttribute('aria-expanded', String(open));
  if (!open) return;
  renderDemoUsage();
  const selected = studioMenuEl.querySelector<HTMLButtonElement>(
    '[data-theme-mode][aria-pressed="true"]',
  );
  (selected ?? studioExitBtn).focus();
}

studioLaunchBtn.addEventListener('click', openStudio);
studioMenuBtn.addEventListener('click', (event) => {
  event.stopPropagation();
  setStudioMenuOpen(studioMenuEl.hidden);
});
studioExitBtn.addEventListener('click', () => {
  setStudioMenuOpen(false);
  closeStudio();
});
document.addEventListener('pointerdown', (event) => {
  if (studioMenuEl.hidden) return;
  if (!studioMenuWrapEl.contains(event.target as Node)) setStudioMenuOpen(false);
});

// ——— Studio full screen: swipe the top bar up to enter, down to leave ———
// The studio already fills the viewport; this additionally enters the browser's
// full-screen mode so mobile browser chrome gets out of the way. The grip in the
// top bar marks the gesture.
const STUDIO_FULLSCREEN_SWIPE_PX = 44;
let studioSwipeStartY: number | null = null;
let studioSwipePointerId: number | null = null;

function syncStudioFullscreen(): void {
  studioEl.dataset.fullscreen = String(document.fullscreenElement === studioEl);
}

async function enterStudioFullscreen(): Promise<void> {
  if (document.fullscreenElement === studioEl) return;
  try {
    await studioEl.requestFullscreen({ navigationUI: 'hide' });
  } catch {
    // The browser can refuse full screen (permissions, iframe, iOS); the swipe
    // then leaves the studio as it was.
  }
  syncStudioFullscreen();
}

async function exitStudioFullscreen(): Promise<void> {
  if (document.fullscreenElement !== studioEl) return;
  try {
    await document.exitFullscreen();
  } catch {
    // Ignore: fullscreenchange keeps the attribute in step if it does leave.
  }
  syncStudioFullscreen();
}

if (studioTopBarEl) {
  studioTopBarEl.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if ((event.target as Element | null)?.closest('button, a, input, select, textarea, [role="menu"]')) {
      return;
    }
    if (!studioMenuEl.hidden) return;
    studioSwipeStartY = event.clientY;
    studioSwipePointerId = event.pointerId;
    try {
      studioTopBarEl.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointers in tests have no active capture target.
    }
  });
  const finishSwipe = (event: PointerEvent): void => {
    if (studioSwipeStartY == null || event.pointerId !== studioSwipePointerId) return;
    const deltaY = event.clientY - studioSwipeStartY;
    studioSwipeStartY = null;
    studioSwipePointerId = null;
    if (deltaY <= -STUDIO_FULLSCREEN_SWIPE_PX) void enterStudioFullscreen();
    else if (deltaY >= STUDIO_FULLSCREEN_SWIPE_PX) void exitStudioFullscreen();
  };
  studioTopBarEl.addEventListener('pointerup', finishSwipe);
  studioTopBarEl.addEventListener('pointercancel', () => {
    studioSwipeStartY = null;
    studioSwipePointerId = null;
  });
}
document.addEventListener('fullscreenchange', syncStudioFullscreen);
syncStudioFullscreen();

// Landing pricing: each pack row and the monthly button start a real PayPal
// checkout. The buyer is sent to PayPal's approval page; the entitlement is only
// written by the Worker after the capture, never by this page.
document.querySelectorAll<HTMLElement>('[data-buy-product]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const productId = btn.dataset.buyProduct;
    if (!isCheckoutProductId(productId)) return;
    if (btn.getAttribute('aria-busy') === 'true') return;
    btn.setAttribute('aria-busy', 'true');
    void startVipCheckout(productId)
      .then((approveUrl) => {
        if (approveUrl) {
          window.location.assign(approveUrl);
          return;
        }
        showToast('Checkout is not available right now. Please try again shortly.', {
          kind: 'warn',
          title: 'VIP packs',
        });
      })
      .finally(() => btn.removeAttribute('aria-busy'));
  });
});

document.querySelectorAll<HTMLElement>('[data-studio-launch]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.studioTab as StudioTab | undefined;
    openStudio();
    if (tab && STUDIO_TABS.includes(tab)) setStudioTab(tab, true);
  });
});
for (const tab of STUDIO_TABS) {
  tabButtons[tab].addEventListener('click', () => setStudioTab(tab));
}

// ——— Console column: show/hide, close, and drag-resize ———
// The console drags between 20% and 50% of the workspace height; its resting
// default is the 20% track in CSS. `null` means "use that default"; a number is
// an explicit, clamped pixel height.
const CONSOLE_MAX_FRACTION = 0.5;
const CONSOLE_MIN_FRACTION = 0.2;
const CONSOLE_MIN_PX = 96;
let consoleHeightPx: number | null = null;

function setConsoleVisible(visible: boolean): void {
  studioGridEl.dataset.console = visible ? 'shown' : 'hidden';
  consoleToggleBtn.setAttribute('aria-pressed', String(visible));
  consoleToggleBtn.setAttribute('aria-label', visible ? 'Hide console' : 'Show console');
  if (visible) {
    applyConsoleHeight(consoleHeightPx);
    // Lines printed while the console was hidden left it at the top; a terminal
    // opens on its newest line.
    scrollConsoleToBottom();
    clearConsoleAlert();
  }
}

// Pins the console to an explicit pixel height (or back to the default) so a
// drag can resize it. The value is clamped to the 20%–50% range.
function applyConsoleHeight(px: number | null): void {
  const gridH = studioGridEl.getBoundingClientRect().height;
  if (!gridH) return;
  if (px == null) {
    consoleHeightPx = null;
    studioGridEl.style.removeProperty('--console-h');
    return;
  }
  const max = gridH * CONSOLE_MAX_FRACTION;
  const min = Math.max(CONSOLE_MIN_PX, gridH * CONSOLE_MIN_FRACTION);
  const height = Math.max(min, Math.min(px, max));
  consoleHeightPx = height;
  studioGridEl.style.setProperty('--console-h', `${Math.round(height)}px`);
}

let resizeStartY = 0;
let resizeStartH = 0;
let resizing = false;

consoleResizeEl.addEventListener('pointerdown', (e) => {
  const pointer = e as PointerEvent;
  const col = document.getElementById('studioConsoleCol');
  if (!col) return;
  resizing = true;
  resizeStartY = pointer.clientY;
  resizeStartH = col.getBoundingClientRect().height;
  consoleResizeEl.setPointerCapture(pointer.pointerId);
  document.body.classList.add('console-resizing');
});
consoleResizeEl.addEventListener('pointermove', (e) => {
  if (!resizing) return;
  const pointer = e as PointerEvent;
  // Dragging the handle down moves the console's top edge down, so the height
  // shrinks by the same delta.
  applyConsoleHeight(resizeStartH - (pointer.clientY - resizeStartY));
});
function endResize(): void {
  if (!resizing) return;
  resizing = false;
  document.body.classList.remove('console-resizing');
}
consoleResizeEl.addEventListener('pointerup', endResize);
consoleResizeEl.addEventListener('pointercancel', endResize);
consoleResizeEl.addEventListener('keydown', (e) => {
  const key = (e as KeyboardEvent).key;
  if (key !== 'ArrowUp' && key !== 'ArrowDown') return;
  e.preventDefault();
  const col = document.getElementById('studioConsoleCol');
  const current = col ? col.getBoundingClientRect().height : 0;
  applyConsoleHeight(current + (key === 'ArrowUp' ? 24 : -24));
});
window.addEventListener('resize', () => {
  if (consoleHeightPx != null) applyConsoleHeight(consoleHeightPx);
});

consoleToggleBtn.addEventListener('click', () => {
  setConsoleVisible(studioGridEl.dataset.console === 'hidden');
});
consoleCloseBtn.addEventListener('click', () => {
  setConsoleVisible(false);
  consoleToggleBtn.focus();
});

// ——— Slide-in menu (burger) ———
// Right-hand panel holding the navigation, the user profile and the theme mode.
const menuToggleBtn = document.getElementById('menuToggle')! as HTMLButtonElement;
const menuPanelEl = document.getElementById('menuPanel')!;
const menuScrimEl = document.getElementById('menuScrim')!;
const menuCloseBtn = document.getElementById('menuClose')! as HTMLButtonElement;

function openMenu(): void {
  menuScrimEl.hidden = false;
  menuPanelEl.classList.add('is-open');
  menuPanelEl.setAttribute('aria-hidden', 'false');
  menuToggleBtn.setAttribute('aria-expanded', 'true');
  menuCloseBtn.focus();
}

function closeMenu(): void {
  if (!menuPanelEl.classList.contains('is-open')) return;
  menuPanelEl.classList.remove('is-open');
  menuPanelEl.setAttribute('aria-hidden', 'true');
  menuToggleBtn.setAttribute('aria-expanded', 'false');
  menuScrimEl.hidden = true;
}

menuToggleBtn.addEventListener('click', () => {
  if (menuPanelEl.classList.contains('is-open')) closeMenu();
  else openMenu();
});
menuCloseBtn.addEventListener('click', closeMenu);
menuScrimEl.addEventListener('click', closeMenu);
// Following a menu link closes the panel so the target section is visible.
menuPanelEl.querySelectorAll('a[href^="#"]').forEach((link) => {
  link.addEventListener('click', closeMenu);
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const cmdDialog = document.getElementById('cmdPalette');
  if (cmdDialog && !cmdDialog.hidden) return;
  // The quality-report modal closes itself and must not also close the studio.
  const reportDialog = document.getElementById('qualityReportModal');
  if (reportDialog && !reportDialog.hidden) return;
  // The filename prompt closes itself and must not also close the studio.
  const filenamePrompts = document.querySelectorAll<HTMLElement>('.filenamePrompt');
  if (Array.from(filenamePrompts).some((el) => !el.hidden)) return;
  // Same for the crop/resize dialog.
  const imageEditor = document.getElementById('imageEditOverlay');
  if (imageEditor && !imageEditor.hidden) return;
  // The download menu owns Escape while it is open; its handler closes only the
  // menu, not the whole studio.
  if (!downloadMenuEl.hidden) return;
  // Same for the background colour picker: it closes itself on Escape.
  const colorPickerPopover = document.getElementById('colorPickerPopover');
  if (colorPickerPopover && !colorPickerPopover.hidden) return;
  // The brush-settings popover owns Escape the same way while it is open.
  if (retouchBrushPopoverEl && !retouchBrushPopoverEl.hidden) {
    setBrushPopoverOpen(false);
    return;
  }
  if (vipDownloadDialogEl && !vipDownloadDialogEl.hidden) {
    hideVipDownloadDialog();
    return;
  }
  if (!studioMenuEl.hidden) {
    setStudioMenuOpen(false);
    studioMenuBtn.focus();
    return;
  }
  if (menuPanelEl.classList.contains('is-open')) closeMenu();
  else if (studioEl.classList.contains('is-open')) closeStudio();
});
// Initial Studio render is invoked once all module-level UI state is declared (before boot()).

// ——— Theme (light/dark) ———
// The page follows the operating system by default; the menu stores an
// explicit override. The resolved mode is applied as `data-theme` on <html>,
// which every colour token reads (src/style.css). The same choice is mirrored on
// the landing menu and the studio menu, so both stay in sync.
decorateThemeModeIcons();
const menuThemeModes = Array.from(
  document.querySelectorAll<HTMLButtonElement>('[data-theme-mode]'),
);

function applyTheme(preference: ThemePreference): void {
  // With no override, removing the attribute lets `color-scheme: light dark`
  // follow the OS; an explicit choice pins it.
  if (preference === 'system') document.documentElement.removeAttribute(THEME_ATTRIBUTE);
  else document.documentElement.setAttribute(THEME_ATTRIBUTE, preference);
  // Keep the landing menu and studio menu Light/Dark/System controls in step.
  for (const btn of menuThemeModes) {
    const active = btn.dataset.themeMode === preference;
    btn.setAttribute('aria-pressed', String(active));
    btn.setAttribute('aria-checked', String(active));
  }
}

/** Pin an explicit mode (or 'system') from the menu's theme control. */
function setThemePreference(preference: ThemePreference): void {
  savePref(THEME_STORAGE_KEY, preference);
  document.documentElement.classList.add('theme-transition');
  applyTheme(preference);
  window.setTimeout(() => document.documentElement.classList.remove('theme-transition'), 300);
}

function currentPreference(): ThemePreference {
  const stored = loadPref<ThemePreference>(THEME_STORAGE_KEY, isThemePreference);
  return stored ?? 'system';
}

for (const btn of menuThemeModes) {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.themeMode;
    if (isThemePreference(mode)) setThemePreference(mode);
  });
}
applyTheme(currentPreference());
// Keep 'system' in step with an OS theme change while no override is set.
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
  if (currentPreference() === 'system') applyTheme('system');
});

// Enable transitions only after the first frame so the initial paint uses the
// final hidden/uncollapsed state instead of animating from the CSS defaults.
requestAnimationFrame(() => document.documentElement.classList.add('ui-ready'));

// ——— Floating notifications ———
// Top-right, fixed over the page, stacked vertically. Each dismisses itself after
// 10 s and has a close button; several at once stack downward in the order they
// arrived. The host is a direct child of <body>, so a notification never reflows
// the page and is never clipped by a scrolling column.
type ToastKind = 'info' | 'warn' | 'error' | 'success';
const TOAST_DEFAULT_MS = 10000;

function showToast(
  message: string,
  opts: {
    kind?: ToastKind;
    title?: string;
    durationMs?: number;
  } = {},
): void {
  const kind = opts.kind ?? 'info';
  const toast = document.createElement('div');
  toast.className = kind === 'info' ? 'toast' : `toast ${kind}`;
  toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');

  const body = document.createElement('div');
  body.className = 'toastBody';
  if (opts.title) {
    const title = document.createElement('strong');
    title.className = 'toastTitle';
    title.textContent = opts.title;
    body.appendChild(title);
  }
  body.appendChild(document.createTextNode(message));

  const close = document.createElement('button');
  close.className = 'toastClose';
  close.type = 'button';
  close.setAttribute('aria-label', 'Dismiss notification');
  close.textContent = '×';

  const remove = (): void => {
    clearTimeout(timer);
    toast.remove();
  };
  close.addEventListener('click', remove);

  toast.appendChild(body);
  toast.appendChild(close);
  toastHost.appendChild(toast);
  const timer = setTimeout(remove, opts.durationMs ?? TOAST_DEFAULT_MS);
}

// Pref keys (`LS_PROVIDER`, `LS_MASK_ADJUST`, `LS_EXPORT_FORMAT`) and `loadPref`/`savePref`
// are declared before panel initialization at the top of this module.

let currentImage: HTMLImageElement | null = null;
let currentImageData: ImageData | null = null;
let currentObjectUrl: string | null = null;

// ——— Durable workspace (IndexedDB) ———
// The active project survives a mobile renderer kill: its source blob, raw mask
// and settings are restored on boot without re-downloading or re-running ONNX.
const ACTIVE_PROJECT_KEY = 'remove-bg:activeProjectId';
let activeProjectId: string | null = null;
let projectCreatedAt = 0;
/** Session-library entry -> persisted project id (versions share the source). */
const libraryProjectIds = new Map<number, string>();
/** Library cards can be opened before their first IndexedDB write finishes;
 *  the open path waits on this so the card never loses its project id. */
const libraryPersistPromises = new Map<number, Promise<void>>();
/** The model-input mask of the current run, quantized to 512 × 512 bytes. */
let lastRawMask: { bytes: Uint8Array; width: number; height: number; inputSize: number } | null =
  null;
let maskSettingsTimer: number | null = null;
let projectWriteQueue: Promise<void> = Promise.resolve();
/** Restoring re-runs the result path; it must not overwrite the stored record. */
let restoringWorkspace = false;

let modelReady = false;
let modelError: string | null = null;

// Legacy worker state (for backward compatibility during migration)
let worker: Worker | null = null;
// Set as soon as the worker posts anything at all; distinguishes "never started"
// from "working on a long download".
let workerResponded = false;
// Set when the worker script itself fails to start. A dead worker can never load
// a model, so the boot path must not auto-load over the error it already put on
// screen (that would replace the actionable error with a permanent "Loading…").
let workerFailed = false;
const modelWaiters: Array<{ resolve: () => void; reject: (e: Error) => void }> = [];

const WARM_RUNS = 1;
const WORKER_START_TIMEOUT_MS = 15000;
const timings: number[] = [];
let loadTimeMs = 0;

// ——— Diagnostic report state (Copy report) ———
// Raw-mask statistics measured from the model's original floating-point output
// (msg.mask), before any post-processing. Null until the first run.
let lastRawMaskStats: RawMaskStats | null = null;
// Structured GPU adapter facts from the worker (WebGPU path only).
let lastAdapterDetails: {
  vendor?: string | null;
  architecture?: string | null;
  device?: string | null;
  description?: string | null;
  features?: readonly string[];
  maxStorageBufferBindingSize?: number | null;
  maxBufferSize?: number | null;
} | null = null;
// Load/inference timings and execution state for the report. Distinguishing
// "a GPU adapter exists" from "a WebGPU session built" from "a run actually
// executed" is the whole point of the execution section.
let downloadMs: number | null = null;
let sessionInitMs: number | null = null;
let webgpuSessionInitialized = false;
let inferenceRan = false;
let fallbackReason: string | null = null;
// Post-processing measurements + outcomes for the report.
let postprocessingMs: number | null = null;
let maskRecoveryTriggered = false;
let refinementSucceeded: boolean | null = null;
// Processing errors, kept so a report taken after a failure still carries them.
const diagnosticErrors: string[] = [];

// Model/provider selection & URL override state (`models`, `selectedModel`, `gpuState`,
// `runtimeHasWebGpuBundle`, `maskAdjust`, `urlParams`, `forcedProvider`, `forcedModel`,
// `forcedMaxSourceSide`) are initialized near the top of the module before panel creation.

function readDeviceMemoryGb(): number | null {
  if (typeof navigator === 'undefined') return null;
  const value = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function currentDeviceClass(): 'mobile' | 'desktop' {
  return readDeviceMobile() ? 'mobile' : 'desktop';
}

/** The file-size cap for this device: 20 MB on phones, 50 MB on desktops. */
function uploadLimitsForThisDevice(): UploadLimits {
  return uploadLimitsForDevice(currentDeviceClass());
}

const DECODE_HEADER_BYTES = 256 * 1024;

/**
 * Reads the image header before decoding. A file that declares enormous
 * dimensions is rejected here, before the browser allocates the full bitmap,
 * so the byte cap cannot be bypassed by a small decompression bomb.
 */
async function preDecodeDimensionCheck(file: File): Promise<ValidationResult> {
  try {
    const head = new Uint8Array(await file.slice(0, DECODE_HEADER_BYTES).arrayBuffer());
    const dims = sniffImageDimensions(head);
    if (!dims) return { ok: true };
    return validateDecodableDimensions(
      dims.width,
      dims.height,
      decodeLimitsForDevice(currentDeviceClass()),
    );
  } catch {
    return { ok: true };
  }
}

/** The one place the page decides how large a decoded source may be. */
function sourceScaleDecision(width: number, height: number): SourceScaleDecision {
  return recommendSourceScale({
    width,
    height,
    deviceClass: currentDeviceClass(),
    deviceMemoryGb: readDeviceMemoryGb(),
    hardwareConcurrency: typeof navigator !== 'undefined' ? navigator.hardwareConcurrency ?? null : null,
    maxSourceSide: forcedMaxSourceSide,
  });
}

// Mask adjust prefs: read once, persisted on change. The URL params
// ?maskThreshold= and ?maskFeather= override for automated/headless runs.
function initMaskAdjust(): MaskAdjust {
  const raw = loadPref<MaskAdjust>(LS_MASK_ADJUST, isMaskAdjust);
  const fromUrl = (name: string): number => {
    const v = Number(urlParams.get(name));
    return Number.isFinite(v) ? v : NaN;
  };
  const threshold = Number.isFinite(fromUrl('maskThreshold'))
    ? Math.min(100, Math.max(0, fromUrl('maskThreshold')))
    : raw?.threshold ?? DEFAULT_MASK_ADJUST.threshold;
  const feather = Number.isFinite(fromUrl('maskFeather'))
    ? Math.min(64, Math.max(0, fromUrl('maskFeather')))
    : raw?.feather ?? DEFAULT_MASK_ADJUST.feather;
  return { threshold, feather };
}

function saveMaskAdjust(): void {
  savePref(LS_MASK_ADJUST, maskAdjust);
}

function applyMaskUi(): void {
  maskThresholdInput.value = String(maskAdjust.threshold);
  maskThresholdValue.textContent = maskAdjust.threshold > 0 ? `${maskAdjust.threshold}%` : 'off';
  maskFeatherInput.value = String(maskAdjust.feather);
  maskFeatherValue.textContent = maskAdjust.feather > 0 ? `${maskAdjust.feather}px` : 'off';
}

// Clears a previous result so a newly chosen photo never sits above a stale
// export, and hides the download section until a fresh mask is rendered.
function clearOutput(): void {
  // A new photo or a re-process discards any in-progress retouch session. The
  // edit was never committed, so dropping it is exactly a Cancel.
  if (retouchSession || retouchModeOpen) discardRetouchSession();
  clearTextSession();
  lastRawMask = null;
  resultCompareFigure?.remove();
  outputBox.classList.remove('hasResultCompare');
  resultCompareFigure = null;
  downloadImageBtn.hidden = true;
  downloadImageBtn.removeAttribute('href');
  lastResultCanvas = null;
  productOffset = { x: 0, y: 0 };
  lastPreviewCanvas = null;
  lastResultImageData = null;
  resultCompareBeforeUrl = null;
  lastResultAlpha = null;
  scenePanel.refreshProduct(true);
  setResultCompare(false);
  clearPhotoHistory();
  if (resultCompareToggleBtn) resultCompareToggleBtn.hidden = true;
  outputSection.hidden = true;
  updateDownloadUi();
}

// ——— Export format ———
// (`lastResultCanvas`, `resultRevision`, `lastPreviewCanvas`, `lastResultImageData`,
// `resultCompareBeforeUrl`, `productOffset`, and `exportFormat` are declared near the
// top of the module so panels and initial renders never hit a TDZ.)

// ——— Manual retouch session ———
/** A retouch action: a brush stroke or the automatic contour cleanup. Keeping
 *  both in one stack is what makes the star (auto) action undoable and redoable
 *  exactly like a stroke. */
type RetouchAction = { kind: 'stroke'; stroke: BrushStroke } | { kind: 'cleanup' };

interface RetouchHistory {
  actions: RetouchAction[];
  redo: RetouchAction[];
}

function initialRetouchHistory(): RetouchHistory {
  return { actions: [], redo: [] };
}

function historyStrokes(history: RetouchHistory): BrushStroke[] {
  const strokes: BrushStroke[] = [];
  for (const action of history.actions) {
    if (action.kind === 'stroke') strokes.push(action.stroke);
  }
  return strokes;
}

function historyHasCleanup(history: RetouchHistory): boolean {
  return history.actions.some((action) => action.kind === 'cleanup');
}

function canUndoRetouch(history: RetouchHistory): boolean {
  return history.actions.length > 0;
}

function canRedoRetouch(history: RetouchHistory): boolean {
  return history.redo.length > 0;
}

function pushRetouchAction(history: RetouchHistory, action: RetouchAction): RetouchHistory {
  return { actions: [...history.actions, action], redo: [] };
}

function undoRetouchAction(history: RetouchHistory): RetouchHistory {
  if (!history.actions.length) return history;
  const last = history.actions[history.actions.length - 1];
  return { actions: history.actions.slice(0, -1), redo: [...history.redo, last] };
}

function redoRetouchAction(history: RetouchHistory): RetouchHistory {
  if (!history.redo.length) return history;
  const action = history.redo[history.redo.length - 1];
  return { actions: [...history.actions, action], redo: history.redo.slice(0, -1) };
}

interface RetouchSession {
  fullImage: ImageData;
  fullWidth: number;
  fullHeight: number;
  fullBaseAlpha: Float32Array;
  previewImage: ImageData;
  previewWidth: number;
  previewHeight: number;
  previewBaseAlpha: Float32Array;
  previewCleanupAlpha: Float32Array | null;
  history: RetouchHistory;
  tool: BrushTool;
  /** Brush diameter in preview-canvas pixels. */
  size: number;
  /** Soft-edge fraction of the brush radius, 0..1. */
  feather: number;
  drawing: BrushStroke | null;
  saving: boolean;
}

function setResultCompare(on: boolean): void {
  resultCompareOn = on;
  if (resultCompareFigure) resultCompareFigure.dataset.compareOn = on ? 'true' : 'false';
  if (resultCompareToggleBtn) {
    resultCompareToggleBtn.setAttribute('aria-pressed', String(on));
    const label = on ? 'Hide comparison with the original' : 'Compare with the original photo';
    resultCompareToggleBtn.setAttribute('aria-label', label);
    resultCompareToggleBtn.setAttribute('title', label);
  }
  syncUnifiedStage();
  if (!on && !suppressCompareRefresh && resultCompareFigure) renderResultPreview();
}

function toggleResultCompare(): void {
  const next = !resultCompareOn;
  if (!next) {
    setResultCompare(false);
    return;
  }
  closeOtherActionTools('compare');
  setResultCompare(true);
}

resultCompareToggleBtn?.addEventListener('click', () => {
  toggleResultCompare();
});

function initExportFormat(): ExportFormat {
  const fromUrl = urlParams.get('format');
  if (fromUrl) {
    if (isExportFormat(fromUrl) && isFormatAvailable(fromUrl)) return fromUrl;
    log(`Ignoring unknown/unavailable ?format="${fromUrl}"; using ${DEFAULT_EXPORT_FORMAT}.`);
  }
  const pref = loadPref<ExportFormat>(LS_EXPORT_FORMAT, isExportFormat);
  if (pref && isFormatAvailable(pref)) return pref;
  return DEFAULT_EXPORT_FORMAT;
}

// A format the browser cannot encode (WebP on some builds) is never offered, so
// the user can never pick a format that silently produces a mislabelled file.
function isFormatAvailable(format: ExportFormat): boolean {
  return canEncode(format);
}

function renderFormatOptions(): void {
  formatSelectEl.innerHTML = '';
  for (const format of EXPORT_FORMATS) {
    const available = isFormatAvailable(format.id);
    const option = document.createElement('option');
    option.value = format.id;
    option.textContent = available ? format.label : `${format.label} (not supported)`;
    option.disabled = !available;
    option.selected = format.id === exportFormat;
    formatSelectEl.appendChild(option);
  }
  formatSelectEl.value = exportFormat;
}

formatSelectEl.addEventListener('change', () => {
  if (isExportFormat(formatSelectEl.value)) chooseExportFormat(formatSelectEl.value);
});

function setExportFormat(format: ExportFormat): void {
  if (format === exportFormat || !isFormatAvailable(format)) return;
  exportFormat = format;
  savePref(LS_EXPORT_FORMAT, format);
  applyFormatUi();
  log(`Export format: ${exportFormatInfo(format).label}`);
}

/**
 * Drops a fully opaque background when an alpha-capable format is chosen.
 *
 * PNG/WebP exist to carry transparency, so selecting one is a request for a
 * transparent cut-out. A solid colour paints over that alpha and the file is
 * opaque even though the format supports alpha — the "PNG/WebP have no alpha"
 * report. A see-through colour (alpha < 100) already carries alpha, so it is
 * kept. Returns true when the background changed.
 */
function dropOpaqueBackgroundForAlpha(format: ExportFormat): boolean {
  if (!exportFormatInfo(format).supportsAlpha) return false;
  if (background.kind !== 'color' || background.alpha < 100) return false;
  background = { ...DEFAULT_BACKGROUND };
  saveBackground();
  return true;
}

/** The format radio is the user's explicit choice, so it may clear a colour. */
function chooseExportFormat(format: ExportFormat): void {
  if (dropOpaqueBackgroundForAlpha(format)) {
    updateBackgroundUi();
    renderResultPreview();
  }
  setExportFormat(format);
}

// Repoint the download action at the current cut-out.
function applyFormatUi(): void {
  renderFormatOptions();
  refreshExportActions();
}

// `exportCache` is declared near the top of the module.

function refreshExportActions(): void {
  const info = exportFormatInfo(exportFormat);
  const canvas = lastResultCanvas;
  if (canvas) {
    const offsetKey = `${productOffset.x}|${productOffset.y}`;
    const bgKey = `${background.kind}|${background.hex}|${background.alpha}|${offsetKey}`;
    const cached =
      exportCache &&
      exportCache.canvas === canvas &&
      exportCache.revision === resultRevision &&
      exportCache.format === exportFormat &&
      exportCache.bg === bgKey
        ? exportCache.href
        : null;
    const exportCanvas = offsetCanvas(canvas, productOffset.x, productOffset.y);
    const href = cached ?? canvasToDataUrl(exportCanvas, exportFormat, background);
    exportCache = { canvas, revision: resultRevision, format: exportFormat, bg: bgKey, href };
    downloadImageLabelEl.textContent = `Download ${info.label}`;
    downloadImageBtn.href = href;
    downloadImageBtn.download = `background-removed-${canvas.width}x${canvas.height}.${info.extension}`;
    downloadImageBtn.hidden = false;
  } else {
    downloadImageBtn.hidden = true;
    downloadImageBtn.removeAttribute('href');
  }
}

function updateDownloadUi(): void {
  // The action toolbar never disappears while a tool is open: the active tool
  // is toggled from the same row, so its siblings must stay reachable.
  const hasPhoto = studioView.tab === 'step' && studioView.hasResult;
  if (downloadMenuBtn) downloadMenuBtn.hidden = !hasPhoto;
  if (bgColorButton) bgColorButton.hidden = !hasPhoto;
  if (cropButton) {
    cropButton.hidden = !hasPhoto;
    cropButton.disabled = !studioView.hasResult || studioView.refining;
  }
  if (resizeButton) {
    resizeButton.hidden = !hasPhoto;
    resizeButton.disabled = !studioView.hasResult || studioView.refining;
  }
  if (textButton) {
    textButton.hidden = !hasPhoto;
    textButton.disabled = !studioView.hasResult || studioView.refining;
  }
  if (!hasPhoto) closeDownloadMenu();
  if (hasPhoto) refreshExportActions();
}

// Only the brush → compare box scrolls; its inset shadow appears on a side
// that still hides a tool, so the affordance never lies.
const resultActionsEl = document.querySelector<HTMLElement>('.resultActionsScroll');

function updateResultActionsOverflow(): void {
  if (!resultActionsEl) return;
  const maxScroll = resultActionsEl.scrollWidth - resultActionsEl.clientWidth;
  const hasLeft = resultActionsEl.scrollLeft > 1;
  const hasRight = maxScroll > 1 && resultActionsEl.scrollLeft < maxScroll - 1;
  resultActionsEl.dataset.overflowLeft = String(hasLeft);
  resultActionsEl.dataset.overflowRight = String(hasRight);
}

if (resultActionsEl) {
  resultActionsEl.addEventListener('scroll', updateResultActionsOverflow, { passive: true });
  const refreshToolbarOverflow = () => requestAnimationFrame(updateResultActionsOverflow);
  new ResizeObserver(refreshToolbarOverflow).observe(resultActionsEl);
  new MutationObserver(refreshToolbarOverflow).observe(resultActionsEl, {
    attributes: true,
    attributeFilter: ['hidden', 'class', 'style'],
    subtree: true,
    childList: true,
  });
  window.addEventListener('resize', refreshToolbarOverflow);
  refreshToolbarOverflow();
}

function positionDownloadMenu(trigger: HTMLButtonElement): void {
  const rect = trigger.getBoundingClientRect();
  downloadMenuEl.hidden = false;
  const menuRect = downloadMenuEl.getBoundingClientRect();
  const top = Math.max(8, Math.min(window.innerHeight - menuRect.height - 8, rect.bottom + 6));
  const left = Math.max(8, Math.min(window.innerWidth - menuRect.width - 8, rect.right - menuRect.width));
  downloadMenuEl.style.top = `${top}px`;
  downloadMenuEl.style.left = `${left}px`;
}

function openDownloadMenu(trigger: HTMLButtonElement): void {
  downloadMenuTrigger = trigger;
  refreshExportActions();
  positionDownloadMenu(trigger);
  trigger.setAttribute('aria-expanded', 'true');
}

function closeDownloadMenu(): void {
  downloadMenuEl.hidden = true;
  downloadMenuTrigger?.setAttribute('aria-expanded', 'false');
  downloadMenuTrigger = null;
}

function toggleDownloadMenu(trigger: HTMLButtonElement): void {
  if (downloadMenuTrigger === trigger && !downloadMenuEl.hidden) closeDownloadMenu();
  else openDownloadMenu(trigger);
}

downloadMenuBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (downloadMenuBtn) toggleDownloadMenu(downloadMenuBtn);
});
document.addEventListener('pointerdown', (e) => {
  if (downloadMenuEl.hidden) return;
  if (downloadMenuEl.contains(e.target as Node)) return;
  if (downloadMenuTrigger?.contains(e.target as Node)) return;
  closeDownloadMenu();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !downloadMenuEl.hidden) closeDownloadMenu();
});
window.addEventListener('resize', closeDownloadMenu);

renderFormatOptions();

// The download is a plain `<a download>`; the click is the moment the browser
// download is initiated. We do not claim the file was saved to disk — only that
// a download action was started.
downloadImageBtn.addEventListener('click', () => {
  if (downloadImageBtn.hidden || !downloadImageBtn.getAttribute('href')) return;
  trackDownloadInitiated();
  closeDownloadMenu();
});

// ——— Background colour ———
// (`LS_BACKGROUND` and `background` are declared near the top of the module.)

function initBackground(): BackgroundChoice {
  const fromUrl = urlParams.get('bg');
  if (fromUrl) {
    if (fromUrl === 'transparent') return DEFAULT_BACKGROUND;
    const m = /^([0-9a-f]{6})(?:-(\d{1,3}))?$/i.exec(fromUrl);
    if (m) {
      const alpha = m[2] ? Number(m[2]) : 100;
      return { kind: 'color', hex: `#${m[1].toLowerCase()}`, alpha: Math.max(0, Math.min(100, alpha)) };
    }
    log(`Ignoring unknown ?bg="${fromUrl}"; using a transparent background.`);
  }
  return loadPref<BackgroundChoice>(LS_BACKGROUND, isBackgroundChoice) ?? DEFAULT_BACKGROUND;
}

function saveBackground(): void {
  savePref(LS_BACKGROUND, background);
}

// Re-render the result preview from the stored cut-out, composited onto the
// chosen background. The preview is always a PNG (the only format that can show
// real transparency); a transparent choice lets the checkerboard show through.
// The ≤450 px display canvas is used so a background/format change never
// re-encodes a full-resolution PNG; the full-resolution cut-out still feeds the
// export (see `applyFormatUi`).
function renderResultPreview(): void {
  const display = lastPreviewCanvas ?? lastResultCanvas;
  if (!display) return;

  // In compare mode the "after" side is the current composite, so a Scene
  // backdrop survives the before/after slider instead of falling back to the
  // bare cut-out's dimensions.
  const sceneSnapshot =
    resultCompareOn && scenePanel.isCompositeActive() ? scenePanel.getSnapshot() : null;
  const stageWidth = sceneSnapshot?.width ?? display.width;
  const stageHeight = sceneSnapshot?.height ?? display.height;

  // The product layer stays transparent; the chosen background is painted on
  // the stage behind it, so dragging the product never drags a background.
  const afterSrc = sceneSnapshot
    ? sceneSnapshot.toDataURL('image/png')
    : canvasToDataUrl(display, 'png', DEFAULT_BACKGROUND);
  // Build the slider once per result. Rebuilding it on every background change
  // would re-register its window listeners on each alpha-slider tick.
  let figure = resultCompareFigure;
  if (!figure || !figure.isConnected) {
    figure = document.createElement('figure');
    figure.className = 'compare resultCompare';
    figure.dataset.compare = '';
    figure.dataset.pos = '50';
    figure.setAttribute('aria-label', 'Before and after comparison');
    // The composite is first so the smoke harness (`#outputBox img`) still reads
    // the cut-out; the original sits on top, clipped to the left of the divider.
    figure.innerHTML = `
      <div class="compareStage">
        <img class="compareImg compareAfter" alt="Background removed" />
        <div class="compareBeforeClip">
          <img class="compareImg compareBefore" alt="Original photo" />
        </div>
        <div class="compareDivider"><span class="compareGrip" role="button" tabindex="0" aria-label="Cycle original photo zoom" title="Click to cycle zoom · drag to move the split">↔</span></div>
        <div class="compareZoom" role="group" aria-label="Original photo zoom">
          <span class="comparePanHint" title="Drag the original photo to move it" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-hand" /></svg>
          </span>
          <button class="compareZoomBtn" type="button" data-compare-zoom="out" aria-label="Zoom original out">−</button>
          <input class="compareZoomRange" type="range" min="0" max="1000" step="1" value="100"
            aria-label="Original photo zoom" />
          <span class="compareZoomValue" aria-live="polite">100%</span>
          <button class="compareZoomBtn" type="button" data-compare-zoom="in" aria-label="Zoom original in">+</button>
        </div>
        <span class="productDragHint" aria-hidden="true">Drag to move</span>
      </div>
      <input class="compareRange" type="range" min="0" max="100" step="1" value="50"
        aria-label="Reveal the original photo: left is before, right is after" />
    `;
    outputBox.appendChild(figure);
    outputBox.classList.add('hasResultCompare');
    initCompareSliders(outputBox);
    initProductDrag(figure);
    resultCompareFigure = figure;
    suppressCompareRefresh = true;
    setResultCompare(resultCompareOn);
    suppressCompareRefresh = false;
    if (resultCompareToggleBtn) resultCompareToggleBtn.hidden = false;
  }
  // Size the stage to the photo instead of the full panel, so the checkerboard
  // is only behind the image and the cut-out uses the available height.
  figure.style.aspectRatio = `${stageWidth} / ${stageHeight}`;
  const colored = background.kind === 'color' && !isTransparent(background);
  figure.dataset.bgKind = colored ? 'color' : 'transparent';
  figure.style.setProperty('--result-bg', colored ? toRgba(background) : 'transparent');
  const after = figure.querySelector<HTMLImageElement>('.compareAfter');
  const before = figure.querySelector<HTMLImageElement>('.compareBefore');
  if (after) after.src = afterSrc;
  if (before) before.src = resultCompareBeforeUrl ?? currentObjectUrl ?? '';
  applyProductOffset(figure);
  applyPhotoLayers();
  if (photoLayerThumbEl) photoLayerThumbEl.src = display.toDataURL('image/png');
  if (sceneSnapshot) renderPhotoRulers(stageWidth, stageHeight);
  else renderPhotoRulers();
}

function applyProductOffset(figure: HTMLElement | null = resultCompareFigure): void {
  if (!figure) return;
  figure.style.setProperty('--product-x', `${productOffset.x * 100}%`);
  figure.style.setProperty('--product-y', `${productOffset.y * 100}%`);
  figure.dataset.moved = String(productOffset.x !== 0 || productOffset.y !== 0);
}

function resetProductOffset(): void {
  productOffset = { x: 0, y: 0 };
  applyProductOffset();
  refreshExportActions();
}

// The result stage is a container: with the compare slider off, the product can
// be dragged inside it. The offset is preview-only until export, which shifts
// the cut-out on an equally sized canvas.
function initProductDrag(figure: HTMLElement): void {
  const stage = figure.querySelector<HTMLElement>('.compareStage');
  if (!stage) return;
  stage.title = 'Drag to move the product · double-click to reset';
  let drag: { pointerId: number; x: number; y: number; ox: number; oy: number; w: number; h: number } | null =
    null;
  stage.addEventListener('pointerdown', (event) => {
    if (retouchModeOpen) return;
    if (figure.dataset.compareOn !== 'false' || event.button !== 0) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    drag = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      ox: productOffset.x,
      oy: productOffset.y,
      w: rect.width,
      h: rect.height,
    };
    figure.dataset.dragging = 'true';
    try {
      stage.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is an optimisation; the drag state keeps it working.
    }
  });
  stage.addEventListener('pointermove', (event) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    productOffset = clampProductOffset(
      drag.ox + (event.clientX - drag.x) / drag.w,
      drag.oy + (event.clientY - drag.y) / drag.h,
    );
    applyProductOffset(figure);
  });
  const end = (event: PointerEvent): void => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag = null;
    delete figure.dataset.dragging;
    if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId);
    refreshExportActions();
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  stage.addEventListener('dblclick', (event) => {
    if (figure.dataset.compareOn !== 'false') return;
    event.preventDefault();
    resetProductOffset();
  });
}

// ——— Crop / resize the product layer ———
// Both edits act on the cut-out only. The Scene composite and the editable text
// layer stay separate: the product geometry changes underneath them and they
// re-render, so neither is baked into the result.
interface ProductBase {
  canvas: HTMLCanvasElement;
  preview: HTMLCanvasElement;
  /** Rect trimmed from the product before this base, when resize trims margins. */
  sourceRect?: CropRect;
  /** Maps text overlays from the pre-edit product frame into this base. */
  rebaseText?: (overlay: TextOverlay) => TextOverlay;
}

/** The cut-out without the editable text layer, if one exists. */
function productBase(): ProductBase | null {
  if (textBaseCanvas && textBasePreview && textOverlays.length > 0) {
    return { canvas: textBaseCanvas, preview: textBasePreview };
  }
  if (lastResultCanvas && lastPreviewCanvas) {
    return { canvas: lastResultCanvas, preview: lastPreviewCanvas };
  }
  return null;
}

/** Maps a text overlay from the old product frame into a cropped frame. */
function rebaseTextOverlayForCrop(
  overlay: TextOverlay,
  rect: CropRect,
  fromWidth: number,
  fromHeight: number,
): TextOverlay {
  return {
    ...overlay,
    x: (overlay.x * fromWidth - rect.x) / rect.width,
    y: (overlay.y * fromHeight - rect.y) / rect.height,
    size: (overlay.size * fromHeight) / rect.height,
  };
}

function commitEditedResult(
  canvas: HTMLCanvasElement,
  preview: HTMLCanvasElement,
  imageData: ImageData | null,
  message: string,
  rebaseText?: (overlay: TextOverlay) => TextOverlay,
): void {
  // An explicit crop/resize is the user's chosen frame: keep its exact size
  // instead of trimming to the alpha bbox (which made a 240×180 crop 239×180
  // and misaligned the compare "before" image data).
  const hadText = Boolean(textBaseCanvas && textBasePreview && textOverlays.length > 0);
  const previousOverlays = hadText ? cloneTextOverlays(textOverlays) : [];

  lastResultCanvas = canvas;
  productOffset = { x: 0, y: 0 };
  lastPreviewCanvas = preview;
  lastResultImageData = imageData;
  lastResultAlpha = alphaBytesFromCanvas(canvas);
  resultCompareBeforeUrl = imageData
    ? canvasFromImageData(imageData).toDataURL('image/jpeg', 0.9)
    : null;
  resultRevision += 1;

  if (hadText) {
    // The product frame moved under the text layer: rebase the vector text on
    // the new cut-out and recompose it, instead of baking it into the crop.
    textBaseCanvas = cloneCanvas(canvas);
    textBasePreview = cloneCanvas(preview);
    textOverlays = previousOverlays.map((overlay) =>
      clampTextOverlay(rebaseText ? rebaseText(overlay) : overlay),
    );
    const active = photoTextVisible ? textOverlays : [];
    lastResultCanvas = composeTextOnto(textBaseCanvas, active);
    lastPreviewCanvas = composeTextOnto(textBasePreview, active);
  } else {
    clearTextSession();
  }

  // Keep the Scene tab's cached product in step with the edited cut-out even
  // while the Scene tab is closed: a resize must change the composited product.
  scenePanel.refreshProduct(true);
  // Keep the library entry in step with the edited cut-out so re-opening it
  // restores what the user sees, not the pre-crop pixels.
  storeLibraryResult(lastResultCanvas);
  outputSection.hidden = false;
  renderResultPreview();
  applyFormatUi();
  studioView = reduceStudio(studioView, { type: 'show-background' });
  renderStudioView();
  updateRetouchUi();
  updateReprocessButton();
  queuePersistEditedProject(lastResultCanvas);
  recordPhotoHistory(message);
  log(message);
}

function applyCropEdit(rect: CropRect): void {
  const base = productBase();
  if (!base) return;
  const source = base.canvas;
  const cropped = cropCanvas(source, rect);
  const imageData = lastResultImageData ? cropImageData(lastResultImageData, rect) : null;
  commitEditedResult(
    cropped,
    previewCanvas(cropped),
    imageData,
    `Crop: ${cropped.width} × ${cropped.height} from ${source.width} × ${source.height}.`,
    (overlay) => rebaseTextOverlayForCrop(overlay, rect, source.width, source.height),
  );
}

/** The cut-out without its transparent margins, so the resize tool reports the
 *  product's own width and height rather than a crop frame or a washed ghost. */
let resizeBase: ProductBase | null = null;

function scaleBBox(
  bbox: { x: number; y: number; width: number; height: number },
  fromWidth: number,
  fromHeight: number,
  toWidth: number,
  toHeight: number,
): { x: number; y: number; width: number; height: number } {
  const x = Math.min(Math.round((bbox.x / fromWidth) * toWidth), toWidth - 1);
  const y = Math.min(Math.round((bbox.y / fromHeight) * toHeight), toHeight - 1);
  return {
    x,
    y,
    width: Math.min(Math.max(1, Math.round((bbox.width / fromWidth) * toWidth)), toWidth - x),
    height: Math.min(Math.max(1, Math.round((bbox.height / fromHeight) * toHeight)), toHeight - y),
  };
}

function applyResizeEdit(size: Size): void {
  const base = resizeBase ?? productBase();
  if (!base) return;
  const source = base.canvas;
  const resized = resizeCanvas(source, size.width, size.height);
  const sourceImageData = base.sourceRect && lastResultImageData
    ? cropImageData(lastResultImageData, base.sourceRect)
    : lastResultImageData;
  const imageData = sourceImageData
    ? resizeImageData(sourceImageData, resized.width, resized.height)
    : null;
  commitEditedResult(
    resized,
    previewCanvas(resized),
    imageData,
    `Resize: ${source.width} × ${source.height} → ${resized.width} × ${resized.height}.`,
    base.rebaseText,
  );
  resizeBase = null;
}

/** Closes every action tool except the one about to open. */
function closeOtherActionTools(keep: 'crop' | 'resize' | 'text' | 'retouch' | 'compare'): void {
  if (keep !== 'crop' && keep !== 'resize' && imageEditor.isOpen()) imageEditor.close();
  else if ((keep === 'crop' || keep === 'resize') && imageEditor.activeMode() !== keep) {
    imageEditor.close();
  }
  if (keep !== 'text' && textTool?.isOpen()) textTool.close();
  if (keep !== 'retouch' && retouchModeOpen) cancelRetouchMode(true);
  updatePhotoToolState();
}

function openCropDialog(): void {
  const base = productBase();
  if (!base || studioView.refining) return;
  closeOtherActionTools('crop');
  // The crop box must map to the whole cut-out, so hide the before/after split.
  setResultCompare(false);
  imageEditor.openCrop({
    imageUrl: base.preview.toDataURL('image/png'),
    width: base.canvas.width,
    height: base.canvas.height,
  });
  updatePhotoActionDock();
  syncUnifiedStage();
}

function openResizeDialog(): void {
  const base = productBase();
  if (!base || studioView.refining) return;
  closeOtherActionTools('resize');
  setResultCompare(false);
  const source = base.canvas;
  const bbox = computeAlphaBBox(alphaBytesFromCanvas(source), source.width, source.height);
  // A one-pixel transparent edge is just anti-aliasing; only trim a real
  // background margin, so a tight cut-out keeps its exact canvas size.
  const margin = bbox ? Math.max(source.width - bbox.width, source.height - bbox.height) : 0;
  if (bbox && margin > 2) {
    const previewBBox = scaleBBox(bbox, source.width, source.height, base.preview.width, base.preview.height);
    resizeBase = {
      canvas: cropCanvas(source, bbox),
      preview: cropCanvas(base.preview, previewBBox),
      sourceRect: bbox,
      rebaseText: (overlay) => rebaseTextOverlayForCrop(overlay, bbox, source.width, source.height),
    };
  } else {
    resizeBase = { canvas: source, preview: base.preview };
  }
  imageEditor.openResize({
    imageUrl: resizeBase.preview.toDataURL('image/png'),
    width: resizeBase.canvas.width,
    height: resizeBase.canvas.height,
  });
  updatePhotoActionDock();
  syncUnifiedStage();
}

const imageEditor = createImageEditorDialog({
  root: photoToolPanelEl ?? document.getElementById('photoToolPanel')!,
  getStage: () =>
    scenePanel.isCompositeActive() && !sceneStageEl.hidden
      ? sceneStageEl
      : resultCompareFigure?.querySelector<HTMLElement>('.compareStage') ?? null,
  displayRect: sceneProductDisplayRect,
  onApplyCrop: applyCropEdit,
  onApplyResize: applyResizeEdit,
  onPreview: (size) => renderPhotoRulers(size?.width, size?.height),
  onClose: () => {
    resizeBase = null;
    updatePhotoActionDock();
    renderPhotoRulers();
    syncUnifiedStage();
  },
});

cropButton?.addEventListener('click', () => {
  if (imageEditor.activeMode() === 'crop') imageEditor.close();
  else openCropDialog();
});
resizeButton?.addEventListener('click', () => {
  if (imageEditor.activeMode() === 'resize') imageEditor.close();
  else openResizeDialog();
});

/** Mirrors the open tool onto its icon so exactly one action reads as active. */
function updatePhotoToolState(): void {
  const editorMode = imageEditor.isOpen() ? imageEditor.activeMode() : null;
  cropButton?.setAttribute('aria-pressed', String(editorMode === 'crop'));
  resizeButton?.setAttribute('aria-pressed', String(editorMode === 'resize'));
  textButton?.setAttribute('aria-pressed', String(Boolean(textTool?.isOpen())));
  resultEditToggleBtn?.setAttribute('aria-pressed', String(retouchModeOpen));
  resultCompareToggleBtn?.setAttribute('aria-pressed', String(resultCompareOn));
}

// ——— Text overlay (Photo result) ———
// Text is a vector layer over the result: the tool edits plain `TextOverlay`
// data on the stage, and `commitTextOverlays` rasterises it from the untouched
// base canvas. That keeps text editable across sessions, while export, Scene,
// Library and persistence keep reading the same flattened `lastResultCanvas`.

function cloneCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const copy = document.createElement('canvas');
  copy.width = source.width;
  copy.height = source.height;
  copy.getContext('2d')!.drawImage(source, 0, 0);
  return copy;
}

function cloneTextOverlays(list: readonly TextOverlay[]): TextOverlay[] {
  return list.map((overlay) => ({ ...overlay }));
}

// ——— Photo-tab history ———

function capturePhotoHistory(label: string): PhotoHistorySnapshot | null {
  if (!lastResultCanvas || !lastPreviewCanvas) return null;
  let resultUrl: string;
  let textBaseUrl: string | null = null;
  try {
    resultUrl = lastResultCanvas.toDataURL('image/png');
    if (textBaseCanvas) textBaseUrl = textBaseCanvas.toDataURL('image/png');
  } catch {
    return null;
  }
  return {
    label,
    resultUrl,
    preview: cloneCanvas(lastPreviewCanvas),
    imageData: lastResultImageData,
    alpha: lastResultAlpha,
    beforeUrl: resultCompareBeforeUrl,
    textOverlays: cloneTextOverlays(textOverlays),
    textBaseUrl,
    textVisible: photoTextVisible,
    background: { ...background },
    scene: scenePanel.getPresetSettings(),
    sceneEnabled: scenePanel.isSceneEnabled(),
    sceneVisible: scenePanel.isSceneVisible(),
    shadowVisible: scenePanel.isShadowVisible(),
    effectsVisible: scenePanel.isEffectsVisible(),
    bgVisible: photoBgVisible,
    productVisible: photoProductVisible,
    productOffset: { ...productOffset },
  };
}

function clearPhotoHistory(): void {
  photoHistory = [];
  photoHistoryIndex = -1;
  updatePhotoHistoryUi();
}

/** Starts a fresh history at the current pixels (new inference / restored project). */
function resetPhotoHistory(label: string): void {
  const snapshot = capturePhotoHistory(label);
  photoHistory = snapshot ? [snapshot] : [];
  photoHistoryIndex = snapshot ? 0 : -1;
  updatePhotoHistoryUi();
}

/** Pushes the current pixels as a new undoable step. */
function recordPhotoHistory(label: string): void {
  const snapshot = capturePhotoHistory(label);
  if (!snapshot) return;
  if (photoHistoryIndex < photoHistory.length - 1) {
    photoHistory = photoHistory.slice(0, photoHistoryIndex + 1);
  }
  photoHistory.push(snapshot);
  if (photoHistory.length > PHOTO_HISTORY_LIMIT) photoHistory.shift();
  photoHistoryIndex = photoHistory.length - 1;
  updatePhotoHistoryUi();
}

async function canvasFromDataUrl(url: string): Promise<HTMLCanvasElement | null> {
  try {
    return canvasFromImage(await loadImageElement(url));
  } catch {
    return null;
  }
}

async function applyPhotoHistorySnapshot(snapshot: PhotoHistorySnapshot): Promise<void> {
  if (historyApplying) return;
  historyApplying = true;
  updatePhotoHistoryUi();
  try {
    const result = await canvasFromDataUrl(snapshot.resultUrl);
    if (!result) return;
    const textBase = snapshot.textBaseUrl ? await canvasFromDataUrl(snapshot.textBaseUrl) : null;
    lastResultCanvas = result;
    lastPreviewCanvas = cloneCanvas(snapshot.preview);
    lastResultImageData = snapshot.imageData;
    lastResultAlpha = snapshot.alpha ? new Uint8ClampedArray(snapshot.alpha) : alphaBytesFromCanvas(result);
    resultCompareBeforeUrl = snapshot.beforeUrl;
    textOverlays = cloneTextOverlays(snapshot.textOverlays);
    textBaseCanvas = textBase;
    textBasePreview = textBase ? previewFromCanvas(textBase) : null;
    photoTextVisible = snapshot.textVisible;
    background = snapshot.background;
    saveBackground();
    updateBackgroundUi();
    const target = formatForChoice(background);
    if (target !== exportFormat) setExportFormat(target);
    photoBgVisible = snapshot.bgVisible;
    photoProductVisible = snapshot.productVisible;
    productOffset = { ...snapshot.productOffset };
    scenePanel.applyPresetSettings(snapshot.scene, snapshot.sceneEnabled);
    scenePanel.setSceneVisible(snapshot.sceneVisible);
    scenePanel.setShadowVisible(snapshot.shadowVisible);
    scenePanel.setEffectsVisible(snapshot.effectsVisible);
    resultRevision += 1;
    outputSection.hidden = false;
    renderResultPreview();
    applyFormatUi();
    studioView = reduceStudio(studioView, { type: 'show-background' });
    renderStudioView();
    updateRetouchUi();
    updateReprocessButton();
    storeLibraryResult(lastResultCanvas);
    queuePersistEditedProject(lastResultCanvas);
    syncUnifiedStage();
    updatePhotoToolState();
    updatePhotoHistoryUi();
    log(`History: ${snapshot.label}.`);
  } finally {
    historyApplying = false;
    updatePhotoHistoryUi();
  }
}

async function undoPhotoHistory(): Promise<void> {
  if (historyApplying || photoHistoryIndex <= 0) return;
  closeOtherActionTools('compare');
  photoHistoryIndex -= 1;
  await applyPhotoHistorySnapshot(photoHistory[photoHistoryIndex]);
}

async function redoPhotoHistory(): Promise<void> {
  if (historyApplying || photoHistoryIndex >= photoHistory.length - 1) return;
  closeOtherActionTools('compare');
  photoHistoryIndex += 1;
  await applyPhotoHistorySnapshot(photoHistory[photoHistoryIndex]);
}

function updatePhotoHistoryUi(): void {
  const available = photoHistory.length > 0 && studioView.hasResult;
  if (photoUndoBtn) {
    photoUndoBtn.hidden = !available;
    photoUndoBtn.disabled = photoHistoryIndex <= 0 || historyApplying;
  }
  if (photoRedoBtn) {
    photoRedoBtn.hidden = !available;
    photoRedoBtn.disabled = photoHistoryIndex >= photoHistory.length - 1 || historyApplying;
  }
}

photoUndoBtn?.addEventListener('click', () => {
  void undoPhotoHistory();
});
photoRedoBtn?.addEventListener('click', () => {
  void redoPhotoHistory();
});

function beginTextSession(): void {
  if (!lastResultCanvas || !lastPreviewCanvas) return;
  if (!textBaseCanvas || !textBasePreview) {
    textBaseCanvas = cloneCanvas(lastResultCanvas);
    textBasePreview = cloneCanvas(lastPreviewCanvas);
    textOverlays = [];
  }
}

function composeTextOnto(
  base: HTMLCanvasElement,
  overlays: readonly TextOverlay[],
): HTMLCanvasElement {
  if (overlays.length === 0) return base;
  const out = cloneCanvas(base);
  drawTextOverlays(out.getContext('2d')!, overlays, out.width, out.height);
  return out;
}

function refreshTextComposition(): void {
  if (!textBaseCanvas || !textBasePreview) return;
  const activeOverlays = photoTextVisible ? textOverlays : [];
  lastResultCanvas = composeTextOnto(textBaseCanvas, activeOverlays);
  lastPreviewCanvas = composeTextOnto(textBasePreview, activeOverlays);
  productOffset = { x: 0, y: 0 };
  resultRevision += 1;
  outputSection.hidden = false;
  renderResultPreview();
  applyFormatUi();
  updateRetouchUi();
  updateDownloadUi();
  scenePanel.refreshProduct(true);
}

function commitTextOverlays(overlays: readonly TextOverlay[]): void {
  if (!textBaseCanvas || !textBasePreview) return;
  textOverlays = overlays.map((overlay) => clampTextOverlay({ ...overlay }));
  if (textOverlays.length > 0) photoTextVisible = true;
  refreshTextComposition();
  if (!lastResultCanvas) return;
  storeLibraryResult(lastResultCanvas);
  queuePersistEditedProject(lastResultCanvas);
  log(
    textOverlays.length
      ? `Text overlay applied: ${textOverlays.length} layer${textOverlays.length === 1 ? '' : 's'}.`
      : 'Text overlay removed.',
  );
  recordPhotoHistory(textOverlays.length ? 'Text overlay' : 'Text removed');
}

/** Drops the editable text layer. Used when a new inference/reprocess replaces
 *  the pixels; crop/resize keep the layer and rebase it instead. */
function clearTextSession(): void {
  textOverlays = [];
  textBaseCanvas = null;
  textBasePreview = null;
  textSessionSnapshot = [];
  textModeOpen = false;
  photoTextVisible = true;
  textVisibleSnapshot = true;
  textTool?.close();
}

function openTextTool(): void {
  if (!lastResultCanvas || !lastPreviewCanvas || studioView.refining) return;
  closeOtherActionTools('text');
  setResultCompare(false);
  textVisibleSnapshot = photoTextVisible;
  photoTextVisible = true;
  resetProductOffset();
  renderResultPreview();
  beginTextSession();
  textSessionSnapshot = cloneTextOverlays(textOverlays);
  // While the tool is open the DOM glyphs are the preview, so show the base
  // pixels behind them; re-opening a committed layer must not draw it twice.
  if (textBasePreview) {
    lastPreviewCanvas = textBasePreview;
    renderResultPreview();
  }
  textModeOpen = true;
  textApplied = false;
  textTool?.open(textOverlays);
  updatePhotoActionDock();
  syncUnifiedStage();
  updateDownloadUi();
  updateRetouchUi();
}

textTool = createTextTool({
  root: photoTextPanelEl ?? document.getElementById('photoTextPanel')!,
  getStage: () =>
    scenePanel.isCompositeActive() && !sceneStageEl.hidden
      ? sceneStageEl
      : resultCompareFigure?.querySelector<HTMLElement>('.compareStage') ?? null,
  getDisplayRect: () => {
    const rect = sceneProductDisplayRect();
    if (!rect) return null;
    const stage = sceneStageEl.getBoundingClientRect();
    return { ...rect, stageLeft: stage.left, stageTop: stage.top };
  },
  getSize: () =>
    lastResultCanvas ? { width: lastResultCanvas.width, height: lastResultCanvas.height } : null,
  onChange: (overlays) => {
    textOverlays = overlays;
    syncUnifiedLayersUi();
  },
  onApply: (overlays) => {
    textApplied = true;
    commitTextOverlays(overlays);
  },
  onCancel: () => {
    textOverlays = cloneTextOverlays(textSessionSnapshot);
  },
  onClose: () => {
    // Apply already refreshed the composition; Cancel (and the external close
    // used by crop/resize) must restore the committed layer, not leave the
    // preview on the pre-text base.
    if (!textApplied) {
      photoTextVisible = textVisibleSnapshot;
      if (textBaseCanvas && textBasePreview) {
        textOverlays = cloneTextOverlays(textSessionSnapshot);
        refreshTextComposition();
      }
    }
    textApplied = false;
    textModeOpen = false;
    updatePhotoActionDock();
    syncUnifiedStage();
    updateDownloadUi();
    updateRetouchUi();
    renderPhotoRulers();
  },
});

textButton?.addEventListener('click', () => {
  if (textTool?.isOpen()) textTool.close();
  else openTextTool();
});

// ——— Photo layers + tool sidebar + rulers ———
// (`photoBgVisible` and `photoProductVisible` are declared near the top of the module.)

function syncUnifiedLayersUi(): void {
  const summary = scenePanel.getSummary();
  const layers: Array<{
    name: string;
    visible: boolean;
    enabled: boolean;
    disabled?: boolean;
    button: HTMLButtonElement | null;
    showLabel: string;
    hideLabel: string;
  }> = [
    {
      name: 'text',
      visible: photoTextVisible,
      enabled: textOverlays.length > 0,
      button: photoLayerTextToggleBtn,
      showLabel: 'Show text layer',
      hideLabel: 'Hide text layer',
    },
    {
      name: 'effects',
      visible: summary.effectsVisible,
      enabled: summary.effectsEnabled,
      button: layerEffectsToggleBtn,
      showLabel: 'Show photography effect layer',
      hideLabel: 'Hide photography effect layer',
    },
    {
      name: 'product',
      visible: photoProductVisible,
      enabled: true,
      button: photoLayerProductToggleBtn,
      showLabel: 'Show product',
      hideLabel: 'Hide product',
    },
    {
      name: 'shadow',
      visible: summary.shadowVisible,
      enabled: summary.shadowEnabled,
      button: layerShadowToggleBtn,
      showLabel: 'Show shadow layer',
      hideLabel: 'Hide shadow layer',
    },
    {
      name: 'scene',
      visible: summary.sceneVisible,
      enabled: summary.sceneEnabled,
      button: layerSceneToggleBtn,
      showLabel: 'Show scene layer',
      hideLabel: 'Hide scene layer',
    },
    {
      name: 'background',
      visible: photoBgVisible,
      enabled: true,
      // A composite scene paints its own backdrop; the custom background is
      // then inert, shown with a crossed-out eye instead of a live toggle.
      disabled: summary.sceneEnabled && summary.sceneVisible,
      button: photoLayerBgToggleBtn,
      showLabel: 'Show background',
      hideLabel: 'Hide background',
    },
  ];
  let activeCount = 0;
  let enabledCount = 0;
  for (const layer of layers) {
    const row = photoSidebarEl?.querySelector<HTMLElement>(`.photoLayerRow[data-layer="${layer.name}"]`);
    if (row) {
      row.hidden = !layer.enabled;
      row.dataset.visible = String(layer.visible);
      row.dataset.disabled = String(Boolean(layer.disabled));
    }
    if (!layer.enabled) continue;
    enabledCount += 1;
    if (layer.visible && !layer.disabled) activeCount += 1;
    if (layer.button) {
      layer.button.disabled = Boolean(layer.disabled);
      layer.button.setAttribute('aria-pressed', String(layer.visible));
      const eyeUse = layer.button.querySelector<SVGUseElement>('.photoLayerEye use');
      eyeUse?.setAttribute('href', layer.visible && !layer.disabled ? '#icon-eye' : '#icon-eye-off');
      const label = layer.disabled
        ? 'Background is set by the active scene'
        : layer.visible
          ? layer.hideLabel
          : layer.showLabel;
      layer.button.setAttribute('aria-label', label);
      layer.button.title = label;
    }
  }
  if (sidebarLayersStateEl) sidebarLayersStateEl.textContent = `${activeCount} / ${enabledCount}`;
  if (photoLayerSceneThumbEl && summary.sceneThumbnail) {
    photoLayerSceneThumbEl.src = summary.sceneThumbnail;
  }
  if (sidebarSceneStateEl) {
    sidebarSceneStateEl.textContent = summary.sceneEnabled
      ? summary.sceneVisible
        ? summary.sceneLabel
        : 'Hidden'
      : 'Off';
    sidebarSceneStateEl.dataset.active = String(summary.sceneEnabled && summary.sceneVisible);
  }
  if (sidebarShadowStateEl) {
    sidebarShadowStateEl.textContent = summary.shadowEnabled
      ? summary.shadowVisible
        ? 'On'
        : 'Hidden'
      : 'Off';
    sidebarShadowStateEl.dataset.active = String(summary.shadowEnabled && summary.shadowVisible);
  }
  if (sidebarEffectsStateEl) {
    sidebarEffectsStateEl.textContent = summary.effectsEnabled
      ? summary.effectsVisible
        ? summary.lookLabel
        : 'Hidden'
      : 'Off';
    sidebarEffectsStateEl.dataset.active = String(summary.effectsEnabled && summary.effectsVisible);
  }
  // The custom background button is inert while a scene supplies the backdrop.
  const sceneBackdrop = summary.sceneEnabled && summary.sceneVisible;
  if (bgColorButton) {
    const bgLabel = sceneBackdrop
      ? 'Background is set by the active scene'
      : `Background colour: ${describeChoice(background)}`;
    bgColorButton.disabled = sceneBackdrop;
    bgColorButton.setAttribute('aria-label', bgLabel);
    bgColorButton.title = bgLabel;
    if (sceneBackdrop) colorPicker.close();
  }
}

function applyPhotoLayers(): void {
  if (resultCompareFigure) {
    resultCompareFigure.dataset.bgVisible = String(photoBgVisible);
    resultCompareFigure.dataset.productVisible = String(photoProductVisible);
  }
  outputBox.dataset.bgVisible = String(photoBgVisible);
  outputBox.dataset.productVisible = String(photoProductVisible);
  const bgSwatch = photoSidebarEl?.querySelector<HTMLElement>('.photoLayerSwatchBg');
  if (bgSwatch) {
    const colored = background.kind === 'color' && !isTransparent(background);
    if (colored) {
      bgSwatch.style.background = toRgba(background);
      bgSwatch.style.backgroundImage = 'none';
    } else {
      bgSwatch.style.removeProperty('background');
      bgSwatch.style.removeProperty('background-image');
    }
  }
  syncUnifiedLayersUi();
}

function setPhotoLayer(layer: 'background' | 'product' | 'text', visible: boolean): void {
  if (layer === 'text') {
    if (textModeOpen) return;
    photoTextVisible = visible;
    if (textBaseCanvas && textBasePreview) {
      refreshTextComposition();
      if (lastResultCanvas) {
        storeLibraryResult(lastResultCanvas);
        queuePersistEditedProject(lastResultCanvas);
      }
    } else {
      applyPhotoLayers();
    }
    scheduleEditStateSave();
    return;
  }
  if (layer === 'background') photoBgVisible = visible;
  else photoProductVisible = visible;
  applyPhotoLayers();
  if (scenePanel.isCompositeActive()) scenePanel.refreshProduct(true);
  scheduleEditStateSave();
}

layerEffectsToggleBtn?.addEventListener('click', () => {
  scenePanel.setEffectsVisible(!scenePanel.isEffectsVisible());
});
layerShadowToggleBtn?.addEventListener('click', () => {
  scenePanel.setShadowVisible(!scenePanel.isShadowVisible());
});
layerSceneToggleBtn?.addEventListener('click', () => {
  scenePanel.setSceneVisible(!scenePanel.isSceneVisible());
});
photoLayerBgToggleBtn?.addEventListener('click', () => setPhotoLayer('background', !photoBgVisible));
photoLayerProductToggleBtn?.addEventListener('click', () => setPhotoLayer('product', !photoProductVisible));
photoLayerTextToggleBtn?.addEventListener('click', () => setPhotoLayer('text', !photoTextVisible));
photoLayerTextEditBtn?.addEventListener('click', () => {
  if (textTool?.isOpen()) textTool.close();
  else openTextTool();
});
photoLayerSceneEditBtn?.addEventListener('click', () => {
  if (!sidebarSceneAccEl) return;
  sidebarSceneAccEl.open = true;
  sidebarSceneAccEl.scrollIntoView({ block: 'nearest' });
});

function setPhotoSidebarOpen(open: boolean): void {
  if (photoWorkspaceEl) photoWorkspaceEl.dataset.sidebarOpen = String(open);
  if (photoSidebarEl) photoSidebarEl.dataset.collapsed = String(!open);
  photoSidebarToggleBtn?.setAttribute('aria-pressed', String(open));
  updatePhotoActionDock();
}

/**
 * Picks how the active tool dock shares the workspace with the Editor Tools
 * sidebar. `side` gives it a real column, `replace` hides the sidebar and takes
 * its bottom slot on small screens, and `overlay` covers a right-hand sidebar
 * that cannot be replaced without a layout rewrite.
 */
function actionDockMode(editorSide: 'bottom' | 'right'): 'side' | 'replace' | 'overlay' {
  if (!photoWorkspaceEl) return 'side';
  const phone = window.matchMedia?.('(max-width: 639px)').matches ?? false;
  // Measure the width available to the image before the dock is added. Using
  // the live preview width would oscillate: opening a side dock narrows the
  // preview, which would immediately look "too narrow" and flip to overlay.
  let available = photoWorkspaceEl.getBoundingClientRect().width;
  if (editorSide === 'right' && photoSidebarEl?.dataset.collapsed !== 'true') {
    available -= photoSidebarEl?.getBoundingClientRect().width ?? 0;
  }
  if (!phone && available >= 820) return 'side';
  // The tool can only take the editor-tools slot when they share the bottom
  // edge; a right-hand sidebar can merely be covered.
  return editorSide === 'bottom' ? 'replace' : 'overlay';
}

/**
 * Shows the active tool panel in its own dock beside the image. The dock is
 * perpendicular to the Editor Tools sidebar (right when that sidebar is at the
 * bottom, bottom when it is on the right). On small screens the tool moves into
 * the Editor Tools container, which keeps its title, retitles it to the active
 * tool and hides the editor body. A right-hand sidebar falls back to an overlay.
 */
function updatePhotoActionDock(): void {
  if (!photoActionDockEl || !photoWorkspaceEl) return;
  const open =
    (photoToolPanelEl ? !photoToolPanelEl.hidden : false) ||
    (photoTextPanelEl ? !photoTextPanelEl.hidden : false);
  photoActionDockEl.hidden = !open;
  if (photoSidebarReloadBtn) photoSidebarReloadBtn.hidden = open;
  photoWorkspaceEl.dataset.actionDock = open ? 'open' : 'closed';
  if (!open) {
    delete photoWorkspaceEl.dataset.actionDockMode;
    placePhotoActionDock(null);
    updatePhotoToolState();
    return;
  }
  let editorSide: 'bottom' | 'right' = 'bottom';
  if (
    photoSidebarEl &&
    photoSidebarEl.dataset.collapsed !== 'true' &&
    photoPreviewColEl &&
    photoPreviewColEl.getBoundingClientRect().width > 0
  ) {
    const preview = photoPreviewColEl.getBoundingClientRect();
    const sidebar = photoSidebarEl.getBoundingClientRect();
    if (sidebar.width > 0 && sidebar.top < preview.bottom - 8) editorSide = 'right';
  }
  const mode = actionDockMode(editorSide);
  photoWorkspaceEl.dataset.editorSide = editorSide;
  photoWorkspaceEl.dataset.actionDockMode = mode;
  placePhotoActionDock(mode);
  updatePhotoToolState();
}

/** Name of the tool currently open in the dock, or null when none is. */
function activePhotoToolName(): string | null {
  if (imageEditor.isOpen()) return imageEditor.activeMode() === 'resize' ? 'Resize' : 'Crop';
  if (textTool?.isOpen()) return 'Text';
  return null;
}

/** Keeps the dock in the Editor Tools container in `replace` mode and returns it
 *  to its own slot otherwise, restoring the sidebar title and body. A collapsed
 *  sidebar is shown for the tool and collapsed again on close. */
let photoSidebarCollapsedBeforeTool = false;

function placePhotoActionDock(mode: 'side' | 'replace' | 'overlay' | null): void {
  if (!photoActionDockEl || !photoSidebarEl || !photoSidebarTitleEl) return;
  const inSidebar = photoActionDockEl.parentElement === photoSidebarEl;
  if (mode === 'replace') {
    if (photoSidebarEl.dataset.collapsed === 'true') {
      photoSidebarCollapsedBeforeTool = true;
      photoSidebarEl.dataset.collapsed = 'false';
      if (photoWorkspaceEl) photoWorkspaceEl.dataset.sidebarOpen = 'true';
      photoSidebarToggleBtn?.setAttribute('aria-pressed', 'true');
    }
    if (!inSidebar) photoSidebarEl.appendChild(photoActionDockEl);
    photoSidebarEl.dataset.toolMode = 'replace';
    const name = activePhotoToolName();
    if (name) photoSidebarTitleEl.textContent = name;
    return;
  }
  if (photoSidebarCollapsedBeforeTool) {
    photoSidebarCollapsedBeforeTool = false;
    photoSidebarEl.dataset.collapsed = 'true';
    if (photoWorkspaceEl) photoWorkspaceEl.dataset.sidebarOpen = 'false';
    photoSidebarToggleBtn?.setAttribute('aria-pressed', 'false');
  }
  delete photoSidebarEl.dataset.toolMode;
  photoSidebarTitleEl.textContent = photoSidebarTitleText;
  if (inSidebar && photoActionDockHome) {
    if (photoActionDockNext?.parentElement === photoActionDockHome) {
      photoActionDockHome.insertBefore(photoActionDockEl, photoActionDockNext);
    } else {
      photoActionDockHome.appendChild(photoActionDockEl);
    }
  }
}

/** Closes the open crop/resize/text tool, so the sidebar header can act as the
 *  tool's close button while it hosts the tool. */
function closeActivePhotoTool(): boolean {
  if (imageEditor.isOpen()) {
    imageEditor.close();
    return true;
  }
  if (textTool?.isOpen()) {
    textTool.close();
    return true;
  }
  return false;
}

if (typeof ResizeObserver === 'function' && photoWorkspaceEl) {
  new ResizeObserver(() => updatePhotoActionDock()).observe(photoWorkspaceEl);
}
window.addEventListener('resize', updatePhotoActionDock);

photoSidebarToggleBtn?.addEventListener('click', () => {
  if (photoSidebarEl?.dataset.toolMode === 'replace' && closeActivePhotoTool()) return;
  setPhotoSidebarOpen(photoSidebarEl?.dataset.collapsed === 'true');
});
photoSidebarCloseBtn?.addEventListener('click', () => {
  if (photoSidebarEl?.dataset.toolMode === 'replace' && closeActivePhotoTool()) return;
  setPhotoSidebarOpen(false);
});
photoSidebarReloadBtn?.addEventListener('click', () => {
  scenePanel.reloadAssets();
  log('Scene images reloaded.');
});
setPhotoSidebarOpen(photoEditorMode);
applyPhotoMenuUi();

/** Repaints the left and bottom rulers in product pixels. `width`/`height`
 *  override the stored result so a live resize target shows on the rulers. */
function renderPhotoRulers(width?: number, height?: number): void {
  const stage = resultCompareFigure?.querySelector<HTMLElement>('.compareStage');
  if (!stage || !photoRulerLeftEl || !photoRulerBottomEl) return;
  const rect = stage.getBoundingClientRect();
  const sourceWidth = width ?? lastResultCanvas?.width ?? 0;
  const sourceHeight = height ?? lastResultCanvas?.height ?? 0;
  if (rect.width <= 0 || rect.height <= 0 || sourceWidth <= 0 || sourceHeight <= 0) {
    photoRulerLeftEl.innerHTML = '';
    photoRulerBottomEl.innerHTML = '';
    return;
  }
  const bottomRect = photoRulerBottomEl.getBoundingClientRect();
  const leftRect = photoRulerLeftEl.getBoundingClientRect();
  const xOffset = rect.left - bottomRect.left;
  const yOffset = rect.top - leftRect.top;
  photoRulerBottomEl.innerHTML = rulerTicks(rect.width, sourceWidth)
    .map(
      (tick) =>
        `<span class="photoRulerTick" style="left:${xOffset + tick.position}px"><span>${rulerLabel(tick.value)}</span></span>`,
    )
    .join('');
  photoRulerLeftEl.innerHTML = rulerTicks(rect.height, sourceHeight)
    .map(
      (tick) =>
        `<span class="photoRulerTick" style="top:${yOffset + tick.position}px"><span>${rulerLabel(tick.value)}</span></span>`,
    )
    .join('');
}

window.addEventListener('resize', () => renderPhotoRulers());
if (typeof ResizeObserver === 'function' && outputFrameEl) {
  new ResizeObserver(() => renderPhotoRulers()).observe(outputFrameEl);
}

// One colour button per place that picks a colour. The button's swatch shows the
// current choice (a checkerboard when transparent); the shared popover edits it.
const colorPicker = createColorPicker(document.getElementById('colorPickerPopover')!);

function paintColorSwatch(swatch: HTMLElement | null, choice: BackgroundChoice): void {
  if (!swatch) return;
  swatch.style.setProperty('--swatch', isTransparent(choice) ? 'transparent' : toRgba(choice));
}

function updateBackgroundUi(): void {
  paintColorSwatch(bgColorSwatch, background);
  const label = `Background colour: ${describeChoice(background)}`;
  bgColorButton.setAttribute('aria-label', label);
  bgColorButton.title = label;
  colorPicker.syncFor(bgColorButton, background);
}

// Apply a background choice: repaint the preview + compare, re-encode the export,
// and switch the format to match (transparent → PNG, solid colour → JPG).
function setBackground(choice: BackgroundChoice): void {
  background = choice;
  saveBackground();
  const target = formatForChoice(background);
  if (target !== exportFormat) setExportFormat(target);
  renderResultPreview();
  if (scenePanel.isCompositeActive()) scenePanel.refreshProduct(true);
  socialPanel.refreshSource();
  updateBackgroundUi();
  applyFormatUi();
  // A background change is a result-stage edit: keep the current tab.
  studioView = reduceStudio(studioView, { type: 'show-background' });
  renderStudioView();
  log(`Background: ${describeChoice(background)}`);
}

bgColorButton.addEventListener('click', () => {
  colorPicker.toggle(bgColorButton, background, (choice) => setBackground(choice));
});

// Restore consistency after a reload: an alpha-capable persisted format means
// the cut-out should load transparent, so a persisted opaque colour must not
// flatten it. This is the same rule the format radio applies in-session. An
// explicit ?bg= is the user's ask, so it is left alone.
if (!urlParams.has('bg')) dropOpaqueBackgroundForAlpha(exportFormat);

updateBackgroundUi();

// ——— Manual retouch (Result tab only) ———
// Edits the alpha mask already produced by inference. It never runs the worker,
// never modifies the photo's RGB pixels, and never leaves the device. The
// background & export block is replaced in place by a compact brush panel while
// the session is open; closing it restores the block exactly.

function canvasAlphaFloat(canvas: HTMLCanvasElement): Float32Array {
  const { width, height } = canvas;
  const data = canvas
    .getContext('2d', { willReadFrequently: true })!
    .getImageData(0, 0, width, height).data;
  const out = new Float32Array(width * height);
  for (let i = 0; i < out.length; i++) out[i] = data[i * 4 + 3] / 255;
  return out;
}

function canvasAlphaBytes(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const { width, height } = canvas;
  const data = canvas
    .getContext('2d', { willReadFrequently: true })!
    .getImageData(0, 0, width, height).data;
  const out = new Uint8ClampedArray(width * height);
  for (let i = 0; i < out.length; i++) out[i] = data[i * 4 + 3];
  return out;
}

/** Space the floating toolbar may occupy: the visible editor panel. */
const RETOUCH_PANEL_EDGE = 10;

function retouchPanelBounds(): { left: number; top: number; right: number; bottom: number } | null {
  const host = studioTabBodyEl ?? outputFrameEl;
  if (!host) return null;
  const rect = host.getBoundingClientRect();
  const left = Math.max(rect.left, 0) + RETOUCH_PANEL_EDGE;
  const top = Math.max(rect.top, 0) + RETOUCH_PANEL_EDGE;
  const right = Math.min(rect.right, window.innerWidth) - RETOUCH_PANEL_EDGE;
  const bottom = Math.min(rect.bottom, window.innerHeight) - RETOUCH_PANEL_EDGE;
  return { left, top, right: Math.max(left, right), bottom: Math.max(top, bottom) };
}

function clampRetouchPanelPos(pos: { left: number; top: number }): { left: number; top: number } {
  const bounds = retouchPanelBounds();
  if (!retouchPanelEl || !bounds) return pos;
  // CSS sizes the bar for the breakpoint; only shrink it further when the
  // editor itself is narrower than that.
  retouchPanelEl.style.maxWidth = '';
  let width = retouchPanelEl.offsetWidth;
  let height = retouchPanelEl.offsetHeight;
  const available = bounds.right - bounds.left;
  if (width > available) {
    retouchPanelEl.style.maxWidth = `${Math.round(Math.max(180, available))}px`;
    width = retouchPanelEl.offsetWidth;
    height = retouchPanelEl.offsetHeight;
  }
  return {
    left: Math.min(Math.max(pos.left, bounds.left), Math.max(bounds.left, bounds.right - width)),
    top: Math.min(Math.max(pos.top, bounds.top), Math.max(bounds.top, bounds.bottom - height)),
  };
}

function applyRetouchPanelPos(pos: { left: number; top: number }): void {
  if (!retouchPanelEl) return;
  retouchPanelEl.style.left = `${Math.round(pos.left)}px`;
  retouchPanelEl.style.top = `${Math.round(pos.top)}px`;
}

/**
 * First open: centred over the painted photo, sitting just above its bottom
 * edge. The brush canvas is the photo's on-screen box (the frame around it is
 * taller), so prefer it over the frame.
 */
function defaultRetouchPanelPos(): { left: number; top: number } | null {
  const bounds = retouchPanelBounds();
  if (!retouchPanelEl || !bounds) return null;
  const width = retouchPanelEl.offsetWidth;
  const height = retouchPanelEl.offsetHeight;
  const painted = retouchOverlay?.getBoundingClientRect();
  const frame = painted && painted.width > 0 ? painted : outputFrameEl?.getBoundingClientRect();
  const hasFrame = !!frame && frame.width > 0 && frame.height > 0;
  const centerX = hasFrame ? frame.left + frame.width / 2 : (bounds.left + bounds.right) / 2;
  const bottomY = hasFrame ? frame.bottom : bounds.bottom;
  return clampRetouchPanelPos({
    left: centerX - width / 2,
    top: bottomY - height - RETOUCH_PANEL_EDGE,
  });
}

function positionRetouchPanel(forceDefault = false): void {
  if (!retouchPanelEl || !retouchModeOpen) return;
  const pos =
    forceDefault || !retouchPanelPos
      ? defaultRetouchPanelPos()
      : clampRetouchPanelPos(retouchPanelPos);
  if (!pos) return;
  retouchPanelPos = pos;
  applyRetouchPanelPos(pos);
}

/** The editor can resize (console drag, sidebar, viewport) under the bar. */
function scheduleRetouchPanelClamp(): void {
  if (!retouchModeOpen || retouchClampFrame) return;
  retouchClampFrame = requestAnimationFrame(() => {
    retouchClampFrame = 0;
    if (retouchModeOpen) positionRetouchPanel();
  });
}

function startRetouchDrag(e: PointerEvent): void {
  if (!retouchPanelEl || !retouchModeOpen || e.button !== 0) return;
  const rect = retouchPanelEl.getBoundingClientRect();
  retouchDrag = {
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    left: rect.left,
    top: rect.top,
  };
  retouchPanelEl.classList.add('is-dragging');
  retouchPanelEl.dataset.dragging = 'true';
  (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
}

function moveRetouchDrag(e: PointerEvent): void {
  if (!retouchDrag || e.pointerId !== retouchDrag.pointerId) return;
  retouchPanelPos = clampRetouchPanelPos({
    left: retouchDrag.left + (e.clientX - retouchDrag.startX),
    top: retouchDrag.top + (e.clientY - retouchDrag.startY),
  });
  applyRetouchPanelPos(retouchPanelPos);
  e.preventDefault();
}

function endRetouchDrag(e: PointerEvent): void {
  if (!retouchDrag || e.pointerId !== retouchDrag.pointerId) return;
  retouchDrag = null;
  retouchPanelEl?.classList.remove('is-dragging');
  if (retouchPanelEl) delete retouchPanelEl.dataset.dragging;
}

function nudgeRetouchPanel(dx: number, dy: number): void {
  if (!retouchPanelEl) return;
  const base = retouchPanelPos ?? defaultRetouchPanelPos();
  if (!base) return;
  retouchPanelPos = clampRetouchPanelPos({ left: base.left + dx, top: base.top + dy });
  applyRetouchPanelPos(retouchPanelPos);
}

function onRetouchGripKeydown(e: KeyboardEvent): void {
  const step = e.shiftKey ? 48 : 12;
  const moves: Record<string, [number, number]> = {
    ArrowLeft: [-step, 0],
    ArrowRight: [step, 0],
    ArrowUp: [0, -step],
    ArrowDown: [0, step],
  };
  const move = moves[e.key];
  if (!move) return;
  e.preventDefault();
  nudgeRetouchPanel(move[0], move[1]);
}

function updateRetouchHistoryUi(): void {
  if (retouchUndoBtn) {
    retouchUndoBtn.disabled = !retouchSession || !canUndoRetouch(retouchSession.history);
  }
  if (retouchRedoBtn) {
    retouchRedoBtn.disabled = !retouchSession || !canRedoRetouch(retouchSession.history);
  }
}

/** Shows the edit icon only on the Result tab, and the panel only while open. */
function updateRetouchUi(): void {
  // The interim Stage-1 preview is replaced by the refined final moments later;
  // editing it would leave the session on a stale base, so wait for the settle.
  const canEdit =
    studioView.tab === 'step' && studioView.hasResult && !studioView.refining && !!lastResultAlpha;
  // Both toggles stay visible for every result so the row never shifts and the
  // active tool can be closed by pressing it again. They are disabled, never
  // hidden, while refinement runs or the brush canvas covers the stage.
  if (resultEditToggleBtn) {
    resultEditToggleBtn.hidden = !(studioView.tab === 'step' && studioView.hasResult && resultCompareFigure);
    resultEditToggleBtn.disabled = !canEdit;
  }
  if (retouchPanelEl) retouchPanelEl.hidden = !retouchModeOpen;
  if (resultCompareToggleBtn) {
    // Compare is usable as soon as a result exists (even while refinement is
    // still settling); only the brush canvas, which covers the stage, disables it.
    resultCompareToggleBtn.hidden = !(studioView.tab === 'step' && studioView.hasResult && resultCompareFigure);
    resultCompareToggleBtn.disabled = retouchModeOpen;
  }
  updateRetouchHistoryUi();
  updatePhotoToolState();
}

function setRetouchMode(open: boolean): void {
  retouchModeOpen = open;
  if (!open) {
    retouchOverlay?.remove();
    retouchOverlay = null;
    resultCompareFigure?.classList.remove('retouchOn');
    setBrushPopoverOpen(false);
  }
  syncUnifiedStage();
  updateDownloadUi();
  updateRetouchUi();
  if (open) positionRetouchPanel();
}

/** Drops the session without a log; used when a new photo replaces the result. */
function discardRetouchSession(): void {
  retouchSession = null;
  retouchModeOpen = false;
  retouchOverlay?.remove();
  retouchOverlay = null;
  resultCompareFigure?.classList.remove('retouchOn');
  setBrushPopoverOpen(false);
  if (retouchPanelEl) retouchPanelEl.hidden = true;
}

function cancelRetouchMode(silent = false): void {
  if (!retouchSession) {
    setRetouchMode(false);
    return;
  }
  retouchSession = null;
  setRetouchMode(false);
  if (!silent) log('Retouch cancelled — the cut-out is unchanged.');
}

function applyRetouchControls(): void {
  const s = retouchSession;
  if (!s) return;
  for (const tool of ['restore', 'erase'] as const) {
    retouchToolButtons[tool]?.setAttribute('aria-pressed', String(s.tool === tool));
  }
  if (retouchSizeInput) retouchSizeInput.value = String(Math.round(s.size));
  if (retouchSizeValueEl) retouchSizeValueEl.textContent = `${Math.round(s.size)}px`;
  if (retouchFeatherInput) retouchFeatherInput.value = String(Math.round(s.feather * 100));
  if (retouchFeatherValueEl) {
    retouchFeatherValueEl.textContent = `${Math.round(s.feather * 100)}%`;
  }
  if (retouchAutoCleanupBtn) {
    retouchAutoCleanupBtn.disabled = false;
    retouchAutoCleanupBtn.classList.remove('is-busy');
    retouchAutoCleanupBtn.title = 'Auto color contour cleanup';
  }
  updateRetouchHistoryUi();
}

function setRetouchBusy(busy: boolean): void {
  if (retouchSaveBtn) {
    retouchSaveBtn.disabled = busy;
    retouchSaveBtn.classList.toggle('is-busy', busy);
    retouchSaveBtn.title = busy ? 'Saving…' : 'Save';
  }
  if (retouchCancelBtn) retouchCancelBtn.disabled = busy;
  if (retouchAutoCleanupBtn) retouchAutoCleanupBtn.disabled = busy;
  if (busy) {
    if (retouchUndoBtn) retouchUndoBtn.disabled = true;
    if (retouchRedoBtn) retouchRedoBtn.disabled = true;
  } else {
    updateRetouchHistoryUi();
  }
}

function retouchPointerPoint(
  e: PointerEvent,
  canvas: HTMLCanvasElement,
): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) * (canvas.width / Math.max(1, rect.width)),
    y: (e.clientY - rect.top) * (canvas.height / Math.max(1, rect.height)),
  };
}

function onRetouchPointerDown(e: PointerEvent): void {
  const s = retouchSession;
  if (!s || !retouchOverlay) return;
  e.preventDefault();
  // Synthetic pointer events (tests) have no active pointer to capture.
  try {
    retouchOverlay.setPointerCapture(e.pointerId);
  } catch {
    /* no active pointer */
  }
  s.drawing = {
    tool: s.tool,
    points: [retouchPointerPoint(e, retouchOverlay)],
    size: s.size,
    feather: s.feather,
  };
  renderRetouchPreview();
}

function onRetouchPointerMove(e: PointerEvent): void {
  const s = retouchSession;
  if (!s || !s.drawing || !retouchOverlay) return;
  // A release that never reached the canvas (lost capture, focus change) would
  // otherwise leave the stroke live and paint on every later hover.
  if (e.pointerType !== 'touch' && e.buttons === 0) {
    onRetouchPointerUp(e);
    return;
  }
  const p = retouchPointerPoint(e, retouchOverlay);
  const points = s.drawing.points;
  const last = points[points.length - 1];
  if (Math.hypot(p.x - last.x, p.y - last.y) < 1.5) return;
  points.push(p);
  renderRetouchPreview();
}

function onRetouchPointerUp(e: PointerEvent): void {
  const s = retouchSession;
  if (!s || !s.drawing) return;
  const stroke = s.drawing;
  s.drawing = null;
  try {
    retouchOverlay?.releasePointerCapture(e.pointerId);
  } catch {
    /* no capture */
  }
  s.history = pushRetouchAction(s.history, { kind: 'stroke', stroke });
  renderRetouchPreview();
  updateRetouchHistoryUi();
}

/** Paints the current working alpha over the stage's checkerboard. */
function paintRetouchOverlay(s: RetouchSession, alpha: Float32Array): void {
  const canvas = retouchOverlay;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const out = ctx.createImageData(s.previewWidth, s.previewHeight);
  const rgb = s.previewImage.data;
  for (let i = 0; i < alpha.length; i++) {
    const o = i * 4;
    out.data[o] = rgb[o];
    out.data[o + 1] = rgb[o + 1];
    out.data[o + 2] = rgb[o + 2];
    const a = alpha[i];
    out.data[o + 3] = Math.round((a < 0 ? 0 : a > 1 ? 1 : a) * 255);
  }
  ctx.putImageData(out, 0, 0);
}

function renderRetouchPreview(): void {
  const s = retouchSession;
  if (!s) return;
  const base =
    historyHasCleanup(s.history) && s.previewCleanupAlpha
      ? s.previewCleanupAlpha
      : s.previewBaseAlpha;
  const committed = historyStrokes(s.history);
  const strokes = s.drawing ? [...committed, s.drawing] : committed;
  const alpha = replayBrushStrokes(
    base,
    s.previewWidth,
    s.previewHeight,
    strokes,
    s.previewWidth,
    s.previewHeight,
  );
  paintRetouchOverlay(s, alpha);
}

function buildRetouchOverlay(s: RetouchSession): void {
  retouchOverlay?.remove();
  const stage = resultCompareFigure?.querySelector<HTMLElement>('.compareStage');
  if (!stage) return;
  const canvas = document.createElement('canvas');
  canvas.id = 'retouchCanvas';
  canvas.className = 'retouchCanvas';
  canvas.width = s.previewWidth;
  canvas.height = s.previewHeight;
  canvas.setAttribute('aria-label', 'Retouch canvas: paint to restore or erase the cut-out');
  stage.appendChild(canvas);
  retouchOverlay = canvas;
  resultCompareFigure?.classList.add('retouchOn');
  canvas.addEventListener('pointerdown', onRetouchPointerDown);
  canvas.addEventListener('pointermove', onRetouchPointerMove);
  canvas.addEventListener('pointerup', onRetouchPointerUp);
  canvas.addEventListener('pointercancel', onRetouchPointerUp);
  canvas.addEventListener('lostpointercapture', onRetouchPointerUp);
}

function enterRetouchMode(): void {
  if (retouchModeOpen) return;
  if (studioView.tab !== 'step' || !studioView.hasResult || studioView.refining) return;
  if (!lastResultAlpha || !lastPreviewCanvas || !lastResultCanvas) return;
  closeOtherActionTools('retouch');
  setResultCompare(false);
  // The retouch session must use the same cropped cut-out as the result view.
  // `lastResultImageData` is the uncropped source; using it would shift the
  // product against the cropped mask and expose the original background.
  const fullCtx = lastResultCanvas.getContext('2d');
  const previewCtx = lastPreviewCanvas.getContext('2d');
  if (!fullCtx || !previewCtx) return;
  const fullImage = fullCtx.getImageData(0, 0, lastResultCanvas.width, lastResultCanvas.height);
  const previewImage = previewCtx.getImageData(0, 0, lastPreviewCanvas.width, lastPreviewCanvas.height);
  // Make sure the compare figure exists before we attach the overlay to it.
  renderResultPreview();
  // The retouch overlay paints the ≤450 px preview canvas, so its working
  // resolution must match `lastPreviewCanvas` — not the full-resolution result.
  // A mismatch makes `replayBrushStrokes` reject the base alpha and the stroke
  // never reaches the canvas.
  const previewWidth = lastPreviewCanvas.width;
  const previewHeight = lastPreviewCanvas.height;
  const session: RetouchSession = {
    fullImage,
    fullWidth: fullImage.width,
    fullHeight: fullImage.height,
    fullBaseAlpha: bytesToAlpha(alphaBytesFromCanvas(lastResultCanvas)),
    previewImage,
    previewWidth,
    previewHeight,
    previewBaseAlpha: canvasAlphaFloat(lastPreviewCanvas),
    previewCleanupAlpha: null,
    history: initialRetouchHistory(),
    tool: 'restore',
    size: RETOUCH_DEFAULT_SIZE,
    feather: RETOUCH_DEFAULT_FEATHER / 100,
    drawing: null,
    saving: false,
  };
  retouchSession = session;
  applyRetouchControls();
  buildRetouchOverlay(session);
  setRetouchMode(true);
  renderRetouchPreview();
  log('Retouch: paint to restore or erase the mask, then Save or Cancel.');
}

async function runRetouchCleanup(): Promise<void> {
  const s = retouchSession;
  if (!s || s.saving) return;
  if (retouchAutoCleanupBtn) {
    retouchAutoCleanupBtn.disabled = true;
    retouchAutoCleanupBtn.classList.add('is-busy');
    retouchAutoCleanupBtn.title = 'Cleaning…';
  }
  try {
    const cleaned = await autoContourCleanup(s.previewImage, s.previewBaseAlpha);
    if (retouchSession !== s) return;
    s.previewCleanupAlpha = cleaned;
    if (!historyHasCleanup(s.history)) {
      s.history = pushRetouchAction(s.history, { kind: 'cleanup' });
    }
    renderRetouchPreview();
    updateRetouchHistoryUi();
    log('Retouch: automatic colour contour cleanup applied.');
  } catch (e) {
    if (retouchSession === s) {
      log(
        `WARNING: contour cleanup failed (${e instanceof Error ? e.message : String(e)}).`,
      );
    }
  } finally {
    if (retouchSession === s && retouchAutoCleanupBtn) {
      retouchAutoCleanupBtn.disabled = false;
      retouchAutoCleanupBtn.classList.remove('is-busy');
      retouchAutoCleanupBtn.title = 'Auto color contour cleanup';
    }
  }
}

async function saveRetouch(): Promise<void> {
  const s = retouchSession;
  if (!s || s.saving) return;
  const jobId = activeJobId;
  s.saving = true;
  setRetouchBusy(true);
  try {
    let base = s.fullBaseAlpha;
    const cleanupApplied = historyHasCleanup(s.history);
    if (cleanupApplied) {
      base = await autoContourCleanup(s.fullImage, s.fullBaseAlpha);
    }
    // A new upload/re-process while the cleanup ran discards the session.
    if (retouchSession !== s || jobId !== activeJobId) return;
    const strokes = historyStrokes(s.history);
    const alpha = replayBrushStrokes(
      base,
      s.fullWidth,
      s.fullHeight,
      strokes,
      s.previewWidth,
      s.previewHeight,
    );
    const bytes = alphaToBytes(alpha);
    const { canvas, preview } = await composeResult(s.fullImage, bytes);
    if (retouchSession !== s || jobId !== activeJobId) return;

    lastResultCanvas = canvas;
    productOffset = { x: 0, y: 0 };
    lastPreviewCanvas = preview;
    lastResultAlpha = bytes;
    resultRevision += 1;
    // Retouch regenerates the pixels from the original image data, so the text
    // layer is re-drawn on top and rebased on the retouched result.
    if (textOverlays.length > 0) {
      textBaseCanvas = cloneCanvas(canvas);
      textBasePreview = cloneCanvas(preview);
      if (photoTextVisible) {
        drawTextOverlays(canvas.getContext('2d')!, textOverlays, canvas.width, canvas.height);
        drawTextOverlays(preview.getContext('2d')!, textOverlays, preview.width, preview.height);
      }
    } else {
      textBaseCanvas = null;
      textBasePreview = null;
    }
    scenePanel.refreshProduct(true);
    outputSection.hidden = false;
    renderResultPreview();
    applyFormatUi();
    updateDownloadUi();
    updateReprocessButton();
    queuePersistEditedProject(canvas);
    recordPhotoHistory('Retouch');
    log(
      `Manual retouch saved: ${strokes.length} stroke${strokes.length === 1 ? '' : 's'}, ` +
        `cleanup ${cleanupApplied ? 'applied' : 'not applied'}.`,
    );
  } catch (e) {
    if (retouchSession === s) {
      log(
        `WARNING: could not save the retouch (${e instanceof Error ? e.message : String(e)}).`,
      );
      return;
    }
  } finally {
    s.saving = false;
    if (retouchSession === s) setRetouchBusy(false);
  }
  retouchSession = null;
  setRetouchMode(false);
}

resultEditToggleBtn?.addEventListener('click', () => {
  if (retouchModeOpen) cancelRetouchMode();
  else enterRetouchMode();
});
retouchCancelBtn?.addEventListener('click', () => cancelRetouchMode());
retouchSaveBtn?.addEventListener('click', () => void saveRetouch());

// Drag the brush toolbar by its grip (or the toolbar's empty space), nudge it
// with the arrow keys, and reset it with a double-click.
retouchGripBtn?.addEventListener('pointerdown', startRetouchDrag);
retouchGripBtn?.addEventListener('dblclick', () => positionRetouchPanel(true));
retouchGripBtn?.addEventListener('keydown', onRetouchGripKeydown);
retouchToolbarEl?.addEventListener('pointerdown', (e) => {
  if ((e.target as Element).closest('button, input, label, select, textarea, .retouchPopover')) {
    return;
  }
  startRetouchDrag(e);
});
window.addEventListener('pointermove', moveRetouchDrag);
window.addEventListener('pointerup', endRetouchDrag);
window.addEventListener('pointercancel', endRetouchDrag);
window.addEventListener('resize', scheduleRetouchPanelClamp);
window.addEventListener('scroll', scheduleRetouchPanelClamp, true);
if (typeof ResizeObserver === 'function' && studioTabBodyEl) {
  new ResizeObserver(scheduleRetouchPanelClamp).observe(studioTabBodyEl);
}
retouchAutoCleanupBtn?.addEventListener('click', () => void runRetouchCleanup());
retouchUndoBtn?.addEventListener('click', () => {
  const s = retouchSession;
  if (!s) return;
  s.history = undoRetouchAction(s.history);
  renderRetouchPreview();
  updateRetouchHistoryUi();
});
retouchRedoBtn?.addEventListener('click', () => {
  const s = retouchSession;
  if (!s) return;
  s.history = redoRetouchAction(s.history);
  renderRetouchPreview();
  updateRetouchHistoryUi();
});
for (const tool of ['restore', 'erase'] as const) {
  retouchToolButtons[tool]?.addEventListener('click', () => {
    const s = retouchSession;
    if (!s) return;
    s.tool = tool;
    applyRetouchControls();
  });
}
retouchSizeInput?.addEventListener('input', () => {
  const s = retouchSession;
  if (!s) return;
  s.size = Math.max(2, Number(retouchSizeInput.value));
  if (retouchSizeValueEl) retouchSizeValueEl.textContent = `${Math.round(s.size)}px`;
});
retouchFeatherInput?.addEventListener('input', () => {
  const s = retouchSession;
  if (!s) return;
  const percent = Math.max(0, Math.min(100, Number(retouchFeatherInput.value)));
  s.feather = percent / 100;
  if (retouchFeatherValueEl) retouchFeatherValueEl.textContent = `${Math.round(percent)}%`;
});

function log(msg: string): void {
  // The log is rendered in the user-facing Console, so scrub internal commands
  // and private URLs before they reach the DOM (see studio-view.ts).
  appendConsoleLine(msg);
}

// ——— Console: flat terminal output ———
// (`CONSOLE_PROMPT` is declared near the top of the module.)

function appendConsoleLine(line: string): void {
  const classified = classifyLogLine(scrubConsoleLine(line));
  const row = document.createElement('div');
  row.className = classified.level === 'info' ? 'consoleLine' : `consoleLine ${classified.level}`;
  const prompt = document.createElement('span');
  prompt.className = 'consoleLinePrompt';
  prompt.setAttribute('aria-hidden', 'true');
  prompt.textContent = CONSOLE_PROMPT;
  const text = document.createElement('span');
  text.className = 'consoleLineText';
  text.textContent = classified.text;
  row.append(prompt, text);
  consoleOutputEl.appendChild(row);
  scrollConsoleToBottom();
  noteConsoleAlert(classified.level);
}

// The top-bar glyph carries the worst unseen severity while the console is
// closed, so a warning or error is visible without opening the terminal.
let consoleAlert: 'warn' | 'error' | null = null;

function noteConsoleAlert(level: 'info' | 'warn' | 'error'): void {
  if (level === 'info' || studioGridEl.dataset.console === 'shown') return;
  if (level === 'error' || consoleAlert === null) consoleAlert = level;
  consoleToggleBtn.dataset.alert = consoleAlert;
}

function clearConsoleAlert(): void {
  consoleAlert = null;
  delete consoleToggleBtn.dataset.alert;
}

// A terminal shows its newest line, so every print pins the view to the bottom.
function scrollConsoleToBottom(): void {
  consoleScrollEl.scrollTop = consoleScrollEl.scrollHeight;
}

// Build the copyable diagnostic report and copy it to the clipboard. This is
// the one-tap capture a real-device tester uses when a cut-out looks wrong: it
// carries the actual GPU adapter facts, the execution path (adapter detected vs
// session built vs inference actually run), the model, the timings AND the raw
// mask's min/mean/max and tail fractions, so a "washed-out / ghost" result is
// diagnosable without a debug build. Nothing here leaves the device.
function diagnosticReport() {
  const model = selectedModel;
  const adapter = lastAdapterDetails;
  // The adapter the provider gate enumerated (independent of which provider ran).
  const adapterDetected = gpuState?.adapterPresent === true;
  const adapterUsable = gpuState?.available === true;
  return buildDiagnosticReport({
    userAgent: navigator.userAgent,
    platform: navigator.platform ?? null,
    hardwareConcurrency: navigator.hardwareConcurrency ?? null,
    deviceMemoryGb:
      typeof (navigator as Navigator & { deviceMemory?: number }).deviceMemory === 'number'
        ? ((navigator as Navigator & { deviceMemory?: number }).deviceMemory as number)
        : null,
    crossOriginIsolated: window.crossOriginIsolated === true,
    webgpuAvailable: gpuState?.adapterPresent === true,
    webgpuRuntimeBundle: runtimeHasWebGpuBundle,
    webgpuSessionInitialized,
    inferenceRan,
    selectedProvider,
    actualProvider,
    fallbackReason,
    adapterDetected,
    adapterUsable,
    adapter: adapter
      ? {
          vendor: adapter.vendor,
          architecture: adapter.architecture,
          device: adapter.device,
          description: adapter.description,
          features: adapter.features,
          maxStorageBufferBindingSize: adapter.maxStorageBufferBindingSize,
          maxBufferSize: adapter.maxBufferSize,
        }
      : null,
    model: {
      id: model?.id ?? null,
      filename: model?.file?.split('/').pop() ?? null,
      revision: model?.sha256 ?? null,
      inputSize: model?.inputSize ?? null,
      imageWidth: currentImageData?.width ?? null,
      imageHeight: currentImageData?.height ?? null,
    },
    inference: {
      downloadMs,
      sessionInitMs,
      coldMs: timings.length ? timings[0] : null,
      warmMs: timings.length > 1 ? timings.slice(1) : [],
      averageMs: timings.length ? timings.reduce((a, b) => a + b, 0) / timings.length : null,
      postprocessingMs,
    },
    rawMask: lastRawMaskStats ?? emptyRawMaskStats(),
    postprocessing: {
      maskRecoveryTriggered,
      refinementEnabled: refineConfig.enabled,
      refinementSucceeded,
    },
    errors: diagnosticErrors,
  });
}

function diagnosticReportText(): string {
  return formatDiagnosticReport(diagnosticReport());
}

// Records a processing error so a report taken after a failure still carries it
// (bounded, and deduplicated so a retry storm does not fill the report).
function recordDiagnosticError(message: string): void {
  const line = message.split('\n')[0].trim();
  if (!line || diagnosticErrors.includes(line)) return;
  diagnosticErrors.push(line);
  if (diagnosticErrors.length > 8) diagnosticErrors.shift();
}

// Copies text to the clipboard, falling back to a hidden textarea + execCommand
// for browsers without the async Clipboard API (or when it is denied). Returns
// whether the copy succeeded; never throws.
async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path below.
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

async function copyReport(): Promise<void> {
  const text = diagnosticReportText();
  // Always log it so the report is visible (and selectable) even when the
  // clipboard API is unavailable or denied.
  log(text.replace(/\n/g, ' | '));
  const copied = await copyToClipboard(text);
  showToast(copied ? 'Diagnostic report copied to the clipboard.' : 'Diagnostic report written to the Console log.', {
    kind: 'info',
    title: 'Diagnostic report',
  });
}

deviceReportBtn.addEventListener('click', () => void copyReport());

// The Zero-Upload statement is hidden behind a clickable shield icon.
privacyToggle.addEventListener('click', () => {
  const show = privacyStatement.hidden;
  privacyStatement.hidden = !show;
  privacyToggle.setAttribute('aria-expanded', String(show));
  privacyToggle.setAttribute('aria-label', show ? 'Hide privacy statement' : 'Show privacy statement');
});

// The live status is the terminal's last line — a pinned footer row that stays
// visible while the scroll area above it scrolls. Every stage, progress reading,
// and error is written here, so the current step (e.g. download progress) is
// always the newest visible line without a separate status bar in the head.
function setConsoleStatus(text: string, working: boolean): void {
  processingLabel.textContent = text;
  processingLabel.classList.toggle('working', working);
  processingLabel.classList.remove('is-error');
}

/** The console glyphs sweep a light while a model load or run is active. */
function updateConsoleBusy(): void {
  const busy = String(modelLoadInFlight || studioView.running);
  consoleCardEl.dataset.busy = busy;
  studioEl.dataset.busy = busy;
}

function setStage(s: string): void {
  // A stage line shows the animated "working" treatment while a model load or a
  // run is in flight, so the ticker that keeps the elapsed time climbing does not
  // have to manage that class itself.
  setConsoleStatus(s, modelLoadInFlight || studioView.running);
}

interface ErrorDisplayOptions {
  /** False keeps the error on the stage line/log only (no floating toast). */
  notify?: boolean;
  /** False keeps the recovery panel hidden (e.g. an offline launch). */
  recovery?: boolean;
}

function showError(msg: string, options: ErrorDisplayOptions = {}): void {
  log(`ERROR: ${msg}`);
  // Keep the error for the diagnostic report so a copy taken after a failure
  // still carries the failure context.
  recordDiagnosticError(msg);
  processingLabel.textContent = `Error: ${msg}`;
  processingLabel.classList.remove('working');
  processingLabel.classList.add('is-error');
  // A launch-time failure (offline, missing manifest) must not throw a toast at
  // the user before they have done anything. It is deferred and shown when they
  // next act, or silently dropped once the connection resolves it.
  if (options.notify === false) return;
  showToast(msg.split('\n')[0], { kind: 'error', title: 'Something went wrong' });
}

function error(msg: string, kind: ErrorKind = 'generic', options: ErrorDisplayOptions = {}): void {
  const described = describeError(msg);
  showError(described, options);
  // A failure only counts against a run that actually started; the client
  // ignores it otherwise, so an upload rejection (no run) never skews the rate.
  trackProcessingFailed(analyticsFailureReason(kind));
  if (options.recovery === false) {
    hideRecovery();
    return;
  }
  if (kind === 'upload') {
    // A rejected file is a normal input mistake, not a broken app: explain it on
    // the stage line and let the user pick another photo. No recovery panel.
    hideRecovery();
    return;
  }
  showRecovery(kind, described);
}

// An error the app knows about but has not shown yet because the user has not
// acted. Offline launches fill this instead of popping a toast/recovery panel.
let deferredNotice: { message: string; kind: ErrorKind } | null = null;

function deferNotice(message: string, kind: ErrorKind = 'download'): void {
  deferredNotice = { message, kind };
}

function flushDeferredNotice(): void {
  const notice = deferredNotice;
  if (!notice) return;
  deferredNotice = null;
  // A boot-time manifest miss is not a dead end: retry/online handling recovers
  // it. Show a quiet notice on the first user action, never the reload panel.
  showToast(notice.message.split('\n')[0], { kind: 'warn', title: 'Model unavailable' });
}

function clearDeferredNotice(): void {
  deferredNotice = null;
}

/** Coarse, non-identifying reason code for a failed run. */
function analyticsFailureReason(kind: ErrorKind): FailureReason {
  switch (kind) {
    case 'upload':
      return 'upload_rejected';
    case 'download':
      return 'model_download';
    case 'memory':
      return 'out_of_memory';
    case 'worker':
      return 'worker_error';
    default:
      return 'processing_error';
  }
}

// ——— Error recovery ———
// Every failure surfaces the concrete next step instead of a dead end. `kind`
// picks the guidance; the panel always offers a reliable escape (reload).
type ErrorKind = 'upload' | 'download' | 'memory' | 'worker' | 'generic';

function retryModelOrRun(): void {
  hideRecovery();
  if (!modelReady) void ensureModelLoaded();
  else if (currentImageData) void runSmoke();
}

function showRecovery(kind: ErrorKind, message: string): void {
  recoveryEl.innerHTML = '';
  const guidance = document.createElement('p');
  const actions = document.createElement('div');
  actions.className = 'actions';

  let text: string;
  let primaryLabel = 'Try again';
  let primaryRun: () => void = retryModelOrRun;

  switch (kind) {
    case 'download':
      text =
        'The model download did not finish. Check your connection and try again — ' +
        'the model is kept on this device once it succeeds.';
      primaryLabel = 'Retry download';
      primaryRun = () => {
        hideRecovery();
        void ensureModelLoaded();
      };
      break;
    case 'memory':
      text =
        'This device ran out of memory. Close other tabs or apps to free memory, then ' +
        'try again. A smaller photo also needs less memory.';
      primaryLabel = 'Try again';
      primaryRun = () => {
        hideRecovery();
        if (!modelReady) void ensureModelLoaded();
        else if (currentImageData) void runSmoke();
      };
      break;
    case 'worker':
      text =
        'The background-removal engine could not start. Reload the page; if it keeps ' +
        'failing, use Copy report in the Console for the exact error.';
      primaryLabel = 'Reload page';
      primaryRun = () => location.reload();
      break;
    default:
      text = 'Something went wrong. Try again, or reload the page.';
  }

  guidance.textContent = text;
  recoveryEl.appendChild(guidance);

  const detail = document.createElement('p');
  detail.className = 'hint';
  detail.textContent = scrubConsoleLine(message);
  recoveryEl.appendChild(detail);

  const primary = document.createElement('button');
  primary.className = 'primary';
  primary.textContent = primaryLabel;
  primary.addEventListener('click', primaryRun);
  actions.appendChild(primary);

  if (kind !== 'worker') {
    const reload = document.createElement('button');
    reload.className = 'secondary';
    reload.textContent = 'Reload page';
    reload.addEventListener('click', () => location.reload());
    actions.appendChild(reload);
  }
  if (kind === 'upload' || kind === 'generic' || kind === 'memory') {
    const pick = document.createElement('button');
    pick.className = 'secondary';
    pick.textContent = 'Choose another photo';
    pick.addEventListener('click', () => chooseFile());
    actions.appendChild(pick);
  }

  recoveryEl.appendChild(actions);
  recoveryEl.hidden = false;
}

function hideRecovery(): void {
  recoveryEl.hidden = true;
  recoveryEl.innerHTML = '';
}

// ——— Processing panel ———
// The live status label for the current process, plus the model identity and the
// raw log, so the phases are distinguishable at a glance.

const OOM_PATTERN = /bad_alloc|out of memory|outofmemory|allocation failed|allocation error/i;
const DOWNLOAD_PATTERN =
  /fetch|network|failed to load|download|load failed|404|403|timeout|timed out|abort|sha|checksum|integrity|offline/i;

// Maps a raw error message to the recovery guidance to show. The worker tags a
// set-model failure as fatal, but not why; the message is the only signal.
function classifyError(msg: string): ErrorKind {
  if (OOM_PATTERN.test(msg)) return 'memory';
  if (DOWNLOAD_PATTERN.test(msg)) return 'download';
  return 'generic';
}

const MEMORY_NOTE =
  `BiRefNet_lite at its fixed ${MODEL_SIZE}x${MODEL_SIZE} input needs ~1 GB of transient ` +
  'memory for its intermediate tensors.';

// ORT surfaces provider-level allocation failures as bare C++ messages such as
// "failed to call OrtRun(). ... std::bad_alloc". Give the user the actual next
// step, which depends on which provider just failed: on CPU there is nothing
// left to fall back to.
function describeError(msg: string): string {
  if (!OOM_PATTERN.test(msg)) return msg;
  if (window.smokeProvider === 'wasm') {
    return (
      `${msg}\n` +
      `The CPU (WASM) backend could not allocate this model. ${MEMORY_NOTE} ` +
      'That exceeds what the browser\'s WASM heap can allocate, and there is no ' +
      'further fallback from CPU. Retry without ?provider=wasm, or close other tabs ' +
      'to free memory.'
    );
  }
  return (
    `${msg}\n` +
    `The browser ran out of memory while allocating this model. ${MEMORY_NOTE} ` +
    'Close other tabs/apps and retry. The GPU could not fit it and the CPU ' +
    'fallback failed as well, so this device cannot run this model.'
  );
}

function showInputImage(img: HTMLImageElement): void {
  // The chosen photo is shown on the input tab so the user can see what they
  // picked; the drop zone stays below it as the "choose another photo" target.
  // The object URL keeps the decoded image available for inference too.
  inputPreviewImg.src = img.src;
  inputPreviewEl.hidden = false;
  stepInputEl.classList.add('has-preview');
}

// Restart the Photo view's fade whenever a Bulk card hands its image back.
function replayStepFade(): void {
  const view = !stepInputEl.hidden
    ? stepInputEl
    : !stepProcessingEl.hidden
      ? stepProcessingEl
      : stepResultEl;
  view.classList.remove('stepFadeIn');
  void view.offsetWidth;
  view.classList.add('stepFadeIn');
}


function formatDims(w: number, h: number): string {
  return `${w}×${h}`;
}



function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode image'));
    img.src = src;
  });
}

function canvasFromImage(img: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext('2d', { willReadFrequently: true })!.drawImage(img, 0, 0);
  return canvas;
}

function previewFromCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const { width, height } = previewSize(source.width, source.height);
  if (width === source.width && height === source.height) return source;
  const preview = document.createElement('canvas');
  preview.width = width;
  preview.height = height;
  const ctx = preview.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
  return preview;
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

/**
 * IndexedDB writes a File through its backing store. A mobile picker can
 * invalidate that handle before the write, which surfaces as
 * "Failed to write blobs (InvalidBlob)". Snapshot the bytes into a constructed
 * Blob first; if the handle is already gone, re-encode the decoded pixels.
 */
async function durableSourceBlob(
  blob: Blob,
  fallbackCanvas?: HTMLCanvasElement | null,
): Promise<Blob> {
  if (!(blob instanceof File)) return blob;
  try {
    return new Blob([await blob.arrayBuffer()], { type: blob.type || 'image/png' });
  } catch {
    if (fallbackCanvas) {
      const reencoded = await canvasToPngBlob(fallbackCanvas);
      if (reencoded) return reencoded;
    }
    return blob;
  }
}



// ——— Session library (render + entry points) ———
// `applySession` runs a reducer event, revokes the URLs it reports as dropped,
// and repaints the grid. A blob is kept per entry so an entry can be re-opened
// (the current photo's object URL is revoked when the next one is chosen).
function applySession(ev: Parameters<typeof reduceSession>[1]): void {
  const { state, revoked } = reduceSession(session, ev);
  session = state;
  for (const url of revoked) URL.revokeObjectURL(url);
  if (ev.type === 'remove') {
    libraryBlobs.delete(ev.id);
    libraryResultBlobs.delete(ev.id);
    const projectId = libraryProjectIds.get(ev.id);
    libraryProjectIds.delete(ev.id);
    if (projectId && workspacePersistenceEnabled()) {
      void deleteProject(projectId).catch(() => {});
      if (projectId === activeProjectId) setActiveProjectId(null);
    }
  }
  // Eviction drops entries without naming them; reconcile the blob maps.
  const live = new Set(session.entries.map((e) => e.id));
  for (const id of [...libraryBlobs.keys()]) if (!live.has(id)) libraryBlobs.delete(id);
  for (const id of [...libraryResultBlobs.keys()]) if (!live.has(id)) libraryResultBlobs.delete(id);
  for (const id of [...libraryChecked]) if (!live.has(id)) libraryChecked.delete(id);
  if (currentPhotoLibraryId !== null && !live.has(currentPhotoLibraryId)) {
    currentPhotoLibraryId = null;
    currentRunStoredEntryId = null;
  }
  renderLibrary();
  if (studioView.tab === 'automation') automationPanel.refresh();
}

function libraryUsageItems(): { bytes: number; type: string }[] {
  return session.entries.map((entry) => {
    const original = libraryBlobs.get(entry.id);
    const result = libraryResultBlobs.get(entry.id);
    return {
      bytes: (original?.size ?? 0) + (result?.size ?? 0),
      type: original?.type || result?.type || '',
    };
  });
}

function updateLibraryStats(): void {
  const usage = summarizeLibrary(libraryUsageItems());
  if (libraryStatUsedEl) libraryStatUsedEl.textContent = formatBytes(usage.usedBytes);
  if (libraryStatLeftEl) libraryStatLeftEl.textContent = formatBytes(usage.leftBytes);
  if (libraryStatTotalEl) libraryStatTotalEl.textContent = formatBytes(usage.budgetBytes);
}

function visibleLibraryEntries(): SessionEntry[] {
  const query = libraryFilterQuery.trim().toLowerCase();
  return query
    ? session.entries.filter((entry) => entry.name.toLowerCase().includes(query))
    : session.entries;
}

function updateLibrarySelectionUi(visible: SessionEntry[]): void {
  const checkedVisible = visible.filter((entry) => libraryChecked.has(entry.id)).length;
  if (librarySelectAllEl) {
    librarySelectAllEl.disabled = visible.length === 0;
    librarySelectAllEl.checked = visible.length > 0 && checkedVisible === visible.length;
    librarySelectAllEl.indeterminate = checkedVisible > 0 && checkedVisible < visible.length;
  }
  const exportable = session.entries.filter(
    (entry) => libraryChecked.has(entry.id) && entry.resultUrl && libraryResultBlobs.has(entry.id),
  ).length;
  if (libraryExportSelectedBtn) {
    libraryExportSelectedBtn.disabled = exportable === 0;
    const label = exportable > 0 ? `Export ${exportable} selected as ZIP` : 'Export selected as ZIP';
    libraryExportSelectedBtn.setAttribute('aria-label', label);
    libraryExportSelectedBtn.title = label;
  }
  const checkedCount = session.entries.filter((entry) => libraryChecked.has(entry.id)).length;
  if (librarySendAutomationBtn) {
    const enabled = automationAvailable('free') && checkedCount > 0;
    librarySendAutomationBtn.disabled = !enabled;
    const label = enabled ? `Send ${checkedCount} selected to Automation` : 'Send selected to Automation';
    librarySendAutomationBtn.setAttribute('aria-label', label);
    librarySendAutomationBtn.title = label;
  }
  if (libraryClearBtn) {
    const processingSelected =
      isRmBgProcessing() && currentPhotoLibraryId !== null && libraryChecked.has(currentPhotoLibraryId);
    libraryClearBtn.disabled = checkedCount === 0 || processingSelected;
    const label = processingSelected
      ? 'Wait for the processing image to finish'
      : checkedCount > 0
        ? `Delete ${checkedCount} selected`
        : 'Delete selected';
    libraryClearBtn.setAttribute('aria-label', label);
    libraryClearBtn.title = label;
  }
}

async function openLibraryEntryIn(id: number): Promise<void> {
  await reopenEntry(id);
}

async function addLibraryFiles(files: File[]): Promise<void> {
  let addedCount = 0;
  for (const file of files) {
    const typeCheck = validateFileTypeAndSize(file, uploadLimitsForThisDevice());
    if (!typeCheck.ok) {
      error(typeCheck.reason, 'upload');
      continue;
    }
    const decodeCheck = await preDecodeDimensionCheck(file);
    if (!decodeCheck.ok) {
      error(decodeCheck.reason, 'upload');
      continue;
    }
    const url = URL.createObjectURL(file);
    let img: HTMLImageElement;
    try {
      img = await loadImageElement(url);
    } catch {
      URL.revokeObjectURL(url);
      error('Failed to decode image', 'upload');
      continue;
    }
    const sourceScale = sourceScaleDecision(img.naturalWidth, img.naturalHeight);
    const dimCheck = validateDimensions(sourceScale.width, sourceScale.height);
    if (!dimCheck.ok) {
      URL.revokeObjectURL(url);
      error(dimCheck.reason, 'upload');
      continue;
    }
    let displayUrl = url;
    let sourceBlob: Blob = file;
    if (sourceScale.downscaled) {
      const canvas = document.createElement('canvas');
      canvas.width = sourceScale.width;
      canvas.height = sourceScale.height;
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const scaledBlob = await canvasToPngBlob(canvas);
      if (scaledBlob) {
        displayUrl = URL.createObjectURL(scaledBlob);
        sourceBlob = scaledBlob;
        URL.revokeObjectURL(url);
      }
    }
    const entryId = session.nextId;
    libraryBlobs.set(entryId, sourceBlob);
    const entryName = file.name || `Photo ${entryId}`;
    applySession({
      type: 'add',
      name: entryName,
      width: sourceScale.width,
      height: sourceScale.height,
      originalUrl: displayUrl,
      createdAt: Date.now(),
    });
    const persist = persistLibraryAddition(
      entryId,
      entryName,
      sourceBlob,
      sourceScale.width,
      sourceScale.height,
    ).catch((e) => log(`Library: could not save ${entryName} (${e instanceof Error ? e.message : String(e)}).`));
    libraryPersistPromises.set(entryId, persist);
    try {
      await persist;
    } finally {
      if (libraryPersistPromises.get(entryId) === persist) libraryPersistPromises.delete(entryId);
    }
    addedCount += 1;
  }
  if (addedCount > 0) {
    log(`Library: added ${addedCount} image(s). Click the edit icon to open one in Photo.`);
  }
}

function pickLibraryFiles(): void {
  if (libraryFileInput) {
    libraryFileInput.value = '';
    libraryFileInput.click();
    return;
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/jpeg,image/png,image/webp';
  input.multiple = true;
  input.onchange = () => void addLibraryFiles(Array.from(input.files ?? []));
  input.click();
}

let libraryRenderSignature = '';

function renderLibrary(): void {
  if (!libraryGridEl) return;
  const busy = isRmBgProcessing();
  const processingId = busy ? currentPhotoLibraryId : null;
  // Progress ticks call renderStudioView on every percent; rebuilding the grid
  // there makes the card buttons flash. Only rebuild when the library itself
  // changes or the run starts/stops.
  const signature = [
    session.entries
      .map((e) => `${e.id}:${e.name}:${e.width}x${e.height}:${e.resultUrl ?? ''}`)
      .join('|'),
    session.activeId ?? '',
    [...libraryChecked].sort((a, b) => a - b).join(','),
    libraryFilterQuery,
    busy ? `busy:${processingId ?? ''}` : 'idle',
  ].join('#');
  if (signature === libraryRenderSignature) return;
  libraryRenderSignature = signature;
  const visible = visibleLibraryEntries();
  libraryGridEl.innerHTML = '';
  if (libraryEmptyEl) {
    libraryEmptyEl.hidden = visible.length > 0;
    if (libraryEmptyTextEl) {
      const noMatches = session.entries.length > 0 && visible.length === 0;
      libraryEmptyTextEl.hidden = false;
      libraryEmptyTextEl.textContent = noMatches
        ? 'No images match that name.'
        : 'Add images, then click the edit icon on any card to open it in Photo.';
    }
  }
  for (const entry of visible) {
    const checked = libraryChecked.has(entry.id);
    const hasCutout = Boolean(entry.resultUrl);
    const processing = busy && entry.id === processingId;
    const card = document.createElement('div');
    card.className = 'libraryCard';
    card.dataset.active = String(entry.id === session.activeId);
    card.dataset.checked = String(checked);
    card.dataset.processing = String(processing);
    card.tabIndex = 0;
    card.setAttribute('aria-label', `${entry.name} (${formatDims(entry.width, entry.height)})`);

    const check = document.createElement('input');
    check.type = 'checkbox';
    check.className = 'libraryCheck';
    check.checked = checked;
    check.setAttribute('aria-label', `Select ${entry.name}`);
    check.addEventListener('click', (e) => e.stopPropagation());
    check.addEventListener('change', () => {
      if (check.checked) libraryChecked.add(entry.id);
      else libraryChecked.delete(entry.id);
      renderLibrary();
    });
    card.appendChild(check);

    const thumb = document.createElement('img');
    thumb.className = 'libraryThumb';
    thumb.alt = '';
    thumb.src = entry.resultUrl ?? entry.originalUrl;
    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'cardThumbWrap';
    thumbWrap.appendChild(thumb);

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'cardEditBtn';
    editBtn.dataset.editAction = '';
    editBtn.disabled = busy;
    editBtn.setAttribute('aria-label', `Open ${entry.name} in Photo`);
    editBtn.title = busy
      ? 'Editing is disabled while background removal is running'
      : 'Open in Photo (background removal)';
    editBtn.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<use href="#icon-pencil" /></svg>';
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void openLibraryEntryIn(entry.id);
    });
    editBtn.addEventListener('keydown', (e) => e.stopPropagation());
    thumbWrap.appendChild(editBtn);
    card.appendChild(thumbWrap);

    const meta = document.createElement('div');
    meta.className = 'libraryMeta';
    const name = document.createElement('span');
    name.className = 'libraryName';
    name.textContent = entry.name;
    const dims = document.createElement('span');
    dims.className = 'libraryDims';
    dims.textContent = formatDims(entry.width, entry.height);
    meta.appendChild(name);
    meta.appendChild(dims);
    card.appendChild(meta);

    if (hasCutout) {
      const badge = document.createElement('span');
      badge.className = 'libraryBadge';
      badge.textContent = 'Cut-out';
      card.appendChild(badge);
    }

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'libraryRemove';
    remove.disabled = processing;
    remove.setAttribute('aria-label', `Remove ${entry.name}`);
    remove.title = processing ? 'Wait for this image to finish processing' : `Remove ${entry.name}`;
    remove.textContent = '×';
    remove.addEventListener('click', (e) => {
      e.stopPropagation();
      applySession({ type: 'remove', id: entry.id });
    });
    card.appendChild(remove);

    const toggleSelect = (): void => {
      if (libraryChecked.has(entry.id)) libraryChecked.delete(entry.id);
      else libraryChecked.add(entry.id);
      renderLibrary();
    };
    card.addEventListener('click', toggleSelect);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleSelect();
      }
    });
    libraryGridEl.appendChild(card);
  }
  updateLibraryStats();
  updateLibrarySelectionUi(visible);
  updateLibraryAddControls();
}

function libraryDownloadName(entry: SessionEntry, extension: string): string {
  const base = entry.name.replace(/\.[^.]+$/, '') || `photo-${entry.id}`;
  return `${base}-background-removed-${entry.width}x${entry.height}.${extension}`;
}

async function exportSelectedLibrary(): Promise<void> {
  const selected = session.entries.filter((entry) => libraryChecked.has(entry.id));
  const exportable = selected.filter((entry) => entry.resultUrl && libraryResultBlobs.has(entry.id));
  if (!exportable.length) {
    showToast('Select at least one finished cut-out to export.', { kind: 'warn' });
    return;
  }
  const used = new Set<string>();
  const entries: { name: string; data: Uint8Array }[] = [];
  for (const entry of exportable) {
    if (!entry.resultUrl) continue;
    const img = await loadImageElement(entry.resultUrl);
    const canvas = canvasFromImage(img);
    const dataUrl = canvasToDataUrl(canvas, exportFormat, background);
    const extension = dataUrlExtension(dataUrl, exportFormatInfo(exportFormat).extension);
    entries.push({
      name: uniqueZipName(libraryDownloadName(entry, extension), used),
      data: dataUrlToBytes(dataUrl),
    });
  }
  if (!entries.length) return;
  log(`Downloading ${entries.length} library cut-out(s) as a ZIP archive.`);
  const url = URL.createObjectURL(createZipBlob(entries));
  const link = document.createElement('a');
  link.href = url;
  link.download = `library-${entries.length}-photos.zip`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  trackDownloadInitiated();
}

// Re-open a stored cut-out exactly as it was produced: the full-resolution PNG
// becomes the editable/exportable result, and the original photo is restored so
// the background can be changed and a re-process can still run. No inference is
// performed, so a version is always the pixels the user saw.
async function openLibraryResult(entry: SessionEntry): Promise<void> {
  const resultBlob = libraryResultBlobs.get(entry.id);
  if (!resultBlob || !entry.resultUrl) return;

  // Restore the source photo (needed by the before/after slider and re-process).
  const originalBlob = libraryBlobs.get(entry.id);
  if (originalBlob) {
    const url = URL.createObjectURL(originalBlob);
    try {
      const img = await loadImageElement(url);
      currentImage = img;
      currentImageData = canvasFromImage(img).getContext('2d', { willReadFrequently: true })!
        .getImageData(0, 0, img.naturalWidth, img.naturalHeight);
      if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
      currentObjectUrl = url;
      showInputImage(img);
    } catch {
      URL.revokeObjectURL(url);
    }
  }

  const resultImg = await loadImageElement(entry.resultUrl);
  const canvas = canvasFromImage(resultImg);
  const preview = previewFromCanvas(canvas);

  invalidateActiveJob();
  hideRecovery();
  clearOutput();
  currentImageName = entry.name;
  currentPhotoLibraryId = entry.id;
  setActiveProjectId(libraryProjectIds.get(entry.id) ?? null);
  projectCreatedAt = Date.now();
  currentRunStoredEntryId = null;
  lastResultCanvas = canvas;
  productOffset = { x: 0, y: 0 };
  lastPreviewCanvas = preview;
  lastResultImageData = currentImageData;
  resultCompareBeforeUrl = null;
  lastResultAlpha = canvasAlphaBytes(canvas);
  resultRevision += 1;
  scenePanel.refreshProduct(true);
  resultSettingsKey = engineSettingsKey();
  applySession({ type: 'activate', id: entry.id });
  outputSection.hidden = false;
  renderResultPreview();
  applyFormatUi();
  studioResult();
  setStudioTab('step', true);
  resetPhotoHistory('Library cut-out');
  log(`Reopened library cut-out (${entry.width}x${entry.height}).`);
}

// Re-open an earlier entry. A completed cut-out opens its stored result; an
// unprocessed photo loads into Photo waiting for the user to start inference.
async function reopenEntry(id: number): Promise<void> {
  const entry = session.entries.find((e) => e.id === id);
  if (!entry) return;
  // A card added a moment ago may still be writing its first project record.
  const pendingPersist = libraryPersistPromises.get(id);
  if (pendingPersist) await pendingPersist;
  const projectId = libraryProjectIds.get(id);
  if (projectId) {
    if (await restoreWorkspaceProject(projectId, { entryId: id })) {
      setStudioTab('step', true);
      return;
    }
  }
  if (entry.resultUrl && libraryResultBlobs.has(id)) {
    await openLibraryResult(entry);
    return;
  }
  const blob = libraryBlobs.get(id);
  if (!blob) return;
  if (!libraryProjectIds.has(id) && workspacePersistenceEnabled()) {
    // The first write failed (or was skipped): give the card a project id so a
    // run from this session can still persist.
    libraryProjectIds.set(id, newProjectId());
  }
  pendingLibraryEntryId = id;
  applySession({ type: 'activate', id });
  const file = new File([blob], entry.name, { type: blob.type });
  await loadImageFromFile(file, false, false);
  setStudioTab('step', true);
  replayStepFade();
}

// Mark the start of a new run: its preview and refined final update one entry,
// while a later re-process adds a new library version.
function beginLibraryRun(): void {
  currentRunStoredEntryId = null;
  libraryRunToken += 1;
  lastRawMask = null;
}

// PNG encodes are serialised so the preview's result cannot land after the
// refined final's and overwrite it.
let libraryWriteQueue: Promise<void> = Promise.resolve();

function storeLibraryResult(canvas: HTMLCanvasElement): void {
  const token = libraryRunToken;
  // Pin the target entry now: a bulk batch or a library click can change the
  // session's active entry while the PNG encode is still running.
  const entryId = currentRunStoredEntryId ?? currentPhotoLibraryId;
  libraryWriteQueue = libraryWriteQueue
    .then(() => storeLibraryResultNow(canvas, token, entryId))
    .catch((e) =>
      log(`WARNING: could not add the cut-out to the library (${e instanceof Error ? e.message : String(e)}).`),
    );
}

async function storeLibraryResultNow(
  canvas: HTMLCanvasElement,
  token: number,
  entryId: number | null,
): Promise<void> {
  if (!librarySavingEnabled || token !== libraryRunToken) return;
  const blob = await canvasToPngBlob(canvas);
  if (!blob || !librarySavingEnabled || token !== libraryRunToken) return;
  const url = URL.createObjectURL(blob);

  // The refined final replaces this run's interim preview in the same entry.
  if (currentRunStoredEntryId != null) {
    libraryResultBlobs.set(currentRunStoredEntryId, blob);
    applySession({ type: 'set-result', id: currentRunStoredEntryId, resultUrl: url });
    return;
  }

  const active = entryId === null ? null : (session.entries.find((e) => e.id === entryId) ?? null);
  if (!active) {
    URL.revokeObjectURL(url);
    return;
  }

  // First result for this photo: fill in its placeholder entry.
  if (!active.resultUrl) {
    currentRunStoredEntryId = active.id;
    libraryResultBlobs.set(active.id, blob);
    applySession({ type: 'set-result', id: active.id, resultUrl: url });
    return;
  }

  // A re-process: keep the previous cut-out and add this one as a new version.
  const originalBlob = libraryBlobs.get(active.id);
  if (!originalBlob) {
    currentRunStoredEntryId = active.id;
    libraryResultBlobs.set(active.id, blob);
    applySession({ type: 'set-result', id: active.id, resultUrl: url });
    return;
  }
  const newOriginalUrl = URL.createObjectURL(originalBlob);
  const newId = session.nextId;
  libraryBlobs.set(newId, originalBlob);
  libraryResultBlobs.set(newId, blob);
  currentRunStoredEntryId = newId;
  applySession({
    type: 'add-version',
    name: active.name,
    width: active.width,
    height: active.height,
    originalUrl: newOriginalUrl,
    resultUrl: url,
    createdAt: Date.now(),
  });
}

// ——— Durable workspace ———
// IndexedDB keeps the source photo and the model's raw mask on the device, so a
// reload after a mobile renderer kill reopens the exact result without a model
// download or a second inference. WebDriver sessions start clean unless they
// opt in with ?persist=1, so automated runs never inherit an earlier project.
function workspacePersistenceEnabled(): boolean {
  return !navigator.webdriver || urlParams.get('persist') === '1';
}

function newProjectId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `project-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function setActiveProjectId(id: string | null): void {
  activeProjectId = id;
  try {
    if (id) localStorage.setItem(ACTIVE_PROJECT_KEY, id);
    else localStorage.removeItem(ACTIVE_PROJECT_KEY);
  } catch {
    // Storage can be blocked; the in-memory id still serves this session.
  }
}

function readActiveProjectId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_PROJECT_KEY);
  } catch {
    return null;
  }
}

function thumbnailFromCanvas(canvas: HTMLCanvasElement): Promise<Blob | null> {
  const maxSide = 160;
  const scale = Math.min(1, maxSide / Math.max(1, Math.max(canvas.width, canvas.height)));
  const width = Math.max(1, Math.round(canvas.width * scale));
  const height = Math.max(1, Math.round(canvas.height * scale));
  const small = document.createElement('canvas');
  small.width = width;
  small.height = height;
  const ctx = small.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, width, height);
  return new Promise((resolve) => {
    if (typeof small.toBlob !== 'function') return resolve(null);
    small.toBlob((blob) => resolve(blob), 'image/webp', 0.8);
  });
}

async function sourceBlobForProject(): Promise<Blob | null> {
  if (currentPhotoLibraryId != null) {
    const stored = libraryBlobs.get(currentPhotoLibraryId);
    if (stored) return stored;
  }
  return currentImageData ? canvasToPngBlob(canvasFromImageData(currentImageData)) : null;
}

function projectMeta(thumbnail: Blob): ProjectRecord | null {
  if (!activeProjectId || !currentImageData) return null;
  const now = Date.now();
  return {
    id: activeProjectId,
    name: currentImageName,
    createdAt: projectCreatedAt || now,
    updatedAt: now,
    width: currentImageData.width,
    height: currentImageData.height,
    modelId: selectedModel?.id ?? 'unknown',
    provider: window.smokeProvider ?? selectedProvider,
    inferenceMs: timings.length ? timings[timings.length - 1] : 0,
    maskThreshold: maskAdjust.threshold,
    maskFeather: maskAdjust.feather,
    thumbnailBlob: thumbnail,
    hasResult: true,
  };
}

async function persistActiveProject(
  resultCanvas: HTMLCanvasElement,
  fullResMask: Uint8ClampedArray | null,
): Promise<void> {
  if (!workspacePersistenceEnabled() || !activeProjectId || !currentImageData) return;
  const source = await sourceBlobForProject();
  if (!source) return;
  const sourceBlob = await durableSourceBlob(source, canvasFromImageData(currentImageData));
  const thumbnail = await thumbnailFromCanvas(resultCanvas);
  if (!thumbnail) return;
  const meta = projectMeta(thumbnail);
  if (!meta) return;
  const editState = await captureEditState();
  const raw = lastRawMask;
  const artifacts: ProjectArtifacts = raw
    ? {
        id: meta.id,
        sourceBlob,
        maskBuffer: raw.bytes.slice().buffer,
        maskWidth: raw.width,
        maskHeight: raw.height,
        maskFullRes: false,
        inputSize: raw.inputSize,
        editState,
      }
    : {
        id: meta.id,
        sourceBlob,
        maskBuffer: fullResMask ? new Uint8Array(fullResMask).buffer : new ArrayBuffer(0),
        maskWidth: currentImageData.width,
        maskHeight: currentImageData.height,
        maskFullRes: true,
        inputSize: 0,
        editState,
      };
  await saveWorkspaceItem(meta, artifacts);
  log('Workspace saved on this device; it reopens after a reload.');
}

async function persistEditedProject(resultCanvas: HTMLCanvasElement): Promise<void> {
  if (!workspacePersistenceEnabled() || !activeProjectId || !currentImageData) return;
  const [source, resultBlob, thumbnail] = await Promise.all([
    sourceBlobForProject(),
    canvasToPngBlob(resultCanvas),
    thumbnailFromCanvas(resultCanvas),
  ]);
  if (!source || !resultBlob || !thumbnail) return;
  const sourceBlob = await durableSourceBlob(source, canvasFromImageData(currentImageData));
  const meta = projectMeta(thumbnail);
  if (!meta) return;
  // The raw mask no longer matches the edited geometry, so the result itself is
  // the restore source.
  await saveWorkspaceItem(meta, {
    id: meta.id,
    sourceBlob,
    maskBuffer: new ArrayBuffer(0),
    maskWidth: 0,
    maskHeight: 0,
    maskFullRes: false,
    inputSize: 0,
    resultBlob,
    editState: await captureEditState(),
  });
  log('Edited result saved on this device.');
}

function queuePersistProject(
  resultCanvas: HTMLCanvasElement,
  fullResMask: Uint8ClampedArray | null,
): void {
  if (restoringWorkspace) return;
  const projectId = activeProjectId;
  projectWriteQueue = projectWriteQueue
    .then(() => {
      if (projectId !== activeProjectId) return;
      return persistActiveProject(resultCanvas, fullResMask);
    })
    .catch((e) =>
      log(`WARNING: could not persist the workspace (${e instanceof Error ? e.message : String(e)}).`),
    );
}

/**
 * Persists a photo added straight to the Library (no cut-out yet) so a reload
 * brings every card back, not just the processed ones. The card reopens as an
 * unprocessed photo waiting for inference.
 */
async function persistLibraryAddition(
  entryId: number,
  name: string,
  sourceBlob: Blob,
  width: number,
  height: number,
): Promise<void> {
  if (!workspacePersistenceEnabled() || libraryProjectIds.has(entryId)) return;
  const url = URL.createObjectURL(sourceBlob);
  try {
    const img = await loadImageElement(url);
    const sourceCanvas = canvasFromImage(img);
    const thumbnail = await thumbnailFromCanvas(sourceCanvas);
    if (!thumbnail) return;
    const durableSource = await durableSourceBlob(sourceBlob, sourceCanvas);
    const projectId = newProjectId();
    const now = Date.now();
    const meta: ProjectRecord = {
      id: projectId,
      name,
      createdAt: now,
      updatedAt: now,
      width,
      height,
      modelId: 'unknown',
      provider: 'library',
      inferenceMs: 0,
      maskThreshold: 0,
      maskFeather: 0,
      thumbnailBlob: thumbnail,
      hasResult: false,
    };
    await saveWorkspaceItem(meta, {
      id: projectId,
      sourceBlob: durableSource,
      maskBuffer: new ArrayBuffer(0),
      maskWidth: 0,
      maskHeight: 0,
      maskFullRes: false,
      inputSize: 0,
    });
    libraryProjectIds.set(entryId, projectId);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function queuePersistEditedProject(resultCanvas: HTMLCanvasElement): void {
  const projectId = activeProjectId;
  projectWriteQueue = projectWriteQueue
    .then(() => {
      if (projectId !== activeProjectId) return;
      return persistEditedProject(resultCanvas);
    })
    .catch((e) =>
      log(`WARNING: could not persist the edited result (${e instanceof Error ? e.message : String(e)}).`),
    );
}

/**
 * Serialises the non-destructive layers beside the pixels: Scene, shadow and
 * photography effects, the editable text layer (with the pixels under it) and
 * the layer visibility flags.
 */
async function captureEditState(): Promise<ProjectEditState | undefined> {
  const textBaseBlob =
    textBaseCanvas && textOverlays.length > 0
      ? ((await canvasToPngBlob(textBaseCanvas)) ?? undefined)
      : undefined;
  return {
    textOverlays: textOverlays.map((overlay) => ({ ...overlay })),
    textVisible: photoTextVisible,
    textBaseBlob,
    scene: scenePanel.getPresetSettings(),
    sceneEnabled: scenePanel.isSceneEnabled(),
    sceneVisible: scenePanel.isSceneVisible(),
    shadowVisible: scenePanel.isShadowVisible(),
    effectsVisible: scenePanel.isEffectsVisible(),
    bgVisible: photoBgVisible,
    productVisible: photoProductVisible,
    productOffset: { ...productOffset },
  };
}

let editStateTimer: number | null = null;

/** Debounced save for layer changes that leave the pixels alone (scene, shadow,
 *  effects, layer eyes, product drag). Text and crop/resize save immediately. */
function scheduleEditStateSave(): void {
  if (restoringWorkspace || !workspacePersistenceEnabled() || !activeProjectId) return;
  if (editStateTimer !== null) window.clearTimeout(editStateTimer);
  editStateTimer = window.setTimeout(() => {
    editStateTimer = null;
    if (lastResultCanvas) queuePersistEditedProject(lastResultCanvas);
  }, 400);
}

/** Rebuilds the stored layers over a restored result. */
async function applyEditState(state: ProjectEditState | undefined): Promise<void> {
  if (!state) return;
  if (state.scene) scenePanel.applyPresetSettings(state.scene, state.sceneEnabled);
  scenePanel.setSceneVisible(state.sceneVisible ?? true);
  scenePanel.setShadowVisible(state.shadowVisible ?? true);
  scenePanel.setEffectsVisible(state.effectsVisible ?? true);
  const overlays = state.textOverlays ?? [];
  if (overlays.length > 0 && state.textBaseBlob) {
    const url = URL.createObjectURL(state.textBaseBlob);
    try {
      const base = canvasFromImage(await loadImageElement(url));
      textBaseCanvas = base;
      textBasePreview = previewCanvas(base);
      textOverlays = overlays.map((overlay) => clampTextOverlay({ ...overlay }));
      photoTextVisible = state.textVisible;
      if (lastResultCanvas && lastPreviewCanvas) refreshTextComposition();
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  photoBgVisible = state.bgVisible ?? true;
  photoProductVisible = state.productVisible ?? true;
  const offset = state.productOffset ?? { x: 0, y: 0 };
  productOffset = clampProductOffset(offset.x, offset.y);
  applyProductOffset();
  renderResultPreview();
  syncUnifiedLayersUi();
  syncUnifiedStage();
}

function scheduleMaskSettingsSave(): void {
  if (!activeProjectId || !workspacePersistenceEnabled()) return;
  if (maskSettingsTimer !== null) window.clearTimeout(maskSettingsTimer);
  maskSettingsTimer = window.setTimeout(() => {
    maskSettingsTimer = null;
    if (!activeProjectId) return;
    void updateProjectMaskSettings(activeProjectId, maskAdjust.threshold, maskAdjust.feather).catch(
      () => {},
    );
  }, 300);
}

interface RestoreProjectOptions {
  /** Reuse an existing Library entry instead of adding a new one. */
  entryId?: number;
}

/** Paints a restored cut-out into the Photo result stage without inference. */
function showRestoredResult(canvas: HTMLCanvasElement): void {
  invalidateActiveJob();
  clearOutput();
  lastResultCanvas = canvas;
  productOffset = { x: 0, y: 0 };
  lastPreviewCanvas = previewCanvas(canvas);
  lastResultImageData = currentImageData;
  resultCompareBeforeUrl = null;
  lastResultAlpha = alphaBytesFromCanvas(canvas);
  resultRevision += 1;
  scenePanel.refreshProduct(true);
  resultSettingsKey = engineSettingsKey();
  outputSection.hidden = false;
  renderResultPreview();
  applyFormatUi();
  studioResult();
  updateReprocessButton();
  storeLibraryResult(canvas);
}

/** A stored project that cannot be read would otherwise leave the previous
 *  result on screen and silently ignore the click. Drop the broken card and
 *  leave the studio usable for another photo. */
async function discardBrokenProject(
  id: string,
  options: RestoreProjectOptions,
  reason: string,
): Promise<void> {
  await deleteProject(id).catch(() => {});
  const entryId = options.entryId;
  if (entryId != null) {
    libraryProjectIds.delete(entryId);
    libraryBlobs.delete(entryId);
    libraryResultBlobs.delete(entryId);
    libraryChecked.delete(entryId);
    if (currentPhotoLibraryId === entryId) currentPhotoLibraryId = null;
    if (currentRunStoredEntryId === entryId) currentRunStoredEntryId = null;
    applySession({ type: 'remove', id: entryId });
  } else if (activeProjectId === id) {
    setActiveProjectId(null);
  }
  log(`ERROR: could not reopen the saved photo (${reason}). Add the photo again.`);
}

async function imageFromBlob(blob: Blob): Promise<{ img: HTMLImageElement; url: string }> {
  const url = URL.createObjectURL(blob);
  try {
    return { img: await loadImageElement(url), url };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

/** Rebuilds one stored project: source photo, result pixels and edit layers. */
async function restoreWorkspaceProject(
  id: string,
  options: RestoreProjectOptions = {},
): Promise<boolean> {
  if (!workspacePersistenceEnabled()) return false;
  let artifacts = await loadProjectArtifacts(id).catch(() => null);
  if (!artifacts) {
    // A transient database error should not cost the user the project.
    await new Promise((resolve) => setTimeout(resolve, 120));
    artifacts = await loadProjectArtifacts(id).catch(() => null);
  }
  if (!artifacts) {
    await discardBrokenProject(id, options, 'the saved data is missing');
    return false;
  }
  const meta = (await listProjects().catch(() => [])).find((p) => p.id === id) ?? null;

  let sourceBlob = artifacts.sourceBlob;
  let sourceUrl = '';
  let img: HTMLImageElement;
  try {
    ({ img, url: sourceUrl } = await imageFromBlob(sourceBlob));
  } catch {
    // A same-session card still has its picked File in memory; prefer it over
    // dropping a card whose stored source went stale.
    const fallback = options.entryId != null ? libraryBlobs.get(options.entryId) : null;
    if (!fallback) {
      await discardBrokenProject(id, options, 'the saved photo could not be read');
      return false;
    }
    try {
      ({ img, url: sourceUrl } = await imageFromBlob(fallback));
      sourceBlob = fallback;
    } catch {
      await discardBrokenProject(id, options, 'the saved photo could not be read');
      return false;
    }
  }
  const sourceCanvas = canvasFromImage(img);
  const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    URL.revokeObjectURL(sourceUrl);
    await discardBrokenProject(id, options, 'the saved photo could not be read');
    return false;
  }
  const image = ctx.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height);

  invalidateActiveJob();
  if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
  currentImage = img;
  currentImageData = image;
  currentObjectUrl = sourceUrl;
  currentImageName = meta?.name ?? 'Photo';
  showInputImage(img);
  setActiveProjectId(id);
  projectCreatedAt = meta?.createdAt ?? Date.now();
  if (meta) {
    maskAdjust = {
      threshold: Number.isFinite(meta.maskThreshold) ? meta.maskThreshold : 0,
      feather: Number.isFinite(meta.maskFeather) ? meta.maskFeather : 0,
    };
    applyMaskUi();
  }
  clearOutput();

  const entryId = options.entryId ?? session.nextId;
  currentPhotoLibraryId = entryId;
  libraryBlobs.set(entryId, sourceBlob);
  libraryProjectIds.set(entryId, id);
  if (options.entryId != null) {
    applySession({ type: 'activate', id: entryId });
  } else {
    applySession({
      type: 'add',
      name: currentImageName,
      width: image.width,
      height: image.height,
      originalUrl: URL.createObjectURL(sourceBlob),
      createdAt: meta?.createdAt ?? Date.now(),
    });
  }

  if (!artifacts.resultBlob && artifacts.maskBuffer.byteLength === 0) {
    // A photo added to the Library but never processed: it is already on the
    // input stage, so just bring the user back to it.
    currentRunStoredEntryId = null;
    // Mirror loadImageFromFile so the input phase (and its play button) is
    // active even when the previous view was a result.
    studioSelectImage();
    setStudioTab('step', true);
    log(`Reopened library photo "${currentImageName}" (not processed yet).`);
    return true;
  }

  let resultCanvas: HTMLCanvasElement | null = null;
  let resultPreview: HTMLCanvasElement | null = null;
  let resultMask: Uint8ClampedArray | null = null;

  if (artifacts.resultBlob) {
    const resultUrl = URL.createObjectURL(artifacts.resultBlob);
    try {
      resultCanvas = canvasFromImage(await loadImageElement(resultUrl));
      resultPreview = previewCanvas(resultCanvas);
    } catch {
      resultCanvas = null;
      resultPreview = null;
    } finally {
      URL.revokeObjectURL(resultUrl);
    }
  } else if (artifacts.maskBuffer.byteLength > 0) {
    try {
      const inputSize =
        artifacts.inputSize || Math.round(Math.sqrt(artifacts.maskWidth * artifacts.maskHeight)) || MODEL_SIZE;
      if (artifacts.maskFullRes) {
        // Tiled runs store the already-adjusted full-resolution mask, so it must
        // not go through recovery/thresholding a second time.
        resultMask = new Uint8ClampedArray(artifacts.maskBuffer);
      } else {
        const raw = new Uint8Array(artifacts.maskBuffer);
        const probabilities = new Float32Array(raw.length);
        for (let i = 0; i < raw.length; i++) probabilities[i] = raw[i] / 255;
        const rect = letterboxRect(image.width, image.height, inputSize);
        const cropped = cropLetterboxMask(probabilityToMask(probabilities), inputSize, rect);
        const fullMask = upscaleMask(cropped, rect.width, rect.height, image.width, image.height);
        const { mask: recovered } = recoverForegroundMask(image, fullMask, {
          minIslandFraction: islandFraction(refineConfig.cleanup.islandCleanup),
        });
        resultMask = applyMaskAdjust(
          sharpenAlphaTransition(recovered),
          image.width,
          image.height,
          maskAdjust,
        );
      }
      const composed = await composeResult(image, resultMask);
      resultCanvas = composed.canvas;
      resultPreview = composed.preview;
    } catch {
      resultCanvas = null;
      resultPreview = null;
      resultMask = null;
    }
  }

  if (!resultCanvas || !resultPreview) {
    // The source is valid, so keep the photo on the input stage and let the
    // user rebuild the cut-out instead of leaving the previous result.
    currentRunStoredEntryId = null;
    studioSelectImage();
    setStudioTab('step', true);
    log(
      `WARNING: the saved cut-out for "${currentImageName}" could not be rebuilt; press play to run it again.`,
    );
    return true;
  }
  beginLibraryRun();
  restoringWorkspace = true;
  try {
    // A reopened entry already has a card: its result replaces the placeholder
    // thumbnail instead of adding a second version.
    if (options.entryId != null) currentRunStoredEntryId = options.entryId;
    if (artifacts.resultBlob) showRestoredResult(resultCanvas);
    else finishResult(resultCanvas, resultPreview, `${image.width}x${image.height}`, 'final', resultMask);
    if (!resultMask) lastResultAlpha = alphaBytesFromCanvas(lastResultCanvas ?? resultCanvas);
    await applyEditState(artifacts.editState);
    resetPhotoHistory('Restored project');
  } finally {
    restoringWorkspace = false;
  }
  log(
    options.entryId != null
      ? 'Reopened the saved project with its edits and layers.'
      : 'Restored the last workspace from this device.',
  );
  return true;
}

/** Rebuilds the last active project on boot from the stored source + mask. */
async function restorePersistedProject(): Promise<void> {
  if (!workspacePersistenceEnabled()) return;
  const id = readActiveProjectId();
  if (!id) return;
  const restored = await restoreWorkspaceProject(id);
  if (!restored) setActiveProjectId(null);
}

/** Lists the stored projects in the Library. Pixels load lazily when a card is
 *  opened, so a reload still shows every photo this device processed. */
async function hydrateLibraryFromWorkspace(): Promise<void> {
  if (!workspacePersistenceEnabled()) return;
  const projects = await listProjects().catch(() => []);
  if (!projects.length) return;
  const known = new Set(libraryProjectIds.values());
  let added = 0;
  // `add` prepends, so iterate oldest first to leave the newest card on top.
  for (const project of [...projects].reverse()) {
    if (known.has(project.id) || !project.thumbnailBlob) continue;
    const url = URL.createObjectURL(project.thumbnailBlob);
    const entryId = session.nextId;
    libraryProjectIds.set(entryId, project.id);
    applySession({
      type: 'add',
      name: project.name,
      width: project.width,
      height: project.height,
      originalUrl: url,
      createdAt: project.createdAt,
    });
    // An unprocessed library photo keeps its thumbnail as the card image but
    // has no cut-out, so it reopens ready for inference.
    if (project.hasResult !== false) applySession({ type: 'set-result', id: entryId, resultUrl: url });
    added += 1;
  }
  // Hydration activates each added card; put the photo on screen back on top.
  if (currentPhotoLibraryId !== null) {
    applySession({ type: 'activate', id: currentPhotoLibraryId });
  }
  if (added > 0) log(`Library: restored ${added} saved project(s) from this device.`);
}

function applyLibrarySaveUi(): void {
  tabButtons.library.dataset.saving = librarySavingEnabled ? 'on' : 'off';
  if (librarySaveStateEl) librarySaveStateEl.textContent = librarySavingEnabled ? 'On' : 'Off';
  if (librarySaveToggleEl) {
    librarySaveToggleEl.setAttribute('aria-checked', String(librarySavingEnabled));
    librarySaveToggleEl.dataset.off = String(!librarySavingEnabled);
    librarySaveToggleEl.setAttribute(
      'aria-label',
      `Save new cut-outs to the Library — ${librarySavingEnabled ? 'on' : 'off'}`,
    );
  }
}

function closePhotoMenu(): void {
  photoTabMenu.close();
}

/** Reflects the Photo menu's two display toggles and the ruler layout flag. */
function applyPhotoMenuUi(): void {
  if (photoEditorModeToggleEl) {
    photoEditorModeToggleEl.setAttribute('aria-checked', String(photoEditorMode));
    photoEditorModeToggleEl.dataset.off = String(!photoEditorMode);
  }
  if (photoEditorModeStateEl) photoEditorModeStateEl.textContent = photoEditorMode ? 'On' : 'Off';
  if (photoRulersToggleEl) {
    photoRulersToggleEl.setAttribute('aria-checked', String(photoRulersVisible));
    photoRulersToggleEl.dataset.off = String(!photoRulersVisible);
  }
  if (photoRulersStateEl) photoRulersStateEl.textContent = photoRulersVisible ? 'On' : 'Off';
  if (photoStageShellEl) photoStageShellEl.dataset.rulers = photoRulersVisible ? 'on' : 'off';
}

/** Editor mode is one switch for the whole editing chrome: the action strip and
 *  the tool sidebar appear and disappear together. */
function setPhotoEditorMode(on: boolean): void {
  photoEditorMode = on;
  savePref(LS_PHOTO_EDITOR_MODE, on);
  if (!on) closeActivePhotoTool();
  setPhotoSidebarOpen(on);
  applyPhotoMenuUi();
  renderStudioView();
  log(`Editor mode ${on ? 'enabled' : 'disabled'}.`);
}

function setPhotoRulersVisible(visible: boolean): void {
  photoRulersVisible = visible;
  savePref(LS_PHOTO_RULERS, visible);
  applyPhotoMenuUi();
  if (visible) renderPhotoRulers();
  log(`Rulers ${visible ? 'shown' : 'hidden'}.`);
}

photoMenuNewEl?.addEventListener('click', () => {
  closePhotoMenu();
  chooseFile();
});
photoMenuDownloadEl?.addEventListener('click', () => {
  closePhotoMenu();
  if (downloadImageBtn.hidden || !downloadImageBtn.getAttribute('href')) {
    log('Process a photo before downloading.');
    return;
  }
  downloadImageBtn.click();
});
photoEditorModeToggleEl?.addEventListener('click', () => setPhotoEditorMode(!photoEditorMode));
photoRulersToggleEl?.addEventListener('click', () => setPhotoRulersVisible(!photoRulersVisible));

function deleteSelectedLibrary(): void {
  const ids = [...libraryChecked];
  if (!ids.length) return;
  if (
    (currentRunStoredEntryId !== null && ids.includes(currentRunStoredEntryId)) ||
    (currentPhotoLibraryId !== null && ids.includes(currentPhotoLibraryId))
  ) {
    // The run in flight must not write back into an entry the user just deleted.
    libraryRunToken += 1;
    currentRunStoredEntryId = null;
    currentPhotoLibraryId = null;
  }
  for (const id of ids) applySession({ type: 'remove', id });
  libraryChecked.clear();
  renderLibrary();
  log(`Deleted ${ids.length} library image(s).`);
}

libraryAddImagesBtn?.addEventListener('click', pickLibraryFiles);
libraryEmptyPickBtn?.addEventListener('click', pickLibraryFiles);
libraryFileInput?.addEventListener('change', () => {
  const files = Array.from(libraryFileInput.files ?? []);
  if (files.length) void addLibraryFiles(files);
});
libraryClearBtn?.addEventListener('click', deleteSelectedLibrary);

librarySaveToggleEl?.addEventListener('click', () => {
  librarySavingEnabled = !librarySavingEnabled;
  savePref(LS_LIBRARY_SAVE, librarySavingEnabled);
  applyLibrarySaveUi();
  log(librarySavingEnabled ? 'Library saving enabled.' : 'Library saving disabled.');
});
libraryFilterInput?.addEventListener('input', () => {
  libraryFilterQuery = libraryFilterInput.value;
  renderLibrary();
});
librarySelectAllEl?.addEventListener('change', () => {
  const visible = visibleLibraryEntries();
  if (librarySelectAllEl.checked) {
    for (const entry of visible) libraryChecked.add(entry.id);
  } else {
    for (const entry of visible) libraryChecked.delete(entry.id);
  }
  renderLibrary();
});
libraryExportSelectedBtn?.addEventListener('click', () => void exportSelectedLibrary());
librarySendAutomationBtn?.addEventListener('click', () => {
  const chosen = session.entries
    .filter((entry) => libraryChecked.has(entry.id))
    .map((entry) => ({
      id: entry.id,
      name: entry.name,
      width: entry.width,
      height: entry.height,
      previewUrl: entry.resultUrl ?? entry.originalUrl,
      hasCutout: Boolean(entry.resultUrl),
      blob: libraryResultBlobs.get(entry.id) ?? libraryBlobs.get(entry.id),
    }));
  if (!chosen.length) {
    showToast('Select at least one image in Library first.', { kind: 'warn' });
    return;
  }
  const res = automationPanel.addLibraryItems(chosen);
  setStudioTab('automation', true);
  if (res.added > 0) {
    showToast(`Added ${res.added} image(s) to Automation.`, { kind: 'success' });
  }
});
applyLibrarySaveUi();
renderLibrary();

async function loadImageFromFile(
  file: File,
  addToLibrary = librarySavingEnabled,
  autoProcess = true,
  options: { quiet?: boolean } = {},
): Promise<boolean> {
  // A batch load is one image among many: a rejected source must stay a log line
  // and leave the previous studio image untouched, not pop a toast per item.
  const fail = (message: string): false => {
    if (options.quiet) log(`Skipped image: ${message}`);
    else error(message, 'upload');
    return false;
  };
  flushDeferredNotice();
  // Validate the declared type/size before decoding (never trust the extension),
  // then the decoded dimensions after. Reject with a message the user can act on.
  const typeCheck = validateFileTypeAndSize(file, uploadLimitsForThisDevice());
  if (!typeCheck.ok) return fail(typeCheck.reason);
  const decodeCheck = await preDecodeDimensionCheck(file);
  if (!decodeCheck.ok) return fail(decodeCheck.reason);
  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Failed to decode image'));
      img.src = url;
    });
  } catch (e) {
    URL.revokeObjectURL(url);
    return fail(e instanceof Error ? e.message : String(e));
  }
  // Decide the largest source this device should hold, then draw ONCE at that
  // size. The full-resolution pixels are never read into an ImageData buffer, so
  // a 48 MP phone photo cannot exhaust the renderer's memory before inference.
  const sourceScale = sourceScaleDecision(img.naturalWidth, img.naturalHeight);
  if (sourceScale.downscaled) log(sourceScale.reason);
  const dimCheck = validateDimensions(sourceScale.width, sourceScale.height);
  if (!dimCheck.ok) {
    URL.revokeObjectURL(url);
    return fail(dimCheck.reason);
  }
  const canvas = document.createElement('canvas');
  canvas.width = sourceScale.width;
  canvas.height = sourceScale.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  currentImageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  currentImage = img;

  // A reduced source is also the geometry the preview, tiled runs and the
  // before/after slider must use. Re-encode the reduced canvas once and drop the
  // full-resolution decode instead of keeping both.
  let displayUrl = url;
  let librarySource: Blob = file;
  if (sourceScale.downscaled) {
    const scaledBlob = await canvasToPngBlob(canvas);
    if (scaledBlob) {
      displayUrl = URL.createObjectURL(scaledBlob);
      librarySource = scaledBlob;
      URL.revokeObjectURL(url);
      currentImage = await loadImageElement(displayUrl);
    } else {
      currentImage = await loadImageElement(canvas.toDataURL('image/png'));
    }
  }

  // Keep the URL alive while the preview is on screen; release the previous one.
  if (currentObjectUrl) {
    URL.revokeObjectURL(currentObjectUrl);
  }
  currentObjectUrl = displayUrl;
  showInputImage(currentImage);
  // A new photo invalidates the previous job: bump the job id and cancel any
  // refinement still running for the old one, so its late result cannot paint
  // over this new job's preview.
  invalidateActiveJob();
  // A new photo invalidates the previous result and any error panel.
  clearOutput();
  studioSelectImage();
  hideRecovery();
  currentImageName = file.name || 'Photo';
  // Add the photo to the session library (a re-open of an existing entry passes
  // addToLibrary=false so it is not duplicated). The library owns its own blob
  // URL — separate from the preview URL, which is revoked on the next load.
  if (addToLibrary) {
    const libUrl = URL.createObjectURL(librarySource);
    const entryId = session.nextId;
    currentPhotoLibraryId = entryId;
    libraryBlobs.set(entryId, librarySource);
    const projectId = newProjectId();
    projectCreatedAt = Date.now();
    setActiveProjectId(projectId);
    libraryProjectIds.set(entryId, projectId);
    applySession({
      type: 'add',
      name: currentImageName,
      width: canvas.width,
      height: canvas.height,
      originalUrl: libUrl,
      createdAt: Date.now(),
    });
  } else {
    currentPhotoLibraryId = pendingLibraryEntryId;
    pendingLibraryEntryId = null;
    setActiveProjectId(
      currentPhotoLibraryId != null ? libraryProjectIds.get(currentPhotoLibraryId) ?? null : null,
    );
    projectCreatedAt = Date.now();
  }
  // Clear any previous error text so a successful load after a rejected one does
  // not leave a stale error on the stage line.
  // Choosing a local photo is the action, so it starts right away. A photo
  // opened from the Library or Bulk queue waits for the play button instead.
  if (autoProcess) {
    setStage(modelReady ? 'Removing the background…' : 'Photo ready — waiting for the model…');
    // Do not log the filename (MVP §8: no filenames, EXIF, or raw user input).
    log(`Loaded image: ${canvas.width}x${canvas.height}`);
    autoStartIfReady();
  } else {
    setStage('Photo ready — press play to remove the background.');
    log(`Loaded image: ${canvas.width}x${canvas.height} (waiting for the play button).`);
  }
  return true;
}

async function loadImageFromUrl(url: string): Promise<void> {
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error(`Failed to load ${url}`));
    img.crossOrigin = 'anonymous';
    img.src = url;
  });
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  currentImageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  currentImage = img;
  // The result editor's before/after slider needs the source pixels too.
  if (currentObjectUrl && currentObjectUrl !== url) URL.revokeObjectURL(currentObjectUrl);
  currentObjectUrl = url;
  projectCreatedAt = Date.now();
  setActiveProjectId(newProjectId());
  // A new photo invalidates the previous job (same guard as loadImageFromFile).
  invalidateActiveJob();
  showInputImage(img);
  log(`Loaded image from URL: ${url} (${canvas.width}x${canvas.height})`);
}

function waitForModel(): Promise<void> {
  if (modelReady) return Promise.resolve();
  if (modelError) return Promise.reject(new Error(modelError));
  return new Promise<void>((resolve, reject) => modelWaiters.push({ resolve, reject }));
}

function settleModel(error: string | null): void {
  modelLoadInFlight = false;
  updateConsoleBusy();
  if (error) {
    modelError = error;
  } else {
    modelReady = true;
    window.smokeModelReady = true;
  }
  for (const w of modelWaiters.splice(0)) {
    if (error) w.reject(new Error(error));
    else w.resolve();
  }
}

// A model download the worker stopped because the connection became metered. It
// is a pause, not a failure: reject the waiters so a run in flight settles, then
// re-arm the confirmation prompt so the user can resume on mobile data (or wait
// for Wi-Fi, which the periodic loop handles).
function handleModelCancel(reason = 'metered'): void {
  modelLoadInFlight = false;
  updateConsoleBusy();
  window.smokeModelPaused = true;
  setSelectorsDisabled(false);
  endProcPhase();
  if (reason === 'offline') {
    pendingModelResume = true;
    for (const w of modelWaiters.splice(0)) w.reject(new OfflinePauseError());
    log('Model download paused: offline. It will resume when the connection returns.');
    setStage('Offline — the model download will resume when you reconnect.');
    return;
  }
  for (const w of modelWaiters.splice(0)) w.reject(new MeteredPauseError());
  log('Model download paused: the connection switched to mobile data.');
  showMeteredPausePrompt();
}

// Distinguishes a deliberate metered pause from a real failure, so the run that
// was awaiting the model returns quietly instead of showing the error panel.
class MeteredPauseError extends Error {
  constructor() {
    super('Model download paused for a metered connection.');
    this.name = 'MeteredPauseError';
  }
}

class OfflinePauseError extends Error {
  constructor() {
    super('Model download paused while offline.');
    this.name = 'OfflinePauseError';
  }
}

function pauseModelForMetered(reason: string): void {
  if (!modelLoadInFlight) return;
  log(reason);
  worker?.postMessage({ kind: 'cancel-model', reason });
}

// The primary action is the upload itself: choosing a photo starts the run
// automatically, so there is no second button to press. A fatal model error is
// the one case where a photo must not silently start a run — the recovery panel
// offers the retry.
function autoStartIfReady(): void {
  if (currentImage && modelError === null) {
    void runSmoke();
  }
}

/**
 * The manual run: a photo opened from the Library or Bulk queue waits for this
 * play action, and the same action re-processes a finished cut-out with the
 * current engine settings.
 */
function startProcessing(): void {
  if (!currentImageData || studioView.running) return;
  flushDeferredNotice();
  setSidebarCollapsed(true);
  setStudioTab('step', true);
  void runSmoke();
}

let assetCacheListenerAttached = false;

async function initWorker(): Promise<void> {
  // Register the asset cache in the background. The model no longer waits for
  // the service worker to install and claim: the worker fetches the remote asset
  // URL directly (CORS + Range), and the SW cache is only the fallback path for
  // the same-origin URL.
  void ensureAssetCache(log).then((cacheStatus) => {
    if (cacheStatus !== 'controlling') return;
    void cachedAssetCount().then((cachedBefore) => {
      log(
        cachedBefore > 0
          ? `Asset cache ready (${cachedBefore} artifact(s) already on this device).`
          : 'Asset cache ready. First visit: the model downloads once and is kept on this device.',
      );
    });
  });
  if (!assetCacheListenerAttached) {
    assetCacheListenerAttached = true;
    onAssetCacheMessage((msg) => {
      if (msg.kind === 'asset-cached') log(`Cached for next visit: ${new URL(msg.url).pathname}`);
    });
  }
  if (ASSET_BASE) log('Heavy assets are served from the configured asset host.');

  // The worker owns the runtime and the model; do not import onnxruntime-web on
  // the main thread. It used to pull a second ORT bundle (and a duplicate 27 MB
  // jsep wasm) into the build before the worker had even started.
  log(
    `Inference capabilities: WebGPU=${webGpuUsable()}, WASM threads=${window.crossOriginIsolated === true}`,
  );

  // The model itself is loaded lazily through the metered-gated path
  // (`autoLoadModel` → the inference worker's `set-model`).

  // Classic worker (plain JS in /public) so onnxruntime-web's wasm loaders are
  // fetched as static files instead of being transformed by Vite. The runtime
  // bundle is chosen here: any selectable GPU adapter means the WebGPU-capable
  // ORT bundle (a ~26.5 MiB jsep wasm that hosts with a per-file cap cannot
  // serve). `ort.all.min.js` only fetches that jsep wasm when a webgpu session is
  // actually created, so the larger bundle costs nothing while the CPU runs; the
  // worker degrades a webgpu request to WASM with a clear message when the bundle
  // is absent. webGpuSelectable (not webGpuUsable) is used because the user can
  // switch to the GPU after boot, so the worker must already carry the backend.
  worker = createInferenceWorker();
}

function createInferenceWorker(): Worker {
  const runtimeQuery = webGpuSelectable() ? '?runtime=webgpu' : '';
  const w = new Worker('/inference-worker.js' + runtimeQuery, { type: 'classic' });
  // Without these a worker that fails to start (404 on the script, a failed
  // importScripts of the ORT runtime) posts nothing at all and the page waits on
  // its initial "Starting…" text forever.
  w.onerror = (e) => {
    workerFailed = true;
    error(`Inference worker failed to start: ${e.message || 'unknown worker error'}`, 'worker');
    settleModel('worker failed to start');
  };
  w.onmessageerror = () => {
    error('Inference worker sent a message that could not be deserialized', 'worker');
  };
  w.onmessage = (e: MessageEvent<WorkerProgressMessage>) => handleWorkerMessage(e.data);
  return w;
}

function handleWorkerMessage(msg: WorkerProgressMessage): void {
  workerResponded = true;
  if (msg.kind === 'loading-progress') {
    updateLoadProgress(msg);
  } else if (msg.kind === 'load-time') {
    const loadedModelId = msg.modelId ?? selectedModel?.id ?? 'unknown';
    log(`Model ready — provider ${msg.provider}`);
    loadTimeMs = msg.ms;
    log(`Model: ${loadedModelId}`);
    log(`Model load time: ${loadTimeMs.toFixed(1)} ms`);
    log(`Execution provider: ${msg.provider}`);
    if (msg.adapter) log(`GPU adapter: ${msg.adapter}`);
    // Structured diagnostics for the report: keep the adapter facts, the split
    // download/session timings, whether a WebGPU session actually built, and
    // why a GPU attempt fell back.
    lastAdapterDetails = msg.adapterDetails ?? null;
    downloadMs = msg.downloadMs ?? null;
    sessionInitMs = msg.sessionInitMs ?? null;
    webgpuSessionInitialized = msg.webgpuSessionInitialized === true;
    fallbackReason = msg.fallbackReason ?? null;
    window.smokeProvider = msg.provider;
    window.smokeModelId = loadedModelId;
    window.smokeModelSha256 = msg.sha256 ?? null;
    window.smokeModelVerified = msg.verified === true;
    if (msg.verified) log('Model SHA-256 verified.');
    announcedLog.push(msg.provider);
    updateEnginePill();
    // Model loading is done.
    hideRecovery();
    setConsoleStatus(
      currentImageData ? 'Removing the background…' : 'Model ready — choose a photo',
      false,
    );
    setSelectorsDisabled(false);
    settleModel(null);
    noteSelectedModelReady(loadedModelId);
  } else if (msg.kind === 'model-persisted') {
    log('Model saved on this device for the next visit.');
  } else if (msg.kind === 'adapter-warning') {
    log(`WARNING: ${msg.message}`);
  } else if (msg.kind === 'provider-restart') {
    // The worker aborted a GPU run and refused to reuse its own (possibly
    // corrupted) ORT module. Continue on a fresh worker instead of rebuilding
    // inside the old one.
    void restartOnFreshWorker(msg);
  } else if (msg.kind === 'inference-time') {
    const pending = pendingRuns.get(msg.runId);
    pendingRuns.delete(msg.runId);
    // A completed inference means a provider actually executed the model.
    inferenceRan = true;
    if (actualProvider === 'none') {
      actualProvider = window.smokeProvider === 'webgpu' ? 'webgpu' : 'wasm';
    }
    updateEnginePill();
    if (!pending) return;
    timings.push(msg.ms);
    log(`Inference ${timings.length}: ${msg.ms.toFixed(1)} ms`);
    pending.resolve(msg.ms);
  } else if (msg.kind === 'result-ready') {
    const tiled = msg.runId !== undefined ? tiledRuns.get(msg.runId) : undefined;
    if (tiled) handleTiledResultReady(msg, tiled.state, tiled.tileIndex);
    else handleResultReady(msg);
  } else if (msg.kind === 'error') {
    if (msg.cancelled) {
      // A deliberate stop (metered switch or offline). Not a failure: the page
      // pauses instead of showing an error recovery, and resumes by itself.
      handleModelCancel(msg.message);
      return;
    }
    if (navigator.onLine === false && classifyError(msg.message) === 'download') {
      // The network disappeared mid-download. Keep the partial bytes and wait
      // for the online event instead of showing a reload/try-again panel.
      pendingModelResume = true;
      modelLoadInFlight = false;
      updateConsoleBusy();
      window.smokeModelPaused = true;
      setSelectorsDisabled(false);
      endProcPhase();
      for (const w of modelWaiters.splice(0)) w.reject(new OfflinePauseError());
      setStage('Offline — the model download will resume when you reconnect.');
      log('Model download interrupted: offline. Partial bytes are kept; the download resumes automatically.');
      return;
    }
    // Errors tied to a run are delivered through that run's promise, so the
    // caller reports them once. Anything else is surfaced here.
    if (msg.runId !== undefined) failPendingRuns(new Error(msg.message));
    else error(msg.message, msg.fatal ? classifyError(msg.message) : 'generic');
    studioError();
    if (msg.fatal) {
      settleModel(msg.message);
      setSelectorsDisabled(false);
    }
    // A run-level failure (e.g. an allocation error) is handled by the worker
    // restarting on a fresh CPU worker, so the app stays usable.
  }
}

// Progressive-refinement state. `activeJobId` identifies the current job; every
// async step checks it before touching the UI, so a stale job (a superseded
// upload, or a refinement reply that arrives after a newer run started) can never
// overwrite a newer job's preview. It is bumped on every new upload.
let activeJobId = 0;
// The run id of the inference currently in flight, so `result-ready` can reject a
// superseded run's late result. Set when the run is posted (runOneInference).
let currentRunId = -1;
const refineConfig: FastRefinementConfig = refinementConfigFromParams(urlParams);
const refinementRunner = new RefinementRunner();

// ——— Tiled inference ———
// The tile grid the *next* run uses: 1 = off (a single full-image pass). Read
// from the sidebar select (and the ?tiles= override). The plan and the stitcher
// are created fresh per run so a grid change never mixes two runs' tiles.
let tileGrid: TileGrid = initTileGrid();
function initTileGrid(): TileGrid {
  const fromUrl = urlParams.get('tiles');
  if (fromUrl !== null && /^[1-4]$/.test(fromUrl)) return Number(fromUrl) as TileGrid;
  const pref = loadPref<number>('remove-bg:tiles', (v): v is number => v === 1 || v === 2 || v === 3 || v === 4);
  return (pref as TileGrid | null) ?? 1;
}
// The tiles of the run in flight, keyed by runId, so a `result-ready` message
// can be routed to the stitcher rather than the single-image path. One shared
// state object covers all tiles of a tiled run; `tileIndex` is the tile this
// particular run id carries.
interface TiledRunState {
  plan: ReturnType<typeof planTiles>;
  stitcher: TileStitcher;
  /** The tile's own pixels, kept so a GPU-abort retry can re-post the same tile. */
  tiles: ImageData[];
  /** Tiles whose result has landed. */
  done: number;
  total: number;
  jobId: number;
  image: ImageData;
  size: string;
  postprocessStart: number;
}
const tiledRuns = new Map<number, { state: TiledRunState; tileIndex: number }>();
// Per-run stage timings, captured for the smoke harness (window.smokeRefineStages).
let smokeRefineStages: Record<string, unknown> | null = null;

// A job is "settled" once it has produced its final preview or failed; the
// Stage-1 preview is only an interim step. The smoke harness waits on this so it
// exports the refined result rather than the interim preview.
const jobSettleWaiters: Array<() => void> = [];
let lastJobSettled = true;
function markJobSettled(): void {
  lastJobSettled = true;
  for (const w of jobSettleWaiters.splice(0)) w();
}
function waitForJobSettled(): Promise<void> {
  if (lastJobSettled) return Promise.resolve();
  return new Promise((resolve) => jobSettleWaiters.push(resolve));
}

// Starts a new job: bump the id (so any in-flight async work for the previous
// job is ignored when it settles) and cancel any refinement still running. A
// superseded job never settles the waiters, so a stale run cannot end a newer
// run's wait early.
function invalidateActiveJob(): void {
  activeJobId += 1;
  refinementRunner.cancel();
  markJobSettled();
}

// A worker `result-ready` message. Progressive refinement splits this into two
// visible beats:
//   Stage 1 (here): reconstruct the soft mask at the original resolution, run the
//     flood-fill recovery, apply the user's threshold/feather, and composite an
//     *initial* preview that is shown immediately and is exportable.
//   Stages 2-4 (refineAndFinalize): refine the soft mask (guided filter + cleanup)
//     off the main thread and atomically swap in the sharper result.
// The refinement is never a prerequisite: a failure or cancellation leaves the
// initial preview on screen.
function handleResultReady(msg: Extract<WorkerProgressMessage, { kind: 'result-ready' }>): void {
  // A late result from a superseded run must not paint over a newer job.
  if (msg.runId !== undefined && msg.runId !== currentRunId) {
    log('Ignoring a superseded run\'s result.');
    return;
  }
  if (!currentImageData) {
    log('WARNING: got a result with no loaded image; ignoring');
    return;
  }
  const image = currentImageData;
  const jobId = activeJobId;
  // Raw-mask statistics for the diagnostic report, computed here from the
  // model's ORIGINAL floating-point output (msg.mask), before probability
  // conversion, cropping, upscaling, recovery, thresholding, feathering, or
  // refinement — so the report reflects what the model produced, not the
  // post-processed image. The mask is read-only and never mutated.
  lastRawMaskStats = rawMaskStats(msg.mask, msg.inputSize ?? MODEL_SIZE, msg.inputSize ?? MODEL_SIZE);
  log(`Raw mask: ${formatRawMaskStats(lastRawMaskStats)}.`);
  if (isSuspectRawMask(lastRawMaskStats)) {
    log(
      'WARNING: the raw mask is not bimodal — the cut-out may look washed out. ' +
        'Use Copy report in the Console header for the details.',
    );
  }
  // The inference is done; the remaining work is mask reconstruction/refinement
  // and compositing, which have no measurable percentage of their own.
  beginProcPhase('finalize', phaseExpectedMs('finalize', 0));
  refreshProcPercent();
  setConsoleStatus('Building your preview…', true);
  const postprocessStart = performance.now();
  // The worker reports the model's actual input size so a per-model input change
  // (e.g. a 384 variant) never mis-scales the mask. The mask covers the
  // letterboxed content rect inside that square (the same geometry the
  // pre-processing used), so crop the padding away before upscaling.
  const inputSize = msg.inputSize ?? MODEL_SIZE;
  const rect = letterboxRect(image.width, image.height, inputSize);
  const rawMask = probabilityToMask(msg.mask);
  lastRawMask = {
    bytes: new Uint8Array(rawMask),
    width: inputSize,
    height: inputSize,
    inputSize,
  };
  const maskU8 = cropLetterboxMask(rawMask, inputSize, rect);
  const upscaled = upscaleMask(maskU8, rect.width, rect.height, image.width, image.height);
  // The model occasionally floods the whole frame (keeps the background
  // attached). Detect that and recover a real cut-out from the border-connected
  // background before compositing. See mask-recovery.ts. This runs on the raw
  // model mask so the user's threshold/feather below still applies to the
  // recovered result.
  // Keep the cropped float mask: it is the input to refinement (Stages 2-4).
  const croppedFloat = cropMaskFloat(msg.mask, inputSize, rect);
  const size = `${image.width}x${image.height}`;
  compositeAndRefine(jobId, image, upscaled, croppedFloat, rect, size, postprocessStart);
}

/**
 * Shared Stage-1 → refinement → composite path, used by both the single-image
 * run and the tiled run. `fullResMask` is the soft mask at the *original* image
 * resolution (already upscaled for a single run, stitched for a tiled run);
 * `croppedFloat` is the same mask in the geometry the refinement stage expects
 * (the model-input crop for a single run, the whole image for a tiled run).
 */
function compositeAndRefine(
  jobId: number,
  image: ImageData,
  fullResMask: Uint8ClampedArray,
  croppedFloat: Float32Array,
  rect: { width: number; height: number },
  size: string,
  postprocessStart: number,
): void {
  const { mask: recoveredMask, recovered } = recoverForegroundMask(image, fullResMask, {
    minIslandFraction: islandFraction(refineConfig.cleanup.islandCleanup),
  });
  if (recovered) {
    log('Model kept the whole frame; recovered the subject from the background edges.');
  }
  maskRecoveryTriggered = recovered;
  // Apply the user's mask threshold/feather at full destination resolution (the
  // values are percentages/pixels of the *output* mask).
  const stage1Mask = applyMaskAdjust(
      sharpenAlphaTransition(recoveredMask),
      image.width,
      image.height,
      maskAdjust,
    );
  const guide = lumaFromRgba(image.data);
  const refineEnabled = refineConfig.enabled;
  // Refinement must operate on the same mask Stage 1 painted, so a flood-fill
  // recovery is not silently discarded when the final result is rebuilt. The
  // recovered mask is at the *original* resolution (whole-image geometry), so
  // feed it as the refine input directly; otherwise keep the letterbox-cropped
  // float mask, which the refinement stage resizes up to the original size.
  const refineInput = recovered
    ? { mask: bytesToAlpha(recoveredMask), width: image.width, height: image.height }
    : { mask: croppedFloat, width: rect.width, height: rect.height };
  composeResult(image, stage1Mask)
    .then(({ canvas, preview }) => {
      if (jobId !== activeJobId) return;
      // Time to the first composited preview (mask reconstruction + composite);
      // refinement time, when enabled, is added by refineAndFinalize.
      postprocessingMs = performance.now() - postprocessStart;
      // Paint the Stage-1 preview immediately (finishResult shows the Result tab
      // and enables export). With refinement enabled this is the interim beat;
      // disabled, it is the settled result.
      finishResult(canvas, preview, size, refineEnabled ? 'preview' : 'final', stage1Mask);
      if (!refineEnabled) return;
      return refineAndFinalize(jobId, image, refineInput.mask, refineInput.width, refineInput.height, guide, size, postprocessStart, recovered);
    })
    .catch((err) => {
      if (jobId !== activeJobId) return;
      endProcPhase();
      markJobSettled();
      error(`Could not compose the cut-out: ${err instanceof Error ? err.message : String(err)}`);
    });
}

// ——— Tiled inference ———
// The grid is a property of the *image*, not the model, so the plan and stitcher
// are rebuilt for every tiled run. The tiles are run one after another (a single
// 512px run at a time, so peak memory stays flat) and each result is stitched in
// as it lands. When every tile is in, the stitched soft mask flows through the
// exact same Stage-1 → refinement → composite path as a single run.

/** The mask at the original image size, for one tile, from the worker's mask. */
function tileMaskToFullRes(
  plan: ReturnType<typeof planTiles>,
  tileIndex: number,
  mask: Float32Array,
  inputSize: number,
): Float32Array {
  const tile = plan.tiles[tileIndex];
  const rect = letterboxRect(tile.width, tile.height, inputSize);
  const cropped = cropMaskFloat(mask, inputSize, rect);
  return resizeMaskFloat(cropped, rect.width, rect.height, tile.width, tile.height, 'bilinear');
}

function handleTiledResultReady(
  msg: Extract<WorkerProgressMessage, { kind: 'result-ready' }>,
  tiled: TiledRunState,
  tileIndex: number,
): void {
  if (msg.runId === undefined) return;
  if (tiled.jobId !== activeJobId) {
    tiledRuns.delete(msg.runId);
    return;
  }
  const inputSize = msg.inputSize ?? MODEL_SIZE;
  const full = tileMaskToFullRes(tiled.plan, tileIndex, msg.mask, inputSize);
  tiled.stitcher.add(tileIndex, full);
  tiled.done += 1;
  tiledRuns.delete(msg.runId);
  if (tiled.done < tiled.total) return;

  // Every tile is in: stitch to the full-resolution soft mask and hand off.
  const stitched = tiled.stitcher.result();
  // The inference is done; the remaining work is mask reconstruction/refinement
  // and compositing, which have no measurable percentage of their own (mirrors
  // the single-run path in handleResultReady).
  beginProcPhase('finalize', phaseExpectedMs('finalize', 0));
  refreshProcPercent();
  setConsoleStatus('Building your preview…', true);
  // There is no single raw model mask for a tiled run, so the report's raw-mask
  // section reflects the stitched soft mask (which is what the model produced,
  // combined). Recorded before recovery/threshold/refinement, like the single run.
  lastRawMaskStats = rawMaskStats(stitched, tiled.image.width, tiled.image.height);
  log(`Stitched mask: ${formatRawMaskStats(lastRawMaskStats)}.`);
  // The refinement stage expects the mask in the guide's geometry. For a tiled
  // run the whole image is the guide, so the stitched mask is already in the
  // right shape (and no letterbox crop applies).
  const rect = { width: tiled.image.width, height: tiled.image.height };
  const stitchedBytes = alphaToBytes(stitched);
  log(`Tiled mask stitched from ${tiled.total} tiles (${tiled.plan.grid}x${tiled.plan.grid}).`);
  compositeAndRefine(
    tiled.jobId,
    tiled.image,
    stitchedBytes,
    stitched,
    rect,
    tiled.size,
    tiled.postprocessStart,
  );
}

// Runs a whole tiled inference: one worker run per tile, awaited in order so the
// worker never holds more than one tile's tensors. The composite happens in
// handleTiledResultReady once the last tile lands.
async function runTiledInference(image: ImageData): Promise<void> {
  // Tiled runs have no single model-input mask; persist the stitched full-res
  // mask instead (see persistActiveProject).
  lastRawMask = null;
  const plan = planTiles(image.width, image.height, tileGrid);
  const stitcher = new TileStitcher(image.width, image.height, plan);
  const jobId = activeJobId;
  const postprocessStart = performance.now();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const tiles: ImageData[] = [];
  for (const tile of plan.tiles) {
    canvas.width = tile.width;
    canvas.height = tile.height;
    ctx.drawImage(
      currentImage!,
      tile.x, tile.y, tile.width, tile.height,
      0, 0, tile.width, tile.height,
    );
    tiles.push(ctx.getImageData(0, 0, tile.width, tile.height));
  }
  const state: TiledRunState = {
    plan,
    stitcher,
    tiles,
    done: 0,
    total: plan.tiles.length,
    jobId,
    image,
    size: `${image.width}x${image.height}`,
    postprocessStart,
  };
  log(`Tiled inference: ${plan.grid}x${plan.grid} = ${plan.tiles.length} tiles.`);
  for (let i = 0; i < plan.tiles.length; i++) {
    if (jobId !== activeJobId) return;
    const runId = nextRunId++;
    currentRunId = runId;
    tiledRuns.set(runId, { state, tileIndex: i });
    await new Promise<number>((resolve, reject) => {
      pendingRuns.set(runId, { resolve, reject });
      postRunMessage(runId, state.tiles[i]);
    });
  }
}

// Stages 2-4: refine the soft mask and, on success, swap in the sharper result
// atomically. Any failure or cancellation keeps the initial preview.
async function refineAndFinalize(
  jobId: number,
  image: ImageData,
  refineMaskFloat: Float32Array,
  refineMaskWidth: number,
  refineMaskHeight: number,
  guide: Float32Array,
  size: string,
  postprocessStart: number,
  despeckleAfterRefine: boolean,
): Promise<void> {
  setConsoleStatus('Refining edges…', true);
  const t0 = performance.now();
  try {
    const outcome = await refinementRunner.refine({
      jobId,
      guide,
      mask: refineMaskFloat,
      maskWidth: refineMaskWidth,
      maskHeight: refineMaskHeight,
      width: image.width,
      height: image.height,
      config: refineConfig,
    });
    if (jobId !== activeJobId) return; // superseded: drop silently
    if ('cancelled' in outcome) return; // a newer job owns the UI now
    // The refinement returns a soft float alpha; apply the user's
    // threshold/feather, then composite. The flood-fill recovery guard was
    // already applied to the input mask (see compositeAndRefine), so the refined
    // alpha is derived from the recovered mask and is not re-run here.
    let refinedMask = applyMaskAdjust(
        sharpenAlphaTransition(alphaToBytes(outcome.alpha)),
        image.width,
        image.height,
        maskAdjust,
      );
    // Refinement re-grows small islands from the soft alpha, so the recovery's
    // despeckle has to run again on its output — and only for a recovery, so a
    // model mask is never altered.
    if (despeckleAfterRefine) {
      refinedMask = despeckleRecoveredMask(
        refinedMask,
        image.width,
        image.height,
        islandFraction(refineConfig.cleanup.islandCleanup),
      );
    }
    const { canvas, preview } = await composeResult(image, refinedMask);
    if (jobId !== activeJobId) return;
    refinementSucceeded = true;
    // Full post-processing time: mask reconstruction + Stage-1 composite + refine.
    postprocessingMs = performance.now() - postprocessStart;
    finishResult(canvas, preview, size, 'final', refinedMask);
    const { timings } = outcome;
    smokeRefineStages = { ...timings, finalizeMs: performance.now() - t0 };
    log(
      `Refined edges: mask ${timings.workWidth}x${timings.workHeight} in ` +
        `${timings.totalMs.toFixed(0)} ms (upscale ${timings.upscaleMs.toFixed(0)}, ` +
        `filter ${timings.refineMs.toFixed(0)}, cleanup ${timings.cleanupMs.toFixed(0)}).`,
    );
  } catch (err) {
    if (jobId !== activeJobId) return;
    // Refinement is an enhancement: keep the initial preview and report the
    // failure in the log, without an error recovery panel (the result is usable).
    refinementSucceeded = false;
    endProcPhase();
    log(
      `WARNING: edge refinement failed (${err instanceof Error ? err.message : String(err)}); showing the initial preview.`,
    );
    setConsoleStatus('Done — download your image below.', false);
    studioResult();
    markJobSettled();
  }
}

// Paints a freshly composited result: the compare view, the preview, the download
// link and the step list, then reports how much of the frame stayed opaque so a
// blank or a fully-kept result is called out rather than shown silently.
// `phase` is 'preview' for the interim Stage-1 cut-out (which stays on the Result
// tab but keeps the job marked as running) or 'final' for the settled result.
function finishResult(
  canvas: HTMLCanvasElement,
  preview: HTMLCanvasElement,
  size: string,
  phase: 'preview' | 'final' = 'final',
  mask: Uint8ClampedArray | null = null,
): void {
  // A fresh inference replaces the pixels, so the editable text layer is gone
  // (the user can add text again to the new cut-out).
  clearTextSession();
  const ctx = canvas.getContext('2d')!;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const alpha = outputAlphaStats(data, 4, 3);
  const verdict = classifyOutputAlpha(alpha);
  // Crop the result canvas to the tight bounding box of the alpha channel
  // so the product layer dimensions match the product contour, not the original
  // image. A washed result carries a faint whole-frame ghost; a stricter floor
  // keeps that haze out of the product bounds the resize tool reports.
  const bboxThreshold = verdict === 'washed' ? PRODUCT_BBOX_ALPHA_THRESHOLD : 1;
  const { canvas: croppedCanvas } = cropCanvasToAlphaBBox(canvas, bboxThreshold);
  const { canvas: croppedPreview } = cropCanvasToAlphaBBox(preview, bboxThreshold);
  
  lastResultCanvas = croppedCanvas;
  productOffset = { x: 0, y: 0 };
  lastPreviewCanvas = croppedPreview;
  lastResultImageData = currentImageData;
  resultCompareBeforeUrl = null;
  // The mask is optional (a preview or a worker path may not return one), but
  // retouch needs the alpha channel; derive it from the canvas when absent.
  lastResultAlpha = mask ? new Uint8ClampedArray(mask) : alphaBytesFromCanvas(croppedCanvas);
  resultRevision += 1;
  scenePanel.refreshProduct(true);
  // Add (or update) this run's session-library entry with the pixels shown.
  storeLibraryResult(croppedCanvas);

  // The compare view pairs the original photo with the current composite.
  // Preview + compare "after" are painted from the stored cut-out onto the chosen
  // background; the download link follows the chosen format.
  renderResultPreview();
  applyFormatUi();

  outputSection.hidden = false;
  updateDownloadUi();
  // The export dimensions are the original dimensions; refinement never
  // downscales the export.
  if (phase === 'final') {
    setConsoleStatus('Done — download your image below.', false);
    endProcPhase();
    studioResult();
    markJobSettled();
    queuePersistProject(canvas, mask);
    resetPhotoHistory('Cut-out');
  } else {
    // The Stage-1 preview is already exportable; only the label differs.
    setConsoleStatus('Preview ready — refining edges…', true);
    studioPreview();
  }
  // Record the settings this cut-out was produced with; changing them later
  // reveals the re-process button.
  resultSettingsKey = engineSettingsKey();
  updateReprocessButton();

  const pct = (alpha.opaqueFraction * 100).toFixed(1);
  // A valid, displayable result exists now. The client de-duplicates, so the
  // interim preview and the refined final emit a single success per run. A
  // restored workspace did not run the model, so it is not a new success.
  if (!restoringWorkspace) trackProcessingSucceeded();
  log(`Rendered cut-out (${size}) as ${exportFormatInfo(exportFormat).label} on a ${describeChoice(background)} background, ${pct}% opaque.`);
  log(`Output alpha: ${formatOutputAlphaStats(alpha)}.`);
  // A faint whole-frame wash (the ghost), a fully transparent frame, or a frame
  // that kept everything are all named here, so a bad result is never shown
  // silently — and the ghost is no longer mislabelled "fully transparent".
  const warning = outputAlphaWarning(verdict);
  if (warning) log(`WARNING: ${warning}`);
  // Advise tiling when it would sharpen THIS image (a wide, soft edge on a photo
  // the model must upscale a lot) and the user has not already enabled it. The
  // advice is shown in the sidebar, never as a toast.
  if (phase === 'final') maybeRecommendTiling(transitionBandFraction(data, 4, 3));
}

// The tiling recommendation for the photo on screen, kept so the sidebar hint can
// show it. Recomputed on every final result; null when tiling is not advised (or
// already on), which is what hides the hint.
let tilingAdvice: { reason: string; grid: TileGrid } | null = null;
// The photo the advice belongs to. A new photo clears the advice, so a stale
// recommendation from the previous image never lingers in the panel.
let tilingAdviceFor: string | null = null;

// Decide whether tiling would sharpen the current photo, and record it for the
// sidebar hint. Deliberately NOT a toast: an interruption on every large photo
// would nag, so the advice lives in the tiling field's own info panel, where a
// user who wants it will look. `softEdgeShare` is the measured soft-edge fraction
// of the first mask — the one signal that separates "this edge is blurry" from
// "this edge is already crisp", so it is what keeps the advice from firing on
// every image.
function maybeRecommendTiling(softEdgeShare: number): void {
  if (!currentImageData || tileGrid > 1) {
    tilingAdvice = null;
    return;
  }
  const rec = recommendTiling({
    imageWidth: currentImageData.width,
    imageHeight: currentImageData.height,
    softEdgeShare,
  });
  tilingAdviceFor = `${currentImageData.width}x${currentImageData.height}`;
  tilingAdvice = rec.recommended ? { reason: rec.reason, grid: rec.suggestedGrid } : null;
  applyTilingUi();
  if (rec.recommended) log(`Tiling suggestion: ${rec.reason}`);
}

function setSelectorsDisabled(disabled: boolean): void {
  // The runtime toggle is usable whenever the GPU path is reachable (an adapter
  // exists AND this host serves the WebGPU bundle), even if the CPU is the better
  // default; the user may still choose the GPU. It stays disabled when no GPU
  // path exists at all, so a locked/unlocked state never exposes a dead control.
  providerToggle.disabled = disabled || (!webGpuSelectable() && !forcedProvider);
}

// What to send as the worker's `forceProvider` for a UI-selected provider.
// A UI 'wasm' choice is explicit (skip the GPU entirely). A UI 'webgpu' choice
// (only offered when a GPU adapter exists) lets the worker try GPU with its safe
// automatic WASM fallback. Only the ?provider= override forces a single
// provider with no fallback.
function providerForce(provider: 'webgpu' | 'wasm'): string | undefined {
  if (forcedProvider) return forcedProvider;
  return provider === 'wasm' ? 'wasm' : undefined;
}

// A GPU run that failed mid-execution forces one retry on a brand-new worker,
// pinned to the CPU. The override is consumed (cleared) by that worker's load, so
// the user's provider choice still governs every later load.
let overrideProvider: 'webgpu' | 'wasm' | null = null;

function providerForceFor(provider: 'webgpu' | 'wasm'): string | undefined {
  if (overrideProvider) return overrideProvider;
  return providerForce(provider);
}

/** Posts a set-model to the worker for the current selection and arms the
 *  no-response watchdog. The model load itself resolves through waitForModel. */
function loadSelectedModel(): void {
  if (!selectedModel || !worker) return;
  // A worker that failed to start is not a model-loading problem: keep its error
  // on screen instead of overwriting it with a load that can never finish.
  if (workerFailed) return;
  if (modelLoadInFlight) return;
  modelLoadInFlight = true;
  updateConsoleBusy();
  modelReady = false;
  modelError = null;
  window.smokeModelReady = false;
  window.smokeModelPaused = false;
  window.smokeModelId = selectedModel.id;
  window.smokeProvider = selectedProvider;
  const directModelUrl = pendingModelDirectUrl
    ? pendingModelDirectUrl
    : /^https?:/i.test(selectedModel.url)
      ? selectedModel.url
      : ASSET_BASE
        ? assetUrl(selectedModel.url)
        : null;
  window.smokeModelUrl = selectedModel.url;
  window.smokeModelDirectUrl = directModelUrl;
  window.smokeModelSha256 = selectedModel.sha256 ?? null;
  window.smokeModelVerified = false;
  workerResponded = false;
  resetProgressClock();
  hideRecovery();
  setConsoleStatus(`Loading model ${selectedModel.id}…`, true);
  log(
    `Loading model: ${selectedModel.id} (${selectedModel.url})` +
      (directModelUrl ? ` — direct ${directModelUrl}` : ''),
  );
  const force = providerForceFor(selectedProvider);
  if (overrideProvider) {
    log(`Provider forced to: ${overrideProvider} (retry after a GPU failure)`);
    overrideProvider = null;
  } else if (forcedProvider) log(`Provider forced to: ${forcedProvider} (from ?provider=)`);
  else if (force === 'wasm') log('Provider: CPU (WASM)');
  setSelectorsDisabled(true);
  const deviceMobile = readDeviceMobile();
  const localBytes = pendingModelBytes;
  pendingModelBytes = null;
  const message = {
    kind: 'set-model',
    modelUrl: selectedModel.url,
    // The worker tries this absolute URL first so the model no longer waits for
    // the service worker to install/claim; a failure falls back to modelUrl.
    directModelUrl,
    // Pins the on-device cache to this manifest revision and is verified before
    // the session is built.
    sha256: selectedModel.sha256,
    inputSize: selectedModel.inputSize,
    outputIsProbability: selectedModel.outputIsProbability,
    outputNormalization: selectedModel.outputNormalization,
    forceProvider: force,
    modelId: selectedModel.id,
    // Present only for "Load model from file": the worker verifies these bytes
    // against sha256 and caches them under the canonical URL key.
    bytes: localBytes ?? undefined,
    // Lets the worker use a shorter warm-run watchdog on a phone (see
    // MOBILE_WEBGPU_TIMEOUT_MS in public/inference-worker.js).
    mobile: deviceMobile,
    // Warm the GPU only for an adapter classifyGpuAdapter() approved; a forced
    // or unverified adapter must not run an extra inference by default.
    warmup: webGpuUsable(),
    lowMemory:
      deviceMobile ||
      ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4,
  };
  // A local file is transferred instead of copied: a 471 MB structured clone
  // would double peak memory for no reason.
  if (localBytes) worker.postMessage(message, [localBytes]);
  else worker.postMessage(message);

  // The worker answers a set-model with a 'queued' progress message immediately,
  // so silence here means it never started. Say so instead of leaving the stage
  // line on "Starting…" with nothing in the log.
  setTimeout(() => {
    if (workerResponded || modelReady || modelError) return;
    setConsoleStatus('No response from the background-removal engine', false);
    log(
      `WARNING: the inference worker has not responded in ${WORKER_START_TIMEOUT_MS / 1000}s. ` +
        'Its script or the ONNX Runtime files may have failed to load; check the browser console.',
    );
    setSelectorsDisabled(false);
    showRecovery(
      'worker',
      'The background-removal engine did not respond. Reload the page, then try again.',
    );
  }, WORKER_START_TIMEOUT_MS);
}

// ——— Model/provider selection UI ———
// Only one model is served (the smallest; the larger variants were the same
// graph with more weight precision and no visible difference), so the UI shows
// its name rather than a dropdown. The runtime is chosen automatically and can
// be overridden in Advanced options.

// Whether the GPU path is the *default*. Both gates matter: exposing an adapter
// means nothing if the worker can't import a runtime that knows the webgpu
// backend, and `gpuState.available` is already false for software/known-slow
// adapters (see provider-gate.ts), so a "fake GPU" never becomes the default.
function webGpuUsable(): boolean {
  return gpuState?.available === true && runtimeHasWebGpuBundle;
}

// Whether the GPU can be *chosen at all*: an adapter exists and this host serves
// the WebGPU-capable bundle. A software/known-slow adapter is still selectable —
// the user is warned of the trade-off (see warnOnGpuChoice) instead of being
// blocked.
function webGpuSelectable(): boolean {
  return gpuState?.adapterPresent === true && runtimeHasWebGpuBundle;
}

// The header chip reports the runtime that is actually executing (falling back to
// the selected one before the worker has reported), in plain CPU/GPU terms.
// Clicking it swaps that runtime label for the live engine-usage percentage and
// back, so the chip doubles as a quick CPU/GPU load readout.
let enginePillShowsPercent = false;

function updateEnginePill(): void {
  if (!enginePillEl) return;
  const reported = window.smokeProvider;
  const runtime =
    actualProvider === 'webgpu' || actualProvider === 'wasm'
      ? actualProvider
      : reported === 'webgpu' || reported === 'wasm'
        ? reported
        : selectedProvider;
  enginePillEl.dataset.runtime = runtime;
  enginePillEl.dataset.busy = String(studioView.running);
  const runtimeLabel = runtime === 'webgpu' ? 'GPU' : 'CPU';
  const label = enginePillShowsPercent ? `${Math.round(engineLoadPercent)}%` : runtimeLabel;
  if (enginePillLabelEl) enginePillLabelEl.textContent = label;
  enginePillEl.setAttribute(
    'aria-label',
    enginePillShowsPercent
      ? `Execution runtime: ${runtimeLabel}, usage ${Math.round(engineLoadPercent)}%`
      : `Execution runtime: ${runtimeLabel}`,
  );
  enginePillEl.title = enginePillShowsPercent
    ? `${Math.round(engineLoadPercent)}% ${runtimeLabel} usage — click to show the runtime`
    : studioView.running
      ? `Running on ${runtimeLabel}`
      : `Active execution runtime: ${runtimeLabel}`;
}

// 100 ms samples with momentum: the readout starts at 0% when idle and glides
// toward the engine's real utilisation instead of jumping in tens. Model
// loading is not a photo run: counting it made the chip show 100% as soon as the
// Studio opened, before any image work.
window.setInterval(() => {
  const busy = studioView.running || studioView.refining;
  engineLoadPercent = sampleRuntimeLoad(engineLoad, busy);
  if (enginePillShowsPercent) updateEnginePill();
}, RUNTIME_LOAD_SAMPLE_MS);

// The chip is a status toggle, not a menu: each click swaps the runtime name
// for the live usage percentage and back.
enginePillEl?.addEventListener('click', (event) => {
  event.stopPropagation();
  enginePillShowsPercent = !enginePillShowsPercent;
  updateEnginePill();
});

function announceModel(): void {
  if (!selectedModel) return;
  const sizeMb = (selectedModel.size / 1048576).toFixed(0);
  log(`Model: ${selectedModel.label} — ${sizeMb} MB download, cached after the first visit`);
}

// The engine picker lists the free model plus every VIP demo pack. Selecting a
// pack that is not cached opens a confirmation; confirming downloads it through
// the worker's normal resumable/verified path and then makes it the active model.
let vipDownloadStatus: { id: string; text: string } | null = null;
const downloadedVipIds = new Set<string>();
let pendingVipModel: VipModelPlan | null = null;
let bypassDownloadPromptOnce = false;
// Bytes the user picked from disk. Sent with the next set-model so the worker
// verifies them against the published SHA-256 and installs them under the same
// canonical cache key a network download would use.
let pendingModelBytes: ArrayBuffer | null = null;
// One-shot fetch target for a gated pack: the Worker's token URL, while the
// model's own URL stays the stable on-device cache key.
let pendingModelDirectUrl: string | null = null;

function vipEngineModel(plan: VipModelPlan, url: string = plan.url): ModelManifestEntry {
  return {
    id: plan.id,
    file: url,
    url,
    size: plan.weightsBytes,
    sha256: plan.sha256,
    label: `${plan.label} (VIP demo)`,
    description: `${plan.task} · ${plan.license} · ${plan.sourceLabel}`,
    inputSize: plan.inputSize,
    outputIsProbability: plan.outputNormalization === 'none',
    normalization: plan.normalization,
    outputNormalization: plan.outputNormalization,
  };
}

function freeManifestModel(): ModelManifestEntry | null {
  if (selectedModel && !vipModelById(selectedModel.id)) return selectedModel;
  return models.find((model) => model.default) ?? models[0] ?? null;
}

function activeVipPlan(): VipModelPlan | null {
  return selectedModel ? (vipModelById(selectedModel.id) ?? null) : null;
}

function fillModelSelect(select: HTMLSelectElement): void {
  const freeModel = freeManifestModel();
  select.innerHTML = '';
  if (freeModel) {
    const option = new Option(
      `Free · ${freeModel.label} · ${formatVipBytes(freeModel.size)}`,
      freeModel.id,
      freeModel.id === selectedModel?.id,
      freeModel.id === selectedModel?.id,
    );
    option.dataset.sizeBytes = String(freeModel.size);
    select.append(option);
  }
  // Smallest download first, so the list reads from the lightest pack to the
  // heaviest instead of the catalogue's flagship-first order.
  const ordered = [...VIP_MODELS].sort((a, b) => a.weightsBytes - b.weightsBytes);
  for (const model of ordered) {
    const onDevice = downloadedVipIds.has(model.id);
    const option = new Option(
      `♛ ${model.label} — ${model.task} · ` +
        `${formatCreditCents(model.demoRateCents)}/img · ` +
        `${formatVipBytes(model.weightsBytes)}` +
        (onDevice ? ' ✓ on device' : ' download'),
      model.id,
      model.id === selectedModel?.id,
      model.id === selectedModel?.id,
    );
    option.dataset.sizeBytes = String(model.weightsBytes);
    select.append(option);
  }
  select.disabled = !freeModel;
  select.value = selectedModel?.id ?? freeModel?.id ?? '';
}

function renderModelPicker(): void {
  const select = document.getElementById('vipModelSelect') as HTMLSelectElement | null;
  const summary = document.getElementById('vipModelsPlan');
  const automationSelect = document.getElementById('automationModelSelect') as HTMLSelectElement | null;
  const automationSummary = document.getElementById('automationModelSummary');
  const automationMeta = document.getElementById('automationModelMeta');
  const activePlan = activeVipPlan();
  if (select) fillModelSelect(select);
  if (automationSelect) fillModelSelect(automationSelect);
  const summaryText = activePlan
    ? activePlan.label +
      ' active · ' +
      (vipDownloadStatus && vipDownloadStatus.id === activePlan.id
        ? vipDownloadStatus.text
        : downloadedVipIds.has(activePlan.id)
          ? 'on this device'
          : `${formatVipBytes(activePlan.weightsBytes)} download`) +
      ` · ${formatCreditCents(activePlan.demoRateCents)}/image demo rate`
    : `Free model active · ${vipPlanSummary()}`;
  if (summary) {
    summary.textContent = activePlan ? `♛ ${summaryText}` : summaryText;
  }
  if (automationSummary) automationSummary.textContent = summaryText;
  if (automationMeta) automationMeta.textContent = activePlan ? activePlan.label : 'Free';
  automationPanel.refreshQuote();
}

function updateVipDownloadStatus(status: { id: string; text: string } | null): void {
  vipDownloadStatus = status;
  if (activeVipPlan()) renderModelPicker();
}

/** Stable on-device cache key for a gated pack: the Worker path without its
 *  single-use token, so every download of one pack shares one cache entry. */
function vipGateUrl(plan: VipModelPlan): string {
  return `/api/v1/models/${encodeURIComponent(plan.id)}/file`;
}

/** True when the pack is already on this device, under either key: the gated
 *  path (current) or the public demo URL (before the gate shipped). */
async function isPackCached(plan: VipModelPlan): Promise<boolean> {
  const gate = await isUrlCached(vipGateUrl(plan), plan.sha256).catch(() => false);
  if (gate) return true;
  return isUrlCached(plan.url, plan.sha256).catch(() => false);
}

/** Marks packs already cached by an earlier visit so they skip the confirmation. */
async function refreshDownloadedVipModels(): Promise<void> {
  let changed = false;
  await Promise.all(
    VIP_MODELS.map(async (plan) => {
      if (downloadedVipIds.has(plan.id)) return;
      if (await isPackCached(plan)) {
        downloadedVipIds.add(plan.id);
        changed = true;
      }
    }),
  );
  if (changed) renderModelPicker();
}

function showVipDownloadDialog(plan: VipModelPlan): void {
  pendingVipModel = plan;
  if (vipDownloadTitleEl) vipDownloadTitleEl.textContent = `Download ${plan.label}?`;
  if (vipDownloadSummaryEl) {
    vipDownloadSummaryEl.textContent =
      `This is a free demo download. It runs on this device and uses the $5 demo credit at ` +
      `${formatCreditCents(plan.demoRateCents)} per image when you process a photo.`;
  }
  if (vipDownloadSizeEl) vipDownloadSizeEl.textContent = formatVipBytes(plan.weightsBytes);
  if (vipDownloadRamEl) vipDownloadRamEl.textContent = formatVipBytes(plan.peakRamBytes);
  if (vipDownloadRateEl) {
    vipDownloadRateEl.textContent = `${formatCreditCents(plan.demoRateCents)}/image · ${vipQualityLabel(plan.qualityTier)}`;
  }
  if (vipDownloadLicenseEl) vipDownloadLicenseEl.textContent = `${plan.license} · ${plan.sourceLabel}`;
  if (vipDownloadDialogEl) vipDownloadDialogEl.hidden = false;
  vipDownloadConfirmBtn?.focus();
}

function hideVipDownloadDialog(): void {
  if (vipDownloadDialogEl) vipDownloadDialogEl.hidden = true;
  pendingVipModel = null;
  renderModelPicker();
}

function activateFreeModel(): void {
  const freeModel = freeManifestModel();
  if (!freeModel || selectedModel?.id === freeModel.id) {
    renderModelPicker();
    return;
  }
  selectedModel = freeModel;
  savePref(LS_MODEL, freeModel.id);
  vipDownloadStatus = null;
  renderModelPicker();
  void ensureModelLoaded(true);
}

async function activateVipModel(plan: VipModelPlan, cachedUrl?: string): Promise<void> {
  let url = cachedUrl ?? null;
  let directUrl: string | null = null;

  if (!url) {
    // Not on this device: the Worker decides. A purchase (or the monthly tier)
    // returns a short-lived, single-use URL; a refusal is a real "no".
    vipDownloadStatus = { id: plan.id, text: `authorising ${plan.label}…` };
    renderModelPicker();
    const grant = await requestEntitledModelDownload(plan.id);
    if (grant && 'denied' in grant) {
      vipDownloadStatus = null;
      renderModelPicker();
      showToast(`${plan.label} is a VIP pack. One-time packs start at $4.99.`, {
        kind: 'info',
        title: 'VIP pack required',
        durationMs: 7000,
      });
      activateFreeModel();
      return;
    }
    if (grant && 'grant' in grant) {
      url = vipGateUrl(plan);
      directUrl = grant.grant.url;
    } else {
      // No API on this host (static preview, `vite dev`): keep the demo copy
      // working exactly as before.
      url = plan.url;
    }
  }

  selectedModel = vipEngineModel(plan, url);
  savePref(LS_MODEL, plan.id);
  vipDownloadStatus = { id: plan.id, text: `preparing ${formatVipBytes(plan.weightsBytes)} download` };
  pendingModelDirectUrl = directUrl;
  renderModelPicker();
  // The user just answered the download confirmation, so the metered-link prompt
  // must not ask a second time for the same transfer.
  bypassDownloadPromptOnce = true;
  void ensureModelLoaded(true)
    .then((ok) => {
      if (!ok) {
        vipDownloadStatus = { id: plan.id, text: 'download paused — reconnect to retry' };
        renderModelPicker();
      }
    })
    .finally(() => {
      bypassDownloadPromptOnce = false;
      pendingModelDirectUrl = null;
    });
}

async function selectVipModel(plan: VipModelPlan): Promise<void> {
  if (await isPackCached(plan)) {
    downloadedVipIds.add(plan.id);
    const gated = await isUrlCached(vipGateUrl(plan), plan.sha256).catch(() => false);
    void activateVipModel(plan, gated ? vipGateUrl(plan) : plan.url);
    return;
  }
  renderModelPicker();
  showVipDownloadDialog(plan);
}

function chooseModelById(id: string): void {
  if (!id || id === selectedModel?.id) return;
  const plan = vipModelById(id);
  if (!plan) {
    activateFreeModel();
    return;
  }
  void selectVipModel(plan);
}

/** Best quality/cost among the models already on this device: the highest
 *  quality tier, then the lower demo rate, then the smaller download. The free
 *  model wins when no pack is cached, so the choice never forces a download. */
function chooseBestValueModel(): void {
  const rank: Record<VipQualityTier, number> = { ultra: 3, performance: 2, lowest: 1 };
  const cached = VIP_MODELS.filter((model) => downloadedVipIds.has(model.id));
  const best = [...cached].sort(
    (a, b) =>
      rank[b.qualityTier] - rank[a.qualityTier] ||
      a.demoRateCents - b.demoRateCents ||
      a.weightsBytes - b.weightsBytes,
  )[0];
  if (!best) {
    activateFreeModel();
    showToast('Free model is the best value until a VIP pack is on this device.', {
      kind: 'info',
      title: 'Model choice',
      durationMs: 5000,
    });
    return;
  }
  chooseModelById(best.id);
  showToast(`${best.label} — ${vipQualityLabel(best.qualityTier)}, ${formatCreditCents(best.demoRateCents)}/image.`, {
    kind: 'info',
    title: 'Best value model',
    durationMs: 5000,
  });
}

document.getElementById('vipModelSelect')?.addEventListener('change', (event) => {
  chooseModelById((event.target as HTMLSelectElement).value);
});
document.getElementById('automationModelSelect')?.addEventListener('change', (event) => {
  chooseModelById((event.target as HTMLSelectElement).value);
});
document.getElementById('automationAutoModelBtn')?.addEventListener('click', chooseBestValueModel);

vipDownloadConfirmBtn?.addEventListener('click', () => {
  const plan = pendingVipModel;
  if (!plan) return;
  hideVipDownloadDialog();
  void activateVipModel(plan);
});

vipDownloadCancelBtn?.addEventListener('click', hideVipDownloadDialog);
vipDownloadDialogEl?.addEventListener('pointerdown', (event) => {
  if (event.target === vipDownloadDialogEl) hideVipDownloadDialog();
});

function setModelFileStatus(text: string | null, state: 'info' | 'error' = 'info'): void {
  if (!vipModelFileStatusEl) return;
  vipModelFileStatusEl.hidden = !text;
  vipModelFileStatusEl.dataset.state = state;
  vipModelFileStatusEl.textContent = text ?? '';
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const digest = await subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Re-install a pack the buyer already owns from a file on disk (cleared cache,
 * a different device). This is integrity verification, not a licence check: the
 * bytes are matched against the published SHA-256, and anything that matches a
 * known-good model loads. No server round-trip is needed.
 */
async function loadModelFromFile(file: File): Promise<void> {
  setModelFileStatus(`Reading ${file.name}…`);
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    setModelFileStatus(`Could not read ${file.name}.`, 'error');
    return;
  }
  const sha = await sha256Hex(bytes);
  if (!sha) {
    setModelFileStatus('SHA-256 is unavailable in this browser context; use the download instead.', 'error');
    return;
  }
  const plan = VIP_MODELS.find((model) => model.sha256 === sha) ?? null;
  const free = models.find((model) => model.sha256 === sha) ?? null;
  if (!plan && !free) {
    setModelFileStatus(
      `${file.name} is not a known model (SHA-256 ${sha.slice(0, 12)}…). Nothing was loaded.`,
      'error',
    );
    showToast('That file does not match a published SmartCutAI model hash.', {
      kind: 'error',
      title: 'Unknown model file',
      durationMs: 6000,
    });
    return;
  }

  setModelFileStatus(`SHA-256 verified · starting ${plan?.label ?? free?.label ?? 'model'}…`);
  await ensureEngineStarted();
  if (modelLoadInFlight) await waitForModel().catch(() => {});
  if (!worker) {
    pendingModelBytes = null;
    setModelFileStatus('The engine is not available on this device.', 'error');
    return;
  }
  if (plan) {
    selectedModel = vipEngineModel(plan);
    downloadedVipIds.add(plan.id);
  } else if (free) {
    selectedModel = free;
  }
  if (!selectedModel) return;
  savePref(LS_MODEL, selectedModel.id);
  renderModelPicker();
  pendingModelBytes = bytes;
  loadSelectedModel();
}

vipModelFileBtn?.addEventListener('click', () => vipModelFileInput?.click());
vipModelFileInput?.addEventListener('change', () => {
  const file = vipModelFileInput.files?.[0] ?? null;
  // Reset the input so picking the same file twice still fires `change`.
  vipModelFileInput.value = '';
  if (file) void loadModelFromFile(file);
});

/** Called after a successful load so the picker can mark a pack as on-device. */
function noteSelectedModelReady(modelId: string): void {
  savePref(LS_MODEL, modelId);
  const plan = vipModelById(modelId);
  if (!plan) {
    vipDownloadStatus = null;
    renderModelPicker();
    return;
  }
  downloadedVipIds.add(plan.id);
  vipDownloadStatus = { id: plan.id, text: 'on this device' };
  renderModelPicker();
  showToast(`${plan.label} is ready on this device.`, {
    kind: 'success',
    title: 'Model downloaded',
  });
}

function applyProviderUi(): void {
  // WebGPU is offered whenever the GPU path is reachable (webGpuSelectable), not
  // only when it is the better default. The CPU remains the default for an
  // inadequate adapter, and choosing the GPU surfaces the reason as a toast.
  const offerWebGpu = webGpuSelectable();
  providerToggle.innerHTML = '';
  if (offerWebGpu) providerToggle.append(new Option('GPU (WebGPU)', 'webgpu'));
  const wasm = new Option('CPU (WASM)', 'wasm');
  providerToggle.append(wasm);
  providerToggle.value = selectedProvider;
  providerToggle.disabled = !offerWebGpu && !forcedProvider;
  updateEnginePill();
  // Keep this line a neutral status. The reason a GPU was not chosen by default
  // (software renderer, known-slow adapter, missing capability) is shown as a
  // popup when the user actually switches to the GPU (see warnOnGpuChoice), not
  // as a permanent hint next to the control.
  providerHint.textContent = !gpuState
    ? 'GPU status unknown — using CPU.'
    : !runtimeHasWebGpuBundle
      ? 'This host cannot serve the WebGPU runtime — using CPU.'
      : selectedProvider === 'webgpu'
        ? gpuState.available
          ? `GPU selected (${gpuState.adapter}).`
          : 'GPU selected.'
        : 'CPU selected.';
}

// Explains the CPU-is-better trade-off when the user deliberately picks the GPU
// on an adapter the gate did not endorse (software renderer, known-slow, or one
// missing a capability). Returns null when the choice is the endorsed default.
function gpuChoiceWarning(): string | null {
  if (!gpuState || gpuState.available) return null;
  if (!gpuState.adapterPresent) return null;
  return (
    `${gpuState.reason.replace(/^WebGPU skipped — /, '')}. ` +
    'The CPU path is usually faster and more accurate for this model here, but you ' +
    'asked for the GPU, so it will be used.'
  );
}

function warnOnGpuChoice(): void {
  const warning = gpuChoiceWarning();
  if (warning) showToast(warning, { kind: 'warn', title: 'Using GPU (WebGPU)' });
}

function resolveProvider(): 'webgpu' | 'wasm' {
  if (forcedProvider) {
    if (isProviderChoice(forcedProvider)) return forcedProvider;
    log(`Ignoring unknown ?provider="${forcedProvider}".`);
  }
  const pref = loadPref<unknown>(LS_PROVIDER, isProviderChoice);
  if (pref === 'wasm') return 'wasm';
  if (pref === 'webgpu' && webGpuSelectable()) return 'webgpu';
  // Default: GPU only when the adapter is a modern hardware GPU (webGpuUsable),
  // else CPU. A "fake"/software or known-slow GPU lands on CPU here.
  return webGpuUsable() ? 'webgpu' : 'wasm';
}

function resolveModel(): ModelManifestEntry {
  const byParamVip = forcedModel ? vipModelById(forcedModel) : null;
  if (byParamVip) {
    log(`Model forced to: ${byParamVip.label} (VIP demo pack from ?model=)`);
    return vipEngineModel(byParamVip);
  }
  const byParam = resolveModelParam(models, forcedModel);
  if (byParam) {
    log(`Model forced to: ${byParam.id} (from ?model=)`);
    return byParam;
  }
  if (forcedModel) log(`Unknown model "${forcedModel}" from ?model=; using the saved model.`);
  // A saved VIP demo pack wins over the free default. The worker checks its
  // on-device cache, so an offline launch can still use a pack downloaded
  // earlier and falls back to the normal retry/pause path when it cannot.
  const saved = loadPref<string>(LS_MODEL, (value): value is string => typeof value === 'string');
  const savedVip = saved ? vipModelById(saved) : null;
  if (savedVip) {
    log(`Model: ${savedVip.label} (saved VIP demo pack)`);
    return vipEngineModel(savedVip);
  }
  return resolveModelParam(models, defaultModelId(models)) ?? models[0];
}

providerToggle.addEventListener('change', () => {
  if (!isProviderChoice(providerToggle.value) || providerToggle.value === selectedProvider) return;
  selectedProvider = providerToggle.value;
  savePref(LS_PROVIDER, selectedProvider);
  // The previously reported provider describes the run that just ended. Clear
  // it so the header chip follows the new choice immediately instead of showing
  // the old CPU/GPU until the fresh worker reports back.
  actualProvider = 'none';
  window.smokeProvider = selectedProvider;
  log(`Provider selected: ${PROVIDER_LABELS[selectedProvider]}`);
  if (selectedProvider === 'webgpu') warnOnGpuChoice();
  applyProviderUi();
  updateReprocessButton();
  void ensureModelLoaded(true);
});

// ——— Mask adjust controls ———
// The engine settings a result was produced with. The re-process button appears
// whenever the current settings differ, so it is clear the on-screen cut-out is
// stale. `null` means "no result rendered yet".
let resultSettingsKey: string | null = null;
const reprocessBtn = document.getElementById('reprocessBtn') as HTMLButtonElement | null;
const resetEngineBtn = document.getElementById('resetEngineBtn') as HTMLButtonElement | null;

function engineSettingsKey(): string {
  return [
    selectedProvider,
    maskAdjust.threshold,
    maskAdjust.feather,
    tileGrid,
    refineConfig.enabled ? 1 : 0,
    refineConfig.edgeRefinement.strength,
    refineConfig.edgeRefinement.edgeSensitivity,
    refineConfig.cleanup.islandCleanup,
  ].join('|');
}

function updateReprocessButton(): void {
  if (!reprocessBtn) return;
  const available = resultSettingsKey !== null && studioView.hasResult && !studioView.running;
  // The action stays on screen once there is a result (its footer is sticky);
  // it is disabled until an engine setting actually differs from the one the
  // visible cut-out was produced with.
  const stale = available && engineSettingsKey() !== resultSettingsKey;
  reprocessBtn.hidden = !available;
  reprocessBtn.disabled = !stale;
  reprocessBtn.title = stale
    ? 'Run the model again with the current engine settings'
    : 'Change an engine setting to enable re-processing';
}

function setMaskAdjust(adjust: MaskAdjust): void {
  maskAdjust = adjust;
  saveMaskAdjust();
  applyMaskUi();
  updateReprocessButton();
  scheduleMaskSettingsSave();
  log(`Mask adjust: threshold ${adjust.threshold || 'off'}, feather ${adjust.feather || 'off'}`);
}

function bindMaskControl(input: HTMLInputElement, valueEl: Element, kind: 'threshold' | 'feather'): void {
  input.addEventListener('input', () => {
    const clamped = Math.min(kind === 'threshold' ? 100 : 64, Math.max(0, Math.round(Number(input.value))));
    if (!Number.isFinite(clamped)) return;
    setMaskAdjust(kind === 'threshold' ? { ...maskAdjust, threshold: clamped } : { ...maskAdjust, feather: clamped });
    const label = clamped > 0 ? (kind === 'threshold' ? clamped + '%' : clamped + 'px') : 'off';
    valueEl.textContent = label;
    log(`Mask ${kind}: ${label}`);
  });
}

bindMaskControl(maskThresholdInput, maskThresholdValue, 'threshold');
bindMaskControl(maskFeatherInput, maskFeatherValue, 'feather');

// ——— Photo & Automation Preselections ———
function getPhotoPresetSettings(): PhotoPresetSettings {
  return {
    mask: { ...maskAdjust },
    background: { ...background },
    format: exportFormat,
    engine: {
      tileGrid,
      refineEnabled: refineConfig.enabled,
      refineStrength: refineConfig.edgeRefinement.strength,
      refineEdgeSensitivity: refineConfig.edgeRefinement.edgeSensitivity,
      islandCleanup: refineConfig.cleanup.islandCleanup,
    },
  };
}

function applyEnginePresetSettings(engine: AutomationEngineSettings): void {
  tileGrid = engine.tileGrid;
  savePref('remove-bg:tiles', tileGrid);
  refineConfig.enabled = engine.refineEnabled;
  refineConfig.edgeRefinement.enabled = engine.refineEnabled;
  refineConfig.edgeRefinement.strength = engine.refineStrength;
  refineConfig.edgeRefinement.edgeSensitivity = engine.refineEdgeSensitivity;
  refineConfig.cleanup.islandCleanup = engine.islandCleanup;
  applyTilingUi();
  applyRefineUi();
}

async function withEnginePreset<T>(
  engine: AutomationEngineSettings,
  run: () => Promise<T>,
): Promise<T> {
  const previous = getPhotoPresetSettings().engine;
  applyEnginePresetSettings(engine);
  try {
    return await run();
  } finally {
    applyEnginePresetSettings(previous);
  }
}

// ——— Step editor: engine settings sidebar ———
// The advanced engine controls live in a sidebar beside the step editor. It
// hides completely via the header button (or the top-bar show/hide button) and
// drag-resizes up to 50% of the workspace width (the clamp mirrors the
// console's). `null` means the CSS default track width.
const SIDEBAR_MAX_FRACTION = 0.5;
const SIDEBAR_MIN_PX = 200;
let sidebarWidthPx: number | null = null;

// Keep the top-bar show/hide button in sync with the sidebar's collapsed state.
function renderSidebarToggle(): void {
  const collapsed = settingsSidebarEl?.dataset.collapsed === 'true';
  if (!sidebarToggleBtn) return;
  sidebarToggleBtn.setAttribute('aria-pressed', String(!collapsed));
  const label = collapsed ? 'Show settings sidebar' : 'Hide settings sidebar';
  sidebarToggleBtn.setAttribute('aria-label', label);
  sidebarToggleBtn.setAttribute('title', label);
}

function setSidebarCollapsed(collapsed: boolean): void {
  if (!settingsSidebarEl) return;
  if (!collapsed && !tabHasEngineControls(studioView.tab)) return;
  settingsSidebarEl.dataset.collapsed = collapsed ? 'true' : 'false';
  if (sidebarCollapseBtn) {
    sidebarCollapseBtn.setAttribute('aria-pressed', String(!collapsed));
    const label = collapsed ? 'Expand settings sidebar' : 'Collapse settings sidebar';
    sidebarCollapseBtn.setAttribute('aria-label', label);
    sidebarCollapseBtn.setAttribute('title', label);
  }
  renderSidebarToggle();
  if (!collapsed) applySidebarWidth(sidebarWidthPx);
}

// Pins the sidebar to an explicit pixel width (or back to the CSS default), so a
// drag can grow it. The value is always clamped to the 50% cap.
function applySidebarWidth(px: number | null): void {
  if (!settingsSidebarEl || !resultWorkspaceEl) return;
  const wsW = resultWorkspaceEl.getBoundingClientRect().width;
  if (!wsW) return;
  if (px == null) {
    sidebarWidthPx = null;
    settingsSidebarEl.style.removeProperty('--sidebar-w');
    return;
  }
  const max = wsW * SIDEBAR_MAX_FRACTION;
  const width = Math.max(SIDEBAR_MIN_PX, Math.min(px, max));
  sidebarWidthPx = width;
  settingsSidebarEl.style.setProperty('--sidebar-w', `${Math.round(width)}px`);
}

let sidebarResizing = false;
let sidebarStartX = 0;
let sidebarStartW = 0;

sidebarResizeEl?.addEventListener('pointerdown', (e) => {
  const pointer = e as PointerEvent;
  if (!settingsSidebarEl || settingsSidebarEl.dataset.collapsed === 'true') return;
  sidebarResizing = true;
  sidebarStartX = pointer.clientX;
  sidebarStartW = settingsSidebarEl.getBoundingClientRect().width;
  (sidebarResizeEl as HTMLElement).setPointerCapture(pointer.pointerId);
  document.body.classList.add('sidebar-resizing');
});
sidebarResizeEl?.addEventListener('pointermove', (e) => {
  if (!sidebarResizing) return;
  const pointer = e as PointerEvent;
  // The sidebar sits on the left and the handle is on its right edge, so
  // dragging right widens it by the same delta.
  applySidebarWidth(sidebarStartW + (pointer.clientX - sidebarStartX));
});
function endSidebarResize(): void {
  if (!sidebarResizing) return;
  sidebarResizing = false;
  document.body.classList.remove('sidebar-resizing');
}
sidebarResizeEl?.addEventListener('pointerup', endSidebarResize);
sidebarResizeEl?.addEventListener('pointercancel', endSidebarResize);
sidebarResizeEl?.addEventListener('keydown', (e) => {
  const key = (e as KeyboardEvent).key;
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;
  e.preventDefault();
  const current = settingsSidebarEl?.getBoundingClientRect().width ?? 0;
  applySidebarWidth(current + (key === 'ArrowRight' ? 24 : -24));
});
window.addEventListener('resize', () => {
  if (sidebarWidthPx != null) applySidebarWidth(sidebarWidthPx);
});

// The top-bar button shows/hides the sidebar; the in-sidebar button collapses
// it too. Both drive the same state, so they stay in sync.
sidebarToggleBtn?.addEventListener('click', () => {
  const collapsed = settingsSidebarEl?.dataset.collapsed === 'true';
  setSidebarCollapsed(!collapsed);
});

// ——— Photo tools panel drag-resize ———
// The panel is full-width under the product; its handle is on its TOP edge, so
// dragging UP grows it and dragging DOWN shrinks it (same as the Console).
const PHOTO_SIDEBAR_MIN_PX = 160; // 10rem
const PHOTO_SIDEBAR_MAX_FRACTION = 0.6;
let photoSidebarHeightPx: number | null = null;

function applyPhotoSidebarHeight(px: number | null): void {
  if (!photoWorkspaceEl || !photoSidebarEl) return;
  const wsH = photoWorkspaceEl.getBoundingClientRect().height;
  if (!wsH) return;
  if (px == null) {
    photoSidebarHeightPx = null;
    photoWorkspaceEl.style.removeProperty('--photo-side-height');
    return;
  }
  const max = Math.max(PHOTO_SIDEBAR_MIN_PX, wsH * PHOTO_SIDEBAR_MAX_FRACTION);
  const min = Math.min(PHOTO_SIDEBAR_MIN_PX, max);
  const height = Math.max(min, Math.min(px, max));
  photoSidebarHeightPx = height;
  photoWorkspaceEl.style.setProperty('--photo-side-height', `${Math.round(height)}px`);
}

let photoSidebarResizing = false;
let photoSidebarStartY = 0;
let photoSidebarStartH = 0;

photoSidebarResizeEl?.addEventListener('pointerdown', (e) => {
  const pointer = e as PointerEvent;
  if (!photoSidebarEl || photoSidebarEl.dataset.collapsed === 'true') return;
  photoSidebarResizing = true;
  photoSidebarStartY = pointer.clientY;
  photoSidebarStartH = photoSidebarEl.getBoundingClientRect().height;
  (photoSidebarResizeEl as HTMLElement).setPointerCapture(pointer.pointerId);
  document.body.classList.add('photo-sidebar-resizing');
});
photoSidebarResizeEl?.addEventListener('pointermove', (e) => {
  if (!photoSidebarResizing) return;
  const pointer = e as PointerEvent;
  // The handle sits on the TOP edge: dragging up (negative delta) grows it.
  applyPhotoSidebarHeight(photoSidebarStartH - (pointer.clientY - photoSidebarStartY));
});
function endPhotoSidebarResize(): void {
  if (!photoSidebarResizing) return;
  photoSidebarResizing = false;
  document.body.classList.remove('photo-sidebar-resizing');
}
photoSidebarResizeEl?.addEventListener('pointerup', endPhotoSidebarResize);
photoSidebarResizeEl?.addEventListener('pointercancel', endPhotoSidebarResize);
photoSidebarResizeEl?.addEventListener('keydown', (e) => {
  const key = (e as KeyboardEvent).key;
  if (key !== 'ArrowUp' && key !== 'ArrowDown') return;
  e.preventDefault();
  const current = photoSidebarEl?.getBoundingClientRect().height ?? 0;
  applyPhotoSidebarHeight(current + (key === 'ArrowUp' ? 24 : -24));
});
window.addEventListener('resize', () => {
  if (photoSidebarHeightPx != null) applyPhotoSidebarHeight(photoSidebarHeightPx);
});
sidebarCollapseBtn?.addEventListener('click', () => {
  const collapsed = settingsSidebarEl?.dataset.collapsed === 'true';
  setSidebarCollapsed(!collapsed);
});

function dataUrlExtension(dataUrl: string, fallback: string): string {
  if (dataUrl.startsWith('data:image/png')) return 'png';
  if (dataUrl.startsWith('data:image/jpeg')) return 'jpg';
  if (dataUrl.startsWith('data:image/webp')) return 'webp';
  return fallback;
}

function uniqueZipName(name: string, used: Set<string>): string {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : '';
  let index = 2;
  let candidate = `${base}-${index}${extension}`;
  while (used.has(candidate)) candidate = `${base}-${++index}${extension}`;
  used.add(candidate);
  return candidate;
}

// ——— Info bubbles ———
// Each "?" toggles a floating explanation panel. The panel is positioned in
// viewport coordinates and overlays the page, so opening it never reflows the
// sidebar or moves the controls below it. Only one panel is open at a time.
const infoBubbles = Array.from(document.querySelectorAll<HTMLButtonElement>('.infoBubble'));
let openInfoBubble: HTMLButtonElement | null = null;

function closeInfoPanels(except?: HTMLElement | null): void {
  for (const bubble of infoBubbles) {
    const target = document.getElementById(bubble.dataset.infoTarget ?? '');
    if (target && target !== except) {
      target.hidden = true;
      bubble.setAttribute('aria-expanded', 'false');
    }
  }
  if (!except) openInfoBubble = null;
}

// Place the panel next to its "?", right-aligned and flipped above when there
// is not enough room below. The width is clamped to the viewport.
function positionInfoPanel(panel: HTMLElement, bubble: HTMLButtonElement): void {
  const margin = 8;
  const width = Math.min(320, window.innerWidth - margin * 2);
  panel.style.width = `${width}px`;
  const height = panel.offsetHeight;
  const rect = bubble.getBoundingClientRect();
  const left = Math.max(margin, Math.min(rect.right - width, window.innerWidth - width - margin));
  let top = rect.bottom + 6;
  if (top + height > window.innerHeight - margin) {
    top = Math.max(margin, rect.top - height - 6);
  }
  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
}

function toggleInfoPanel(bubble: HTMLButtonElement): void {
  const target = document.getElementById(bubble.dataset.infoTarget ?? '');
  if (!target) return;
  const willOpen = target.hidden;
  if (!willOpen) {
    target.hidden = true;
    bubble.setAttribute('aria-expanded', 'false');
    openInfoBubble = null;
    return;
  }
  closeInfoPanels(target);
  target.hidden = false;
  bubble.setAttribute('aria-expanded', 'true');
  openInfoBubble = bubble;
  positionInfoPanel(target, bubble);
}

for (const bubble of infoBubbles) {
  bubble.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleInfoPanel(bubble);
  });
}

// A click outside the open panel/bubble closes it. Clicking the bubble itself is
// left to the click handler so it can toggle shut.
document.addEventListener('pointerdown', (e) => {
  if (!openInfoBubble) return;
  const panel = document.getElementById(openInfoBubble.dataset.infoTarget ?? '');
  const target = e.target as Node | null;
  if (!target) return;
  if (openInfoBubble.contains(target) || panel?.contains(target)) return;
  closeInfoPanels();
});

// Escape closes the explanation before it reaches the studio's close handler.
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key !== 'Escape' || !openInfoBubble) return;
    e.stopPropagation();
    const bubble = openInfoBubble;
    closeInfoPanels();
    bubble.focus();
  },
  true,
);

const repositionOpenInfoPanel = (): void => {
  if (!openInfoBubble) return;
  const panel = document.getElementById(openInfoBubble.dataset.infoTarget ?? '');
  if (panel && !panel.hidden) positionInfoPanel(panel, openInfoBubble);
};
window.addEventListener('resize', repositionOpenInfoPanel);
document
  .querySelector('.settingsSidebarBody')
  ?.addEventListener('scroll', repositionOpenInfoPanel, { passive: true });

// ——— Tiled inference control ———
function tilingLabel(grid: TileGrid): string {
  return grid === 1 ? 'Off' : `${grid} × ${grid}`;
}
function applyTilingUi(): void {
  if (tilingSelect) tilingSelect.value = tileGrid === 1 ? 'off' : String(tileGrid);
  if (tilingValueEl) tilingValueEl.textContent = tilingLabel(tileGrid);
  // Explain why tiling is unavailable for a small photo, so the option never
  // silently does nothing.
  const img = currentImageData;
  if (tilingHintEl) {
    tilingHintEl.hidden = !img;
    if (img) {
      const longSide = Math.max(img.width, img.height);
      tilingHintEl.textContent =
        longSide < TILING_MIN_LONG_SIDE
          ? `This photo is ${longSide}px on its longest side — below the ${TILING_MIN_LONG_SIDE}px minimum, so a single pass is used.`
          : `Runs the model on overlapping tiles and crossfades the masks. ${tileGrid > 1 ? `Currently ${tileGrid} × ${tileGrid} = ${tileGrid * tileGrid} passes.` : 'Best for large photos whose mask is upscaled a lot.'}`;
    }
  }
  // The per-photo recommendation, shown inside the info panel (never a toast).
  // Hidden when tiling is already on or not advised for this photo. A new photo
  // (different size key) clears any advice left over from the previous image.
  if (img && tilingAdvice && tilingAdviceFor !== `${img.width}x${img.height}`) {
    tilingAdvice = null;
  }
  if (tilingAdviceEl) {
    tilingAdviceEl.hidden = !tilingAdvice;
    tilingAdviceEl.textContent = tilingAdvice ? `Recommended for this photo: ${tilingAdvice.reason}` : '';
  }
  if (tilingApplyBtn) {
    tilingApplyBtn.hidden = !tilingAdvice;
    if (tilingAdvice) tilingApplyBtn.textContent = `Run ${tilingAdvice.grid} × ${tilingAdvice.grid} tiles`;
  }
}
tilingSelect?.addEventListener('change', () => {
  const v = Number(tilingSelect.value);
  tileGrid = (v === 2 || v === 3 || v === 4 ? v : 1) as TileGrid;
  savePref('remove-bg:tiles', tileGrid);
  applyTilingUi();
  log(`Tiled inference: ${tileGrid === 1 ? 'off' : `${tileGrid}x${tileGrid}`}`);
  updateReprocessButton();
});
// The recommendation's one-click apply, inside the info panel. Re-runs with the
// suggested grid, like the old toast action did.
tilingApplyBtn?.addEventListener('click', () => {
  if (!tilingAdvice) return;
  tileGrid = tilingAdvice.grid;
  savePref('remove-bg:tiles', tileGrid);
  tilingAdvice = null;
  applyTilingUi();
  if (currentImageData) {
    setStudioTab('step', true);
    void runSmoke();
  }
});

// ——— Edge refinement + island cleanup controls ———
// The product previously exposed refinement only through URL params. The sidebar
// now surfaces the two knobs that matter (on/off and strength/sensitivity), each
// mapping onto the same config the URL params resolve to.
const ISLAND_CLEANUP_LABELS = {
  fine: { short: 'Fine', log: 'fine (2e-5) — keeps small detail' },
  strict: { short: 'Strict', log: 'strict (5e-4) — removes speckle' },
} as const;

function applyRefineUi(): void {
  if (refineToggle) refineToggle.value = refineConfig.enabled ? 'on' : 'off';
  if (refineValueEl) refineValueEl.textContent = refineConfig.enabled ? 'On' : 'Off';
  if (refineStrengthInput) refineStrengthInput.value = String(Math.round(refineConfig.edgeRefinement.strength * 100));
  if (refineStrengthValueEl) refineStrengthValueEl.textContent = refineConfig.edgeRefinement.strength.toFixed(2);
  if (refineEdgeSensitivityInput) {
    refineEdgeSensitivityInput.value = String(Math.round(refineConfig.edgeRefinement.edgeSensitivity * 100));
  }
  if (refineEdgeSensitivityValueEl) {
    refineEdgeSensitivityValueEl.textContent = refineConfig.edgeRefinement.edgeSensitivity.toFixed(2);
  }
  if (islandCleanupSelect) islandCleanupSelect.value = refineConfig.cleanup.islandCleanup;
  if (islandCleanupValueEl) {
    islandCleanupValueEl.textContent = ISLAND_CLEANUP_LABELS[refineConfig.cleanup.islandCleanup].short;
  }
  // The two sliders only matter when the stage is on.
  if (refineFieldEl) refineFieldEl.dataset.disabled = String(!refineConfig.enabled);
}
refineToggle?.addEventListener('change', () => {
  refineConfig.enabled = refineToggle.value !== 'off';
  applyRefineUi();
  log(`Edge refinement: ${refineConfig.enabled ? 'on' : 'off'}`);
  updateReprocessButton();
});
refineStrengthInput?.addEventListener('input', () => {
  const v = Math.max(0, Math.min(100, Number(refineStrengthInput.value))) / 100;
  refineConfig.edgeRefinement.strength = v;
  if (refineStrengthValueEl) refineStrengthValueEl.textContent = v.toFixed(2);
  updateReprocessButton();
});
refineEdgeSensitivityInput?.addEventListener('input', () => {
  const v = Math.max(5, Math.min(400, Number(refineEdgeSensitivityInput.value))) / 100;
  refineConfig.edgeRefinement.edgeSensitivity = v;
  if (refineEdgeSensitivityValueEl) refineEdgeSensitivityValueEl.textContent = v.toFixed(2);
  updateReprocessButton();
});
islandCleanupSelect?.addEventListener('change', () => {
  if (!isIslandCleanup(islandCleanupSelect.value)) return;
  refineConfig.cleanup.islandCleanup = islandCleanupSelect.value;
  applyRefineUi();
  log(`Island cleanup: ${ISLAND_CLEANUP_LABELS[refineConfig.cleanup.islandCleanup].log}`);
  updateReprocessButton();
});
applyTilingUi();
applyRefineUi();

// Re-run inference with the current engine settings, then jump to the Processing
// tab so the user sees the run they asked for.
reprocessBtn?.addEventListener('click', () => {
  if (!currentImageData || reprocessBtn.disabled) return;
  // Re-processing hides the settings panel so the photo gets the full width
  // while the new run paints.
  setSidebarCollapsed(true);
  setStudioTab('step', true);
  void runSmoke();
});

inputProcessBtn?.addEventListener('click', (event) => {
  event.stopPropagation();
  startProcessing();
});
inputProcessBtn?.addEventListener('keydown', (event) => event.stopPropagation());

// A horizontal slider should only take a horizontal gesture. Native range
// inputs jump to the touch point on pointerdown, so a touch or pen must not
// change the value until the drag is clearly horizontal; a vertical page scroll
// or a tap would otherwise move the thumb and snap it back. Track the gesture
// axis and keep the start value for every non-horizontal gesture.
type RangeGesture = {
  input: HTMLInputElement;
  startValue: string;
  startX: number;
  startY: number;
  lastX: number;
  pointerId: number;
  pointerType: string;
  axis: 'none' | 'x' | 'y';
};
let rangeGesture: RangeGesture | null = null;

/** Puts the thumb back without firing another input event, so the native event
 *  that triggered the revert still reaches the app with the original value. */
function resetRangeValue(gesture: RangeGesture): void {
  if (gesture.input.value !== gesture.startValue) gesture.input.value = gesture.startValue;
}

function restoreRangeValue(input: HTMLInputElement, value: string): void {
  if (input.value === value) return;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Maps a horizontal pointer position onto the slider's min/max/step. */
function rangeValueFromX(input: HTMLInputElement, clientX: number): string {
  const rect = input.getBoundingClientRect();
  const min = Number(input.min) || 0;
  const max = Number(input.max) || 100;
  const step = Number(input.step) || 1;
  // The thumb is about as wide as the track is tall; inset by half a thumb so
  // both ends are reachable without leaving the control.
  const inset = Math.min(rect.height, 20) / 2;
  const usable = Math.max(1, rect.width - inset * 2);
  const ratio = Math.min(1, Math.max(0, (clientX - rect.left - inset) / usable));
  const raw = min + ratio * (max - min);
  const snapped = Math.round((raw - min) / step) * step + min;
  return String(Math.min(max, Math.max(min, snapped)));
}

function setRangeFromPointer(gesture: RangeGesture, clientX: number): void {
  gesture.lastX = clientX;
  const value = rangeValueFromX(gesture.input, clientX);
  if (gesture.input.value === value) return;
  gesture.input.value = value;
  gesture.input.dispatchEvent(new Event('input', { bubbles: true }));
}

document.addEventListener(
  'pointerdown',
  (event) => {
    if (event.button !== 0) return;
    const target = event.target as Element | null;
    const input = target?.closest?.('input[type="range"]') as HTMLInputElement | null;
    if (!input) return;
    rangeGesture = {
      input,
      startValue: input.value,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      axis: 'none',
    };
    if (event.pointerType !== 'mouse') {
      // Touch and pen must not jump the thumb to the touch point. Suppress the
      // native jump and drive the value from the horizontal drag instead.
      event.preventDefault();
      input.focus({ preventScroll: true });
      try {
        input.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is best-effort.
      }
    }
  },
  true,
);

// Undo the pointerdown jump (and any move before the gesture is horizontal).
// Mouse clicks may still jump to the clicked point, as desktop users expect.
document.addEventListener(
  'input',
  (event) => {
    const gesture = rangeGesture;
    if (!gesture || event.target !== gesture.input) return;
    if (gesture.axis === 'x' && gesture.pointerType !== 'mouse') {
      const value = rangeValueFromX(gesture.input, gesture.lastX);
      if (gesture.input.value !== value) gesture.input.value = value;
      return;
    }
    if (gesture.axis === 'x') return;
    if (gesture.axis === 'none' && gesture.pointerType === 'mouse') return;
    resetRangeValue(gesture);
  },
  true,
);

document.addEventListener(
  'pointermove',
  (event) => {
    const gesture = rangeGesture;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const dx = Math.abs(event.clientX - gesture.startX);
    const dy = Math.abs(event.clientY - gesture.startY);
    if (gesture.axis === 'none' && Math.max(dx, dy) >= 4) {
      gesture.axis = dx >= dy ? 'x' : 'y';
    }
    if (gesture.axis === 'y') {
      resetRangeValue(gesture);
      return;
    }
    if (gesture.axis === 'x' && gesture.pointerType !== 'mouse') {
      event.preventDefault();
      setRangeFromPointer(gesture, event.clientX);
    }
  },
  true,
);

function endRangeGesture(event: PointerEvent, cancelled: boolean): void {
  const gesture = rangeGesture;
  if (!gesture || gesture.pointerId !== event.pointerId) return;
  // A vertical drag is a page scroll, and a cancelled gesture is not an edit.
  if (cancelled || gesture.axis === 'y') {
    restoreRangeValue(gesture.input, gesture.startValue);
  } else if (gesture.pointerType !== 'mouse') {
    // A touch/pen tap without movement still commits the touched position:
    // nothing moved, so the value is set on finger-up instead of being reverted.
    if (gesture.axis === 'none') {
      // Mark the gesture horizontal first, so the document-level input guard
      // keeps the tap value instead of restoring the start value.
      gesture.axis = 'x';
      setRangeFromPointer(gesture, event.clientX);
    }
    gesture.input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  if (gesture.input.hasPointerCapture(event.pointerId)) {
    gesture.input.releasePointerCapture(event.pointerId);
  }
  rangeGesture = null;
}

document.addEventListener('pointerup', (event) => endRangeGesture(event, false), true);
document.addEventListener('pointercancel', (event) => endRangeGesture(event, true), true);

// Restore every engine control to its default: the GPU gate's provider, mask
// threshold/feather off, tiling off, and the stock edge-refinement config.
function resetEngineOptions(): void {
  const defaultProvider: 'webgpu' | 'wasm' = webGpuUsable() ? 'webgpu' : 'wasm';
  if (selectedProvider !== defaultProvider) {
    selectedProvider = defaultProvider;
    savePref(LS_PROVIDER, selectedProvider);
    actualProvider = 'none';
    window.smokeProvider = selectedProvider;
    applyProviderUi();
    void ensureModelLoaded(true);
  }

  maskAdjust = { ...DEFAULT_MASK_ADJUST };
  saveMaskAdjust();
  applyMaskUi();

  tileGrid = 1;
  savePref('remove-bg:tiles', tileGrid);
  applyTilingUi();

  Object.assign(refineConfig, resolveRefinementConfig());
  applyRefineUi();

  updateReprocessButton();
  log('Engine options reset to their defaults.');
}
resetEngineBtn?.addEventListener('click', resetEngineOptions);

type PendingRun = { resolve: (ms: number) => void; reject: (err: Error) => void };
const pendingRuns = new Map<number, PendingRun>();
let nextRunId = 1;

function failPendingRuns(err: Error): void {
  for (const [id, p] of pendingRuns) {
    pendingRuns.delete(id);
    p.reject(err);
  }
}

// Posts one run message. The tensor buffer is transferred, so it cannot be
// reused after this call.
function postRunMessage(runId: number, imageData: ImageData): void {
  const tensor = imageDataToTensor(
    imageData,
    selectedModel?.inputSize ?? MODEL_SIZE,
    selectedModel?.normalization ?? 'imagenet',
  );
  worker!.postMessage(
    { kind: 'run', runId, tensor, width: imageData.width, height: imageData.height },
    [tensor.buffer],
  );
}

// Runs one inference and resolves with its duration. Rejects if the worker
// reports an error, so callers never wait forever on a failed run.
function runOneInference(): Promise<number> {
  if (!currentImageData || !worker) return Promise.reject(new Error('No image loaded'));
  const imageData = currentImageData;
  setConsoleStatus('Removing background…', true);
  if (window.smokeProvider === 'webgpu' && timings.length === 0) {
    log('First GPU run compiles shaders; this can take a minute or two.');
  }
  const runId = nextRunId++;
  currentRunId = runId;
  smokeRefineStages = null;
  return new Promise<number>((resolve, reject) => {
    pendingRuns.set(runId, { resolve, reject });
    // Transfer the tensor buffer instead of structured-cloning it (12.6 MB/run).
    postRunMessage(runId, imageData);
  });
}



// A GPU run failed mid-execution. Rather than let the worker rebuild a WASM
// session inside the same ORT module (which the aborted GPU run may have left
// corrupted — a numerically wrong, flat mask), discard the whole worker and
// continue on a fresh one pinned to the CPU. The failed run's pending promise is
// reused, so the caller (runSmoke) sees one run that eventually succeeds.
async function restartOnFreshWorker(msg: {
  from: string;
  to: string;
  reason: string;
  runId: number;
}): Promise<void> {
  // A run that already settled (superseded or failed) needs no retry.
  if (!pendingRuns.has(msg.runId)) return;
  log(
    `Provider fallback: ${msg.from} → ${msg.to} (${msg.reason})\n` +
      'WARNING: the GPU could not run this model. Retrying on a fresh CPU worker, ' +
      'which can take several minutes per image.',
  );
  setStage(`Running on CPU (${msg.to}) — this is slow, please wait…`);

  // Discard the worker and its ORT module entirely; a fresh module cannot inherit
  // state from the aborted GPU run. The model bytes go with it, but the asset
  // cache serves them locally on the reload.
  worker?.terminate();
  worker = null;
  workerFailed = false;
  // The retry must run on the CPU; this override is consumed by the next load.
  overrideProvider = msg.to === 'webgpu' ? 'webgpu' : 'wasm';

  worker = createInferenceWorker();
  loadSelectedModel();
  try {
    await waitForModel();
  } catch (e) {
    failPendingRuns(e instanceof Error ? e : new Error(String(e)));
    return;
  }
  // The fresh load's `load-time` message reports its own (clean) provider facts,
  // so record the run-time fallback AFTER it, or it would be overwritten with a
  // bare "no fallback" from the retry's load.
  window.smokeProvider = msg.to;
  fallbackReason = msg.reason;
  if (msg.to === 'wasm' || msg.to === 'webgpu') actualProvider = msg.to;
  updateEnginePill();
  // The run may have settled (superseded or failed) while the worker was
  // loading; only re-run it if it is still pending, or its caller would hang.
  if (!pendingRuns.has(msg.runId) || !currentImageData) return;
  // Re-run the failed inference on the fresh worker, reusing its run id so its
  // pending promise settles when this run finishes. For a tiled run the failed
  // inference was one tile, so re-post that tile's pixels, not the whole image.
  const tiled = tiledRuns.get(msg.runId);
  setConsoleStatus('Removing background…', true);
  if (tiled) postRunMessage(msg.runId, tiled.state.tiles[tiled.tileIndex]);
  else postRunMessage(msg.runId, currentImageData);
}

function finishedRun(): void {
  const avg = timings.reduce((a, b) => a + b, 0) / timings.length;
  const model = selectedModel ? `${selectedModel.id} (${(selectedModel.size / 1048576).toFixed(1)} MB)` : '<none>';
  log(`--- Summary ---`);
  log(`Warm inference timings (${timings.length} run${timings.length === 1 ? '' : 's'}): ${timings.map((t) => t.toFixed(1)).join(', ')} ms`);
  log(`Average: ${avg.toFixed(1)} ms`);
  log(`Provider: ${window.smokeProvider || '<reported above>'}`);
  log(`Model: ${model}`);
}

// One persistent input: a detached element can be collected while the native
// chooser is open, losing the change event.
let photoFileInput: HTMLInputElement | null = null;

function chooseFile(): void {
  flushDeferredNotice();
  if (isRmBgProcessing()) {
    showToast('Background removal is running — wait before adding another photo.', {
      kind: 'warn',
    });
    return;
  }
  if (!photoFileInput) {
    const input = document.createElement('input');
    input.id = 'photoFileInput';
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/webp';
    input.hidden = true;
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      if (f) await loadImageFromFile(f);
      input.value = '';
    });
    studioEl.append(input);
    photoFileInput = input;
  }
  photoFileInput.click();
}

// Drag/drop (MVP §6) and keyboard activation of the drop zone (it is a
// role=button with tabindex, so Enter/Space must do what a click does).
dropZone.addEventListener('click', chooseFile);
dropZone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    chooseFile();
  }
});
// The selected-photo preview replaces the drop zone once a photo exists, so it
// takes over the "choose another image" job: clicking it re-opens the picker.
inputPreviewEl.addEventListener('click', chooseFile);
inputPreviewEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    chooseFile();
  }
});
dropZone.addEventListener('dragover', (e) => {
  if (isRmBgProcessing()) return;
  e.preventDefault();
  dropZone.classList.add('dragover');
});
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
dropZone.addEventListener('drop', async (e) => {
  e.preventDefault();
  dropZone.classList.remove('dragover');
  if (isRmBgProcessing()) {
    showToast('Background removal is running — wait before dropping another photo.', {
      kind: 'warn',
    });
    return;
  }
  const f = e.dataTransfer?.files?.[0];
  if (f) await loadImageFromFile(f);
});

// === Programmatic API for automated/headless runs ===
// window.runSmoke(imgUrl?) loads an image (if given), waits for the model, then
// runs WARM_RUNS inferences and reports a summary via a registered callback.
type RunDone = {
  timings: number[];
  avgMs: number;
  provider: string;
  modelId: string;
};

declare global {
  interface Window {
    runSmoke: (imgUrl?: string, runs?: number) => Promise<RunDone | null>;
    onSmokeDone: ((result: RunDone, maskDataUrl: string) => void) | null;
    smokeModelReady: boolean;
    smokeProvider: string;
    /** Manifest id of the currently loaded model, e.g. 'model_512_int8_fp16'. */
    smokeModelId: string;
    /** Same-origin model URL (the cache key and fallback transport). */
    smokeModelUrl: string;
    /** Absolute asset URL tried directly when a remote asset host is configured. */
    smokeModelDirectUrl: string | null;
    /** Manifest SHA-256 the worker used for this load, or null. */
    smokeModelSha256: string | null;
    /** True when the worker verified the bytes against the manifest SHA-256. */
    smokeModelVerified: boolean;
    /** True while the model download is stopped because the link became metered. */
    smokeModelPaused: boolean;
    /** Per-run refinement stage timings (upscale/filter/cleanup/total), or null. */
    smokeRefineStages: Record<string, unknown> | null;
    /** Resolves once the current job has produced its final (refined) preview. */
    waitForJobSettled: () => Promise<void>;
    crossOriginIsolated: boolean;
    /** Copyable diagnostic report (GPU adapter, model, timings, raw-mask stats). */
    deviceReport: () => string;
    /** The structured diagnostic report object (same data, for scripted tests). */
    diagnosticReport: () => ReturnType<typeof diagnosticReport>;
  }
}

const announcedLog: string[] = [];

async function runSmoke(imgUrl?: string, runs = WARM_RUNS): Promise<RunDone | null> {
  if (imgUrl) {
    try {
      await loadImageFromUrl(imgUrl);
    } catch (e) {
      error(e instanceof Error ? e.message : String(e), 'upload');
      return null;
    }
  }
  if (!currentImageData) {
    error('No image loaded');
    return null;
  }
  // A run needs the model before it can start. On a metered link that is the
  // user's decision, not the photo picker's: ask first and wait for the answer
  // instead of silently spending their data plan. A dismissed prompt cancels
  // the run; Wi-Fi arriving in the meantime resolves it as a confirmation.
  if (!modelReady && !modelError) {
    const canDownload = await ensureModelLoaded();
    if (!canDownload) {
      setStage('Paused — download the model to remove the background.');
      return null;
    }
  }
  hideRecovery();
  clearOutput();
  beginLibraryRun();
  // The panel's progress spans the whole run. A model that still has to be
  // fetched starts in the download band; one already on the device starts at
  // the session-build band, so the bar never sits at a bare 0%. The cache read
  // here covers a model warmed by an earlier visit but not yet loaded into a
  // worker session, which would otherwise show "Download 0%" before the worker
  // reports its cache hit.
  if (!modelReady && !modelError && !modelCachedOnDevice && selectedModel) {
    modelCachedOnDevice = await isUrlCached(selectedModel.url, selectedModel.sha256).catch(
      () => false,
    );
  }
  // A premium pack is pay-per-image from the $5 demo credit, charged only after
  // a successful cut-out. Editing and the free model never reach this branch.
  // The Automation batch already charged its billable images, so it is exempt.
  const premiumPlan = activeVipPlan();
  if (premiumPlan && !automationModelChargeCovered) {
    const account = loadDemoAccount();
    const available = availableCreditCents(account);
    if (available < premiumPlan.demoRateCents) {
      const reason =
        account.balanceCents > 0 && available <= 0
          ? `The ${formatCreditCents(account.limitCents)} manual limit is reached. Raise it in the studio menu or switch to the free model.`
          : `This run costs ${formatCreditCents(premiumPlan.demoRateCents)} and ${formatCreditCents(available)} demo credit is available. Switch to the free model to continue.`;
      setStage('Demo credit unavailable — switch to the free model to continue.');
      showToast(reason, { kind: 'warn', title: 'Not enough demo credit' });
      return null;
    }
  }
  const startPhase = initialProcPhase({
    modelReady,
    modelError: Boolean(modelError),
    modelCached: modelCachedOnDevice,
  });
  beginProcPhase(
    startPhase,
    startPhase === 'prepare' ? phaseExpectedMs('prepare', 0) : 0,
  );
  studioRunStart();
  // Seed the panel with the phase's starting value immediately, so it never
  // flashes a bare 0% for a model that is already on the device.
  refreshProcPercent();
  try {
    await waitForModel();
  } catch (e) {
    endProcPhase();
    studioError();
    // A metered or offline pause is not a failure: the worker stopped on
    // purpose and the download resumes by itself. Only a real download error
    // shows the recovery panel.
    if (!(e instanceof MeteredPauseError) && !(e instanceof OfflinePauseError)) {
      error(e instanceof Error ? e.message : String(e), 'download');
    }
    return null;
  }
  // The session is built; the only remaining work is the inference itself, whose
  // duration we estimate from earlier runs on this device.
  beginProcPhase('inference', estimateInferenceMs(timings));
  refreshProcPercent();
  // Actual processing begins here (the model is ready and inference is about to
  // run) — not when the file picker opened.
  trackProcessingStarted();
  timings.length = 0;
  lastJobSettled = false;
  // Tiled inference runs one worker pass per tile; below the minimum long side
  // the model already sees the photo at ~1x, so tiling only adds cost.
  const longSide = currentImageData ? Math.max(currentImageData.width, currentImageData.height) : 0;
  const useTiling = tileGrid > 1 && longSide >= TILING_MIN_LONG_SIDE;
  if (tileGrid > 1 && !useTiling) {
    log(`Tiling skipped: ${longSide}px is below the ${TILING_MIN_LONG_SIDE}px minimum; running a single pass.`);
  }
  try {
    if (useTiling) {
      await runTiledInference(currentImageData!);
    } else {
      for (let i = 0; i < runs; i++) {
        await runOneInference();
      }
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    endProcPhase();
    studioError();
    error(message, classifyError(message));
    return null;
  }
  // The inference resolves when the mask is back; the cut-out (and its edge
  // refinement, when enabled) is composited afterwards. Wait for the final
  // preview so an automated run reports the refined result, not the interim one.
  await waitForJobSettled();
  finishedRun();
  if (premiumPlan && !automationModelChargeCovered) {
    const charge = chargeDemoCredit(
      premiumPlan.demoRateCents,
      'model',
      undefined,
      undefined,
      premiumPlan.label,
    );
    if (charge.ok) {
      showToast(
        `${formatCreditCents(charge.chargedCents)} demo credit used for ${premiumPlan.label}.`,
        { kind: 'info', title: 'Premium model', durationMs: 5000 },
      );
    } else {
      log(`Premium run finished, but demo credit could not be charged: ${charge.reason}`);
    }
  }
  const result: RunDone = {
    timings: [...timings],
    avgMs: timings.reduce((a, b) => a + b, 0) / timings.length,
    provider: window.smokeProvider ?? announcedLog.join(','),
    modelId: window.smokeModelId ?? selectedModel?.id ?? 'unknown',
  };
  const maskImg = outputBox.querySelector('img');
  window.onSmokeDone?.(result, maskImg?.src ?? '');
  return result;
}

window.runSmoke = runSmoke;

// ——— Automation batch: one cut-out per queued image ———
// The runner reuses the normal single-image path (model load, mask recovery,
// edge refinement, the user's mask settings) instead of a second inference
// pipeline, then hands the panel a private copy of the cut-out to composite.
let automationCutoutBusy = false;
// The batch is charged once up front (handling fee + the active model's
// per-image rate), so the per-image run must not charge the wallet again.
let automationModelChargeCovered = false;

function automationBatchQuote(billableImages: number): AutomationBatchQuote {
  const plan = activeVipPlan();
  const perImageCents = plan?.demoRateCents ?? 0;
  const baseCents = AUTOMATION_BATCH_BASE_CENTS;
  const billable = Math.max(0, Math.floor(billableImages));
  const cents = billable > 0 ? automationQuoteCents(billable, perImageCents, baseCents) : 0;
  const account = loadDemoAccount();
  const available = availableCreditCents(account);
  const affordable = cents <= available;
  const imagesText = `${billable} image${billable === 1 ? '' : 's'}`;
  const label = billable > 0 ? `${imagesText} · ${plan?.label ?? 'free model'}` : 'Library cut-outs only';
  return {
    cents,
    baseCents,
    perImageCents,
    billableImages: billable,
    label,
    affordable,
    reason: affordable
      ? undefined
      : `This batch needs ${formatCreditCents(cents)}, but only ${formatCreditCents(available)} is available under the ${formatCreditCents(account.limitCents)} manual limit.`,
  };
}

function chargeAutomationBatch(billableImages: number): AutomationBatchCharge {
  const quote = automationBatchQuote(billableImages);
  if (quote.billableImages <= 0) return { ...quote, ok: true, chargedCents: 0 };
  const charge = chargeDemoCredit(
    quote.cents,
    'automation',
    undefined,
    undefined,
    `Batch · ${quote.label}`,
  );
  if (!charge.ok) {
    return {
      ...quote,
      ok: false,
      chargedCents: 0,
      reason: `This batch needs ${formatCreditCents(quote.cents)} of demo credit. ${charge.reason}`,
    };
  }
  log(
    `Automation batch credit: ${formatCreditCents(quote.cents)} for ${quote.billableImages} image(s) · ${activeVipPlan()?.label ?? 'free model'}.`,
  );
  showToast(
    `${formatCreditCents(quote.cents)} demo credit used for ${quote.billableImages} image(s).`,
    { kind: 'info', title: 'Batch started', durationMs: 6000 },
  );
  return { ...quote, ok: true, chargedCents: charge.chargedCents };
}

function refundAutomationBatch(unusedImages: number, charge: AutomationBatchCharge): void {
  const unused = Math.max(0, Math.floor(unusedImages));
  if (unused <= 0 || charge.chargedCents <= 0) return;
  const refundCents = automationRefundCents(
    unused,
    charge.billableImages,
    charge.perImageCents,
    charge.chargedCents,
  );
  if (refundCents <= 0) return;
  const label = `Batch refund · ${unused} unused image${unused === 1 ? '' : 's'}`;
  refundDemoCredit(refundCents, 'automation', undefined, undefined, label);
  log(`Automation batch credit refunded: ${formatCreditCents(refundCents)} for ${unused} unused image(s).`);
  showToast(`${formatCreditCents(refundCents)} demo credit returned for ${unused} unused image(s).`, {
    kind: 'info',
    title: 'Batch refund',
    durationMs: 5000,
  });
}

async function canvasFromBlob(blob: Blob): Promise<HTMLCanvasElement | null> {
  try {
    const { img, url } = await imageFromBlob(blob);
    const canvas = canvasFromImage(img);
    URL.revokeObjectURL(url);
    return canvas;
  } catch {
    return null;
  }
}

/** Full-resolution result pixels for a stored Library cut-out. */
async function automationResultBlob(item: AutomationQueueItem): Promise<Blob | null> {
  const entryId = item.libraryId;
  if (entryId != null) {
    const direct = libraryResultBlobs.get(entryId);
    if (direct) return direct;
    const projectId = libraryProjectIds.get(entryId);
    if (projectId) {
      const artifacts = await loadProjectArtifacts(projectId).catch(() => null);
      if (artifacts?.resultBlob) return artifacts.resultBlob;
    }
  }
  // Never fall back to item.blob here: for a raw entry it is the source photo,
  // and compositing that as a cut-out would keep the background.
  return null;
}

/** The original source for an item that still needs the model. */
async function automationSourceBlob(item: AutomationQueueItem): Promise<Blob | null> {
  const entryId = item.libraryId;
  if (entryId != null) {
    const direct = libraryBlobs.get(entryId);
    if (direct) return direct;
    const projectId = libraryProjectIds.get(entryId);
    if (projectId) {
      const artifacts = await loadProjectArtifacts(projectId).catch(() => null);
      if (artifacts?.sourceBlob) return artifacts.sourceBlob;
    }
  }
  if (item.blob) return item.blob;
  return fetch(item.previewUrl)
    .then((res) => res.blob())
    .catch(() => null);
}

async function automationCutout(
  item: AutomationQueueItem,
  engine: AutomationEngineSettings,
): Promise<HTMLCanvasElement | null> {
  // The batch runner is serial, so a previous cut-out should have settled. If
  // one is still finishing (a stopped run, a late refinement), wait for it
  // instead of returning null: skipping here would drop every remaining image
  // in the queue without running the model.
  while (automationCutoutBusy) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  // A Library cut-out is composited from its full-resolution result, never the
  // card's thumbnail preview: the batch ZIP must carry each selected product,
  // not an upscaled grid image.
  if (item.hasCutout) {
    const resultBlob = await automationResultBlob(item);
    if (resultBlob) {
      const canvas = await canvasFromBlob(resultBlob);
      if (canvas) return canvas;
    }
  }
  const sourceBlob =
    (await automationSourceBlob(item)) ??
    (await fetch(item.previewUrl)
      .then((res) => res.blob())
      .catch(() => null));
  if (!sourceBlob) return null;
  const file = new File([sourceBlob], item.name || 'photo.png', {
    type: sourceBlob.type || 'image/png',
  });
  automationCutoutBusy = true;
  automationBatchActive = true;
  automationModelChargeCovered = true;
  try {
    return await withEnginePreset(engine, async () => {
      const loaded = await loadImageFromFile(file, false, false, { quiet: true });
      // A failed decode leaves the previous studio image in place; running the
      // model then would silently re-export that image for this queue slot.
      if (!loaded || !currentImageData) return null;
      const done = await runSmoke();
      if (!done || !lastResultCanvas) return null;
      // A copy, so a later edit to the studio canvas cannot change a finished
      // batch file.
      const copy = document.createElement('canvas');
      copy.width = lastResultCanvas.width;
      copy.height = lastResultCanvas.height;
      const ctx = copy.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(lastResultCanvas, 0, 0);
      return copy;
    });
  } finally {
    automationBatchActive = false;
    automationModelChargeCovered = false;
    automationCutoutBusy = false;
  }
}
window.smokeModelReady = false;
window.smokeModelId = '';
window.smokeModelUrl = '';
window.smokeModelDirectUrl = null;
window.smokeModelSha256 = null;
window.smokeModelVerified = false;
window.smokeModelPaused = false;
// A getter so the harness always reads the current run's stage timings.
Object.defineProperty(window, 'smokeRefineStages', { get: () => smokeRefineStages });
window.waitForJobSettled = waitForJobSettled;
window.deviceReport = diagnosticReportText;
window.diagnosticReport = diagnosticReport;

// ——— Progress state ———
// The stage line, the progress ring, and the processing panel all read from the
// same last-checkpoint state, so they never disagree about what is happening.

// The processing panel's percentage is a single monotonic estimate across the
// whole run: the download band maps its real percentage, and the phases with no
// measurable progress (session build, inference, composite) advance by elapsed
// time within their own band. `activeProcPhase` is the phase the running photo
// is in, or null when nothing is running. See processing-progress.ts.
let activeProcPhase: ProcPhase | null = null;
let activePhaseStartedAt = 0;
let activePhaseExpectedMs = 0;

function beginProcPhase(phase: ProcPhase, expectedMs: number): void {
  activeProcPhase = phase;
  activePhaseStartedAt = performance.now();
  activePhaseExpectedMs = expectedMs;
}

function endProcPhase(): void {
  activeProcPhase = null;
}

// The current phase's contribution to the bar, using the elapsed clock for the
// time-estimated phases so the value keeps climbing between progress messages.
function currentProcPercent(downloadPercent = 0): number | null {
  if (!activeProcPhase) return null;
  const fraction =
    activeProcPhase === 'download'
      ? 0
      : timeFraction(performance.now() - activePhaseStartedAt, activePhaseExpectedMs);
  return overallPercent(activeProcPhase, downloadPercent, fraction);
}

function refreshProcPercent(downloadPercent = 0): void {
  studioProgress(currentProcPercent(downloadPercent));
  if (activeProcPhase) procStageLabelEl.textContent = phaseTerm(activeProcPhase);
}

let lastLoadStage: LoadStage | null = null;
let lastLoadDetail: string | null = null;
let lastProgress: {
  stage: LoadStage;
  percent: number;
  bytes?: number;
  totalBytes?: number;
  detail?: string;
} | null = null;
// The worker measures elapsed time from its own start; this offset maps that
// timeline onto the page's clock so the ticker below can keep counting.
let progressClockOffset = 0;

function resetProgressClock(): void {
  lastProgress = null;
  lastLoadStage = null;
  lastLoadDetail = null;
  progressClockOffset = 0;
}

// ——— Progress rendering ———
// Renders a checkpoint to the stage line, updates the progress ring and the
// single phase term, and logs each new stage exactly once, so the log reads as an
// ordered timeline of the load rather than a stream of percentages.
function updateLoadProgress(msg: {
  stage: LoadStage;
  percent: number;
  bytes?: number;
  totalBytes?: number;
  elapsedMs: number;
  detail?: string;
}): void {
  if (!lastProgress) progressClockOffset = performance.now() - msg.elapsedMs;
  lastProgress = msg;
  // The single status line shows the detailed checkpoint (bytes + elapsed) and
  // animates while the load runs.
  setConsoleStatus(describeProgress(msg), true);

  if (msg.stage === 'cache-hit' || msg.stage === 'downloaded' || msg.stage === 'ready') {
    modelCachedOnDevice = true;
  } else if (msg.stage === 'downloading') {
    modelCachedOnDevice = false;
  }
  const vipPlan = selectedModel ? vipModelById(selectedModel.id) : null;
  if (vipPlan) {
    const vipPct = Math.max(0, Math.min(100, Math.round(msg.percent)));
    const text =
      msg.stage === 'downloading'
        ? `downloading — ${vipPct}% of ${formatVipBytes(msg.totalBytes ?? vipPlan.weightsBytes)}`
        : msg.stage === 'downloaded'
          ? 'verifying the download…'
          : msg.stage === 'cache-hit'
            ? 'already on this device'
            : msg.stage === 'creating-session'
              ? 'building the session…'
              : msg.stage === 'ready'
                ? 'on this device'
                : `preparing ${formatVipBytes(vipPlan.weightsBytes)} download`;
    if (vipDownloadStatus?.text !== text) {
      updateVipDownloadStatus({ id: vipPlan.id, text });
    }
  }
  const phase = phaseForStage(msg.stage);
  const pct = Math.max(0, Math.min(100, Math.round(msg.percent)));
  if (msg.stage === 'cache-check') {
    // The storage probe is not a download of its own. Keep the phase the run
    // started in: a cached model stays in prepare, a first fetch stays in
    // download, and the label never flashes "Download 0%" before a cache hit.
    refreshProcPercent();
  } else if (phase === 'download') {
    // Only the download has a real, measurable percentage; the panel maps it into
    // its band of the run beside the global percentage.
    if (activeProcPhase !== 'download') beginProcPhase('download', 0);
    refreshProcPercent(pct);
  } else {
    // Everything else (runtime, session creation) is not a measurable
    // percentage, so the panel stays indeterminate rather than lying.
    // A cached model reports its download stage during the run; once it is past
    // that, move the panel from the download band into the prepare band.
    if (activeProcPhase === 'download') beginProcPhase('prepare', phaseExpectedMs('prepare', 0));
    refreshProcPercent();
  }

  const detail = msg.detail ?? null;
  if (msg.stage !== lastLoadStage || (detail && detail !== lastLoadDetail)) {
    lastLoadStage = msg.stage;
    lastLoadDetail = detail;
    const extra = detail ? ` (${detail})` : '';
    log(`Load stage: ${msg.stage}${extra}`);
  }
}

// Re-render the last checkpoint on a timer. Progress messages only arrive when
// something changes, so a stalled download previously froze the whole line at
// "(0.0s)" — indistinguishable from a hang, and the reason a stuck model fetch
// looked like a dead page. With the clock running, a stall is visible: the byte
// count stops while the elapsed time keeps climbing.
setInterval(() => {
  if (!lastProgress || modelReady || modelError) return;
  setStage(
    describeProgress({ ...lastProgress, elapsedMs: performance.now() - progressClockOffset }),
  );
}, 500);

// Keep the processing panel's percentage climbing while a run is in progress.
// The unmeasurable phases have no event stream of their own, so without this
// tick the bar would freeze; it stops the moment the phase ends or the model
// reports an error.
setInterval(() => {
  if (activeProcPhase === null || modelError) return;
  const downloadPercent = lastProgress?.stage === 'downloading' ? lastProgress.percent : 0;
  refreshProcPercent(downloadPercent);
}, 250);

// ——— Boot ———
// Order: build the provider gate (cheap) and load the manifest (source of truth
// for models). The worker, asset cache and default model start on the first
// Studio open (`openStudio` → `ensureEngineStarted`), so a landing-page visitor
// never downloads the model or reserves its ~1 GB of transient memory.
// No model binary is committed; npm run fetch-models downloads them and writes
// the manifest.
setStage('Starting…');
log(`Build ${__BUILD_ID__}`);
log('Detecting GPU…');

// The landing page's before/after comparisons are pure DOM and independent of
// the model, so wire them immediately rather than waiting on boot().
initCompareSliders();
initShowcaseGallery();
initSupportCarousel();

async function loadSampleIntoStudio(url: string, filename: string): Promise<void> {
  setStudioTab('step', true);
  openStudio();
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    const file = new File([blob], filename, { type: blob.type || 'image/jpeg' });
    await loadImageFromFile(file);
  } catch {
    showToast('Could not load sample image into Studio.', { kind: 'warn', title: 'Sample unavailable' });
  }
}

initLandingWorkspace((url, filename) => {
  void loadSampleIntoStudio(url, filename);
});

initCommandPalette({
  onAction: (action) => {
    switch (action.type) {
      case 'open-studio': {
        openStudio();
        if (action.tab) setStudioTab(action.tab, true);
        break;
      }
      case 'load-sample': {
        void loadSampleIntoStudio(action.url, action.filename);
        break;
      }
      case 'scroll-to': {
        if (studioEl.classList.contains('is-open')) closeStudio();
        const target = document.querySelector(action.selector);
        target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        break;
      }
      case 'set-theme': {
        setThemePreference(action.mode);
        break;
      }
    }
  },
});

// The console and the engine sidebar both start hidden so the first photo gets
// the whole workspace; each stays one tap away in the studio top bar.
setSidebarCollapsed(true);
setConsoleVisible(false);

// ——— Privacy-first analytics ———
// Custom-event endpoint comes from VITE_ANALYTICS_ENDPOINT and the Cloudflare
// Web Analytics beacon token from VITE_CF_WEB_ANALYTICS_TOKEN, both at build
// time. When both are empty (the default) analytics is fully disabled and no UI
// is shown. Every measurement is consent-gated and fire-and-forget, so analytics
// can never delay image processing or downloads. The quality-report form reuses
// the SAME diagnostic structure as the Console's Copy report button
// (diagnosticReport), so there is one report shape and one builder.
let analyticsUi: AnalyticsUi | null = null;
{
  // The build-time endpoint is the real configuration. A same-origin, relative
  // `?analytics=/path` override exists only for automated runs and local testing
  // (e.g. `?analytics=/__analytics`); an absolute URL is ignored so this can
  // never point the browser at a third-party origin.
  const override = urlParams.get('analytics');
  const endpoint = override && override.startsWith('/')
    ? override
    : (import.meta.env.VITE_ANALYTICS_ENDPOINT ?? '').trim();
  const webAnalyticsToken = (import.meta.env.VITE_CF_WEB_ANALYTICS_TOKEN ?? '').trim();
  analyticsUi = initAnalyticsUi({
    endpoint,
    webAnalyticsToken,
    appVersion: __BUILD_ID__,
    diagnostics: diagnosticReport,
    onReportSubmitted: () => {
      // Confirmation is a plain toast; the report itself is already stored.
      showToast('Thanks — your report was sent.', { kind: 'success', title: 'Report sent' });
    },
  });
  if (analyticsUi.enabled) {
    analyticsUi.maybeShowConsent();
    // A session that already granted consent starts counting now.
    analyticsUi.client.sessionStarted();
  }
}

// ——— Analytics lifecycle helpers ———
// Thin wrappers so the pipeline code reads clearly and a missing/disabled
// analytics client is always a safe no-op.
function analyticsProvider(): 'webgpu' | 'wasm' {
  const p = window.smokeProvider || selectedProvider;
  return p === 'webgpu' ? 'webgpu' : 'wasm';
}
function trackProcessingStarted(): void {
  analyticsUi?.client.processingStarted();
}
function trackProcessingSucceeded(): void {
  analyticsUi?.client.processingSucceeded({
    model_id: selectedModel?.id,
    processing_provider: analyticsProvider(),
  });
}
function trackProcessingFailed(reason: FailureReason): void {
  analyticsUi?.client.processingFailed(reason);
}
function trackDownloadInitiated(): void {
  analyticsUi?.client.downloadInitiated({
    model_id: selectedModel?.id,
    processing_provider: analyticsProvider(),
  });
}

// Header: full lockup, full-height bar and the labelled Studio button at the top
// of the page. Scrolling down collapses it (shorter bar, the brand crossfades to
// the figure-only mark, the Studio button drops its label); scrolling back up
// expands it, and at the very top it is always full height. data-collapsed drives
// all three in CSS (src/style.css), so there is no per-scroll class churn.
const brandLink = document.getElementById('brandLink');
// A direction-aware header (the common "hide on scroll down, reveal on scroll
// up" pattern). Collapsing needs a small downward move so a jittery or
// sub-pixel scroll does not collapse on the first pixel; expanding is immediate
// so the full bar returns the moment the user scrolls back up. Near the top the
// header is always expanded, so the top of the page is never left collapsed —
// including after a viewport resize, which the old height-based check got stuck on.
const COLLAPSE_AFTER_PX = 8; // must scroll this far DOWN past the last top before collapsing
const TOP_REVEAL_PX = 4; // at or above this scrollY the header is always expanded
let lastScrollY = window.scrollY;
let headerCollapsed = false;
function updateHeaderCollapse(): void {
  if (!brandLink) return;
  const y = window.scrollY;
  const goingDown = y > lastScrollY + COLLAPSE_AFTER_PX;
  const goingUp = y < lastScrollY - 1;
  if (y <= TOP_REVEAL_PX) headerCollapsed = false;
  else if (goingDown) headerCollapsed = true;
  else if (goingUp) headerCollapsed = false;
  lastScrollY = y;
  brandLink.dataset.collapsed = headerCollapsed ? 'true' : 'false';
  siteHeaderEl.dataset.collapsed = headerCollapsed ? 'true' : 'false';
}
window.addEventListener('scroll', updateHeaderCollapse, { passive: true });
updateHeaderCollapse();

let engineStarted = false;
let manifestRetryTimer: number | null = null;
let workspaceRestorePromise: Promise<void> | null = null;
// True while the model is absent because the browser is offline. The online
// handler resumes the download automatically; no reload is needed.
let pendingModelResume = false;

/** Restores the last photo (and the Library) once, independent of the engine. */
function ensureWorkspaceRestored(): Promise<void> {
  if (workspaceRestorePromise) return workspaceRestorePromise;
  workspaceRestorePromise = (async () => {
    try {
      await restorePersistedProject();
    } catch (e) {
      log(`WARNING: could not restore the last workspace (${e instanceof Error ? e.message : String(e)}).`);
    }
    try {
      await hydrateLibraryFromWorkspace();
    } catch (e) {
      log(`WARNING: could not list the saved projects (${e instanceof Error ? e.message : String(e)}).`);
    }
  })();
  return workspaceRestorePromise;
}

/** Loads the manifest, falling back to the last good copy on this device. */
async function tryLoadManifest(): Promise<boolean> {
  try {
    const loaded = await loadModelsManifest();
    models = loaded.manifest.models;
    log(
      loaded.source === 'cache'
        ? `Model manifest: ${models.length} model(s) — ${models.map((m) => m.id).join(', ')} (saved copy; the network is unavailable)`
        : `Model manifest: ${models.length} model(s) — ${models.map((m) => m.id).join(', ')}`,
    );
    return true;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // Keep this on the stage line/log but do not pop a toast or recovery panel:
    // the user has not done anything yet, and an offline launch is expected to
    // resolve itself when the connection returns.
    log(`ERROR: ${message}`);
    recordDiagnosticError(message);
    processingLabel.classList.remove('working');
    processingLabel.classList.add('is-error');
    processingLabel.textContent =
      navigator.onLine === false
        ? 'Offline — waiting for a connection…'
        : 'Model manifest unavailable — waiting to retry…';
    deferNotice(
      'The model files could not be loaded. Reconnect, then try again — nothing was lost.',
      'download',
    );
    return false;
  }
}

function stopManifestRetry(): void {
  if (manifestRetryTimer === null) return;
  window.clearInterval(manifestRetryTimer);
  manifestRetryTimer = null;
}

function scheduleManifestRetry(): void {
  if (manifestRetryTimer !== null) return;
  manifestRetryTimer = window.setInterval(() => {
    if (!navigator.onLine) return;
    void (async () => {
      if (!(await tryLoadManifest())) return;
      stopManifestRetry();
      clearDeferredNotice();
      // The retry only fetches the manifest; the engine stays cold until the
      // Studio is opened, so a landing-page visitor never loads the model.
      if (document.body.classList.contains('studio-open')) await ensureEngineStarted();
    })();
  }, 5000);
}

/** Starts the worker and the model path once the manifest is known. */
async function startEngine(): Promise<void> {
  if (engineStarted || !models.length) return;
  engineStarted = true;

  // Mask adjustments: from localStorage, with ?maskThreshold= / ?maskFeather=
  // overriding for automated runs. The UI always offers them (defaults off).
  maskAdjust = initMaskAdjust();
  applyMaskUi();
  log(`Mask adjust: threshold ${maskAdjust.threshold || 'off'}, feather ${maskAdjust.feather || 'off'}`);

  // Resolve defaults: provider can come from ?provider=, then localStorage,
  // then the GPU gate (GPU only for a modern hardware adapter, else CPU). The
  // model is the single served artifact (model_512_int8_fp16.onnx), overridable
  // with ?model= for scripted runs.
  selectedProvider = resolveProvider();
  selectedModel = resolveModel();

  announceModel();
  applyProviderUi();
  renderModelPicker();
  void refreshDownloadedVipModels();
  log(`Provider default: ${selectedProvider}`);
  log(`Model default: ${selectedModel.id}`);

  await initWorker();
  setStage('Select a photo to download the model and remove its background.');
  log('Select a photo to download the model and remove its background.');

  // A saved VIP pack only stays selected while its bytes are on this device. If
  // the cache was cleared, fall back to the free model instead of starting a
  // multi-hundred-MB transfer just because the Studio opened; the user can pick
  // the pack again (and confirm the download) in Engine controls.
  const savedVip = forcedModel ? null : activeVipPlan();
  if (savedVip && !(await isPackCached(savedVip))) {
    const free = freeManifestModel();
    if (free) {
      selectedModel = free;
      savePref(LS_MODEL, free.id);
      vipDownloadStatus = null;
      renderModelPicker();
      log(`Saved VIP pack ${savedVip.label} is not on this device; using the free model.`);
    }
  }

  // Offline with no model on this device: wait instead of hammering a dead
  // network. The online handler starts the download; partial bytes from an
  // interrupted transfer are resumed by the worker.
  if (navigator.onLine === false && !(await isUrlCached(selectedModel.url, selectedModel.sha256).catch(() => false))) {
    // No pending flag: nothing was requested yet, so the online handler still
    // runs the metered-connection gate instead of spending data silently.
    setStage('Offline — the model will download when the connection returns.');
    log('Offline: the model is not on this device yet; waiting for a connection.');
  } else if (await needsDownloadConfirmation()) {
    // Decide whether to confirm before the (large) first download. Wi-Fi and
    // unknown/desktop connections load straight away; a cellular or data-saver
    // connection asks first, stating the model size — but only when the model is
    // not already on this device, and not once the user has said "remember".
    showNetWarn();
    log('Waiting for confirmation before the model download (metered connection).');
  } else {
    autoLoadModel();
  }

  // Keep checking for an unmetered link: if this visit is waiting on a metered
  // connection (or the download failed), the model still downloads in the
  // background as soon as Wi-Fi is available.
  startModelFetchLoop();
}

// The engine is cold until the Studio opens or a photo action needs it. Loading
// the 58 MB model and its ORT session at boot would spend the landing page's
// memory (the model needs ~1 GB of transient tensors) before the visitor has
// asked for anything, which is what made desktop tabs run out of memory.
let engineStartPromise: Promise<void> | null = null;

function ensureEngineStarted(): Promise<void> {
  // Await an in-flight start even though `startEngine` has already flipped
  // `engineStarted`: a photo action can arrive while the worker is still being
  // created, and returning early would make it see a null worker and abort.
  if (engineStartPromise) return engineStartPromise;
  if (engineStarted) return Promise.resolve();
  engineStartPromise = (async () => {
    if (!models.length) {
      if (!(await tryLoadManifest())) {
        scheduleManifestRetry();
        return;
      }
      stopManifestRetry();
      clearDeferredNotice();
    }
    await startEngine();
  })()
    .catch((e) => {
      // `openStudio` fires this without awaiting it, so surface a failure here
      // instead of leaving an unhandled rejection in the console.
      error(e instanceof Error ? e.message : String(e), 'generic');
    })
    .finally(() => {
      engineStartPromise = null;
    });
  return engineStartPromise;
}

async function boot(): Promise<void> {
  // GPU gate first: it decides which provider is offered and the default. The
  // shared device probe lets an unverified mobile adapter stay off the default
  // (it remains selectable; see provider-gate.ts).
  gpuState = await detectWebGpu({ deviceClass: readDeviceMobile() ? 'mobile' : 'desktop' });
  log(gpuState.reason);
  // Probe whenever an adapter exists — even one the gate did not endorse — so the
  // GPU stays selectable in Advanced options (the user is warned, not blocked).
  if (gpuState.adapterPresent) {
    // Only request the WebGPU-capable ORT bundle when this host can actually
    // serve it (see webGpuRuntimeHosted). Probed before the worker starts so a
    // host without the jsep binary never 404s the worker's importScripts.
    runtimeHasWebGpuBundle = await webGpuRuntimeHosted();
    log(runtimeHasWebGpuBundle ? 'WebGPU runtime files are served by this host.' : 'This host does not serve the WebGPU runtime; CPU (WASM) will be used.');
  }

  // Durable storage is best-effort and never blocks the first paint. The saved
  // photo is restored regardless of the manifest/model: an offline launch must
  // still show the last edit that is already on this device.
  void ensurePersistentStorage()
    .then((health) =>
      log(
        health.persisted
          ? `Storage is persistent (${health.percentUsed}% of quota used).`
          : 'Storage is best-effort; the browser may evict it under pressure.',
      ),
    )
    .catch(() => {});
  void ensureWorkspaceRestored();

  // The manifest is small and cached, so it loads at boot; the engine itself
  // stays cold until the Studio opens (see `ensureEngineStarted`). A landing
  // page visit must not download the model or reserve its memory.
  if (await tryLoadManifest()) {
    setStage('Ready — open the Studio to process a photo.');
    // Automation drives `window.runSmoke` without opening the Studio and waits
    // on `smokeModelReady`, so it keeps the eager engine it had before. A real
    // visitor's landing page stays cold.
    if (navigator.webdriver) void ensureEngineStarted();
  } else {
    scheduleManifestRetry();
  }

  // React immediately to a mid-session switch: pause an in-flight download the
  // moment the link becomes metered (the periodic loop already handles the
  // reverse, Wi-Fi returning).
  watchConnectionChanges();

  // The Worker owns the entitlement rows; the cached answer decides whether the
  // Automation tab is locked. A failed fetch keeps the cache, and an empty cache
  // keeps the tab available.
  void refreshEntitlements();
  void settleCheckoutReturn();
}

/** PayPal sends the buyer back with `?checkout=success&token=<orderId>`. The
 *  capture is asked for once, then the query is cleaned so a reload cannot
 *  replay it. */
async function settleCheckoutReturn(): Promise<void> {
  const { orderId, cancelled } = checkoutReturn(window.location.search);
  if (cancelled) {
    showToast('Checkout cancelled. Nothing was charged.', { kind: 'info', title: 'VIP pack' });
  }
  if (!orderId) return;
  const clean = new URL(window.location.href);
  for (const key of ['checkout', 'token', 'PayerID']) clean.searchParams.delete(key);
  window.history.replaceState({}, '', `${clean.pathname}${clean.search}${clean.hash}`);
  const summary = await captureCheckout(orderId);
  if (summary) {
    showToast(
      summary.automation
        ? 'Payment confirmed. Your pack and the Automation tab are unlocked.'
        : 'Payment confirmed. Your pack is being prepared.',
      { kind: 'success', title: 'VIP pack' },
    );
  } else {
    showToast('Payment is still being confirmed. It will appear in your account shortly.', {
      kind: 'warn',
      title: 'VIP pack',
    });
  }
}

// The default model is downloaded once and then served from this device, so a
// confirmed download makes every later visit instant.
function autoLoadModel(): void {
  // A worker that failed to start already has its error on screen; loading a
  // model through it would only replace that error with a load that never
  // completes.
  if (workerFailed) return;
  loadSelectedModel();
}

// ——— Live connection guard ———
// The Network Information API fires "change" on every rtt/downlink update, so the
// last class is remembered and the pure decision (connectionChangeAction) only
// acts on a real crossing of the metered boundary.
let lastConnectionClass: ConnectionClass | null = null;

function watchConnectionChanges(): void {
  const conn = (
    navigator as Navigator & {
      connection?: { addEventListener?: (type: string, listener: () => void) => void };
    }
  ).connection;
  lastConnectionClass = currentConnectionClass();
  if (!conn || typeof conn.addEventListener !== 'function') return;
  conn.addEventListener('change', () => {
    const next = currentConnectionClass();
    const action = connectionChangeAction(lastConnectionClass ?? next, next, modelLoadInFlight);
    lastConnectionClass = next;
    if (action === 'pause') {
      // The download was running on Wi-Fi and the link just became metered: stop
      // it rather than spend the user's data plan unasked.
      pauseModelForMetered('Connection switched to mobile data; pausing the model download.');
    }
  });
}

// ——— Online / offline ———
// Losing the connection is not a dead end: the partial model bytes stay in
// IndexedDB and the same page resumes (or starts over) when the browser reports
// that it is online again. No reload prompt and no automatic popup on launch.
async function handleOnline(): Promise<void> {
  log('Connection restored.');
  if (!engineStarted) {
    if (!(await tryLoadManifest())) return;
    stopManifestRetry();
    clearDeferredNotice();
    // A landing-page visitor only needs the manifest refreshed; the engine
    // starts on the first Studio open, not because the network came back.
    if (document.body.classList.contains('studio-open')) await ensureEngineStarted();
    return;
  }
  // A cold offline launch can reach the manifest and model setup but fail to
  // fetch the ORT runtime files. Recreate the worker now that the network is
  // back, then resume the model from the bytes already on this device.
  if (workerFailed) {
    log('Online: restarting the inference worker.');
    worker?.terminate();
    worker = null;
    workerFailed = false;
    await initWorker();
  }
  if (!selectedModel || modelReady || modelLoadInFlight) return;
  const cached = await isUrlCached(selectedModel.url, selectedModel.sha256).catch(() => false);
  modelCachedOnDevice = cached;
  const downloadFailed = !!modelError && classifyError(modelError) === 'download';
  const shouldResume = cached || pendingModelResume || downloadFailed;
  pendingModelResume = false;
  modelError = null;
  hideRecovery();
  clearDeferredNotice();
  if (shouldResume) {
    setStage('Connection restored — resuming the model download…');
    log('Online: resuming the model download.');
    loadSelectedModel();
    return;
  }
  // Nothing was requested before the drop: run the normal gate so a metered
  // connection still asks before spending data.
  await ensureModelLoaded();
}

function handleOffline(): void {
  log('Offline.');
  if (modelLoadInFlight) {
    log('Offline: pausing the model download; the bytes already received are kept.');
    worker?.postMessage({ kind: 'cancel-model', reason: 'offline' });
    return;
  }
  if (!modelReady) {
    // Only an interrupted/failed transfer is resumed without asking again. A
    // cold offline launch has no consent yet, so the online handler runs the
    // metered gate.
    if (modelError && classifyError(modelError) === 'download') {
      pendingModelResume = true;
      // The recovery panel's only useful action would be "retry", which cannot
      // work until the connection returns; the online handler retries for us.
      modelError = null;
      hideRecovery();
    }
    setStage('Offline — waiting for a connection…');
  }
}

window.addEventListener('online', () => void handleOnline());
window.addEventListener('offline', handleOffline);

// Besides the one-shot load at boot, the page checks on a timer whether the
// model still needs downloading, so a visit that started on a metered link (or
// whose download failed) warms the on-device cache as soon as an unmetered link
// is available — without waiting for the user to pick a photo. A tick is a no-op
// unless the connection is unmetered and the model is still absent, so a metered
// link, a cached model, or an in-flight download all leave it alone.
const MODEL_FETCH_INTERVAL_MS = 2000;
let modelFetchTimer: number | null = null;

function startModelFetchLoop(): void {
  if (modelFetchTimer !== null) return;
  modelFetchTimer = window.setInterval(() => void modelFetchTick(), MODEL_FETCH_INTERVAL_MS);
  void modelFetchTick();
}

function stopModelFetchLoop(): void {
  if (modelFetchTimer === null) return;
  clearInterval(modelFetchTimer);
  modelFetchTimer = null;
}

async function modelFetchTick(): Promise<void> {
  if (!selectedModel || workerFailed) return;
  if (modelReady) {
    stopModelFetchLoop();
    return;
  }
  // Do not open the cache/IndexedDB while the worker is writing the model; that
  // only competes with the download and the durable write.
  if (modelLoadInFlight) return;
  // A failed attempt waits for the online event or an explicit retry; retrying
  // every couple of seconds would hammer a host that is genuinely missing the
  // model.
  if (modelError) return;
  // The online event owns the resume; a dead link must not start a request.
  if (navigator.onLine === false) return;
  const cached = await isUrlCached(selectedModel.url, selectedModel.sha256).catch(() => false);
  modelCachedOnDevice = cached;
  if (cached) {
    // The model is already on this device; the loop has nothing left to do.
    stopModelFetchLoop();
    return;
  }
  const connection = currentConnectionClass();
  if (
    !shouldAutoFetchModel({
      connection,
      cached,
      ready: modelReady,
      inFlight: modelLoadInFlight,
    })
  ) {
    return;
  }
  // An unmetered link is available and the model is still absent, so the earlier
  // "may be metered" prompt no longer applies. Resolve any run waiting on that
  // prompt as a confirmation before starting the download.
  settleDownloadPrompt(true);
  log(`Unmetered connection detected and the model is not on this device yet; downloading it now (${connection}).`);
  loadSelectedModel();
}

// The full gate: skip the prompt when consent is already given this session, the
// model is already cached on this device, or the connection does not look
// metered. Consent is per-session; it is never remembered across visits.
async function needsDownloadConfirmation(): Promise<boolean> {
  if (!selectedModel) return false;
  // Offline there is nothing to confirm yet; the online handler starts the
  // transfer, and the prompt (if any) is evaluated then.
  if (navigator.onLine === false) return false;
  // An explicit ?model=/?provider= override is a deliberate, scripted choice,
  // and an automated (WebDriver) session must never block on a modal — CI's
  // Chromium reports a metered-looking connection, which would otherwise stall
  // the harness. The metered test opts out of the WebDriver flag itself.
  const confirmed =
    bypassDownloadPromptOnce ||
    sessionStorage.getItem('remove-bg:download-confirmed') === '1' ||
    Boolean(forcedModel || forcedProvider || navigator.webdriver);
  // The model may already be on this device (Cache API), in which case there is
  // nothing to download and no reason to warn about data usage.
  const cached = await isUrlCached(selectedModel.url, selectedModel.sha256).catch(() => false);
  modelCachedOnDevice = cached;
  if (cached) log('Model already on this device; skipping the download confirmation.');
  return shouldConfirmDownload({
    sizeBytes: selectedModel.size,
    cached,
    confirmed,
  });
}

function showNetWarn(): void {
  if (!selectedModel) return;
  // The model labels already carry their size, so the confirmation states the
  // exact byte size without repeating the label.
  netWarnText.textContent = downloadConfirmationText(selectedModel.size);
  netWarnEl.hidden = false;
  netWarnConfirm.focus();
}

// The prompt shown after the connection switched to metered mid-download. The
// copy is different from the cold-visit one: it explains that the transfer was
// stopped, not that it never began.
function showMeteredPausePrompt(): void {
  if (!selectedModel) return;
  netWarnText.textContent = meteredSwitchNotice(selectedModel.size);
  netWarnEl.hidden = false;
  setStage('Paused — mobile data detected');
  netWarnConfirm.focus();
}

// A run that needs the model waits on this promise while the prompt is up, so
// the transfer starts only after the user answers. Wi-Fi arriving also resolves
// it as a confirmation (the background fetch loop can download for free).
let downloadPromptPromise: Promise<boolean> | null = null;
let downloadPromptResolve: ((confirmed: boolean) => void) | null = null;

function requestDownloadConfirmation(): Promise<boolean> {
  if (!selectedModel) return Promise.resolve(true);
  if (sessionStorage.getItem('remove-bg:download-confirmed') === '1') {
    return Promise.resolve(true);
  }
  if (!downloadPromptPromise) {
    showNetWarn();
    downloadPromptPromise = new Promise<boolean>((resolve) => {
      downloadPromptResolve = resolve;
    });
  }
  return downloadPromptPromise;
}

function settleDownloadPrompt(confirmed: boolean): void {
  netWarnEl.hidden = true;
  downloadPromptResolve?.(confirmed);
  downloadPromptResolve = null;
  downloadPromptPromise = null;
}

/**
 * Makes the model available, asking first on a metered link. Resolves false when
 * the user declines the download, so a caller can abandon its run instead of
 * hanging on a model that will never arrive. `force` reloads the model even when
 * one is already ready (a provider change).
 */
async function ensureModelLoaded(force = false): Promise<boolean> {
  // Any caller that needs the model starts the engine first: this covers a photo
  // action that races the Studio opening, and a direct `runSmoke` call.
  await ensureEngineStarted();
  if (!selectedModel || !worker) return false;
  if (!force && (modelLoadInFlight || modelReady)) return true;
  if (modelLoadInFlight) {
    // A force load (switching to a VIP pack) must wait for the current model to
    // settle; returning early would leave the old session active.
    try {
      await waitForModel();
    } catch {
      // The previous load failed; the forced load below replaces it.
    }
    if (!selectedModel || !worker) return false;
  }
  flushDeferredNotice();
  // A photo action while offline: say so once (the user acted), keep the app
  // usable, and let the online handler start the download. A model already on
  // this device can still load without the network.
  if (navigator.onLine === false && selectedModel) {
    const cached = await isUrlCached(selectedModel.url, selectedModel.sha256).catch(() => false);
    modelCachedOnDevice = cached;
    if (!cached) {
      pendingModelResume = true;
      setStage('Offline — the model will download when the connection returns.');
      showToast('You are offline. The model download will resume automatically when you reconnect.', {
        kind: 'warn',
        title: 'Offline',
      });
      return false;
    }
  }
  if (await needsDownloadConfirmation()) {
    const confirmed = await requestDownloadConfirmation();
    // The prompt's confirm button starts the download itself; this covers a
    // consent remembered from earlier in the session, when no prompt appears.
    if (confirmed && !modelLoadInFlight && !modelReady) autoLoadModel();
    return confirmed;
  }
  // No confirmation needed: any stale prompt is answered and the download starts.
  settleDownloadPrompt(true);
  if (force) loadSelectedModel();
  else autoLoadModel();
  return true;
}

function confirmDownload(): void {
  sessionStorage.setItem('remove-bg:download-confirmed', '1');
  log('Download confirmed by the user; starting the model download.');
  settleDownloadPrompt(true);
  autoLoadModel();
}

netWarnConfirm.addEventListener('click', confirmDownload);
netWarnDismiss.addEventListener('click', () => {
  settleDownloadPrompt(false);
  setStage('Paused — choose a photo to download the model and remove its background.');
  // A dismissal is not a dead end: choosing a photo asks again before spending
  // data, and Wi-Fi can still fetch the model in the background.
});

renderStudioView();
initParallelBackground();
initScrollAssembly();

boot().catch((e) => error(e instanceof Error ? e.message : String(e)));