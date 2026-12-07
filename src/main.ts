// Main thread: orchestrates the Phase 2 product workflow.
// - loads a local test image
// - auto-loads the default model on page start (selectable, per-model + per-
//   provider buckets/persistence)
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
import {
  validateFileTypeAndSize,
  validateDimensions,
  DEFAULT_UPLOAD_LIMITS,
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
  ASSET_BASE,
} from './features/background-removal/asset-cache';
import { describeProgress, phaseForStage } from './features/background-removal/load-progress';
import {
  estimateInferenceMs,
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
  fetchModelsManifest,
  defaultModelId,
  resolveModelParam,
} from './features/background-removal/model-manifest';
import { initCompareSliders } from './features/compare-slider';
import { initShowcaseGallery } from './features/showcase-gallery';
import { initSupportCarousel } from './features/support-carousel';
import { initCommandPalette } from './features/command-palette';
import { initLandingWorkspace } from './features/workspace-preview';
import {
  isThemePreference,
  nextTheme,
  resolveTheme,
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
import {
  BULK_LIMIT,
  addBulkItem,
  bulkActiveCount,
  bulkCapacity,
  bulkCheckedCount,
  bulkDoneCount,
  initialBulkState,
  removeBulkItem,
  removeBulkItems,
  selectBulkItem,
  selectedBulkItem,
  setBulkBackground,
  setBulkChecked,
  setBulkCheckedAll,
  updateBulkItem,
  type BulkItem,
  type BulkState,
} from './features/background-removal/bulk-batch';
import { classifyLogLine } from './features/background-removal/console-log';
import { initAnalyticsUi, type AnalyticsUi } from './features/analytics/ui';
import type { FailureReason } from './features/analytics/events';
import type {
  LoadStage,
  ModelManifestEntry,
  WorkerProgressMessage,
} from './features/background-removal/types';
import {
  createAutomationPanel,
  type AutomationPreselectionBundle,
} from './features/automation/automation-panel';
import { AUTOMATION_QUEUE_LIMIT } from './features/automation/automation-queue';
import { presetStore } from './features/automation/preset-store';
import type { PhotoPresetSettings, Preset } from './features/automation/preset-types';
import { createScenePanel } from './features/scenes/scene-panel';
import { createSocialPanel } from './features/social/social-panel';
import { createFilenamePrompt } from './features/background-removal/filename-prompt';
import { createImageEditorDialog } from './features/background-removal/image-editor-dialog';
import {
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
  updateProjectMaskSettings,
  type ProjectRecord,
  type ProjectArtifacts,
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
const bulkDownloadBtn = document.getElementById('bulkDownloadBtn') as HTMLButtonElement | null;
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
const toastHost = document.getElementById('toastHost')!;

// ——— Studio layer, editor tabs, processing progress ———
const studioEl = document.getElementById('studio')!;
const studioLaunchBtn = document.getElementById('studioLaunch')! as HTMLButtonElement;
const studioCloseBtn = document.getElementById('studioClose')! as HTMLButtonElement;
const studioSplashEl = document.getElementById('studioSplash');
const procPctEl = document.getElementById('procPct')!;
const procStageLabelEl = document.getElementById('procStageLabel')!;
const tabButtons: Record<StudioTab, HTMLButtonElement> = {
  step: document.getElementById('tabStep')! as HTMLButtonElement,
  scene: document.getElementById('tabScene')! as HTMLButtonElement,
  bulk: document.getElementById('tabBulk')! as HTMLButtonElement,
  library: document.getElementById('tabLibrary')! as HTMLButtonElement,
  social: document.getElementById('tabSocial')! as HTMLButtonElement,
  automation: document.getElementById('tabAutomation')! as HTMLButtonElement,
};
const tabPanels: Record<StudioTab, HTMLElement> = {
  step: document.getElementById('panelStep')!,
  scene: document.getElementById('panelScene')!,
  bulk: document.getElementById('panelBulk')!,
  library: document.getElementById('panelLibrary')!,
  social: document.getElementById('panelSocial')!,
  automation: document.getElementById('panelAutomation')!,
};

// Session library controls. The kebab menu lives in the tab row, so it only
// shows while the Library tab is open.
const libraryGridEl = document.getElementById('libraryGrid');
const libraryEmptyEl = document.getElementById('libraryEmpty');
const libraryEmptyTextEl = document.getElementById('libraryEmptyText');
const libraryClearBtn = document.getElementById('libraryClear') as HTMLButtonElement | null;
const libraryMenuWrapEl = document.getElementById('libraryMenuWrap');
const libraryMenuBtn = document.getElementById('libraryMenuBtn') as HTMLButtonElement | null;
const libraryMenuEl = document.getElementById('libraryMenu');
const librarySaveToggleEl = document.getElementById('librarySaveToggle') as HTMLButtonElement | null;
const librarySaveStateEl = document.getElementById('librarySaveState');
const libraryStatUsedEl = document.getElementById('libraryStatUsed');
const libraryStatLeftEl = document.getElementById('libraryStatLeft');
const libraryStatTotalEl = document.getElementById('libraryStatTotal');
const libraryFilterInput = document.getElementById('libraryFilter') as HTMLInputElement | null;
const librarySelectAllEl = document.getElementById('librarySelectAll') as HTMLInputElement | null;
const librarySendAutomationBtn = document.getElementById('librarySendAutomation') as HTMLButtonElement | null;
const libraryExportSelectedBtn = document.getElementById('libraryExportSelected') as HTMLButtonElement | null;
// Manual process/re-process play buttons and the shared Library/Bulk "open in"
// menu. The Photo tab never starts inference by itself when a photo came from
// one of those queues; the user fires it with the play button.
const inputProcessBtn = document.getElementById('inputProcessBtn') as HTMLButtonElement | null;
const processBtn = document.getElementById('processBtn') as HTMLButtonElement | null;
const openInMenuEl = document.getElementById('openInMenu');
const openInPhotoBtn = document.getElementById('openInPhoto') as HTMLButtonElement | null;
const openInSceneBtn = document.getElementById('openInScene') as HTMLButtonElement | null;
const openInSocialBtn = document.getElementById('openInSocial') as HTMLButtonElement | null;
let openInContext: { kind: 'library' | 'bulk'; id: number } | null = null;

// Smart Scenes owns the Scene tab: the preview canvas paints the stage, the
// library sits beside it, and the adjust/shadow/background controls are dropdown
// menus in the stage actions. The panel reads `lastResultCanvas` lazily
// (declared below), so creating it here never touches the cut-out before a
// result exists.
const sceneDrawerEl = document.getElementById('sceneDrawer')! as HTMLElement;
const sceneStageEl = document.getElementById('sceneStage')! as HTMLElement;
const sceneLockedEl = document.getElementById('sceneLocked');
const sceneLockedTextEl = document.getElementById('sceneLockedText');
const sceneLockedGoPhotoBtn = document.getElementById('sceneLockedGoPhoto') as HTMLButtonElement | null;
const sceneLibraryBtn = document.getElementById('sceneLibraryBtn') as HTMLButtonElement | null;
const sceneToolsEl = document.getElementById('sceneTools') as HTMLElement | null;
const sceneWorkspaceEl = document.getElementById('sceneWorkspace') as HTMLElement | null;
const sceneInspectorEl = document.getElementById('sceneInspector') as HTMLElement | null;
const sceneInspectorTitleEl = document.getElementById('sceneInspectorTitle') as HTMLElement | null;
const sceneInspectorCloseBtn = document.getElementById('sceneInspectorClose') as HTMLButtonElement | null;
const sceneInspectorResizeEl = document.getElementById('sceneInspectorResize') as HTMLElement | null;
const sceneDockButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('.sceneDockBtn'),
);
const sceneMenuEls = {
  adjust: document.getElementById('sceneMenuAdjust')! as HTMLElement,
  shadow: document.getElementById('sceneMenuShadow')! as HTMLElement,
  background: document.getElementById('sceneMenuBg')! as HTMLElement,
  effects: document.getElementById('sceneMenuEffects')! as HTMLElement,
  export: document.getElementById('sceneMenuExport')! as HTMLElement,
};
const sceneMenuButtons = {
  adjust: document.getElementById('sceneAdjustBtn') as HTMLButtonElement | null,
  shadow: document.getElementById('sceneShadowBtn') as HTMLButtonElement | null,
  background: document.getElementById('sceneBgBtn') as HTMLButtonElement | null,
  effects: document.getElementById('sceneEffectsBtn') as HTMLButtonElement | null,
  export: document.getElementById('sceneExportBtn') as HTMLButtonElement | null,
};

let sceneMode = false;

const scenePanel = createScenePanel({
  root: document.getElementById('sceneEditor')!,
  stage: sceneStageEl,
  menus: sceneMenuEls,
  getProduct: () => lastResultCanvas,
  onCloseDrawer: () => setSceneDrawerOpen(false),
  onExit: () => setSceneMode(false),
  log: (message) => log(message),
});

sceneLockedGoPhotoBtn?.addEventListener('click', () => setStudioTab('step', true));

// The filename prompt lives inside the studio layer so it stays interactive
// while the page behind the studio is inert.
const promptFilename = createFilenamePrompt(studioEl);
const socialPanel = createSocialPanel({
  root: document.getElementById('socialPanel')!,
  getProduct: () => lastResultCanvas,
  // The Scene tab keeps its last composite on this canvas; only expose it once
  // a scene has actually been rendered for the current photo.
  getScene: () =>
    scenePanel.hasScene()
      ? (document.getElementById('sceneCanvas') as HTMLCanvasElement | null)
      : null,
  renderScene: (width, height) => scenePanel.renderFrame(width, height),
  onGoToPhoto: () => setStudioTab('step', true),
  promptFilename: (defaultName) => promptFilename({ defaultName }),
  log: (message) => log(message),
});

// Automation workspace: live sample preview + Photo/Scene/Social preselections
// sidebar + 50-image batch queue from Library and local disk/folders.
const automationPanel = createAutomationPanel({
  root: document.getElementById('automationPanel')!,
  store: presetStore,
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
  onApplyPreselections: (bundle) => applyAutomationBundle(bundle),
  onApplyPreset: (preset) => applyPresetFromAutomation(preset),
  log: (message) => log(message),
});
const resultCompareToggleBtn = document.getElementById('resultCompareToggle') as HTMLButtonElement | null;
const stepInputEl = document.getElementById('stepInput')!;
const stepProcessingEl = document.getElementById('stepProcessing')!;
const stepResultEl = document.getElementById('stepResult')!;
const newPhotoBtn = document.getElementById('newPhotoBtn') as HTMLButtonElement | null;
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
const enginePopoverEl = document.getElementById('enginePopover') as HTMLElement | null;
let enginePopoverOpen = false;
// Manual retouch layer (Result tab only): an overlay edit button on the image
// and a floating, draggable brush toolbar over that image.
const resultEditToggleBtn = document.getElementById('resultEditToggle') as HTMLButtonElement | null;
const cropButton = document.getElementById('cropButton') as HTMLButtonElement | null;
const resizeButton = document.getElementById('resizeButton') as HTMLButtonElement | null;
// Photo result workspace: the product stage plus the right-hand (bottom on
// phones) tool sidebar. The sidebar holds the layer list and the crop/resize
// fields; its visibility is independent of the engine sidebar on the left.
const photoWorkspaceEl = document.getElementById('photoWorkspace') as HTMLElement | null;
const photoSidebarEl = document.getElementById('photoSidebar') as HTMLElement | null;
const photoSidebarToggleBtn = document.getElementById('photoSidebarToggle') as HTMLButtonElement | null;
const photoSidebarCollapseBtn = document.getElementById('photoSidebarCollapse') as HTMLButtonElement | null;
const photoLayerBgToggleBtn = document.getElementById('photoLayerBgToggle') as HTMLButtonElement | null;
const photoLayerProductToggleBtn = document.getElementById('photoLayerProductToggle') as HTMLButtonElement | null;
const photoLayerThumbEl = document.getElementById('photoLayerThumb') as HTMLImageElement | null;
const photoRulerLeftEl = document.getElementById('photoRulerLeft') as HTMLElement | null;
const photoRulerBottomEl = document.getElementById('photoRulerBottom') as HTMLElement | null;
const photoToolPanelEl = document.getElementById('photoToolPanel') as HTMLElement | null;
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

// Bulk queue: up to five photos processed one after another.
const bulkPickBtn = document.getElementById('bulkPick') as HTMLButtonElement | null;
const bulkEmptyPickBtn = document.getElementById('bulkEmptyPick') as HTMLButtonElement | null;
const bulkGridEl = document.getElementById('bulkGrid');
const bulkEmptyEl = document.getElementById('bulkEmpty');
const bulkSelectionCountEl = document.getElementById('bulkSelectionCount');
const bulkStatusEl = document.getElementById('bulkStatus');
const bulkDownloadAllBtn = document.getElementById('bulkDownloadAll') as HTMLButtonElement | null;
const bulkSelectAllEl = document.getElementById('bulkSelectAll') as HTMLInputElement | null;
const bulkDeleteSelectedBtn = document.getElementById('bulkDeleteSelected') as HTMLButtonElement | null;
const bulkBgButton = document.getElementById('bulkBgButton') as HTMLButtonElement | null;
const bulkBgSwatch = document.getElementById('bulkBgSwatch');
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
// The button whose download menu is open (declared before the first render).
let downloadMenuTrigger: HTMLButtonElement | null = null;

// ——— Bulk queue ———
// The source blobs and full-resolution cut-outs are kept here, keyed by the ids
// the pure bulk state assigns. Object URLs live on the state entries.
let bulkState: BulkState = initialBulkState();
const bulkBlobs = new Map<number, Blob>();
const bulkResults = new Map<number, HTMLCanvasElement>();
let bulkBatchRunning = false;
// While a batch owns the engine its progress stays visible; clicking another tab
// releases this pin so the user is never yanked back.
let bulkTabPinned = false;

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
let librarySavingEnabled =
  loadPref<boolean>(LS_LIBRARY_SAVE, (v): v is boolean => typeof v === 'boolean') ?? true;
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

// Disclose the real limits in the UI (MVP §6) rather than hardcoding them in the
// markup, so a changed limit never leaves stale copy on the page.
limitBytesEl.textContent = `${Math.round(DEFAULT_UPLOAD_LIMITS.maxBytes / 1048576)} MB`;
limitSideEl.textContent = String(DEFAULT_UPLOAD_LIMITS.maxLongestSide);

// ——— Studio layer + editor tabs ———
// The studio opens as a full-page layer (its own top bar + workspace) launched
// from the header. The editor has one Photo tab, plus the Bulk queue.
function isRmBgProcessing(): boolean {
  return studioView.running || bulkBatchRunning;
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
  // disable only add-image controls until the current rm-bg run/queue finishes.
  if (newPhotoBtn) newPhotoBtn.disabled = rmBusy;
  dropZone.setAttribute('aria-disabled', String(rmBusy));
  dropZone.dataset.disabled = String(rmBusy);
  inputPreviewEl.setAttribute('aria-disabled', String(rmBusy));
  inputPreviewEl.dataset.disabled = String(rmBusy);
  const bulkCap = bulkCapacity(bulkState);
  if (bulkPickBtn) bulkPickBtn.disabled = rmBusy || bulkCap === 0;
  if (bulkEmptyPickBtn) bulkEmptyPickBtn.disabled = rmBusy || bulkCap === 0;

  // Library saving and storage details live in the Library tab's kebab menu,
  // which shares the tab row and only shows while that tab is open.
  if (libraryMenuWrapEl) {
    libraryMenuWrapEl.hidden = studioView.tab !== 'library';
  }
  if (studioView.tab !== 'library') closeLibraryMenu();
  tabButtons.step.textContent = stepTitle(studioView);
  // The Scene tab needs a cut-out; until one exists the lock note explains why
  // the workspace is empty.
  if (sceneLockedEl) sceneLockedEl.hidden = studioView.hasResult;
  if (sceneLockedTextEl) {
    sceneLockedTextEl.textContent =
      'Process a photo first — the scene tools unlock with your cut-out.';
  }
  stepInputEl.hidden = phase !== 'input';
  stepProcessingEl.hidden = phase !== 'processing';
  stepResultEl.hidden = phase !== 'result';
  if (inputProcessBtn) {
    inputProcessBtn.hidden = !(phase === 'input' && studioView.hasInput);
    inputProcessBtn.disabled = rmBusy;
  }
  if (processBtn) processBtn.hidden = !(phase === 'result' && studioView.hasResult && !studioView.running);
  if (studioView.percent === null) {
    procPctEl.textContent = '—';
  } else {
    procPctEl.textContent = `${studioView.percent}%`;
  }
  // While a run is in flight, the console is marked busy so the status label
  // animates. (The console is a flat terminal — no thread labels to sweep.)
  consoleCardEl.dataset.running = String(studioView.running);
  updateConsoleBusy();
  // The refinement banner sits over the already-usable preview while the edge
  // stage runs, and disappears the instant the refined result is swapped in.
  refineNoticeEl.hidden = !studioView.refining;
  outputFrameEl?.classList.toggle('is-refining', studioView.refining);
  // The console and engine controls belong to the inference editors (Photo and
  // Bulk). Leaving them closes both and disables their top-bar toggles so a
  // queue tab cannot turn them back on.
  const engineTab = tabHasEngineControls(studioView.tab);
  if (!engineTab) {
    setConsoleVisible(false);
    setSidebarCollapsed(true);
  }
  consoleToggleBtn.disabled = !engineTab;
  if (sidebarToggleBtn) sidebarToggleBtn.disabled = !engineTab;
  // The Scene tab composites the current cut-out. Opening it and a new result
  // both refresh the product the composite is built from.
  const sceneActive = studioView.tab === 'scene' && studioView.hasResult;
  if (sceneActive !== sceneMode) {
    sceneMode = sceneActive;
    sceneStageEl.hidden = !sceneActive;
    closeDownloadMenu();
    if (sceneActive) {
      // Scene opens with no sidebar and no tool active; the library and the
      // tool panels are opt-in from the actions bar.
      setSceneDrawerOpen(false);
      closeSceneMenus();
      scenePanel.open();
    } else {
      scenePanel.close();
      setSceneDrawerOpen(false);
      closeSceneMenus();
    }
  } else if (sceneActive) {
    scenePanel.refreshProduct();
  }
  if (studioView.tab === 'library') renderLibrary();
  if (studioView.tab === 'social') socialPanel.refreshSource();
  if (studioView.tab === 'automation') automationPanel.refresh();
  updateEnginePill();
  updateDownloadUi();
  updateRetouchUi();
  updateBulkStatus();
}

function setStudioTab(tab: StudioTab, force = false): void {
  if (!force && !tabEnabled(studioView, tab)) return;
  closeDownloadMenu();
  // Retouch belongs to the step result; leaving the step tab discards an open
  // session exactly like Cancel.
  if (retouchModeOpen && tab !== 'step') cancelRetouchMode(true);
  if (bulkBatchRunning && tab !== 'bulk') bulkTabPinned = false;
  studioView = { ...studioView, tab };
  renderStudioView();
  if (tab === 'bulk') renderBulk();
}

// ——— Smart Scenes mode ———
// Scene mode composites the existing cut-out inside the Photo view: the library
// is a drawer over the stage, the preview paints into the photo frame, and the
// adjust/shadow/background dropdowns sit where the photo actions are. It never
// starts inference and never changes the cut-out's alpha.
function setSceneDrawerOpen(next: boolean): void {
  sceneDrawerEl.hidden = !next;
  sceneLibraryBtn?.setAttribute('aria-expanded', String(next));
  if (sceneWorkspaceEl) sceneWorkspaceEl.dataset.libraryOpen = String(next);
}

// ——— Dockable scene sidebars ———
// The scene library and the tool sidebar are two views of one sidebar frame:
// they share a width and a height, so swapping views (or opening the library
// instead of a tool) never resizes the product stage. The size never depends on
// the open tool's content either.
type ScenePanelDock = 'left' | 'right' | 'bottom';

interface SceneSidebarPref {
  inspectorDock: ScenePanelDock;
  libraryDock: ScenePanelDock;
  /** Width for the side docks; null keeps the CSS default. */
  size: number | null;
  /** Height for the bottom dock and the phone layout; null keeps the default. */
  height: number | null;
}

const SCENE_SIDEBAR_KEY = 'remove-bg:scene-sidebar';
/** Legacy keys: the inspector kept its dock and size, the library its dock. */
const SCENE_INSPECTOR_KEY = 'remove-bg:scene-inspector';
const SCENE_LIBRARY_KEY = 'remove-bg:scene-library-dock';
/** Phones stack the panels under the frame, so only one may be open at once. */
const scenePhoneLayout = window.matchMedia('(max-width: 639px)');
const SCENE_TOOL_TITLES: Record<keyof typeof sceneMenuEls, string> = {
  adjust: 'Adjust product',
  shadow: 'Shadow',
  background: 'Background',
  effects: 'Photography effects',
  export: 'Download scene',
};
const sceneLibraryDockButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('[data-scene-library-dock]'),
);
const sceneDrawerResizeEl = document.getElementById('sceneDrawerResize');
let sceneSidebarPref: SceneSidebarPref | null = null;

const isScenePanelSize = (value: unknown): value is number | null =>
  value == null || (typeof value === 'number' && Number.isFinite(value));

const isScenePanelDock = (value: unknown): value is ScenePanelDock =>
  value === 'left' || value === 'right' || value === 'bottom';

function clampScenePanelSize(vertical: boolean, size: number): number {
  const min = vertical ? 140 : 220;
  return Math.round(Math.min(560, Math.max(min, size)));
}

function isSceneSidebarPref(value: unknown): value is SceneSidebarPref {
  if (!value || typeof value !== 'object') return false;
  const pref = value as Partial<SceneSidebarPref>;
  return (
    isScenePanelDock(pref.inspectorDock) &&
    isScenePanelDock(pref.libraryDock) &&
    isScenePanelSize(pref.size) &&
    isScenePanelSize(pref.height)
  );
}

/** Reads the pre-shared keys so an existing dock and size survive the upgrade. */
function legacySceneSidebarPref(): Partial<SceneSidebarPref> {
  const inspector = loadPref<Record<string, unknown>>(
    SCENE_INSPECTOR_KEY,
    (value): value is Record<string, unknown> => !!value && typeof value === 'object',
  );
  const library = loadPref<unknown>(SCENE_LIBRARY_KEY, (value): value is unknown => value != null);
  const libraryObject =
    library && typeof library === 'object' ? (library as Record<string, unknown>) : null;
  const legacy: Partial<SceneSidebarPref> = {};
  if (isScenePanelDock(inspector?.dock)) legacy.inspectorDock = inspector.dock;
  if (isScenePanelDock(library)) legacy.libraryDock = library;
  else if (isScenePanelDock(libraryObject?.dock)) legacy.libraryDock = libraryObject.dock;
  const size = inspector?.size;
  const height = inspector?.height;
  if (isScenePanelSize(size)) legacy.size = size;
  if (isScenePanelSize(height)) legacy.height = height;
  return legacy;
}

function getSceneSidebarPref(): SceneSidebarPref {
  if (!sceneSidebarPref) {
    const stored = loadPref<SceneSidebarPref>(SCENE_SIDEBAR_KEY, isSceneSidebarPref);
    const legacy = stored ? {} : legacySceneSidebarPref();
    sceneSidebarPref = {
      inspectorDock: stored?.inspectorDock ?? legacy.inspectorDock ?? 'right',
      libraryDock: stored?.libraryDock ?? legacy.libraryDock ?? 'right',
      size: stored?.size ?? legacy.size ?? null,
      height: stored?.height ?? legacy.height ?? null,
    };
  }
  const pref = sceneSidebarPref;
  if (pref.size != null) pref.size = clampScenePanelSize(false, pref.size);
  if (pref.height != null) pref.height = clampScenePanelSize(true, pref.height);
  return pref;
}

function saveSceneSidebarPref(): void {
  savePref(SCENE_SIDEBAR_KEY, getSceneSidebarPref());
}

function getSceneInspectorDock(): ScenePanelDock {
  return getSceneSidebarPref().inspectorDock;
}

function getSceneLibraryDock(): ScenePanelDock {
  return getSceneSidebarPref().libraryDock;
}

function setScenePanelSizeVar(name: string, value: number | null): void {
  if (!sceneWorkspaceEl) return;
  if (value == null) sceneWorkspaceEl.style.removeProperty(name);
  else sceneWorkspaceEl.style.setProperty(name, `${value}px`);
}

function applySceneSidebarPref(): void {
  if (!sceneWorkspaceEl) return;
  const pref = getSceneSidebarPref();
  sceneWorkspaceEl.dataset.inspectorDock = pref.inspectorDock;
  sceneWorkspaceEl.dataset.libraryDock = pref.libraryDock;
  setScenePanelSizeVar('--scene-side-size', pref.size);
  setScenePanelSizeVar('--scene-side-height', pref.height);
  for (const button of sceneDockButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.sceneDock === pref.inspectorDock));
  }
  for (const button of sceneLibraryDockButtons) {
    button.setAttribute(
      'aria-pressed',
      String(button.dataset.sceneLibraryDock === pref.libraryDock),
    );
  }
}

function setSceneSidebarSize(vertical: boolean, size: number): void {
  const pref = getSceneSidebarPref();
  if (vertical) pref.height = size;
  else pref.size = size;
  applySceneSidebarPref();
}

// Both sections resize from the edge that faces the product, and both write the
// same shared size (see the note above).
interface ScenePanelResizeOptions {
  handle: HTMLElement | null;
  dock: () => ScenePanelDock;
  /** Bottom-docked panels and the stacked phone layout resize vertically. */
  vertical: () => boolean;
  apply: (vertical: boolean, size: number) => void;
  commit: () => void;
}

function wireScenePanelResize(options: ScenePanelResizeOptions): void {
  const { handle, dock, vertical, apply, commit } = options;
  if (!handle) return;
  let drag: {
    pointerId: number;
    start: number;
    base: number;
    vertical: boolean;
    dock: ScenePanelDock;
  } | null = null;
  handle.addEventListener('pointerdown', (event) => {
    const isVertical = vertical();
    const rect = handle.parentElement?.getBoundingClientRect();
    drag = {
      pointerId: event.pointerId,
      start: isVertical ? event.clientY : event.clientX,
      base: (isVertical ? rect?.height : rect?.width) ?? 320,
      vertical: isVertical,
      dock: dock(),
    };
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  handle.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const current = drag.vertical ? event.clientY : event.clientX;
    const delta = drag.vertical
      ? drag.start - current
      : drag.dock === 'left'
        ? current - drag.start
        : drag.start - current;
    apply(drag.vertical, clampScenePanelSize(drag.vertical, drag.base + delta));
  });
  const end = (event: PointerEvent): void => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag = null;
    if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
    commit();
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
  // Touch browsers can drop the pointerup when the finger lifts outside the
  // handle; losing the capture is the last chance to persist the new size.
  handle.addEventListener('lostpointercapture', end);
}

for (const button of sceneDockButtons) {
  button.addEventListener('click', () => {
    const dock = button.dataset.sceneDock;
    if (!isScenePanelDock(dock)) return;
    getSceneSidebarPref().inspectorDock = dock;
    applySceneSidebarPref();
    saveSceneSidebarPref();
  });
}

for (const button of sceneLibraryDockButtons) {
  button.addEventListener('click', () => {
    const dock = button.dataset.sceneLibraryDock;
    if (!isScenePanelDock(dock)) return;
    getSceneSidebarPref().libraryDock = dock;
    applySceneSidebarPref();
    saveSceneSidebarPref();
  });
}

applySceneSidebarPref();
wireScenePanelResize({
  handle: sceneDrawerResizeEl,
  dock: getSceneLibraryDock,
  vertical: () => getSceneLibraryDock() === 'bottom' || scenePhoneLayout.matches,
  apply: setSceneSidebarSize,
  commit: saveSceneSidebarPref,
});
wireScenePanelResize({
  handle: sceneInspectorResizeEl,
  dock: getSceneInspectorDock,
  vertical: () => getSceneInspectorDock() === 'bottom' || scenePhoneLayout.matches,
  apply: setSceneSidebarSize,
  commit: saveSceneSidebarPref,
});

function setSceneTool(name: keyof typeof sceneMenuEls | null): void {
  for (const key of Object.keys(sceneMenuEls) as (keyof typeof sceneMenuEls)[]) {
    sceneMenuEls[key].hidden = key !== name;
    sceneMenuButtons[key]?.setAttribute('aria-expanded', String(key === name));
  }
  if (!sceneInspectorEl || !sceneWorkspaceEl) return;
  sceneInspectorEl.hidden = name === null;
  sceneWorkspaceEl.dataset.inspectorOpen = String(name !== null);
  if (name) {
    if (sceneInspectorTitleEl) sceneInspectorTitleEl.textContent = SCENE_TOOL_TITLES[name];
    // Only one panel per edge (and only one panel at all on a phone): keep the
    // library when it sits on another side of a wide screen.
    if (getSceneLibraryDock() === getSceneInspectorDock() || scenePhoneLayout.matches) {
      setSceneDrawerOpen(false);
    }
    applySceneSidebarPref();
  }
}

function closeSceneMenus(): void {
  setSceneTool(null);
}

function toggleSceneMenu(name: keyof typeof sceneMenuEls): void {
  const wasOpen = !sceneMenuEls[name].hidden && sceneInspectorEl?.hidden === false;
  setSceneTool(wasOpen ? null : name);
}

sceneInspectorCloseBtn?.addEventListener('click', () => closeSceneMenus());

function setSceneMode(on: boolean): void {
  if (on) {
    if (!lastResultCanvas) return;
    if (studioView.tab !== 'scene') setStudioTab('scene', true);
  } else if (studioView.tab === 'scene') {
    setStudioTab('step', true);
  }
}

sceneLibraryBtn?.addEventListener('click', () => {
  const opening = sceneDrawerEl.hidden;
  const sameEdge = getSceneLibraryDock() === getSceneInspectorDock();
  if (opening && (sameEdge || scenePhoneLayout.matches)) closeSceneMenus();
  setSceneDrawerOpen(opening);
});
for (const name of Object.keys(sceneMenuButtons) as (keyof typeof sceneMenuButtons)[]) {
  sceneMenuButtons[name]?.addEventListener('click', () => toggleSceneMenu(name));
}
// The scene tool sidebar is closed only by its close button (or Escape): a
// pointer/touch outside it must not dismiss the tool the user is editing.

// The re-process button's visibility depends on the studio's running/result
// state, so it is refreshed alongside every view transition (the helper itself
// is declared below, with the mask controls it also depends on).
function applyStudioView(): void {
  if (bulkBatchRunning && bulkTabPinned) studioView = { ...studioView, tab: 'bulk' };
  renderStudioView();
  updateReprocessButton();
}

function studioSelectImage(): void {
  const preserveTab = bulkBatchRunning && !bulkTabPinned ? studioView.tab : null;
  studioView = reduceStudio(studioView, { type: 'select-image' });
  if (preserveTab) studioView = { ...studioView, tab: preserveTab };
  applyStudioView();
}

function studioRunStart(): void {
  const preserveTab = bulkBatchRunning && !bulkTabPinned ? studioView.tab : null;
  studioView = reduceStudio(studioView, { type: 'run-start' });
  if (preserveTab) studioView = { ...studioView, tab: preserveTab };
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
  const preserveTab = bulkBatchRunning && !bulkTabPinned ? studioView.tab : null;
  studioView = reduceStudio(studioView, { type: 'error' });
  if (preserveTab) studioView = { ...studioView, tab: preserveTab };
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
  studioCloseBtn.focus();
}

function closeStudio(): void {
  studioEl.classList.remove('is-open');
  studioEl.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('studio-open');
  document.documentElement.classList.remove('studio-open');
  setBackgroundInert(false);
  hideStudioSplash();
  studioLaunchBtn.focus();
}

studioLaunchBtn.addEventListener('click', openStudio);
studioCloseBtn.addEventListener('click', closeStudio);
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
  if (visible && !tabHasEngineControls(studioView.tab)) return;
  studioGridEl.dataset.console = visible ? 'shown' : 'hidden';
  consoleToggleBtn.setAttribute('aria-pressed', String(visible));
  consoleToggleBtn.setAttribute('aria-label', visible ? 'Hide console' : 'Show console');
  if (visible) {
    applyConsoleHeight(consoleHeightPx);
    // Lines printed while the console was hidden left it at the top; a terminal
    // opens on its newest line.
    scrollConsoleToBottom();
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
  if (Object.values(sceneMenuEls).some((el) => !el.hidden)) {
    closeSceneMenus();
    return;
  }
  if (menuPanelEl.classList.contains('is-open')) closeMenu();
  else if (studioEl.classList.contains('is-open')) closeStudio();
});
renderStudioView();

// ——— Theme (light/dark) ———
// The page follows the operating system by default; the toggle stores an
// explicit override. The resolved mode is applied as `data-theme` on <html>,
// which every colour token reads (src/style.css). The same choice is mirrored on
// the theme controls (header + studio), so both stay in sync.
const themeToggles = [
  document.getElementById('themeToggle'),
  document.getElementById('studioThemeToggle'),
].filter((el): el is HTMLButtonElement => el instanceof HTMLButtonElement);
const menuThemeModes = Array.from(
  document.querySelectorAll<HTMLButtonElement>('[data-theme-mode]'),
);

function systemPrefersDark(): boolean {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

function applyTheme(preference: ThemePreference): void {
  const resolved = resolveTheme(preference, systemPrefersDark());
  // With no override, removing the attribute lets `color-scheme: light dark`
  // follow the OS; an explicit choice pins it.
  if (preference === 'system') document.documentElement.removeAttribute(THEME_ATTRIBUTE);
  else document.documentElement.setAttribute(THEME_ATTRIBUTE, preference);
  for (const btn of themeToggles) {
    btn.setAttribute('aria-pressed', String(preference !== 'system'));
    btn.title =
      preference === 'system'
        ? `Theme: follow system (${resolved})`
        : `Theme: ${resolved}`;
  }
  // Keep the menu's Light/Dark/System control in step with the header toggle.
  for (const btn of menuThemeModes) {
    btn.setAttribute('aria-pressed', String(btn.dataset.themeMode === preference));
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

function toggleTheme(): void {
  const resolved = resolveTheme(currentPreference(), systemPrefersDark());
  const preference = nextTheme(resolved);
  savePref(THEME_STORAGE_KEY, preference);
  // Animate the swap, then drop the transition class so later changes (and
  // initial paint) are instant.
  document.documentElement.classList.add('theme-transition');
  applyTheme(preference);
  window.setTimeout(() => document.documentElement.classList.remove('theme-transition'), 300);
}

for (const btn of themeToggles) btn.addEventListener('click', toggleTheme);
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

// Persisted user preferences: provider and mask adjustments.
// Scrubbed to safe values on read so stale/corrupt entries are ignored.
const LS_PROVIDER = 'remove-bg:provider';
const LS_MASK_ADJUST = 'remove-bg:mask-adjust';
const LS_EXPORT_FORMAT = 'remove-bg:export-format';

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
/** The model-input mask of the current run, quantized to 512 × 512 bytes. */
let lastRawMask: { bytes: Uint8Array; width: number; height: number; inputSize: number } | null =
  null;
let maskSettingsTimer: number | null = null;
let projectWriteQueue: Promise<void> = Promise.resolve();
/** Restoring re-runs the result path; it must not overwrite the stored record. */
let restoringWorkspace = false;
// The step photo's object URL while a bulk batch swaps images through the same
// loader; the batch restores it when it finishes.
let protectedObjectUrl: string | null = null;
let worker: Worker | null = null;
let modelReady = false;
let modelError: string | null = null;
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

// ——— Model + provider selection ———
let models: ModelManifestEntry[] = [];
let selectedModel: ModelManifestEntry | null = null;
// GPU availability is the app's actual decision; recorded so the device report
// can say why. webGpuRuntimeHosted distinguishes "browser has WebGPU" from
// "this host can actually serve the WebGPU-capable ORT bundle".
let gpuState: Awaited<ReturnType<typeof detectWebGpu>> | null = null;
let runtimeHasWebGpuBundle = false;
let maskAdjust: MaskAdjust = { ...DEFAULT_MASK_ADJUST };
const urlParams = new URLSearchParams(location.search);
// ?provider=, ?model= and the mask controls keep overriding for testing even
// with a saved pref.
const forcedProvider = urlParams.get('provider');
const forcedModel = urlParams.get('model');
// ?maxSourceSide= caps the decoded source for scripted runs and A/B checks. It
// is clamped by recommendSourceScale, so it can never exceed the upload cap.
const forcedMaxSourceSide = (() => {
  const raw = urlParams.get('maxSourceSide');
  if (raw == null) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
})();

function readDeviceMemoryGb(): number | null {
  if (typeof navigator === 'undefined') return null;
  const value = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/** The one place the page decides how large a decoded source may be. */
function sourceScaleDecision(width: number, height: number): SourceScaleDecision {
  return recommendSourceScale({
    width,
    height,
    deviceClass: readDeviceMobile() ? 'mobile' : 'desktop',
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
  lastRawMask = null;
  outputBox.innerHTML = '';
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
  if (resultCompareToggleBtn) resultCompareToggleBtn.hidden = true;
  outputSection.hidden = true;
  updateDownloadUi();
}

// ——— Export format ———
// The composited cut-out is kept so changing the format (or the background)
// re-encodes without re-running inference.
let lastResultCanvas: HTMLCanvasElement | null = null;
// Bumped whenever a new cut-out is painted, so the export cache can never serve
// an encoding of a canvas that was repainted in place.
let resultRevision = 0;
// The on-screen preview, at most ≤450 px on its longest side, so switching the
// background or format never re-encodes a full-resolution PNG just to repaint
// the display. Rebuilt whenever a new result is composited.
let lastPreviewCanvas: HTMLCanvasElement | null = null;
// Source pixels behind the current result, kept so a crop or resize can rebuild
// the compare "before" image at the exact same geometry.
let lastResultImageData: ImageData | null = null;
// Cropped/resized original for the compare slider; null falls back to the
// selected photo's object URL.
let resultCompareBeforeUrl: string | null = null;
// Where the product sits inside its frame, as a fraction of the canvas size.
// Dragging updates the preview; the export applies the same shift.
let productOffset = { x: 0, y: 0 };
// The before/after slider in the Result editor, reused across background changes.
// (`resultCompareFigure`/`resultCompareOn` are declared before the first render.)
let exportFormat: ExportFormat = initExportFormat();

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
}

resultCompareToggleBtn?.addEventListener('click', () => setResultCompare(!resultCompareOn));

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

// Repoint the download action at the current context: the step result on the
// step tab, or the selected bulk cut-out on the Bulk tab.
function applyFormatUi(): void {
  renderFormatOptions();
  refreshExportActions();
}

function bulkDownloadName(item: BulkItem, extension: string): string {
  const base = item.name.replace(/\.[^.]+$/, '') || `photo-${item.id}`;
  return `${base}-background-removed-${item.width}x${item.height}.${extension}`;
}

// Encoding a full-resolution canvas is expensive, and the progress ticks repaint
// the view many times. Cache the encoded data URL per canvas + format + background.
let exportCache: { canvas: HTMLCanvasElement; revision: number; format: ExportFormat; bg: string; href: string } | null = null;

function refreshExportActions(): void {
  const info = exportFormatInfo(exportFormat);
  const onBulk = studioView.tab === 'bulk';
  const bulkItem = onBulk ? selectedBulkItem(bulkState) : null;
  const canvas = onBulk ? (bulkItem ? bulkResults.get(bulkItem.id) ?? null : null) : lastResultCanvas;
  if (canvas) {
    const bg = onBulk ? bulkItem?.background ?? background : background;
    // The drag offset is applied at export time, so the stored cut-out stays
    // non-destructive and a reset restores the original framing.
    const offsetKey = onBulk ? '0|0' : `${productOffset.x}|${productOffset.y}`;
    const bgKey = `${bg.kind}|${bg.hex}|${bg.alpha}|${offsetKey}`;
    const cached =
      exportCache &&
      exportCache.canvas === canvas &&
      exportCache.revision === resultRevision &&
      exportCache.format === exportFormat &&
      exportCache.bg === bgKey
        ? exportCache.href
        : null;
    const exportCanvas = onBulk ? canvas : offsetCanvas(canvas, productOffset.x, productOffset.y);
    const href = cached ?? canvasToDataUrl(exportCanvas, exportFormat, bg);
    exportCache = { canvas, revision: resultRevision, format: exportFormat, bg: bgKey, href };
    downloadImageLabelEl.textContent = `Download ${info.label}`;
    downloadImageBtn.href = href;
    downloadImageBtn.download = bulkItem
      ? bulkDownloadName(bulkItem, info.extension)
      : `background-removed-${canvas.width}x${canvas.height}.${info.extension}`;
    downloadImageBtn.hidden = false;
  } else {
    downloadImageBtn.hidden = true;
    downloadImageBtn.removeAttribute('href');
  }
  if (bulkDownloadAllBtn) {
    const done = bulkDoneCount(bulkState);
    const targets = bulkExportTargets();
    bulkDownloadAllBtn.hidden = !onBulk || done === 0;
    bulkDownloadAllBtn.textContent =
      targets.length < done ? `Download selected ZIP (${targets.length})` : `Download ZIP (${done})`;
    bulkDownloadAllBtn.disabled = targets.length === 0;
  }
}

// The download menu is meaningful only where there is something to export: the
// step result, or a Bulk batch with at least one cut-out.
function updateDownloadUi(): void {
  const hasPhoto = studioView.tab === 'step' && studioView.hasResult && !retouchModeOpen;
  // While a scene is applied the photo shows the composite, so the plain
  // cut-out export and colour controls step aside for the scene tools.
  const plainPhoto = hasPhoto && !sceneMode;
  const hasBulk = studioView.tab === 'bulk' && bulkDoneCount(bulkState) > 0;
  if (downloadMenuBtn) downloadMenuBtn.hidden = !plainPhoto;
  if (bgColorButton) bgColorButton.hidden = !plainPhoto;
  // Crop / resize edit the plain cut-out; they wait for the settled result so a
  // late refinement cannot paint over the edit.
  const canEditPhoto = hasPhoto && !studioView.refining;
  if (cropButton) {
    cropButton.hidden = !canEditPhoto;
    cropButton.disabled = !studioView.hasResult;
  }
  if (resizeButton) {
    resizeButton.hidden = !canEditPhoto;
    resizeButton.disabled = !studioView.hasResult;
  }
  if (sceneToolsEl) sceneToolsEl.hidden = !sceneMode;
  if (bulkDownloadBtn) bulkDownloadBtn.hidden = !hasBulk;
  if (!plainPhoto && !hasBulk) closeDownloadMenu();
  if (plainPhoto || hasBulk) refreshExportActions();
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
bulkDownloadBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (bulkDownloadBtn) toggleDownloadMenu(bulkDownloadBtn);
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
// One system picker replaces the old swatch palette: a transparent toggle, the
// browser's native colour input, and a screen eyedropper (EyeDropper API). The
// alpha slider refines a chosen colour. The choice paints the result preview,
// feeds the export encoder and repaints the compare view, so all three agree.
const LS_BACKGROUND = 'remove-bg:background';
let background: BackgroundChoice = initBackground();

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

  const afterSrc = canvasToDataUrl(display, 'png', background);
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
        <img class="compareImg compareBefore" alt="Original photo" />
        <div class="compareDivider" aria-hidden="true"><span class="compareGrip">↔</span></div>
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
    setResultCompare(resultCompareOn);
    if (resultCompareToggleBtn) resultCompareToggleBtn.hidden = false;
  }
  // Size the stage to the photo instead of the full panel, so the checkerboard
  // is only behind the image and the cut-out uses the available height.
  figure.style.aspectRatio = `${display.width} / ${display.height}`;
  const after = figure.querySelector<HTMLImageElement>('.compareAfter');
  const before = figure.querySelector<HTMLImageElement>('.compareBefore');
  if (after) after.src = afterSrc;
  if (before) before.src = resultCompareBeforeUrl ?? currentObjectUrl ?? '';
  applyProductOffset(figure);
  applyPhotoLayers();
  if (photoLayerThumbEl) photoLayerThumbEl.src = display.toDataURL('image/png');
  renderPhotoRulers();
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

// ——— Crop / resize the cut-out ———
// Both edits replace the full-resolution result and rebuild the preview, the
// learned alpha and the compare "before" from the same rectangle, so retouch,
// export and the slider all stay aligned. The original source (`currentImageData`)
// is never touched, which keeps re-processing non-destructive.
function commitEditedResult(
  canvas: HTMLCanvasElement,
  preview: HTMLCanvasElement,
  imageData: ImageData | null,
  message: string,
): void {
  lastResultCanvas = canvas;
  productOffset = { x: 0, y: 0 };
  lastPreviewCanvas = preview;
  lastResultImageData = imageData;
  lastResultAlpha = alphaBytesFromCanvas(canvas);
  resultCompareBeforeUrl = imageData
    ? canvasFromImageData(imageData).toDataURL('image/jpeg', 0.9)
    : null;
  resultRevision += 1;
  // Keep the Scene tab's cached product in step with the edited cut-out even
  // while the Scene tab is closed: a resize must change the composited product.
  scenePanel.refreshProduct(true);
  // Keep the library entry in step with the edited cut-out so re-opening it
  // restores what the user sees, not the pre-crop pixels.
  storeLibraryResult(canvas);
  outputSection.hidden = false;
  renderResultPreview();
  applyFormatUi();
  studioView = reduceStudio(studioView, { type: 'show-background' });
  renderStudioView();
  updateRetouchUi();
  updateReprocessButton();
  queuePersistEditedProject(canvas);
  log(message);
}

function applyCropEdit(rect: CropRect): void {
  const source = lastResultCanvas;
  if (!source) return;
  const cropped = cropCanvas(source, rect);
  const imageData = lastResultImageData ? cropImageData(lastResultImageData, rect) : null;
  commitEditedResult(
    cropped,
    previewCanvas(cropped),
    imageData,
    `Crop: ${cropped.width} × ${cropped.height} from ${source.width} × ${source.height}.`,
  );
}

function applyResizeEdit(size: Size): void {
  const source = lastResultCanvas;
  if (!source) return;
  const resized = resizeCanvas(source, size.width, size.height);
  const imageData = lastResultImageData
    ? resizeImageData(lastResultImageData, resized.width, resized.height)
    : null;
  commitEditedResult(
    resized,
    previewCanvas(resized),
    imageData,
    `Resize: ${source.width} × ${source.height} → ${resized.width} × ${resized.height}.`,
  );
}

function openCropDialog(): void {
  if (!lastResultCanvas || !lastPreviewCanvas || studioView.refining || retouchModeOpen) return;
  // The crop box must map to the whole cut-out, so hide the before/after split.
  setResultCompare(false);
  setPhotoSidebarOpen(true);
  imageEditor.openCrop({
    imageUrl: lastPreviewCanvas.toDataURL('image/png'),
    width: lastResultCanvas.width,
    height: lastResultCanvas.height,
  });
}

function openResizeDialog(): void {
  if (!lastResultCanvas || !lastPreviewCanvas || studioView.refining || retouchModeOpen) return;
  setResultCompare(false);
  setPhotoSidebarOpen(true);
  imageEditor.openResize({
    imageUrl: lastPreviewCanvas.toDataURL('image/png'),
    width: lastResultCanvas.width,
    height: lastResultCanvas.height,
  });
}

const imageEditor = createImageEditorDialog({
  root: photoToolPanelEl ?? document.getElementById('photoToolPanel')!,
  getStage: () => resultCompareFigure?.querySelector<HTMLElement>('.compareStage') ?? null,
  onApplyCrop: applyCropEdit,
  onApplyResize: applyResizeEdit,
  onPreview: (size) => renderPhotoRulers(size?.width, size?.height),
  onClose: () => renderPhotoRulers(),
});

cropButton?.addEventListener('click', openCropDialog);
resizeButton?.addEventListener('click', openResizeDialog);

// ——— Photo layers + tool sidebar + rulers ———
let photoBgVisible = true;
let photoProductVisible = true;

function applyPhotoLayers(): void {
  if (resultCompareFigure) {
    resultCompareFigure.dataset.bgVisible = String(photoBgVisible);
    resultCompareFigure.dataset.productVisible = String(photoProductVisible);
  }
  const bgRow = photoSidebarEl?.querySelector<HTMLElement>('.photoLayerRow[data-layer="background"]');
  const productRow = photoSidebarEl?.querySelector<HTMLElement>('.photoLayerRow[data-layer="product"]');
  if (bgRow) bgRow.dataset.visible = String(photoBgVisible);
  if (productRow) productRow.dataset.visible = String(photoProductVisible);
  const sync = (button: HTMLButtonElement | null, visible: boolean, show: string, hide: string): void => {
    if (!button) return;
    button.setAttribute('aria-pressed', String(visible));
    const label = visible ? hide : show;
    button.setAttribute('aria-label', label);
    button.title = label;
  };
  sync(photoLayerBgToggleBtn, photoBgVisible, 'Show transparent background', 'Hide transparent background');
  sync(photoLayerProductToggleBtn, photoProductVisible, 'Show product', 'Hide product');
}

function setPhotoLayer(layer: 'background' | 'product', visible: boolean): void {
  if (layer === 'background') photoBgVisible = visible;
  else photoProductVisible = visible;
  applyPhotoLayers();
}

photoLayerBgToggleBtn?.addEventListener('click', () => setPhotoLayer('background', !photoBgVisible));
photoLayerProductToggleBtn?.addEventListener('click', () => setPhotoLayer('product', !photoProductVisible));

function setPhotoSidebarOpen(open: boolean): void {
  if (photoWorkspaceEl) photoWorkspaceEl.dataset.sidebarOpen = String(open);
  if (photoSidebarEl) photoSidebarEl.dataset.collapsed = String(!open);
  photoSidebarToggleBtn?.setAttribute('aria-pressed', String(open));
}

photoSidebarToggleBtn?.addEventListener('click', () =>
  setPhotoSidebarOpen(photoSidebarEl?.dataset.collapsed === 'true'),
);
photoSidebarCollapseBtn?.addEventListener('click', () => setPhotoSidebarOpen(false));
setPhotoSidebarOpen(true);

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
  // The stage is centred in its column when the photo's aspect leaves gutter
  // space, so offset the ticks to the stage's real edges instead of the ruler's.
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

/** The original RGB at the preview resolution, used for the live brush canvas. */
function scaledImageData(source: ImageData, width: number, height: number): ImageData {
  if (source.width === width && source.height === height) return source;
  const src = document.createElement('canvas');
  src.width = source.width;
  src.height = source.height;
  src.getContext('2d')!.putImageData(source, 0, 0);
  const dst = document.createElement('canvas');
  dst.width = width;
  dst.height = height;
  const ctx = dst.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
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
  if (resultEditToggleBtn) resultEditToggleBtn.hidden = !canEdit || retouchModeOpen || sceneMode;
  if (retouchPanelEl) retouchPanelEl.hidden = !retouchModeOpen;
  // The before/after slider cannot be used while the brush canvas covers the
  // stage, so its toggle is hidden for the duration of the session.
  if (resultCompareToggleBtn) {
    resultCompareToggleBtn.hidden = retouchModeOpen || !resultCompareFigure;
  }
  updateRetouchHistoryUi();
}

function setRetouchMode(open: boolean): void {
  retouchModeOpen = open;
  if (!open) {
    retouchOverlay?.remove();
    retouchOverlay = null;
    resultCompareFigure?.classList.remove('retouchOn');
    setBrushPopoverOpen(false);
  }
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
  const retouchSource = lastResultImageData ?? currentImageData;
  if (!lastResultAlpha || !lastPreviewCanvas || !retouchSource) return;
  // Make sure the compare figure exists before we attach the overlay to it.
  renderResultPreview();
  const previewWidth = lastPreviewCanvas.width;
  const previewHeight = lastPreviewCanvas.height;
  const session: RetouchSession = {
    fullImage: retouchSource,
    fullWidth: retouchSource.width,
    fullHeight: retouchSource.height,
    fullBaseAlpha: bytesToAlpha(lastResultAlpha),
    previewImage: scaledImageData(retouchSource, previewWidth, previewHeight),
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
    scenePanel.refreshProduct(true);
    outputSection.hidden = false;
    renderResultPreview();
    applyFormatUi();
    updateDownloadUi();
    updateReprocessButton();
    queuePersistEditedProject(canvas);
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

resultEditToggleBtn?.addEventListener('click', () => enterRetouchMode());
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
// Every log line is printed in arrival order as one monospace row, prefixed with
// a prompt glyph, newest at the bottom. There are no categories, threads, or
// collapsible groups.
const CONSOLE_PROMPT = '❯';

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

function showError(msg: string): void {
  log(`ERROR: ${msg}`);
  // Keep the error for the diagnostic report so a copy taken after a failure
  // still carries the failure context.
  recordDiagnosticError(msg);
  processingLabel.textContent = `Error: ${msg}`;
  processingLabel.classList.remove('working');
  processingLabel.classList.add('is-error');
  // Also surface the failure as a floating error notification (top-right), so it
  // is seen even when the studio console is scrolled out of view.
  showToast(msg.split('\n')[0], { kind: 'error', title: 'Something went wrong' });
}

function error(msg: string, kind: ErrorKind = 'generic'): void {
  const described = describeError(msg);
  showError(described);
  // A failure only counts against a run that actually started; the client
  // ignores it otherwise, so an upload rejection (no run) never skews the rate.
  trackProcessingFailed(analyticsFailureReason(kind));
  if (kind === 'upload') {
    // A rejected file is a normal input mistake, not a broken app: explain it on
    // the stage line and let the user pick another photo. No recovery panel.
    hideRecovery();
    return;
  }
  showRecovery(kind, described);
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
    librarySendAutomationBtn.disabled = checkedCount === 0;
    const countLabel = checkedCount > 0 ? `To Automation (${Math.min(checkedCount, AUTOMATION_QUEUE_LIMIT)})` : 'To Automation';
    librarySendAutomationBtn.setAttribute('aria-label', countLabel);
    librarySendAutomationBtn.title = `Send selected images (up to ${AUTOMATION_QUEUE_LIMIT}) to Automation`;
    const span = librarySendAutomationBtn.querySelector('span');
    if (span) span.textContent = countLabel;
  }
  if (libraryClearBtn) {
    libraryClearBtn.disabled = checkedCount === 0;
    const label = checkedCount > 0 ? `Delete ${checkedCount} selected` : 'Delete selected';
    libraryClearBtn.setAttribute('aria-label', label);
    libraryClearBtn.title = label;
  }
}

async function openLibraryEntryIn(id: number, target: 'step' | 'scene' | 'social'): Promise<void> {
  await reopenEntry(id);
  if (target === 'scene' && lastResultCanvas) setStudioTab('scene', true);
  else if (target === 'social' && lastResultCanvas) setStudioTab('social', true);
}

function renderLibrary(): void {
  if (!libraryGridEl) return;
  hideOpenInMenu();
  const visible = visibleLibraryEntries();
  libraryGridEl.innerHTML = '';
  if (libraryEmptyEl) {
    libraryEmptyEl.hidden = visible.length > 0;
    if (libraryEmptyTextEl) {
      const noMatches = session.entries.length > 0 && visible.length === 0;
      libraryEmptyTextEl.hidden = false;
      libraryEmptyTextEl.textContent = noMatches
        ? 'No images match that name.'
        : 'Photos you process will appear here.';
    }
  }
  for (const entry of visible) {
    const checked = libraryChecked.has(entry.id);
    const hasCutout = Boolean(entry.resultUrl);
    const card = document.createElement('div');
    card.className = 'libraryCard';
    card.dataset.active = String(entry.id === session.activeId);
    card.dataset.checked = String(checked);
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', `Open ${entry.name}`);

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

    const actions = document.createElement('div');
    actions.className = 'libraryCardActions';
    actions.setAttribute('role', 'group');
    actions.setAttribute('aria-label', `Open ${entry.name} in tab`);

    const makeOpenBtn = (
      label: string,
      target: 'step' | 'scene' | 'social',
      disabled: boolean,
    ): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'libraryCardAction';
      btn.dataset.libraryOpen = target === 'step' ? 'photo' : target;
      btn.textContent = label;
      btn.disabled = disabled;
      btn.title = disabled
        ? `Process ${entry.name} first to open in ${label}`
        : `Open ${entry.name} in ${label}`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        void openLibraryEntryIn(entry.id, target);
      });
      btn.addEventListener('keydown', (e) => e.stopPropagation());
      return btn;
    };

    actions.append(
      makeOpenBtn('Photo', 'step', false),
      makeOpenBtn('Scene', 'scene', !hasCutout),
      makeOpenBtn('Social', 'social', !hasCutout),
    );
    card.appendChild(actions);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'libraryRemove';
    remove.setAttribute('aria-label', `Remove ${entry.name}`);
    remove.textContent = '×';
    remove.addEventListener('click', (e) => {
      e.stopPropagation();
      applySession({ type: 'remove', id: entry.id });
    });
    card.appendChild(remove);

    const open = (): void => void openLibraryEntryIn(entry.id, 'step');
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
    libraryGridEl.appendChild(card);
  }
  updateLibraryStats();
  updateLibrarySelectionUi(visible);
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
  log(`Reopened library cut-out (${entry.width}x${entry.height}).`);
}

// Re-open an earlier entry. A completed cut-out opens its stored result; an
// unprocessed photo is re-run from its original blob.
async function reopenEntry(id: number): Promise<void> {
  const entry = session.entries.find((e) => e.id === id);
  if (!entry) return;
  if (entry.resultUrl && libraryResultBlobs.has(id)) {
    await openLibraryResult(entry);
    return;
  }
  const blob = libraryBlobs.get(id);
  if (!blob) return;
  pendingLibraryEntryId = id;
  applySession({ type: 'activate', id });
  const file = new File([blob], entry.name, { type: blob.type });
  await loadImageFromFile(file, false, false);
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
  };
}

async function persistActiveProject(
  resultCanvas: HTMLCanvasElement,
  fullResMask: Uint8ClampedArray | null,
): Promise<void> {
  if (!workspacePersistenceEnabled() || !activeProjectId || !currentImageData) return;
  const sourceBlob = await sourceBlobForProject();
  if (!sourceBlob) return;
  const thumbnail = await thumbnailFromCanvas(resultCanvas);
  if (!thumbnail) return;
  const meta = projectMeta(thumbnail);
  if (!meta) return;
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
      }
    : {
        id: meta.id,
        sourceBlob,
        maskBuffer: fullResMask ? new Uint8Array(fullResMask).buffer : new ArrayBuffer(0),
        maskWidth: currentImageData.width,
        maskHeight: currentImageData.height,
        maskFullRes: true,
        inputSize: 0,
      };
  await saveWorkspaceItem(meta, artifacts);
  log('Workspace saved on this device; it reopens after a reload.');
}

async function persistEditedProject(resultCanvas: HTMLCanvasElement): Promise<void> {
  if (!workspacePersistenceEnabled() || !activeProjectId || !currentImageData) return;
  const [sourceBlob, resultBlob, thumbnail] = await Promise.all([
    sourceBlobForProject(),
    canvasToPngBlob(resultCanvas),
    thumbnailFromCanvas(resultCanvas),
  ]);
  if (!sourceBlob || !resultBlob || !thumbnail) return;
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

/** Rebuilds the last active project on boot from the stored source + mask. */
async function restorePersistedProject(): Promise<void> {
  if (!workspacePersistenceEnabled()) return;
  const id = readActiveProjectId();
  if (!id) return;
  const artifacts = await loadProjectArtifacts(id).catch(() => null);
  if (!artifacts) return;
  const meta = (await listProjects().catch(() => [])).find((p) => p.id === id) ?? null;

  const sourceUrl = URL.createObjectURL(artifacts.sourceBlob);
  let img: HTMLImageElement;
  try {
    img = await loadImageElement(sourceUrl);
  } catch {
    URL.revokeObjectURL(sourceUrl);
    return;
  }
  const sourceCanvas = canvasFromImage(img);
  const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    URL.revokeObjectURL(sourceUrl);
    return;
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

  const libUrl = URL.createObjectURL(artifacts.sourceBlob);
  const entryId = session.nextId;
  currentPhotoLibraryId = entryId;
  libraryBlobs.set(entryId, artifacts.sourceBlob);
  libraryProjectIds.set(entryId, id);
  applySession({
    type: 'add',
    name: currentImageName,
    width: image.width,
    height: image.height,
    originalUrl: libUrl,
    createdAt: meta?.createdAt ?? Date.now(),
  });

  let resultCanvas: HTMLCanvasElement | null = null;
  let preview: HTMLCanvasElement | null = null;
  let resultMask: Uint8ClampedArray | null = null;

  if (artifacts.resultBlob) {
    const resultUrl = URL.createObjectURL(artifacts.resultBlob);
    try {
      const resultImg = await loadImageElement(resultUrl);
      resultCanvas = canvasFromImage(resultImg);
      preview = previewCanvas(resultCanvas);
    } finally {
      URL.revokeObjectURL(resultUrl);
    }
  } else if (artifacts.maskBuffer.byteLength > 0) {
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
      resultMask = applyMaskAdjust(recovered, image.width, image.height, maskAdjust);
    }
    const composed = await composeResult(image, resultMask);
    resultCanvas = composed.canvas;
    preview = composed.preview;
  }

  if (!resultCanvas || !preview) return;
  beginLibraryRun();
  restoringWorkspace = true;
  try {
    finishResult(resultCanvas, preview, `${image.width}x${image.height}`, 'final', resultMask);
  } finally {
    restoringWorkspace = false;
  }
  if (!resultMask) lastResultAlpha = alphaBytesFromCanvas(resultCanvas);
  log('Restored the last workspace from this device.');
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

function closeLibraryMenu(): void {
  if (!libraryMenuEl || !libraryMenuBtn) return;
  libraryMenuEl.hidden = true;
  libraryMenuBtn.setAttribute('aria-expanded', 'false');
}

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

libraryClearBtn?.addEventListener('click', deleteSelectedLibrary);
libraryMenuBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!libraryMenuEl || !libraryMenuBtn) return;
  const open = libraryMenuEl.hidden;
  libraryMenuEl.hidden = !open;
  libraryMenuBtn.setAttribute('aria-expanded', String(open));
});
libraryMenuEl?.addEventListener('click', (e) => e.stopPropagation());
document.addEventListener('click', () => closeLibraryMenu());
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && libraryMenuEl && !libraryMenuEl.hidden) {
    closeLibraryMenu();
    libraryMenuBtn?.focus();
  }
});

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
    .slice(0, AUTOMATION_QUEUE_LIMIT)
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
): Promise<void> {
  // Validate the declared type/size before decoding (never trust the extension),
  // then the decoded dimensions after. Reject with a message the user can act on.
  const typeCheck = validateFileTypeAndSize(file);
  if (!typeCheck.ok) {
    error(typeCheck.reason, 'upload');
    return;
  }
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
    error(e instanceof Error ? e.message : String(e), 'upload');
    return;
  }
  // Decide the largest source this device should hold, then draw ONCE at that
  // size. The full-resolution pixels are never read into an ImageData buffer, so
  // a 48 MP phone photo cannot exhaust the renderer's memory before inference.
  const sourceScale = sourceScaleDecision(img.naturalWidth, img.naturalHeight);
  if (sourceScale.downscaled) log(sourceScale.reason);
  const dimCheck = validateDimensions(sourceScale.width, sourceScale.height);
  if (!dimCheck.ok) {
    URL.revokeObjectURL(url);
    error(dimCheck.reason, 'upload');
    return;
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
  // A bulk batch protects the step photo's URL until it restores it afterwards.
  if (currentObjectUrl && currentObjectUrl !== protectedObjectUrl) {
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
    // Photos added while the model was failing are still queued; the retry that
    // just succeeded is their trigger to run.
    if (studioView.tab === 'bulk' && bulkState.items.some((item) => item.status === 'queued')) {
      void processBulkBatch();
    }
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
function handleModelCancel(): void {
  modelLoadInFlight = false;
  updateConsoleBusy();
  window.smokeModelPaused = true;
  for (const w of modelWaiters.splice(0)) w.reject(new MeteredPauseError());
  setSelectorsDisabled(false);
  endProcPhase();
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

function pauseModelForMetered(reason: string): void {
  if (!modelLoadInFlight) return;
  log(reason);
  worker?.postMessage({ kind: 'cancel-model', reason });
}

// The inference run started by the last photo load. A bulk batch awaits it so
// each photo is fully settled before the next one is loaded.
let activeRunPromise: Promise<unknown> | null = null;

// The primary action is the upload itself: choosing a photo starts the run
// automatically, so there is no second button to press. A fatal model error is
// the one case where a photo must not silently start a run — the recovery panel
// offers the retry.
function autoStartIfReady(): void {
  if (currentImage && modelError === null) {
    // Remember the run so a bulk batch can await the photo it just loaded.
    activeRunPromise = runSmoke().finally(() => {
      activeRunPromise = null;
    });
  }
}

/**
 * The manual run: a photo opened from the Library or Bulk queue waits for this
 * play action, and the same action re-processes a finished cut-out with the
 * current engine settings.
 */
function startProcessing(): void {
  if (!currentImageData || studioView.running) return;
  setSidebarCollapsed(true);
  setStudioTab('step', true);
  void runSmoke();
}

async function initWorker(): Promise<void> {
  // Persist the model + WASM runtime before the inference worker starts, so the
  // worker's own fetches are served from the cache on every visit after the first.
  const cachedBefore = await cachedAssetCount();
  const cacheStatus = await ensureAssetCache(log);
  if (cacheStatus === 'controlling') {
    log(
      cachedBefore > 0
        ? `Asset cache ready (${cachedBefore} artifact(s) already on this device).`
        : 'Asset cache ready. First visit: the model downloads once and is kept on this device.',
    );
  }
  onAssetCacheMessage((msg) => {
    if (msg.kind === 'asset-cached') log(`Cached for next visit: ${new URL(msg.url).pathname}`);
  });
  if (ASSET_BASE) log('Heavy assets are served from the configured asset host.');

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
      // A deliberate stop (the connection became metered). Not a failure: the
      // page re-arms the download confirmation instead of an error recovery,
      // and a run that was waiting on the model just pauses.
      handleModelCancel();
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
  const stage1Mask = applyMaskAdjust(recoveredMask, image.width, image.height, maskAdjust);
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
    let refinedMask = applyMaskAdjust(alphaToBytes(outcome.alpha), image.width, image.height, maskAdjust);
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
  lastResultCanvas = canvas;
  productOffset = { x: 0, y: 0 };
  lastPreviewCanvas = preview;
  lastResultImageData = currentImageData;
  resultCompareBeforeUrl = null;
  // The mask is optional (a preview or a worker path may not return one), but
  // retouch needs the alpha channel; derive it from the canvas when absent.
  lastResultAlpha = mask ? new Uint8ClampedArray(mask) : alphaBytesFromCanvas(canvas);
  resultRevision += 1;
  scenePanel.refreshProduct(true);
  // Add (or update) this run's session-library entry with the pixels shown.
  storeLibraryResult(canvas);

  const ctx = canvas.getContext('2d')!;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const alpha = outputAlphaStats(data, 4, 3);
  const verdict = classifyOutputAlpha(alpha);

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
  workerResponded = false;
  resetProgressClock();
  hideRecovery();
  setConsoleStatus(`Loading model ${selectedModel.id}…`, true);
  log(`Loading model: ${selectedModel.id} (${selectedModel.url})`);
  const force = providerForceFor(selectedProvider);
  if (overrideProvider) {
    log(`Provider forced to: ${overrideProvider} (retry after a GPU failure)`);
    overrideProvider = null;
  } else if (forcedProvider) log(`Provider forced to: ${forcedProvider} (from ?provider=)`);
  else if (force === 'wasm') log('Provider: CPU (WASM)');
  setSelectorsDisabled(true);
  worker.postMessage({
    kind: 'set-model',
    modelUrl: selectedModel.url,
    inputSize: selectedModel.inputSize,
    outputIsProbability: selectedModel.outputIsProbability,
    forceProvider: force,
    modelId: selectedModel.id,
    // Lets the worker use a shorter warm-run watchdog on a phone (see
    // MOBILE_WEBGPU_TIMEOUT_MS in public/inference-worker.js).
    mobile: readDeviceMobile(),
  });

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
function updateEnginePill(): void {
  if (!enginePillEl) return;
  const reported = window.smokeProvider;
  const runtime =
    actualProvider === 'webgpu' || actualProvider === 'wasm'
      ? actualProvider
      : reported === 'webgpu' || reported === 'wasm'
        ? reported
        : selectedProvider;
  const label = runtime === 'webgpu' ? 'GPU' : 'CPU';
  enginePillEl.dataset.runtime = runtime;
  enginePillEl.dataset.busy = String(studioView.running);
  if (enginePillLabelEl) enginePillLabelEl.textContent = label;
  enginePillEl.setAttribute('aria-label', `Execution runtime: ${label}`);
  enginePillEl.title = studioView.running ? `Running on ${label}` : `Active execution runtime: ${label}`;
  if (enginePopoverOpen) renderEnginePopover();
}

function formatMemory(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / 1048576;
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
}

function readHeapUsage(): { used: number; limit: number } | null {
  const memory = (
    performance as Performance & { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }
  ).memory;
  if (!memory || !memory.jsHeapSizeLimit) return null;
  return { used: memory.usedJSHeapSize, limit: memory.jsHeapSizeLimit };
}

function engineRuntimeLabel(): string {
  return enginePillEl?.dataset.runtime === 'webgpu' ? 'GPU (WebGPU)' : 'CPU (WASM)';
}

// The chip is a status control, not a settings menu: it opens a small card with
// what the engine is doing and how much memory the tab is using.
function renderEnginePopover(): void {
  if (!enginePopoverEl) return;
  const rows: Array<[string, string]> = [];
  const status = studioView.running
    ? studioView.percent === null
      ? 'Working'
      : `Working · ${studioView.percent}%`
    : studioView.refining
      ? 'Refining edges'
      : 'Idle';
  rows.push(['Status', status]);
  rows.push(['Runtime', engineRuntimeLabel()]);
  rows.push([
    'Model',
    selectedModel ? `${selectedModel.label} · ${formatMemory(selectedModel.size)}` : 'Not loaded yet',
  ]);
  if (gpuState?.adapter) rows.push(['GPU adapter', gpuState.adapter]);
  if (navigator.hardwareConcurrency) rows.push(['CPU threads', String(navigator.hardwareConcurrency)]);
  const heap = readHeapUsage();
  if (heap) rows.push(['JS heap', `${formatMemory(heap.used)} / ${formatMemory(heap.limit)}`]);

  enginePopoverEl.replaceChildren();
  const title = document.createElement('div');
  title.className = 'enginePopoverTitle';
  title.append(document.createTextNode('Runtime status'));
  const badge = document.createElement('span');
  badge.className = 'enginePopoverBadge';
  badge.textContent = engineRuntimeLabel();
  title.append(badge);
  enginePopoverEl.append(title);

  const list = document.createElement('dl');
  list.className = 'enginePopoverRows';
  for (const [key, value] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = key;
    const dd = document.createElement('dd');
    dd.textContent = value;
    dd.title = value;
    list.append(dt, dd);
  }
  enginePopoverEl.append(list);

  if (heap) {
    const bar = document.createElement('div');
    bar.className = 'enginePopoverBar';
    const fill = document.createElement('span');
    fill.className = 'enginePopoverBarFill';
    fill.style.width = `${Math.min(100, Math.round((heap.used / heap.limit) * 100))}%`;
    bar.append(fill);
    enginePopoverEl.append(bar);
  }
}

function positionEnginePopover(): void {
  if (!enginePopoverEl || !enginePillEl) return;
  const margin = 8;
  const width = Math.min(304, window.innerWidth - margin * 2);
  enginePopoverEl.style.width = `${width}px`;
  const height = enginePopoverEl.offsetHeight;
  const rect = enginePillEl.getBoundingClientRect();
  const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
  let top = rect.bottom + 8;
  if (top + height > window.innerHeight - margin) {
    top = Math.max(margin, rect.top - height - 8);
  }
  enginePopoverEl.style.left = `${left}px`;
  enginePopoverEl.style.top = `${top}px`;
}

function setEnginePopoverOpen(open: boolean): void {
  if (!enginePopoverEl || !enginePillEl) return;
  enginePopoverOpen = open;
  if (open) {
    renderEnginePopover();
    enginePopoverEl.hidden = false;
    enginePillEl.setAttribute('aria-expanded', 'true');
    positionEnginePopover();
  } else {
    enginePopoverEl.hidden = true;
    enginePillEl.setAttribute('aria-expanded', 'false');
  }
}

enginePillEl?.addEventListener('click', (event) => {
  event.stopPropagation();
  setEnginePopoverOpen(!enginePopoverOpen);
});
document.addEventListener('pointerdown', (event) => {
  if (!enginePopoverOpen) return;
  const target = event.target as Node | null;
  if (!target) return;
  if (enginePopoverEl?.contains(target) || enginePillEl?.contains(target)) return;
  setEnginePopoverOpen(false);
});
document.addEventListener(
  'keydown',
  (event) => {
    if (event.key !== 'Escape' || !enginePopoverOpen) return;
    event.stopPropagation();
    setEnginePopoverOpen(false);
    enginePillEl?.focus();
  },
  true,
);
window.addEventListener('resize', () => {
  if (enginePopoverOpen) positionEnginePopover();
});

function announceModel(): void {
  if (!selectedModel) return;
  const sizeMb = (selectedModel.size / 1048576).toFixed(0);
  log(`Model: ${selectedModel.label} — ${sizeMb} MB download, cached after the first visit`);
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
  const byParam = resolveModelParam(models, forcedModel);
  if (byParam) {
    log(`Model forced to: ${byParam.id} (from ?model=)`);
    return byParam;
  }
  if (forcedModel) log(`Unknown model "${forcedModel}" from ?model=; using the only served model.`);
  // One model is served; ?model= still resolves for scripted runs, but there is
  // no preference to honour beyond it.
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
  };
}

function applyPhotoPresetSettings(settings: PhotoPresetSettings): void {
  setMaskAdjust({ ...settings.mask });
  setBackground({ ...settings.background });
  chooseExportFormat(settings.format);
}

function applyAutomationBundle(bundle: AutomationPreselectionBundle): void {
  applyPhotoPresetSettings(bundle.photo);
  if (bundle.sceneEnabled) {
    scenePanel.applyPresetSettings(bundle.scene);
  }
  socialPanel.applyPresetSettings(bundle.social);
  showToast('Applied Photo, Scene, and Social preselections.', { kind: 'success' });
  log('Automation: applied preselections to Photo, Scene, and Social tabs.');
}

function applyPresetFromAutomation(preset: Preset): void {
  if (preset.kind === 'photo') {
    applyPhotoPresetSettings(preset.settings);
    setStudioTab('step', true);
    showToast(preset.name, { kind: 'info', title: 'Photo preset applied' });
    return;
  }
  if (preset.kind === 'scene') {
    scenePanel.applyPresetSettings(preset.settings);
    setStudioTab(studioView.hasResult ? 'scene' : 'step', true);
    showToast(
      studioView.hasResult ? preset.name : `${preset.name} loaded (process a photo to preview in Scene)`,
      { kind: 'info', title: 'Scene preset applied' },
    );
    return;
  }
  if (preset.kind === 'social') {
    socialPanel.applyPresetSettings(preset.settings);
    setStudioTab('social', true);
    showToast(preset.name, { kind: 'info', title: 'Social preset applied' });
    return;
  }
  const photoPreset = presetStore.get(preset.settings.photoPresetId);
  if (photoPreset?.kind === 'photo') applyPhotoPresetSettings(photoPreset.settings);
  const scenePreset = preset.settings.scenePresetId ? presetStore.get(preset.settings.scenePresetId) : undefined;
  if (scenePreset?.kind === 'scene') scenePanel.applyPresetSettings(scenePreset.settings);
  for (const socialId of preset.settings.socialPresetIds) {
    const socialPreset = presetStore.get(socialId);
    if (socialPreset?.kind === 'social') {
      socialPanel.applyPresetSettings(socialPreset.settings);
      break;
    }
  }
  const targetTab = !studioView.hasResult
    ? 'step'
    : preset.settings.socialPresetIds.length > 0
      ? 'social'
      : scenePreset?.kind === 'scene'
        ? 'scene'
        : 'step';
  setStudioTab(targetTab, true);
  showToast(preset.name, { kind: 'success', title: 'Automation workflow applied' });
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
sidebarCollapseBtn?.addEventListener('click', () => {
  const collapsed = settingsSidebarEl?.dataset.collapsed === 'true';
  setSidebarCollapsed(!collapsed);
});

// ——— Export bar: the step result or the whole Bulk batch ———
// The encoder can fall back to PNG for a format the browser cannot produce
// (WebP), so the archive entry takes its extension from the actual data URL.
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

function bulkExportTargets(): BulkItem[] {
  const done = bulkState.items.filter((item) => item.status === 'done' && bulkResults.has(item.id));
  const checked = done.filter((item) => bulkState.checkedIds.includes(item.id));
  return checked.length ? checked : done;
}

function downloadAllBulk(): void {
  const targets = bulkExportTargets();
  if (!targets.length) return;
  const used = new Set<string>();
  const entries = targets.flatMap((item) => {
    const canvas = bulkResults.get(item.id);
    if (!canvas) return [];
    const dataUrl = canvasToDataUrl(canvas, exportFormat, item.background ?? background);
    const extension = dataUrlExtension(dataUrl, exportFormatInfo(exportFormat).extension);
    return [
      {
        name: uniqueZipName(bulkDownloadName(item, extension), used),
        data: dataUrlToBytes(dataUrl),
      },
    ];
  });
  if (!entries.length) return;
  log(`Downloading ${entries.length} bulk cut-out(s) as a ZIP archive.`);

  const url = URL.createObjectURL(createZipBlob(entries));
  const link = document.createElement('a');
  link.href = url;
  link.download = `background-removed-${entries.length}-photos.zip`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  trackDownloadInitiated();
}
bulkDownloadAllBtn?.addEventListener('click', () => {
  downloadAllBulk();
  closeDownloadMenu();
});

// ——— Bulk queue ———
function updateBulkStatus(): void {
  if (!bulkStatusEl) return;
  if (!bulkBatchRunning) {
    bulkStatusEl.hidden = true;
    return;
  }
  const active = bulkActiveCount(bulkState);
  const done = bulkDoneCount(bulkState);
  const pct = studioView.percent;
  bulkStatusEl.hidden = false;
  bulkStatusEl.textContent =
    `Processing — ${done} cut-out(s) ready, ${active} left` + (pct === null ? '…' : ` — ${pct}%`);
}

function bulkStatusLabel(item: BulkItem): string {
  switch (item.status) {
    case 'processing':
      return 'Processing…';
    case 'done':
      return 'Cut-out ready';
    case 'error':
      return item.error ?? 'Failed';
    default:
      return 'Queued';
  }
}

let bulkBackground: BackgroundChoice = { kind: 'color', hex: '#ffffff', alpha: 100 };

function updateBulkBackgroundUi(): void {
  paintColorSwatch(bulkBgSwatch, bulkBackground);
  if (bulkBgButton) colorPicker.syncFor(bulkBgButton, bulkBackground);
}

function updateBulkToolbar(): void {
  const total = bulkState.items.length;
  const checked = bulkCheckedCount(bulkState);
  if (bulkSelectionCountEl) {
    bulkSelectionCountEl.textContent = `${checked} / ${total}`;
  }
  if (bulkSelectAllEl) {
    bulkSelectAllEl.disabled = total === 0;
    bulkSelectAllEl.checked = total > 0 && checked === total;
    bulkSelectAllEl.indeterminate = checked > 0 && checked < total;
  }
  if (bulkDeleteSelectedBtn) {
    bulkDeleteSelectedBtn.disabled = bulkBatchRunning || checked === 0;
    const label = checked > 0 ? `Delete ${checked} selected` : 'Delete selected';
    bulkDeleteSelectedBtn.setAttribute('aria-label', label);
    bulkDeleteSelectedBtn.title = label;
  }
  if (bulkBgButton) {
    bulkBgButton.disabled = checked === 0;
    const label =
      checked > 0
        ? `Apply background to ${checked} selected`
        : 'Select an image to apply a background';
    bulkBgButton.setAttribute('aria-label', label);
    bulkBgButton.title = label;
  }
}

// Opening a bulk image hands it back to the single-photo editor: a finished
// cut-out is restored as-is (no re-run), otherwise its source is loaded and the
// normal pipeline starts. Either way the editor switches to the Photo tab.
async function openBulkItemInStep(id: number): Promise<void> {
  const item = bulkState.items.find((candidate) => candidate.id === id);
  if (!item) return;
  if (bulkBatchRunning) {
    showToast('Wait for the bulk batch to finish before opening an image.', { kind: 'warn' });
    return;
  }
  bulkState = selectBulkItem(bulkState, id);
  const blob = bulkBlobs.get(id);
  const canvas = bulkResults.get(id);
  if ((!blob && !canvas) || (item.status === 'queued' && !blob)) {
    showToast('This image is no longer available.', { kind: 'warn' });
    return;
  }
  if (canvas && blob) {
    const url = URL.createObjectURL(blob);
    try {
      const img = await loadImageElement(url);
      currentImage = img;
      currentImageData = canvasFromImage(img)
        .getContext('2d', { willReadFrequently: true })!
        .getImageData(0, 0, img.naturalWidth, img.naturalHeight);
      if (currentObjectUrl && currentObjectUrl !== protectedObjectUrl) {
        URL.revokeObjectURL(currentObjectUrl);
      }
      currentObjectUrl = url;
      showInputImage(img);
      const preview = previewFromCanvas(canvas);
      invalidateActiveJob();
      hideRecovery();
      clearOutput();
      currentImageName = item.name;
      lastResultCanvas = canvas;
      productOffset = { x: 0, y: 0 };
      lastPreviewCanvas = preview;
      lastResultAlpha = canvasAlphaBytes(canvas);
      resultRevision += 1;
      scenePanel.refreshProduct(true);
      resultSettingsKey = engineSettingsKey();
      outputSection.hidden = false;
      setStudioTab('step', true);
      renderResultPreview();
      applyFormatUi();
      studioResult();
      replayStepFade();
      log(`Opened a bulk cut-out in the Photo tab (${canvas.width}x${canvas.height}).`);
      return;
    } catch {
      URL.revokeObjectURL(url);
    }
  }
  if (!blob) return;
  setStudioTab('step', true);
  const file = new File([blob], item.name, { type: blob.type || 'image/png' });
  await loadImageFromFile(file, librarySavingEnabled, false);
  replayStepFade();
}

function hideOpenInMenu(): void {
  if (openInMenuEl) openInMenuEl.hidden = true;
  openInContext = null;
}

function showOpenInMenu(
  anchor: HTMLElement,
  context: { kind: 'library' | 'bulk'; id: number },
  sceneAvailable: boolean,
): void {
  if (!openInMenuEl) return;
  openInContext = context;
  if (openInSceneBtn) openInSceneBtn.disabled = !sceneAvailable;
  if (openInSocialBtn) openInSocialBtn.disabled = !sceneAvailable;
  openInMenuEl.hidden = false;
  const rect = anchor.getBoundingClientRect();
  const width = openInMenuEl.offsetWidth;
  const height = openInMenuEl.offsetHeight;
  const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
  const top =
    rect.bottom + height + 8 > window.innerHeight
      ? Math.max(8, rect.top - height - 4)
      : rect.bottom + 4;
  openInMenuEl.style.left = `${left}px`;
  openInMenuEl.style.top = `${top}px`;
}

async function openImageIn(target: 'photo' | 'scene' | 'social'): Promise<void> {
  const context = openInContext;
  hideOpenInMenu();
  if (!context) return;
  if (context.kind === 'library') {
    await reopenEntry(context.id);
  } else {
    await openBulkItemInStep(context.id);
  }
  if (target === 'scene' && lastResultCanvas) setStudioTab('scene', true);
  else if (target === 'social' && lastResultCanvas) setStudioTab('social', true);
}

function createCardEditButton(
  context: { kind: 'library' | 'bulk'; id: number },
  sceneAvailable: boolean,
  name: string,
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'cardEditBtn';
  button.dataset.editAction = '';
  button.setAttribute('aria-label', `Open ${name} in Photo, Scene, or Social`);
  button.title = 'Open in Photo, Scene, or Social';
  button.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>';
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    showOpenInMenu(button, context, sceneAvailable);
  });
  button.addEventListener('keydown', (event) => event.stopPropagation());
  return button;
}

function renderBulk(): void {
  if (!bulkGridEl) return;
  hideOpenInMenu();
  bulkGridEl.innerHTML = '';
  if (bulkEmptyEl) bulkEmptyEl.hidden = bulkState.items.length > 0;
  const capacity = bulkCapacity(bulkState);
  const rmBusy = isRmBgProcessing();
  const label = rmBusy
    ? 'Background removal in progress — wait before adding images'
    : capacity === 0
      ? `Maximum ${BULK_LIMIT} active images`
      : 'Add images';
  if (bulkPickBtn) {
    bulkPickBtn.disabled = rmBusy || capacity === 0;
    bulkPickBtn.setAttribute('aria-label', label);
    bulkPickBtn.title = label;
  }
  if (bulkEmptyPickBtn) {
    bulkEmptyPickBtn.disabled = rmBusy || capacity === 0;
    bulkEmptyPickBtn.setAttribute('aria-label', label);
    bulkEmptyPickBtn.title = label;
  }

  for (const item of bulkState.items) {
    const checked = bulkState.checkedIds.includes(item.id);
    const card = document.createElement('div');
    card.className = 'bulkCard';
    card.dataset.selected = String(item.id === bulkState.selectedId);
    card.dataset.checked = String(checked);
    card.dataset.status = item.status;
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', `Open ${item.name} in the Photo tab`);
    const open = (): void => void openBulkItemInStep(item.id);
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });

    const check = document.createElement('input');
    check.type = 'checkbox';
    check.className = 'bulkCheck';
    check.checked = checked;
    check.setAttribute('aria-label', `Select ${item.name} for bulk actions`);
    check.addEventListener('click', (e) => e.stopPropagation());
    check.addEventListener('change', () => {
      bulkState = setBulkChecked(bulkState, item.id, check.checked);
      renderBulk();
    });
    card.appendChild(check);

    const thumb = document.createElement('img');
    thumb.className = 'bulkThumb';
    thumb.alt = '';
    thumb.src = item.resultUrl ?? item.originalUrl;
    if (item.resultUrl && item.background && !isTransparent(item.background)) {
      thumb.style.backgroundImage = 'none';
      thumb.style.backgroundColor = toRgba(item.background);
    }
    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'cardThumbWrap';
    thumbWrap.appendChild(thumb);
    thumbWrap.appendChild(
      createCardEditButton({ kind: 'bulk', id: item.id }, bulkResults.has(item.id), item.name),
    );
    card.appendChild(thumbWrap);

    const meta = document.createElement('div');
    meta.className = 'bulkMeta';
    const name = document.createElement('span');
    name.className = 'bulkName';
    name.textContent = item.name;
    const dims = document.createElement('span');
    dims.className = 'bulkDims';
    dims.textContent = formatDims(item.width, item.height);
    meta.appendChild(name);
    meta.appendChild(dims);
    card.appendChild(meta);

    const status = document.createElement('span');
    status.className = 'bulkItemStatus';
    status.textContent = bulkStatusLabel(item);
    card.appendChild(status);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'bulkRemove';
    remove.setAttribute('aria-label', `Remove ${item.name}`);
    remove.textContent = '×';
    remove.disabled = bulkBatchRunning;
    remove.addEventListener('click', (e) => {
      e.stopPropagation();
      removeBulkFile(item.id);
    });
    card.appendChild(remove);
    bulkGridEl.appendChild(card);
  }
  updateBulkToolbar();
  updateBulkStatus();
  updateDownloadUi();
}

function removeBulkFile(id: number): void {
  const { state, revoked } = removeBulkItem(bulkState, id);
  bulkState = state;
  for (const url of revoked) URL.revokeObjectURL(url);
  bulkBlobs.delete(id);
  bulkResults.delete(id);
  renderBulk();
}

function removeSelectedBulkFiles(): void {
  const ids = [...bulkState.checkedIds];
  if (!ids.length) return;
  const { state, revoked } = removeBulkItems(bulkState, ids);
  bulkState = state;
  for (const url of revoked) URL.revokeObjectURL(url);
  for (const id of ids) {
    bulkBlobs.delete(id);
    bulkResults.delete(id);
  }
  renderBulk();
  log(`Bulk: removed ${ids.length} image(s).`);
}

function applyBulkBackground(choice: BackgroundChoice | null): void {
  const targets = [...bulkState.checkedIds];
  if (!targets.length) return;
  bulkState = setBulkBackground(bulkState, targets, choice);
  renderBulk();
  log(
    choice
      ? `Bulk background: ${describeChoice(choice)} for ${targets.length} image(s).`
      : `Bulk background: cleared for ${targets.length} image(s).`,
  );
}

function pickBulkFiles(): void {
  if (isRmBgProcessing()) {
    showToast('Wait for the current background removal queue to finish before adding images.', {
      kind: 'warn',
    });
    return;
  }
  if (bulkCapacity(bulkState) === 0) {
    showToast(
      `Bulk handles up to ${BULK_LIMIT} active images. Wait for the batch to finish or remove one.`,
      { kind: 'warn' },
    );
    return;
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/jpeg,image/png,image/webp';
  input.multiple = true;
  input.onchange = () => void addBulkFiles(Array.from(input.files ?? []));
  input.click();
}

async function addBulkFiles(files: File[]): Promise<void> {
  const capacity = bulkCapacity(bulkState);
  if (capacity === 0) {
    showToast(
      `Bulk handles up to ${BULK_LIMIT} active images. Wait for the batch to finish or remove one.`,
      { kind: 'warn' },
    );
    return;
  }
  if (files.length > capacity) {
    showToast(`Bulk handles up to ${BULK_LIMIT} active images; adding the first ${capacity}.`, {
      kind: 'warn',
    });
  }
  for (const file of files.slice(0, capacity)) {
    const typeCheck = validateFileTypeAndSize(file);
    if (!typeCheck.ok) {
      error(typeCheck.reason, 'upload');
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
    if (sourceScale.downscaled) log(sourceScale.reason);
    const dimCheck = validateDimensions(sourceScale.width, sourceScale.height);
    if (!dimCheck.ok) {
      URL.revokeObjectURL(url);
      error(dimCheck.reason, 'upload');
      continue;
    }
    // The card thumbnail must not keep a full-resolution decode alive for every
    // queued photo; a batch of five phone photos is the worst case for memory.
    let displayUrl = url;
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
        URL.revokeObjectURL(url);
      }
    }
    const added = addBulkItem(bulkState, {
      name: file.name || `Photo ${bulkState.nextId}`,
      width: sourceScale.width,
      height: sourceScale.height,
      originalUrl: displayUrl,
    });
    bulkState = added.state;
    if (!added.item) {
      URL.revokeObjectURL(displayUrl);
      break;
    }
    bulkBlobs.set(added.item.id, file);
  }
  renderBulk();
  log(`Bulk: ${bulkState.items.length} image(s) in the queue.`);
  // Adding photos is the trigger: the batch starts on its own.
  if (bulkState.items.some((item) => item.status === 'queued')) void processBulkBatch();
}

bulkPickBtn?.addEventListener('click', pickBulkFiles);
bulkEmptyPickBtn?.addEventListener('click', pickBulkFiles);
bulkSelectAllEl?.addEventListener('change', () => {
  bulkState = setBulkCheckedAll(bulkState, bulkSelectAllEl.checked);
  renderBulk();
});
bulkDeleteSelectedBtn?.addEventListener('click', removeSelectedBulkFiles);
bulkBgButton?.addEventListener('click', () => {
  colorPicker.toggle(bulkBgButton, bulkBackground, (choice) => {
    bulkBackground = choice;
    updateBulkBackgroundUi();
    applyBulkBackground(choice);
  });
});
updateBulkBackgroundUi();
renderBulk();

// A bulk batch drives the same single-image pipeline, so it temporarily takes
// over the step editor. Snapshot the step photo/result and put them back when the
// batch ends; the user's single-image work is never lost.
interface StepSnapshot {
  image: HTMLImageElement | null;
  imageData: ImageData | null;
  objectUrl: string | null;
  imageName: string;
  result: HTMLCanvasElement | null;
  preview: HTMLCanvasElement | null;
  resultImageData: ImageData | null;
  compareBeforeUrl: string | null;
  alpha: Uint8ClampedArray | null;
  view: typeof studioView;
  settingsKey: string | null;
}

function snapshotStep(): StepSnapshot {
  return {
    image: currentImage,
    imageData: currentImageData,
    objectUrl: currentObjectUrl,
    imageName: currentImageName,
    result: lastResultCanvas,
    preview: lastPreviewCanvas,
    resultImageData: lastResultImageData,
    compareBeforeUrl: resultCompareBeforeUrl,
    alpha: lastResultAlpha,
    view: studioView,
    settingsKey: resultSettingsKey,
  };
}

function restoreStep(snapshot: StepSnapshot): void {
  invalidateActiveJob();
  if (currentObjectUrl && currentObjectUrl !== snapshot.objectUrl) {
    URL.revokeObjectURL(currentObjectUrl);
  }
  currentImage = snapshot.image;
  currentImageData = snapshot.imageData;
  currentObjectUrl = snapshot.objectUrl;
  currentImageName = snapshot.imageName;
  lastResultCanvas = snapshot.result;
  productOffset = { x: 0, y: 0 };
  lastPreviewCanvas = snapshot.preview;
  lastResultImageData = snapshot.resultImageData;
  resultCompareBeforeUrl = snapshot.compareBeforeUrl;
  lastResultAlpha = snapshot.alpha;
  outputBox.innerHTML = '';
  outputBox.classList.remove('hasResultCompare');
  resultCompareFigure = null;
  if (snapshot.objectUrl) {
    inputPreviewImg.src = snapshot.objectUrl;
    inputPreviewEl.hidden = false;
    stepInputEl.classList.add('has-preview');
  } else {
    inputPreviewImg.removeAttribute('src');
    inputPreviewEl.hidden = true;
    stepInputEl.classList.remove('has-preview');
  }
  outputSection.hidden = !snapshot.result;
  // Keep whatever tab the user is on: the batch normally leaves them on Bulk to
  // download, but a manual tab switch during the run is respected.
  studioView = { ...snapshot.view, tab: studioView.tab };
  resultSettingsKey = snapshot.settingsKey;
  applyStudioView();
  if (snapshot.result) {
    renderResultPreview();
    applyFormatUi();
  }
}

interface EngineSnapshot {
  maskAdjust: MaskAdjust;
  tileGrid: TileGrid;
  refine: FastRefinementConfig;
}

function snapshotEngine(): EngineSnapshot {
  return {
    maskAdjust: { ...maskAdjust },
    tileGrid,
    refine: {
      ...refineConfig,
      maskUpscale: { ...refineConfig.maskUpscale },
      edgeRefinement: { ...refineConfig.edgeRefinement },
      cleanup: { ...refineConfig.cleanup },
      performance: { ...refineConfig.performance },
    },
  };
}

// Bulk runs never inherit the experimental Photo/Result engine controls: the
// batch uses the stock mask adjustment, a single full-image pass, and the
// default refinement config. The user's settings are restored when it ends.
function applyDefaultEngine(): void {
  maskAdjust = { ...DEFAULT_MASK_ADJUST };
  tileGrid = 1;
  Object.assign(refineConfig, resolveRefinementConfig());
  applyMaskUi();
  applyTilingUi();
  applyRefineUi();
  updateReprocessButton();
}

function restoreEngine(snapshot: EngineSnapshot): void {
  maskAdjust = snapshot.maskAdjust;
  tileGrid = snapshot.tileGrid;
  Object.assign(refineConfig, snapshot.refine);
  applyMaskUi();
  applyTilingUi();
  applyRefineUi();
  updateReprocessButton();
}

async function processBulkBatch(): Promise<void> {
  if (bulkBatchRunning) return;
  if (modelError) {
    showToast(modelError, { kind: 'error' });
    return;
  }
  let pending = bulkState.items.filter((item) => item.status !== 'done');
  if (!pending.length) return;

  bulkBatchRunning = true;
  let snapshot: StepSnapshot | null = null;
  let engine: EngineSnapshot | null = null;
  try {
    // Adding photos starts the batch even while a single photo is still running;
    // wait for that run instead of dropping the request.
    if (studioView.running && activeRunPromise) {
      log('Bulk: waiting for the current photo to finish first.');
      await activeRunPromise;
      pending = bulkState.items.filter((item) => item.status !== 'done');
      if (!pending.length) return;
    }
    snapshot = snapshotStep();
    engine = snapshotEngine();
    protectedObjectUrl = currentObjectUrl;
    bulkTabPinned = true;
    downloadConsentDeclined = false;
    setStudioTab('bulk', true);
    applyDefaultEngine();
    log('Bulk: using the default engine settings.');
    renderBulk();
    const total = pending.length;
    let index = 0;
    for (const item of pending) {
      index += 1;
      bulkState = updateBulkItem(bulkState, item.id, { status: 'processing', error: null });
      renderBulk();
      const blob = bulkBlobs.get(item.id);
      if (!blob) {
        bulkState = updateBulkItem(bulkState, item.id, {
          status: 'error',
          error: 'Source photo is no longer available',
        });
        renderBulk();
        continue;
      }
      log(`Bulk ${index}/${total}: processing a ${item.width}x${item.height} photo.`);
      const file = new File([blob], item.name, { type: blob.type || 'image/png' });
      const revisionBefore = resultRevision;
      await loadImageFromFile(file);
      const run = activeRunPromise;
      if (run) await run;
      if (downloadConsentDeclined) {
        bulkState = updateBulkItem(bulkState, item.id, {
          status: 'error',
          error: 'Model download not confirmed',
        });
        log('Bulk run stopped: the model download was not confirmed.');
        break;
      }
      await waitForJobSettled();
      // A run that never painted a result must not reuse the previous item's
      // canvas; resultRevision only moves when a fresh result lands.
      const canvas = resultRevision !== revisionBefore ? lastResultCanvas : null;
      if (canvas) {
        bulkResults.set(item.id, canvas);
        const png = await canvasToPngBlob(previewFromCanvas(canvas));
        const resultUrl = png ? URL.createObjectURL(png) : null;
        bulkState = updateBulkItem(bulkState, item.id, { status: 'done', resultUrl });
        log(`Bulk ${index}/${total}: cut-out ready (${canvas.width}x${canvas.height}).`);
      } else {
        bulkState = updateBulkItem(bulkState, item.id, { status: 'error', error: 'No cut-out produced' });
        log(`Bulk ${index}/${total}: no cut-out produced.`);
      }
      renderBulk();
    }
  } finally {
    bulkBatchRunning = false;
    bulkTabPinned = false;
    if (snapshot) restoreStep(snapshot);
    if (engine) restoreEngine(engine);
    protectedObjectUrl = null;
    renderBulk();
    log(`Bulk finished: ${bulkDoneCount(bulkState)} of ${bulkState.items.length} cut-out(s).`);
  }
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
  // The preview itself opens the file picker; the play button must not.
  event.stopPropagation();
  startProcessing();
});
inputProcessBtn?.addEventListener('keydown', (event) => event.stopPropagation());
processBtn?.addEventListener('click', () => startProcessing());

openInPhotoBtn?.addEventListener('click', () => void openImageIn('photo'));
openInSceneBtn?.addEventListener('click', () => void openImageIn('scene'));
openInSocialBtn?.addEventListener('click', () => void openImageIn('social'));
document.addEventListener('pointerdown', (event) => {
  if (!openInMenuEl || openInMenuEl.hidden) return;
  const target = event.target as Element | null;
  if (openInMenuEl.contains(event.target as Node)) return;
  if (target?.closest?.('.cardEditBtn')) return;
  hideOpenInMenu();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && openInMenuEl && !openInMenuEl.hidden) {
    hideOpenInMenu();
  }
});
window.addEventListener('resize', hideOpenInMenu);
window.addEventListener('scroll', hideOpenInMenu, true);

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
  const tensor = imageDataToTensor(imageData);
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
newPhotoBtn?.addEventListener('click', chooseFile);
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
  // the session-build band, so the bar never sits at a bare 0%.
  if (!modelReady && !modelError) beginProcPhase('download', 0);
  else beginProcPhase('prepare', phaseExpectedMs('prepare', 0));
  studioRunStart();
  // Seed the panel with the phase's starting value immediately, so it never
  // flashes a bare 0% for a model that is already on the device.
  refreshProcPercent();
  try {
    await waitForModel();
  } catch (e) {
    endProcPhase();
    studioError();
    // A metered pause is not a failure: the worker stopped on purpose, the
    // confirmation prompt is already up, and the user can resume it. Only a real
    // download error shows the recovery panel.
    if (!(e instanceof MeteredPauseError)) {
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
window.smokeModelReady = false;
window.smokeModelId = '';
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

  const phase = phaseForStage(msg.stage);
  const pct = Math.max(0, Math.min(100, Math.round(msg.percent)));
  if (phase === 'download') {
    // Only the download has a real, measurable percentage; the panel maps it into
    // its band of the run beside the global percentage.
    refreshProcPercent(pct);
  } else {
    // Everything else (runtime, session creation) is not a measurable
    // percentage, so the panel stays indeterminate rather than lying.
    // A cached model reports its download stage during the run; once it is past
    // that, move the panel from the download band into the prepare band.
    if (activeProcPhase === 'download') beginProcPhase('prepare', phaseExpectedMs('prepare', 0));
    refreshProcPercent();
  }

  if (msg.stage !== lastLoadStage) {
    lastLoadStage = msg.stage;
    const extra = msg.detail ? ` (${msg.detail})` : '';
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
// Order: build the provider gate (cheap), load the manifest (source of truth
// for models), then start the worker + asset cache, resolve defaults, and
// auto-load the default model. The page needs no manual step for a first run.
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

  try {
    const manifest = await fetchModelsManifest();
    models = manifest.models;
    log(`Model manifest: ${models.length} model(s) — ${models.map((m) => m.id).join(', ')}`);
  } catch (e) {
    error(e instanceof Error ? e.message : String(e));
    showError('Model manifest could not be loaded. The model files are missing from this deployment; reload once they are available.');
    return;
  }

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
  log(`Provider default: ${selectedProvider}`);
  log(`Model default: ${selectedModel.id}`);

  await initWorker();
  log('Select a photo to download the model and remove its background.');

  // Decide whether to confirm before the (large) first download. Wi-Fi and
  // unknown/desktop connections load straight away; a cellular or data-saver
  // connection asks first, stating the model size — but only when the model is
  // not already on this device, and not once the user has said "remember".
  // Either way the auto-load is one step for the user — there is no manual
  // "Load model" click on a first visit.
  if (await needsDownloadConfirmation()) {
    showNetWarn();
    log('Waiting for confirmation before the model download (metered connection).');
  } else {
    autoLoadModel();
  }

  // Durable storage is best-effort and never blocks the first paint. Restore
  // the last workspace after the model path is wired so a reloaded phone shows
  // its cut-out even while the model is still absent.
  void ensurePersistentStorage()
    .then((health) =>
      log(
        health.persisted
          ? `Storage is persistent (${health.percentUsed}% of quota used).`
          : 'Storage is best-effort; the browser may evict it under pressure.',
      ),
    )
    .catch(() => {});
  void restorePersistedProject().catch((e) =>
    log(`WARNING: could not restore the last workspace (${e instanceof Error ? e.message : String(e)}).`),
  );

  // Keep checking for an unmetered link: if this visit is waiting on a metered
  // connection (or the download failed), the model still downloads in the
  // background as soon as Wi-Fi is available.
  startModelFetchLoop();
  // React immediately to a mid-session switch: pause an in-flight download the
  // moment the link becomes metered (the periodic loop already handles the
  // reverse, Wi-Fi returning).
  watchConnectionChanges();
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
  const cached = modelReady || (await isUrlCached(selectedModel.url).catch(() => false));
  if (cached) {
    // The model is loaded or already on this device; the loop has nothing left to do.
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
  // An explicit ?model=/?provider= override is a deliberate, scripted choice,
  // and an automated (WebDriver) session must never block on a modal — CI's
  // Chromium reports a metered-looking connection, which would otherwise stall
  // the harness. The metered test opts out of the WebDriver flag itself.
  const confirmed =
    sessionStorage.getItem('remove-bg:download-confirmed') === '1' ||
    Boolean(forcedModel || forcedProvider || navigator.webdriver);
  // The model may already be on this device (Cache API), in which case there is
  // nothing to download and no reason to warn about data usage.
  const cached = await isUrlCached(selectedModel.url).catch(() => false);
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
// Set when the prompt is dismissed, so a bulk batch stops instead of asking
// again for every remaining photo.
let downloadConsentDeclined = false;

function requestDownloadConfirmation(): Promise<boolean> {
  if (!selectedModel) return Promise.resolve(true);
  if (sessionStorage.getItem('remove-bg:download-confirmed') === '1') {
    return Promise.resolve(true);
  }
  downloadConsentDeclined = false;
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
  downloadConsentDeclined = !confirmed;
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
  if (!force && (modelLoadInFlight || modelReady)) return true;
  if (modelLoadInFlight) return true;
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

initParallelBackground();
initScrollAssembly();

boot().catch((e) => error(e instanceof Error ? e.message : String(e)));