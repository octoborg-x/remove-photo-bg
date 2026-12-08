/** Centralized Zod schemas for the application boundary validation */

import { z } from 'zod';

/** Model registry entry */
export const ModelSchema = z.object({
  id: z.string(),
  aliases: z.array(z.string()).optional(),
  file: z.string(),
  size: z.number().positive(),
  sha256: z.string().length(64),
  label: z.string(),
  description: z.string(),
  inputSize: z.number().positive(),
  outputIsProbability: z.boolean(),
  default: z.boolean().optional(),
  url: z.string().optional(),
  status: z.enum(['active', 'coming-soon', 'deprecated']).optional(),
  license: z.string().optional(),
  source: z.string().optional(),
});

export type Model = z.infer<typeof ModelSchema>;

/** Model manifest */
export const ModelManifestSchema = z.object({
  version: z.number().int().positive(),
  models: z.array(ModelSchema),
});

export type ModelManifest = z.infer<typeof ModelManifestSchema>;

/** Inference request */
export const InferenceRequestSchema = z.object({
  image: z.instanceof(Blob).or(z.instanceof(ImageBitmap)).or(z.instanceof(ImageData)),
  modelId: z.string(),
  signal: z.instanceof(AbortSignal).optional(),
});

export type InferenceRequest = z.infer<typeof InferenceRequestSchema>;

/** Inference result */
export const InferenceResultSchema = z.object({
  alphaMask: z.instanceof(ImageData),
  modelId: z.string(),
  runtime: z.enum(['webgpu', 'wasm', 'remote']),
  durationMs: z.number().nonnegative(),
  warnings: z.array(z.string()),
});

export type InferenceResult = z.infer<typeof InferenceResultSchema>;

/** Runtime capabilities */
export const RuntimeCapabilitiesSchema = z.object({
  webgpu: z.boolean(),
  wasmSimd: z.boolean(),
  wasmThreads: z.boolean(),
  maxTextureSize: z.number().positive().optional(),
});

export type RuntimeCapabilities = z.infer<typeof RuntimeCapabilitiesSchema>;

/** Export options */
export const ExportOptionsSchema = z.object({
  format: z.enum(['png', 'jpeg', 'webp']),
  quality: z.number().min(0).max(1).optional(),
  backgroundColor: z.string().optional(), // CSS color or 'transparent'
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
});

export type ExportOptions = z.infer<typeof ExportOptionsSchema>;

/** Session library entry */
export const SessionEntrySchema = z.object({
  id: z.string(),
  name: z.string(),
  sourceBlob: z.instanceof(Blob).optional(),
  sourceUrl: z.string().optional(),
  resultBlob: z.instanceof(Blob).optional(),
  resultUrl: z.string().optional(),
  maskBlob: z.instanceof(Blob).optional(),
  maskUrl: z.string().optional(),
  dimensions: z.object({
    width: z.number().positive(),
    height: z.number().positive(),
  }),
  modelId: z.string(),
  provider: z.enum(['wasm', 'webgpu']),
  timing: z.number().nonnegative(),
  maskSettings: z.object({
    threshold: z.number(),
    feather: z.number(),
  }).optional(),
  createdAt: z.number(),
  version: z.number().int().positive().default(1),
});

export type SessionEntry = z.infer<typeof SessionEntrySchema>;

/** Automation preset */
export const AutomationPresetSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(['photo', 'scene', 'social', 'composite']),
  settings: z.record(z.unknown()),
  createdAt: z.number(),
  updatedAt: z.number(),
});

export type AutomationPreset = z.infer<typeof AutomationPresetSchema>;