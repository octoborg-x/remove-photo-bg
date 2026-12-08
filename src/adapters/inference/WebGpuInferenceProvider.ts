/** WebGPU inference provider using onnxruntime-web */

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
    webgpu: {
      adapter?: { info?: Record<string, unknown>; limits?: Record<string, unknown>; features?: Set<string> };
      powerPreference?: string;
    };
  };
  InferenceSession: {
    create(modelPath: string, options?: { executionProviders?: string[]; graphOptimizationLevel?: string }): Promise<InferenceSession>;
  };
  Tensor: new (type: string, data: Float32Array, dims: number[]) => { dispose?: () => void };
}

export class WebGpuInferenceProvider implements InferenceProvider {
  readonly id = 'webgpu';
  readonly name = 'ONNX Runtime WebGPU';
  
  private session: InferenceSession | null = null;
  private modelId: string | null = null;
  private inputSize: number = 512;
  private ort: OrtModule | null = null;
  private initialized = false;
  private initializationPromise: Promise<void> | null = null;
  
  constructor(private webgpuWasmUrl: string, private modelUrl: string) {}
  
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
        
        this.ort = await import('onnxruntime-web') as unknown as OrtModule;
        
        // Configure WebGPU backend
        this.ort.env.wasm.wasmPaths = this.webgpuWasmUrl;
        this.ort.env.wasm.numThreads = 1;
        
        // On battery-saver laptops the default adapter is often the integrated GPU,
        // which cannot fit this model's intermediate tensors. Ask for the discrete GPU.
        if (this.ort.env.webgpu) {
          this.ort.env.webgpu.powerPreference = 'high-performance';
        }
        
        this.session = await this.ort.InferenceSession.create(this.modelUrl, {
          executionProviders: ['webgpu'],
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
  
  supports(_model: ModelDefinition, capabilities: RuntimeCapabilities): boolean {
    return capabilities.webgpu === true;
  }
  
  async run(input: InferenceRequest): Promise<InferenceResult> {
    if (!this.session || !this.ort || !this.initialized) {
      throw new Error('WebGPU provider not initialized');
    }
    
    const startTime = performance.now();
    const { image, modelId } = input;
    
    if (modelId !== this.modelId) {
      throw new Error(`Model mismatch: expected ${this.modelId}, got ${modelId}`);
    }
    
    const preprocessed = await this.preprocessImage(image);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const feeds: any = {
      input: new this.ort.Tensor('float32', preprocessed, [1, 3, this.inputSize, this.inputSize]),
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const results: any = await this.session.run(feeds);
    
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const output: any = results.output;
    const durationMs = performance.now() - startTime;
    
    const alphaMask = this.postprocessOutput(output);
    
    // Cleanup
    feeds.input.dispose?.();
    
    return {
      alphaMask,
      modelId: this.modelId!,
      runtime: 'webgpu',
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
      const canvas = new OffscreenCanvas(image.width, image.height);
      const ctx = canvas.getContext('2d')!;
      ctx.putImageData(image, 0, 0);
      bitmap = await canvas.convertToBlob({ type: 'image/png' }).then(b => createImageBitmap(b));
    }
    
    const canvas = new OffscreenCanvas(this.inputSize, this.inputSize);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0, this.inputSize, this.inputSize);
    
    const imageData = ctx.getImageData(0, 0, this.inputSize, this.inputSize);
    const { data } = imageData;
    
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
    let probData: Float32Array;
    
    if (output.data instanceof Float32Array) {
      probData = output.data;
    } else {
      probData = new Float32Array(output.data);
    }
    
    const [, , h, w] = output.dims;
    const alphaMask = new ImageData(w, h);
    
    for (let i = 0; i < probData.length; i++) {
      alphaMask.data[i * 4 + 3] = Math.round(probData[i] * 255);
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