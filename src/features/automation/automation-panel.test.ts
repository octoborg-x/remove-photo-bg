// Source-level and store-integration guards for end-to-end Photo, Scene,
// Social, and Automation presets, plus Studio ergonomics and dark-mode invariants.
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

describe('end-to-end presets and Automation panel', () => {
  it('keeps batch execution gated behind AUTOMATION_RELEASE_ENABLED', () => {
    expect(AUTOMATION_RELEASE_ENABLED).toBe(false);
    expect(AUTOMATION_PANEL).toMatch(/id="automationStartBtn"[^>]*disabled/);
  });

  it('provides filter controls, workflow builder, and inline card actions without window dialogs', () => {
    for (const id of [
      'automationNewBtn',
      'automationBuilderForm',
      'automationBuildName',
      'automationBuildPhoto',
      'automationBuildScene',
      'automationBuildSocialList',
      'automationFilters',
      'automationPresetGrid',
    ]) {
      expect(AUTOMATION_PANEL).toContain(`id="${id}"`);
    }
    for (const action of ['apply', 'rename', 'duplicate', 'delete']) {
      expect(AUTOMATION_PANEL).toContain(`dataset.presetAction = '${action}'`);
    }
    expect(AUTOMATION_PANEL).toContain('automationInlineRename');
    expect(AUTOMATION_PANEL).not.toMatch(/\bwindow\.(prompt|alert|open)\b/);
  });

  it('wires Photo, Scene, Social, and Automation panels to the shared presetStore', () => {
    for (const id of ['scenePresetSelect', 'scenePresetApply', 'scenePresetName', 'scenePresetSave']) {
      expect(SCENE_PANEL).toContain(`id="${id}"`);
    }
    for (const id of ['socialPresetSelect', 'socialPresetApply', 'socialPresetName', 'socialPresetSave']) {
      expect(SOCIAL_PANEL).toContain(`id="${id}"`);
    }
    for (const id of ['photoPresetSelect', 'photoPresetApply', 'photoPresetName', 'photoPresetSave']) {
      expect(MAIN).toContain(`id="${id}"`);
    }
    expect(HTML).toContain('id="photoPresetSection"');
    expect(MAIN).toMatch(/store:\s*presetStore/);
    expect(MAIN).toMatch(/function applyPresetFromAutomation\(/);
    expect(MAIN).toMatch(/function applyPhotoPresetSettings\(/);
    expect(SCENE_PANEL).toMatch(/function applyPresetSettings\(/);
    expect(SOCIAL_PANEL).toMatch(/function applyPresetSettings\(/);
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
      source: 'photo',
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
    });
    expect(DEFAULT_BACKGROUND.kind).toBe('transparent');
  });
});

describe('Studio UX, accessibility, and semantic dark mode', () => {
  it('fixes initial Photo layer eye toggle labels and wires Scene quick-launch', () => {
    expect(HTML).toMatch(/id="photoLayerBgToggle"[\s\S]*?aria-label="Hide transparent background"/);
    expect(HTML).toMatch(/id="photoLayerProductToggle"[\s\S]*?aria-label="Hide product"/);
    expect(HTML).toContain('id="sceneLockedGoPhoto"');
    expect(MAIN).toMatch(/sceneLockedGoPhotoBtn\?\.addEventListener\('click', \(\) => setStudioTab\('step', true\)\)/);
    expect(MAIN).toMatch(/if \(bgRow\) bgRow\.dataset\.visible = String\(photoBgVisible\)/);
  });

  it('includes semantic Studio dark surface tokens and grouped toolbar dividers', () => {
    expect(HTML).toContain('class="toolbarSep"');
    expect(HTML).toContain('class="heroProofStrip"');
    expect(HTML).toContain('class="automationTeaserSteps"');
    expect(STUDIO_AI_CSS).toContain('--studio-rail:');
    expect(STUDIO_AI_CSS).toContain('--studio-surface-raised:');
    expect(CSS).toContain('.presetBar');
    expect(CSS).toContain('.automationBuilder');
  });
});
