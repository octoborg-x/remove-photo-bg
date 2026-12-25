// Browser APIs do not expose OS-level CPU or GPU utilisation, so the studio
// reports how much of the recent window the selected engine (WASM threads or
// WebGPU) was actually running this app's work. Samples arrive every 100 ms and
// the readout moves with momentum, so it glides to the real value instead of
// stepping through coarse multiples of ten.

export const RUNTIME_LOAD_SAMPLE_MS = 100;
/** Share of the remaining gap to the current target closed by one tick. */
export const RUNTIME_LOAD_MOMENTUM = 0.2;
/** Close enough to idle/full to snap to a clean 0 or 100. */
const RUNTIME_LOAD_SNAP = 0.5;

export interface RuntimeLoadTracker {
  /** Smoothed utilisation, 0–100. Starts idle. */
  percent: number;
}

export function createRuntimeLoadTracker(): RuntimeLoadTracker {
  return { percent: 0 };
}

/** Records one busy/idle sample and returns the smoothed utilisation. */
export function sampleRuntimeLoad(
  tracker: RuntimeLoadTracker,
  busy: boolean,
  momentum = RUNTIME_LOAD_MOMENTUM,
): number {
  const target = busy ? 100 : 0;
  tracker.percent += (target - tracker.percent) * momentum;
  if (tracker.percent < RUNTIME_LOAD_SNAP) tracker.percent = 0;
  if (tracker.percent > 100 - RUNTIME_LOAD_SNAP) tracker.percent = 100;
  return Math.round(tracker.percent);
}
