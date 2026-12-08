/** Domain models - pure TypeScript types with no external dependencies */

export interface ModelMetadata {
  id: string;
  aliases: string[];
  file: string;
  size: number;
  sha256: string;
  label: string;
  description: string;
  inputSize: number;
  outputIsProbability: boolean;
  isDefault: boolean;
  url?: string;
  status?: 'active' | 'coming-soon' | 'deprecated';
  license?: string;
  source?: string;
}

export interface ModelManifest {
  version: number;
  models: ModelMetadata[];
}

export interface InferenceJob {
  id: string;
  modelId: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  progress: number; // 0-100
  stage: 'download' | 'init' | 'preprocess' | 'inference' | 'postprocess' | 'done';
  result?: InferenceResult;
  error?: string;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
}

export interface InferenceResult {
  alphaMask: ImageData;
  modelId: string;
  runtime: 'webgpu' | 'wasm' | 'remote';
  durationMs: number;
  warnings: string[];
}

export interface ExportJob {
  id: string;
  sourceImage: Blob;
  alphaMask: ImageData;
  options: ExportOptions;
  status: 'pending' | 'running' | 'completed' | 'failed';
  result?: Blob;
  error?: string;
  createdAt: number;
}

export interface ExportOptions {
  format: 'png' | 'jpeg' | 'webp';
  quality?: number; // 0-1 for jpeg/webp
  backgroundColor?: string; // CSS color or 'transparent'
  width?: number;
  height?: number;
}

export interface SessionProject {
  id: string;
  name: string;
  sourceBlob: Blob;
  resultBlob?: Blob;
  maskBlob?: Blob;
  dimensions: { width: number; height: number };
  modelId: string;
  provider: 'wasm' | 'webgpu';
  timing: number;
  maskSettings?: { threshold: number; feather: number };
  createdAt: number;
  version: number;
}

export interface Entitlement {
  tier: 'free' | 'vip';
  batchLimit: number;
  concurrentJobs: number;
  models: string[]; // Model IDs available to this tier
}

export interface PricingTier {
  id: string;
  name: string;
  priceMonthly: number;
  priceYearly: number;
  features: string[];
  models: string[];
  batchLimit: number;
}