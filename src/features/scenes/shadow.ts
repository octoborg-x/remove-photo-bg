// Shadow masks derived from the product's alpha channel.
//
// The compositor renders the cut-out's silhouette, then blurs its alpha here and
// paints that mask black. Doing the blur in plain JS (three box passes ≈ a
// Gaussian) keeps the shadow identical in the worker and on the main thread, and
// keeps it testable without a canvas. It is also much cheaper than a full
// per-pixel Gaussian on a large surface: the mask is built at a bounded size.

/** Maximum side of the shadow mask; larger products are downscaled first. */
export const SHADOW_MASK_MAX_SIDE = 384;

/** Default number of box passes; three approximate a Gaussian closely enough. */
export const SHADOW_BLUR_PASSES = 3;

/**
 * Separable box blur of an 8-bit alpha plane. `radius` is in mask pixels and is
 * clamped to the plane's smaller side. Edge samples clamp to the border, so the
 * silhouette does not fade out at the frame edge.
 */
export function boxBlurAlpha(
  alpha: Uint8ClampedArray | Float32Array,
  width: number,
  height: number,
  radius: number,
  passes = SHADOW_BLUR_PASSES,
): Uint8ClampedArray {
  const length = width * height;
  if (length <= 0) return new Uint8ClampedArray(0);
  const out = new Uint8ClampedArray(length);
  if (radius <= 0 || passes <= 0) {
    for (let i = 0; i < length; i++) out[i] = alpha[i];
    return out;
  }
  const r = Math.min(Math.floor(radius), Math.max(0, Math.min(width, height) - 1));
  if (r <= 0) {
    for (let i = 0; i < length; i++) out[i] = alpha[i];
    return out;
  }

  const src = new Float32Array(length);
  for (let i = 0; i < length; i++) src[i] = alpha[i];
  const dst = new Float32Array(length);
  const window = r * 2 + 1;

  for (let pass = 0; pass < passes; pass++) {
    // Horizontal pass: src -> dst
    for (let y = 0; y < height; y++) {
      const row = y * width;
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[row + Math.min(width - 1, Math.max(0, k))];
      for (let x = 0; x < width; x++) {
        dst[row + x] = sum / window;
        const add = src[row + Math.min(width - 1, x + r + 1)];
        const drop = src[row + Math.max(0, x - r)];
        sum += add - drop;
      }
    }
    // Vertical pass: dst -> src
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += dst[Math.min(height - 1, Math.max(0, k)) * width + x];
      for (let y = 0; y < height; y++) {
        src[y * width + x] = sum / window;
        const add = dst[Math.min(height - 1, y + r + 1) * width + x];
        const drop = dst[Math.max(0, y - r) * width + x];
        sum += add - drop;
      }
    }
  }

  for (let i = 0; i < length; i++) out[i] = src[i];
  return out;
}

/**
 * RGBA pixels for a black shadow: the blurred silhouette in the alpha channel.
 * The mask is at the product's aspect ratio, so the shadow follows the subject
 * instead of a rectangle around it.
 */
export function shadowMaskRgba(
  alpha: Uint8ClampedArray | Float32Array,
  width: number,
  height: number,
  radius: number,
): Uint8ClampedArray {
  const blurred = boxBlurAlpha(alpha, width, height, radius);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < blurred.length; i++) {
    rgba[i * 4] = 0;
    rgba[i * 4 + 1] = 0;
    rgba[i * 4 + 2] = 0;
    rgba[i * 4 + 3] = blurred[i];
  }
  return rgba;
}

/** Downscale factor that keeps the shadow mask within `SHADOW_MASK_MAX_SIDE`. */
export function shadowMaskScale(width: number, height: number): number {
  const longest = Math.max(width, height);
  return longest > SHADOW_MASK_MAX_SIDE ? SHADOW_MASK_MAX_SIDE / longest : 1;
}
