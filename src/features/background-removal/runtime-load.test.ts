import { describe, it, expect } from 'vitest';
import {
  createRuntimeLoadTracker,
  sampleRuntimeLoad,
} from './runtime-load';

describe('runtime load', () => {
  it('starts idle at 0%', () => {
    const tracker = createRuntimeLoadTracker();
    expect(tracker.percent).toBe(0);
    expect(sampleRuntimeLoad(tracker, false)).toBe(0);
  });

  it('glides to 100% while the engine stays busy', () => {
    const tracker = createRuntimeLoadTracker();
    const readings = Array.from({ length: 40 }, () => sampleRuntimeLoad(tracker, true));
    expect(readings[0]).toBeGreaterThan(0);
    expect(readings[0]).toBeLessThan(100);
    expect(readings.at(-1)).toBe(100);
  });

  it('decays with momentum instead of stepping in tens', () => {
    const tracker = createRuntimeLoadTracker();
    for (let i = 0; i < 40; i += 1) sampleRuntimeLoad(tracker, true);
    const first = sampleRuntimeLoad(tracker, false);
    const second = sampleRuntimeLoad(tracker, false);
    expect(first).toBeLessThan(100);
    expect(first).toBeGreaterThan(second);
    expect(second).toBeGreaterThan(0);
    for (let i = 0; i < 40; i += 1) sampleRuntimeLoad(tracker, false);
    expect(tracker.percent).toBe(0);
  });

  it('honours a custom momentum', () => {
    const slow = createRuntimeLoadTracker();
    const fast = createRuntimeLoadTracker();
    expect(sampleRuntimeLoad(fast, true, 0.5)).toBeGreaterThan(
      sampleRuntimeLoad(slow, true, 0.1),
    );
  });
});
