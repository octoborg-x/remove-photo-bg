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
  it('leaves every plan uncapped', () => {
    expect(FREE_BATCH_LIMIT).toBe(Number.POSITIVE_INFINITY);
    expect(VIP_BATCH_LIMIT).toBe(Number.POSITIVE_INFINITY);
    expect(batchLimitFor('free')).toBe(Number.POSITIVE_INFINITY);
    expect(batchLimitFor('vip')).toBe(Number.POSITIVE_INFINITY);
  });

  it('accepts a batch of any size', () => {
    expect(checkBatchSize('free', 5)).toEqual({
      allowed: true,
      limit: Number.POSITIVE_INFINITY,
      reason: null,
    });
    expect(checkBatchSize('vip', 500).allowed).toBe(true);
    expect(checkBatchSize('free', 6).allowed).toBe(true);
    expect(checkBatchSize('free', 5000).allowed).toBe(true);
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
