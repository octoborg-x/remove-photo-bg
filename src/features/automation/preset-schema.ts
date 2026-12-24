// Validation and normalisation for stored presets. Every value that reaches a
// preset passes through here, so a stale localStorage record, a hand-edited
// JSON file or a future schema change can never crash the Automation tab.

import {
  DEFAULT_BACKGROUND,
  isBackgroundChoice,
  type BackgroundChoice,
} from '../background-removal/background-color';
import { DEFAULT_EXPORT_FORMAT, isExportFormat } from '../background-removal/export-image';
import { isIslandCleanup } from '../background-removal/island-cleanup';
import { DEFAULT_MASK_ADJUST, type MaskAdjust } from '../background-removal/mask-postprocess';
import {
  SOCIAL_PLATFORMS,
  socialFormatById,
  socialPlatformById,
  type SocialFormat,
} from '../social/social-formats';
import { defaultScene, sceneById, type Scene } from '../scenes/catalog';
import { clampEffects } from '../scenes/effects/effect-state';
import { defaultEffects, type SceneEffectsState } from '../scenes/effects/effect-types';
import {
  DEFAULT_ADJUSTMENTS,
  DEFAULT_SIZE_PRESET_ID,
  clampAdjustments,
  sizePresetById,
  type SceneAdjustments,
} from '../scenes/placement';
import {
  DEFAULT_SCENE_BACKDROP,
  DEFAULT_SCENE_FORMAT,
  isSceneExportFormat,
} from '../scenes/scene-editor';
import {
  DEFAULT_ENGINE_SETTINGS,
  PRESET_KINDS,
  PRESET_NAME_MAX,
  PRESET_SCHEMA_VERSION,
  type AutomationEngineSettings,
  type AutomationPresetSettings,
  type CustomSceneBackgroundRef,
  type PhotoPresetSettings,
  type Preset,
  type PresetKind,
  type ScenePresetSettings,
  type SocialPresetSettings,
} from './preset-types';

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const MAX_MASK_FEATHER = 64;
const MAX_CUSTOM_SIDE = 8192;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = finiteNumber(value);
  return n === null ? fallback : Math.min(max, Math.max(min, n));
}

export function isPresetKind(value: unknown): value is PresetKind {
  return PRESET_KINDS.includes(value as PresetKind);
}

export function normalizePresetName(name: unknown): string {
  const trimmed = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
  if (!trimmed) return 'Untitled preset';
  return trimmed.slice(0, PRESET_NAME_MAX);
}

export function newPresetId(now: number = Date.now()): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  return `preset-${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// ——— Per-kind normalisers ———

function normalizeEngineSettings(input: unknown): AutomationEngineSettings {
  const src = isRecord(input) ? input : {};
  const grid = Math.round(clampNumber(src.tileGrid, 1, 4, DEFAULT_ENGINE_SETTINGS.tileGrid));
  return {
    tileGrid: Math.min(4, Math.max(1, grid)) as AutomationEngineSettings['tileGrid'],
    refineEnabled:
      typeof src.refineEnabled === 'boolean'
        ? src.refineEnabled
        : DEFAULT_ENGINE_SETTINGS.refineEnabled,
    refineStrength: clampNumber(
      src.refineStrength,
      0,
      1,
      DEFAULT_ENGINE_SETTINGS.refineStrength,
    ),
    refineEdgeSensitivity: clampNumber(
      src.refineEdgeSensitivity,
      0.05,
      4,
      DEFAULT_ENGINE_SETTINGS.refineEdgeSensitivity,
    ),
    islandCleanup: isIslandCleanup(src.islandCleanup)
      ? src.islandCleanup
      : DEFAULT_ENGINE_SETTINGS.islandCleanup,
  };
}

export function normalizePhotoSettings(input: unknown): PhotoPresetSettings {
  const src = isRecord(input) ? input : {};
  const maskSrc = isRecord(src.mask) ? src.mask : {};
  const mask: MaskAdjust = {
    threshold: Math.round(clampNumber(maskSrc.threshold, 0, 100, DEFAULT_MASK_ADJUST.threshold)),
    feather: Math.round(clampNumber(maskSrc.feather, 0, MAX_MASK_FEATHER, DEFAULT_MASK_ADJUST.feather)),
  };
  const background: BackgroundChoice = isBackgroundChoice(src.background)
    ? {
        kind: src.background.kind,
        hex: src.background.hex.toLowerCase(),
        alpha: Math.round(clampNumber(src.background.alpha, 0, 100, 100)),
      }
    : { ...DEFAULT_BACKGROUND };
  return {
    mask,
    background,
    format: isExportFormat(src.format) ? src.format : DEFAULT_EXPORT_FORMAT,
    engine: normalizeEngineSettings(src.engine),
  };
}

function normalizeCustomBackground(input: unknown): CustomSceneBackgroundRef | null {
  if (!isRecord(input)) return null;
  if (!isNonEmptyString(input.name) || !isNonEmptyString(input.sessionId)) return null;
  return {
    name: input.name.trim().slice(0, PRESET_NAME_MAX),
    sessionId: input.sessionId,
  };
}

export function normalizeSceneSettings(input: unknown): ScenePresetSettings {
  const src = isRecord(input) ? input : {};
  const adjustmentsSrc = isRecord(src.adjustments) ? src.adjustments : {};
  const shadowSrc = isRecord(adjustmentsSrc.shadow) ? adjustmentsSrc.shadow : {};
  const adjustments = clampAdjustments({
    ...DEFAULT_ADJUSTMENTS,
    ...adjustmentsSrc,
    shadow: { ...DEFAULT_ADJUSTMENTS.shadow, ...shadowSrc },
  } as SceneAdjustments);

  const effects: SceneEffectsState = isRecord(src.effects)
    ? clampEffects(src.effects as Partial<SceneEffectsState>)
    : defaultEffects();

  const backdrop =
    typeof src.backdrop === 'string' && HEX_COLOR_RE.test(src.backdrop)
      ? src.backdrop.toLowerCase()
      : DEFAULT_SCENE_BACKDROP;

  return {
    sceneId: isNonEmptyString(src.sceneId) ? src.sceneId : defaultScene().id,
    adjustments,
    backdrop,
    sizePresetId: sizePresetById(
      isNonEmptyString(src.sizePresetId) ? src.sizePresetId : DEFAULT_SIZE_PRESET_ID,
    ).id,
    format: isSceneExportFormat(src.format) ? src.format : DEFAULT_SCENE_FORMAT,
    effects,
    customBackground: normalizeCustomBackground(src.customBackground),
  };
}

export function normalizeSocialSettings(input: unknown): SocialPresetSettings {
  const src = isRecord(input) ? input : {};
  const platformId = isNonEmptyString(src.platformId) ? src.platformId : SOCIAL_PLATFORMS[0].id;
  const rawIds = Array.isArray(src.formatIds) ? src.formatIds : [];
  const seen = new Set<string>();
  const formatIds: string[] = [];
  for (const id of rawIds) {
    if (!isNonEmptyString(id) || seen.has(id)) continue;
    seen.add(id);
    // Unknown ids are preserved so validation can report a stale size instead
    // of silently applying a different one.
    formatIds.push(id);
  }
  const customWidth = finiteNumber(src.customWidth);
  const customHeight = finiteNumber(src.customHeight);
  return {
    platformId,
    formatIds,
    customWidth:
      customWidth === null ? null : Math.round(Math.min(MAX_CUSTOM_SIDE, Math.max(1, customWidth))),
    customHeight:
      customHeight === null ? null : Math.round(Math.min(MAX_CUSTOM_SIDE, Math.max(1, customHeight))),
  };
}

export function normalizeAutomationSettings(input: unknown): AutomationPresetSettings {
  const src = isRecord(input) ? input : {};
  const rawIds = Array.isArray(src.socialPresetIds) ? src.socialPresetIds : [];
  const socialPresetIds = [...new Set(rawIds.filter(isNonEmptyString))];
  return {
    photoPresetId: isNonEmptyString(src.photoPresetId) ? src.photoPresetId : '',
    scenePresetId: isNonEmptyString(src.scenePresetId) ? src.scenePresetId : null,
    socialPresetIds,
  };
}

/**
 * Reads one stored record. A record from a newer schema is rejected rather than
 * guessed at; a v0/partial record is migrated by filling defaults.
 */
export function normalizePreset(input: unknown, now: number = Date.now()): Preset | null {
  if (!isRecord(input)) return null;
  if (!isPresetKind(input.kind)) return null;
  if (!isNonEmptyString(input.id)) return null;
  const version = finiteNumber(input.schemaVersion) ?? 0;
  if (version > PRESET_SCHEMA_VERSION) return null;

  const createdAt = finiteNumber(input.createdAt) ?? now;
  const updatedAt = finiteNumber(input.updatedAt) ?? createdAt;
  const base = {
    id: input.id,
    name: normalizePresetName(input.name),
    schemaVersion: PRESET_SCHEMA_VERSION,
    createdAt,
    updatedAt,
  };

  switch (input.kind) {
    case 'photo':
      return { ...base, kind: 'photo', settings: normalizePhotoSettings(input.settings) };
    case 'scene':
      return { ...base, kind: 'scene', settings: normalizeSceneSettings(input.settings) };
    case 'social':
      return { ...base, kind: 'social', settings: normalizeSocialSettings(input.settings) };
    case 'automation':
      return { ...base, kind: 'automation', settings: normalizeAutomationSettings(input.settings) };
  }
}

export function createPreset<K extends PresetKind>(
  kind: K,
  name: string,
  settings: unknown,
  now: number = Date.now(),
  id: string = newPresetId(now),
): Extract<Preset, { kind: K }> {
  const base = {
    id,
    name: normalizePresetName(name),
    schemaVersion: PRESET_SCHEMA_VERSION,
    createdAt: now,
    updatedAt: now,
  };
  let record: Preset;
  switch (kind) {
    case 'photo':
      record = { ...base, kind: 'photo', settings: normalizePhotoSettings(settings) };
      break;
    case 'scene':
      record = { ...base, kind: 'scene', settings: normalizeSceneSettings(settings) };
      break;
    case 'social':
      record = { ...base, kind: 'social', settings: normalizeSocialSettings(settings) };
      break;
    default:
      record = { ...base, kind: 'automation', settings: normalizeAutomationSettings(settings) };
      break;
  }
  return record as Extract<Preset, { kind: K }>;
}

/** Re-validates a preset's settings after an edit, keeping its identity. */
export function withPresetSettings(preset: Preset, settings: unknown, now: number): Preset {
  const base = { ...preset, updatedAt: now, name: normalizePresetName(preset.name) };
  switch (preset.kind) {
    case 'photo':
      return { ...base, kind: 'photo', settings: normalizePhotoSettings(settings) };
    case 'scene':
      return { ...base, kind: 'scene', settings: normalizeSceneSettings(settings) };
    case 'social':
      return { ...base, kind: 'social', settings: normalizeSocialSettings(settings) };
    case 'automation':
      return { ...base, kind: 'automation', settings: normalizeAutomationSettings(settings) };
  }
}

// ——— Summaries and reference validation ———

function sceneLabel(scene: Scene): string {
  return scene.name;
}

export function presetSummary(preset: Preset): string {
  switch (preset.kind) {
    case 'photo': {
      const { mask, background, format } = preset.settings;
      const bg = background.kind === 'transparent' ? 'transparent' : `${background.hex} ${background.alpha}%`;
      return `${mask.threshold}% threshold · ${mask.feather}px feather · ${bg} · ${format.toUpperCase()}`;
    }
    case 'scene': {
      const scene = sceneById(preset.settings.sceneId);
      const size = sizePresetById(preset.settings.sizePresetId);
      const name = preset.settings.customBackground
        ? `Custom: ${preset.settings.customBackground.name}`
        : scene
          ? sceneLabel(scene)
          : 'Missing scene';
      return `${name} · ${size.label}`;
    }
    case 'social': {
      const platform = socialPlatformById(preset.settings.platformId);
      const count = preset.settings.formatIds.length;
      const custom =
        preset.settings.customWidth && preset.settings.customHeight
          ? ` · custom ${preset.settings.customWidth}×${preset.settings.customHeight}`
          : '';
      return `${platform?.label ?? 'Unknown platform'} · ${count} size${count === 1 ? '' : 's'}${custom}`;
    }
    case 'automation': {
      const social = preset.settings.socialPresetIds.length;
      return `Photo + ${preset.settings.scenePresetId ? 'Scene' : 'no scene'} + ${social} social export${social === 1 ? '' : 's'}`;
    }
  }
}

export interface PresetValidation {
  /** False when the preset cannot be applied at all. */
  available: boolean;
  issues: string[];
  warnings: string[];
}

function resolveSocialFormats(preset: Preset): SocialFormat[] {
  if (preset.kind !== 'social') return [];
  const platform = socialPlatformById(preset.settings.platformId);
  if (!platform) return [];
  return preset.settings.formatIds
    .map((id) => socialFormatById(platform, id))
    .filter((format): format is SocialFormat => Boolean(format));
}

/**
 * Checks that the assets and component presets a preset references still exist.
 * `presets` is the current collection, used only by composite presets.
 */
export function validatePreset(
  preset: Preset,
  presets: readonly Preset[] = [],
): PresetValidation {
  const issues: string[] = [];
  const warnings: string[] = [];

  switch (preset.kind) {
    case 'photo':
      break;
    case 'scene': {
      const scene = sceneById(preset.settings.sceneId);
      if (!scene && !preset.settings.customBackground) {
        issues.push(`Scene "${preset.settings.sceneId}" is no longer in the catalogue.`);
      }
      if (preset.settings.customBackground) {
        warnings.push(
          'Uses a custom background from your device. It is session-only and must be re-selected after a reload.',
        );
      }
      break;
    }
    case 'social': {
      const platform = socialPlatformById(preset.settings.platformId);
      if (!platform) {
        issues.push(`Platform "${preset.settings.platformId}" is no longer supported.`);
        break;
      }
      if (resolveSocialFormats(preset).length !== preset.settings.formatIds.length) {
        issues.push('One or more selected sizes are no longer supported for this platform.');
      }
      break;
    }
    case 'automation': {
      const photo = presets.find((p) => p.id === preset.settings.photoPresetId);
      if (!photo || photo.kind !== 'photo') issues.push('The referenced Photo preset was deleted.');
      if (preset.settings.scenePresetId) {
        const scene = presets.find((p) => p.id === preset.settings.scenePresetId);
        if (!scene || scene.kind !== 'scene') issues.push('The referenced Scene preset was deleted.');
      }
      for (const id of preset.settings.socialPresetIds) {
        const social = presets.find((p) => p.id === id);
        if (!social || social.kind !== 'social') {
          issues.push('A referenced Social export preset was deleted.');
          break;
        }
      }
      if (preset.settings.socialPresetIds.length === 0) {
        issues.push('Choose at least one Social export preset.');
      }
      break;
    }
  }

  return { available: issues.length === 0, issues, warnings };
}

/** Deep copy used by duplicate; presets are plain JSON by construction. */
export function clonePresetSettings(preset: Preset): Preset['settings'] {
  return JSON.parse(JSON.stringify(preset.settings)) as Preset['settings'];
}
