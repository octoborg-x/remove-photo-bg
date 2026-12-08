/** Pure domain state machines for job processing */

import type { InferenceJob, InferenceResult, ExportJob, ExportOptions } from '../models';

/** Inference job state machine - pure functions, no side effects */
export const InferenceStateMachine = {
  /** Create a new pending job */
  create(id: string, modelId: string): InferenceJob {
    return {
      id,
      modelId,
      status: 'pending',
      progress: 0,
      stage: 'download',
      createdAt: Date.now(),
    };
  },

  /** Start the job */
  start(job: InferenceJob): InferenceJob {
    if (job.status !== 'pending') {
      throw new Error(`Cannot start job in ${job.status} state`);
    }
    return {
      ...job,
      status: 'running',
      stage: 'init',
      progress: 5,
      startedAt: Date.now(),
    };
  },

  /** Update progress */
  progress(job: InferenceJob, stage: InferenceJob['stage'], progress: number): InferenceJob {
    if (job.status !== 'running') {
      throw new Error(`Cannot update progress for job in ${job.status} state`);
    }
    return {
      ...job,
      stage,
      progress: Math.min(100, Math.max(0, progress)),
    };
  },

  /** Complete successfully */
  complete(job: InferenceJob, result: InferenceResult): InferenceJob {
    if (job.status !== 'running') {
      throw new Error(`Cannot complete job in ${job.status} state`);
    }
    return {
      ...job,
      status: 'completed',
      stage: 'done',
      progress: 100,
      result,
      completedAt: Date.now(),
    };
  },

  /** Fail with error */
  fail(job: InferenceJob, error: string): InferenceJob {
    if (job.status === 'completed' || job.status === 'cancelled') {
      throw new Error(`Cannot fail job in ${job.status} state`);
    }
    return {
      ...job,
      status: 'failed',
      error,
      completedAt: Date.now(),
    };
  },

  /** Cancel the job */
  cancel(job: InferenceJob): InferenceJob {
    if (job.status === 'completed' || job.status === 'cancelled') {
      throw new Error(`Cannot cancel job in ${job.status} state`);
    }
    return {
      ...job,
      status: 'cancelled',
      completedAt: Date.now(),
    };
  },

  /** Check if job is in terminal state */
  isTerminal(job: InferenceJob): boolean {
    return job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled';
  },

  /** Check if job can be retried */
  canRetry(job: InferenceJob): boolean {
    return job.status === 'failed' || job.status === 'cancelled';
  },
};

/** Export job state machine */
export const ExportStateMachine = {
  create(id: string, sourceImage: Blob, alphaMask: ImageData, options: ExportOptions): ExportJob {
    return {
      id,
      sourceImage,
      alphaMask,
      options,
      status: 'pending',
      createdAt: Date.now(),
    };
  },

  start(job: ExportJob): ExportJob {
    if (job.status !== 'pending') {
      throw new Error(`Cannot start export in ${job.status} state`);
    }
    return { ...job, status: 'running' };
  },

  complete(job: ExportJob, result: Blob): ExportJob {
    if (job.status !== 'running') {
      throw new Error(`Cannot complete export in ${job.status} state`);
    }
    return { ...job, status: 'completed', result };
  },

  fail(job: ExportJob, error: string): ExportJob {
    if (job.status === 'completed') {
      throw new Error(`Cannot fail export in ${job.status} state`);
    }
    return { ...job, status: 'failed', error };
  },

  isTerminal(job: ExportJob): boolean {
    return job.status === 'completed' || job.status === 'failed';
  },
};

/** Progress stage weights for smoother progress reporting */
export const PROGRESS_STAGES: Record<string, { stage: InferenceJob['stage']; weight: number }> = {
  download: { stage: 'download', weight: 0.15 },
  init: { stage: 'init', weight: 0.15 },
  preprocess: { stage: 'preprocess', weight: 0.10 },
  inference: { stage: 'inference', weight: 0.50 },
  postprocess: { stage: 'postprocess', weight: 0.10 },
};