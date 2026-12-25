import { describe, it, expect } from 'vitest';
import { clampPercent, gestureAxis } from './compare-slider';

describe('clampPercent', () => {
  it('keeps values inside 0–100', () => {
    expect(clampPercent(0)).toBe(0);
    expect(clampPercent(50)).toBe(50);
    expect(clampPercent(100)).toBe(100);
  });

  it('clamps out-of-range values', () => {
    expect(clampPercent(-20)).toBe(0);
    expect(clampPercent(140)).toBe(100);
  });

  it('falls back to the midpoint for non-finite input', () => {
    expect(clampPercent(Number.NaN)).toBe(50);
    expect(clampPercent(Number.POSITIVE_INFINITY)).toBe(100);
  });
});

describe('gestureAxis', () => {
  it('ignores taps and small jitter', () => {
    expect(gestureAxis(0, 0)).toBe('none');
    expect(gestureAxis(3, 4)).toBe('none');
  });

  it('treats a sideways drag as a slider gesture', () => {
    expect(gestureAxis(24, 4)).toBe('horizontal');
    expect(gestureAxis(-24, 4)).toBe('horizontal');
  });

  it('treats a vertical drag as a page scroll', () => {
    expect(gestureAxis(4, 24)).toBe('vertical');
    expect(gestureAxis(4, -24)).toBe('vertical');
  });

  it('breaks a tie toward the slider', () => {
    expect(gestureAxis(12, 12)).toBe('horizontal');
  });

  it('honours a custom threshold', () => {
    expect(gestureAxis(5, 4, 4)).toBe('horizontal');
    expect(gestureAxis(3, 3, 4)).toBe('none');
  });
});
