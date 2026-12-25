// Crop and resize helpers for the Photo editor. The geometry is pure so the
// clamping rules are unit-tested; the canvas helpers only run in the browser.

import { PREVIEW_MAX_SIDE, previewSize } from './composite';

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface UnitRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export const MIN_CROP_SIDE = 8;
export const MIN_EDIT_SIDE = 16;
export const MAX_EDIT_SIDE = 8192;
/** How far the product may be dragged from its centred position, as a fraction
 *  of the canvas size. Keeps part of the cut-out inside the frame. */
export const MAX_PRODUCT_OFFSET = 0.35;

/** Computes the tight bounding box of non-transparent pixels in an alpha channel.
 *  Returns null if the alpha channel is fully transparent. */
export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function computeAlphaBBox(
  alpha: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  threshold = 1,
): BoundingBox | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const rowStart = y * width;
    for (let x = 0; x < width; x++) {
      if (alpha[rowStart + x] >= threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return null; // Fully transparent
  }

  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}

export function clampProductOffset(x: number, y: number, max = MAX_PRODUCT_OFFSET): { x: number; y: number } {
  const safe = (value: number): number => (Number.isFinite(value) ? Math.min(max, Math.max(-max, value)) : 0);
  return { x: safe(x), y: safe(y) };
}

/** Copies the cut-out onto an equally sized canvas, shifted by a fraction of
 *  its own size. Used only at export time, so the source stays non-destructive. */
export function offsetCanvas(source: HTMLCanvasElement, x: number, y: number): HTMLCanvasElement {
  const offset = clampProductOffset(x, y);
  if (offset.x === 0 && offset.y === 0) return source;
  const out = document.createElement('canvas');
  out.width = source.width;
  out.height = source.height;
  const ctx = out.getContext('2d');
  if (!ctx) return source;
  ctx.drawImage(source, Math.round(offset.x * source.width), Math.round(offset.y * source.height));
  return out;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function int(value: number, fallback = 0): number {
  return Number.isFinite(value) ? Math.round(value) : fallback;
}

/** Keeps a crop rectangle inside the image and at least `minSide` pixels wide. */
export function clampCropRect(
  rect: CropRect,
  imageWidth: number,
  imageHeight: number,
  minSide = MIN_CROP_SIDE,
): CropRect {
  const width = Math.max(1, int(imageWidth));
  const height = Math.max(1, int(imageHeight));
  const minWidth = Math.min(width, Math.max(1, int(minSide, 1)));
  const minHeight = Math.min(height, Math.max(1, int(minSide, 1)));
  const w = clamp(int(rect.width, minWidth), minWidth, width);
  const h = clamp(int(rect.height, minHeight), minHeight, height);
  return {
    x: clamp(int(rect.x), 0, width - w),
    y: clamp(int(rect.y), 0, height - h),
    width: w,
    height: h,
  };
}

/** Converts a 0–1 selection (drag on a preview) to image pixels. */
export function cropRectFromUnit(
  unit: UnitRect,
  imageWidth: number,
  imageHeight: number,
): CropRect {
  const width = Math.max(1, int(imageWidth));
  const height = Math.max(1, int(imageHeight));
  return clampCropRect(
    {
      x: unit.x * width,
      y: unit.y * height,
      width: unit.width * width,
      height: unit.height * height,
    },
    width,
    height,
  );
}

/** The inverse of `cropRectFromUnit`, for positioning the drag box. */
export function unitRectFromCrop(
  rect: CropRect,
  imageWidth: number,
  imageHeight: number,
): UnitRect {
  const width = Math.max(1, int(imageWidth));
  const height = Math.max(1, int(imageHeight));
  const safe = clampCropRect(rect, width, height);
  return {
    x: safe.x / width,
    y: safe.y / height,
    width: safe.width / width,
    height: safe.height / height,
  };
}

/** Scales both sides by `percent` and keeps the result within the edit limit. */
export function resizeSize(
  width: number,
  height: number,
  percent: number,
  maxSide = MAX_EDIT_SIDE,
): Size {
  const baseWidth = Math.max(1, int(width));
  const baseHeight = Math.max(1, int(height));
  const scale = Number.isFinite(percent) ? clamp(percent, 1, 400) / 100 : 1;
  let nextWidth = Math.max(MIN_EDIT_SIDE, Math.round(baseWidth * scale));
  let nextHeight = Math.max(MIN_EDIT_SIDE, Math.round(baseHeight * scale));
  const longest = Math.max(nextWidth, nextHeight);
  if (longest > maxSide) {
    const factor = maxSide / longest;
    nextWidth = Math.max(MIN_EDIT_SIDE, Math.round(nextWidth * factor));
    nextHeight = Math.max(MIN_EDIT_SIDE, Math.round(nextHeight * factor));
  }
  return { width: nextWidth, height: nextHeight };
}

/** Clamps an explicit width/height pair to the editable range. */
export function clampEditSize(
  width: number,
  height: number,
  maxSide = MAX_EDIT_SIDE,
): Size {
  let nextWidth = clamp(int(width, MIN_EDIT_SIDE), MIN_EDIT_SIDE, maxSide);
  let nextHeight = clamp(int(height, MIN_EDIT_SIDE), MIN_EDIT_SIDE, maxSide);
  const longest = Math.max(nextWidth, nextHeight);
  if (longest > maxSide) {
    const factor = maxSide / longest;
    nextWidth = Math.max(MIN_EDIT_SIDE, Math.round(nextWidth * factor));
    nextHeight = Math.max(MIN_EDIT_SIDE, Math.round(nextHeight * factor));
  }
  return { width: nextWidth, height: nextHeight };
}

/** Width-driven resize, optionally keeping the current aspect ratio. */
export function resizeToWidth(
  width: number,
  height: number,
  targetWidth: number,
  keepAspect: boolean,
  maxSide = MAX_EDIT_SIDE,
): Size {
  const baseWidth = Math.max(1, int(width));
  const baseHeight = Math.max(1, int(height));
  const nextWidth = clamp(int(targetWidth, baseWidth), MIN_EDIT_SIDE, maxSide);
  if (!keepAspect) return { width: nextWidth, height: baseHeight };
  const nextHeight = Math.max(MIN_EDIT_SIDE, Math.round((baseHeight / baseWidth) * nextWidth));
  return resizeSize(nextWidth, nextHeight, 100, maxSide);
}

/** Height-driven resize, optionally keeping the current aspect ratio. */
export function resizeToHeight(
  width: number,
  height: number,
  targetHeight: number,
  keepAspect: boolean,
  maxSide = MAX_EDIT_SIDE,
): Size {
  const baseWidth = Math.max(1, int(width));
  const baseHeight = Math.max(1, int(height));
  const nextHeight = clamp(int(targetHeight, baseHeight), MIN_EDIT_SIDE, maxSide);
  if (!keepAspect) return { width: baseWidth, height: nextHeight };
  const nextWidth = Math.max(MIN_EDIT_SIDE, Math.round((baseWidth / baseHeight) * nextHeight));
  return resizeSize(nextWidth, nextHeight, 100, maxSide);
}

/** Copies a rectangle of RGBA pixels into a new ImageData. */
export function cropImageData(image: ImageData, rect: CropRect): ImageData {
  const safe = clampCropRect(rect, image.width, image.height);
  const out = new ImageData(safe.width, safe.height);
  for (let row = 0; row < safe.height; row += 1) {
    const from = ((safe.y + row) * image.width + safe.x) * 4;
    const to = row * safe.width * 4;
    out.data.set(image.data.subarray(from, from + safe.width * 4), to);
  }
  return out;
}

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not create a 2D canvas context');
  return ctx;
}

export function canvasFromImageData(image: ImageData): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  context(canvas).putImageData(image, 0, 0);
  return canvas;
}

export function cropCanvas(source: HTMLCanvasElement, rect: CropRect): HTMLCanvasElement {
  const safe = clampCropRect(rect, source.width, source.height);
  const canvas = document.createElement('canvas');
  canvas.width = safe.width;
  canvas.height = safe.height;
  context(canvas).drawImage(
    source,
    safe.x,
    safe.y,
    safe.width,
    safe.height,
    0,
    0,
    safe.width,
    safe.height,
  );
  return canvas;
}

export function resizeCanvas(
  source: HTMLCanvasElement,
  width: number,
  height: number,
): HTMLCanvasElement {
  const target = clampEditSize(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = target.width;
  canvas.height = target.height;
  const ctx = context(canvas);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export function resizeImageData(image: ImageData, width: number, height: number): ImageData {
  const canvas = resizeCanvas(canvasFromImageData(image), width, height);
  return context(canvas).getImageData(0, 0, canvas.width, canvas.height);
}

/** A ≤`maxSide` preview that never upscales, built from an edited result. */
export function previewCanvas(source: HTMLCanvasElement, maxSide = PREVIEW_MAX_SIDE): HTMLCanvasElement {
  const size = previewSize(source.width, source.height, maxSide);
  if (size.width === source.width && size.height === source.height) return source;
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = context(canvas);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Crops a canvas to the tight bounding box of its alpha channel.
 *  Returns the cropped canvas and the bounding box used.
 *  If the canvas is fully transparent, returns the original canvas and null. */
export function cropCanvasToAlphaBBox(
  source: HTMLCanvasElement,
  threshold = 1,
): { canvas: HTMLCanvasElement; bbox: BoundingBox | null } {
  const alpha = alphaBytesFromCanvas(source);
  const bbox = computeAlphaBBox(alpha, source.width, source.height, threshold);
  if (!bbox) {
    return { canvas: source, bbox: null };
  }
  const cropped = cropCanvas(source, bbox);
  return { canvas: cropped, bbox };
}

/** Alpha floor used to ignore a washed whole-frame ghost when sizing the
 *  product layer. The ghost mask sits around 0.5–0.73, while the product core
 *  is near opaque, so 0.8 keeps the contour and drops the background haze. */
export const PRODUCT_BBOX_ALPHA_THRESHOLD = 204;

/** The alpha channel as one byte per pixel, the shape retouch/mask code uses. */
export function alphaBytesFromCanvas(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const { data } = context(canvas).getImageData(0, 0, canvas.width, canvas.height);
  const alpha = new Uint8ClampedArray(canvas.width * canvas.height);
  for (let i = 0, p = 3; i < alpha.length; i += 1, p += 4) alpha[i] = data[p];
  return alpha;
}
