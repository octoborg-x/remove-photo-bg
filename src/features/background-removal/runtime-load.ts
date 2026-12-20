// Browser APIs do not expose OS-level CPU or GPU utilisation, so the studio
// reports how much of the recent window the selected engine (WASM threads or
// WebGPU) was actually running this app's work. It reads 100% during an
// inference and decays to 0% once the engine is idle.

export const RUNTIME_LOAD_WINDOW_MS = 5000;
export const RUNTIME_LOAD_SAMPLE_MS = 500;
export const RUNTIME_LOAD_CAPACITY = RUNTIME_LOAD_WINDOW_MS / RUNTIME_LOAD_SAMPLE_MS;

export interface RuntimeLoadTracker {
  samples: boolean[];
}

export function createRuntimeLoadTracker(): RuntimeLoadTracker {
  return { samples: [] };
}

/** Records one busy/idle sample and returns the utilisation for the window. */
export function sampleRuntimeLoad(
  tracker: RuntimeLoadTracker,
  busy: boolean,
  capacity = RUNTIME_LOAD_CAPACITY,
): number {
  tracker.samples.push(busy);
  if (tracker.samples.length > capacity) {
    tracker.samples.splice(0, tracker.samples.length - capacity);
  }
  return runtimeLoadPercent(tracker.samples);
}

/** Percentage of busy samples, rounded to a whole number. */
export function runtimeLoadPercent(samples: readonly boolean[]): number {
  if (samples.length === 0) return 0;
  let busy = 0;
  for (const sample of samples) if (sample) busy += 1;
  return Math.round((busy / samples.length) * 100);
}
