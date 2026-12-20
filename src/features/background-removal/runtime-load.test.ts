import { describe, it, expect } from 'vitest';
import {
  createRuntimeLoadTracker,
  runtimeLoadPercent,
  sampleRuntimeLoad,
} from './runtime-load';

describe('runtime load', () => {
  it('reports 0% with no samples', () => {
    expect(runtimeLoadPercent([])).toBe(0);
  });

  it('averages the busy samples in the window', () => {
    expect(runtimeLoadPercent([true, true, false, false])).toBe(50);
    expect(runtimeLoadPercent([true, true, true, false])).toBe(75);
    expect(runtimeLoadPercent([false, false])).toBe(0);
  });

  it('keeps only the newest samples', () => {
    const tracker = createRuntimeLoadTracker();
    for (let i = 0; i < 4; i += 1) sampleRuntimeLoad(tracker, true, 4);
    expect(tracker.samples).toHaveLength(4);
    const percent = sampleRuntimeLoad(tracker, false, 4);
    expect(tracker.samples).toEqual([true, true, true, false]);
    expect(percent).toBe(75);
  });

  it('reads 100% while every recent sample was busy', () => {
    const tracker = createRuntimeLoadTracker();
    expect(sampleRuntimeLoad(tracker, true)).toBe(100);
    expect(sampleRuntimeLoad(tracker, true)).toBe(100);
  });
});
