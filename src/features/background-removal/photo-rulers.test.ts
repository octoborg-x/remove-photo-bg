import { describe, it, expect } from 'vitest';
import { rulerLabel, rulerTicks } from './photo-rulers';

describe('rulerTicks', () => {
  it('maps product pixels onto the displayed ruler length', () => {
    const ticks = rulerTicks(500, 1000);
    expect(ticks[0]).toEqual({ position: 0, value: 0 });
    expect(ticks[ticks.length - 1]).toEqual({ position: 500, value: 1000 });
    // 1000 product px over 500 screen px is 0.5 px per unit; a 100-unit step
    // keeps the labels at least 48 screen px apart.
    expect(ticks[1].value).toBe(100);
    expect(ticks[1].position).toBeCloseTo(50, 5);
  });

  it('chooses a larger step on a short ruler', () => {
    const ticks = rulerTicks(120, 4000);
    expect(ticks.length).toBeGreaterThan(1);
    const gap = ticks[1].position - ticks[0].position;
    expect(gap).toBeGreaterThanOrEqual(48);
    expect(gap).toBeLessThan(48 * 2.5);
  });

  it('always ends on the product size', () => {
    const ticks = rulerTicks(333, 777);
    expect(ticks[ticks.length - 1].value).toBe(777);
    expect(ticks[ticks.length - 1].position).toBe(333);
  });

  it('returns no ticks for an empty stage or source', () => {
    expect(rulerTicks(0, 1000)).toEqual([]);
    expect(rulerTicks(500, 0)).toEqual([]);
    expect(rulerTicks(Number.NaN, 1000)).toEqual([]);
  });
});

describe('rulerLabel', () => {
  it('rounds to whole product pixels', () => {
    expect(rulerLabel(0)).toBe('0');
    expect(rulerLabel(199.6)).toBe('200');
  });

  it('never prints a non-finite value', () => {
    expect(rulerLabel(Number.NaN)).toBe('');
    expect(rulerLabel(Number.POSITIVE_INFINITY)).toBe('');
  });
});
