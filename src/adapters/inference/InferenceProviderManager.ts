/** Inference provider factory and manager */

import type { InferenceProvider, RuntimeCapabilities } from './InferenceProvider';
import type { Model } from '../../schemas';
import { WasmInferenceProvider } from './WasmInferenceProvider';
import { WebGpuInferenceProvider } from './WebGpuInferenceProvider';

export interface ProviderDiagnostics {
  runtime: string;
  modelId: string;
  modelVersion: string;
  initializationMs: number;
  inferenceCount: number;
  totalInferenceMs: number;
  lastError: string | null;
  memoryPressure: boolean;
  contextLost: boolean;
}

export class InferenceProviderManager {
  private providers: InferenceProvider[] = [];
  private currentProvider: InferenceProvider | null = null;
  private currentModel: Model | null = null;
  private capabilities: RuntimeCapabilities = {
    webgpu: false,
    wasmSimd: true,
    wasmThreads: false,
  };
  private providerIds: Set<'wasm' | 'webgpu'> = new Set();
  private modelUrl: string;
  private initializationPromise: Promise<void> | null = null;
  private initializationError: Error | null = null;
  private diagnostics: ProviderDiagnostics = {
    runtime: 'unknown',
    modelId: '',
    modelVersion: '',
    initializationMs: 0,
    inferenceCount: 0,
    totalInferenceMs: 0,
    lastError: null,
    memoryPressure: false,
    contextLost: false,
  };
  
  constructor(
    private wasmUrl: string,
    private webgpuWasmUrl: string,
    modelUrl: string
  ) {
    this.modelUrl = modelUrl;
    this.detectCapabilities();
  }
  
  private async detectCapabilities(): Promise<void> {
    // Detect WebGPU support
    try {
      if ('gpu' in navigator) {
        const gpu = (navigator as { gpu: { requestAdapter(): Promise<unknown> } }).gpu;
        const adapter = await gpu.requestAdapter();
        if (adapter) {
          this.capabilities.webgpu = true;
        }
      }
    } catch {
      // WebGPU not available
    }
    
    // Detect WASM SIMD/threads
    try {
      const ort = await import('onnxruntime-web');
      this.capabilities.wasmSimd = ort.env.wasm.simd === true;
      this.capabilities.wasmThreads = (ort.env.wasm as { threads?: boolean }).threads === true;
    } catch {
      // Use defaults
    }
  }
  
  getCapabilities(): RuntimeCapabilities {
    return { ...this.capabilities };
  }
  
  async initializeProviders(model: Model): Promise<void> {
    // Prevent multiple simultaneous initializations
    if (this.initializationPromise) {
      await this.initializationPromise;
      if (this.initializationError) throw this.initializationError;
      return;
    }
    
    const startTime = performance.now();
    this.initializationError = null;
    
    this.initializationPromise = (async () => {
      try {
        this.currentModel = model;
        this.diagnostics.modelId = model.id;
        this.diagnostics.modelVersion = model.sha256?.slice(0, 8) || 'unknown';
        
        // Always create WASM provider as fallback (lazy-loaded)
        const wasmProvider = new WasmInferenceProvider(this.wasmUrl, this.modelUrl);
        await wasmProvider.initialize(model);
        this.providers.push(wasmProvider);
        this.providerIds.add('wasm');
        
        // Create WebGPU provider if supported (lazy-loaded, optional)
        if (this.capabilities.webgpu) {
          try {
            const webgpuProvider = new WebGpuInferenceProvider(this.webgpuWasmUrl, this.modelUrl);
            await webgpuProvider.initialize(model);
            this.providers.push(webgpuProvider);
            this.providerIds.add('webgpu');
          } catch (e) {
            console.warn('WebGPU provider initialization failed, falling back to WASM:', e);
            this.diagnostics.lastError = `WebGPU init failed: ${e instanceof Error ? e.message : String(e)}`;
          }
        }
        
        // Select best provider (prefer WebGPU if available)
        this.selectProvider();
        
        this.diagnostics.initializationMs = performance.now() - startTime;
        this.diagnostics.runtime = this.currentProvider?.id || 'none';
        
      } catch (e) {
        this.initializationError = e instanceof Error ? e : new Error(String(e));
        this.diagnostics.lastError = this.initializationError.message;
        throw this.initializationError;
      }
    })();
    
    await this.initializationPromise;
  }
  
  private selectProvider(preferWebGpu = true): void {
    if (preferWebGpu && this.providerIds.has('webgpu')) {
      const webgpu = this.providers.find(p => p.id === 'webgpu');
      if (webgpu) {
        this.currentProvider = webgpu;
        this.diagnostics.runtime = 'webgpu';
        return;
      }
    }
    
    // Fallback to WASM
    if (this.providerIds.has('wasm')) {
      const wasm = this.providers.find(p => p.id === 'wasm');
      this.currentProvider = wasm || this.providers[0] || null;
    } else {
      this.currentProvider = this.providers[0] || null;
    }
    this.diagnostics.runtime = this.currentProvider?.id || 'none';
  }
  
  getCurrentProvider(): InferenceProvider | null {
    return this.currentProvider;
  }
  
  getAvailableProviders(): InferenceProvider[] {
    return [...this.providers];
  }
  
  getDiagnostics(): ProviderDiagnostics {
    return { ...this.diagnostics };
  }
  
  async runInference(input: { image: Blob | ImageBitmap | ImageData; modelId: string; signal?: AbortSignal }): Promise<{ alphaMask: ImageData; provider: string; durationMs: number }> {
    if (!this.currentProvider) {
      throw new Error('No inference provider available');
    }
    
    if (!this.currentModel) {
      throw new Error('No model loaded');
    }
    
    if (input.modelId !== this.currentModel.id) {
      throw new Error(`Model mismatch: current ${this.currentModel.id}, requested ${input.modelId}`);
    }
    
    try {
      const result = await this.currentProvider.run(input);
      
      this.diagnostics.inferenceCount++;
      this.diagnostics.totalInferenceMs += result.durationMs;
      this.diagnostics.lastError = null;
      
      return {
        alphaMask: result.alphaMask,
        provider: this.currentProvider.id,
        durationMs: result.durationMs,
      };
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      this.diagnostics.lastError = error.message;
      
      // Check for WebGPU context loss
      if (error.message.includes('context lost') || error.message.includes('GPUDevice lost')) {
        this.diagnostics.contextLost = true;
        // Attempt fallback to WASM
        const providerId = this.currentProvider?.id;
        if (providerId === 'webgpu') {
          console.warn('WebGPU context lost, falling back to WASM');
          this.selectProvider(false);
          // After selecting fallback provider, check if we got WASM
          if (this.currentProvider && this.currentProvider.id === 'wasm') {
            return this.runInference(input);
          }
        }
      }
      
      // Check for memory pressure
      if (error.message.includes('out of memory') || error.message.includes('OOM')) {
        this.diagnostics.memoryPressure = true;
      }
      
      throw error;
    }
  }
  
  async switchProvider(providerId: string): Promise<boolean> {
    const provider = this.providers.find(p => p.id === providerId);
    if (provider && provider.supports(
      { id: this.currentModel!.id, inputSize: this.currentModel!.inputSize, outputIsProbability: this.currentModel!.outputIsProbability, file: this.currentModel!.file, sha256: this.currentModel!.sha256 },
      this.capabilities
    )) {
      this.currentProvider = provider;
      this.diagnostics.runtime = provider.id;
      return true;
    }
    return false;
  }
  
  async dispose(): Promise<void> {
    for (const provider of this.providers) {
      await provider.dispose?.();
    }
    this.providers = [];
    this.currentProvider = null;
    this.currentModel = null;
    this.initializationPromise = null;
  }
}