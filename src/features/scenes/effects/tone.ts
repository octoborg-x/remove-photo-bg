// Pure tone/colour transform for the product cut-out. Works on straight RGBA
// bytes, returns a new buffer and never touches the source: the compositor's
// temp surface is the only thing that changes.

import { toneIsNeutral, type ToneControls } from './effect-types';

const LUM_R = 0.2126;
const LUM_G = 0.7152;
const LUM_B = 0.0722;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * Applies exposure, contrast, tonal range, white balance and colour.
 * `out` may be the input buffer for the renderer's in-place pass; the public
 * call without it returns a fresh buffer and leaves the input untouched.
 */
export function applyTone(
  data: Uint8ClampedArray,
  tone: ToneControls,
  out: Uint8ClampedArray = new Uint8ClampedArray(data.length),
): Uint8ClampedArray {
  if (toneIsNeutral(tone)) {
    out.set(data);
    return out;
  }

  const exposure = Math.pow(2, tone.exposure / 100);
  const contrast = 1 + tone.contrast / 100;
  const highlights = (tone.highlights / 100) * 0.22;
  const shadows = (tone.shadows / 100) * 0.22;
  const temperature = (tone.temperature / 100) * 0.12;
  const tint = (tone.tint / 100) * 0.08;
  const saturation = 1 + tone.saturation / 100;
  const vibrance = (tone.vibrance / 100) * 0.8;

  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    if (alpha === 0) {
      out[i] = data[i];
      out[i + 1] = data[i + 1];
      out[i + 2] = data[i + 2];
      out[i + 3] = 0;
      continue;
    }

    let r = (data[i] / 255) * exposure;
    let g = (data[i + 1] / 255) * exposure;
    let b = (data[i + 2] / 255) * exposure;

    if (contrast !== 1) {
      r = (r - 0.5) * contrast + 0.5;
      g = (g - 0.5) * contrast + 0.5;
      b = (b - 0.5) * contrast + 0.5;
    }

    if (highlights !== 0 || shadows !== 0) {
      const luma = clamp01(LUM_R * r + LUM_G * g + LUM_B * b);
      const highlightWeight = smoothstep(0.5, 1, luma);
      const shadowWeight = (1 - luma) * (1 - luma);
      const lift = highlights * highlightWeight + shadows * shadowWeight;
      r += lift;
      g += lift;
      b += lift;
    }

    if (temperature !== 0) {
      r += temperature;
      b -= temperature;
    }
    if (tint !== 0) {
      r += tint * 0.5;
      g -= tint;
      b += tint * 0.5;
    }

    const luma = LUM_R * r + LUM_G * g + LUM_B * b;
    if (saturation !== 1) {
      r = luma + (r - luma) * saturation;
      g = luma + (g - luma) * saturation;
      b = luma + (b - luma) * saturation;
    }

    if (vibrance !== 0) {
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const saturationLevel = clamp01(max - min);
      const factor = 1 + vibrance * (1 - saturationLevel);
      r = luma + (r - luma) * factor;
      g = luma + (g - luma) * factor;
      b = luma + (b - luma) * factor;
    }

    out[i] = Math.round(clamp01(r) * 255);
    out[i + 1] = Math.round(clamp01(g) * 255);
    out[i + 2] = Math.round(clamp01(b) * 255);
    out[i + 3] = alpha;
  }

  return out;
}
