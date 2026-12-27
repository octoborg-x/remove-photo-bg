// Canvas drawing for a Smart Scene. The same `drawScene` runs in the module
// worker (OffscreenCanvas) and on the main thread (fallback), so the preview and
// the export are pixel-identical apart from their size.
//
// Order: backdrop → background → ambient shadow → contact shadow → product
// (tone + lighting on a temp surface) → global vignette/grain.
// Shadows are built from the product's own alpha silhouette (see shadow.ts),
// never from a rectangle around the image.

import type { ScenePlacement, SceneShadow } from './catalog';
import {
  anchorShadow,
  backgroundRect,
  productRect,
  shadowPlan,
  type SceneAdjustments,
  type ShadowLayer,
} from './placement';
import { shadowMaskRgba, shadowMaskScale } from './shadow';
import { applyTone } from './effects/tone';
import { applyLighting } from './effects/lighting';
import { GRAIN_SEED, applyGrain, applyVignette } from './effects/finishing';
import {
  lightingIsNeutral,
  toneIsNeutral,
  type SceneEffectsState,
} from './effects/effect-types';

export interface SceneSurface {
  canvas: OffscreenCanvas | HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
}

export type SurfaceFactory = (width: number, height: number) => SceneSurface;

export interface SceneDrawInput {
  width: number;
  height: number;
  product: CanvasImageSource;
  productWidth: number;
  productHeight: number;
  background: CanvasImageSource | null;
  backgroundWidth: number;
  backgroundHeight: number;
  placement: ScenePlacement;
  adjustments: SceneAdjustments;
  shadow: SceneShadow;
  /** Colour behind the background (visible with `contain`, and under JPEG). */
  backdrop: string;
  /** True to leave the scene out entirely and keep the cut-out's alpha. */
  transparent: boolean;
  /** Non-destructive photography effects applied to the product and frame. */
  effects: SceneEffectsState;
  /** Keep shadows/background but skip the product, for an inline editor overlay. */
  hideProduct?: boolean;
}

export function createCanvasSurface(width: number, height: number): SceneSurface {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) throw new Error('Could not create a 2D canvas context');
  return { canvas, ctx };
}

export function createOffscreenSurface(width: number, height: number): SceneSurface {
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) throw new Error('Could not create an OffscreenCanvas 2D context');
  return { canvas, ctx };
}

function drawShadowLayer(
  ctx: SceneSurface['ctx'],
  makeSurface: SurfaceFactory,
  input: SceneDrawInput,
  rect: { x: number; y: number; width: number; height: number },
  layer: ShadowLayer,
): void {
  if (layer.opacity <= 0) return;
  const scale = shadowMaskScale(rect.width, rect.height);
  const maskWidth = Math.max(2, Math.round(rect.width * scale));
  const maskHeight = Math.max(2, Math.round(rect.height * scale));
  const mask = makeSurface(maskWidth, maskHeight);
  const mctx = mask.ctx;
  mctx.clearRect(0, 0, maskWidth, maskHeight);
  mctx.imageSmoothingEnabled = true;
  mctx.imageSmoothingQuality = 'high';
  mctx.drawImage(input.product, 0, 0, maskWidth, maskHeight);
  // Tint the silhouette with the shadow colour while keeping its shape in the
  // alpha channel.
  mctx.globalCompositeOperation = 'source-in';
  mctx.fillStyle = layer.color;
  mctx.fillRect(0, 0, maskWidth, maskHeight);
  mctx.globalCompositeOperation = 'source-over';

  const image = mctx.getImageData(0, 0, maskWidth, maskHeight);
  const alpha = new Uint8ClampedArray(maskWidth * maskHeight);
  for (let i = 0; i < alpha.length; i++) alpha[i] = image.data[i * 4 + 3];
  let minX = maskWidth;
  let minY = maskHeight;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < maskHeight; y++) {
    const row = y * maskWidth;
    for (let x = 0; x < maskWidth; x++) {
      if (alpha[row + x] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return;
  image.data.set(shadowMaskRgba(alpha, maskWidth, maskHeight, layer.blur * scale, layer.color));
  mctx.putImageData(image, 0, 0);

  // Anchor on the silhouette's own base, not the canvas edge: a cut-out with
  // transparent padding would otherwise push the shadow away and leave a gap.
  const box = anchorShadow(
    rect,
    {
      left: minX / maskWidth,
      right: (maxX + 1) / maskWidth,
      bottom: (maxY + 1) / maskHeight,
    },
    layer,
  );
  ctx.save();
  ctx.globalAlpha = layer.opacity;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(mask.canvas, box.x, box.y, box.width, box.height);
  ctx.restore();
}

/**
 * Draws the cut-out, applying tone and lighting on a temporary surface first.
 * The source product canvas is only ever read, so its pixels and alpha are
 * untouched; with neutral effects the product is drawn directly (fast path).
 */
function drawProduct(
  ctx: SceneSurface['ctx'],
  makeSurface: SurfaceFactory,
  input: SceneDrawInput,
  rect: { x: number; y: number; width: number; height: number },
): void {
  const effects = input.effects;
  const toneOn = effects.enabled && !toneIsNeutral(effects.tone);
  const lightOn = effects.enabled && !lightingIsNeutral(effects.lighting);
  if (!toneOn && !lightOn) {
    ctx.drawImage(input.product, rect.x, rect.y, rect.width, rect.height);
    return;
  }

  const width = Math.max(1, Math.round(rect.width));
  const height = Math.max(1, Math.round(rect.height));
  const surface = makeSurface(width, height);
  surface.ctx.clearRect(0, 0, width, height);
  surface.ctx.imageSmoothingEnabled = true;
  surface.ctx.imageSmoothingQuality = 'high';
  surface.ctx.drawImage(input.product, 0, 0, width, height);

  const image = surface.ctx.getImageData(0, 0, width, height);
  const data = image.data;
  if (toneOn) applyTone(data, effects.tone, data);
  if (lightOn) applyLighting(data, width, height, effects.lighting, data);
  surface.ctx.putImageData(image, 0, 0);

  ctx.drawImage(surface.canvas, rect.x, rect.y, rect.width, rect.height);
}

/** Vignette and grain act on the finished composite; both preserve alpha. */
function drawFinishing(
  ctx: SceneSurface['ctx'],
  width: number,
  height: number,
  effects: SceneEffectsState,
): void {
  const { vignette, grain, vignetteCenterX, vignetteCenterY } = effects.finishing;
  if (!effects.enabled || (vignette <= 0 && grain <= 0)) return;

  const image = ctx.getImageData(0, 0, width, height);
  const data = image.data;
  if (vignette > 0) {
    applyVignette(data, width, height, vignette, vignetteCenterX, vignetteCenterY, data);
  }
  if (grain > 0) applyGrain(data, width, height, grain, GRAIN_SEED, data);
  ctx.putImageData(image, 0, 0);
}

/** Paints one scene frame. `ctx` must belong to a `width` × `height` surface. */
export function drawScene(
  ctx: SceneSurface['ctx'],
  input: SceneDrawInput,
  makeSurface: SurfaceFactory,
): void {
  const { width, height } = input;
  ctx.clearRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (!input.transparent) {
    ctx.fillStyle = input.backdrop;
    ctx.fillRect(0, 0, width, height);
    if (input.background) {
      const bg = backgroundRect(
        input.adjustments.fit,
        input.backgroundWidth,
        input.backgroundHeight,
        width,
        height,
      );
      ctx.drawImage(input.background, bg.x, bg.y, bg.width, bg.height);
    }
  }

  const aspect = input.productWidth > 0 && input.productHeight > 0
    ? input.productWidth / input.productHeight
    : 1;
  const rect = productRect(input.placement, input.adjustments, width, height, aspect);
  const plan = shadowPlan(input.shadow, input.adjustments, rect);
  if (plan) {
    drawShadowLayer(ctx, makeSurface, input, rect, plan.ambient);
    drawShadowLayer(ctx, makeSurface, input, rect, plan.contact);
  }
  if (!input.hideProduct) drawProduct(ctx, makeSurface, input, rect);
  drawFinishing(ctx, width, height, input.effects);
}

/** Resolves a draw input from image sources that expose their own dimensions. */
export function drawInputFrom(
  width: number,
  height: number,
  product: ImageBitmap | HTMLCanvasElement | OffscreenCanvas,
  background: ImageBitmap | HTMLCanvasElement | OffscreenCanvas | null,
  placement: ScenePlacement,
  adjustments: SceneAdjustments,
  shadow: SceneShadow,
  backdrop: string,
  transparent: boolean,
  effects: SceneEffectsState,
): SceneDrawInput {
  return {
    width,
    height,
    product,
    productWidth: product.width,
    productHeight: product.height,
    background,
    backgroundWidth: background?.width ?? 0,
    backgroundHeight: background?.height ?? 0,
    placement,
    adjustments,
    shadow,
    backdrop,
    transparent,
    effects,
  };
}
