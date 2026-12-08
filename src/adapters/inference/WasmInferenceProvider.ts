/** WASM inference provider using onnxruntime-web */

import type { InferenceProvider, InferenceRequest, InferenceResult, ModelDefinition, RuntimeCapabilities } from './InferenceProvider';
import type { Model } from '../../schemas';
import type { InferenceSession } from 'onnxruntime-web';

// Type for the ort module - use a simple interface to avoid complex type issues
interface OrtModule {
  env: {
    wasm: {
      wasmPaths: string;
      numThreads: number;
      simd: boolean;
    };
  };
  InferenceSession: {
    create(modelPath: string, options?: { executionProviders?: string[]; graphOptimizationLevel?: string }): Promise<InferenceSession>;
  };
  Tensor: new (type: string, data: Float32Array, dims: number[]) => { dispose?: () => void };
}

export class WasmInferenceProvider implements InferenceProvider {
  readonly id = 'wasm';
  readonly name = 'ONNX Runtime WASM';
  
  private session: InferenceSession | null = null;
  private modelId: string | null = null;
  private inputSize: number = 512;
  private ort: OrtModule | null = null;
  private initialized = false;
  private initializationPromise: Promise<void> | null = null;
  
  constructor(private wasmUrl: string, private modelUrl: string) {}
  
  async initialize(model: Model): Promise<void> {
    if (this.initialized) return;
    
    if (this.initializationPromise) {
      await this.initializationPromise;
      return;
    }
    
    this.initializationPromise = (async () => {
      try {
        this.modelId = model.id;
        this.inputSize = model.inputSize;
        
        // Dynamic import of onnxruntime-web to avoid blocking main thread
        this.ort = await import('onnxruntime-web') as unknown as OrtModule;
        
        // Configure WASM backend
        this.ort.env.wasm.wasmPaths = this.wasmUrl;
        // Use all available cores for the threaded WASM build when SharedArrayBuffer is available
        if (typeof SharedArrayBuffer !== 'undefined' && typeof navigator !== 'undefined' && navigator.hardwareConcurrency) {
          this.ort.env.wasm.numThreads = Math.min(4, navigator.hardwareConcurrency);
        } else {
          this.ort.env.wasm.numThreads = 1;
        }
        
        // Create session
        this.session = await this.ort.InferenceSession.create(this.modelUrl, {
          executionProviders: ['wasm'],
          graphOptimizationLevel: 'all',
        });
        
        this.initialized = true;
      } catch (e) {
        this.initialized = false;
        throw e;
      }
    })();
    
    await this.initializationPromise;
  }
  
  supports(_model: ModelDefinition, _capabilities: RuntimeCapabilities): boolean {
    // WASM is always available as fallback
    return true;
  }
  
  async run(input: InferenceRequest): Promise<InferenceResult> {
    if (!this.session || !this.ort || !this.initialized) {
      throw new Error('WASM provider not initialized');
    }
    
    const startTime = performance.now();
    const { image, modelId } = input;
    
    if (modelId !== this.modelId) {
      throw new Error(`Model mismatch: expected ${this.modelId}, got ${modelId}`);
    }
    
    // Preprocess image to model input size
    const preprocessed = await this.preprocessImage(image);
    
    // Run inference using ort.Tensor (matching the worker pattern)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const feeds: any = {
      input: new this.ort.Tensor('float32', preprocessed, [1, 3, this.inputSize, this.inputSize]),
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const results: any = await this.session.run(feeds);
    
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const output: any = results.output; // Assuming single output named 'output'
    const durationMs = performance.now() - startTime;
    
    // Post-process output to alpha mask
    const alphaMask = this.postprocessOutput(output);
    
    // Cleanup
    feeds.input.dispose?.();
    
    return {
      alphaMask,
      modelId: this.modelId!,
      runtime: 'wasm',
      durationMs,
      warnings: [],
    };
  }
  
  private async preprocessImage(image: Blob | ImageBitmap | ImageData): Promise<Float32Array> {
    let bitmap: ImageBitmap;
    
    if (image instanceof Blob) {
      bitmap = await createImageBitmap(image);
    } else if (image instanceof ImageBitmap) {
      bitmap = image;
    } else {
      // ImageData - convert to bitmap
      const canvas = new OffscreenCanvas(image.width, image.height);
      const ctx = canvas.getContext('2d')!;
      ctx.putImageData(image, 0, 0);
      bitmap = await canvas.convertToBlob({ type: 'image/png' }).then(b => createImageBitmap(b));
    }
    
    // Resize to model input size
    const canvas = new OffscreenCanvas(this.inputSize, this.inputSize);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0, this.inputSize, this.inputSize);
    
    const imageData = ctx.getImageData(0, 0, this.inputSize, this.inputSize);
    const { data } = imageData;
    
    // Convert to CHW format, normalize to [0,1]
    const input = new Float32Array(3 * this.inputSize * this.inputSize);
    for (let y = 0; y < this.inputSize; y++) {
      for (let x = 0; x < this.inputSize; x++) {
        const idx = (y * this.inputSize + x) * 4;
        input[0 * this.inputSize * this.inputSize + y * this.inputSize + x] = data[idx] / 255;
        input[1 * this.inputSize * this.inputSize + y * this.inputSize + x] = data[idx + 1] / 255;
        input[2 * this.inputSize * this.inputSize + y * this.inputSize + x] = data[idx + 2] / 255;
      }
    }
    
    return input;
  }
  
  private postprocessOutput(output: { data: Float32Array | number[]; dims: number[] }): ImageData {
    // Handle different output formats
    let probData: Float32Array;
    
    if (output.data instanceof Float32Array) {
      probData = output.data;
    } else {
      probData = new Float32Array(output.data);
    }
    
    const [, , h, w] = output.dims; // NCHW format
    const alphaMask = new ImageData(w, h);
    
    for (let i = 0; i < probData.length; i++) {
      alphaMask.data[i * 4 + 3] = Math.round(probData[i] * 255);
      // RGB can be anything since alpha is what matters
      alphaMask.data[i * 4] = 255;
      alphaMask.data[i * 4 + 1] = 255;
      alphaMask.data[i * 4 + 2] = 255;
    }
    
    return alphaMask;
  }
  
  async dispose(): Promise<void> {
    if (this.session) {
      await this.session.release();
      this.session = null;
    }
    this.initialized = false;
    this.initializationPromise = null;
  }
}