import { describe, it, expect } from 'vitest';
import { DEFAULT_BACKGROUND } from '../background-removal/background-color';
import { FREE_SCENES } from '../scenes/catalog';
import { DEFAULT_ADJUSTMENTS, DEFAULT_SIZE_PRESET_ID } from '../scenes/placement';
import { DEFAULT_SCENE_BACKDROP, DEFAULT_SCENE_FORMAT } from '../scenes/scene-editor';
import { defaultEffects } from '../scenes/effects/effect-types';
import {
  DEFAULT_ENGINE_SETTINGS,
  PRESET_NAME_MAX,
  PRESET_SCHEMA_VERSION,
  type AutomationPreset,
  type PhotoPreset,
  type Preset,
  type ScenePreset,
  type SocialExportPreset,
} from './preset-types';
import {
  clonePresetSettings,
  createPreset,
  isPresetKind,
  newPresetId,
  normalizeAutomationSettings,
  normalizePhotoSettings,
  normalizePreset,
  normalizePresetName,
  normalizeSceneSettings,
  normalizeSocialSettings,
  presetSummary,
  validatePreset,
  withPresetSettings,
} from './preset-schema';

const FREE_SCENE_ID = FREE_SCENES[0].id;

function photo(overrides: Partial<PhotoPreset['settings']> = {}): PhotoPreset {
  return createPreset('photo', 'Photo preset', {
    mask: { threshold: 0, feather: 0 },
    background: DEFAULT_BACKGROUND,
    format: 'png',
    engine: DEFAULT_ENGINE_SETTINGS,
    ...overrides,
  }, 1000, 'photo-1');
}

function scene(overrides: Partial<ScenePreset['settings']> = {}): ScenePreset {
  return createPreset('scene', 'Scene preset', {
    sceneId: FREE_SCENE_ID,
    adjustments: DEFAULT_ADJUSTMENTS,
    backdrop: DEFAULT_SCENE_BACKDROP,
    sizePresetId: DEFAULT_SIZE_PRESET_ID,
    format: DEFAULT_SCENE_FORMAT,
    effects: defaultEffects(),
    customBackground: null,
    ...overrides,
  }, 1000, 'scene-1');
}

function social(overrides: Partial<SocialExportPreset['settings']> = {}): SocialExportPreset {
  return createPreset('social', 'Social preset', {
    platformId: 'instagram',
    formatIds: ['square'],
    customWidth: null,
    customHeight: null,
    ...overrides,
  }, 1000, 'social-1');
}

describe('preset name and id helpers', () => {
  it('trims, collapses whitespace and caps the name', () => {
    expect(normalizePresetName('  Spring   launch  ')).toBe('Spring launch');
    expect(normalizePresetName('')).toBe('Untitled preset');
    expect(normalizePresetName(42)).toBe('Untitled preset');
    expect(normalizePresetName('x'.repeat(PRESET_NAME_MAX + 10))).toHaveLength(PRESET_NAME_MAX);
  });

  it('generates a stable, non-empty id', () => {
    const id = newPresetId(1234);
    expect(id.length).toBeGreaterThan(0);
    expect(newPresetId(1234)).not.toBe(id);
  });

  it('recognises only the supported kinds', () => {
    expect(isPresetKind('photo')).toBe(true);
    expect(isPresetKind('scene')).toBe(true);
    expect(isPresetKind('social')).toBe(true);
    expect(isPresetKind('automation')).toBe(true);
    expect(isPresetKind('bulk')).toBe(false);
    expect(isPresetKind(null)).toBe(false);
  });
});

describe('photo preset settings', () => {
  it('clamps mask values into their supported ranges', () => {
    expect(normalizePhotoSettings({ mask: { threshold: 140, feather: 999 } })).toEqual({
      mask: { threshold: 100, feather: 64 },
      background: DEFAULT_BACKGROUND,
      format: 'png',
      engine: DEFAULT_ENGINE_SETTINGS,
    });
    expect(normalizePhotoSettings({ mask: { threshold: -5, feather: -1 } }).mask).toEqual({
      threshold: 0,
      feather: 0,
    });
  });

  it('falls back to a transparent PNG for invalid settings', () => {
    expect(normalizePhotoSettings({ background: { kind: 'nope' }, format: 'tiff' })).toEqual({
      mask: { threshold: 0, feather: 0 },
      background: DEFAULT_BACKGROUND,
      format: 'png',
      engine: DEFAULT_ENGINE_SETTINGS,
    });
  });

  it('normalizes cut-out engine settings for batch presets', () => {
    expect(
      normalizePhotoSettings({
        engine: {
          tileGrid: 9,
          refineEnabled: false,
          refineStrength: 4,
          refineEdgeSensitivity: 0,
          islandCleanup: 'strict',
        },
      }).engine,
    ).toEqual({
      tileGrid: 4,
      refineEnabled: false,
      refineStrength: 1,
      refineEdgeSensitivity: 0.05,
      islandCleanup: 'strict',
    });
    expect(normalizePhotoSettings({ engine: { tileGrid: 2 } }).engine).toEqual({
      ...DEFAULT_ENGINE_SETTINGS,
      tileGrid: 2,
    });
  });

  it('keeps a valid colour background and clamps its alpha', () => {
    const out = normalizePhotoSettings({
      background: { kind: 'color', hex: '#AABBCC', alpha: 140 },
      format: 'webp',
    });
    expect(out.background).toEqual({ kind: 'color', hex: '#aabbcc', alpha: 100 });
    expect(out.format).toBe('webp');
  });
});

describe('scene preset settings', () => {
  it('clamps placement and keeps the scene id', () => {
    const out = normalizeSceneSettings({
      sceneId: FREE_SCENE_ID,
      adjustments: { offsetX: 9, offsetY: -9, scale: 99, fit: 'contain' },
      backdrop: 'not-a-colour',
      sizePresetId: 'unknown',
      format: 'unknown',
    });
    expect(out.sceneId).toBe(FREE_SCENE_ID);
    expect(out.adjustments.offsetX).toBe(0.45);
    expect(out.adjustments.offsetY).toBe(-0.45);
    expect(out.adjustments.scale).toBe(1.6);
    expect(out.adjustments.fit).toBe('contain');
    expect(out.backdrop).toBe(DEFAULT_SCENE_BACKDROP);
    expect(out.sizePresetId).toBe(DEFAULT_SIZE_PRESET_ID);
    expect(out.format).toBe(DEFAULT_SCENE_FORMAT);
    expect(out.effects).toEqual(defaultEffects());
  });

  it('normalises a stored custom background reference', () => {
    expect(normalizeSceneSettings({
      customBackground: { name: '  My wall ', sessionId: 'abc' },
    }).customBackground).toEqual({ name: 'My wall', sessionId: 'abc' });
    expect(normalizeSceneSettings({ customBackground: { name: 'x' } }).customBackground).toBeNull();
  });
});

describe('social preset settings', () => {
  it('dedupes sizes and keeps unknown ones for validation', () => {
    expect(normalizeSocialSettings({
      platformId: 'instagram',
      formatIds: ['square', 'square', 'nope', 7],
      customWidth: 1080,
      customHeight: 1350,
    })).toEqual({
      platformId: 'instagram',
      formatIds: ['square', 'nope'],
      customWidth: 1080,
      customHeight: 1350,
    });
  });

  it('keeps an empty size selection so scene or photo dimensions can be used', () => {
    expect(normalizeSocialSettings({ platformId: 'instagram', formatIds: [] }).formatIds).toEqual([]);
  });

  it('clamps custom dimensions and keeps missing sides empty', () => {
    expect(normalizeSocialSettings({ platformId: 'instagram', customWidth: 0, customHeight: 9000 }))
      .toMatchObject({ customWidth: 1, customHeight: 8192 });
    expect(normalizeSocialSettings({ platformId: 'instagram' }))
      .toMatchObject({ customWidth: null, customHeight: null });
  });

  it('preserves an unknown platform so validation can report it', () => {
    const out = normalizeSocialSettings({ platformId: 'myspace', formatIds: ['feed'] });
    expect(out.platformId).toBe('myspace');
    expect(out.formatIds).toEqual(['feed']);
  });
});

describe('normalizePreset', () => {
  it('rejects malformed and future records', () => {
    expect(normalizePreset(null)).toBeNull();
    expect(normalizePreset({ kind: 'photo' })).toBeNull();
    expect(normalizePreset({ kind: 'nope', id: 'x' })).toBeNull();
    expect(normalizePreset({ kind: 'photo', id: 'x', schemaVersion: PRESET_SCHEMA_VERSION + 1 })).toBeNull();
  });

  it('migrates a versionless record by filling defaults', () => {
    const out = normalizePreset({ kind: 'photo', id: 'legacy', name: 'Old', settings: {} }, 5000);
    expect(out).toMatchObject({
      id: 'legacy',
      name: 'Old',
      kind: 'photo',
      schemaVersion: PRESET_SCHEMA_VERSION,
      createdAt: 5000,
      updatedAt: 5000,
    });
  });

  it('rebuilds automation references without duplicates', () => {
    expect(normalizeAutomationSettings({
      photoPresetId: 'p',
      scenePresetId: 's',
      socialPresetIds: ['a', 'a', 3, 'b'],
    })).toEqual({ photoPresetId: 'p', scenePresetId: 's', socialPresetIds: ['a', 'b'] });
  });
});

describe('createPreset and withPresetSettings', () => {
  it('creates a versioned record with identity and timestamps', () => {
    const preset = photo();
    expect(preset).toMatchObject({
      id: 'photo-1',
      name: 'Photo preset',
      schemaVersion: PRESET_SCHEMA_VERSION,
      createdAt: 1000,
      updatedAt: 1000,
    });
  });

  it('re-normalises edited settings without changing identity', () => {
    const original = photo();
    const edited = withPresetSettings(original, { mask: { threshold: 250, feather: 3 } }, 2000);
    expect(edited.id).toBe(original.id);
    expect(edited.createdAt).toBe(original.createdAt);
    expect(edited.updatedAt).toBe(2000);
    expect(edited.kind).toBe('photo');
    if (edited.kind === 'photo') expect(edited.settings.mask).toEqual({ threshold: 100, feather: 3 });
  });

  it('deep-copies settings for duplicate', () => {
    const original = scene();
    const copy = clonePresetSettings(original) as ScenePreset['settings'];
    copy.adjustments.scale = 0.5;
    expect(original.settings.adjustments.scale).toBe(1);
  });
});

describe('presetSummary', () => {
  it('describes each preset kind without throwing', () => {
    expect(presetSummary(photo())).toContain('0% threshold');
    expect(presetSummary(scene())).toContain(FREE_SCENES[0].name);
    expect(presetSummary(social())).toContain('Instagram');
    const composite = createPreset('automation', 'Run', {
      photoPresetId: 'photo-1',
      scenePresetId: 'scene-1',
      socialPresetIds: ['social-1', 'social-2'],
    }, 1000, 'auto-1');
    expect(presetSummary(composite)).toBe('Photo + Scene + 2 social exports');
  });
});

describe('validatePreset', () => {
  it('accepts a photo preset', () => {
    expect(validatePreset(photo())).toEqual({ available: true, issues: [], warnings: [] });
  });

  it('reports a missing scene', () => {
    const result = validatePreset(scene({ sceneId: 'gone' }));
    expect(result.available).toBe(false);
    expect(result.issues[0]).toMatch(/no longer in the catalogue/);
  });

  it('accepts the event and interior scenes that used to be premium', () => {
    for (const sceneId of [
      'free-events-seasonal-botanical',
      'free-interiors-moroccan-riad',
      'free-interiors-luxury-editorial',
    ]) {
      expect(validatePreset(scene({ sceneId }))).toEqual({
        available: true,
        issues: [],
        warnings: [],
      });
    }
  });

  it('reports the removed scenes as no longer in the catalogue', () => {
    for (const sceneId of [
      'free-cosmetics-beige-stone',
      'free-food-kitchen',
      'free-events-ramadan-nights',
      'free-events-eid-celebration',
      'free-events-national-celebration',
    ]) {
      const result = validatePreset(scene({ sceneId }));
      expect(result.available).toBe(false);
      expect(result.issues[0]).toMatch(/no longer in the catalogue/);
    }
  });

  it('warns about a session-only custom background', () => {
    const result = validatePreset(
      scene({ customBackground: { name: 'Wall', sessionId: 's1' } }),
    );
    expect(result.available).toBe(true);
    expect(result.warnings[0]).toMatch(/session-only/);
  });

  it('reports an unsupported social platform and size', () => {
    expect(validatePreset(social({ platformId: 'myspace' })).issues[0]).toMatch(/no longer supported/);
    expect(validatePreset(social({ formatIds: ['square', 'ghost'] })).issues[0]).toMatch(
      /sizes are no longer supported/,
    );
  });

  it('checks that composite references still exist', () => {
    const composite = createPreset('automation', 'Run', {
      photoPresetId: 'missing',
      scenePresetId: 'missing-scene',
      socialPresetIds: ['missing-social'],
    }, 1000, 'auto-1') as AutomationPreset;
    const result = validatePreset(composite, []);
    expect(result.available).toBe(false);
    expect(result.issues).toEqual([
      'The referenced Photo preset was deleted.',
      'The referenced Scene preset was deleted.',
      'A referenced Social export preset was deleted.',
    ]);
  });

  it('accepts a complete composite', () => {
    const presets: Preset[] = [photo(), scene(), social()];
    const composite = createPreset('automation', 'Run', {
      photoPresetId: 'photo-1',
      scenePresetId: 'scene-1',
      socialPresetIds: ['social-1'],
    }, 1000, 'auto-1');
    expect(validatePreset(composite, presets)).toEqual({ available: true, issues: [], warnings: [] });
  });
});
