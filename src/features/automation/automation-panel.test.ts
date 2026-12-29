// Source-level and store-integration guards for the Automation preview workspace,
// Library -> Automation batch queue, direct Library card actions, removal
// of inline presets from other tabs, and non-blocking rm-bg processing guards.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AUTOMATION_RELEASE_ENABLED } from './automation-limits';
import { createPresetStore, memoryStorage } from './preset-store';
import { DEFAULT_BACKGROUND } from '../background-removal/background-color';

const ROOT = resolve(__dirname, '..', '..', '..');
const AUTOMATION_PANEL = readFileSync(resolve(ROOT, 'src/features/automation/automation-panel.ts'), 'utf8');
const SCENE_PANEL = readFileSync(resolve(ROOT, 'src/features/scenes/scene-panel.ts'), 'utf8');
const SOCIAL_PANEL = readFileSync(resolve(ROOT, 'src/features/social/social-panel.ts'), 'utf8');
const MAIN = readFileSync(resolve(ROOT, 'src/main.ts'), 'utf8');
const HTML = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
const CSS = readFileSync(resolve(ROOT, 'src/style.css'), 'utf8');
const STUDIO_AI_CSS = readFileSync(resolve(ROOT, 'src/studio-ai.css'), 'utf8');

describe('Automation preview workspace, preselections, and batch queue', () => {
  it('ships a live runner whose start button waits for a queued image', () => {
    expect(AUTOMATION_RELEASE_ENABLED).toBe(true);
    expect(AUTOMATION_PANEL).toMatch(/id="automationStartBtn"[\s\S]*?disabled/);
    expect(AUTOMATION_PANEL).toContain('async function startBatch');
    expect(AUTOMATION_PANEL).toContain('cutoutForItem');
    // Starting collapses the picker; the header toggle can reopen it.
    expect(AUTOMATION_PANEL).toMatch(/pickerCollapsed = true/);
    expect(AUTOMATION_PANEL).toMatch(/pickerToggleBtn\.addEventListener\('click'/);
    // Each queued item carries a width-filling progress layer and the block
    // header shows the total percentage.
    expect(AUTOMATION_PANEL).toMatch(/createEl\('span', 'automationQueueProgress'\)/);
    expect(AUTOMATION_PANEL).toMatch(/--batch-item-progress/);
    expect(AUTOMATION_PANEL).toContain('function paintBatchProgress');
    expect(AUTOMATION_PANEL).toContain('id="automationBatchTotal"');
    expect(CSS).toMatch(/\.automationQueueProgress\s*\{[^}]*width:\s*var\(--batch-item-progress/s);
    expect(CSS).toMatch(/\.automationQueueProgress\s*\{[^}]*animation:\s*procTextSheen/s);
    expect(MAIN).toContain('getRunPercent: () => (studioView.running ? studioView.percent : null)');
  });

  it('provides center sample preview, cross-tab preselections, and no saved preset sets', () => {
    for (const id of [
      'automationWorkspace',
      'automationPreviewCanvas',
      'automationDimsCarousel',
      'automationSceneCarousel',
      'automationStageBody',
      'automationStepPreview',
      'automationStepModel',
      'automationStepEditor',
      'automationStepBatch',
      'automationModelSyncToggle',
      'automationModelDefaultBtn',
      'automationEditorSyncToggle',
      'automationEditorDefaultBtn',
      'automationModelSelect',
      'automationAutoModelBtn',
      'automationLibraryList',
      'automationAddImagesBtn',
      'automationAddFolderBtn',
      'automationQueueList',
      'automationPickerToggle',
      'automationBatchTotal',
      'autoSocialCustomWidth',
      'autoSocialCustomHeight',
    ]) {
      expect(AUTOMATION_PANEL).toContain(`id="${id}"`);
    }
    // "Apply to Studio tabs" is gone: the batch owns its preselections.
    expect(AUTOMATION_PANEL).not.toContain('automationApplyStudioBtn');
    expect(AUTOMATION_PANEL).not.toContain('Apply to Studio tabs');
    expect(AUTOMATION_PANEL).not.toContain('automationSavedSelect');
    expect(AUTOMATION_PANEL).not.toContain('automationSaveSetBtn');
    expect(HTML).not.toContain('automationLoadSetBtn');
    expect(HTML).not.toContain('automationDeleteSetBtn');
    expect(AUTOMATION_PANEL).toContain('webkitdirectory');
    expect(AUTOMATION_PANEL).not.toMatch(/\bwindow\.(prompt|alert|open)\b/);
  });

  it('removes inline preset bars from Photo, Scene, and Social tabs in favor of Automation', () => {
    expect(HTML).not.toContain('id="photoPresetSection"');
    for (const removedId of [
      'scenePresetSelect',
      'scenePresetSave',
      'socialPresetSelect',
      'socialPresetSave',
      'photoPresetSelect',
      'photoPresetSave',
    ]) {
      expect(SCENE_PANEL).not.toContain(removedId);
      expect(SOCIAL_PANEL).not.toContain(removedId);
      expect(MAIN).not.toContain(removedId);
    }
    expect(MAIN).not.toMatch(/function applyAutomationBundle\(/);
    expect(AUTOMATION_PANEL).not.toContain('onApplyPreselections');
    expect(SCENE_PANEL).toMatch(/function applyPresetSettings\(/);
    expect(SOCIAL_PANEL).toMatch(/function applyPresetSettings\(/);
  });

  it('quotes a batch before charging and refunds images the run never reaches', () => {
    expect(AUTOMATION_PANEL).toContain('quoteBatch');
    expect(AUTOMATION_PANEL).toContain('refundBatch');
    expect(AUTOMATION_PANEL).toContain('id="automationQuote"');
    expect(AUTOMATION_PANEL).toContain('id="automationTopUpBtn"');
    expect(AUTOMATION_PANEL).toMatch(/billableTotal - billableDone/);
    expect(MAIN).toContain('function automationBatchQuote');
    expect(MAIN).toContain('function refundAutomationBatch');
    expect(MAIN).toContain('refundBatch: (unusedImages, charge)');
  });

  it('charges only batches and successful premium runs, never editing', () => {
    expect(MAIN).toMatch(/await waitForJobSettled\(\);\s*finishedRun\(\);\s*if \(premiumPlan/);
    expect(MAIN).not.toContain('refundModelCharge');
    for (const id of ['studioUsageLimit', 'studioUsageHistory', 'studioUsageAction']) {
      expect(HTML).toContain(`id="${id}"`);
    }
    expect(MAIN).toContain('availableCreditCents');
    expect(MAIN).toContain('setDemoLimit');
  });

  it('exposes cut-out engine controls for batch presets', () => {
    for (const id of [
      'autoTileGrid',
      'autoRefineEnabled',
      'autoRefineStrength',
      'autoRefineSensitivity',
      'autoIslandCleanup',
    ]) {
      expect(AUTOMATION_PANEL).toContain(`id="${id}"`);
    }
    expect(AUTOMATION_PANEL).toMatch(/cutoutForItem\(item, bundle\.photo\.engine\)/);
    expect(MAIN).toMatch(/withEnginePreset\(engine, async \(\) =>/);
    expect(MAIN).toMatch(/applyEnginePresetSettings\(engine\)/);
    expect(AUTOMATION_PANEL).toContain('id="automationEngineFields"');
    expect(AUTOMATION_PANEL).toMatch(/automationStepPanelModel[\s\S]*?id="automationEngineFields"/);
    // Mask inputs live beside the engine controls in the Model step.
    expect(AUTOMATION_PANEL).toMatch(/automationStepPanelModel[\s\S]*?id="autoMaskThreshold"/);
    expect(AUTOMATION_PANEL).toMatch(/automationStepPanelModel[\s\S]*?id="autoMaskFeather"/);
    // Sync keeps the inputs visible instead of hiding them.
    expect(AUTOMATION_PANEL).not.toMatch(/engineFieldsEl\.hidden = modelSync/);
    expect(AUTOMATION_PANEL).toMatch(/engineFieldsEl\.dataset\.synced = String\(modelSync\)/);
    expect(AUTOMATION_PANEL).toMatch(/bundle\.photo\.engine = \{ \.\.\.DEFAULT_ENGINE_SETTINGS \}/);
    expect(AUTOMATION_PANEL).toContain('function applyStudioModelSettings');
  });

  it('drives the preview from dimensions and a full scene carousel, not a social frame', () => {
    expect(AUTOMATION_PANEL).not.toContain('automationSocialFrame');
    expect(AUTOMATION_PANEL).toContain('id="automationDimsCarousel"');
    expect(AUTOMATION_PANEL).toMatch(/for \(const scene of FREE_SCENES\)/);
    expect(AUTOMATION_PANEL).toMatch(
      /activeProduct !== lastActiveProduct\) previewSourceChosen = false/,
    );
    expect(AUTOMATION_PANEL).not.toContain('automationSampleSelect');
    expect(AUTOMATION_PANEL).toMatch(/data-automation-step="preview"[\s\S]*?automationStepLabel">Preview/);
    expect(AUTOMATION_PANEL).toMatch(/data-automation-step="batch"[\s\S]*?automationQueueBadge/);
    // Steps carry their order number.
    expect(AUTOMATION_PANEL).toMatch(
      /automationStepIndex" aria-hidden="true">1[\s\S]*?automationStepIndex" aria-hidden="true">2[\s\S]*?automationStepIndex" aria-hidden="true">3[\s\S]*?automationStepIndex" aria-hidden="true">4/,
    );
    // The Preview tab marks changes that the live sample cannot show.
    expect(AUTOMATION_PANEL).toContain('id="automationPreviewDirty"');
    expect(AUTOMATION_PANEL).toMatch(/automationStepStar[\s\S]*?<use href="#icon-unsaved"/);
    expect(CSS).toMatch(/\.automationStepStar\s*\{[^}]*width:\s*0\.42rem/s);
    expect(CSS).toMatch(/\.automationStepStar\s*\{[^}]*opacity:\s*0\.72/s);
    expect(AUTOMATION_PANEL).toContain('function markPreviewDirty');
    // Preview owns one Sync all switch for both the engine and editor bundles.
    expect(AUTOMATION_PANEL).toContain('id="automationPreviewSyncAll"');
    expect(AUTOMATION_PANEL).toContain('id="automationPreviewDefaultBtn"');
    expect(AUTOMATION_PANEL).toContain('id="automationPreviewSyncNote"');
    expect(AUTOMATION_PANEL).toContain('function setAllSync');
    expect(AUTOMATION_PANEL).toContain('function loadAllDefaults');
    expect(AUTOMATION_PANEL).toMatch(
      /previewSyncAllToggle\.addEventListener\('click', \(\) => setAllSync\(!\(modelSync && editorSync\)\)\)/,
    );
    // Small custom sizes render at the same max-side resolution as social
    // sizes, so the smallest chip is not browser-upscaled into a blur.
    expect(AUTOMATION_PANEL).toMatch(
      /const previewScale = maxPreview \/ Math\.max\(baseW, baseH\)/,
    );
    expect(AUTOMATION_PANEL).not.toMatch(/Math\.max\(320, Math\.round/);
    expect(AUTOMATION_PANEL).toContain('Waiting for the current photo cut-out');
    expect(AUTOMATION_PANEL).not.toContain('id="autoSocialCustomDefault"');
    expect(AUTOMATION_PANEL).toMatch(/specs\.push\(\{ label: `custom-/);
    expect(AUTOMATION_PANEL).toMatch(/if \(editorSync\) \{\s*editorSync = false;/);
    expect(AUTOMATION_PANEL).toMatch(
      /applyStudioSceneSettings\(\);\s*bundle\.sceneEnabled = true;/,
    );
    expect(AUTOMATION_PANEL).toMatch(
      /sceneControlsEl\.addEventListener\('input', takeOverSceneSource, true\)/,
    );
    expect(AUTOMATION_PANEL).toMatch(/function updateCustomSocialDims\(\)/);
    expect(AUTOMATION_PANEL).toMatch(/customWidth: soc\.customWidth/);
    expect(CSS).toMatch(
      /\.automationDimChip\s*\{[^}]*flex:\s*0 0 calc\(\(100% - 0\.7rem\) \/ 3\)/,
    );
    expect(CSS).toMatch(/\.automationSteps\s*\{[^}]*display:\s*flex/s);
    expect(CSS).toMatch(/\.automationStepTab\[aria-selected='true'\]/);
  });

  it('persists and resolves composite Automation workflows in the preset store', () => {
    const store = createPresetStore(memoryStorage(), () => 1000, (t) => `id-${t}-${Math.random().toString(36).slice(2, 6)}`);
    const photo = store.create('photo', 'Catalog White', {
      mask: { threshold: 12, feather: 2 },
      background: { kind: 'color', hex: '#ffffff', alpha: 100 },
      format: 'jpeg',
    });
    const social = store.create('social', 'IG Square', {
      platformId: 'instagram',
      formatIds: ['square'],
      customWidth: null,
      customHeight: null,
    });
    const workflow = store.create('automation', 'White + IG', {
      photoPresetId: photo.id,
      scenePresetId: null,
      socialPresetIds: [social.id],
    });
    expect(store.list('automation')).toHaveLength(1);
    expect(store.get(workflow.id)?.kind).toBe('automation');
    const renamed = store.rename(photo.id, 'Catalog Pure White');
    expect(renamed?.name).toBe('Catalog Pure White');
    const copy = store.duplicate(workflow.id);
    expect(copy?.name).toBe('White + IG copy');
    expect(store.remove(copy!.id)).toBe(true);
    expect(store.get(photo.id)?.settings).toEqual({
      mask: { threshold: 12, feather: 2 },
      background: { kind: 'color', hex: '#ffffff', alpha: 100 },
      format: 'jpeg',
      engine: {
        tileGrid: 1,
        refineEnabled: true,
        refineStrength: 0.5,
        refineEdgeSensitivity: 1,
        islandCleanup: 'fine',
      },
    });
    expect(DEFAULT_BACKGROUND.kind).toBe('transparent');
  });
});

describe('Library edit-to-Photo action and non-blocking rm-bg processing guards', () => {
  it('provides multi-image Library intake with multi-plus add, edit pencil button, and To Automation transfer', () => {
    expect(HTML).toContain('id="librarySendAutomation"');
    expect(HTML).toContain('id="libraryAddImages"');
    expect(HTML).toContain('id="libraryEmptyPick"');
    expect(HTML).not.toContain('id="tabBulk"');
    expect(HTML).not.toContain('id="tabScene"');
    expect(HTML).not.toContain('id="tabSocial"');
    expect(HTML).not.toContain('id="openInMenu"');
    expect(MAIN).toMatch(/editBtn\.className = 'cardEditBtn'/);
    expect(MAIN).toMatch(/async function addLibraryFiles\(/);
    expect(CSS).toContain('.cardEditBtn');
    expect(CSS).toContain('.librarySendBtn');
    expect(HTML).not.toContain('id="libraryCountBadge"');
    expect(CSS).not.toContain('.libraryCountBadge');
  });

  it('keeps Library add-image controls active while rm-bg runs and leaves all Studio tabs unlocked', () => {
    expect(MAIN).toMatch(/function isRmBgProcessing\(\)/);
    expect(MAIN).toContain("dropZone.setAttribute('aria-disabled', String(rmBusy))");
    expect(MAIN).toContain('if (photoMenuNewEl) photoMenuNewEl.disabled = rmBusy');
    expect(MAIN).toMatch(
      /function updateLibraryAddControls\(\): void \{[\s\S]*?btn\.disabled = false/,
    );
    expect(MAIN).not.toMatch(/libraryAddImagesBtn\.disabled = rmBusy/);
  });

  it('includes semantic Studio dark surface tokens and unified Automation + Photo sidebar styles', () => {
    expect(HTML).toContain('class="toolbarSep"');
    expect(HTML).toContain('class="heroProofStrip"');
    expect(HTML).toContain('class="automationTeaserSteps"');
    expect(STUDIO_AI_CSS).toContain('--studio-rail:');
    expect(STUDIO_AI_CSS).toContain('--studio-surface-raised:');
    expect(CSS).toContain('.automationWorkspace');
    expect(CSS).toContain('.automationSidebar');
    expect(CSS).toContain('.studioToolAcc');
    expect(CSS).toContain('.exportCustomSection');
  });
});
