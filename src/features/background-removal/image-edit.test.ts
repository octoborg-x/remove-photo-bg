import { describe, it, expect } from 'vitest';
import {
  MAX_PRODUCT_OFFSET,
  MIN_CROP_SIDE,
  MIN_EDIT_SIDE,
  clampCropRect,
  clampEditSize,
  clampProductOffset,
  cropImageData,
  cropRectFromUnit,
  resizeSize,
  resizeToHeight,
  resizeToWidth,
  unitRectFromCrop,
  computeAlphaBBox,
  type BoundingBox,
} from './image-edit';

describe('clampCropRect', () => {
  it('keeps a rectangle inside the image', () => {
    expect(clampCropRect({ x: -20, y: 90, width: 40, height: 30 }, 100, 100)).toEqual({
      x: 0,
      y: 70,
      width: 40,
      height: 30,
    });
  });

  it('never returns a rectangle smaller than the minimum side', () => {
    const rect = clampCropRect({ x: 10, y: 10, width: 2, height: 3 }, 100, 100);
    expect(rect.width).toBe(MIN_CROP_SIDE);
    expect(rect.height).toBe(MIN_CROP_SIDE);
  });

  it('shrinks the minimum side when the image is smaller than it', () => {
    const rect = clampCropRect({ x: 0, y: 0, width: 99, height: 99 }, 4, 5);
    expect(rect).toEqual({ x: 0, y: 0, width: 4, height: 5 });
  });

  it('rounds fractional input and rejects non-finite values', () => {
    expect(clampCropRect({ x: 3.6, y: 4.2, width: 10.4, height: 9.6 }, 100, 100)).toEqual({
      x: 4,
      y: 4,
      width: 10,
      height: 10,
    });
    expect(clampCropRect({ x: NaN, y: 0, width: 10, height: 10 }, 100, 100).x).toBe(0);
  });

  it('keeps a full-image rectangle untouched', () => {
    expect(clampCropRect({ x: 0, y: 0, width: 800, height: 600 }, 800, 600)).toEqual({
      x: 0,
      y: 0,
      width: 800,
      height: 600,
    });
  });
});

describe('unit crop conversions', () => {
  it('maps a unit rectangle onto pixels', () => {
    expect(cropRectFromUnit({ x: 0.1, y: 0.2, width: 0.5, height: 0.4 }, 1000, 500)).toEqual({
      x: 100,
      y: 100,
      width: 500,
      height: 200,
    });
  });

  it('round-trips through pixel space', () => {
    const unit = { x: 0.25, y: 0.125, width: 0.5, height: 0.75 };
    const pixels = cropRectFromUnit(unit, 800, 600);
    expect(unitRectFromCrop(pixels, 800, 600)).toEqual(unit);
  });

  it('clamps a unit rectangle that overflows the image', () => {
    const rect = cropRectFromUnit({ x: 0.8, y: 0.8, width: 0.5, height: 0.5 }, 100, 100);
    expect(rect.x + rect.width).toBeLessThanOrEqual(100);
    expect(rect.y + rect.height).toBeLessThanOrEqual(100);
  });
});

describe('resize geometry', () => {
  it('scales both sides by the percentage', () => {
    expect(resizeSize(800, 600, 50)).toEqual({ width: 400, height: 300 });
    expect(resizeSize(800, 600, 200)).toEqual({ width: 1600, height: 1200 });
  });

  it('never goes below the minimum edit side', () => {
    const size = resizeSize(40, 20, 10);
    expect(size.width).toBeGreaterThanOrEqual(MIN_EDIT_SIDE);
    expect(size.height).toBeGreaterThanOrEqual(MIN_EDIT_SIDE);
  });

  it('caps the longest side', () => {
    const size = resizeSize(8000, 4000, 400, 8192);
    expect(size.width).toBe(8192);
    expect(size.height).toBe(4096);
  });

  it('derives the height from a target width when the aspect is locked', () => {
    expect(resizeToWidth(1000, 500, 400, true)).toEqual({ width: 400, height: 200 });
    expect(resizeToWidth(1000, 500, 400, false)).toEqual({ width: 400, height: 500 });
  });

  it('derives the width from a target height when the aspect is locked', () => {
    expect(resizeToHeight(1000, 500, 250, true)).toEqual({ width: 500, height: 250 });
    expect(resizeToHeight(1000, 500, 250, false)).toEqual({ width: 1000, height: 250 });
  });

  it('clamps explicit dimensions', () => {
    expect(clampEditSize(5, 99999)).toEqual({ width: MIN_EDIT_SIDE, height: 8192 });
  });
});

describe('clampProductOffset', () => {
  it('clamps the drag to the allowed fraction', () => {
    expect(clampProductOffset(0.1, -0.2)).toEqual({ x: 0.1, y: -0.2 });
    expect(clampProductOffset(5, -5)).toEqual({ x: MAX_PRODUCT_OFFSET, y: -MAX_PRODUCT_OFFSET });
  });

  it('rejects non-finite offsets', () => {
    expect(clampProductOffset(Number.NaN, Number.POSITIVE_INFINITY)).toEqual({ x: 0, y: 0 });
  });
});

describe('cropImageData', () => {
  const data = new Uint8ClampedArray(10 * 8 * 4);
  for (let i = 0; i < data.length; i += 1) data[i] = i % 256;
  const image = new ImageData(data, 10, 8);

  it('copies the requested pixels', () => {
    const out = cropImageData(image, { x: 1, y: 0, width: 8, height: 8 });
    expect(out.width).toBe(8);
    expect(out.height).toBe(8);
    const expected: number[] = [];
    for (let y = 0; y < 8; y += 1) {
      for (let x = 1; x <= 8; x += 1) {
        const p = (y * 10 + x) * 4;
        expected.push(data[p], data[p + 1], data[p + 2], data[p + 3]);
      }
    }
    expect(Array.from(out.data)).toEqual(expected);
  });

  it('does not mutate the source', () => {
    const before = Array.from(image.data);
    cropImageData(image, { x: 0, y: 0, width: 1, height: 1 });
    expect(Array.from(image.data)).toEqual(before);
  });
});

describe('computeAlphaBBox', () => {
  it('finds the bounding box of opaque pixels', () => {
    const alpha = new Uint8ClampedArray(10 * 10);
    // Fill a rectangle from (2, 3) to (7, 6) with opaque pixels
    for (let y = 3; y <= 6; y++) {
      for (let x = 2; x <= 7; x++) {
        alpha[y * 10 + x] = 255;
      }
    }
    const bbox = computeAlphaBBox(alpha, 10, 10);
    expect(bbox).toEqual({ x: 2, y: 3, width: 6, height: 4 });
  });

  it('returns null for fully transparent image', () => {
    const alpha = new Uint8ClampedArray(10 * 10);
    // All zeros
    const bbox = computeAlphaBBox(alpha, 10, 10);
    expect(bbox).toBeNull();
  });

  it('handles threshold parameter', () => {
    const alpha = new Uint8ClampedArray(10 * 10);
    // Fill with semi-transparent pixels
    for (let i = 0; i < alpha.length; i++) {
      alpha[i] = 100;
    }
    // With default threshold (1), should find all pixels
    const bbox1 = computeAlphaBBox(alpha, 10, 10, 1);
    expect(bbox1).toEqual({ x: 0, y: 0, width: 10, height: 10 });
    // With higher threshold, should return null
    const bbox2 = computeAlphaBBox(alpha, 10, 10, 150);
    expect(bbox2).toBeNull();
  });

  it('handles single opaque pixel', () => {
    const alpha = new Uint8ClampedArray(10 * 10);
    alpha[5 * 10 + 5] = 255; // Single pixel at (5, 5)
    const bbox = computeAlphaBBox(alpha, 10, 10);
    expect(bbox).toEqual({ x: 5, y: 5, width: 1, height: 1 });
  });
});
