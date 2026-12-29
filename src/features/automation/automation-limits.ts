// Product rules for the Automation tab. These are pure so the UI, the job
// submission path and the tests all read one source of truth.
//
// The runner is released for every plan and the queue is unbounded: a batch can
// carry any number of images, and the runner still processes one at a time for
// memory safety. A VIP pack changes the model, not the batch size.

export type Plan = 'free' | 'vip';

/** Batches are uncapped on every plan; kept as the plan's limit for callers. */
export const FREE_BATCH_LIMIT = Number.POSITIVE_INFINITY;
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
      reason: `Batches are limited to ${limit} images.`,
    };
  }
  return { allowed: true, limit, reason: null };
}
