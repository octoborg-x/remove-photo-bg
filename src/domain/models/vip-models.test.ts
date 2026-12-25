import { describe, it, expect } from 'vitest';
import {
  VIP_MODELS,
  formatVipBytes,
  vipModelById,
  vipModelRateCents,
  vipModelTotals,
  vipPlanSummary,
} from './vip-models';

describe('VIP model plan', () => {
  it('lists every model as a real browser-only WASM download', () => {
    expect(VIP_MODELS.length).toBeGreaterThan(0);
    for (const model of VIP_MODELS) {
      expect(model.execution).toBe('browser-wasm');
      expect(model.weightsBytes).toBeGreaterThan(0);
      expect(model.peakRamBytes).toBeGreaterThan(model.weightsBytes);
      expect(model.url).toMatch(/^https:\/\/huggingface\.co\/.+\/resolve\/main\/.+\.onnx$/);
      expect(model.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(model.license).toBeTruthy();
      expect(model.sourceUrl).toContain(model.sourceLabel);
    }
  });

  it('keeps ids unique and sized for the engine picker', () => {
    const ids = VIP_MODELS.map((model) => model.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const model of VIP_MODELS) {
      expect(model.inputSize).toBeGreaterThanOrEqual(1024);
      expect(['fp16', 'int8']).toContain(model.precision);
      expect(['imagenet', 'unit']).toContain(model.normalization);
      expect(['none', 'sigmoid', 'minmax']).toContain(model.outputNormalization);
    }
  });

  it('prices premium packs from the landing-page unit tiers', () => {
    expect(vipModelRateCents('missing-model')).toBe(0);
    expect(vipModelRateCents(null)).toBe(0);
    for (const model of VIP_MODELS) {
      expect(vipModelRateCents(model.id)).toBe(model.demoRateCents);
      expect([2, 5, 10]).toContain(model.demoRateCents);
    }
    expect(vipModelById(VIP_MODELS[0].id)).toBe(VIP_MODELS[0]);
  });

  it('totals the download and takes the largest single-run memory', () => {
    const totals = vipModelTotals();
    expect(totals.models).toBe(VIP_MODELS.length);
    expect(totals.downloadBytes).toBe(
      VIP_MODELS.reduce((sum, model) => sum + model.weightsBytes, 0),
    );
    expect(totals.peakRamBytes).toBe(
      Math.max(...VIP_MODELS.map((model) => model.peakRamBytes)),
    );
    expect(totals.browserOnly).toBe(true);
  });

  it('formats bytes and the plan summary', () => {
    expect(formatVipBytes(820 * 1024 * 1024)).toBe('820 MB');
    expect(formatVipBytes(1.6 * 1024 * 1024 * 1024)).toBe('1.6 GB');
    expect(vipPlanSummary()).toMatch(
      /free-preview models · .* total · .* peak RAM · browser-only/,
    );
  });
});
