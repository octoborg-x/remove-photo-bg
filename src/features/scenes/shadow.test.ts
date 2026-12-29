import { describe, it, expect } from 'vitest';
import {
  SHADOW_MASK_MAX_SIDE,
  boxBlurAlpha,
  shadowColorRgb,
  shadowMaskRgba,
  shadowMaskScale,
} from './shadow';

const sum = (values: ArrayLike<number>): number => {
  let total = 0;
  for (let i = 0; i < values.length; i++) total += values[i];
  return total;
};

describe('boxBlurAlpha', () => {
  it('is an identity at radius 0', () => {
    const alpha = new Uint8ClampedArray([0, 64, 128, 255]);
    const out = boxBlurAlpha(alpha, 2, 2, 0);
    expect(Array.from(out)).toEqual([0, 64, 128, 255]);
  });

  it('keeps a constant plane constant (edge clamping)', () => {
    const width = 8;
    const height = 8;
    const alpha = new Uint8ClampedArray(width * height).fill(200);
    const out = boxBlurAlpha(alpha, width, height, 3);
    for (const value of out) expect(value).toBeCloseTo(200, 0);
  });

  it('spreads an impulse while keeping the total alpha', () => {
    const width = 21;
    const height = 21;
    const alpha = new Uint8ClampedArray(width * height);
    const center = 10 * width + 10;
    alpha[center] = 255;
    const out = boxBlurAlpha(alpha, width, height, 3);
    expect(out[center]).toBeLessThan(255);
    expect(out[center]).toBeGreaterThan(0);
    expect(out[center - 1]).toBeGreaterThan(0);
    expect(out[center + 1]).toBeGreaterThan(0);
    // 8-bit rounding scatters a little mass; the blur must stay in the same
    // range instead of amplifying or erasing the silhouette.
    expect(sum(out)).toBeGreaterThan(200);
    expect(sum(out)).toBeLessThan(300);
  });

  it('handles a radius larger than the plane without crashing', () => {
    const alpha = new Uint8ClampedArray([255, 0, 0, 0]);
    const out = boxBlurAlpha(alpha, 2, 2, 50);
    expect(out).toHaveLength(4);
    expect(sum(out)).toBeGreaterThan(200);
    expect(sum(out)).toBeLessThan(300);
  });

  it('returns an empty plane for empty input', () => {
    expect(boxBlurAlpha(new Uint8ClampedArray(0), 0, 0, 4)).toHaveLength(0);
  });
});

describe('shadowMaskRgba', () => {
  it('paints black pixels whose alpha is the blurred silhouette', () => {
    const width = 9;
    const height = 9;
    const alpha = new Uint8ClampedArray(width * height);
    alpha.fill(255, 3 * width + 3, 6 * width + 6);
    const rgba = shadowMaskRgba(alpha, width, height, 1);
    expect(rgba).toHaveLength(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      expect(rgba[i * 4]).toBe(0);
      expect(rgba[i * 4 + 1]).toBe(0);
      expect(rgba[i * 4 + 2]).toBe(0);
    }
    const center = (4 * width + 4) * 4 + 3;
    const corner = 3;
    expect(rgba[center]).toBeGreaterThan(0);
    expect(rgba[corner]).toBe(0);
  });

  it('tints the shadow with the chosen colour and keeps alpha from the silhouette', () => {
    const width = 5;
    const height = 5;
    const alpha = new Uint8ClampedArray(width * height);
    alpha.fill(255);
    const rgba = shadowMaskRgba(alpha, width, height, 0, '#ff8800');
    expect(rgba[0]).toBe(255);
    expect(rgba[1]).toBe(136);
    expect(rgba[2]).toBe(0);
    expect(rgba[3]).toBe(255);
  });
});

describe('shadowColorRgb', () => {
  it('parses a six-digit hex colour', () => {
    expect(shadowColorRgb('#3a7bd5')).toEqual({ r: 58, g: 123, b: 213 });
  });

  it('falls back to black for an invalid colour', () => {
    expect(shadowColorRgb('red')).toEqual({ r: 0, g: 0, b: 0 });
    expect(shadowColorRgb('')).toEqual({ r: 0, g: 0, b: 0 });
  });
});

describe('shadowMaskScale', () => {
  it('keeps small products at 1:1', () => {
    expect(shadowMaskScale(200, 150)).toBe(1);
  });

  it('caps large products to the mask limit', () => {
    const scale = shadowMaskScale(4000, 3000);
    expect(scale).toBeLessThan(1);
    expect(4000 * scale).toBeLessThanOrEqual(SHADOW_MASK_MAX_SIDE + 1);
  });
});
