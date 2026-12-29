/** Tests for domain layer */

import { describe, it, expect } from 'vitest';
import { InferenceStateMachine, ExportStateMachine } from '../src/domain/jobs';
import { FREE_ENTITLEMENT, VIP_ENTITLEMENT, getEntitlement, isModelAvailable, checkBatchSize } from '../src/domain/entitlements';
import { PRICING_TIERS } from '../src/domain/entitlements';
import { calculatePrice, formatPrice, getYearlySavings, compareTiers, getUpgradePath } from '../src/domain/pricing';
import type { ExportOptions } from '../src/domain/models';

describe('InferenceStateMachine', () => {
  const createJob = () => InferenceStateMachine.create('test-1', 'model-1');
  
  it('creates pending job', () => {
    const job = createJob();
    expect(job.id).toBe('test-1');
    expect(job.status).toBe('pending');
    expect(job.progress).toBe(0);
    expect(job.stage).toBe('download');
  });
  
  it('starts job', () => {
    const job = InferenceStateMachine.start(createJob());
    expect(job.status).toBe('running');
    expect(job.stage).toBe('init');
    expect(job.progress).toBe(5);
    expect(job.startedAt).toBeDefined();
  });
  
  it('updates progress', () => {
    let job = InferenceStateMachine.start(createJob());
    job = InferenceStateMachine.progress(job, 'inference', 50);
    expect(job.stage).toBe('inference');
    expect(job.progress).toBe(50);
  });
  
  it('completes job', () => {
    let job = InferenceStateMachine.start(createJob());
    const result = { alphaMask: new ImageData(10, 10), modelId: 'model-1', runtime: 'wasm' as const, durationMs: 100, warnings: [] };
    job = InferenceStateMachine.complete(job, result);
    expect(job.status).toBe('completed');
    expect(job.progress).toBe(100);
    expect(job.result).toBe(result);
    expect(job.completedAt).toBeDefined();
  });
  
  it('fails job', () => {
    let job = InferenceStateMachine.start(createJob());
    job = InferenceStateMachine.fail(job, 'Test error');
    expect(job.status).toBe('failed');
    expect(job.error).toBe('Test error');
  });
  
  it('cancels job', () => {
    let job = InferenceStateMachine.start(createJob());
    job = InferenceStateMachine.cancel(job);
    expect(job.status).toBe('cancelled');
  });
  
  it('throws on invalid transitions', () => {
    const job = InferenceStateMachine.complete(InferenceStateMachine.start(createJob()), {
      alphaMask: new ImageData(10, 10), modelId: 'm', runtime: 'wasm', durationMs: 1, warnings: []
    });
    expect(() => InferenceStateMachine.start(job)).toThrow();
    expect(() => InferenceStateMachine.fail(job, 'x')).toThrow();
    expect(() => InferenceStateMachine.cancel(job)).toThrow();
  });
  
  it('isTerminal works', () => {
    expect(InferenceStateMachine.isTerminal(createJob())).toBe(false);
    expect(InferenceStateMachine.isTerminal(InferenceStateMachine.complete(InferenceStateMachine.start(createJob()), {
      alphaMask: new ImageData(10, 10), modelId: 'm', runtime: 'wasm', durationMs: 1, warnings: []
    }))).toBe(true);
  });
  
  it('canRetry works', () => {
    const failed = InferenceStateMachine.fail(InferenceStateMachine.start(createJob()), 'err');
    expect(InferenceStateMachine.canRetry(failed)).toBe(true);
    const completed = InferenceStateMachine.complete(InferenceStateMachine.start(createJob()), {
      alphaMask: new ImageData(10, 10), modelId: 'm', runtime: 'wasm', durationMs: 1, warnings: []
    });
    expect(InferenceStateMachine.canRetry(completed)).toBe(false);
  });
});

describe('ExportStateMachine', () => {
  const options: ExportOptions = { format: 'png' };
  const image = new Blob(['test'], { type: 'image/png' });
  const mask = new ImageData(10, 10);
  
  it('creates and completes export', () => {
    let job = ExportStateMachine.create('exp-1', image, mask, options);
    expect(job.status).toBe('pending');
    job = ExportStateMachine.start(job);
    expect(job.status).toBe('running');
    job = ExportStateMachine.complete(job, new Blob(['result'], { type: 'image/png' }));
    expect(job.status).toBe('completed');
    expect(job.result).toBeDefined();
  });
});

describe('Entitlements', () => {
  it('free entitlement has correct limits', () => {
    expect(FREE_ENTITLEMENT.tier).toBe('free');
    expect(FREE_ENTITLEMENT.batchLimit).toBe(Number.POSITIVE_INFINITY);
    expect(FREE_ENTITLEMENT.concurrentJobs).toBe(1);
    expect(FREE_ENTITLEMENT.models).toContain('birefnet-lite-engine-512-int8-fp16');
  });
  
  it('vip entitlement leaves batches uncapped', () => {
    expect(VIP_ENTITLEMENT.batchLimit).toBe(Number.POSITIVE_INFINITY);
    expect(VIP_ENTITLEMENT.models.length).toBeGreaterThanOrEqual(1);
  });
  
  it('getEntitlement returns correct tier', () => {
    expect(getEntitlement('free')).toBe(FREE_ENTITLEMENT);
    expect(getEntitlement('vip')).toBe(VIP_ENTITLEMENT);
  });
  
  it('isModelAvailable checks model access', () => {
    expect(isModelAvailable(FREE_ENTITLEMENT, 'birefnet-lite-engine-512-int8-fp16')).toBe(true);
    expect(isModelAvailable(FREE_ENTITLEMENT, 'premium-model')).toBe(false);
  });
  
  it('checkBatchSize validates batch limits', () => {
    expect(checkBatchSize(FREE_ENTITLEMENT, 3)).toEqual({ allowed: true, max: Number.POSITIVE_INFINITY });
    expect(checkBatchSize(FREE_ENTITLEMENT, 5)).toEqual({ allowed: true, max: Number.POSITIVE_INFINITY });
    expect(checkBatchSize(FREE_ENTITLEMENT, 6)).toEqual({ allowed: true, max: Number.POSITIVE_INFINITY });
  });
});

describe('Pricing', () => {
  it('calculatePrice returns correct amount', () => {
    const free = PRICING_TIERS[0];
    const vip = PRICING_TIERS[1];
    expect(calculatePrice(free, 'monthly')).toBe(0);
    expect(calculatePrice(free, 'yearly')).toBe(0);
    expect(calculatePrice(vip, 'monthly')).toBe(9.99);
    expect(calculatePrice(vip, 'yearly')).toBe(99.99);
  });
  
  it('formatPrice formats correctly', () => {
    expect(formatPrice(0)).toBe('$0');
    expect(formatPrice(9.99)).toBe('$9.99');
    expect(formatPrice(99.99)).toBe('$99.99');
  });
  
  it('getYearlySavings calculates discount', () => {
    const vip = PRICING_TIERS[1];
    const savings = getYearlySavings(vip);
    // 9.99 * 12 = 119.88, yearly = 99.99, savings = (119.88 - 99.99) / 119.88 = ~16.6%
    expect(savings).toBeGreaterThan(0);
  });
  
  it('compareTiers builds feature matrix', () => {
    const matrix = compareTiers(PRICING_TIERS);
    // VIP includes "Everything in Free" which is a meta-feature
    expect(matrix['Everything in Free']).toBeDefined();
    expect(matrix['Everything in Free'].free).toBe(false);
    expect(matrix['Everything in Free'].vip).toBe(true);
    // Free tier has explicit features
    expect(matrix['Single image background removal']).toBeDefined();
    expect(matrix['Single image background removal'].free).toBe(true);
  });
  
  it('getUpgradePath returns next tier', () => {
    expect(getUpgradePath('free', PRICING_TIERS)?.id).toBe('vip');
    expect(getUpgradePath('vip', PRICING_TIERS)).toBeUndefined();
  });
});

describe('StorageAdapters', () => {
  it('MemoryStorageAdapter works', async () => {
    const { MemoryStorageAdapter } = await import('../src/adapters/storage');
    const adapter = new MemoryStorageAdapter();
    await adapter.set('key', { value: 42 });
    const result = await adapter.get<{ value: number }>('key');
    expect(result).toEqual({ value: 42 });
    await adapter.delete('key');
    expect(await adapter.get('key')).toBeNull();
  });
});