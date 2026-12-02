import { describe, it, expect } from 'vitest';
import {
  ADJUSTMENT_LIMITS,
  DEFAULT_ADJUSTMENTS,
  SCENE_SIZE_PRESETS,
  backgroundRect,
  clampAdjustments,
  fitWithin,
  productRect,
  resolveOutputSize,
  shadowPlan,
  sizePresetById,
  type SceneAdjustments,
} from './placement';
import type { ScenePlacement, SceneShadow } from './catalog';

const placement: ScenePlacement = { x: 0.5, y: 0.6, maxWidth: 0.4, maxHeight: 0.5 };
const shadow: SceneShadow = { enabled: true, blur: 18, offsetX: 0, offsetY: 12, opacity: 0.25 };
const adjust = (patch: Partial<SceneAdjustments> = {}): SceneAdjustments => ({
  ...DEFAULT_ADJUSTMENTS,
  shadow: { ...DEFAULT_ADJUSTMENTS.shadow },
  ...patch,
});

describe('fitWithin', () => {
  it('preserves the aspect ratio and respects the box', () => {
    const tall = fitWithin(0.5, 200, 400);
    expect(tall.width / tall.height).toBeCloseTo(0.5, 6);
    expect(tall.height).toBeLessThanOrEqual(400);
    expect(tall.width).toBeLessThanOrEqual(200);

    const wide = fitWithin(2, 200, 400);
    expect(wide.width).toBeCloseTo(200, 6);
    expect(wide.height).toBeCloseTo(100, 6);
  });

  it('never returns a zero-sized box for a degenerate aspect', () => {
    const box = fitWithin(0, 200, 400);
    expect(box.width).toBeGreaterThanOrEqual(1);
    expect(box.height).toBeGreaterThanOrEqual(1);
  });
});

describe('productRect', () => {
  it('keeps the product aspect ratio', () => {
    const rect = productRect(placement, adjust(), 1600, 1200, 0.5);
    expect(rect.width / rect.height).toBeCloseTo(0.5, 4);
  });

  it('respects the scene max box', () => {
    const rect = productRect(placement, adjust(), 1600, 1200, 1);
    expect(rect.width).toBeLessThanOrEqual(placement.maxWidth * 1600 + 0.001);
    expect(rect.height).toBeLessThanOrEqual(placement.maxHeight * 1200 + 0.001);
  });

  it('centres the product on the placement', () => {
    const rect = productRect(placement, adjust(), 1000, 1000, 1);
    expect(rect.x + rect.width / 2).toBeCloseTo(500, 3);
    expect(rect.y + rect.height / 2).toBeCloseTo(600, 3);
  });

  it('moves the product with the position offsets', () => {
    const base = productRect(placement, adjust(), 1000, 1000, 1);
    const moved = productRect(placement, adjust({ offsetX: 0.1, offsetY: -0.05 }), 1000, 1000, 1);
    expect(moved.x - base.x).toBeCloseTo(100, 3);
    expect(moved.y - base.y).toBeCloseTo(-50, 3);
  });

  it('scales the product box', () => {
    const base = productRect(placement, adjust(), 1000, 1000, 1);
    const bigger = productRect(placement, adjust({ scale: 1.5 }), 1000, 1000, 1);
    expect(bigger.width).toBeCloseTo(base.width * 1.5, 3);
  });

  it('keeps the product inside the frame when it fits', () => {
    const rect = productRect(placement, adjust({ offsetX: 0.45, offsetY: 0.45 }), 1000, 1000, 1);
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.x + rect.width).toBeLessThanOrEqual(1000.001);
    expect(rect.y + rect.height).toBeLessThanOrEqual(1000.001);
  });
});

describe('clampAdjustments', () => {
  it('clamps offsets, scale and shadow multipliers to their limits', () => {
    const clamped = clampAdjustments(
      adjust({ offsetX: 5, offsetY: -5, scale: 9, shadow: { enabled: true, opacity: 9, blur: -2, offset: 9 } }),
    );
    expect(clamped.offsetX).toBe(ADJUSTMENT_LIMITS.offset);
    expect(clamped.offsetY).toBe(-ADJUSTMENT_LIMITS.offset);
    expect(clamped.scale).toBe(ADJUSTMENT_LIMITS.scaleMax);
    expect(clamped.shadow.opacity).toBe(2);
    expect(clamped.shadow.blur).toBe(0);
    expect(clamped.shadow.offset).toBe(2);
  });

  it('coerces an unknown fit to cover', () => {
    expect(clampAdjustments(adjust({ fit: 'stretch' as never })).fit).toBe('cover');
  });
});

describe('backgroundRect', () => {
  it('cover fills the frame and crops the overflow', () => {
    const rect = backgroundRect('cover', 1600, 1200, 1000, 1000);
    expect(rect.width).toBeGreaterThanOrEqual(1000);
    expect(rect.height).toBeGreaterThanOrEqual(1000);
    expect(rect.width / rect.height).toBeCloseTo(1600 / 1200, 4);
    expect(rect.x).toBeLessThanOrEqual(0);
  });

  it('contain fits the whole image inside the frame', () => {
    const rect = backgroundRect('contain', 1600, 1200, 1000, 1000);
    expect(rect.width).toBeLessThanOrEqual(1000);
    expect(rect.height).toBeLessThanOrEqual(1000);
    expect(rect.width / rect.height).toBeCloseTo(1600 / 1200, 4);
    // A 4:3 image in a square frame is letterboxed vertically, centred.
    expect(rect.x).toBeCloseTo(0, 6);
    expect(rect.y).toBeCloseTo(125, 6);
    const tall = backgroundRect('contain', 800, 1600, 1000, 1000);
    expect(tall.x).toBeCloseTo(250, 6);
    expect(tall.y).toBeCloseTo(0, 6);
  });

  it('falls back to the frame for a missing source size', () => {
    expect(backgroundRect('cover', 0, 0, 1000, 800)).toEqual({ x: 0, y: 0, width: 1000, height: 800 });
  });
});

describe('shadowPlan', () => {
  it('is null when shadows are disabled or the opacity is zero', () => {
    expect(shadowPlan({ ...shadow, enabled: false }, adjust(), { height: 400 })).toBeNull();
    expect(
      shadowPlan(shadow, adjust({ shadow: { ...DEFAULT_ADJUSTMENTS.shadow, enabled: false } }), { height: 400 }),
    ).toBeNull();
    expect(
      shadowPlan(shadow, adjust({ shadow: { ...DEFAULT_ADJUSTMENTS.shadow, opacity: 0 } }), { height: 400 }),
    ).toBeNull();
  });

  it('produces a soft ambient layer and a tighter, darker contact layer', () => {
    const plan = shadowPlan(shadow, adjust(), { height: 600 });
    expect(plan).not.toBeNull();
    const { ambient, contact } = plan!;
    expect(ambient.blur).toBeGreaterThan(contact.blur);
    expect(ambient.opacity).toBeLessThan(contact.opacity);
    expect(ambient.scaleY).toBe(1);
    expect(contact.scaleY).toBeGreaterThan(0);
    expect(contact.scaleY).toBeLessThan(0.3);
    expect(ambient.offsetY).toBeCloseTo(shadow.offsetY, 3);
    expect(contact.offsetY).toBeGreaterThanOrEqual(0);
  });

  it('scales the shadow with the drawn product', () => {
    const small = shadowPlan(shadow, adjust(), { height: 300 })!;
    const large = shadowPlan(shadow, adjust(), { height: 900 })!;
    expect(large.ambient.blur).toBeGreaterThan(small.ambient.blur);
    expect(large.ambient.offsetY).toBeGreaterThan(small.ambient.offsetY);
  });

  it('applies the user multipliers', () => {
    const base = shadowPlan(shadow, adjust(), { height: 600 })!;
    const doubled = shadowPlan(
      shadow,
      adjust({ shadow: { enabled: true, opacity: 2, blur: 2, offset: 2 } }),
      { height: 600 },
    )!;
    expect(doubled.ambient.opacity).toBeCloseTo(base.ambient.opacity * 2, 4);
    expect(doubled.ambient.blur).toBeCloseTo(base.ambient.blur * 2, 4);
    expect(doubled.ambient.offsetY).toBeCloseTo(base.ambient.offsetY * 2, 4);
  });

  it('moves the ambient shadow in both axes and zeroes it at 0%', () => {
    const offsetShadow: SceneShadow = { ...shadow, offsetX: 10, offsetY: 12 };
    const centred = shadowPlan(
      offsetShadow,
      adjust({ shadow: { ...DEFAULT_ADJUSTMENTS.shadow, offset: 0 } }),
      { height: 600 },
    )!;
    expect(centred.ambient.offsetX).toBe(0);
    expect(centred.ambient.offsetY).toBe(0);

    const moved = shadowPlan(
      offsetShadow,
      adjust({ shadow: { ...DEFAULT_ADJUSTMENTS.shadow, offset: 1.5 } }),
      { height: 600 },
    )!;
    expect(moved.ambient.offsetX).toBeCloseTo(15, 4);
    expect(moved.ambient.offsetY).toBeCloseTo(18, 4);
  });
});

describe('export size presets', () => {
  it('defines unique, real resolutions', () => {
    const ids = SCENE_SIZE_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const preset of SCENE_SIZE_PRESETS) {
      expect(preset.width).toBeGreaterThan(0);
      expect(preset.height).toBeGreaterThan(0);
      expect(preset.label).toContain(`${preset.width} × ${preset.height}`);
    }
  });

  it('covers square, portrait, story, landscape and scene ratios', () => {
    const ratios = SCENE_SIZE_PRESETS.map((p) => p.width / p.height);
    expect(ratios).toContain(1);
    expect(ratios.some((r) => r < 1)).toBe(true);
    expect(ratios.some((r) => r > 1)).toBe(true);
  });

  it('resolves the exact requested resolution', () => {
    expect(resolveOutputSize('story')).toEqual({ width: 1080, height: 1920 });
    expect(resolveOutputSize('square')).toEqual({ width: 1080, height: 1080 });
  });

  it('falls back to the first preset for an unknown id', () => {
    expect(sizePresetById('nope').id).toBe(SCENE_SIZE_PRESETS[0].id);
    expect(resolveOutputSize('nope')).toEqual({
      width: SCENE_SIZE_PRESETS[0].width,
      height: SCENE_SIZE_PRESETS[0].height,
    });
  });
});
