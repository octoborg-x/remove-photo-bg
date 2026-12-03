// Source-level guards for the studio shell wired in main.ts: the shared settings
// sidebar, the Bulk tab, the export bar, and the tiled-inference path. These
// cannot be exercised in the sandbox (they need a DOM + a real model run), so
// they are pinned at the source level, like single-inference-worker.test.ts.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '..', '..', '..');
const MAIN = readFileSync(resolve(ROOT, 'src/main.ts'), 'utf8');
const HTML = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
const CSS = readFileSync(resolve(ROOT, 'src/style.css'), 'utf8');
const SCENE_PANEL = readFileSync(resolve(ROOT, 'src/features/scenes/scene-panel.ts'), 'utf8');
const IMAGE_EDIT_DIALOG = readFileSync(
  resolve(ROOT, 'src/features/background-removal/image-editor-dialog.ts'),
  'utf8',
);

describe('studio shell wiring (main.ts + index.html)', () => {
  it('registers a tab button and panel for every tab in STUDIO_TABS', () => {
    // The maps must cover the full tab set, or a tab click would throw.
    for (const id of ['tabStep', 'tabScene', 'tabBulk', 'tabLibrary', 'tabSocial']) {
      expect(HTML).toContain(`id="${id}"`);
    }
    for (const id of ['panelStep', 'panelScene', 'panelBulk', 'panelLibrary', 'panelSocial']) {
      expect(HTML).toContain(`id="${id}"`);
    }
    expect(MAIN).toMatch(/step:\s*document\.getElementById\('tabStep'\)/);
    expect(MAIN).toMatch(/bulk:\s*document\.getElementById\('tabBulk'\)/);
    expect(MAIN).toMatch(/bulk:\s*document\.getElementById\('panelBulk'\)/);
    expect(MAIN).toMatch(/scene:\s*document\.getElementById\('tabScene'\)/);
    expect(MAIN).toMatch(/scene:\s*document\.getElementById\('panelScene'\)/);
    expect(MAIN).toMatch(/library:\s*document\.getElementById\('tabLibrary'\)/);
    expect(MAIN).toMatch(/library:\s*document\.getElementById\('panelLibrary'\)/);
    expect(MAIN).toMatch(/social:\s*document\.getElementById\('tabSocial'\)/);
    expect(MAIN).toMatch(/social:\s*document\.getElementById\('panelSocial'\)/);
  });

  it('keeps one step tab whose title is always Photo', () => {
    // The old Photo/Processing/Result/Compare tabs are gone; the single step tab
    // keeps the stable Photo label while its view changes.
    expect(HTML).not.toContain('id="tabInput"');
    expect(HTML).not.toContain('id="tabProcessing"');
    expect(HTML).not.toContain('id="tabResult"');
    expect(HTML).not.toContain('id="tabCompare"');
    expect(HTML).not.toContain('id="panelCompare"');
    expect(MAIN).toMatch(/tabButtons\.step\.textContent = stepTitle\(studioView\)/);
    expect(MAIN).toMatch(/stepInputEl\.hidden = phase !== 'input'/);
    expect(MAIN).toMatch(/stepProcessingEl\.hidden = phase !== 'processing'/);
    expect(MAIN).toMatch(/stepResultEl\.hidden = phase !== 'result'/);
    // A result view still offers a way back to the photo picker.
    expect(HTML).toContain('id="newPhotoBtn"');
    expect(MAIN).toMatch(/newPhotoBtn\?\.addEventListener\('click', chooseFile\)/);
  });

  it('shows the engine controls sidebar on the inference tabs', () => {
    // The top-bar toggle is enabled on the Photo and Bulk editors and disabled
    // on the queue tabs, where the sidebar is forced closed.
    expect(MAIN).toMatch(/const engineTab = tabHasEngineControls\(studioView\.tab\)/);
    expect(MAIN).toMatch(/if \(!engineTab\) \{\s*setConsoleVisible\(false\);\s*setSidebarCollapsed\(true\);/);
    expect(MAIN).toMatch(/sidebarToggleBtn\.disabled = !engineTab/);
    expect(MAIN).not.toMatch(/sidebarToggleBtn\.hidden = false/);
  });

  it('keeps Smart Scenes in its own tab beside the Photo result', () => {
    // The scene stage, library, tools and dropdowns live in #panelScene, not
    // overlaid on the Photo frame. The Photo action is only a launcher.
    const scenePanel = HTML.slice(
      HTML.indexOf('id="panelScene"'),
      HTML.indexOf('id="retouchPanel"'),
    );
    for (const id of ['sceneFrame', 'sceneStage', 'sceneDrawer', 'sceneTools', 'sceneLibraryBtn']) {
      expect(scenePanel).toContain(`id="${id}"`);
    }
    expect(scenePanel).toMatch(/id="sceneAdjustBtn"[\s\S]*id="sceneShadowBtn"[\s\S]*id="sceneBgBtn"/);
    // The tool panels live in a dockable, resizable sidebar, not floating menus.
    expect(scenePanel).toContain('id="sceneInspector"');
    expect(scenePanel).toContain('id="sceneInspectorResize"');
    expect(scenePanel).toMatch(/data-scene-dock="left"[\s\S]*data-scene-dock="right"[\s\S]*data-scene-dock="bottom"/);
    expect(MAIN).toMatch(/sceneWorkspaceEl\.dataset\.inspectorDock = pref\.inspectorDock/);
    expect(MAIN).toMatch(/wireScenePanelResize\(\{\s*handle: sceneInspectorResizeEl/);
    // Drag frames draw synchronously; they never raise the loading hint.
    expect(SCENE_PANEL).toMatch(/function renderInteractiveFrame\(\)/);
    expect(SCENE_PANEL).toMatch(/interactive: true/);
    expect(CSS).toMatch(/\[data-inspector-dock='left'\]/);
    expect(CSS).toMatch(/\[data-inspector-dock='bottom'\]/);
    // The stage was moved out of the Photo frame.
    const outputFrame = HTML.slice(HTML.indexOf('id="outputFrame"'), HTML.indexOf('id="panelBulk"'));
    expect(outputFrame).not.toContain('id="sceneStage"');
    // Leaving the tab returns to Photo, and the tab waits for a result.
    expect(MAIN).toMatch(/const sceneActive = studioView\.tab === 'scene' && studioView\.hasResult/);
    expect(MAIN).toMatch(/sceneStageEl\.hidden = !sceneActive/);
    expect(MAIN).toMatch(/else if \(studioView\.tab === 'scene'\) \{\s*setStudioTab\('step', true\)/);
    // The loading hint is a label, never a hit target, so dragging survives a
    // compositing round-trip.
    expect(CSS).toMatch(/\.sceneLoading,\s*\.sceneEmpty\s*\{\s*pointer-events:\s*none/s);
  });

  it('docks the scene library and gives download its own tool sidebar', () => {
    expect(SCENE_PANEL).toMatch(
      /data-scene-library-dock="left"[\s\S]*data-scene-library-dock="right"[\s\S]*data-scene-library-dock="bottom"/,
    );
    expect(MAIN).toMatch(/sceneWorkspaceEl\.dataset\.libraryDock = pref\.libraryDock/);
    expect(MAIN).toMatch(/applySceneSidebarPref\(\)/);
    expect(CSS).toMatch(/\[data-library-dock='left'\]/);
    expect(CSS).toMatch(/\[data-library-dock='bottom'\]/);
    // One panel per edge (and one per phone screen).
    expect(MAIN).toMatch(/if \(getSceneLibraryDock\(\) === getSceneInspectorDock\(\) \|\| scenePhoneLayout\.matches\)/);
    const scenePanel = HTML.slice(
      HTML.indexOf('id="panelScene"'),
      HTML.indexOf('id="retouchPanel"'),
    );
    expect(scenePanel).toMatch(/id="sceneDrawerResize"/);
    expect(scenePanel).not.toContain('id="sceneExport"');
    expect(scenePanel).not.toContain('sceneDrawerFoot');
    // Download is its own tool: an icon in the scene actions opens a panel.
    expect(scenePanel).toMatch(/id="sceneExportBtn"[\s\S]*aria-controls="sceneMenuExport"/);
    expect(scenePanel).toMatch(/id="sceneMenuExport"\s+class="sceneMenu"/);
    expect(MAIN).toMatch(/export: document\.getElementById\('sceneMenuExport'\)/);
    expect(MAIN).toMatch(/export: 'Download scene'/);
    expect(SCENE_PANEL).toMatch(/menus\.export\.innerHTML = exportTemplate\(\)/);
    expect(SCENE_PANEL).toMatch(/id="sceneDownload"/);
    expect(SCENE_PANEL).not.toMatch(/sceneExportToggle|sceneExportBody/);
    // Both panels share one resizable sidebar frame with a 40% default height.
    expect(MAIN).toMatch(/function wireScenePanelResize\(/);
    expect(MAIN).toMatch(/wireScenePanelResize\(\{\s*handle: sceneDrawerResizeEl/);
    expect(MAIN).toMatch(/wireScenePanelResize\(\{\s*handle: sceneInspectorResizeEl/);
    expect(MAIN).toMatch(/--scene-side-size/);
    expect(CSS).toMatch(/--scene-side-size/);
    expect(CSS).toMatch(/--scene-side-height, 40%/);
    expect(CSS).toMatch(/\.sceneInspector\s*\{[^}]*height:\s*min\(var\(--scene-side-height/s);
    // On phones the panels stack under the frame instead of covering the photo.
    expect(CSS).toMatch(/data-library-open='true'\]\[data-library-dock='bottom'\]/);
    expect(CSS).toMatch(/\.scenePreviewCol\s*\{[^}]*min-height:\s*10\.5rem/s);
    expect(CSS).toMatch(/\.sceneDrawer[\s\S]*position:\s*relative[\s\S]*height:\s*min\(var\(--scene-side-height/s);
  });

  it('insets every tab body and drops the Photo tab nested card', () => {
    expect(CSS).toMatch(/\.studio-layer \.studioTabBody\s*\{[^}]*padding:\s*0\.5rem/s);
    expect(HTML).toMatch(/id="outputSection" class="relative transition-all"/);
    expect(HTML).not.toMatch(/id="outputSection"[^>]*bg-white/);
  });

  it('lets the resize preview exceed the stage and hides the frame overlay', () => {
    expect(IMAGE_EDIT_DIALOG).toMatch(/const HANDLE_INSET = 6/);
    expect(IMAGE_EDIT_DIALOG).toMatch(/Math\.max\(0\.01, Math\.min\(target\.width \/ sourceWidth/);
    expect(IMAGE_EDIT_DIALOG).toMatch(/resizeFrame\.dataset\.clipped = String\(clipped\)/);
    expect(CSS).toMatch(/\.imageEditResizeFrame\[data-clipped='true'\] \.imageEditGrid\s*\{\s*display:\s*none/);
    expect(CSS).toMatch(/\.imageEditStage\s*\{[^}]*overflow:\s*hidden/s);
  });

  it('keeps the console prompt on the same baseline as its text', () => {
    expect(CSS).toMatch(/\.consoleLine\s*\{[^}]*align-items:\s*baseline/s);
    expect(CSS).toMatch(/\.consoleLinePrompt\s*\{[^}]*font-size:\s*0\.7rem/s);
  });

  it('offers manual and numeric crop and resize on the Photo result', () => {
    const resultPanel = HTML.slice(HTML.indexOf('id="stepResult"'), HTML.indexOf('id="panelBulk"'));
    expect(resultPanel).toMatch(/id="cropButton"[\s\S]*id="resizeButton"/);
    // The overlay is created by the inline editor module over the product stage;
    // the sidebar panel that receives the fields is part of the Photo tab.
    expect(IMAGE_EDIT_DIALOG).toContain('id="imageEditOverlay"');
    expect(HTML).toContain('id="photoToolPanel"');
    expect(HTML).toContain('id="photoRulerLeft"');
    expect(HTML).toContain('id="photoRulerBottom"');
    expect(HTML).toContain('id="photoSidebar"');
    expect(HTML).toContain('id="photoLayerBgToggle"');
    expect(HTML).toContain('id="photoLayerProductToggle"');
    for (const id of ['imageEditCropBox', 'imageEditResizeHandle', 'imageEditX', 'imageEditY',
      'imageEditW', 'imageEditH', 'imageEditWidth', 'imageEditHeight', 'imageEditScale',
      'imageEditLockAspect', 'imageEditApply']) {
      expect(HTML).not.toContain(`id="${id}"`); // built by the dialog component
    }
    expect(MAIN).toMatch(/createImageEditorDialog\(/);
    expect(MAIN).toMatch(/function applyCropEdit\(/);
    expect(MAIN).toMatch(/function applyResizeEdit\(/);
    expect(MAIN).toMatch(/cropCanvas\(source, rect\)/);
    expect(MAIN).toMatch(/resizeCanvas\(source, size\.width, size\.height\)/);
    expect(MAIN).toMatch(/lastResultAlpha = alphaBytesFromCanvas\(canvas\)/);
    expect(CSS).toMatch(/\.imageEditCropBox\s*\{/);
    expect(CSS).toMatch(/\.imageEditHandle\[data-handle='se'\]\s*\{/);
  });

  it('hides the sidebar entirely when it is collapsed', () => {
    // The collapsed sidebar used to leave a floating icon rail over the image.
    expect(CSS).toMatch(/\.settingsSidebar\[data-collapsed='true'\]\s*\{\s*display:\s*none/s);
    expect(CSS).not.toMatch(/\.settingsSidebar\[data-collapsed='true'\]\s*\{[^}]*position:\s*absolute/s);
  });

  it('disables the console toggle outside the step tab', () => {
    expect(MAIN).toMatch(/consoleToggleBtn\.disabled = !engineTab/);
    expect(MAIN).toMatch(/if \(visible && !tabHasEngineControls\(studioView\.tab\)\) return/);
  });

  it('drives the download menu from the step result or a bulk batch', () => {
    expect(MAIN).toMatch(/function updateDownloadUi\(/);
    expect(MAIN).toMatch(/studioView\.tab === 'step'[\s\S]{0,120}studioView\.hasResult/);
    expect(MAIN).toMatch(/studioView\.tab === 'bulk'[\s\S]{0,120}bulkDoneCount\(bulkState\) > 0/);
    // The old background & export block and its collapse control are gone.
    expect(HTML).not.toContain('id="exportBar"');
    expect(HTML).not.toContain('id="bottomBarCollapse"');
    expect(HTML).toContain('id="downloadMenuBtn"');
    expect(HTML).toContain('id="downloadMenu"');
    expect(MAIN).toMatch(/function toggleDownloadMenu\(/);
  });

  it('exposes tiling + edge-refinement controls in the shared sidebar', () => {
    for (const id of ['tilingSelect', 'refineToggle', 'refineStrength', 'refineEdgeSensitivity']) {
      expect(HTML).toContain(`id="${id}"`);
    }
    // Every sidebar control has an info bubble whose panel it toggles.
    expect((HTML.match(/class="infoBubble"/g) ?? []).length).toBeGreaterThanOrEqual(5);
    expect(HTML).toContain('data-info-target="tilingInfo"');
    expect(HTML).toContain('data-info-target="refineInfo"');
    expect(MAIN).toMatch(/dataset\.infoTarget/);
  });

  it('hides every explanatory hint behind its info icon', () => {
    // No hint text is visible by default: the prose lives inside a `hidden`
    // info panel, so the sidebar shows controls only until the "?" is clicked.
    for (const id of ['providerInfo', 'maskThresholdInfo', 'maskFeatherInfo', 'tilingInfo', 'refineInfo']) {
      expect(HTML).toMatch(new RegExp(`id="${id}" class="infoPanel" hidden`));
    }
    // The old always-visible hint lines are gone.
    expect(HTML).not.toContain('>Higher values trim translucent halo noise.<');
    expect(HTML).not.toContain('>Softens edge transitions for fur and glass.<');
    expect(HTML).not.toMatch(/class="hint block text-\[11px\] text-slate-400 mt-1" id="tilingHint">/);
  });

  it('shows the tiling recommendation in the info panel, never a toast', () => {
    // The recommendation is stored and rendered into the tiling info panel.
    expect(MAIN).toMatch(/tilingAdvice = rec\.recommended/);
    expect(MAIN).toMatch(/tilingAdviceEl\.hidden = !tilingAdvice/);
    // It is fed the measured soft-edge share, which is what gates it.
    expect(MAIN).toMatch(/maybeRecommendTiling\(transitionBandFraction\(/);
    // The old toast offer (with an action button) is gone.
    expect(MAIN).not.toMatch(/title: 'Sharpen fine edges with tiled inference\?'/);
    expect(MAIN).not.toMatch(/tilingOfferedFor/);
    expect(HTML).toContain('id="tilingApply"');
    expect(MAIN).toMatch(/tilingApplyBtn\?\.addEventListener\('click'/);
  });

  it('routes a tiled run through the stitcher and the shared composite path', () => {
    // A result whose run id belongs to a tiled run must not go through the
    // single-image path.
    expect(MAIN).toMatch(/tiledRuns\.get\(msg\.runId\)/);
    expect(MAIN).toMatch(/handleTiledResultReady\(/);
    // The stitched mask is handed to the same Stage-1 → refine → composite path.
    const tiled = MAIN.slice(
      MAIN.indexOf('function handleTiledResultReady('),
      MAIN.indexOf('async function runTiledInference('),
    );
    expect(tiled).toMatch(/stitcher\.result\(\)/);
    expect(tiled).toMatch(/compositeAndRefine\(/);
  });

  it('re-posts the failed TILE, not the whole image, on a fresh worker', () => {
    const restart = MAIN.slice(
      MAIN.indexOf('async function restartOnFreshWorker('),
      MAIN.indexOf('function finishedRun('),
    );
    expect(restart).toMatch(/tiled\.state\.tiles\[tiled\.tileIndex\]/);
  });

  it('falls back to a single pass below the tiling minimum long side', () => {
    expect(MAIN).toMatch(/tileGrid > 1 && longSide >= TILING_MIN_LONG_SIDE/);
  });

  it('refines the recovered mask, not the raw mask, when flood recovery fires', () => {
    // Stage 1 may replace a flooded model mask with a border-flood recovery. The
    // refinement stage (Stages 2-4) rebuilds the final alpha, so it must receive
    // the recovered mask — feeding it the raw `croppedFloat` silently discards
    // the recovery and the exported cut-out keeps the background attached
    // (the large-04 regression).
    const refine = MAIN.slice(
      MAIN.indexOf('function compositeAndRefine('),
      MAIN.indexOf('async function refineAndFinalize('),
    );
    // ...with the island-cleanup bar the engine controls selected, so the
    // recovery despeckle matches the Stage-4 variant.
    expect(refine).toMatch(
      /recoverForegroundMask\(image, fullResMask, \{\s*minIslandFraction: islandFraction\(refineConfig\.cleanup\.islandCleanup\),?\s*\}\)/,
    );
    // The refine input branches on `recovered`: the recovered full-resolution
    // mask, or the letterbox-cropped raw float mask.
    expect(refine).toMatch(/recovered\s*\?\s*\{ mask: bytesToAlpha\(recoveredMask\)/);
    expect(refine).toMatch(/mask: croppedFloat, width: rect\.width, height: rect\.height/);
    // The refine call passes the chosen mask together with its own dimensions.
    expect(refine).toMatch(/refineAndFinalize\(jobId, image, refineInput\.mask, refineInput\.width, refineInput\.height/);
    // ...and flags whether this was a recovery, so the despeckle below runs only
    // on recovered masks and never alters a model mask.
    expect(refine).toMatch(/postprocessStart, recovered\)/);
  });

  it('re-despeckles after refinement, because refinement re-grows the islands', () => {
    // The recovery despeckles the flood-fill output, but Stages 2-4 rebuild the
    // alpha from the soft mask and re-grow small islands, so the speckle returns
    // (large-04: 78 components, ordinary-product-08: 267). The final alpha must
    // be despeckled again, gated on the recovery flag.
    const refine = MAIN.slice(MAIN.indexOf('async function refineAndFinalize('));
    expect(refine).toMatch(/if \(despeckleAfterRefine\) \{/);
    expect(refine).toMatch(
      /refinedMask = despeckleRecoveredMask\(\s*refinedMask,\s*image\.width,\s*image\.height,\s*islandFraction\(refineConfig\.cleanup\.islandCleanup\),\s*\)/,
    );
    // The despeckle must land before the composite that paints the result.
    expect(refine.indexOf('despeckleRecoveredMask(refinedMask')).toBeLessThan(
      refine.indexOf('composeResult(image, refinedMask)'),
    );
  });
});

describe('studio UI refinements', () => {
  it('floats the info panels so opening one never reflows the sidebar', () => {
    expect(CSS).toMatch(/\.infoPanel\s*\{[^}]*position:\s*fixed/s);
    expect(MAIN).toMatch(/function positionInfoPanel\(/);
    expect(MAIN).toMatch(/positionInfoPanel\(target, bubble\)/);
    expect(MAIN).toMatch(/window\.addEventListener\('resize', repositionOpenInfoPanel\)/);
  });

  it('shows only the format name for PNG/JPG/WebP', () => {
    // No description is rendered next to the format name.
    expect(MAIN).not.toMatch(/— \$\{available \? format\.description/);
    expect(MAIN).not.toMatch(/Download \$\{info\.label\} \(\$\{info\.description\}\)/);
    expect(MAIN).toMatch(/downloadImageLabelEl\.textContent = `Download \$\{info\.label\}`/);
  });

  it('folds colour and alpha into one colour button that opens the modern picker', () => {
    // One button whose swatch carries the current colour. The old colour input,
    // hex field, spectrum map and transparent toggle are gone.
    expect(HTML).toMatch(/id="bgColorButton"[\s\S]{0,500}?id="bgColorSwatch"/);
    expect(HTML).not.toContain('id="bgColorPicker"');
    expect(HTML).not.toContain('id="bgTransparentBtn"');
    expect(HTML).not.toContain('id="bgHexAlphaInput"');
    expect(HTML).not.toContain('id="bgSpectrumMap"');
    // One shared popover with a saturation/value area, hue and alpha sliders, a
    // hex field and a transparent option.
    expect(HTML).toContain('id="colorPickerPopover"');
    for (const part of ['area', 'hue', 'alpha', 'hex', 'transparent']) {
      expect(HTML).toContain(`data-picker="${part}"`);
    }
    expect(CSS).toMatch(/\.colorPickerArea\s*\{/);
    expect(CSS).toMatch(/\.colorPickerHue\s*\{/);
    expect(CSS).toMatch(/\.colorButtonSwatch::after\s*\{[^}]*background:\s*var\(--swatch/s);
    expect(MAIN).toMatch(/createColorPicker\(document\.getElementById\('colorPickerPopover'\)/);
    expect(MAIN).toMatch(/colorPicker\.toggle\(bgColorButton, background/);
    expect(MAIN).toMatch(/colorPicker\.toggle\(bulkBgButton, bulkBackground/);
  });

  it('adds the before/after slider to the Result editor', () => {
    expect(MAIN).toMatch(/figure\.className = 'compare resultCompare'/);
    expect(MAIN).toMatch(/compareImg compareAfter/);
    expect(MAIN).toMatch(/compareImg compareBefore/);
    expect(CSS).toMatch(/\.resultCompare \.compareBefore\s*\{[^}]*clip-path/s);
    // Reuses the shared compare wiring rather than duplicating drag logic.
    expect(MAIN).toMatch(/initCompareSliders\(outputBox\)/);
  });

  it('keeps the Result slider hidden until the compare button is pressed', () => {
    expect(HTML).toContain('id="resultCompareToggle"');
    expect(HTML).toMatch(/id="resultCompareToggle"[\s\S]*?hidden/);
    expect(MAIN).toMatch(/let resultCompareOn = false/);
    expect(MAIN).toMatch(/resultCompareToggleBtn\?\.addEventListener\('click', \(\) => setResultCompare\(!resultCompareOn\)\)/);
    expect(CSS).toMatch(/\.resultCompare\[data-compare-on='false'\] \.compareRange\s*\{[^}]*display:\s*none/s);
  });

  it('starts with the console and the engine controls hidden', () => {
    expect(HTML).toMatch(/class="studioGrid" data-console="hidden"/);
    expect(HTML).toMatch(/id="settingsSidebar"[^>]*data-collapsed="true"/);
    expect(MAIN).toMatch(/setSidebarCollapsed\(true\);\s*setConsoleVisible\(false\);/);
  });

  it('exposes the island cleanup variant in the engine controls', () => {
    expect(HTML).toContain('id="islandCleanupSelect"');
    expect(HTML).toMatch(/<option value="fine">/);
    expect(HTML).toMatch(/<option value="strict">/);
    expect(MAIN).toMatch(/refineConfig\.cleanup\.islandCleanup = islandCleanupSelect\.value/);
    // A variant change invalidates the on-screen cut-out like any other knob.
    expect(MAIN).toMatch(/refineConfig\.cleanup\.islandCleanup,\s*\]\s*\.join\('\|'\)/);
  });

  it('marks the engine controls as experimental', () => {
    expect(HTML).toMatch(/class="sidebarBadge"[^>]*>Experimental</);
    expect(CSS).toMatch(/\.sidebarBadge\s*\{/);
  });

  it('offers a reset-to-defaults control for every engine option', () => {
    expect(HTML).toContain('id="resetEngineBtn"');
    expect(MAIN).toMatch(/function resetEngineOptions\(/);
    expect(MAIN).toMatch(/maskAdjust = \{ \.\.\.DEFAULT_MASK_ADJUST \}/);
    expect(MAIN).toMatch(/tileGrid = 1/);
    expect(MAIN).toMatch(/Object\.assign\(refineConfig, resolveRefinementConfig\(\)\)/);
  });

  it('puts choose-image, colour and download in the result action row', () => {
    const resultPanel = HTML.slice(HTML.indexOf('id="stepResult"'), HTML.indexOf('id="panelBulk"'));
    expect(resultPanel).toMatch(
      /class="resultActions"[\s\S]*id="newPhotoBtn"[\s\S]*id="bgColorButton"[\s\S]*id="downloadMenuBtn"/,
    );
    // The choose-image control is icon-only, with no visible label.
    expect(resultPanel).not.toContain('Choose another photo</button>');
    expect(resultPanel).not.toContain('id="exportBar"');
    // The Bulk tab keeps its own trigger for the same shared download menu.
    expect(HTML).toMatch(/id="panelBulk"[\s\S]*id="bulkDownloadBtn"/);
    expect(HTML).toMatch(/id="downloadMenu"[\s\S]*id="exportFormatSelect"[\s\S]*id="downloadImage"/);
    expect(HTML).not.toContain('id="formatOptions"');
  });

  it('opens the download menu with an image type select and a download action', () => {
    expect(HTML).toMatch(/id="downloadMenuBtn"[\s\S]*?aria-controls="downloadMenu"/);
    expect(MAIN).toMatch(/function openDownloadMenu\(/);
    expect(MAIN).toMatch(/function closeDownloadMenu\(/);
    expect(MAIN).toMatch(/downloadMenuBtn\?\.addEventListener\('click'/);
    expect(MAIN).toMatch(/formatSelectEl\.addEventListener\('change'/);
    expect(CSS).toMatch(/\.downloadMenu\s*\{[^}]*position:\s*fixed/s);
  });

  it('offers a Bulk tab for up to five photos', () => {
    expect(HTML).toContain('id="panelBulk"');
    expect(HTML).toContain('id="bulkPick"');
    expect(HTML).toContain('id="bulkGrid"');
    expect(MAIN).toMatch(/BULK_LIMIT/);
    expect(MAIN).toMatch(/function addBulkFiles\(/);
    expect(MAIN).toMatch(/function processBulkBatch\(/);
    // Adding photos starts the batch; there is no separate "process all" step.
    expect(HTML).not.toContain('id="bulkProcess"');
    expect(MAIN).toMatch(
      /if \(bulkState\.items\.some\(\(item\) => item\.status === 'queued'\)\) void processBulkBatch\(\)/,
    );
    // Batch output is downloadable in the chosen format on the chosen background,
    // bundled into one ZIP archive.
    expect(HTML).toContain('id="bulkDownloadAll"');
    expect(MAIN).toMatch(/function downloadAllBulk\(/);
    expect(MAIN).toMatch(/canvasToDataUrl\(canvas, exportFormat, item\.background \?\? background\)/);
    expect(MAIN).toMatch(/createZipBlob\(entries\)/);
    expect(MAIN).toMatch(/dataUrlToBytes\(dataUrl\)/);
    expect(MAIN).toMatch(/link\.download = `background-removed-\$\{entries\.length\}-photos\.zip`/);
  });

  it('opens a clicked bulk image in the Photo tab instead of selecting it', () => {
    expect(MAIN).toMatch(/async function openBulkItemInStep\(/);
    expect(MAIN).toMatch(/const open = \(\): void => void openBulkItemInStep\(item\.id\)/);
    expect(MAIN).toMatch(/setStudioTab\('step', true\)/);
    expect(MAIN).not.toMatch(/await loadImageFromFile\(file, librarySavingEnabled\)/);
  });

  it('dims disabled top-bar buttons and keeps the bulk counter subtle', () => {
    expect(CSS).toMatch(/\.studioBarBtn:disabled\s*\{[^}]*opacity:\s*0\.32/s);
    expect(CSS).toMatch(/\.studioBarBtn:disabled\s*\{[^}]*cursor:\s*not-allowed/s);
    expect(CSS).toMatch(/\.bulkCount\s*\{[^}]*color:\s*var\(--color-slate-400\)/s);
    expect(CSS).toMatch(/\.bulkCount\s*\{[^}]*opacity:\s*0\.55/s);
    expect(CSS).toMatch(/\[data-theme='dark'\] \.bulkCount\s*\{[^}]*opacity:\s*0\.5/s);
  });

  it('gives the editor the full width on mobile and keeps it scrollable', () => {
    expect(CSS).toMatch(/@media \(max-width: 767px\)\s*\{[\s\S]*?\.studioWorkspace\s*\{\s*flex-direction: column/s);
    expect(CSS).toMatch(/\.studioTabBody\s*\{[^}]*overflow-y: auto/s);
    // The console and engine sidebar start hidden on every screen, not just mobile.
    expect(MAIN).toMatch(/setSidebarCollapsed\(true\)/);
    expect(MAIN).toMatch(/setConsoleVisible\(false\)/);
  });

  it('keeps an alpha-capable format from inheriting an opaque background', () => {
    // PNG/WebP exist to carry transparency, so selecting one is a request for a
    // transparent cut-out. A solid colour would paint over the alpha and the
    // file would be opaque even though the format supports alpha (the reported
    // "PNG and WebP don't take alpha" result). A see-through colour already
    // carries alpha, so it is kept.
    expect(MAIN).toMatch(/function dropOpaqueBackgroundForAlpha\(/);
    expect(MAIN).toMatch(/exportFormatInfo\(format\)\.supportsAlpha/);
    expect(MAIN).toMatch(/background\.kind !== 'color' \|\| background\.alpha < 100/);
    // The format select is the explicit choice, so it applies the rule.
    expect(MAIN).toMatch(/chooseExportFormat\(formatSelectEl\.value\)/);
    // A reload restores the same rule: a persisted PNG/WebP format must not sit
    // on a persisted opaque colour and silently export an opaque file.
    expect(MAIN).toMatch(/dropOpaqueBackgroundForAlpha\(exportFormat\)/);
  });

  it('keeps the bulk background in one colour button instead of a picker row', () => {
    expect(HTML).toContain('id="bulkBgButton"');
    expect(HTML).toContain('id="bulkBgSwatch"');
    expect(HTML).not.toContain('id="bulkBgColor"');
    expect(HTML).not.toContain('id="bulkBgAlpha"');
    expect(HTML).not.toContain('id="bulkBgTransparent"');
    expect(MAIN).toMatch(/let bulkBackground: BackgroundChoice/);
    // Choosing a colour paints the checked images straight away; the button is
    // disabled until at least one image is selected, so no apply step is needed.
    expect(HTML).not.toContain('id="bulkBgApply"');
    expect(MAIN).toMatch(
      /bulkBgButton\?\.addEventListener\('click', \(\) => \{\s*colorPicker\.toggle\(bulkBgButton, bulkBackground, \(choice\) => \{[\s\S]*?applyBulkBackground\(choice\)/,
    );
    expect(MAIN).toMatch(/bulkBgButton\.disabled = checked === 0/);
  });

  it('puts the bulk icon toolbar in the title slot and a figure in the empty state', () => {
    const head = HTML.slice(HTML.indexOf('class="bulkHead"'), HTML.indexOf('id="bulkStatus"'));
    expect(head).toContain('class="bulkToolbar"');
    expect(head).not.toContain('bulkTitle');
    expect(HTML).not.toContain('class="bulkTitle"');
    // Select-all and the selected/total counter sit on the left; add, colour and
    // delete group on the right.
    expect(head).toMatch(
      /class="bulkToolbar"[\s\S]*id="bulkSelectAll"[\s\S]*id="bulkSelectionCount"[\s\S]*<\/div>[\s\S]*class="bulkActions"[\s\S]*id="bulkPick"[\s\S]*id="bulkBgButton"[\s\S]*id="bulkDeleteSelected"/,
    );
    // The old active/limit counter next to the add icon is gone.
    expect(head).not.toContain('id="bulkCount"');
    expect(head).not.toMatch(/>0 \/ 5</);
    expect(head).toContain('0 / 0');
    expect(MAIN).toMatch(/bulkSelectionCountEl\.textContent = `\$\{checked\} \/ \$\{total\}`/);
    // The old paragraph placeholder is replaced by a 5 × 5 slot grid; the first
    // slot is the add-images button and carries a multi-plus glyph.
    const empty = HTML.slice(HTML.indexOf('id="bulkEmpty"'), HTML.indexOf('id="panelScene"'));
    expect(empty).toContain('class="emptyState"');
    expect(empty).toContain('class="bulkSlotGrid"');
    expect(empty).toContain('id="bulkEmptyPick"');
    expect(empty).toContain('class="bulkSlot bulkSlot--add"');
    expect(empty).toContain('class="bulkSlotGlyph"');
    // 25 slots in total (the add button + 24 decorative cells).
    expect((empty.match(/class="bulkSlot"/g) ?? []).length).toBe(24);
    expect(empty).not.toContain('emptyStateText');
    expect(empty).not.toContain('Add 5 by 5 images');
    // The toolbar add icon is the multi-plus glyph too.
    expect(head).not.toMatch(/<path d="M12 5v14M5 12h14" \/>/);
    expect(head).toMatch(/<path d="M17\.75 13\.4v7M14\.25 16\.9h7" \/>/);
    // The explanatory paragraph placeholder is gone; only the image placeholder remains.
    expect(HTML).not.toContain('bulkDefaultsHint');
    expect(HTML).not.toMatch(/Bulk always runs with the default engine settings/);
    expect(MAIN).toMatch(/bulkEmptyPickBtn\?\.addEventListener\('click', pickBulkFiles\)/);
  });

});

describe('floating notifications', () => {
  it('pins the notification host to the viewport top-right, above the flow', () => {
    expect(CSS).toMatch(/\.toastHost\s*\{[^}]*position:\s*fixed/s);
    expect(CSS).toMatch(/\.toastHost\s*\{[^}]*top:/s);
    expect(CSS).toMatch(/\.toastHost\s*\{[^}]*right:/s);
    // Long copy wraps inside the card instead of widening it off-screen.
    expect(CSS).toMatch(/\.toast\s*\{[^}]*overflow-wrap:\s*anywhere/s);
    // The overlay must not swallow clicks on the header/editor underneath.
    expect(CSS).toMatch(/\.toast\s*\{[^}]*pointer-events:\s*none/s);
    expect(CSS).toMatch(/\.toast \.toastClose\s*\{[^}]*pointer-events:\s*auto/s);
  });

  it('styles every notification kind, including success', () => {
    for (const kind of ['info', 'success', 'warn', 'error']) {
      expect(CSS).toMatch(new RegExp(`\\.toast\\.${kind}\\s*\\{`));
    }
    expect(MAIN).toMatch(/type ToastKind = 'info' \| 'warn' \| 'error' \| 'success'/);
  });

  it('shows the download prompt as a fixed top-right overlay, not an inline banner', () => {
    expect(CSS).toMatch(/\.netWarn\s*\{[^}]*position:\s*fixed/s);
    expect(CSS).toMatch(/\.netWarn\s*\{[^}]*top:/s);
    expect(CSS).toMatch(/\.netWarn\s*\{[^}]*right:/s);
    expect(CSS).toMatch(/\.netWarn\s*\{[^}]*overflow-wrap:\s*anywhere/s);
    expect(CSS).toMatch(/\.netWarn\s*\{[^}]*pointer-events:\s*none/s);
    expect(CSS).toMatch(/\.netWarn button\s*\{[^}]*pointer-events:\s*auto/s);
    expect(CSS).not.toMatch(/\.netWarn\s*\{[^}]*margin-bottom:\s*0\.75rem/s);
  });

  it('stacks the error recovery panel in the fixed notification host', () => {
    // The download-failure panel used to sit in the studio flow and push the
    // content down; it now shares the top-right notification stack.
    expect(HTML.indexOf('id="recovery"')).toBeGreaterThan(HTML.indexOf('id="toastHost"'));
    expect(HTML.indexOf('id="recovery"')).toBeLessThan(HTML.indexOf('id="studioWorkspace"'));
    expect(CSS).toMatch(/\.recovery\s*\{[^}]*pointer-events:\s*none/s);
    expect(CSS).toMatch(/\.recovery \.actions\s*\{[^}]*pointer-events:\s*auto/s);
    expect(CSS).toMatch(/\.recovery\s*\{[^}]*overflow-wrap:\s*anywhere/s);
    // A boot failure must not cover the landing header's Studio button.
    expect(CSS).toMatch(/body:not\(\.studio-open\) \.recovery:not\(\[hidden\]\)\s*\{[^}]*display:\s*none/s);
  });

  it('waits for the user before a run downloads the model over mobile data', () => {
    // The old path confirmed on the user's behalf when a photo was selected.
    expect(MAIN).not.toMatch(/A model download that was paused at the metered-connection prompt resumes/);
    expect(MAIN).toMatch(/const canDownload = await ensureModelLoaded\(\)/);
    expect(MAIN).toMatch(/function ensureModelLoaded\(/);
    expect(MAIN).toMatch(/const confirmed = await requestDownloadConfirmation\(\)/);
    expect(MAIN).toMatch(/function requestDownloadConfirmation\(\): Promise<boolean>/);
    // A dismissed prompt cancels the run instead of leaving it waiting forever.
    expect(MAIN).toMatch(/if \(!canDownload\)\s*\{/);
  });
});

describe('result toolbar, compare, and quality report', () => {
  it('puts compare and retouch beside choose-another-photo, without a Compare label', () => {
    expect(HTML).toMatch(
      /class="resultActions"[\s\S]*?id="newPhotoBtn"[\s\S]*?id="resultCompareToggle"[\s\S]*?id="resultEditToggle"/,
    );
    expect(HTML).not.toMatch(/<span>Compare<\/span>/);
    // The old floating corner buttons are gone.
    expect(CSS).not.toMatch(/\.resultCompareToggle\s*\{[^}]*position:\s*absolute/s);
    expect(CSS).not.toMatch(/\.resultEditToggle\s*\{[^}]*position:\s*absolute/s);
  });

  it('drops the horizontal slider in the result editor', () => {
    expect(CSS).toMatch(/\.resultCompare \.compareRange\s*\{[^}]*clip-path:\s*inset\(50%\)/s);
  });

  it('strengthens the divider and fades the grip when the pointer leaves', () => {
    expect(CSS).toMatch(/\.resultCompare \.compareGrip\s*\{[^}]*opacity:\s*0/s);
    expect(CSS).toMatch(/\.resultCompare\[data-hover='true'\] \.compareGrip\s*\{[^}]*opacity:\s*1/s);
    expect(CSS).toMatch(/\.resultCompare\[data-hover='true'\] \.compareDivider\s*\{[^}]*opacity:\s*0\.72/s);
    expect(readFileSync(resolve(ROOT, 'src/features/compare-slider.ts'), 'utf8')).toMatch(
      /pointerleave[\s\S]*?dataset\.hover = 'false'/,
    );
  });

  it('fades the Photo view when a bulk image is opened', () => {
    expect(MAIN).toMatch(/function replayStepFade\(/);
    expect(MAIN).toMatch(/await loadImageFromFile\(file, librarySavingEnabled, false\);\s*replayStepFade\(\)/);
    expect(CSS).toMatch(/\.stepView\.stepFadeIn\s*\{[^}]*animation:\s*stepMediaFadeIn/s);
  });

  it('waits for the play button when a Library or Bulk photo opens', () => {
    expect(MAIN).toMatch(/autoProcess = true/);
    expect(MAIN).toMatch(/await loadImageFromFile\(file, false, false\)/);
    expect(MAIN).toMatch(/function startProcessing\(/);
    expect(MAIN).toMatch(/inputProcessBtn\?\.addEventListener\('click'/);
    expect(MAIN).toMatch(/processBtn\?\.addEventListener\('click'/);
  });

  it('offers an open-in menu from Library and Bulk cards', () => {
    expect(MAIN).toMatch(/function createCardEditButton\(/);
    expect(MAIN).toMatch(/showOpenInMenu\(/);
    expect(MAIN).toMatch(/openInSceneBtn\?\.addEventListener\('click'/);
  });

  it('refreshes the Scene product after an edit', () => {
    expect(MAIN).toMatch(/scenePanel\.refreshProduct\(true\)/);
    expect(SCENE_PANEL).toMatch(/refreshProduct\(force = false\)/);
  });

  it('fades every appearing button and respects reduced motion', () => {
    expect(CSS).toMatch(/button\s*\{\s*animation:\s*buttonFadeIn/s);
    expect(CSS).toMatch(/prefers-reduced-motion[\s\S]*?button,[\s\S]*?animation:\s*none/s);
  });

  it('shows the runtime chip the provider the user just picked', () => {
    // Both the manual selector and Reset must clear the old reported provider.
    expect(MAIN).toMatch(/selectedProvider = providerToggle\.value;[\s\S]*?actualProvider = 'none';/);
    expect(MAIN).toMatch(/selectedProvider = defaultProvider;[\s\S]*?actualProvider = 'none';/);
  });

  it('keeps the report trigger in the Console heading and opens it as a modal', () => {
    expect(HTML).toMatch(/id="privacyToggle"[\s\S]*?id="reportProblemBtn"/);
    expect(HTML).toMatch(/id="qualityReportModal"[^>]*role="dialog"[^>]*aria-modal="true"/);
    expect(HTML).not.toMatch(/class="qualityReport"/);
    expect(CSS).toMatch(/\.reportModal\s*\{[^}]*position:\s*fixed/s);
    expect(CSS).toMatch(/\.qualityReportForm\s*\{[^}]*overflow-y:\s*auto/s);
  });
});
