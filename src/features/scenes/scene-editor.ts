// State and export rules for the Smart Scenes editor. Pure functions only, so
// the panel stays a thin DOM layer and the behaviour is unit-testable.

import {
  defaultScene,
  sceneById,
  type SceneCategoryFilter,
} from './catalog';
import {
  DEFAULT_ADJUSTMENTS,
  DEFAULT_SIZE_PRESET_ID,
  clampAdjustments,
  sizePresetById,
  type SceneAdjustments,
  type ShadowAdjustments,
} from './placement';
import {
  applyLook,
  clampEffects,
  effectsRenderKey,
  resetAllEffects,
  resetEffect,
  setEffectsEnabled,
  setFinishing,
  setLighting,
  setTone,
} from './effects/effect-state';
import {
  defaultEffects,
  type FinishingControls,
  type LightingControls,
  type SceneEffectsState,
  type ToneControls,
} from './effects/effect-types';

export type SceneExportFormat = 'png-scene' | 'png-transparent' | 'jpeg-scene' | 'webp-scene';

export interface SceneFormatInfo {
  id: SceneExportFormat;
  label: string;
  description: string;
  mime: string;
  extension: string;
  /** True when the scene is left out and the cut-out's alpha is kept. */
  transparent: boolean;
  supportsAlpha: boolean;
}

export const SCENE_EXPORT_FORMATS: readonly SceneFormatInfo[] = [
  {
    id: 'png-scene',
    label: 'PNG · scene',
    description: 'Full-resolution PNG with the selected environment.',
    mime: 'image/png',
    extension: 'png',
    transparent: false,
    supportsAlpha: true,
  },
  {
    id: 'png-transparent',
    label: 'PNG · transparent',
    description: 'The cut-out alone on transparency, at the chosen size.',
    mime: 'image/png',
    extension: 'png',
    transparent: true,
    supportsAlpha: true,
  },
  {
    id: 'jpeg-scene',
    label: 'JPG · scene',
    description: 'Flattened scene, no transparency.',
    mime: 'image/jpeg',
    extension: 'jpg',
    transparent: false,
    supportsAlpha: false,
  },
  {
    id: 'webp-scene',
    label: 'WebP · scene',
    description: 'Smaller scene file that still keeps transparency.',
    mime: 'image/webp',
    extension: 'webp',
    transparent: false,
    supportsAlpha: true,
  },
];

export const DEFAULT_SCENE_FORMAT: SceneExportFormat = 'png-scene';
export const DEFAULT_SCENE_BACKDROP = '#f4f4f5';
/** Export quality for JPEG/WebP; high enough to avoid visible recompression. */
export const SCENE_EXPORT_QUALITY = 0.95;

export interface SceneEditorState {
  sceneId: string;
  category: SceneCategoryFilter;
  adjustments: SceneAdjustments;
  /** Painted behind `contain` letterboxes and under JPEG exports. */
  backdrop: string;
  sizePresetId: string;
  format: SceneExportFormat;
  /** Non-destructive photography effects; neutral by default. */
  effects: SceneEffectsState;
}

export function initialSceneState(sceneId: string = defaultScene().id): SceneEditorState {
  return {
    sceneId: sceneById(sceneId)?.id ?? defaultScene().id,
    category: 'all',
    adjustments: { ...DEFAULT_ADJUSTMENTS, shadow: { ...DEFAULT_ADJUSTMENTS.shadow } },
    backdrop: DEFAULT_SCENE_BACKDROP,
    sizePresetId: DEFAULT_SIZE_PRESET_ID,
    format: DEFAULT_SCENE_FORMAT,
    effects: defaultEffects(),
  };
}

/**
 * Selecting a scene re-centres the product on that environment's surface but
 * keeps the user's resize (scale), fit and shadow settings: those are edits to
 * the product, not to the previous background, so changing scenes must not
 * throw them away.
 */
export function selectScene(state: SceneEditorState, sceneId: string): SceneEditorState {
  if (!sceneById(sceneId)) return state;
  if (sceneId === state.sceneId) return state;
  return {
    ...state,
    sceneId,
    adjustments: {
      ...state.adjustments,
      offsetX: 0,
      offsetY: 0,
      shadow: { ...state.adjustments.shadow },
    },
  };
}

export function selectCategory(
  state: SceneEditorState,
  category: SceneCategoryFilter,
): SceneEditorState {
  return state.category === category ? state : { ...state, category };
}

export function updateAdjustments(
  state: SceneEditorState,
  patch: Partial<Omit<SceneAdjustments, 'shadow'>>,
): SceneEditorState {
  return { ...state, adjustments: clampAdjustments({ ...state.adjustments, ...patch }) };
}

export function updateShadow(
  state: SceneEditorState,
  patch: Partial<ShadowAdjustments>,
): SceneEditorState {
  const shadow = { ...state.adjustments.shadow, ...patch };
  return { ...state, adjustments: clampAdjustments({ ...state.adjustments, shadow }) };
}

export function resetAdjustments(state: SceneEditorState): SceneEditorState {
  return {
    ...state,
    adjustments: { ...DEFAULT_ADJUSTMENTS, shadow: { ...DEFAULT_ADJUSTMENTS.shadow } },
  };
}

// ——— Photography effects ———
// The pure reducers live in effects/effect-state.ts; these wrappers keep the
// scene editor's public surface consistent and guarantee only `effects` changes.

export function setSceneEffects(
  state: SceneEditorState,
  effects: SceneEffectsState,
): SceneEditorState {
  return state.effects === effects ? state : { ...state, effects };
}

export function updateEffectsEnabled(
  state: SceneEditorState,
  enabled: boolean,
): SceneEditorState {
  return setSceneEffects(state, setEffectsEnabled(state.effects, enabled));
}

export function applyEffectsLook(state: SceneEditorState, lookId: string): SceneEditorState {
  return setSceneEffects(state, applyLook(state.effects, lookId));
}

export function updateEffectsTone(
  state: SceneEditorState,
  patch: Partial<ToneControls>,
): SceneEditorState {
  return setSceneEffects(state, setTone(state.effects, patch));
}

export function updateEffectsLighting(
  state: SceneEditorState,
  patch: Partial<LightingControls>,
): SceneEditorState {
  return setSceneEffects(state, setLighting(state.effects, patch));
}

export function updateEffectsFinishing(
  state: SceneEditorState,
  patch: Partial<FinishingControls>,
): SceneEditorState {
  return setSceneEffects(state, setFinishing(state.effects, patch));
}

export function resetSceneEffect(state: SceneEditorState, id: string): SceneEditorState {
  return setSceneEffects(state, resetEffect(state.effects, id));
}

/** Resets effects only; placement, shadow, scene and export stay untouched. */
export function resetSceneEffects(state: SceneEditorState): SceneEditorState {
  return setSceneEffects(state, resetAllEffects());
}

/** Re-validates a stored effect payload (e.g. a future persisted preference). */
export function normalizeSceneEffects(input: Partial<SceneEffectsState> | undefined): SceneEffectsState {
  return clampEffects(input);
}

export function setBackdrop(state: SceneEditorState, backdrop: string): SceneEditorState {
  return state.backdrop === backdrop ? state : { ...state, backdrop };
}

export function setSizePreset(state: SceneEditorState, sizePresetId: string): SceneEditorState {
  const id = sizePresetById(sizePresetId).id;
  return state.sizePresetId === id ? state : { ...state, sizePresetId: id };
}

export function setSceneFormat(
  state: SceneEditorState,
  format: SceneExportFormat,
  webpSupported = true,
): SceneEditorState {
  const resolved = normalizeSceneFormat(format, webpSupported);
  return state.format === resolved ? state : { ...state, format: resolved };
}

export function sceneFormatInfo(format: SceneExportFormat): SceneFormatInfo {
  return SCENE_EXPORT_FORMATS.find((f) => f.id === format) ?? SCENE_EXPORT_FORMATS[0];
}

export function isSceneExportFormat(value: unknown): value is SceneExportFormat {
  return SCENE_EXPORT_FORMATS.some((f) => f.id === value);
}

/** WebP falls back to PNG when the browser cannot encode it. */
export function normalizeSceneFormat(
  format: SceneExportFormat,
  webpSupported: boolean,
): SceneExportFormat {
  if (format === 'webp-scene' && !webpSupported) return 'png-scene';
  return format;
}

/** PNG with transparency is only produced when the user asks for it. */
export function isTransparentExport(format: SceneExportFormat): boolean {
  return sceneFormatInfo(format).transparent;
}

export function sceneExportFileName(
  sceneId: string,
  sizePresetId: string,
  format: SceneExportFormat,
): string {
  const safeScene = sceneId.replace(/[^a-z0-9-]+/gi, '-').replace(/^-+|-+$/g, '') || 'scene';
  const preset = sizePresetById(sizePresetId);
  return `smartcutai-${safeScene}-${preset.width}x${preset.height}.${sceneFormatInfo(format).extension}`;
}

/** Cache key: identical key means the preview does not need a redraw. */
export function sceneRenderKey(
  state: SceneEditorState,
  width: number,
  height: number,
  productRevision: number,
): string {
  return [
    state.sceneId,
    `${width}x${height}`,
    state.adjustments.offsetX.toFixed(3),
    state.adjustments.offsetY.toFixed(3),
    state.adjustments.scale.toFixed(3),
    state.adjustments.fit,
    state.adjustments.shadow.enabled ? 1 : 0,
    state.adjustments.shadow.opacity.toFixed(2),
    state.adjustments.shadow.blur.toFixed(2),
    state.adjustments.shadow.offset.toFixed(2),
    state.adjustments.shadow.angle.toFixed(1),
    state.adjustments.shadow.base.toFixed(2),
    state.adjustments.shadow.color,
    state.backdrop,
    productRevision,
    effectsRenderKey(state.effects),
  ].join('|');
}
