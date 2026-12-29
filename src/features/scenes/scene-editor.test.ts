import { describe, it, expect } from 'vitest';
import {
  DEFAULT_SCENE_FORMAT,
  SCENE_EXPORT_FORMATS,
  initialSceneState,
  isSceneExportFormat,
  isTransparentExport,
  normalizeSceneFormat,
  resetAdjustments,
  sceneExportFileName,
  sceneFormatInfo,
  sceneRenderKey,
  selectCategory,
  selectScene,
  setBackdrop,
  setSceneFormat,
  setSizePreset,
  updateAdjustments,
  updateShadow,
} from './scene-editor';
import { FREE_SCENES } from './catalog';
import { DEFAULT_ADJUSTMENTS, DEFAULT_SHADOW_COLOR } from './placement';

describe('initial state', () => {
  it('starts on the first free scene with neutral adjustments', () => {
    const state = initialSceneState();
    expect(state.sceneId).toBe(FREE_SCENES[0].id);
    expect(state.category).toBe('all');
    expect(state.adjustments).toEqual(DEFAULT_ADJUSTMENTS);
    expect(state.sizePresetId).toBe('scene');
    expect(state.format).toBe(DEFAULT_SCENE_FORMAT);
  });

  it('falls back to the default scene for an unknown id', () => {
    expect(initialSceneState('nope').sceneId).toBe(FREE_SCENES[0].id);
  });
});

describe('scene selection', () => {
  it('selects a scene, re-centres the position and keeps the resize and shadow edits', () => {
    const edited = updateShadow(
      updateAdjustments(initialSceneState(), { offsetX: 0.2, offsetY: -0.1, scale: 1.4 }),
      { enabled: true, opacity: 1.5, blur: 0.5, offset: 0.25 },
    );
    const next = selectScene(edited, 'free-food-fresh');
    expect(next.sceneId).toBe('free-food-fresh');
    expect(next.adjustments.offsetX).toBe(0);
    expect(next.adjustments.offsetY).toBe(0);
    expect(next.adjustments.scale).toBe(1.4);
    expect(next.adjustments.shadow).toEqual({
      enabled: true,
      opacity: 1.5,
      blur: 0.5,
      offset: 0.25,
      angle: 0,
      base: 0.5,
      color: DEFAULT_SHADOW_COLOR,
    });
  });

  it('ignores unknown scenes and keeps the same object for a re-select', () => {
    const state = initialSceneState();
    expect(selectScene(state, 'missing')).toBe(state);
    expect(selectScene(state, state.sceneId)).toBe(state);
  });

  it('filters the gallery without changing the selected scene', () => {
    const state = initialSceneState();
    const next = selectCategory(state, 'food');
    expect(next.category).toBe('food');
    expect(next.sceneId).toBe(state.sceneId);
    expect(selectCategory(next, 'food')).toBe(next);
  });
});

describe('adjustments', () => {
  it('clamps offsets and scale to the supported range', () => {
    const state = updateAdjustments(initialSceneState(), { offsetX: 3, offsetY: -3, scale: 9 });
    expect(state.adjustments.offsetX).toBe(0.45);
    expect(state.adjustments.offsetY).toBe(-0.45);
    expect(state.adjustments.scale).toBe(1.6);
  });

  it('updates shadow multipliers and keeps the rest', () => {
    const state = updateShadow(initialSceneState(), { enabled: false, opacity: 0.5 });
    expect(state.adjustments.shadow.enabled).toBe(false);
    expect(state.adjustments.shadow.opacity).toBe(0.5);
    expect(state.adjustments.shadow.blur).toBe(1);
  });

  it('resets every adjustment but keeps the scene', () => {
    const moved = updateAdjustments(selectScene(initialSceneState(), 'free-fashion-wood'), {
      offsetX: 0.2,
      scale: 1.3,
    });
    const reset = resetAdjustments(moved);
    expect(reset.sceneId).toBe('free-fashion-wood');
    expect(reset.adjustments).toEqual(DEFAULT_ADJUSTMENTS);
  });

  it('stores a backdrop colour and a known size preset', () => {
    expect(setBackdrop(initialSceneState(), '#123456').backdrop).toBe('#123456');
    expect(setSizePreset(initialSceneState(), 'story').sizePresetId).toBe('story');
    expect(setSizePreset(initialSceneState(), 'nope').sizePresetId).toBe('scene');
  });
});

describe('export formats', () => {
  it('offers scene PNG, transparent PNG, JPG and WebP', () => {
    expect(SCENE_EXPORT_FORMATS.map((f) => f.id)).toEqual([
      'png-scene',
      'png-transparent',
      'jpeg-scene',
      'webp-scene',
    ]);
    expect(SCENE_EXPORT_FORMATS.every((f) => isSceneExportFormat(f.id))).toBe(true);
    expect(isSceneExportFormat('gif')).toBe(false);
  });

  it('only treats the explicit transparent option as transparent', () => {
    expect(isTransparentExport('png-transparent')).toBe(true);
    expect(isTransparentExport('png-scene')).toBe(false);
    expect(isTransparentExport('jpeg-scene')).toBe(false);
    expect(isTransparentExport('webp-scene')).toBe(false);
  });

  it('falls back from WebP to PNG when the browser cannot encode it', () => {
    expect(normalizeSceneFormat('webp-scene', false)).toBe('png-scene');
    expect(normalizeSceneFormat('webp-scene', true)).toBe('webp-scene');
    const state = setSceneFormat(initialSceneState(), 'webp-scene', false);
    expect(state.format).toBe('png-scene');
  });

  it('builds a filename that carries the scene, size and extension', () => {
    expect(sceneExportFileName('free-food-fresh', 'story', 'jpeg-scene')).toBe(
      'smartcutai-free-food-fresh-1080x1920.jpg',
    );
    expect(sceneExportFileName('free-food-fresh', 'scene', 'png-transparent')).toBe(
      'smartcutai-free-food-fresh-1600x1200.png',
    );
    expect(sceneExportFileName('', 'scene', 'png-scene')).toBe('smartcutai-scene-1600x1200.png');
    expect(sceneFormatInfo('webp-scene').mime).toBe('image/webp');
  });
});

describe('render key', () => {
  it('changes when the scene, adjustments, size or product change', () => {
    const base = initialSceneState();
    const key = sceneRenderKey(base, 800, 600, 1);
    expect(sceneRenderKey(base, 800, 600, 1)).toBe(key);
    expect(sceneRenderKey(selectScene(base, 'free-food-fresh'), 800, 600, 1)).not.toBe(key);
    expect(sceneRenderKey(updateAdjustments(base, { scale: 1.2 }), 800, 600, 1)).not.toBe(key);
    expect(sceneRenderKey(base, 400, 300, 1)).not.toBe(key);
    expect(sceneRenderKey(base, 800, 600, 2)).not.toBe(key);
    expect(sceneRenderKey(setBackdrop(base, '#000000'), 800, 600, 1)).not.toBe(key);
    expect(
      sceneRenderKey(
        { ...base, adjustments: updateShadow(base, { angle: 45 }).adjustments },
        800,
        600,
        1,
      ),
    ).not.toBe(key);
    expect(
      sceneRenderKey(
        { ...base, adjustments: updateShadow(base, { base: 0.8 }).adjustments },
        800,
        600,
        1,
      ),
    ).not.toBe(key);
  });
});
