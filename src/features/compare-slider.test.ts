import { describe, it, expect } from 'vitest';
import { clampPercent, clampZoom, gestureAxis, nextCompareZoom } from './compare-slider';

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

describe('clampZoom', () => {
  it('keeps zoom inside 0–1000 at whole-percent steps', () => {
    expect(clampZoom(0)).toBe(0);
    expect(clampZoom(100)).toBe(100);
    expect(clampZoom(200)).toBe(200);
    expect(clampZoom(1000)).toBe(1000);
    expect(clampZoom(42.6)).toBe(43);
  });

  it('clamps out-of-range and non-finite values', () => {
    expect(clampZoom(-12)).toBe(0);
    expect(clampZoom(1200)).toBe(1000);
    expect(clampZoom(Number.NaN)).toBe(100);
  });
});

describe('nextCompareZoom', () => {
  it('cycles ×1 → ×2 → ×3 → ×5 → ×10 → ×1', () => {
    expect(nextCompareZoom(100)).toBe(200);
    expect(nextCompareZoom(200)).toBe(300);
    expect(nextCompareZoom(300)).toBe(500);
    expect(nextCompareZoom(500)).toBe(1000);
    expect(nextCompareZoom(1000)).toBe(100);
  });

  it('moves an arbitrary zoom to the next level', () => {
    expect(nextCompareZoom(0)).toBe(100);
    expect(nextCompareZoom(150)).toBe(200);
    expect(nextCompareZoom(999)).toBe(1000);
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
