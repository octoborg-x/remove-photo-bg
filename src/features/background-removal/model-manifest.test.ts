import { describe, it, expect } from 'vitest';
import {
  defaultModelId,
  loadModelsManifest,
  parseModelsManifest,
  readCachedModelsManifest,
  resolveModelParam,
  writeCachedModelsManifest,
  type ManifestStorage,
} from './model-manifest';
import type { ModelManifestEntry, ModelsManifest } from './types';

const entry = (over: Partial<ModelManifestEntry>): ModelManifestEntry => ({
  // The shipped product is Background Model 512 (INT8/FP16); its id is
  // 'birefnet-lite-engine-512-int8-fp16' while the file keeps the
  // precision-stating name.
  id: 'birefnet-lite-engine-512-int8-fp16',
  file: 'models/model_512_int8_fp16.onnx',
  url: '/models/model_512_int8_fp16.onnx',
  size: 60763193,
  sha256: 'a'.repeat(64),
  label: 'Background Model 512 (INT8/FP16)',
  inputSize: 512,
  outputIsProbability: true,
  ...over,
});

const models: ModelManifestEntry[] = [
  entry({ id: 'birefnet-lite-engine-512-int8-fp16', aliases: ['qmix-cut-512'], file: 'models/model_512_int8_fp16.onnx', default: true }),
  entry({ id: 'model_512_int0_fp16', file: 'models/model_512_int0_fp16.onnx' }),
  entry({ id: 'model_512_int0_fp32', file: 'models/model_512_int0_fp32.onnx' }),
];

describe('defaultModelId', () => {
  it('returns the entry flagged default', () => {
    expect(defaultModelId(models)).toBe('birefnet-lite-engine-512-int8-fp16');
  });

  it('falls back to the first entry when none is flagged', () => {
    const noDefault = models.map(({ default: _d, ...m }) => m);
    expect(defaultModelId(noDefault)).toBe('birefnet-lite-engine-512-int8-fp16');
  });

  it('returns undefined for an empty manifest', () => {
    expect(defaultModelId([])).toBeUndefined();
  });
});

function memoryStorage(): ManifestStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  };
}

describe('offline manifest cache', () => {
  const manifest: ModelsManifest = { version: 1, models };

  it('round-trips a manifest through storage', () => {
    const storage = memoryStorage();
    writeCachedModelsManifest(manifest, storage);
    expect(readCachedModelsManifest(storage)).toEqual(manifest);
  });

  it('ignores corrupt or empty cached values', () => {
    const storage = memoryStorage();
    storage.setItem('remove-bg:models-manifest', '{not json');
    expect(readCachedModelsManifest(storage)).toBeNull();
    storage.setItem('remove-bg:models-manifest', JSON.stringify({ models: [] }));
    expect(readCachedModelsManifest(storage)).toBeNull();
    expect(parseModelsManifest(null)).toBeNull();
  });

  it('uses the network copy and refreshes the cache', async () => {
    const storage = memoryStorage();
    const loaded = await loadModelsManifest({
      storage,
      fetcher: async () => manifest,
    });
    expect(loaded.source).toBe('network');
    expect(readCachedModelsManifest(storage)).toEqual(manifest);
  });

  it('falls back to the last good copy when the network is unavailable', async () => {
    const storage = memoryStorage();
    writeCachedModelsManifest(manifest, storage);
    const loaded = await loadModelsManifest({
      storage,
      fetcher: async () => {
        throw new Error('Failed to fetch');
      },
    });
    expect(loaded.source).toBe('cache');
    expect(loaded.manifest).toEqual(manifest);
  });

  it('still rejects when offline with no cached copy', async () => {
    await expect(
      loadModelsManifest({
        storage: memoryStorage(),
        fetcher: async () => {
          throw new Error('Failed to fetch');
        },
      }),
    ).rejects.toThrow('Failed to fetch');
  });
});

describe('resolveModelParam', () => {
  it('returns null for a null/empty param', () => {
    expect(resolveModelParam(models, null)).toBeNull();
    expect(resolveModelParam(models, '')).toBeNull();
  });

  it('resolves by manifest id', () => {
    expect(resolveModelParam(models, 'birefnet-lite-engine-512-int8-fp16')?.id).toBe('birefnet-lite-engine-512-int8-fp16');
    expect(resolveModelParam(models, 'model_512_int0_fp32')?.id).toBe('model_512_int0_fp32');
  });

  it('resolves by file leaf name', () => {
    expect(resolveModelParam(models, 'model_512_int8_fp16.onnx')?.id).toBe('birefnet-lite-engine-512-int8-fp16');
    expect(resolveModelParam(models, 'model_512_int0_fp16.onnx')?.id).toBe('model_512_int0_fp16');
  });

  it('resolves a retired id through the alias list', () => {
    expect(resolveModelParam(models, 'qmix-cut-512')?.id).toBe('birefnet-lite-engine-512-int8-fp16');
  });

  it('trims surrounding whitespace', () => {
    expect(resolveModelParam(models, '  model_512_int0_fp16  ')?.id).toBe('model_512_int0_fp16');
  });

  it('returns null for an unknown value', () => {
    expect(resolveModelParam(models, 'nope.onnx')).toBeNull();
  });
});
