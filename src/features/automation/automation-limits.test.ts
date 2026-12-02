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
  it('uses the free and VIP caps', () => {
    expect(FREE_BATCH_LIMIT).toBe(5);
    expect(VIP_BATCH_LIMIT).toBe(50);
    expect(batchLimitFor('free')).toBe(5);
    expect(batchLimitFor('vip')).toBe(50);
  });

  it('accepts a batch at the cap and rejects one over it', () => {
    expect(checkBatchSize('free', 5)).toEqual({ allowed: true, limit: 5, reason: null });
    expect(checkBatchSize('vip', 50).allowed).toBe(true);
    const overFree = checkBatchSize('free', 6);
    expect(overFree.allowed).toBe(false);
    expect(overFree.reason).toMatch(/Free batches are limited to 5/);
    const overVip = checkBatchSize('vip', 51);
    expect(overVip.allowed).toBe(false);
    expect(overVip.reason).toMatch(/VIP batches are limited to 50/);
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

describe('VIP entitlement gate', () => {
  it('does not release Automation before the full slice ships', () => {
    expect(AUTOMATION_RELEASE_ENABLED).toBe(false);
    expect(automationAvailable('free')).toBe(false);
    expect(automationAvailable('vip')).toBe(false);
  });
});
