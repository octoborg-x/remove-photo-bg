// Upload validation per MVP_OPENHANDS.md §6: accept JPEG/PNG/WebP, enforce a
// file-size cap and a longest-side cap, and never trust the file extension.
// The MIME type is checked here and the decode result is checked by the caller
// (an image that fails to decode is rejected there), so a mislabelled file is
// caught either way.
//
// Two caps are enforced before any pixels are decoded:
// - a device-aware file-size cap (phones get 20 MB, desktops 50 MB), and
// - a decoded-size guard read straight from the file header, so a small file
//   that declares enormous dimensions is rejected before the browser allocates
//   the full bitmap. The user-facing 4096 px cap still runs after the adaptive
//   downscale, because larger sources are reduced rather than refused.

export const ACCEPTED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type DeviceClass = 'mobile' | 'desktop' | 'unknown';

export interface UploadLimits {
  /** Maximum file size in bytes. */
  maxBytes: number;
  /** Maximum length of the longest side in pixels. */
  maxLongestSide: number;
}

export interface DecodeLimits {
  /** Maximum decoded pixel count; bounds the RGBA buffer allocated on decode. */
  maxPixels: number;
  /** Maximum decoded longest side; bounds a single bitmap dimension. */
  maxSide: number;
}

/** Phones keep the original 20 MB cap; desktops have the headroom for 50 MB. */
export const MOBILE_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
export const DESKTOP_UPLOAD_MAX_BYTES = 50 * 1024 * 1024;
export const UPLOAD_MAX_LONGEST_SIDE = 4096;

// Initial limits from the spec. Kept as the mobile/unknown default so callers
// that pass no limits keep the documented 20 MB behaviour.
export const DEFAULT_UPLOAD_LIMITS: UploadLimits = {
  maxBytes: MOBILE_UPLOAD_MAX_BYTES,
  maxLongestSide: UPLOAD_MAX_LONGEST_SIDE,
};

// Decode guards are deliberately far above the 4096 px processing cap: they
// only stop decompression bombs (a small file that decodes to gigabytes), while
// a normal 48 MP phone photo (8000x6000) still passes and is downscaled later.
export const MOBILE_DECODE_LIMITS: DecodeLimits = { maxPixels: 64_000_000, maxSide: 10_000 };
export const DESKTOP_DECODE_LIMITS: DecodeLimits = { maxPixels: 120_000_000, maxSide: 16_384 };

export function uploadLimitsForDevice(deviceClass: DeviceClass = 'unknown'): UploadLimits {
  return {
    maxBytes: deviceClass === 'desktop' ? DESKTOP_UPLOAD_MAX_BYTES : MOBILE_UPLOAD_MAX_BYTES,
    maxLongestSide: UPLOAD_MAX_LONGEST_SIDE,
  };
}

export function decodeLimitsForDevice(deviceClass: DeviceClass = 'unknown'): DecodeLimits {
  return deviceClass === 'desktop' ? DESKTOP_DECODE_LIMITS : MOBILE_DECODE_LIMITS;
}

export type ValidationResult = { ok: true } | { ok: false; reason: string };

export interface ImageDimensions {
  width: number;
  height: number;
}

export function formatLimitBytes(bytes: number): string {
  return `${Math.round(bytes / 1048576)} MB`;
}

/** Validates the file's declared type and size. Dimensions need a decode first. */
export function validateFileTypeAndSize(
  file: File,
  limits: UploadLimits = DEFAULT_UPLOAD_LIMITS,
): ValidationResult {
  const type = (file.type || '').toLowerCase();
  if (!ACCEPTED_MIME_TYPES.includes(type as (typeof ACCEPTED_MIME_TYPES)[number])) {
    const shown = type || 'unknown';
    return {
      ok: false,
      reason: `Unsupported file type "${shown}". Use a JPEG, PNG, or WebP image.`,
    };
  }
  if (file.size <= 0) {
    return { ok: false, reason: 'The file is empty.' };
  }
  if (file.size > limits.maxBytes) {
    return {
      ok: false,
      reason:
        `The file is ${(file.size / 1048576).toFixed(1)} MB, over the ` +
        `${formatLimitBytes(limits.maxBytes)} limit. Resize it and try again.`,
    };
  }
  return { ok: true };
}

/** Validates decoded pixel dimensions against the longest-side cap. */
export function validateDimensions(
  width: number,
  height: number,
  limits: UploadLimits = DEFAULT_UPLOAD_LIMITS,
): ValidationResult {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { ok: false, reason: 'The image has no usable pixel dimensions.' };
  }
  const longest = Math.max(width, height);
  if (longest > limits.maxLongestSide) {
    return {
      ok: false,
      reason:
        `The image is ${width}x${height}; the longest side must be at most ` +
        `${limits.maxLongestSide} px. Resize it and try again.`,
    };
  }
  return { ok: true };
}

/**
 * Guards the decoded bitmap size before the browser allocates it. Unlike
 * `validateDimensions` this is not the processing cap: a larger source is
 * downscaled later, so only genuinely unsafe dimensions are rejected here.
 */
export function validateDecodableDimensions(
  width: number,
  height: number,
  limits: DecodeLimits = DESKTOP_DECODE_LIMITS,
): ValidationResult {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { ok: false, reason: 'The image has no usable pixel dimensions.' };
  }
  const longest = Math.max(width, height);
  if (longest > limits.maxSide || width * height > limits.maxPixels) {
    return {
      ok: false,
      reason:
        `The image is ${width}x${height}, too large to decode safely on this ` +
        'device. Resize it and try again.',
    };
  }
  return { ok: true };
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
  );
}

function readU16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readU16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU24LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0
  );
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(bytes[offset + i]);
  return out;
}

function sniffPng(bytes: Uint8Array): ImageDimensions | null {
  if (bytes.length < 24) return null;
  if (bytes[0] !== 0x89 || ascii(bytes, 1, 3) !== 'PNG') return null;
  // The IHDR chunk must come first; its width/height are big-endian at 16/20.
  if (ascii(bytes, 12, 4) !== 'IHDR') return null;
  const width = readU32BE(bytes, 16);
  const height = readU32BE(bytes, 20);
  return width > 0 && height > 0 ? { width, height } : null;
}

function sniffJpeg(bytes: Uint8Array): ImageDimensions | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 <= bytes.length) {
    if (bytes[i] !== 0xff) {
      i += 1;
      continue;
    }
    let marker = bytes[i + 1];
    // Fill bytes: any number of 0xFF before the marker code.
    while (marker === 0xff && i + 2 < bytes.length) {
      i += 1;
      marker = bytes[i + 1];
    }
    // Standalone markers carry no length segment.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    // Start of scan / end of image: no more headers to read.
    if (marker === 0xda || marker === 0xd9) return null;
    if (i + 4 > bytes.length) return null;
    const segmentLength = readU16BE(bytes, i + 2);
    if (segmentLength < 2) return null;
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 && // DHT
      marker !== 0xc8 && // JPG extension
      marker !== 0xcc; // DAC
    if (isSof) {
      if (i + 9 > bytes.length) return null;
      const height = readU16BE(bytes, i + 5);
      const width = readU16BE(bytes, i + 7);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    i += 2 + segmentLength;
  }
  return null;
}

function sniffWebp(bytes: Uint8Array): ImageDimensions | null {
  if (bytes.length < 30) return null;
  if (ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return null;
  const chunk = ascii(bytes, 12, 4);
  if (chunk === 'VP8X') {
    return { width: readU24LE(bytes, 24) + 1, height: readU24LE(bytes, 27) + 1 };
  }
  if (chunk === 'VP8 ') {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    const width = readU16LE(bytes, 26) & 0x3fff;
    const height = readU16LE(bytes, 28) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunk === 'VP8L') {
    if (bytes[20] !== 0x2f) return null;
    // 14 bits width-1, then 14 bits height-1, little-endian bit order.
    const bits = readU32LE(bytes, 21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >>> 14) & 0x3fff) + 1;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}

/**
 * Reads pixel dimensions from the file header without decoding the image.
 * Returns null when the format is unknown or the header is truncated; callers
 * then fall back to the post-decode dimension check.
 */
export function sniffImageDimensions(bytes: Uint8Array): ImageDimensions | null {
  return sniffPng(bytes) ?? sniffJpeg(bytes) ?? sniffWebp(bytes);
}
