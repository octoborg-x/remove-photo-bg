import { describe, it, expect } from 'vitest';
import {
  VIP_MODELS,
  formatVipBytes,
  vipModelTotals,
  vipPlanSummary,
} from './vip-models';

describe('VIP model plan', () => {
  it('lists every planned model as a browser-only WASM build', () => {
    expect(VIP_MODELS.length).toBeGreaterThan(0);
    for (const model of VIP_MODELS) {
      expect(model.execution).toBe('browser-wasm');
      expect(model.weightsBytes).toBeGreaterThan(0);
      expect(model.peakRamBytes).toBeGreaterThan(model.weightsBytes);
    }
  });

  it('keeps ids unique and sized for the engine picker', () => {
    const ids = VIP_MODELS.map((model) => model.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const model of VIP_MODELS) {
      expect(model.inputSize).toBeGreaterThanOrEqual(1024);
      expect(['fp16', 'int8']).toContain(model.precision);
    }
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
    expect(vipPlanSummary()).toMatch(/planned models · .* download · .* peak RAM · browser-only/);
  });
});
