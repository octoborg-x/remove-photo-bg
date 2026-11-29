// Pure geometry for the scene compositor: where the product lands, how the
// background is fitted, how the two shadow layers are sized, and which output
// resolutions the export offers. No canvas or DOM access, so every rule here is
// unit-testable and shared by the editor preview and the export.

import type { ScenePlacement, SceneShadow } from './catalog';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export type BackgroundFit = 'cover' | 'contain';

export interface ShadowAdjustments {
  enabled: boolean;
  /** 0–2 multiplier on the scene's shadow opacity. */
  opacity: number;
  /** 0–2 multiplier on the scene's blur radius. */
  blur: number;
  /** 0–2 multiplier on the scene's shadow offset. */
  offset: number;
}

export interface SceneAdjustments {
  /** Product centre offset from the scene's placement, in scene widths. */
  offsetX: number;
  /** Product centre offset from the scene's placement, in scene heights. */
  offsetY: number;
  /** 0.4–1.6 multiplier on the scene's max product box. */
  scale: number;
  shadow: ShadowAdjustments;
  fit: BackgroundFit;
}

export const DEFAULT_ADJUSTMENTS: SceneAdjustments = {
  offsetX: 0,
  offsetY: 0,
  scale: 1,
  shadow: { enabled: true, opacity: 1, blur: 1, offset: 1 },
  fit: 'cover',
};

export const ADJUSTMENT_LIMITS = {
  offset: 0.45,
  scaleMin: 0.4,
  scaleMax: 1.6,
} as const;

/** Height of the product box the scene shadow metadata is calibrated for. */
export const SHADOW_REFERENCE_HEIGHT = 600;

/** The product box the shadow metadata was tuned against. */
export const CONTACT_SHADOW_HEIGHT_RATIO = 0.16;

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function clampAdjustments(adjustments: SceneAdjustments): SceneAdjustments {
  return {
    offsetX: clamp(adjustments.offsetX, -ADJUSTMENT_LIMITS.offset, ADJUSTMENT_LIMITS.offset),
    offsetY: clamp(adjustments.offsetY, -ADJUSTMENT_LIMITS.offset, ADJUSTMENT_LIMITS.offset),
    scale: clamp(adjustments.scale, ADJUSTMENT_LIMITS.scaleMin, ADJUSTMENT_LIMITS.scaleMax),
    fit: adjustments.fit === 'contain' ? 'contain' : 'cover',
    shadow: {
      enabled: Boolean(adjustments.shadow.enabled),
      opacity: clamp(adjustments.shadow.opacity, 0, 2),
      blur: clamp(adjustments.shadow.blur, 0, 2),
      offset: clamp(adjustments.shadow.offset, 0, 2),
    },
  };
}

/**
 * Largest box with `aspect` (width / height) that fits inside `maxWidth` ×
 * `maxHeight`. Never upscales: the result is bounded by the box.
 */
export function fitWithin(aspect: number, maxWidth: number, maxHeight: number): Size {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const width = Math.max(1, Math.min(maxWidth, maxHeight * safeAspect));
  return { width, height: width / safeAspect };
}

/**
 * The product's destination box in scene pixels. The aspect ratio is always the
 * product's own, so a tall bottle stays tall. The box is kept inside the scene
 * when it fits, which stops a drag from pushing the subject out of frame.
 */
export function productRect(
  placement: ScenePlacement,
  adjustments: SceneAdjustments,
  sceneWidth: number,
  sceneHeight: number,
  productAspect: number,
): Rect {
  const a = clampAdjustments(adjustments);
  const size = fitWithin(
    productAspect,
    placement.maxWidth * a.scale * sceneWidth,
    placement.maxHeight * a.scale * sceneHeight,
  );
  const centerX = (placement.x + a.offsetX) * sceneWidth;
  const centerY = (placement.y + a.offsetY) * sceneHeight;
  const x = clamp(centerX - size.width / 2, Math.min(0, sceneWidth - size.width), Math.max(0, sceneWidth - size.width));
  const y = clamp(centerY - size.height / 2, Math.min(0, sceneHeight - size.height), Math.max(0, sceneHeight - size.height));
  return { x, y, width: size.width, height: size.height };
}

/**
 * Destination rect for the background image. `cover` fills the frame and crops
 * the overflow (the default for a photographic backdrop); `contain` fits the
 * whole image and leaves the backdrop colour visible around it.
 */
export function backgroundRect(
  fit: BackgroundFit,
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
): Rect {
  if (sourceWidth <= 0 || sourceHeight <= 0) {
    return { x: 0, y: 0, width: targetWidth, height: targetHeight };
  }
  const scale =
    fit === 'contain'
      ? Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight)
      : Math.max(targetWidth / sourceWidth, targetHeight / sourceHeight);
  const width = sourceWidth * scale;
  const height = sourceHeight * scale;
  return { x: (targetWidth - width) / 2, y: (targetHeight - height) / 2, width, height };
}

export interface ShadowLayer {
  opacity: number;
  /** Blur radius in scene pixels. */
  blur: number;
  offsetX: number;
  offsetY: number;
  /** Fraction of the product height the layer is squashed to (1 = full shape). */
  scaleY: number;
}

export interface ShadowPlan {
  ambient: ShadowLayer;
  contact: ShadowLayer;
}

/**
 * Two shadow layers derived from the product silhouette:
 *  - ambient: wide, soft, slightly offset, follows the whole silhouette;
 *  - contact: tight, darker, squashed onto the product's base.
 * All sizes scale with the drawn product, so a small product gets a small
 * shadow. Returns null when shadows are off.
 */
export function shadowPlan(
  sceneShadow: SceneShadow,
  adjustments: SceneAdjustments,
  product: Pick<Rect, 'height'>,
): ShadowPlan | null {
  const a = clampAdjustments(adjustments);
  if (!sceneShadow.enabled || !a.shadow.enabled || a.shadow.opacity <= 0) return null;
  const k = clamp(product.height / SHADOW_REFERENCE_HEIGHT, 0.2, 4);
  const opacityScale = a.shadow.opacity;
  const ambient: ShadowLayer = {
    opacity: clamp(sceneShadow.opacity * opacityScale, 0, 0.9),
    blur: clamp(sceneShadow.blur * k * a.shadow.blur, 0, 80),
    offsetX: sceneShadow.offsetX * k * a.shadow.offset,
    offsetY: sceneShadow.offsetY * k * a.shadow.offset,
    scaleY: 1,
  };
  const contact: ShadowLayer = {
    opacity: clamp(sceneShadow.opacity * 1.8 * opacityScale, 0, 0.9),
    blur: clamp(sceneShadow.blur * 0.35 * k * a.shadow.blur, 0, 40),
    offsetX: 0,
    offsetY: 2 * k,
    scaleY: CONTACT_SHADOW_HEIGHT_RATIO,
  };
  if (ambient.opacity <= 0 && contact.opacity <= 0) return null;
  return { ambient, contact };
}

// ——— Export sizes ———

export interface SceneSizePreset {
  id: string;
  label: string;
  width: number;
  height: number;
}

/** Aspect-ratio presets. Each one is a real pixel resolution, not a CSS hint. */
export const SCENE_SIZE_PRESETS: readonly SceneSizePreset[] = [
  { id: 'scene', label: 'Scene · 1600 × 1200', width: 1600, height: 1200 },
  { id: 'square', label: 'Square · 1080 × 1080', width: 1080, height: 1080 },
  { id: 'portrait', label: 'Portrait · 1080 × 1350', width: 1080, height: 1350 },
  { id: 'story', label: 'Story · 1080 × 1920', width: 1080, height: 1920 },
  { id: 'landscape', label: 'Landscape · 1920 × 1080', width: 1920, height: 1080 },
];

export const DEFAULT_SIZE_PRESET_ID = 'scene';

export function sizePresetById(id: string): SceneSizePreset {
  return SCENE_SIZE_PRESETS.find((preset) => preset.id === id) ?? SCENE_SIZE_PRESETS[0];
}

export function resolveOutputSize(id: string): Size {
  const preset = sizePresetById(id);
  return { width: preset.width, height: preset.height };
}
