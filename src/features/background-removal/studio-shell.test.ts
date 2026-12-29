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
const AI_CSS = readFileSync(resolve(ROOT, 'src/studio-ai.css'), 'utf8');
const SCENE_PANEL = readFileSync(resolve(ROOT, 'src/features/scenes/scene-panel.ts'), 'utf8');
const IMAGE_EDIT_DIALOG = readFileSync(
  resolve(ROOT, 'src/features/background-removal/image-editor-dialog.ts'),
  'utf8',
);
const TEXT_TOOL = readFileSync(
  resolve(ROOT, 'src/features/background-removal/text-tool.ts'),
  'utf8',
);
const AUTOMATION_PANEL = readFileSync(
  resolve(ROOT, 'src/features/automation/automation-panel.ts'),
  'utf8',
);

describe('studio shell wiring (main.ts + index.html)', () => {
  it('registers a tab button and panel for every tab in STUDIO_TABS (Photo, Library, Automation)', () => {
    // The maps must cover the full 3-tab set, and Bulk/Scene/Social tabs are gone.
    for (const id of ['tabStep', 'tabLibrary', 'tabAutomation']) {
      expect(HTML).toContain(`id="${id}"`);
    }
    for (const id of ['panelStep', 'panelLibrary', 'panelAutomation']) {
      expect(HTML).toContain(`id="${id}"`);
    }
    for (const removed of ['tabBulk', 'tabScene', 'tabSocial', 'panelBulk', 'panelScene', 'panelSocial', 'openInMenu']) {
      expect(HTML).not.toContain(`id="${removed}"`);
    }
    expect(MAIN).toMatch(/step:\s*document\.getElementById\('tabStep'\)/);
    expect(MAIN).toMatch(/library:\s*document\.getElementById\('tabLibrary'\)/);
    expect(MAIN).toMatch(/automation:\s*document\.getElementById\('tabAutomation'\)/);
  });

  it('keeps one step tab whose title is always Photo', () => {
    expect(HTML).not.toContain('id="tabInput"');
    expect(HTML).not.toContain('id="tabProcessing"');
    expect(HTML).not.toContain('id="tabResult"');
    expect(HTML).not.toContain('id="tabCompare"');
    expect(HTML).not.toContain('id="panelCompare"');
    expect(MAIN).toMatch(/stepLabel\.textContent = stepTitle\(studioView\)/);
    expect(MAIN).toMatch(/stepInputEl\.hidden = phase !== 'input'/);
    expect(MAIN).toMatch(/stepProcessingEl\.hidden = phase !== 'processing'/);
    expect(MAIN).toMatch(/stepResultEl\.hidden = phase !== 'result'/);
    // Choosing another photo lives in the Photo tab's kebab menu, not the tool row.
    expect(HTML).not.toContain('id="newPhotoBtn"');
    expect(HTML).toMatch(/id="photoMenuBtn"[\s\S]*?id="photoMenuNew"[\s\S]*?New image/);
    expect(MAIN).toMatch(/photoMenuNewEl\?\.addEventListener\('click', \(\) => \{[\s\S]*?chooseFile\(\)/);
    const photoMenu = HTML.slice(
      HTML.indexOf('id="photoMenu"'),
      HTML.indexOf('id="libraryMenuWrap"'),
    );
    // A separator divides New image from the two display switches.
    expect(photoMenu).toMatch(
      /id="photoMenuNew"[\s\S]*?libraryMenuDivider[\s\S]*?id="photoEditorModeToggle"/,
    );
    expect(photoMenu.match(/class="saveSwitchTrack"/g)?.length).toBe(2);
  });

  it('lists the free model and downloadable VIP packs in one picker', () => {
    const field = HTML.slice(
      HTML.indexOf('id="vipModelsField"'),
      HTML.indexOf('id="computeModeField"'),
    );
    expect(field).toMatch(/<label for="vipModelSelect"[^>]*>Model<\/label>/);
    expect(field).toMatch(/id="vipModelSelect"[^>]*aria-describedby="vipModelsPlan"/);
    expect(field).not.toMatch(/id="vipModelSelect"[^>]*disabled/);
    expect(MAIN).toMatch(/function renderModelPicker\(\): void/);
    expect(MAIN).toMatch(
      /Free · \$\{freeModel\.label\} · \$\{formatVipBytes\(freeModel\.size\)\}/,
    );
    expect(MAIN).toMatch(/♛ \$\{model\.label\}/);
    expect(MAIN).not.toMatch(/option\.disabled = true/);
    expect(MAIN).toMatch(/select\.value = selectedModel\?\.id/);
    expect(MAIN).toMatch(
      /\[\.\.\.VIP_MODELS\]\.sort\(\(a, b\) => a\.weightsBytes - b\.weightsBytes\)/,
    );
    expect(MAIN).toMatch(/option\.dataset\.sizeBytes = String\(model\.weightsBytes\)/);
    // Selecting an uncached pack opens the confirmation before downloading.
    expect(MAIN).toMatch(/showVipDownloadDialog\(plan\)/);
    expect(HTML).toMatch(/id="vipDownloadDialog"/);
    expect(HTML).toMatch(/id="vipDownloadConfirm"/);
  });

  it('starts a cached model in the prepare band instead of a fake download', () => {
    expect(MAIN).toMatch(/let modelCachedOnDevice = false/);
    expect(MAIN).toMatch(/msg\.stage === 'cache-check'[\s\S]*?refreshProcPercent\(\);/);
    expect(MAIN).toMatch(/initialProcPhase\(\{\s*modelReady,\s*modelError: Boolean\(modelError\),\s*modelCached: modelCachedOnDevice,/);
    expect(MAIN).toMatch(/modelCachedOnDevice = await isUrlCached/);
    expect(MAIN).toMatch(/if \(msg\.stage === 'downloading'\) \{\s*modelCachedOnDevice = false;/);
  });

  it('shows the console and engine sidebar only on the Photo tab', () => {
    expect(MAIN).toMatch(/const engineTab = tabHasEngineControls\(studioView\.tab\)/);
    expect(MAIN).toMatch(/studioEl\.dataset\.engineTab = String\(engineTab\)/);
    expect(MAIN).toMatch(/consoleToggleBtn\.disabled = !engineTab/);
    expect(MAIN).toMatch(/sidebarToggleBtn\.disabled = !engineTab/);
    expect(MAIN).not.toMatch(/if \(!engineTab\) \{\s*setSidebarCollapsed\(true\);/);
    expect(MAIN).not.toMatch(/sidebarToggleBtn\.hidden = false/);
  });

  it('merges Photo, Scene, Shadow, Photography Effects, and Export inside the unified Photo tab', () => {
    const stepPanel = HTML.slice(
      HTML.indexOf('id="panelStep"'),
      HTML.indexOf('id="panelLibrary"'),
    );
    // Composite stage lives inside #outputBox alongside the compare view.
    expect(stepPanel).toMatch(/id="outputBox"[\s\S]*id="sceneStage"[\s\S]*id="sceneCanvas"/);
    expect(MAIN).toMatch(/function syncUnifiedStage\(/);
    expect(MAIN).toMatch(/scenePanel\.isCompositeActive\(\)/);
    expect(CSS).toMatch(/\.sceneLoading,\s*\.sceneEmpty\s*\{\s*pointer-events:\s*none/s);

    // Collapsible accordions inside #photoSidebarBody: Layers, Scene, Shadow, Effects, Export.
    for (const accId of [
      'sidebarLayersAcc',
      'sidebarSceneAcc',
      'sidebarShadowAcc',
      'sidebarEffectsAcc',
      'sidebarExportAcc',
    ]) {
      expect(stepPanel).toContain(`id="${accId}"`);
    }
    expect(stepPanel).toContain('<details id="sidebarLayersAcc" class="studioToolAcc" open>');
    expect(stepPanel).toContain('<details id="sidebarSceneAcc" class="studioToolAcc">');
    expect(stepPanel).toContain('<details id="sidebarShadowAcc" class="studioToolAcc">');
    expect(stepPanel).toContain('<details id="sidebarEffectsAcc" class="studioToolAcc">');
    expect(stepPanel).toContain('<details id="sidebarExportAcc" class="studioToolAcc">');

    // Scene, Shadow, and Photography Effects appear as layers and start disabled.
    for (const layerId of [
      'layerEffectsToggle',
      'photoLayerProductToggle',
      'layerShadowToggle',
      'layerSceneToggle',
      'photoLayerBgToggle',
      'photoLayerTextToggle',
    ]) {
      expect(stepPanel).toContain(`id="${layerId}"`);
    }
    // Disabled layers are omitted from the list; the text row appears only
    // once text exists, and the eye is the separate show/hide control.
    expect(stepPanel).toMatch(/data-layer="text"[^>]*hidden/);
    expect(stepPanel).toMatch(/data-layer="effects"[^>]*hidden/);
    expect(stepPanel).toMatch(/data-layer="shadow"[^>]*hidden/);
    expect(stepPanel).toMatch(/data-layer="scene"[^>]*hidden/);
    expect(stepPanel).toContain('id="sidebarLayersState" class="studioToolState">2 / 2</span>');
    expect(MAIN).toContain("photoLayerTextToggleBtn");
    expect(MAIN).toMatch(/enabled:\s*textOverlays\.length > 0/);
    expect(MAIN).toMatch(/photoTextVisible/);
    expect(stepPanel).toMatch(/id="layerEffectsToggle"[\s\S]*?aria-pressed="false"/);
    expect(stepPanel).toMatch(/id="layerShadowToggle"[\s\S]*?aria-pressed="false"/);
    expect(stepPanel).toMatch(/id="layerSceneToggle"[\s\S]*?aria-pressed="false"/);
    expect(SCENE_PANEL).toMatch(/let sceneEnabled = false/);
    expect(SCENE_PANEL).toMatch(/enabled:\s*false/);

    // Export renders Custom dimensions first, then Platform dimensions.
    const socialPanel = readFileSync(resolve(ROOT, 'src/features/social/social-panel.ts'), 'utf8');
    expect(socialPanel).toContain('1. Custom dimensions');
    expect(socialPanel).toContain('2. Platform dimensions');
    expect(socialPanel.indexOf('1. Custom dimensions')).toBeLessThan(
      socialPanel.indexOf('2. Platform dimensions'),
    );
    expect(socialPanel).toContain('id="exportCustomWidth"');
    expect(socialPanel).toContain('id="exportCustomHeight"');
    expect(socialPanel).toContain('id="exportCustomLock"');
    expect(socialPanel).toContain('id="exportCustomBtn"');
    // Custom and platform exports stay active together, and the platform
    // source follows the canvas instead of a Photo/Scene switch.
    expect(socialPanel).not.toContain('id="exportCustomEnable"');
    expect(socialPanel).not.toContain('Enable custom');
    expect(socialPanel).not.toContain('id="socialSourceSwitch"');
    expect(socialPanel).toContain('always use what the canvas shows');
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

  it('renders the console chevron as a quiet grey mark on a tighter row', () => {
    expect(CSS).toMatch(/\.consoleLinePrompt\s*\{[^}]*font-weight:\s*400/s);
    expect(CSS).toMatch(/\.consoleLinePrompt\s*\{[^}]*color:\s*var\(--color-slate-500\)/s);
    expect(CSS).toMatch(/\.consoleOutput\s*\{[^}]*line-height:\s*1\.37/s);
  });

  it('offers manual and numeric crop and resize on the Photo result', () => {
    const resultPanel = HTML.slice(HTML.indexOf('id="stepResultHead"'), HTML.indexOf('id="panelLibrary"'));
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
    expect(MAIN).toMatch(/lastResultAlpha = mask \? new Uint8ClampedArray\(mask\) : alphaBytesFromCanvas\(croppedCanvas\)/);
    expect(CSS).toMatch(/\.imageEditCropBox\s*\{/);
    expect(CSS).toMatch(/\.imageEditHandle\[data-handle='se'\]\s*\{/);
  });

  it('hides the sidebar entirely when it is collapsed', () => {
    // The collapsed sidebar used to leave a floating icon rail over the image.
    expect(CSS).toMatch(/\.settingsSidebar\[data-collapsed='true'\]\s*\{\s*display:\s*none/s);
    expect(CSS).not.toMatch(/\.settingsSidebar\[data-collapsed='true'\]\s*\{[^}]*position:\s*absolute/s);
  });

  it('hides the console and engine sidebar off Photo without losing their open state', () => {
    // CSS hides both panels and their top-bar toggles; `data-console` and
    // `data-collapsed` are untouched, so returning to Photo restores what the
    // user left open.
    expect(MAIN).toMatch(/studioEl\.dataset\.engineTab = String\(engineTab\)/);
    expect(MAIN).not.toMatch(/if \(!engineTab\) \{\s*setSidebarCollapsed\(true\)/);
    expect(MAIN).not.toMatch(/if \(!engineTab\) \{\s*setConsoleVisible\(false\)/);
    expect(MAIN).not.toMatch(/consoleToggleBtn\.disabled = false/);
    expect(CSS).toMatch(
      /#studio\[data-engine-tab='false'\] #consoleToggle,\s*#studio\[data-engine-tab='false'\] #sidebarToggle\s*\{\s*display:\s*none/s,
    );
    expect(CSS).toMatch(
      /#studio\[data-engine-tab='false'\] \.studioGrid\s*\{[^}]*grid-template-rows:\s*minmax\(0,\s*1fr\)/s,
    );
    expect(CSS).toMatch(
      /#studio\[data-engine-tab='false'\] \.studioConsoleCol,\s*#studio\[data-engine-tab='false'\] #settingsSidebar\s*\{\s*display:\s*none/s,
    );
  });

  it('drives the download menu from the step result', () => {
    expect(MAIN).toMatch(/function updateDownloadUi\(/);
    // The row stays visible while crop/resize/text/retouch is open, so the
    // active tool can be toggled off from the same controls.
    expect(MAIN).toMatch(/const hasPhoto = studioView\.tab === 'step' && studioView\.hasResult;/);
    expect(MAIN).not.toMatch(/hasPhoto =[\s\S]{0,120}!retouchModeOpen/);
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
  });

  it('adds the before/after slider to the Result editor', () => {
    expect(MAIN).toMatch(/figure\.className = 'compare resultCompare'/);
    expect(MAIN).toMatch(/compareImg compareAfter/);
    expect(MAIN).toMatch(/compareImg compareBefore/);
    expect(MAIN).toMatch(/class="compareBeforeClip"/);
    expect(CSS).toMatch(/\.resultCompare \.compareBeforeClip\s*\{[^}]*clip-path/s);
    // The stored "before" is the source photo, which can have a different
    // aspect ratio than a cropped/resized product after a reload. Covering the
    // stage keeps the split hiding the edited product on the left.
    expect(CSS).toMatch(/\.resultCompare \.compareBefore\s*\{[^}]*object-fit:\s*cover/s);
    // `#outputBox img` must not out-specify that rule with object-fit: contain.
    expect(CSS).toMatch(/#outputBox img:not\(\.compareImg\)/);
    // The before side zooms independently inside a fixed reveal clip.
    expect(MAIN).toContain('class="compareZoom"');
    expect(MAIN).toMatch(/class="compareZoomRange" type="range" min="0" max="1000" step="1"/);
    expect(MAIN).toMatch(/class="compareGrip" role="button" tabindex="0"/);
    expect(MAIN).toContain('class="comparePanHint"');
    expect(CSS).toMatch(/\.resultCompare \.compareBefore\s*\{[^}]*scale\(var\(--before-zoom/s);
    expect(CSS).toMatch(/\.resultCompare \.compareBefore\s*\{[^}]*translate\(var\(--before-pan-x/s);
    expect(CSS).toMatch(/\.resultCompare \.compareZoom\s*\{[^}]*bottom:\s*0\.55rem/s);
    // Only the divider starts a split drag; the image itself is the pan target.
    expect(CSS).toMatch(/\.compareDivider\s*\{[^}]*pointer-events:\s*auto/s);
    expect(CSS).toMatch(/\.compareDivider::before\s*\{/);
    expect(CSS).toMatch(/\.resultCompare\[data-pannable='true'\] \.compareBeforeClip/);
    // Reuses the shared compare wiring rather than duplicating drag logic.
    expect(MAIN).toMatch(/initCompareSliders\(outputBox\)/);
  });

  it('keeps the Result slider hidden until the compare button is pressed', () => {
    expect(HTML).toContain('id="resultCompareToggle"');
    expect(HTML).toMatch(/id="resultCompareToggle"[\s\S]*?hidden/);
    expect(MAIN).toMatch(/let resultCompareOn = false/);
    expect(MAIN).toMatch(/function toggleResultCompare\(\)[\s\S]*?setResultCompare\(true\)/);
    expect(MAIN).toMatch(
      /resultCompareToggleBtn\?\.addEventListener\('click', \(\) => \{[\s\S]*?toggleResultCompare\(\)/,
    );
    expect(CSS).toMatch(/\.resultCompare\[data-compare-on='false'\] \.compareRange\s*\{[^}]*display:\s*none/s);
  });

  it('keeps one Photo history and a scene reload in the editor tools', () => {
    expect(HTML).toContain('id="photoUndoBtn"');
    expect(HTML).toContain('id="photoRedoBtn"');
    expect(HTML).toContain('id="photoSidebarReload"');
    expect(HTML).toContain('id="photoLayerTextEdit"');
    expect(HTML).toContain('id="photoLayerSceneEdit"');
    expect(MAIN).toMatch(/PHOTO_HISTORY_LIMIT = 10/);
    expect(MAIN).toMatch(/function capturePhotoHistory/);
    expect(MAIN).toMatch(/function applyPhotoHistorySnapshot/);
    expect(MAIN).toMatch(/function undoPhotoHistory/);
    expect(MAIN).toMatch(/function redoPhotoHistory/);
    expect(MAIN).toMatch(
      /photoSidebarReloadBtn\?\.addEventListener\('click', \(\) => \{\s*scenePanel\.reloadAssets\(\)/,
    );
    expect(MAIN).toMatch(/photoLayerTextEditBtn\?\.addEventListener\('click'/);
    expect(MAIN).toMatch(/photoLayerSceneEditBtn\?\.addEventListener\('click'/);
    expect(SCENE_PANEL).toMatch(/function reloadAssets\(\): void/);
  });

  it('uses the attached photo figure and the gear + AI chip for the tabs', () => {
    expect(HTML).toContain('id="icon-photo"');
    expect(HTML).toContain('id="icon-photo-tab"');
    expect(HTML).toMatch(/id="tabStep"[\s\S]{0,300}?<use href="#icon-photo-tab"/);
    expect(HTML).toContain('id="icon-automation"');
    expect(HTML).toContain('id="icon-automation-tab"');
    expect(HTML).toMatch(/id="tabAutomation"[\s\S]{0,600}?<use href="#icon-automation-tab"/);
    expect(HTML).toMatch(/id="librarySendAutomation"[\s\S]{0,600}?<use href="#icon-automation-tab"/);
    const photoSymbol = HTML.slice(
      HTML.indexOf('id="icon-photo-tab"'),
      HTML.indexOf('id="icon-folder"'),
    );
    const automationSymbol = HTML.slice(
      HTML.indexOf('id="icon-automation-tab"'),
      HTML.indexOf('id="icon-crown"'),
    );
    expect(photoSymbol).toContain('M19.7 2v3');
    expect(photoSymbol).toContain('m4 17 4-4');
    expect(automationSymbol).toContain('M7 5.5V4');
    expect(automationSymbol).toContain('M14.2 13.9');
  });

  it('gives each tab its own logo colour and matches the active underline to it', () => {
    expect(CSS).toMatch(/--logo-cyan:\s*#50d0e0/);
    expect(CSS).toMatch(/--logo-blue:\s*#5090f0/);
    expect(CSS).toMatch(/--logo-purple:\s*#a070f0/);
    expect(CSS).toMatch(/#tabStep\s*\{\s*--tab-accent:\s*var\(--logo-cyan\)/);
    expect(CSS).toMatch(/#tabLibrary\s*\{\s*--tab-accent:\s*var\(--logo-blue\)/);
    expect(CSS).toMatch(/#tabAutomation\s*\{\s*--tab-accent:\s*var\(--logo-purple\)/);
    expect(CSS).toMatch(/\.editorTabIcon\s*\{[^}]*color:\s*var\(--tab-accent\)/);
    expect(CSS).toMatch(
      /\.editorTab\[aria-selected='true'\]::after\s*\{[^}]*background:\s*var\(--tab-accent\)/,
    );
  });

  it('opens the studio burger menu with theme modes above a separated Exit item', () => {
    expect(HTML).toContain('id="studioMenuBtn"');
    expect(HTML).toContain('id="studioMenu"');
    expect(HTML).not.toContain('id="studioClose"');
    expect(HTML).not.toContain('id="studioThemeToggle"');
    expect(HTML).toMatch(
      /id="studioMenu"[\s\S]*data-theme-mode="light"[\s\S]*data-theme-mode="dark"[\s\S]*data-theme-mode="system"[\s\S]*>System default</,
    );
    expect(HTML).toMatch(/class="studioMenuDivider"[\s\S]*id="studioExit"/);
    expect(HTML).toMatch(/id="studioExit"[\s\S]*?<svg/);
    expect(MAIN).toMatch(/function setStudioMenuOpen\(open: boolean\): void/);
    expect(MAIN).toMatch(/studioExitBtn\.addEventListener\('click'/);
    expect(MAIN).toMatch(/studioMenuBtn\.setAttribute\('aria-expanded'/);
  });

  it('uses a user icon and local session profile in the studio menu', () => {
    expect(HTML).not.toContain('id="themeToggle"');
    expect(HTML).toMatch(
      /id="studioMenuBtn"[\s\S]*?studioMenuUserIcon[\s\S]*?<use href="#icon-user"/,
    );
    expect(HTML).toMatch(
      /class="studioMenuProfile"[\s\S]*?Local Session[\s\S]*?Zero-upload browser runtime/,
    );
    expect(CSS).toMatch(/\.studioMenuBtn--user\s*\{[^}]*background:\s*var\(--brand-gradient\)/s);
    expect(MAIN).toMatch(/decorateThemeModeIcons\(\)/);
    expect(MAIN).not.toMatch(/themeToggles|toggleTheme/);
  });

  it('moves Automation to Preview steps with Start batch and Sync/Default in their steps', () => {
    const actions = HTML.slice(
      HTML.indexOf('id="studioTabActions"'),
      HTML.indexOf('id="studioWorkspace"'),
    );
    expect(actions).toContain('id="photoMenuWrap"');
    expect(actions).toContain('id="libraryMenuWrap"');
    expect(actions).not.toContain('id="automationMenuWrap"');
    expect(actions).not.toContain('id="automationMenuBtn"');
    expect(actions).toContain('id="inputProcessBtn"');
    expect(AUTOMATION_PANEL).not.toContain('id="automationMenuBtn"');
    expect(AUTOMATION_PANEL).not.toContain('automationSampleSelect');
    expect(AUTOMATION_PANEL).toMatch(
      /data-automation-step="preview"[\s\S]*?data-automation-step="model"[\s\S]*?data-automation-step="editor"[\s\S]*?data-automation-step="batch"/,
    );
    expect(AUTOMATION_PANEL).toMatch(/automationStepPanelBatch[\s\S]*?id="automationStartBtn"/);
    expect(AUTOMATION_PANEL).toMatch(
      /id="automationModelSyncToggle"[\s\S]*?id="automationModelDefaultBtn"/,
    );
    expect(AUTOMATION_PANEL).toMatch(
      /id="automationEditorSyncToggle"[\s\S]*?id="automationEditorDefaultBtn"/,
    );
    expect(AUTOMATION_PANEL).not.toContain('automationSummaryPill');
    expect(HTML).not.toContain('Preset sets');
    expect(HTML).not.toContain('automationLoadSetBtn');
    expect(AUTOMATION_PANEL).not.toContain('automationLimitPlan">Free');
    expect(AUTOMATION_PANEL).not.toMatch(/createTabMenu\(\{/);
    expect(MAIN).not.toMatch(/automationPanel\.setMenuActive/);
    expect(MAIN).toMatch(/photoTabMenu\.setActive\(studioView\.tab === 'step'\)/);
    expect(MAIN).toMatch(/libraryTabMenu\.setActive\(studioView\.tab === 'library'\)/);
  });

  it('swipes the studio top bar into and out of full screen', () => {
    expect(HTML).toMatch(/class="studioFullscreenGrip"/);
    expect(MAIN).toMatch(/STUDIO_FULLSCREEN_SWIPE_PX = 44/);
    expect(MAIN).toMatch(/studioEl\.requestFullscreen\(\{ navigationUI: 'hide' \}\)/);
    expect(MAIN).toMatch(/document\.exitFullscreen\(\)/);
    expect(MAIN).toMatch(/studioTopBarEl\.addEventListener\('pointerdown'/);
    expect(MAIN).toMatch(/deltaY <= -STUDIO_FULLSCREEN_SWIPE_PX/);
    expect(MAIN).toMatch(/deltaY >= STUDIO_FULLSCREEN_SWIPE_PX/);
    expect(MAIN).toMatch(/addEventListener\('fullscreenchange', syncStudioFullscreen\)/);
  });

  it('edits the product layer only and keeps text and scene separate', () => {
    expect(MAIN).toMatch(/function productBase\(\): ProductBase \| null/);
    expect(MAIN).toMatch(/function rebaseTextOverlayForCrop/);
    expect(MAIN).not.toMatch(/bakeSceneForEditing/);
    for (const opener of ['openCropDialog', 'openResizeDialog']) {
      expect(MAIN).toMatch(
        new RegExp(`function ${opener}\\(\\): void \\{[\\s\\S]*?const base = productBase\\(\\)`),
      );
    }
    expect(MAIN).toMatch(/function applyCropEdit\(rect: CropRect\)[\s\S]*?productBase\(\)/);
    expect(MAIN).toMatch(/function applyResizeEdit\(size: Size\)[\s\S]*?resizeBase \?\? productBase\(\)/);
    expect(MAIN).toMatch(/textBaseCanvas = cloneCanvas\(canvas\)/);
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

  it('keeps the engine footer outside the scrolling controls', () => {
    const bodyAt = HTML.indexOf('id="settingsSidebarBody"');
    const footerAt = HTML.indexOf('<div class="sidebarFooter">');
    const resizeAt = HTML.indexOf('id="sidebarResize"');
    expect(bodyAt).toBeGreaterThan(-1);
    expect(footerAt).toBeGreaterThan(bodyAt);
    expect(footerAt).toBeLessThan(resizeAt);
    // The scrolling body closes before the footer starts, so the two buttons
    // cannot be covered by the controls above them or reveal them through a gap.
    expect(HTML.slice(bodyAt, footerAt)).toMatch(/<\/div>\s*<\/div>\s*$/);
    expect(CSS).not.toMatch(/\.sidebarFooter\s*\{[^}]*position:\s*sticky/);
    expect(CSS).toMatch(/\.sidebarFooter\s*\{[^}]*flex:\s*none/);
    expect(AI_CSS).toMatch(/#studio \.sidebarFooter\s*\{[^}]*background:\s*var\(--studio-surface\)/);
  });

  it('offers a reset-to-defaults control for every engine option', () => {
    expect(HTML).toContain('id="resetEngineBtn"');
    expect(MAIN).toMatch(/function resetEngineOptions\(/);
    expect(MAIN).toMatch(/maskAdjust = \{ \.\.\.DEFAULT_MASK_ADJUST \}/);
    expect(MAIN).toMatch(/tileGrid = 1/);
    expect(MAIN).toMatch(/Object\.assign\(refineConfig, resolveRefinementConfig\(\)\)/);
  });

  it('puts colour and download in the result action row', () => {
    const resultPanel = HTML.slice(HTML.indexOf('id="stepResultHead"'), HTML.indexOf('id="panelLibrary"'));
    expect(resultPanel).toMatch(
      /class="resultActions"[\s\S]*id="bgColorButton"[\s\S]*id="downloadMenuBtn"/,
    );
    expect(resultPanel).not.toContain('id="newPhotoBtn"');
    expect(resultPanel).not.toContain('Choose another photo</button>');
    expect(resultPanel).not.toContain('id="exportBar"');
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

  it('removes bulk from the landing Free plan and accepts multiple raw images in Library without inference', () => {
    const freePlan = HTML.slice(HTML.indexOf('id="planFreeTitle"'), HTML.indexOf('id="planVipTitle"'));
    expect(freePlan.toLowerCase()).not.toContain('batch');
    expect(freePlan.toLowerCase()).not.toContain('bulk');

    const libPanel = HTML.slice(HTML.indexOf('id="panelLibrary"'), HTML.indexOf('id="panelAutomation"'));
    expect(libPanel).toContain('id="libraryAddImages"');
    expect(libPanel).toContain('id="libraryEmptyPick"');
    expect(libPanel).not.toContain('id="libraryCountBadge"');
    expect(libPanel).toMatch(/id="libraryEmptyPick"[\s\S]{0,500}?<use href="#icon-grid-plus"/);
    expect((libPanel.match(/class="bulkSlot[ "]/g) ?? []).length).toBe(1);
    expect(MAIN).toMatch(/async function addLibraryFiles\(/);
    expect(MAIN).not.toMatch(/SESSION_LIMIT/);
    expect(MAIN).toMatch(/for \(const file of files\)/);
    // Adding images to Library reads dimensions into the store without invoking rm-bg inference.
    const addFn = MAIN.slice(
      MAIN.indexOf('async function addLibraryFiles('),
      MAIN.indexOf('function pickLibraryFiles('),
    );
    expect(addFn).not.toMatch(/runSmoke|startProcessing/);
  });

  it('opens a Library image in Photo only via the edit icon and toggles selection on card click', () => {
    expect(MAIN).toMatch(/editBtn\.className = 'cardEditBtn'/);
    expect(MAIN).toMatch(/async function reopenEntry\(/);
    expect(MAIN).toMatch(/setStudioTab\('step', true\)/);
    expect(MAIN).not.toMatch(/await loadImageFromFile\(file, librarySavingEnabled\)/);
  });

  it('dims disabled top-bar buttons', () => {
    expect(CSS).toMatch(/\.studioBarBtn:disabled\s*\{[^}]*opacity:\s*0\.32/s);
    expect(CSS).toMatch(/\.studioBarBtn:disabled\s*\{[^}]*cursor:\s*not-allowed/s);
  });

  it('gives the editor the full width on mobile and keeps it scrollable', () => {
    expect(CSS).toMatch(/@media \(max-width: 767px\)\s*\{[\s\S]*?\.studioWorkspace\s*\{\s*flex-direction: column/s);
    expect(CSS).toMatch(/\.studioTabBody\s*\{[^}]*overflow-y: auto/s);
    // The console and engine sidebar start hidden on every screen, not just mobile.
    expect(MAIN).toMatch(/setSidebarCollapsed\(true\)/);
    expect(MAIN).toMatch(/setConsoleVisible\(false\)/);
  });

  it('keeps an alpha-capable format from inheriting an opaque background', () => {
    expect(MAIN).toMatch(/function dropOpaqueBackgroundForAlpha\(/);
    expect(MAIN).toMatch(/exportFormatInfo\(format\)\.supportsAlpha/);
    expect(MAIN).toMatch(/background\.kind !== 'color' \|\| background\.alpha < 100/);
    expect(MAIN).toMatch(/chooseExportFormat\(formatSelectEl\.value\)/);
    expect(MAIN).toMatch(/dropOpaqueBackgroundForAlpha\(exportFormat\)/);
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
  it('puts retouch first and compare after the edit tools, without a Compare label', () => {
    expect(HTML).toMatch(
      /class="resultActions"[\s\S]*?id="resultEditToggle"[\s\S]*?id="textButton"[\s\S]*?id="resultCompareToggle"/,
    );
    expect(HTML).not.toMatch(/<span>Compare<\/span>/);
    // The old floating corner buttons are gone.
    expect(CSS).not.toMatch(/\.resultCompareToggle\s*\{[^}]*position:\s*absolute/s);
    expect(CSS).not.toMatch(/\.resultEditToggle\s*\{[^}]*position:\s*absolute/s);
  });

  it('drops the horizontal slider in the result editor', () => {
    expect(CSS).toMatch(/\.resultCompare \.compareRange\s*\{[^}]*clip-path:\s*inset\(50%\)/s);
  });

  it('sizes the resize tool from the product alpha bbox, not the whole canvas', () => {
    expect(MAIN).toMatch(
      /computeAlphaBBox\(alphaBytesFromCanvas\(source\), source\.width, source\.height\)/,
    );
    expect(MAIN).toMatch(/resizeBase \?\? productBase\(\)/);
    expect(MAIN).toMatch(/onApplyResize: applyResizeEdit/);
  });

  it('keeps exactly one result tool active and closes compare for an edit tool', () => {
    expect(MAIN).toMatch(/function updatePhotoToolState\(\): void \{/);
    expect(MAIN).toMatch(/cropButton\?\.setAttribute\('aria-pressed'/);
    expect(MAIN).toMatch(/closeOtherActionTools\('compare'\)/);
    expect(CSS).toMatch(
      /#studio \.resultActions \.resultIconBtn\[aria-pressed='true'\]/,
    );
  });

  it('strengthens the divider and fades the grip when the pointer leaves', () => {
    expect(CSS).toMatch(/\.resultCompare \.compareGrip\s*\{[^}]*opacity:\s*0/s);
    expect(CSS).toMatch(/\.resultCompare\[data-hover='true'\] \.compareGrip\s*\{[^}]*opacity:\s*1/s);
    expect(CSS).toMatch(/\.resultCompare\[data-hover='true'\] \.compareDivider\s*\{[^}]*opacity:\s*0\.72/s);
    expect(readFileSync(resolve(ROOT, 'src/features/compare-slider.ts'), 'utf8')).toMatch(
      /pointerleave[\s\S]*?dataset\.hover = 'false'/,
    );
  });

  it('fades the Photo view when a Library image is opened', () => {
    expect(MAIN).toMatch(/function replayStepFade\(/);
    expect(MAIN).toMatch(/await loadImageFromFile\(file, false, false\);\s*setStudioTab\('step', true\);\s*replayStepFade\(\)/);
    expect(CSS).toMatch(/\.stepView\.stepFadeIn\s*\{[^}]*animation:\s*stepMediaFadeIn/s);
  });

  it('keeps only the brush-to-compare tools scrollable inside the result toolbar', () => {
    expect(HTML).toMatch(
      /class="resultActions"[\s\S]*?class="resultActionsFixed"[\s\S]*?class="resultActionsScroll"/,
    );
    const scrollBlock =
      HTML.match(/class="resultActionsScroll"[\s\S]*?(?=<div class="resultActionsFixed">)/)?.[0] ??
      '';
    expect(scrollBlock).toContain('id="resultEditToggle"');
    expect(scrollBlock).toContain('id="resultCompareToggle"');
    expect(scrollBlock).not.toContain('id="photoSidebarToggle"');
    expect(scrollBlock).not.toContain('id="downloadMenuBtn"');
    expect(scrollBlock).not.toContain('id="bgColorButton"');
    expect(CSS).toMatch(/\.resultActionsScroll\s*\{[^}]*overflow-x:\s*auto/s);
    expect(CSS).toMatch(/\.resultActionsScroll\s*\{[^}]*scrollbar-width:\s*none/s);
    expect(CSS).toMatch(/\.resultActionsScroll::-webkit-scrollbar\s*\{[^}]*display:\s*none/s);
    expect(CSS).toMatch(
      /\.resultActionsScroll\[data-overflow-left='true'\]\s*\{[^}]*box-shadow:\s*inset/s,
    );
    expect(CSS).toMatch(
      /\.resultActionsScroll\[data-overflow-right='true'\]\s*\{[^}]*box-shadow:\s*inset/s,
    );
    // The dark-mode edge is a white glow, not a black one.
    expect(CSS).toMatch(
      /\.resultActionsScroll\[data-overflow-left='true'\]\s*\{[\s\S]*?light-dark\([\s\S]*?rgb\(255 255 255 \/ 0\.3\)/s,
    );
    expect(MAIN).toMatch(/resultActionsEl\.dataset\.overflowLeft = String\(hasLeft\)/);
    expect(MAIN).toMatch(/resultActionsEl\.dataset\.overflowRight = String\(hasRight\)/);
    // The strip cancels the tab body's bottom gap so it sits flush on the stage.
    expect(CSS).toMatch(
      /\.stepResultHead\s*\{[^}]*margin:\s*-0\.5rem -0\.5rem -0\.75rem/s,
    );
  });

  it('keeps the runtime chip borderless and toggles CPU/GPU with live usage', () => {
    expect(AI_CSS).toMatch(/\.aiModelPill\s*\{[^}]*border:\s*0/s);
    expect(MAIN).toMatch(/sampleRuntimeLoad\(engineLoad, busy\)/);
    // Model loading is not a photo run: the chip must start at 0% when the
    // Studio opens, not jump to 100% before any image work.
    expect(MAIN).toMatch(/const busy = studioView\.running \|\| studioView\.refining;/);
    expect(MAIN).not.toMatch(
      /const busy = studioView\.running \|\| studioView\.refining \|\| modelLoadInFlight/,
    );
    expect(MAIN).toMatch(/enginePillShowsPercent = !enginePillShowsPercent/);
    expect(MAIN).toContain('enginePillShowsPercent ?');
    expect(MAIN).toContain('Math.round(engineLoadPercent)');
    expect(HTML).not.toMatch(/id="enginePopover"/);
    expect(MAIN).not.toMatch(/enginePopover/);
  });

  it('waits for a settling batch cut-out instead of skipping the queue', () => {
    expect(MAIN).toMatch(
      /while \(automationCutoutBusy\) \{\s*await new Promise\(\(resolve\) => setTimeout\(resolve, 50\)\);\s*\}/,
    );
    expect(MAIN).not.toMatch(/if \(automationCutoutBusy\) return null/);
  });

  it('tints the top-bar console glyph for unseen warnings and errors', () => {
    expect(CSS).toMatch(
      /#studio #consoleToggle\[data-alert='warn'\] \.consoleToggleIcon\s*\{[^}]*color:\s*var\(--color-amber-600\)/s,
    );
    expect(CSS).toMatch(
      /#studio #consoleToggle\[data-alert='error'\] \.consoleToggleIcon\s*\{[^}]*color:\s*var\(--color-red-600\)/s,
    );
    expect(MAIN).toMatch(/function noteConsoleAlert\(/);
    expect(MAIN).toMatch(/noteConsoleAlert\(classified\.level\)/);
    expect(MAIN).toMatch(/clearConsoleAlert\(\)/);
  });

  it('shows the play button when a stored but unprocessed Library photo is reopened', () => {
    const restore = MAIN.slice(
      MAIN.indexOf('async function restoreWorkspaceProject('),
      MAIN.indexOf('async function restorePersistedProject('),
    );
    // Restoring a source must enter the input phase so the play control appears,
    // exactly like loadImageFromFile does.
    expect(restore).toMatch(/clearOutput\(\);[\s\S]*?studioSelectImage\(\);/);
  });

  it('waits for the play button when a Library photo opens', () => {
    expect(MAIN).toMatch(/autoProcess = true/);
    expect(MAIN).toMatch(/await loadImageFromFile\(file, false, false\)/);
    expect(MAIN).toMatch(/function startProcessing\(/);
    expect(MAIN).toMatch(/inputProcessBtn\?\.addEventListener\('click'/);
    expect(MAIN).toMatch(/reprocessBtn\?\.addEventListener\('click'/);
    // The play control leads the tab-bar corner, before the tab's three-dot menu.
    const play = HTML.indexOf('id="inputProcessBtn"');
    expect(play).toBeGreaterThan(HTML.indexOf('id="studioTabActions"'));
    expect(play).toBeLessThan(HTML.indexOf('id="photoMenuWrap"'));
    expect(play).toBeLessThan(HTML.indexOf('id="studioWorkspace"'));
    expect(play < HTML.indexOf('id="inputPreview"') || play > HTML.indexOf('id="dropZone"')).toBe(true);
    expect(CSS).toMatch(/\.inputProcessBtn\s*\{[^}]*color:\s*var\(--color-green-600\)/s);
    expect(CSS).toMatch(/\.inputProcessBtn\s*\{[^}]*border:\s*0/s);
    expect(CSS).toMatch(/\.inputProcessBtn\s*\{[^}]*background:\s*transparent/s);
    expect(CSS).not.toMatch(/\.inputProcessBtn\s*\{[^}]*position:\s*absolute/s);
  });

  it('keeps horizontal range sliders from taking vertical gestures', () => {
    expect(CSS).toMatch(/input\[type='range'\]\s*\{[^}]*touch-action:\s*pan-y/s);
    expect(MAIN).toMatch(/type RangeGesture =/);
    expect(MAIN).toMatch(/restoreRangeValue/);
    expect(MAIN).toMatch(/gesture\.axis === 'y'/);
    // A touch or pen must not jump the thumb while the gesture could still be a
    // page scroll; a tap with no movement commits the touched position on up.
    expect(MAIN).toMatch(/document\.addEventListener\(\s*'input'/);
    expect(MAIN).toMatch(/resetRangeValue/);
    expect(MAIN).toMatch(/gesture\.pointerType === 'mouse'/);
    expect(MAIN).toMatch(
      /if \(gesture\.axis === 'none'\) \{[\s\S]*?gesture\.axis = 'x';[\s\S]*?setRangeFromPointer\(gesture, event\.clientX\)/,
    );
  });

  it('moves the active tool into the editor tools container on small screens', () => {
    expect(MAIN).toMatch(/photoSidebarEl\.dataset\.toolMode = 'replace'/);
    expect(MAIN).toMatch(/photoSidebarEl\.appendChild\(photoActionDockEl\)/);
    expect(MAIN).toMatch(/photoSidebarTitleEl\.textContent = name/);
    expect(MAIN).toMatch(/photoSidebarTitleEl\.textContent = photoSidebarTitleText/);
    expect(CSS).toMatch(
      /\.photoSidebar\[data-tool-mode='replace'\] \.photoSidebarBody\s*\{[^}]*display:\s*none/s,
    );
  });

  it('keeps only the outer close button and compacts the text tool on phones', () => {
    expect(CSS).toMatch(
      /\.photoSidebar\[data-tool-mode='replace'\] \.photoToolHead\s*\{[^}]*display:\s*none/s,
    );
    expect(TEXT_TOOL).toContain('<div class="textToolSliders">');
    expect(CSS).toMatch(
      /\.textToolSliders\s*\{[^}]*grid-template-columns:\s*repeat\(2/s,
    );
    expect(CSS).toMatch(/#photoTextPanel \.imageEditHint\s*\{[^}]*display:\s*none/s);
    // Whitespace between the box children would add line boxes under
    // `white-space: pre` and make the selection taller than the text.
    expect(TEXT_TOOL).not.toMatch(/textToolGlyph"><\/span>\s*\n\s*<span class="textToolHandle/);
  });

  it('keeps the Library add-image controls active during background removal', () => {
    expect(MAIN).not.toMatch(/libraryAddImagesBtn\.disabled = rmBusy/);
    expect(MAIN).not.toMatch(/Background removal in progress — wait before adding images/);
    expect(MAIN).toMatch(/function updateLibraryAddControls\(\): void \{[\s\S]*?btn\.disabled = false/);
  });

  it('offers a direct edit pencil button on Library cards to open in Photo', () => {
    expect(MAIN).toMatch(/editBtn\.className = 'cardEditBtn'/);
    expect(MAIN).toMatch(/void openLibraryEntryIn\(entry\.id\)/);
  });

  it('refreshes the Scene product after an edit', () => {
    expect(MAIN).toMatch(/scenePanel\.refreshProduct\(true\)/);
    expect(SCENE_PANEL).toMatch(/refreshProduct\(force = false\)/);
  });

  it('lets the Scene gallery scroll the Photo sidebar body', () => {
    expect(CSS).toMatch(/\.photoSidebar \.sceneScroll\s*\{[^}]*max-height:\s*none/s);
    expect(CSS).toMatch(/\.photoSidebar \.sceneScroll\s*\{[^}]*overflow:\s*visible/s);
    expect(CSS).toMatch(/\.photoSidebar \.sceneScroll\s*\{[^}]*overscroll-behavior:\s*auto/s);
    expect(CSS).toMatch(/\.photoSidebar \.sceneMenu \.sceneField\s*\{[^}]*flex:\s*none/s);
  });

  it('docks the Photo editor tools on the right whenever the viewport is wider than tall', () => {
    expect(CSS).toMatch(
      /@media \(min-aspect-ratio: 1\/1\)[\s\S]*?\.photoWorkspace,[\s\S]*?grid-template-areas:\s*'preview sidebar'/,
    );
    expect(CSS).toMatch(
      /@media \(min-aspect-ratio: 1\/1\)[\s\S]*?\.photoWorkspace \.photoSidebar\s*\{[^}]*grid-area:\s*sidebar/s,
    );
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

  it('initializes shared Photo/Scene/Export/Console state before panel wiring and initial renderStudioView()', () => {
    const panelInitIdx = MAIN.indexOf('const scenePanel = createScenePanel(');
    expect(panelInitIdx).toBeGreaterThan(-1);
    for (const decl of [
      'const CONSOLE_PROMPT',
      'const urlParams',
      'let lastResultCanvas',
      'let photoBgVisible = true;',
      'let photoProductVisible = true;',
      'let exportFormat: ExportFormat = initExportFormat();',
      'let background: BackgroundChoice = initBackground();',
    ]) {
      const declIdx = MAIN.indexOf(decl);
      expect(declIdx).toBeGreaterThan(-1);
      expect(declIdx).toBeLessThan(panelInitIdx);
    }
    const firstRenderIdx = MAIN.indexOf('\nrenderStudioView();');
    expect(firstRenderIdx).toBeGreaterThan(MAIN.indexOf('let analyticsUi:'));
  });
});
