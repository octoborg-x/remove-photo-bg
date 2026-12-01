// Global finishing effects: a normalised vignette and deterministic film grain.
// Both preserve alpha, so a transparent export keeps its empty corners.

/** Fixed seed: preview and export share the same grain pattern family. */
export const GRAIN_SEED = 0x51ed;

/** Grain cells per long side, so grain scale follows the image, not the pixels. */
export const GRAIN_GRID = 1000;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Multiplicative shade for one pixel: 1 at the centre, less toward the corners.
 * Coordinates are normalised so preview and export match.
 */
export function vignetteFactor(
  x: number,
  y: number,
  width: number,
  height: number,
  amount: number,
  centerX = 0.5,
  centerY = 0.5,
): number {
  if (amount <= 0) return 1;
  const nx = width > 1 ? x / (width - 1) : 0.5;
  const ny = height > 1 ? y / (height - 1) : 0.5;
  const dx = (nx - centerX) / 0.5;
  const dy = (ny - centerY) / 0.5;
  const radius = Math.sqrt(dx * dx + dy * dy) / Math.SQRT2;
  const falloff = smoothstep(0.35, 1, radius);
  return 1 - (amount / 100) * 0.6 * falloff;
}

export function applyVignette(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  amount: number,
  centerX = 0.5,
  centerY = 0.5,
  out: Uint8ClampedArray = new Uint8ClampedArray(data.length),
): Uint8ClampedArray {
  if (amount <= 0) {
    out.set(data);
    return out;
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const factor = vignetteFactor(x, y, width, height, amount, centerX, centerY);
      out[i] = data[i] * factor;
      out[i + 1] = data[i + 1] * factor;
      out[i + 2] = data[i + 2] * factor;
      out[i + 3] = data[i + 3];
    }
  }
  return out;
}

/** Stable signed noise in [-1, 1] for one grain cell. */
export function grainNoise(x: number, y: number, seed = GRAIN_SEED): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ (seed | 0);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

/** Grain cell size in pixels for a given surface; keeps grain visually stable. */
export function grainStep(width: number, height: number): number {
  return Math.max(1, Math.round(Math.max(width, height) / GRAIN_GRID));
}

export function applyGrain(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  amount: number,
  seed = GRAIN_SEED,
  out: Uint8ClampedArray = new Uint8ClampedArray(data.length),
): Uint8ClampedArray {
  if (amount <= 0) {
    out.set(data);
    return out;
  }
  const step = grainStep(width, height);
  const amplitude = (amount / 100) * 24;
  for (let y = 0; y < height; y++) {
    const cellY = Math.floor(y / step);
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const alpha = data[i + 3];
      if (alpha === 0) {
        out[i] = data[i];
        out[i + 1] = data[i + 1];
        out[i + 2] = data[i + 2];
        out[i + 3] = 0;
        continue;
      }
      const noise = grainNoise(Math.floor(x / step), cellY, seed) * amplitude * (alpha / 255);
      out[i] = data[i] + noise;
      out[i + 1] = data[i + 1] + noise;
      out[i + 2] = data[i + 2] + noise;
      out[i + 3] = alpha;
    }
  }
  return out;
}
