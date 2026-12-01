// Typed photography-effect state for the Smart Scenes editor. Values are plain
// numbers so the whole state survives structured cloning into the compositor
// worker and is trivial to unit-test.

export interface ToneControls {
  /** -100…100, mapped to ±1 stop by the tone transform. */
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  temperature: number;
  tint: number;
  saturation: number;
  vibrance: number;
}

export interface LightingControls {
  /** All 0…100; zero is a strict no-op. */
  softLight: number;
  warmLight: number;
  coolLight: number;
  rimLight: number;
}

export interface FinishingControls {
  /** 0…100; zero is a strict no-op. */
  vignette: number;
  grain: number;
  /** Vignette centre as fractions of the frame; defaults to the middle. */
  vignetteCenterX: number;
  vignetteCenterY: number;
}

export interface SceneEffectsState {
  enabled: boolean;
  /** The look preset the values came from, or null for a custom edit. */
  activeLookId: string | null;
  tone: ToneControls;
  lighting: LightingControls;
  finishing: FinishingControls;
}

export type ToneControlId = keyof ToneControls;
export type LightingControlId = keyof LightingControls;
export type FinishingSliderId = 'vignette' | 'grain';
export type EffectSliderId = ToneControlId | LightingControlId | FinishingSliderId;
export type EffectGroupId = 'tone' | 'lighting' | 'finishing';

export const TONE_CONTROL_IDS: readonly ToneControlId[] = [
  'exposure',
  'contrast',
  'highlights',
  'shadows',
  'temperature',
  'tint',
  'saturation',
  'vibrance',
];

export const LIGHTING_CONTROL_IDS: readonly LightingControlId[] = [
  'softLight',
  'warmLight',
  'coolLight',
  'rimLight',
];

export const FINISHING_SLIDER_IDS: readonly FinishingSliderId[] = ['vignette', 'grain'];

export const TONE_LIMIT = 100;
export const LIGHTING_LIMIT = 100;
export const FINISHING_LIMIT = 100;

export const DEFAULT_TONE: ToneControls = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  temperature: 0,
  tint: 0,
  saturation: 0,
  vibrance: 0,
};

export const DEFAULT_LIGHTING: LightingControls = {
  softLight: 0,
  warmLight: 0,
  coolLight: 0,
  rimLight: 0,
};

export const DEFAULT_FINISHING: FinishingControls = {
  vignette: 0,
  grain: 0,
  vignetteCenterX: 0.5,
  vignetteCenterY: 0.5,
};

/** Effects are on but neutral, so the renderer output is unchanged. */
export function defaultEffects(): SceneEffectsState {
  return {
    enabled: true,
    activeLookId: null,
    tone: { ...DEFAULT_TONE },
    lighting: { ...DEFAULT_LIGHTING },
    finishing: { ...DEFAULT_FINISHING },
  };
}

export function toneIsNeutral(tone: ToneControls): boolean {
  return TONE_CONTROL_IDS.every((id) => tone[id] === 0);
}

export function lightingIsNeutral(lighting: LightingControls): boolean {
  return LIGHTING_CONTROL_IDS.every((id) => lighting[id] === 0);
}

export function finishingIsNeutral(finishing: FinishingControls): boolean {
  return finishing.vignette === 0 && finishing.grain === 0;
}

/** True when the renderer can take the effects-free fast path. */
export function effectsAreNeutral(effects: SceneEffectsState): boolean {
  return (
    !effects.enabled ||
    (toneIsNeutral(effects.tone) &&
      lightingIsNeutral(effects.lighting) &&
      finishingIsNeutral(effects.finishing))
  );
}
