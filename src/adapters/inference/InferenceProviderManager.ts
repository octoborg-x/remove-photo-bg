/** Inference provider factory and manager */

import type { InferenceProvider, RuntimeCapabilities } from './InferenceProvider';
import type { Model } from '../../schemas';
import { WasmInferenceProvider } from './WasmInferenceProvider';
import { WebGpuInferenceProvider } from './WebGpuInferenceProvider';

export class InferenceProviderManager {
  private providers: InferenceProvider[] = [];
  private currentProvider: InferenceProvider | null = null;
  private currentModel: Model | null = null;
  private capabilities: RuntimeCapabilities = {
    webgpu: false,
    wasmSimd: true,
    wasmThreads: false,
  };
  
  constructor(
    private wasmUrl: string,
    private webgpuWasmUrl: string,
    private modelUrl: string
  ) {
    this.detectCapabilities();
  }
  
  private async detectCapabilities(): Promise<void> {
    // Detect WebGPU support
    try {
      if ('gpu' in navigator) {
        const adapter = await (navigator as { gpu: { requestAdapter(): Promise<unknown> } }).gpu.requestAdapter();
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
      // Check for threading support
      this.capabilities.wasmThreads = (ort.env.wasm as { threads?: boolean }).threads === true;
    } catch {
      // Use defaults
    }
  }
  
  getCapabilities(): RuntimeCapabilities {
    return { ...this.capabilities };
  }
  
  async initializeProviders(model: Model): Promise<void> {
    this.currentModel = model;
    
    // Always create WASM provider as fallback
    const wasmProvider = new WasmInferenceProvider(this.wasmUrl, this.modelUrl);
    await wasmProvider.initialize(model);
    this.providers.push(wasmProvider);
    
    // Create WebGPU provider if supported
    if (this.capabilities.webgpu) {
      try {
        const webgpuProvider = new WebGpuInferenceProvider(this.webgpuWasmUrl, this.modelUrl);
        await webgpuProvider.initialize(model);
        this.providers.push(webgpuProvider);
      } catch (e) {
        console.warn('WebGPU provider initialization failed, falling back to WASM:', e);
      }
    }
    
    // Select best provider (prefer WebGPU if available)
    this.selectProvider();
  }
  
  private selectProvider(preferWebGpu = true): void {
    if (preferWebGpu) {
      const webgpu = this.providers.find(p => p.id === 'webgpu');
      if (webgpu) {
        this.currentProvider = webgpu;
        return;
      }
    }
    
    // Fallback to WASM
    const wasm = this.providers.find(p => p.id === 'wasm');
    this.currentProvider = wasm || this.providers[0] || null;
  }
  
  getCurrentProvider(): InferenceProvider | null {
    return this.currentProvider;
  }
  
  getAvailableProviders(): InferenceProvider[] {
    return [...this.providers];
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
    
    const result = await this.currentProvider.run(input);
    
    return {
      alphaMask: result.alphaMask,
      provider: this.currentProvider.id,
      durationMs: result.durationMs,
    };
  }
  
  async switchProvider(providerId: string): Promise<boolean> {
    const provider = this.providers.find(p => p.id === providerId);
    if (provider && provider.supports(
      { id: this.currentModel!.id, inputSize: this.currentModel!.inputSize, outputIsProbability: this.currentModel!.outputIsProbability, file: this.currentModel!.file, sha256: this.currentModel!.sha256 },
      this.capabilities
    )) {
      this.currentProvider = provider;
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
  }
}