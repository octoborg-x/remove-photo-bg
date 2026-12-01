// Alpha-aware subject lighting. Everything here is a restrained 2D compositing
// approximation, not physically based relighting: it adds light to pixels the
// cut-out already covers and never paints outside the silhouette.

import { boxBlurAlpha } from '../shadow';
import { lightingIsNeutral, type LightingControls } from './effect-types';

const LUM_R = 0.2126;
const LUM_G = 0.7152;
const LUM_B = 0.0722;

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * Width of the rim band in pixels. Scaled with the surface so a 960 px preview
 * and a 1920 px export get a visually comparable edge instead of a hairline on
 * one and a fat outline on the other.
 */
export function rimRadius(width: number, height: number): number {
  return Math.max(1, Math.min(6, Math.round(Math.min(width, height) / 420)));
}

/** Narrow band just inside the silhouette: original alpha minus a blurred copy. */
export function rimBand(
  alpha: Uint8ClampedArray,
  width: number,
  height: number,
): Uint8ClampedArray {
  const blurred = boxBlurAlpha(alpha, width, height, rimRadius(width, height));
  const band = new Uint8ClampedArray(alpha.length);
  for (let i = 0; i < alpha.length; i++) {
    const edge = alpha[i] - blurred[i];
    band[i] = edge > 0 ? edge : 0;
  }
  return band;
}

/**
 * Applies the lighting overlays to straight RGBA bytes. Alpha is copied through
 * unchanged, and transparent pixels are left alone.
 */
export function applyLighting(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  lighting: LightingControls,
  out: Uint8ClampedArray = new Uint8ClampedArray(data.length),
): Uint8ClampedArray {
  if (lightingIsNeutral(lighting)) {
    out.set(data);
    return out;
  }

  const soft = lighting.softLight / 100;
  const warm = lighting.warmLight / 100;
  const cool = lighting.coolLight / 100;
  const rim = lighting.rimLight / 100;
  let band: Uint8ClampedArray | null = null;
  if (rim > 0) {
    const alpha = new Uint8ClampedArray(width * height);
    for (let p = 0; p < alpha.length; p++) alpha[p] = data[p * 4 + 3];
    band = rimBand(alpha, width, height);
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const i = p * 4;
      const alpha = data[i + 3];
      if (alpha === 0) {
        out[i] = data[i];
        out[i + 1] = data[i + 1];
        out[i + 2] = data[i + 2];
        out[i + 3] = 0;
        continue;
      }

      let r = data[i];
      let g = data[i + 1];
      let b = data[i + 2];

      if (soft > 0) {
        const dx = x / width - 0.38;
        const dy = y / height - 0.3;
        const distance = Math.sqrt(dx * dx + dy * dy) / 0.85;
        const falloff = clamp01(1 - distance) * soft * 0.3;
        r += (255 - r) * falloff;
        g += (255 - g) * falloff;
        b += (255 - b) * falloff;
      }

      const luma = clamp01((LUM_R * r + LUM_G * g + LUM_B * b) / 255);
      if (warm > 0) {
        const weight = luma * warm;
        r += weight * 38;
        g += weight * 16;
        b -= weight * 8;
      }
      if (cool > 0) {
        const weight = (1 - luma) * cool;
        b += weight * 38;
        g += weight * 10;
        r -= weight * 12;
      }
      if (band && rim > 0) {
        const edge = (band[p] / 255) * (alpha / 255) * rim * 0.85;
        r += (255 - r) * edge;
        g += (255 - g) * edge;
        b += (255 - b) * edge;
      }

      out[i] = Math.round(clamp01(r / 255) * 255);
      out[i + 1] = Math.round(clamp01(g / 255) * 255);
      out[i + 2] = Math.round(clamp01(b / 255) * 255);
      out[i + 3] = alpha;
    }
  }

  return out;
}
