// Planning catalogue for the VIP model packs. Nothing here is downloaded or
// selectable yet: the engine sidebar lists the entries in a disabled picker so
// the packs can be sized before they ship.
//
// Every model is a browser-only WebAssembly build, so a VIP batch keeps the
// privacy guarantee of the free pack (no upload). The byte figures are planning
// estimates for the converted weights and the peak renderer memory one 1024px
// image needs; measure them again when each model is actually packaged.

export interface VipModelPlan {
  id: string;
  label: string;
  /** Model family and job, shown after the label in the disabled picker. */
  task: string;
  inputSize: number;
  precision: 'fp16' | 'int8';
  /** Estimated WebAssembly weight bytes after conversion. */
  weightsBytes: number;
  /** Estimated peak memory while one 1024px-class image runs. */
  peakRamBytes: number;
  /** Where inference runs. All planned packs stay client-side. */
  execution: 'browser-wasm';
}

const MB = 1024 * 1024;

export const VIP_MODELS: readonly VipModelPlan[] = [
  {
    id: 'birefnet-hr-2048-fp16',
    label: 'BiRefNet HR Matting',
    task: '2048² alpha matte',
    inputSize: 2048,
    precision: 'fp16',
    weightsBytes: 450 * MB,
    peakRamBytes: 3072 * MB,
    execution: 'browser-wasm',
  },
  {
    id: 'rmbg-2-1024-fp16',
    label: 'RMBG-2.0',
    task: '1024² general objects',
    inputSize: 1024,
    precision: 'fp16',
    weightsBytes: 900 * MB,
    peakRamBytes: 2450 * MB,
    execution: 'browser-wasm',
  },
  {
    id: 'birefnet-portrait-1024-int8',
    label: 'BiRefNet Portrait',
    task: '1024² people and hair',
    inputSize: 1024,
    precision: 'int8',
    weightsBytes: 225 * MB,
    peakRamBytes: 1220 * MB,
    execution: 'browser-wasm',
  },
  {
    id: 'isnet-general-1024-int8',
    label: 'ISNet General',
    task: '1024² fast fallback',
    inputSize: 1024,
    precision: 'int8',
    weightsBytes: 92 * MB,
    peakRamBytes: 820 * MB,
    execution: 'browser-wasm',
  },
];

export interface VipModelTotals {
  models: number;
  /** Total download for the whole pack. */
  downloadBytes: number;
  /** Largest single run, not the sum: the batch runs one image at a time. */
  peakRamBytes: number;
  browserOnly: boolean;
}

export function vipModelTotals(models: readonly VipModelPlan[] = VIP_MODELS): VipModelTotals {
  return {
    models: models.length,
    downloadBytes: models.reduce((sum, model) => sum + model.weightsBytes, 0),
    peakRamBytes: models.reduce((max, model) => Math.max(max, model.peakRamBytes), 0),
    browserOnly: models.every((model) => model.execution === 'browser-wasm'),
  };
}

/** `1.6 GB` / `820 MB`, rounded to one decimal at GB scale. */
export function formatVipBytes(bytes: number): string {
  if (bytes >= 1024 * MB) {
    const gb = bytes / (1024 * MB);
    return `${gb >= 10 ? Math.round(gb) : Math.round(gb * 10) / 10} GB`;
  }
  return `${Math.round(bytes / MB)} MB`;
}

/** One-line plan summary for the engine sidebar. */
export function vipPlanSummary(totals: VipModelTotals = vipModelTotals()): string {
  return (
    `${totals.models} planned models · ${formatVipBytes(totals.downloadBytes)} download · ` +
    `${formatVipBytes(totals.peakRamBytes)} peak RAM · browser-only`
  );
}
