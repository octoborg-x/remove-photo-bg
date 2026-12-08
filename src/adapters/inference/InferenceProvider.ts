/** Provider-neutral inference contract */

export interface InferenceRequest {
  image: Blob | ImageBitmap | ImageData;
  modelId: string;
  signal?: AbortSignal;
}

export interface InferenceResult {
  alphaMask: ImageData;
  modelId: string;
  runtime: 'webgpu' | 'wasm' | 'remote';
  durationMs: number;
  warnings: string[];
}

export interface RuntimeCapabilities {
  webgpu: boolean;
  wasmSimd: boolean;
  wasmThreads: boolean;
  maxTextureSize?: number;
}

export interface ModelDefinition {
  id: string;
  inputSize: number;
  outputIsProbability: boolean;
  file: string;
  sha256: string;
}

export interface InferenceProvider {
  /** Check if this provider supports the given model and runtime capabilities */
  supports(model: ModelDefinition, capabilities: RuntimeCapabilities): boolean;
  
  /** Run inference on the given image */
  run(input: InferenceRequest): Promise<InferenceResult>;
  
  /** Optional cleanup */
  dispose?(): Promise<void> | void;
  
  /** Provider identifier for logging */
  readonly id: string;
  
  /** Human-readable name */
  readonly name: string;
}