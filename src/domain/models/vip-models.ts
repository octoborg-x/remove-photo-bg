// The VIP model pack catalogue. Every entry is a real, openly licensed ONNX
// artifact published on Hugging Face, pinned by byte size and SHA-256. The bytes
// are mirrored under `models/vip/` in this project's own model repo
// (Octoborg/remove-photo-bg) and `url` is that mirror; `sourceUrl` keeps the
// upstream repository the mirror was taken from. The engine sidebar lets a Free
// account download a pack to this device for free; once cached it becomes the
// active model. Nothing is uploaded: inference runs in the same browser worker as
// the free model.
//
// The byte figures are the exact published artifact sizes and the SHA-256 values
// are the Hugging Face LFS object ids, so the worker's existing integrity check
// verifies the download. Peak RAM is an estimate for one 1024/2048px image.

export type VipNormalization = 'imagenet' | 'unit';
export type VipOutputNormalization = 'none' | 'sigmoid' | 'minmax';
export type VipQualityTier = 'lowest' | 'performance' | 'ultra';

export interface VipModelPlan {
  id: string;
  label: string;
  /** Model family and job, shown after the label in the picker. */
  task: string;
  inputSize: number;
  precision: 'fp16' | 'int8';
  /** Exact published WebAssembly/ONNX weight bytes. */
  weightsBytes: number;
  /** Estimated peak memory while one 1024/2048px-class image runs. */
  peakRamBytes: number;
  /** Where inference runs. Every pack stays client-side. */
  execution: 'browser-wasm';
  /** CORS-enabled artifact URL the browser downloads and caches. */
  url: string;
  /** Hugging Face LFS object id (the file SHA-256). */
  sha256: string;
  license: string;
  sourceLabel: string;
  sourceUrl: string;
  /** Pixel preprocessing the export expects. */
  normalization: VipNormalization;
  /** How the graph's output becomes a [0,1] alpha map. */
  outputNormalization: VipOutputNormalization;
  /** Demo-credit price per image, matching the landing-page unit pricing. */
  demoRateCents: number;
  qualityTier: VipQualityTier;
}

const MB = 1024 * 1024;

export const VIP_MODELS: readonly VipModelPlan[] = [
  {
    id: 'birefnet-hr-matting-fp16',
    label: 'BiRefNet HR Matting',
    task: '2048² fine hair and glass',
    inputSize: 2048,
    precision: 'fp16',
    weightsBytes: 471320622,
    peakRamBytes: 3072 * MB,
    execution: 'browser-wasm',
    url: 'https://huggingface.co/Octoborg/remove-photo-bg/resolve/main/models/vip/birefnet-hr-matting-2048-fp16.onnx',
    sha256: 'c0216070c15542b7197bcf13eb3ea07af0fc5595c591037b7c9766c3cc6470f0',
    license: 'MIT',
    sourceLabel: 'PinkPixel/birefnet-hr-matting-onnx',
    sourceUrl: 'https://huggingface.co/PinkPixel/birefnet-hr-matting-onnx',
    normalization: 'imagenet',
    outputNormalization: 'none',
    demoRateCents: 10,
    qualityTier: 'ultra',
  },
  {
    id: 'birefnet-1024-fp16',
    label: 'BiRefNet General',
    task: '1024² general objects',
    inputSize: 1024,
    precision: 'fp16',
    weightsBytes: 489666272,
    peakRamBytes: 2450 * MB,
    execution: 'browser-wasm',
    url: 'https://huggingface.co/Octoborg/remove-photo-bg/resolve/main/models/vip/birefnet-general-1024-fp16.onnx',
    sha256: '3654c741eb80bd926ada8fed1713b506ccf8d30eb1f6487e87eb9f234f33df09',
    license: 'MIT',
    sourceLabel: 'onnx-community/BiRefNet-ONNX',
    sourceUrl: 'https://huggingface.co/onnx-community/BiRefNet-ONNX',
    normalization: 'imagenet',
    outputNormalization: 'sigmoid',
    demoRateCents: 5,
    qualityTier: 'performance',
  },
  {
    id: 'ben2-base-fp16',
    label: 'BEN2 Base',
    task: '1024² people and hair',
    inputSize: 1024,
    precision: 'fp16',
    weightsBytes: 222932053,
    peakRamBytes: 1220 * MB,
    execution: 'browser-wasm',
    url: 'https://huggingface.co/Octoborg/remove-photo-bg/resolve/main/models/vip/ben2-base-1024-fp16.onnx',
    sha256: '22cea62108ff53b7ccc20f7a008bf30494228d84b1687f29ecbe76936a998101',
    license: 'MIT',
    sourceLabel: 'moonbox-dev/BEN2-ONNX',
    sourceUrl: 'https://huggingface.co/moonbox-dev/BEN2-ONNX',
    normalization: 'unit',
    outputNormalization: 'minmax',
    demoRateCents: 5,
    qualityTier: 'performance',
  },
  {
    id: 'birefnet-lite-1024-fp16',
    label: 'BiRefNet Lite',
    task: '1024² fast fallback',
    inputSize: 1024,
    precision: 'fp16',
    weightsBytes: 114538221,
    peakRamBytes: 980 * MB,
    execution: 'browser-wasm',
    url: 'https://huggingface.co/Octoborg/remove-photo-bg/resolve/main/models/vip/birefnet-lite-1024-fp16.onnx',
    sha256: 'd39b897ceb16ae654c1731f3dba0cf9b368d9cae74b5a57459b455cc8bfec402',
    license: 'MIT',
    sourceLabel: 'onnx-community/BiRefNet_lite-ONNX',
    sourceUrl: 'https://huggingface.co/onnx-community/BiRefNet_lite-ONNX',
    normalization: 'imagenet',
    outputNormalization: 'sigmoid',
    demoRateCents: 2,
    qualityTier: 'lowest',
  },
];

export function vipModelById(id: string): VipModelPlan | undefined {
  return VIP_MODELS.find((model) => model.id === id);
}

/** Demo-credit price for one image with this model, or 0 for the free model. */
export function vipModelRateCents(id: string | null | undefined): number {
  return (id && vipModelById(id)?.demoRateCents) || 0;
}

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
    `${totals.models} free-preview models · ${formatVipBytes(totals.downloadBytes)} total · ` +
    `${formatVipBytes(totals.peakRamBytes)} peak RAM · browser-only`
  );
}

/** The landing-page unit-pricing label for a model tier. */
export function vipQualityLabel(tier: VipQualityTier): string {
  switch (tier) {
    case 'ultra':
      return 'Ultra';
    case 'performance':
      return 'Performance';
    default:
      return 'Lowest';
  }
}

/** Private R2 key the Worker streams the pack from. The bucket is never public,
 *  so this key is only reachable through the entitlement-gated route. */
export function vipModelR2Key(model: VipModelPlan): string {
  return `vip/${model.url.slice(model.url.lastIndexOf('/') + 1)}`;
}
