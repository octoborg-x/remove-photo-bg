// Text overlays for the Photo result. The tool is a vector layer, not baked
// pixels: `TextOverlay` is plain data, so the editor can re-open and change it,
// and `drawTextOverlays` is the single place that rasterises it for preview,
// export and library persistence. No model, no API, no external font files.

export type TextAlign = 'left' | 'center' | 'right';

// System stacks only: `font-src 'self'` means no CDN font may be requested, and
// these resolve without a download on every supported browser.
export const TEXT_FONTS = [
  {
    id: 'sans',
    label: 'Sans',
    stack: 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  },
  {
    id: 'serif',
    label: 'Serif',
    stack: 'Georgia, "Times New Roman", Times, serif',
  },
  {
    id: 'mono',
    label: 'Mono',
    stack: 'ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", Menlo, monospace',
  },
  {
    id: 'display',
    label: 'Display',
    stack: 'Impact, "Arial Black", "Franklin Gothic Bold", sans-serif',
  },
  {
    id: 'hand',
    label: 'Handwriting',
    stack: '"Segoe Script", "Bradley Hand", "Comic Sans MS", cursive',
  },
] as const;

export type TextFontId = (typeof TEXT_FONTS)[number]['id'];

export const TEXT_WEIGHTS = [300, 400, 500, 600, 700, 800, 900] as const;

export interface TextOverlay {
  id: string;
  text: string;
  /** Centre of the text block as a fraction of the canvas (0..1). */
  x: number;
  y: number;
  /** Font size as a fraction of the canvas height (0.09 = 9%). */
  size: number;
  font: TextFontId;
  weight: number;
  italic: boolean;
  color: string;
  /** How the lines align inside the block (the block itself stays centred). */
  align: TextAlign;
  /** Extra tracking in em. */
  letterSpacing: number;
  /** Line height multiplier. */
  lineHeight: number;
  /** Degrees, clockwise. */
  rotation: number;
  opacity: number;
  shadow: boolean;
  /** Outline width as a fraction of the font size (0 = no outline). */
  strokeWidth: number;
  strokeColor: string;
}

export const TEXT_LIMITS = {
  minSize: 0.015,
  maxSize: 0.4,
  minOpacity: 0.05,
  maxOpacity: 1,
  minRotation: -180,
  maxRotation: 180,
  minLetterSpacing: -0.1,
  maxLetterSpacing: 0.5,
  minLineHeight: 0.8,
  maxLineHeight: 3,
  maxTextLength: 240,
  maxLines: 12,
  maxStrokeWidth: 0.2,
} as const;

const DEFAULT_OVERLAY: Omit<TextOverlay, 'id'> = {
  text: 'Your text',
  x: 0.5,
  y: 0.5,
  size: 0.09,
  font: 'sans',
  weight: 700,
  italic: false,
  color: '#ffffff',
  align: 'center',
  letterSpacing: 0,
  lineHeight: 1.15,
  rotation: 0,
  opacity: 1,
  shadow: true,
  strokeWidth: 0,
  strokeColor: '#0f172a',
};

let idCounter = 0;

function newId(): string {
  idCounter += 1;
  return `text-${idCounter}-${Math.random().toString(36).slice(2, 8)}`;
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function isCssColor(value: string): boolean {
  return /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) || /^rgba?\(/i.test(value);
}

export function isTextFontId(value: unknown): value is TextFontId {
  return TEXT_FONTS.some((font) => font.id === value);
}

export function textFontStack(id: TextFontId): string {
  return TEXT_FONTS.find((font) => font.id === id)?.stack ?? TEXT_FONTS[0].stack;
}

export function textFontString(overlay: TextOverlay, fontSizePx: number): string {
  const style = overlay.italic ? 'italic ' : '';
  return `${style}${overlay.weight} ${fontSizePx}px ${textFontStack(overlay.font)}`;
}

export function splitTextLines(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .slice(0, TEXT_LIMITS.maxLines);
}

/** Normalises every stored field so the renderer and the panel agree. */
export function clampTextOverlay(overlay: TextOverlay): TextOverlay {
  return {
    ...overlay,
    text: String(overlay.text ?? '').slice(0, TEXT_LIMITS.maxTextLength),
    x: clampNumber(overlay.x, 0, 1),
    y: clampNumber(overlay.y, 0, 1),
    size: clampNumber(overlay.size, TEXT_LIMITS.minSize, TEXT_LIMITS.maxSize),
    font: isTextFontId(overlay.font) ? overlay.font : 'sans',
    weight: TEXT_WEIGHTS.includes(overlay.weight as (typeof TEXT_WEIGHTS)[number])
      ? overlay.weight
      : 700,
    italic: Boolean(overlay.italic),
    color: isCssColor(overlay.color) ? overlay.color : '#ffffff',
    align: overlay.align === 'left' || overlay.align === 'right' ? overlay.align : 'center',
    letterSpacing: clampNumber(
      overlay.letterSpacing,
      TEXT_LIMITS.minLetterSpacing,
      TEXT_LIMITS.maxLetterSpacing,
    ),
    lineHeight: clampNumber(
      overlay.lineHeight,
      TEXT_LIMITS.minLineHeight,
      TEXT_LIMITS.maxLineHeight,
    ),
    rotation: clampNumber(overlay.rotation, TEXT_LIMITS.minRotation, TEXT_LIMITS.maxRotation),
    opacity: clampNumber(overlay.opacity, TEXT_LIMITS.minOpacity, TEXT_LIMITS.maxOpacity),
    shadow: Boolean(overlay.shadow),
    strokeWidth: clampNumber(overlay.strokeWidth, 0, TEXT_LIMITS.maxStrokeWidth),
    strokeColor: isCssColor(overlay.strokeColor) ? overlay.strokeColor : '#0f172a',
  };
}

export function createTextOverlay(partial: Partial<TextOverlay> = {}): TextOverlay {
  return clampTextOverlay({ ...DEFAULT_OVERLAY, ...partial, id: partial.id ?? newId() });
}

export interface TextMetricsSummary {
  lines: string[];
  fontSize: number;
  lineHeight: number;
  /** Width of the widest line, in canvas pixels. */
  blockWidth: number;
  /** Height from the first line's top to the last line's bottom. */
  blockHeight: number;
  /**
   * Distance the alphabetic baseline sits below the block centre. Canvas
   * `textBaseline: 'middle'` uses the font's em box, while the DOM preview
   * centres the glyphs in their line box; this offset makes the rasterised
   * text land exactly where the editable DOM preview shows it.
   */
  baselineShift: number;
}

// The subset of CanvasRenderingContext2D the renderer needs, so the maths can be
// unit-tested in the node environment without a real canvas.
export interface TextCanvasContext {
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineJoin: CanvasLineJoin;
  globalAlpha: number;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetY: number;
  letterSpacing?: string;
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  measureText(text: string): TextMetrics;
  fillText(text: string, x: number, y: number): void;
  strokeText(text: string, x: number, y: number): void;
}

export function measureTextOverlay(
  ctx: TextCanvasContext,
  overlay: TextOverlay,
  width: number,
  height: number,
): TextMetricsSummary {
  const lines = splitTextLines(overlay.text);
  const fontSize = Math.max(1, overlay.size * height);
  const lineHeight = fontSize * overlay.lineHeight;
  ctx.font = textFontString(overlay, fontSize);
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${overlay.letterSpacing * fontSize}px`;
  let blockWidth = 0;
  for (const line of lines) {
    blockWidth = Math.max(blockWidth, ctx.measureText(line || ' ').width);
  }
  // Font metrics are optional on TextMetrics; the node test double omits them,
  // in which case the alphabetic baseline is the block centre (shift 0).
  const fontMetrics = ctx.measureText('Mg');
  const ascent = Number.isFinite(fontMetrics.fontBoundingBoxAscent)
    ? Number(fontMetrics.fontBoundingBoxAscent)
    : 0;
  const descent = Number.isFinite(fontMetrics.fontBoundingBoxDescent)
    ? Number(fontMetrics.fontBoundingBoxDescent)
    : 0;
  return {
    lines,
    fontSize,
    lineHeight,
    blockWidth,
    blockHeight: Math.max(0, (lines.length - 1) * lineHeight + fontSize),
    baselineShift: (ascent - descent) / 2,
  };
}

/**
 * Paints every non-empty overlay onto `ctx`. The overlay's (x, y) is the centre
 * of the text block, so rotation is about that centre and `align` only decides
 * how the lines line up inside the block.
 */
export function drawTextOverlays(
  ctx: TextCanvasContext,
  overlays: readonly TextOverlay[],
  width: number,
  height: number,
): void {
  if (width <= 0 || height <= 0) return;

  for (const raw of overlays) {
    const overlay = clampTextOverlay(raw);
    if (!overlay.text.trim()) continue;

    ctx.save();
    ctx.globalAlpha = overlay.opacity;
    ctx.translate(overlay.x * width, overlay.y * height);
    ctx.rotate((overlay.rotation * Math.PI) / 180);

    const metrics = measureTextOverlay(ctx, overlay, width, height);
    const { lines, fontSize, lineHeight, blockWidth, baselineShift } = metrics;
    const x =
      overlay.align === 'left'
        ? -blockWidth / 2
        : overlay.align === 'right'
          ? blockWidth / 2
          : 0;
    const startY = -((lines.length - 1) * lineHeight) / 2;

    // `alphabetic` + the measured shift matches the DOM preview's line-box
    // centring; `middle` sits the glyphs a few pixels high on Chromium.
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = overlay.align;

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (!line) continue;
      const y = startY + index * lineHeight + baselineShift;

      if (overlay.shadow) {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = fontSize * 0.14;
        ctx.shadowOffsetY = fontSize * 0.05;
      } else {
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
      }

      if (overlay.strokeWidth > 0) {
        ctx.lineWidth = Math.max(1, overlay.strokeWidth * fontSize);
        ctx.strokeStyle = overlay.strokeColor;
        ctx.lineJoin = 'round';
        ctx.strokeText(line, x, y);
      }

      ctx.fillStyle = overlay.color;
      ctx.fillText(line, x, y);
    }

    ctx.restore();
  }
}
