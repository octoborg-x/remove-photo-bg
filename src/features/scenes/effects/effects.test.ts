import { describe, it, expect } from 'vitest';
import {
  DEFAULT_FINISHING,
  DEFAULT_LIGHTING,
  DEFAULT_TONE,
  defaultEffects,
  effectsAreNeutral,
  type SceneEffectsState,
} from './effect-types';
import { LOOK_PRESETS, lookById } from './effect-presets';
import {
  applyLook,
  clampEffects,
  effectsLookLabel,
  effectsRenderKey,
  resetAllEffects,
  resetEffect,
  setEffectsEnabled,
  setFinishing,
  setLighting,
  setTone,
} from './effect-state';
import { applyTone } from './tone';
import { applyLighting, rimBand, rimRadius } from './lighting';
import { applyGrain, applyVignette, grainNoise } from './finishing';
import {
  applyEffectsLook,
  initialSceneState,
  resetSceneEffects,
  sceneRenderKey,
  selectScene,
  updateAdjustments,
  updateEffectsTone,
  updateShadow,
} from '../scene-editor';

function rgba(...values: number[]): Uint8ClampedArray {
  return new Uint8ClampedArray(values);
}

function solid(width: number, height: number, r: number, g: number, b: number, a = 255) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return data;
}

function pixelAt(data: Uint8ClampedArray, width: number, x: number, y: number): number[] {
  const i = (y * width + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
}

function tone(patch: Partial<typeof DEFAULT_TONE>) {
  return { ...DEFAULT_TONE, ...patch };
}

function lighting(patch: Partial<typeof DEFAULT_LIGHTING>) {
  return { ...DEFAULT_LIGHTING, ...patch };
}

describe('effect defaults', () => {
  it('starts neutral, enabled and without an active look', () => {
    const effects = defaultEffects();
    expect(effects.enabled).toBe(true);
    expect(effects.activeLookId).toBeNull();
    expect(effects.tone).toEqual(DEFAULT_TONE);
    expect(effects.lighting).toEqual(DEFAULT_LIGHTING);
    expect(effects.finishing).toEqual(DEFAULT_FINISHING);
    expect(effectsAreNeutral(effects)).toBe(true);
  });

  it('treats disabled effects as neutral even with values set', () => {
    const effects = setEffectsEnabled(applyLook(defaultEffects(), 'cinematic'), false);
    expect(effectsAreNeutral(effects)).toBe(true);
    expect(effects.tone.contrast).toBe(lookById('cinematic')!.tone.contrast);
  });
});

describe('effect clamping', () => {
  it('clamps every value into its supported range', () => {
    const effects = clampEffects({
      enabled: 'yes' as unknown as boolean,
      activeLookId: 'not-a-look',
      tone: { ...DEFAULT_TONE, exposure: 999, contrast: -999 },
      lighting: { ...DEFAULT_LIGHTING, softLight: -50, rimLight: 500 },
      finishing: { ...DEFAULT_FINISHING, vignette: 500, grain: -1, vignetteCenterX: 5 },
    });
    expect(effects.enabled).toBe(true);
    expect(effects.activeLookId).toBeNull();
    expect(effects.tone.exposure).toBe(100);
    expect(effects.tone.contrast).toBe(-100);
    expect(effects.lighting.softLight).toBe(0);
    expect(effects.lighting.rimLight).toBe(100);
    expect(effects.finishing.vignette).toBe(100);
    expect(effects.finishing.grain).toBe(0);
    expect(effects.finishing.vignetteCenterX).toBe(1);
  });

  it('clamps partial patches and rejects non-finite input', () => {
    const effects = setTone(defaultEffects(), { exposure: Number.NaN, contrast: 400 });
    expect(effects.tone.exposure).toBe(0);
    expect(effects.tone.contrast).toBe(100);
  });
});

describe('look presets', () => {
  it('ships the eight documented professional looks', () => {
    expect(LOOK_PRESETS.map((preset) => preset.id)).toEqual([
      'clean-studio',
      'soft-editorial',
      'warm-golden',
      'cinematic',
      'matte-film',
      'high-key',
      'low-key',
      'monochrome',
    ]);
  });

  it('applies a complete baseline and enables effects', () => {
    const effects = setEffectsEnabled(defaultEffects(), false);
    const applied = applyLook(effects, 'warm-golden');
    const preset = lookById('warm-golden')!;
    expect(applied.enabled).toBe(true);
    expect(applied.activeLookId).toBe('warm-golden');
    expect(applied.tone).toEqual(preset.tone);
    expect(applied.lighting).toEqual(preset.lighting);
    expect(applied.finishing).toEqual(preset.finishing);
    expect(effectsLookLabel(applied)).toBe('Golden Hour');
  });

  it('makes Black & White fully desaturating', () => {
    const effects = applyLook(defaultEffects(), 'monochrome');
    expect(effects.tone.saturation).toBe(-100);
  });

  it('ignores unknown look ids without changing state', () => {
    const effects = applyLook(defaultEffects(), 'nope');
    expect(effects).toEqual(defaultEffects());
    expect(applyLook(effects, 'nope')).toBe(effects);
  });

  it('marks a look custom after a manual edit, and re-selects it when values match', () => {
    const applied = applyLook(defaultEffects(), 'cinematic');
    const edited = setTone(applied, { exposure: 40 });
    expect(edited.activeLookId).toBeNull();
    expect(effectsLookLabel(edited)).toBe('Custom');

    const unchanged = setTone(applied, { exposure: applied.tone.exposure });
    expect(unchanged.activeLookId).toBe('cinematic');
  });
});

describe('effect reducers', () => {
  it('keeps values when the master switch is turned off', () => {
    const applied = applyLook(defaultEffects(), 'matte-film');
    const off = setEffectsEnabled(applied, false);
    expect(off.tone).toEqual(applied.tone);
    expect(off.lighting).toEqual(applied.lighting);
    expect(off.finishing).toEqual(applied.finishing);
    expect(effectsLookLabel(off)).toBe('Off');
  });

  it('resets one control and leaves the others alone', () => {
    const applied = applyLook(defaultEffects(), 'soft-editorial');
    const reset = resetEffect(applied, 'grain');
    expect(reset.finishing.grain).toBe(0);
    expect(reset.finishing.vignette).toBe(applied.finishing.vignette);
    expect(reset.tone).toEqual(applied.tone);
    expect(reset.activeLookId).toBeNull();
  });

  it('ignores an unknown control id', () => {
    const effects = applyLook(defaultEffects(), 'low-key');
    expect(resetEffect(effects, 'bogus')).toBe(effects);
  });

  it('resets all effects to the documented default', () => {
    const applied = applyLook(defaultEffects(), 'high-key');
    expect(resetAllEffects()).toEqual(defaultEffects());
    expect(resetAllEffects()).not.toBe(applied);
  });
});

describe('effects render key', () => {
  it('changes for every visual parameter', () => {
    const base = defaultEffects();
    const key = effectsRenderKey(base);
    expect(effectsRenderKey(defaultEffects())).toBe(key);
    expect(effectsRenderKey(setEffectsEnabled(base, false))).not.toBe(key);
    expect(effectsRenderKey(setTone(base, { exposure: 1 }))).not.toBe(key);
    expect(effectsRenderKey(setTone(base, { contrast: 1 }))).not.toBe(key);
    expect(effectsRenderKey(setTone(base, { highlights: 1 }))).not.toBe(key);
    expect(effectsRenderKey(setTone(base, { shadows: 1 }))).not.toBe(key);
    expect(effectsRenderKey(setTone(base, { temperature: 1 }))).not.toBe(key);
    expect(effectsRenderKey(setTone(base, { tint: 1 }))).not.toBe(key);
    expect(effectsRenderKey(setTone(base, { saturation: 1 }))).not.toBe(key);
    expect(effectsRenderKey(setTone(base, { vibrance: 1 }))).not.toBe(key);
    expect(effectsRenderKey(setLighting(base, { softLight: 1 }))).not.toBe(key);
    expect(effectsRenderKey(setLighting(base, { warmLight: 1 }))).not.toBe(key);
    expect(effectsRenderKey(setLighting(base, { coolLight: 1 }))).not.toBe(key);
    expect(effectsRenderKey(setLighting(base, { rimLight: 1 }))).not.toBe(key);
    expect(effectsRenderKey(setFinishing(base, { vignette: 1 }))).not.toBe(key);
    expect(effectsRenderKey(setFinishing(base, { grain: 1 }))).not.toBe(key);
    expect(effectsRenderKey(setFinishing(base, { vignetteCenterX: 0.4 }))).not.toBe(key);
  });

  it('ignores the preset label because it does not change pixels', () => {
    const base = defaultEffects();
    const labelled: SceneEffectsState = { ...base, activeLookId: 'clean-studio' };
    expect(effectsRenderKey(labelled)).toBe(effectsRenderKey(base));
  });
});

describe('tone transform', () => {
  it('is a no-op at neutral values and returns a new buffer', () => {
    const input = rgba(12, 34, 56, 255, 200, 100, 50, 128);
    const before = Uint8ClampedArray.from(input);
    const out = applyTone(input, DEFAULT_TONE);
    expect(Array.from(out)).toEqual(Array.from(before));
    expect(out).not.toBe(input);
    expect(Array.from(input)).toEqual(Array.from(before));
  });

  it('preserves alpha and never creates pixels from transparent ones', () => {
    const input = rgba(10, 20, 30, 0, 200, 210, 220, 0, 40, 50, 60, 128);
    const out = applyTone(input, tone({ exposure: 80, saturation: -100 }));
    expect(pixelAt(out, 3, 0, 0)[3]).toBe(0);
    expect(pixelAt(out, 3, 1, 0)).toEqual([200, 210, 220, 0]);
    expect(pixelAt(out, 3, 2, 0)[3]).toBe(128);
  });

  it('moves exposure and contrast in the expected direction', () => {
    const mid = rgba(120, 120, 120, 255);
    expect(pixelAt(applyTone(mid, tone({ exposure: 50 })), 1, 0, 0)[0]).toBeGreaterThan(120);
    expect(pixelAt(applyTone(mid, tone({ exposure: -50 })), 1, 0, 0)[0]).toBeLessThan(120);

    const dark = rgba(60, 60, 60, 255);
    const bright = rgba(200, 200, 200, 255);
    expect(pixelAt(applyTone(dark, tone({ contrast: 50 })), 1, 0, 0)[0]).toBeLessThan(60);
    expect(pixelAt(applyTone(bright, tone({ contrast: 50 })), 1, 0, 0)[0]).toBeGreaterThan(200);
  });

  it('warms temperature and cools it at the other end', () => {
    const grey = rgba(128, 128, 128, 255);
    const warm = pixelAt(applyTone(grey, tone({ temperature: 60 })), 1, 0, 0);
    expect(warm[0]).toBeGreaterThan(128);
    expect(warm[2]).toBeLessThan(128);
    const cool = pixelAt(applyTone(grey, tone({ temperature: -60 })), 1, 0, 0);
    expect(cool[0]).toBeLessThan(128);
    expect(cool[2]).toBeGreaterThan(128);
  });

  it('desaturates to a true grey at -100 saturation', () => {
    const out = applyTone(rgba(220, 90, 30, 255), tone({ saturation: -100 }));
    const [r, g, b] = pixelAt(out, 1, 0, 0);
    expect(r).toBe(g);
    expect(g).toBe(b);
  });

  it('lifts shadows and pulls highlights', () => {
    const dark = pixelAt(applyTone(rgba(30, 30, 30, 255), tone({ shadows: 60 })), 1, 0, 0)[0];
    expect(dark).toBeGreaterThan(30);
    const white = pixelAt(applyTone(rgba(245, 245, 245, 255), tone({ highlights: -60 })), 1, 0, 0)[0];
    expect(white).toBeLessThan(245);
  });

  it('clamps extreme values into valid bytes', () => {
    const out = applyTone(rgba(0, 128, 255, 255), tone({ exposure: 100, contrast: 100, temperature: 100 }));
    for (let i = 0; i < out.length; i++) {
      expect(out[i]).toBeGreaterThanOrEqual(0);
      expect(out[i]).toBeLessThanOrEqual(255);
    }
  });
});

describe('lighting', () => {
  it('is a no-op at zero and preserves alpha', () => {
    const input = solid(8, 8, 120, 130, 140);
    const before = Uint8ClampedArray.from(input);
    const out = applyLighting(input, 8, 8, DEFAULT_LIGHTING);
    expect(Array.from(out)).toEqual(Array.from(before));
    expect(Array.from(input)).toEqual(Array.from(before));
  });

  it('never paints outside the alpha silhouette', () => {
    const input = solid(16, 16, 100, 100, 100);
    for (let i = 0; i < input.length; i += 4) input[i + 3] = 0;
    // One opaque pixel in the middle.
    const center = (8 * 16 + 8) * 4;
    input[center + 3] = 255;
    const out = applyLighting(
      input,
      16,
      16,
      lighting({ softLight: 100, warmLight: 100, coolLight: 100, rimLight: 100 }),
    );
    for (let i = 0; i < out.length; i += 4) {
      if (input[i + 3] === 0) {
        expect(out[i + 3]).toBe(0);
        expect([out[i], out[i + 1], out[i + 2]]).toEqual([input[i], input[i + 1], input[i + 2]]);
      }
    }
  });

  it('brightens the subject with soft light without changing alpha', () => {
    const input = solid(32, 32, 110, 110, 110);
    const out = applyLighting(input, 32, 32, lighting({ softLight: 60 }));
    const before = pixelAt(input, 32, 10, 10);
    const after = pixelAt(out, 32, 10, 10);
    expect(after[0]).toBeGreaterThan(before[0]);
    expect(after[3]).toBe(before[3]);
  });

  it('keeps rim light on the narrow edge band', () => {
    const size = 40;
    const input = solid(size, size, 120, 120, 120);
    for (let i = 0; i < input.length; i += 4) input[i + 3] = 0;
    for (let y = 10; y < 30; y++) {
      for (let x = 10; x < 30; x++) {
        input[(y * size + x) * 4 + 3] = 255;
      }
    }
    const out = applyLighting(input, size, size, lighting({ rimLight: 80 }));
    expect(pixelAt(out, size, 10, 20)[0]).toBeGreaterThan(120);
    expect(pixelAt(out, size, 20, 20)[0]).toBe(120);
    expect(pixelAt(out, size, 2, 2)[3]).toBe(0);
  });

  it('scales the rim band with the surface instead of the frame size', () => {
    expect(rimRadius(400, 400)).toBe(1);
    expect(rimRadius(960, 720)).toBe(2);
    expect(rimRadius(1920, 1080)).toBe(3);
    expect(rimRadius(4000, 3000)).toBe(6);
  });

  it('derives the rim band from alpha and keeps it inside the silhouette', () => {
    const size = 20;
    const alpha = new Uint8ClampedArray(size * size);
    for (let y = 5; y < 15; y++) {
      for (let x = 5; x < 15; x++) alpha[y * size + x] = 255;
    }
    const band = rimBand(alpha, size, size);
    expect(band[10 * size + 5]).toBeGreaterThan(0);
    expect(band[10 * size + 10]).toBe(0);
    expect(band[0]).toBe(0);
  });
});

describe('finishing', () => {
  it('leaves the frame untouched at zero', () => {
    const input = solid(9, 9, 80, 90, 100);
    const before = Uint8ClampedArray.from(input);
    expect(Array.from(applyVignette(input, 9, 9, 0))).toEqual(Array.from(before));
    expect(Array.from(applyGrain(input, 9, 9, 0))).toEqual(Array.from(before));
  });

  it('darkens corners more than the centre', () => {
    const input = solid(21, 21, 200, 200, 200);
    const out = applyVignette(input, 21, 21, 70);
    const center = pixelAt(out, 21, 10, 10)[0];
    const corner = pixelAt(out, 21, 0, 0)[0];
    expect(center).toBe(200);
    expect(corner).toBeLessThan(center);
    expect(pixelAt(out, 21, 0, 0)[3]).toBe(255);
  });

  it('produces deterministic grain for a seed and leaves transparency alone', () => {
    const input = solid(16, 16, 128, 128, 128);
    input[3] = 0;
    input[0] = 10;
    input[1] = 20;
    input[2] = 30;
    const a = applyGrain(input, 16, 16, 50, 1234);
    const b = applyGrain(input, 16, 16, 50, 1234);
    const c = applyGrain(input, 16, 16, 50, 4321);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Array.from(a)).not.toEqual(Array.from(c));
    expect(pixelAt(a, 16, 0, 0)).toEqual([10, 20, 30, 0]);
    expect(pixelAt(a, 16, 1, 1)[3]).toBe(255);
  });

  it('keeps the noise in a stable signed range', () => {
    for (let i = 0; i < 100; i++) {
      const value = grainNoise(i, i * 3, 99);
      expect(value).toBeGreaterThanOrEqual(-1);
      expect(value).toBeLessThanOrEqual(1);
    }
  });
});

describe('scene editor integration', () => {
  it('starts with neutral effects', () => {
    expect(initialSceneState().effects).toEqual(defaultEffects());
  });

  it('keeps effects when another scene is selected', () => {
    const applied = applyEffectsLook(initialSceneState(), 'warm-golden');
    const next = selectScene(applied, 'free-food-fresh');
    expect(next.sceneId).toBe('free-food-fresh');
    expect(next.effects).toEqual(applied.effects);
  });

  it('resets effects only, never placement, shadow, scene, backdrop, size or format', () => {
    const state = {
      ...updateShadow(
        updateAdjustments(initialSceneState(), { offsetX: 0.2, scale: 1.3 }),
        { opacity: 0.4 },
      ),
      backdrop: '#101010',
      sizePresetId: 'story',
      format: 'jpeg-scene' as const,
      effects: applyLook(defaultEffects(), 'cinematic'),
    };
    const reset = resetSceneEffects(state);
    expect(reset.effects).toEqual(defaultEffects());
    expect(reset.adjustments).toEqual(state.adjustments);
    expect(reset.sceneId).toBe(state.sceneId);
    expect(reset.backdrop).toBe('#101010');
    expect(reset.sizePresetId).toBe('story');
    expect(reset.format).toBe('jpeg-scene');
  });

  it('includes every effect value in the scene render key', () => {
    const base = initialSceneState();
    const key = sceneRenderKey(base, 800, 600, 1);
    expect(sceneRenderKey(base, 800, 600, 1)).toBe(key);
    expect(sceneRenderKey(applyEffectsLook(base, 'cinematic'), 800, 600, 1)).not.toBe(key);
    expect(sceneRenderKey(updateEffectsTone(base, { exposure: 5 }), 800, 600, 1)).not.toBe(key);
  });
});
