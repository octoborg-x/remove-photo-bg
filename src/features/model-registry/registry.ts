// Model Registry Service
// Provides model lookup, eligibility, and manifest generation

import { 
  ModelDefinition, 
  ModelManifest, 
  isModelAvailableForTier, 
  getAvailableModels,
  ALL_MODELS,
  MODEL_MANIFEST 
} from './types.js';

export class ModelRegistry {
  private models: ModelDefinition[];
  private manifest: ModelManifest;

  constructor(models: ModelDefinition[] = ALL_MODELS) {
    this.models = models;
    this.manifest = {
      ...MODEL_MANIFEST,
      models: this.models,
      generatedAt: new Date().toISOString(),
    };
  }

  getAll(): ModelDefinition[] {
    return [...this.models];
  }

  getById(id: string): ModelDefinition | undefined {
    return this.models.find(m => m.id === id);
  }

  getByTier(tier: 'free' | 'vip'): ModelDefinition[] {
    return this.models.filter(m => m.tier === tier);
  }

  getApproved(tier: 'free' | 'vip'): ModelDefinition[] {
    return this.models.filter(m => m.tier === tier && m.status === 'approved');
  }

  getAvailableForUser(userTier: 'free' | 'vip'): ModelDefinition[] {
    return getAvailableModels(this.models, userTier);
  }

  isAvailable(modelId: string, userTier: 'free' | 'vip'): boolean {
    const model = this.getById(modelId);
    if (!model) return false;
    return isModelAvailableForTier(model, userTier);
  }

  getDefaultFree(): ModelDefinition {
    const model = this.getById(this.manifest.defaultFreeModelId);
    if (!model) throw new Error('Default free model not found');
    return model;
  }

  getDefaultVip(): ModelDefinition | undefined {
    if (!this.manifest.defaultVipModelId) return undefined;
    return this.getById(this.manifest.defaultVipModelId);
  }

  getManifest(): ModelManifest {
    return { ...this.manifest, generatedAt: new Date().toISOString() };
  }

  updateModelStatus(id: string, status: ModelDefinition['status']): boolean {
    const model = this.models.find(m => m.id === id);
    if (!model) return false;
    model.status = status;
    return true;
  }

  // Validate model integrity
  validateModel(model: ModelDefinition): { valid: boolean; errors: string[] } {
    const errors: string[] = [];
    
    if (!model.id) errors.push('Missing id');
    if (!model.displayName) errors.push('Missing displayName');
    if (!model.artifactUrl) errors.push('Missing artifactUrl');
    if (model.sha256 === 'PLACEHOLDER_TO_BE_FILLED') {
      errors.push('SHA256 not verified (placeholder)');
    }
    if (model.inputWidth <= 0 || model.inputHeight <= 0) {
      errors.push('Invalid input dimensions');
    }
    if (model.qualityMetrics.length === 0) {
      errors.push('No quality metrics provided');
    }
    for (const qm of model.qualityMetrics) {
      if (!qm.sourceUrl) errors.push(`Missing sourceUrl for metric ${qm.metric}`);
      if (typeof qm.value !== 'number') errors.push(`Invalid value for metric ${qm.metric}`);
    }
    if (!model.license) errors.push('Missing license');
    
    return { valid: errors.length === 0, errors };
  }

  // Validate all models
  validateAll(): { allValid: boolean; results: Array<{ modelId: string; valid: boolean; errors: string[] }> } {
    const results = this.models.map(m => {
      const { valid, errors } = this.validateModel(m);
      return { modelId: m.id, valid, errors };
    });
    return { allValid: results.every(r => r.valid), results };
  }
}

// Singleton instance
export const modelRegistry = new ModelRegistry();

// Export for worker/edge use
export function createModelRegistry(models?: ModelDefinition[]): ModelRegistry {
  return new ModelRegistry(models);
}