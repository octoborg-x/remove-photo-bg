// One-click professional looks. A preset is a complete, known baseline for the
// effect values; the user can adjust any control afterwards and the UI then
// reports the look as custom.

import {
  DEFAULT_FINISHING,
  DEFAULT_LIGHTING,
  DEFAULT_TONE,
  type FinishingControls,
  type LightingControls,
  type ToneControls,
} from './effect-types';

export interface LookPreset {
  id: string;
  label: string;
  description: string;
  tone: ToneControls;
  lighting: LightingControls;
  finishing: FinishingControls;
}

export interface LookValues {
  tone: ToneControls;
  lighting: LightingControls;
  finishing: FinishingControls;
}

function look(
  id: string,
  label: string,
  description: string,
  tone: Partial<ToneControls>,
  lighting: Partial<LightingControls> = {},
  finishing: Partial<FinishingControls> = {},
): LookPreset {
  return {
    id,
    label,
    description,
    tone: { ...DEFAULT_TONE, ...tone },
    lighting: { ...DEFAULT_LIGHTING, ...lighting },
    finishing: { ...DEFAULT_FINISHING, ...finishing },
  };
}

export const LOOK_PRESETS: readonly LookPreset[] = [
  look(
    'clean-studio',
    'Clean Studio',
    'Neutral white balance, clean exposure, restrained contrast.',
    {},
    {},
    { vignette: 8 },
  ),
  look(
    'soft-editorial',
    'Soft Editorial',
    'Gentle contrast, lifted shadows and a soft highlight roll-off.',
    { exposure: 4, contrast: -6, highlights: -12, shadows: 10, temperature: 6, saturation: -4, vibrance: 6 },
    { softLight: 25 },
    { vignette: 12, grain: 6 },
  ),
  look(
    'warm-golden',
    'Golden Hour',
    'Warm highlights with a warm overall balance.',
    { exposure: 3, contrast: 2, highlights: -8, shadows: 6, temperature: 22, tint: 2, saturation: 6, vibrance: 10 },
    { warmLight: 30 },
    { vignette: 8 },
  ),
  look(
    'cinematic',
    'Cinematic',
    'Cooler shadows, warmer highlights and moderate contrast.',
    { exposure: -2, contrast: 12, highlights: -10, shadows: -6, temperature: -6, tint: 4, saturation: -8, vibrance: 4 },
    { coolLight: 20 },
    { vignette: 20, grain: 4 },
  ),
  look(
    'matte-film',
    'Matte Film',
    'Lifted blacks, softer contrast and fine grain.',
    { contrast: -12, highlights: -4, shadows: 18, temperature: 4, saturation: -12 },
    {},
    { vignette: 14, grain: 16 },
  ),
  look(
    'high-key',
    'High Key',
    'Bright, clean and low-drama with controlled highlights.',
    { exposure: 12, contrast: -4, highlights: -14, shadows: 14, temperature: 2, saturation: -2, vibrance: 2 },
    { softLight: 30 },
    {},
  ),
  look(
    'low-key',
    'Low Key',
    'Darker presentation that keeps product detail.',
    { exposure: -10, contrast: 10, highlights: -6, shadows: -12, saturation: -4 },
    { coolLight: 10 },
    { vignette: 24 },
  ),
  look(
    'monochrome',
    'Black & White',
    'Monochrome conversion with adjustable contrast.',
    { contrast: 8, shadows: 4, saturation: -100 },
    {},
    { vignette: 10, grain: 6 },
  ),
];

export function lookById(id: string): LookPreset | undefined {
  return LOOK_PRESETS.find((preset) => preset.id === id);
}

export function isLookId(value: unknown): value is string {
  return typeof value === 'string' && LOOK_PRESETS.some((preset) => preset.id === value);
}

/** The three value groups a preset owns. */
export function lookValues(preset: LookPreset): LookValues {
  return {
    tone: { ...preset.tone },
    lighting: { ...preset.lighting },
    finishing: { ...preset.finishing },
  };
}
