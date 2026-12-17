import { describe, it, expect } from 'vitest';
import {
  AUTOMATION_MAX_CONCURRENCY,
  AUTOMATION_RELEASE_ENABLED,
  FREE_BATCH_LIMIT,
  VIP_BATCH_LIMIT,
  automationAvailable,
  batchLimitFor,
  checkBatchSize,
} from './automation-limits';

describe('batch limits', () => {
  it('caps Free and leaves VIP batches uncapped', () => {
    expect(FREE_BATCH_LIMIT).toBe(5);
    expect(VIP_BATCH_LIMIT).toBe(Number.POSITIVE_INFINITY);
    expect(batchLimitFor('free')).toBe(5);
    expect(batchLimitFor('vip')).toBe(Number.POSITIVE_INFINITY);
  });

  it('accepts a batch at the free cap and rejects one over it', () => {
    expect(checkBatchSize('free', 5)).toEqual({ allowed: true, limit: 5, reason: null });
    expect(checkBatchSize('vip', 500).allowed).toBe(true);
    const overFree = checkBatchSize('free', 6);
    expect(overFree.allowed).toBe(false);
    expect(overFree.reason).toMatch(/Free batches are limited to 5/);
  });

  it('rejects an empty or non-integer batch', () => {
    expect(checkBatchSize('free', 0).allowed).toBe(false);
    expect(checkBatchSize('free', -1).allowed).toBe(false);
    expect(checkBatchSize('free', 2.5).allowed).toBe(false);
  });

  it('keeps heavy jobs serial', () => {
    expect(AUTOMATION_MAX_CONCURRENCY).toBe(1);
  });
});

describe('Automation release gate', () => {
  it('opens the runner to every plan; VIP adds models, not access', () => {
    expect(AUTOMATION_RELEASE_ENABLED).toBe(true);
    expect(automationAvailable('free')).toBe(true);
    expect(automationAvailable('vip')).toBe(true);
  });
});
