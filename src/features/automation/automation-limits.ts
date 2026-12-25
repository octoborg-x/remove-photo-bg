// Product rules for the Automation tab. These are pure so the UI, the job
// submission path and the tests all read one source of truth.
//
// The runner is released for every plan: a free batch uses the free model on
// this device (up to FREE_BATCH_LIMIT images), a VIP batch has no image cap and
// will add the premium model packs once they are packaged. There is no
// account/billing backend in this build, so every session is Free.

export type Plan = 'free' | 'vip';

/** Free batches stay small; this is the existing product allowance. */
export const FREE_BATCH_LIMIT = 5;
/**
 * VIP batches have no fixed cap. The queue accepts the whole catalogue and the
 * runner still processes one image at a time for memory safety.
 */
export const VIP_BATCH_LIMIT = Number.POSITIVE_INFINITY;

/** The batch runner is live; VIP packs add models, not access. */
export const AUTOMATION_RELEASE_ENABLED = true;

/**
 * Heavy image jobs run one at a time. WebGPU and WASM devices are profiled
 * separately before this is raised; memory pressure, not throughput, is the
 * limiting factor.
 */
export const AUTOMATION_MAX_CONCURRENCY = 1;

export function batchLimitFor(plan: Plan): number {
  return plan === 'vip' ? VIP_BATCH_LIMIT : FREE_BATCH_LIMIT;
}

export function automationAvailable(_plan: Plan): boolean {
  return AUTOMATION_RELEASE_ENABLED;
}

export interface BatchCapCheck {
  allowed: boolean;
  limit: number;
  reason: string | null;
}

/** The authoritative batch-size check for a submission path. */
export function checkBatchSize(plan: Plan, count: number): BatchCapCheck {
  const limit = batchLimitFor(plan);
  if (!Number.isInteger(count) || count < 1) {
    return { allowed: false, limit, reason: 'Select at least one image.' };
  }
  if (count > limit) {
    return {
      allowed: false,
      limit,
      reason: `Free batches are limited to ${FREE_BATCH_LIMIT} images.`,
    };
  }
  return { allowed: true, limit, reason: null };
}
