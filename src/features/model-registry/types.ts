// Model Registry Types
// Centralized model definitions with provenance and quality metrics

export interface QualityMetric {
  metric: string;
  value: number;
  dataset: string;
  sourceUrl: string;
  variantSpecific: boolean;
  hardwareContext?: string;
}

export interface ModelDefinition {
  id: string;
  displayName: string;
  tier: 'free' | 'vip';
  task: 'background-removal' | 'portrait-matting' | 'general-segmentation';
  sourceRepo: string;
  sourceRevision: string;
  artifactUrl: string;
  sha256: string;
  license: string;
  inputWidth: number;
  inputHeight: number;
  outputType: 'alpha-matte' | 'mask';
  runtimeSupport: Array<'webgpu' | 'wasm' | 'remote'>;
  trainedOn: string | null;
  trainingDataset: string | null;
  qualityMetrics: QualityMetric[];
  status: 'candidate' | 'testing' | 'approved' | 'deprecated';
  // Optional extended fields
  architecture?: string;
  parameterCount?: number;
  quantization?: string;
  fileSizeBytes?: number;
  hardwareBenchmark?: {
    fps: number;
    peakMemoryGb: number;
    gpu: string;
    resolution: string;
    sourceUrl: string;
  };
  modelCardUrl?: string;
}

export interface ModelManifest {
  version: number;
  generatedAt: string;
  models: ModelDefinition[];
  defaultFreeModelId: string;
  defaultVipModelId?: string;
}

// Model eligibility checker
export function isModelAvailableForTier(model: ModelDefinition, userTier: 'free' | 'vip'): boolean {
  if (model.tier === 'free') return true;
  return userTier === 'vip' && model.status === 'approved';
}

export function getAvailableModels(models: ModelDefinition[], userTier: 'free' | 'vip'): ModelDefinition[] {
  return models.filter(m => isModelAvailableForTier(m, userTier));
}

// Default free model (BiRefNet-lite int8 512px)
export const DEFAULT_FREE_MODEL: ModelDefinition = {
  id: 'birefnet-lite-512-int8',
  displayName: 'BiRefNet-Lite (Free)',
  tier: 'free',
  task: 'background-removal',
  sourceRepo: 'ZhengPeng7/BiRefNet',
  sourceRevision: 'main',
  artifactUrl: '/models/model_512_int8_fp16.onnx',
  sha256: 'PLACEHOLDER_TO_BE_FILLED',
  license: 'MIT',
  inputWidth: 512,
  inputHeight: 512,
  outputType: 'mask',
  runtimeSupport: ['webgpu', 'wasm'],
  trainedOn: null,
  trainingDataset: 'DIS5K, COD10K, HRSOD',
  qualityMetrics: [
    {
      metric: 'MAE',
      value: 0.045,
      dataset: 'DIS5K',
      sourceUrl: 'https://arxiv.org/abs/2404.09544',
      variantSpecific: true,
    },
  ],
  status: 'approved',
  architecture: 'BiRefNet-Lite',
  parameterCount: 10_000_000,
  quantization: 'int8',
  fileSizeBytes: 57_950_000,
  modelCardUrl: 'https://huggingface.co/ZhengPeng7/BiRefNet',
};

// VIP Model 1: BiRefNet HR Matting
export const VIP_MODEL_1: ModelDefinition = {
  id: 'birefnet-hr-matting',
  displayName: 'BiRefNet HR Matting (VIP)',
  tier: 'vip',
  task: 'portrait-matting',
  sourceRepo: 'ZhengPeng7/BiRefNet-matting',
  sourceRevision: 'main',
  artifactUrl: 'https://huggingface.co/PinkPixel/birefnet-hr-matting-onnx/resolve/main/model.onnx',
  sha256: 'PLACEHOLDER_TO_BE_FILLED',
  license: 'MIT',
  inputWidth: 2048,
  inputHeight: 2048,
  outputType: 'alpha-matte',
  runtimeSupport: ['remote'],
  trainedOn: null,
  trainingDataset: 'DIS5K, DIS-TE1-4',
  qualityMetrics: [
    {
      metric: 'Weighted F',
      value: 0.858,
      dataset: 'DIS-TE1-4 (2000 images)',
      sourceUrl: 'https://arxiv.org/abs/2404.09544',
      variantSpecific: false,
      hardwareContext: 'Method-level reference from base BiRefNet paper, NOT HR-matting-specific',
    },
    {
      metric: 'Max F',
      value: 0.900,
      dataset: 'DIS-TE1-4',
      sourceUrl: 'https://arxiv.org/abs/2404.09544',
      variantSpecific: false,
    },
    {
      metric: 'MAE',
      value: 0.035,
      dataset: 'DIS-TE1-4',
      sourceUrl: 'https://arxiv.org/abs/2404.09544',
      variantSpecific: false,
    },
    {
      metric: 'S-measure',
      value: 0.901,
      dataset: 'DIS-TE1-4',
      sourceUrl: 'https://arxiv.org/abs/2404.09544',
      variantSpecific: false,
    },
    {
      metric: 'Mean E-measure',
      value: 0.934,
      dataset: 'DIS-TE1-4',
      sourceUrl: 'https://arxiv.org/abs/2404.09544',
      variantSpecific: false,
    },
  ],
  status: 'candidate',
  architecture: 'BiRefNet-HR',
  quantization: 'fp16',
  modelCardUrl: 'https://huggingface.co/PinkPixel/birefnet-hr-matting-onnx',
};

// VIP Model 2: BEN2 Base
export const VIP_MODEL_2: ModelDefinition = {
  id: 'ben2-base',
  displayName: 'BEN2 Base (VIP)',
  tier: 'vip',
  task: 'portrait-matting',
  sourceRepo: 'PramaLLC/BEN2',
  sourceRevision: 'main',
  artifactUrl: 'https://huggingface.co/moonbox-dev/BEN2-ONNX/resolve/main/ben2_base.onnx',
  sha256: 'PLACEHOLDER_TO_BE_FILLED',
  license: 'MIT',
  inputWidth: 1024,
  inputHeight: 1024,
  outputType: 'alpha-matte',
  runtimeSupport: ['remote'],
  trainedOn: null,
  trainingDataset: 'DIS5K',
  qualityMetrics: [
    {
      metric: 'MAE',
      value: 0.0244,
      dataset: 'DIS5K',
      sourceUrl: 'https://arxiv.org/abs/2501.06230',
      variantSpecific: true,
    },
    {
      metric: 'S-measure',
      value: 0.937,
      dataset: 'DIS5K',
      sourceUrl: 'https://arxiv.org/abs/2501.06230',
      variantSpecific: true,
    },
  ],
  status: 'candidate',
  architecture: 'BEN2-Base',
  parameterCount: 50_000_000,
  quantization: 'fp16',
  modelCardUrl: 'https://huggingface.co/moonbox-dev/BEN2-ONNX',
};

// VIP Model 3: BiRefNet-V2 DIS5K
export const VIP_MODEL_3: ModelDefinition = {
  id: 'birefnet-v2-dis5k',
  displayName: 'BiRefNet-V2 DIS5K (VIP)',
  tier: 'vip',
  task: 'general-segmentation',
  sourceRepo: 'ZhengPeng7/BiRefNet-V2-DIS5K',
  sourceRevision: 'main',
  artifactUrl: 'https://huggingface.co/ZhengPeng7/BiRefNet-V2-DIS5K/resolve/main/model.onnx',
  sha256: 'PLACEHOLDER_TO_BE_FILLED',
  license: 'MIT',
  inputWidth: 1024,
  inputHeight: 1024,
  outputType: 'mask',
  runtimeSupport: ['remote'],
  trainedOn: null,
  trainingDataset: 'DIS5K, COD, HRSOD',
  qualityMetrics: [
    {
      metric: 'FPS',
      value: 18.4,
      dataset: 'DIS5K @ 1024x1024',
      sourceUrl: 'https://arxiv.org/abs/2611.11272',
      variantSpecific: true,
      hardwareContext: 'RTX 5090',
    },
    {
      metric: 'Peak Memory',
      value: 3.2,
      dataset: 'DIS5K @ 1024x1024',
      sourceUrl: 'https://arxiv.org/abs/2611.11272',
      variantSpecific: true,
      hardwareContext: 'RTX 5090, GB',
    },
  ],
  status: 'candidate',
  architecture: 'BiRefNet-V2',
  parameterCount: 90_000_000,
  quantization: 'fp16',
  modelCardUrl: 'https://huggingface.co/ZhengPeng7/BiRefNet-V2-DIS5K',
};

// VIP Model 4: BiRefNet-V2 Lite DIS5K
export const VIP_MODEL_4: ModelDefinition = {
  id: 'birefnet-v2-lite-dis5k',
  displayName: 'BiRefNet-V2 Lite DIS5K (VIP)',
  tier: 'vip',
  task: 'general-segmentation',
  sourceRepo: 'ZhengPeng7/BiRefNet-V2_lite-DIS5K',
  sourceRevision: 'main',
  artifactUrl: 'https://huggingface.co/ZhengPeng7/BiRefNet-V2_lite-DIS5K/resolve/main/model.onnx',
  sha256: 'PLACEHOLDER_TO_BE_FILLED',
  license: 'MIT',
  inputWidth: 1024,
  inputHeight: 1024,
  outputType: 'mask',
  runtimeSupport: ['remote'],
  trainedOn: null,
  trainingDataset: 'DIS5K',
  qualityMetrics: [
    {
      metric: 'FPS',
      value: 34.1,
      dataset: 'DIS-VD @ 1024x1024',
      sourceUrl: 'https://arxiv.org/abs/2611.11272',
      variantSpecific: true,
      hardwareContext: 'DINOv3-S+ backbone, 35M params',
    },
    {
      metric: 'Score',
      value: 0.907,
      dataset: 'DIS-VD',
      sourceUrl: 'https://arxiv.org/abs/2611.11272',
      variantSpecific: true,
      hardwareContext: 'Compared with Swin-L BiRefNet v1 at 0.891 on same benchmark',
    },
  ],
  status: 'candidate',
  architecture: 'BiRefNet-V2-Lite (DINOv3-S+)',
  parameterCount: 35_000_000,
  quantization: 'fp16',
  modelCardUrl: 'https://huggingface.co/ZhengPeng7/BiRefNet-V2_lite-DIS5K',
};

// Explicitly excluded
export const EXCLUDED_MODEL_BEN3 = {
  id: 'ben3',
  reason: 'Public repo releases only hypothesis-generator stage; headline score 0.905 applies to non-public full fusion pipeline. Public generator reports 0.8915. Not production-ready.',
  upstream: 'PramaLLC/BEN3',
};

// All models registry
export const ALL_MODELS: ModelDefinition[] = [
  DEFAULT_FREE_MODEL,
  VIP_MODEL_1,
  VIP_MODEL_2,
  VIP_MODEL_3,
  VIP_MODEL_4,
];

// Export manifest
export const MODEL_MANIFEST: ModelManifest = {
  version: 1,
  generatedAt: new Date().toISOString(),
  models: ALL_MODELS,
  defaultFreeModelId: 'birefnet-lite-512-int8',
  defaultVipModelId: 'birefnet-v2-dis5k',
};