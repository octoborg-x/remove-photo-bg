// Serializable preset records for the Automation workflow. A preset is plain
// JSON: it references scene assets and settings by id/value and never carries
// source photos, masks or other binary data.

import type { BackgroundChoice } from '../background-removal/background-color';
import type { ExportFormat } from '../background-removal/export-image';
import type { IslandCleanup } from '../background-removal/island-cleanup';
import type { MaskAdjust } from '../background-removal/mask-postprocess';
import type { TileGrid } from '../background-removal/tiling';
import type { SceneEffectsState } from '../scenes/effects/effect-types';
import type { SceneAdjustments } from '../scenes/placement';
import type { SceneExportFormat } from '../scenes/scene-editor';

/** Bump when a stored preset can no longer be read without migration. */
export const PRESET_SCHEMA_VERSION = 1;

export type PresetKind = 'photo' | 'scene' | 'social' | 'automation';

export const PRESET_KINDS: readonly PresetKind[] = ['photo', 'scene', 'social', 'automation'];

export interface PresetBase {
  id: string;
  name: string;
  schemaVersion: number;
  createdAt: number;
  updatedAt: number;
}

/** Cut-out engine settings that apply to every image in a batch. */
export interface AutomationEngineSettings {
  tileGrid: TileGrid;
  refineEnabled: boolean;
  /** 0 = raw mask, 1 = fully guided-filtered. */
  refineStrength: number;
  /** 0.05–4; higher follows image edges more closely. */
  refineEdgeSensitivity: number;
  islandCleanup: IslandCleanup;
}

export const DEFAULT_ENGINE_SETTINGS: AutomationEngineSettings = {
  tileGrid: 1,
  refineEnabled: true,
  refineStrength: 0.5,
  refineEdgeSensitivity: 1,
  islandCleanup: 'fine',
};

/** Reusable Photo settings that apply to every image in a batch. */
export interface PhotoPresetSettings {
  mask: MaskAdjust;
  background: BackgroundChoice;
  format: ExportFormat;
  engine: AutomationEngineSettings;
}

export interface PhotoPreset extends PresetBase {
  kind: 'photo';
  settings: PhotoPresetSettings;
}

/**
 * A custom scene background is session-only: an object URL does not survive a
 * reload, so a preset stores only a marker. `null` means the preset uses the
 * catalogue scene.
 */
export interface CustomSceneBackgroundRef {
  name: string;
  sessionId: string;
}

export interface ScenePresetSettings {
  sceneId: string;
  adjustments: SceneAdjustments;
  backdrop: string;
  sizePresetId: string;
  format: SceneExportFormat;
  effects: SceneEffectsState;
  customBackground: CustomSceneBackgroundRef | null;
}

export interface ScenePreset extends PresetBase {
  kind: 'scene';
  settings: ScenePresetSettings;
}

export interface SocialPresetSettings {
  platformId: string;
  /** Selected size ids from `social-formats.ts` for this platform. Empty means
   *  "use the scene size, or the photo size when no scene is enabled". */
  formatIds: string[];
  /** Custom export size; `null` follows the scene/photo size. */
  customWidth: number | null;
  customHeight: number | null;
}

export interface SocialExportPreset extends PresetBase {
  kind: 'social';
  settings: SocialPresetSettings;
}

/**
 * A composite preset is a live reference: it stores the component ids, not a
 * copy of their settings. Editing a component updates every composite that
 * points at it.
 */
export interface AutomationPresetSettings {
  photoPresetId: string;
  scenePresetId: string | null;
  socialPresetIds: string[];
}

export interface AutomationPreset extends PresetBase {
  kind: 'automation';
  settings: AutomationPresetSettings;
}

export type Preset = PhotoPreset | ScenePreset | SocialExportPreset | AutomationPreset;
export type PresetOf<K extends PresetKind> = Extract<Preset, { kind: K }>;

export const PRESET_KIND_LABELS: Readonly<Record<PresetKind, string>> = {
  photo: 'Photo preset',
  scene: 'Scene preset',
  social: 'Social export preset',
  automation: 'Automation preset',
};

export const PRESET_NAME_MAX = 80;
