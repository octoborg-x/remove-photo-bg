// Single-range parsing for the gated model download. Pure so the resume
// behaviour (and the "do not burn the token on the first byte" rule) is testable
// without R2.

export interface ByteRange {
  start: number;
  end: number;
}

export type RangeResult = ByteRange | 'unsatisfiable' | null;

/**
 * Parse a `Range: bytes=...` header.
 *  - no header / an unusable header → null (serve the whole object)
 *  - `bytes=100-`  → 100..size-1
 *  - `bytes=-500`  → last 500 bytes
 *  - `bytes=0-499` → clamped to the object
 *  - a start beyond the object → 'unsatisfiable' (416)
 * Multi-range requests are ignored (full body) rather than half-answered.
 */
export function parseByteRange(header: string | null | undefined, size: number): RangeResult {
  if (!header) return null;
  const value = header.trim();
  if (!value.toLowerCase().startsWith('bytes=')) return null;
  const spec = value.slice(6).trim();
  if (!spec || spec.includes(',')) return null;
  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return null;

  if (rawStart === '') {
    const suffix = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'unsatisfiable';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }

  const start = Number.parseInt(rawStart, 10);
  if (!Number.isFinite(start) || start >= size) return 'unsatisfiable';
  const end = rawEnd === '' ? size - 1 : Math.min(Number.parseInt(rawEnd, 10), size - 1);
  if (!Number.isFinite(end) || end < start) return 'unsatisfiable';
  return { start, end };
}

/** True when a response for this range carries the object's final byte, which is
 *  the point at which the download token is spent. */
export function coversFinalByte(range: ByteRange | null, size: number): boolean {
  return range === null || range.end >= size - 1;
}

export function contentRangeHeader(range: ByteRange, size: number): string {
  return `bytes ${range.start}-${range.end}/${size}`;
}
