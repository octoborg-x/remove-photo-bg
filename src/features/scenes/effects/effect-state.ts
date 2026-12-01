// Pure reducers for the photography effects. Every user input is clamped here,
// so the panel and the compositor can trust the state they receive.

import { clamp } from '../placement';
import { lookById, lookValues, type LookPreset } from './effect-presets';
import {
  DEFAULT_LIGHTING,
  DEFAULT_TONE,
  FINISHING_LIMIT,
  LIGHTING_LIMIT,
  TONE_LIMIT,
  defaultEffects,
  type FinishingControls,
  type LightingControls,
  type SceneEffectsState,
  type ToneControls,
} from './effect-types';
import { GRAIN_SEED } from './finishing';

function finiteOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export function clampToneValue(value: unknown): number {
  return clamp(finiteOrZero(value), -TONE_LIMIT, TONE_LIMIT);
}

export function clampLightingValue(value: unknown): number {
  return clamp(finiteOrZero(value), 0, LIGHTING_LIMIT);
}

export function clampFinishingValue(value: unknown): number {
  return clamp(finiteOrZero(value), 0, FINISHING_LIMIT);
}

function clampTone(input: Partial<ToneControls> | undefined): ToneControls {
  const source = input ?? {};
  const tone = { ...DEFAULT_TONE };
  for (const id of Object.keys(DEFAULT_TONE) as (keyof ToneControls)[]) {
    tone[id] = clampToneValue(source[id]);
  }
  return tone;
}

function clampLighting(input: Partial<LightingControls> | undefined): LightingControls {
  const source = input ?? {};
  const lighting = { ...DEFAULT_LIGHTING };
  for (const id of Object.keys(DEFAULT_LIGHTING) as (keyof LightingControls)[]) {
    lighting[id] = clampLightingValue(source[id]);
  }
  return lighting;
}

function clampFinishing(input: Partial<FinishingControls> | undefined): FinishingControls {
  const source = input ?? {};
  return {
    vignette: clampFinishingValue(source.vignette),
    grain: clampFinishingValue(source.grain),
    vignetteCenterX: clamp(
      typeof source.vignetteCenterX === 'number' ? source.vignetteCenterX : 0.5,
      0,
      1,
    ),
    vignetteCenterY: clamp(
      typeof source.vignetteCenterY === 'number' ? source.vignetteCenterY : 0.5,
      0,
      1,
    ),
  };
}

/** Validates an arbitrary (possibly stale) state, dropping unknown look ids. */
export function clampEffects(input: Partial<SceneEffectsState> | undefined): SceneEffectsState {
  const source = input ?? {};
  const activeLookId =
    typeof source.activeLookId === 'string' && lookById(source.activeLookId)
      ? source.activeLookId
      : null;
  return {
    enabled: source.enabled === undefined ? true : Boolean(source.enabled),
    activeLookId,
    tone: clampTone(source.tone),
    lighting: clampLighting(source.lighting),
    finishing: clampFinishing(source.finishing),
  };
}

function matchesPreset(effects: SceneEffectsState, preset: LookPreset): boolean {
  const values = lookValues(preset);
  return (
    (Object.keys(DEFAULT_TONE) as (keyof ToneControls)[]).every(
      (id) => effects.tone[id] === values.tone[id],
    ) &&
    (Object.keys(DEFAULT_LIGHTING) as (keyof LightingControls)[]).every(
      (id) => effects.lighting[id] === values.lighting[id],
    ) &&
    effects.finishing.vignette === values.finishing.vignette &&
    effects.finishing.grain === values.finishing.grain
  );
}

/** Drops a preset label as soon as the values no longer match it. */
function reconcileLook(effects: SceneEffectsState): SceneEffectsState {
  if (!effects.activeLookId) return effects;
  const preset = lookById(effects.activeLookId);
  if (preset && matchesPreset(effects, preset)) return effects;
  return { ...effects, activeLookId: null };
}

export function setEffectsEnabled(
  effects: SceneEffectsState,
  enabled: boolean,
): SceneEffectsState {
  return effects.enabled === enabled ? effects : { ...effects, enabled };
}

export function applyLook(effects: SceneEffectsState, lookId: string): SceneEffectsState {
  const preset = lookById(lookId);
  if (!preset) return effects;
  const values = lookValues(preset);
  return {
    enabled: true,
    activeLookId: preset.id,
    tone: values.tone,
    lighting: values.lighting,
    finishing: values.finishing,
  };
}

export function setTone(
  effects: SceneEffectsState,
  patch: Partial<ToneControls>,
): SceneEffectsState {
  return reconcileLook({ ...effects, tone: clampTone({ ...effects.tone, ...patch }) });
}

export function setLighting(
  effects: SceneEffectsState,
  patch: Partial<LightingControls>,
): SceneEffectsState {
  return reconcileLook({
    ...effects,
    lighting: clampLighting({ ...effects.lighting, ...patch }),
  });
}

export function setFinishing(
  effects: SceneEffectsState,
  patch: Partial<FinishingControls>,
): SceneEffectsState {
  return reconcileLook({
    ...effects,
    finishing: clampFinishing({ ...effects.finishing, ...patch }),
  });
}

/** Resets one control to neutral; other values and the scene state are kept. */
export function resetEffect(effects: SceneEffectsState, id: string): SceneEffectsState {
  if (id in DEFAULT_TONE) {
    return setTone(effects, { [id]: 0 } as Partial<ToneControls>);
  }
  if (id in DEFAULT_LIGHTING) {
    return setLighting(effects, { [id]: 0 } as Partial<LightingControls>);
  }
  if (id === 'vignette' || id === 'grain') {
    return setFinishing(effects, { [id]: 0 });
  }
  return effects;
}

/** Master reset: effect values and the switch only, never the scene. */
export function resetAllEffects(): SceneEffectsState {
  return defaultEffects();
}

/** The look a user should see selected, or null for a custom edit. */
export function activeLook(effects: SceneEffectsState): LookPreset | null {
  return effects.activeLookId ? (lookById(effects.activeLookId) ?? null) : null;
}

export function effectsLookLabel(effects: SceneEffectsState): string {
  if (!effects.enabled) return 'Off';
  return activeLook(effects)?.label ?? 'Custom';
}

/** Cache-key fragment: every value that can change a pixel, nothing else. */
export function effectsRenderKey(effects: SceneEffectsState): string {
  const t = effects.tone;
  const l = effects.lighting;
  const f = effects.finishing;
  return [
    effects.enabled ? 1 : 0,
    t.exposure.toFixed(2),
    t.contrast.toFixed(2),
    t.highlights.toFixed(2),
    t.shadows.toFixed(2),
    t.temperature.toFixed(2),
    t.tint.toFixed(2),
    t.saturation.toFixed(2),
    t.vibrance.toFixed(2),
    l.softLight.toFixed(2),
    l.warmLight.toFixed(2),
    l.coolLight.toFixed(2),
    l.rimLight.toFixed(2),
    f.vignette.toFixed(2),
    f.grain.toFixed(2),
    f.vignetteCenterX.toFixed(3),
    f.vignetteCenterY.toFixed(3),
    String(GRAIN_SEED),
  ].join(',');
}
