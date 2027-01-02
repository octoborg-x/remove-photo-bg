import { describe, it, expect } from 'vitest';
import { contentRangeHeader, coversFinalByte, parseByteRange } from './download-range';

const SIZE = 1000;

describe('gated model download ranges', () => {
  it('serves the whole object when no usable range is sent', () => {
    expect(parseByteRange(null, SIZE)).toBeNull();
    expect(parseByteRange('', SIZE)).toBeNull();
    expect(parseByteRange('items=0-10', SIZE)).toBeNull();
    expect(parseByteRange('bytes=0-10,20-30', SIZE)).toBeNull();
  });

  it('parses open, closed and suffix ranges', () => {
    expect(parseByteRange('bytes=0-99', SIZE)).toEqual({ start: 0, end: 99 });
    expect(parseByteRange('bytes=100-', SIZE)).toEqual({ start: 100, end: 999 });
    expect(parseByteRange('bytes=-50', SIZE)).toEqual({ start: 950, end: 999 });
    // A range that runs past the object is clamped, not rejected.
    expect(parseByteRange('bytes=900-5000', SIZE)).toEqual({ start: 900, end: 999 });
  });

  it('rejects a range that starts past the end', () => {
    expect(parseByteRange('bytes=1000-', SIZE)).toBe('unsatisfiable');
    expect(parseByteRange('bytes=1000-2000', SIZE)).toBe('unsatisfiable');
    expect(parseByteRange('bytes=-0', SIZE)).toBe('unsatisfiable');
    expect(parseByteRange('bytes=50-10', SIZE)).toBe('unsatisfiable');
  });

  it('spends the token only when the final byte is served', () => {
    expect(coversFinalByte(null, SIZE)).toBe(true);
    expect(coversFinalByte({ start: 0, end: 499 }, SIZE)).toBe(false);
    expect(coversFinalByte({ start: 500, end: 999 }, SIZE)).toBe(true);
    expect(coversFinalByte({ start: 900, end: 5000 }, SIZE)).toBe(true);
  });

  it('formats the Content-Range header', () => {
    expect(contentRangeHeader({ start: 0, end: 99 }, SIZE)).toBe('bytes 0-99/1000');
  });
});
