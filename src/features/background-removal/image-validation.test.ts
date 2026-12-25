import { describe, it, expect } from 'vitest';
import {
  ACCEPTED_MIME_TYPES,
  DEFAULT_UPLOAD_LIMITS,
  DESKTOP_DECODE_LIMITS,
  MOBILE_DECODE_LIMITS,
  decodeLimitsForDevice,
  formatLimitBytes,
  sniffImageDimensions,
  uploadLimitsForDevice,
  validateDecodableDimensions,
  validateFileTypeAndSize,
  validateDimensions,
} from './image-validation';

// validateFileTypeAndSize only reads .type and .size, so a stub avoids
// allocating a real 20 MB File just to test the cap boundary.
function fakeFile(type: string, size: number): File {
  return { type, size, name: 'photo' } as unknown as File;
}

describe('validateFileTypeAndSize', () => {
  it('accepts each declared image type at a normal size', () => {
    for (const type of ACCEPTED_MIME_TYPES) {
      expect(validateFileTypeAndSize(fakeFile(type, 1024))).toEqual({ ok: true });
    }
  });

  it('is case-insensitive about the MIME type', () => {
    expect(validateFileTypeAndSize(fakeFile('IMAGE/PNG', 1024))).toEqual({ ok: true });
  });

  it('rejects an unsupported MIME type, naming it', () => {
    const r = validateFileTypeAndSize(fakeFile('image/gif', 1024));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('image/gif');
  });

  it('rejects a missing/empty MIME type', () => {
    const r = validateFileTypeAndSize(fakeFile('', 1024));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('unknown');
  });

  it('rejects an empty file', () => {
    const r = validateFileTypeAndSize(fakeFile('image/png', 0));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/empty/i);
  });

  it('accepts a file exactly at the size cap', () => {
    const { maxBytes } = DEFAULT_UPLOAD_LIMITS;
    expect(validateFileTypeAndSize(fakeFile('image/jpeg', maxBytes))).toEqual({ ok: true });
  });

  it('rejects a file one byte over the size cap', () => {
    const { maxBytes } = DEFAULT_UPLOAD_LIMITS;
    const r = validateFileTypeAndSize(fakeFile('image/jpeg', maxBytes + 1));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('over');
  });

  it('honours custom limits', () => {
    const limits = { maxBytes: 100, maxLongestSide: 10 };
    expect(validateFileTypeAndSize(fakeFile('image/png', 100), limits)).toEqual({ ok: true });
    expect(validateFileTypeAndSize(fakeFile('image/png', 101), limits).ok).toBe(false);
  });
});

describe('validateDimensions', () => {
  it('accepts square and portrait/landscape images within the cap', () => {
    expect(validateDimensions(512, 512)).toEqual({ ok: true });
    expect(validateDimensions(100, 4096)).toEqual({ ok: true });
    expect(validateDimensions(4096, 100)).toEqual({ ok: true });
  });

  it('rejects a longest side one pixel over the cap', () => {
    const { maxLongestSide } = DEFAULT_UPLOAD_LIMITS;
    const r = validateDimensions(maxLongestSide + 1, 100);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('longest side');
  });

  it('rejects non-positive or non-finite dimensions', () => {
    for (const [w, h] of [
      [0, 100],
      [100, 0],
      [-1, 100],
      [NaN, 100],
      [100, Infinity],
    ]) {
      expect(validateDimensions(w, h).ok).toBe(false);
    }
  });
});

describe('formatLimitBytes', () => {
  it('renders whole megabytes', () => {
    expect(formatLimitBytes(20 * 1024 * 1024)).toBe('20 MB');
    expect(formatLimitBytes(1 * 1024 * 1024)).toBe('1 MB');
  });
});

describe('device-aware upload limits', () => {
  it('gives phones 20 MB and desktops 50 MB, both at the 4096 px side cap', () => {
    expect(uploadLimitsForDevice('mobile')).toEqual({
      maxBytes: 20 * 1024 * 1024,
      maxLongestSide: 4096,
    });
    expect(uploadLimitsForDevice('desktop')).toEqual({
      maxBytes: 50 * 1024 * 1024,
      maxLongestSide: 4096,
    });
    // Unknown devices keep the conservative phone cap.
    expect(uploadLimitsForDevice('unknown')).toEqual(uploadLimitsForDevice('mobile'));
  });

  it('widens the decode guard on desktop but keeps a mobile bomb guard', () => {
    expect(decodeLimitsForDevice('desktop').maxPixels).toBeGreaterThan(
      decodeLimitsForDevice('mobile').maxPixels,
    );
    expect(decodeLimitsForDevice('unknown')).toEqual(decodeLimitsForDevice('mobile'));
  });
});

describe('validateDecodableDimensions', () => {
  it('accepts a 48 MP phone photo so it can be downscaled later', () => {
    expect(validateDecodableDimensions(8000, 6000, MOBILE_DECODE_LIMITS)).toEqual({ ok: true });
    expect(validateDecodableDimensions(8000, 6000, DESKTOP_DECODE_LIMITS)).toEqual({ ok: true });
  });

  it('rejects a decompression bomb by pixel count', () => {
    const r = validateDecodableDimensions(20000, 20000, DESKTOP_DECODE_LIMITS);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/too large/i);
  });

  it('rejects an over-long side even when the pixel count is small', () => {
    expect(validateDecodableDimensions(17000, 100, DESKTOP_DECODE_LIMITS).ok).toBe(false);
  });

  it('rejects non-positive or non-finite dimensions', () => {
    expect(validateDecodableDimensions(0, 100, DESKTOP_DECODE_LIMITS).ok).toBe(false);
    expect(validateDecodableDimensions(NaN, 100, DESKTOP_DECODE_LIMITS).ok).toBe(false);
  });
});

function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d], 8);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

function jpegHeader(width: number, height: number): Uint8Array {
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
  const sof = new Uint8Array(19);
  sof[0] = 0xff;
  sof[1] = 0xc0;
  sof[2] = 0x00;
  sof[3] = 0x11;
  sof[4] = 0x08;
  sof[5] = (height >> 8) & 0xff;
  sof[6] = height & 0xff;
  sof[7] = (width >> 8) & 0xff;
  sof[8] = width & 0xff;
  const bytes = new Uint8Array(2 + app0.length + sof.length);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes.set(app0, 2);
  bytes.set(sof, 2 + app0.length);
  return bytes;
}

function riffHeader(chunk: string): Uint8Array {
  const bytes = new Uint8Array(30);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  bytes.set([0x57, 0x45, 0x42, 0x50], 8);
  bytes.set(Array.from(chunk, (c) => c.charCodeAt(0)), 12);
  return bytes;
}

function webpVp8x(width: number, height: number): Uint8Array {
  const bytes = riffHeader('VP8X');
  bytes.set([0x0a, 0x00, 0x00, 0x00], 16);
  const w = width - 1;
  const h = height - 1;
  bytes[24] = w & 0xff;
  bytes[25] = (w >> 8) & 0xff;
  bytes[26] = (w >> 16) & 0xff;
  bytes[27] = h & 0xff;
  bytes[28] = (h >> 8) & 0xff;
  bytes[29] = (h >> 16) & 0xff;
  return bytes;
}

function webpVp8(width: number, height: number): Uint8Array {
  const bytes = riffHeader('VP8 ');
  bytes[23] = 0x9d;
  bytes[24] = 0x01;
  bytes[25] = 0x2a;
  bytes[26] = width & 0xff;
  bytes[27] = (width >> 8) & 0x3f;
  bytes[28] = height & 0xff;
  bytes[29] = (height >> 8) & 0x3f;
  return bytes;
}

function webpVp8l(width: number, height: number): Uint8Array {
  const bytes = riffHeader('VP8L');
  bytes[20] = 0x2f;
  const bits = (width - 1) | ((height - 1) << 14);
  new DataView(bytes.buffer).setUint32(21, bits, true);
  return bytes;
}

describe('sniffImageDimensions', () => {
  it('reads PNG IHDR dimensions without decoding', () => {
    expect(sniffImageDimensions(pngHeader(1920, 1080))).toEqual({ width: 1920, height: 1080 });
  });

  it('reads JPEG SOF dimensions past an APP0 segment', () => {
    expect(sniffImageDimensions(jpegHeader(4032, 3024))).toEqual({ width: 4032, height: 3024 });
  });

  it('reads the three WebP header variants', () => {
    expect(sniffImageDimensions(webpVp8x(1600, 1200))).toEqual({ width: 1600, height: 1200 });
    expect(sniffImageDimensions(webpVp8(640, 480))).toEqual({ width: 640, height: 480 });
    expect(sniffImageDimensions(webpVp8l(100, 200))).toEqual({ width: 100, height: 200 });
  });

  it('returns null for unknown or truncated headers so the caller falls back', () => {
    expect(sniffImageDimensions(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(sniffImageDimensions(new Uint8Array(24))).toBeNull();
  });

  it('feeds validateDecodableDimensions so a bomb is rejected before decode', () => {
    const bomb = sniffImageDimensions(pngHeader(30000, 30000));
    expect(bomb).toEqual({ width: 30000, height: 30000 });
    expect(validateDecodableDimensions(bomb!.width, bomb!.height, DESKTOP_DECODE_LIMITS).ok).toBe(false);
  });
});
