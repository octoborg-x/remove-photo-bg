import { describe, expect, it } from 'vitest';
import {
  TEXT_FONTS,
  TEXT_LIMITS,
  clampTextOverlay,
  createTextOverlay,
  drawTextOverlays,
  measureTextOverlay,
  splitTextLines,
  textFontStack,
  textFontString,
  type TextCanvasContext,
  type TextOverlay,
} from './text-overlay';

interface FillCall {
  text: string;
  x: number;
  y: number;
  fillStyle: string | CanvasGradient | CanvasPattern;
  globalAlpha: number;
  textAlign: CanvasTextAlign;
  font: string;
  shadowColor: string;
  shadowBlur: number;
  letterSpacing: string | undefined;
}

interface StrokeCall {
  text: string;
  x: number;
  y: number;
  lineWidth: number;
  strokeStyle: string | CanvasGradient | CanvasPattern;
}

class FakeContext implements TextCanvasContext {
  font = '';
  textAlign: CanvasTextAlign = 'start';
  textBaseline: CanvasTextBaseline = 'alphabetic';
  fillStyle: string | CanvasGradient | CanvasPattern = '#000';
  strokeStyle: string | CanvasGradient | CanvasPattern = '#000';
  lineWidth = 1;
  lineJoin: CanvasLineJoin = 'miter';
  globalAlpha = 1;
  shadowColor = 'transparent';
  shadowBlur = 0;
  shadowOffsetY = 0;
  letterSpacing = '0px';

  fills: FillCall[] = [];
  strokes: StrokeCall[] = [];
  translates: Array<[number, number]> = [];
  rotations: number[] = [];
  saves = 0;
  restores = 0;

  save(): void {
    this.saves += 1;
  }
  restore(): void {
    this.restores += 1;
  }
  translate(x: number, y: number): void {
    this.translates.push([x, y]);
  }
  rotate(angle: number): void {
    this.rotations.push(angle);
  }
  measureText(text: string): TextMetrics {
    return { width: text.length * 10 } as TextMetrics;
  }
  fillText(text: string, x: number, y: number): void {
    this.fills.push({
      text,
      x,
      y,
      fillStyle: this.fillStyle,
      globalAlpha: this.globalAlpha,
      textAlign: this.textAlign,
      font: this.font,
      shadowColor: this.shadowColor,
      shadowBlur: this.shadowBlur,
      letterSpacing: this.letterSpacing,
    });
  }
  strokeText(text: string, x: number, y: number): void {
    this.strokes.push({
      text,
      x,
      y,
      lineWidth: this.lineWidth,
      strokeStyle: this.strokeStyle,
    });
  }
}

function overlay(partial: Partial<TextOverlay> = {}): TextOverlay {
  return createTextOverlay({ id: 't1', ...partial });
}

describe('createTextOverlay / clampTextOverlay', () => {
  it('starts with visible, editable defaults', () => {
    const created = createTextOverlay({ id: 'x' });
    expect(created.text).toBe('Your text');
    expect(created.size).toBeGreaterThan(0);
    expect(created.size).toBeLessThan(1);
    expect(created.opacity).toBe(1);
    expect(created.align).toBe('center');
    expect(created.font).toBe('sans');
  });

  it('gives each new overlay a distinct id', () => {
    const a = createTextOverlay();
    const b = createTextOverlay();
    expect(a.id).not.toBe(b.id);
  });

  it('clamps every stored value into its supported range', () => {
    const clamped = clampTextOverlay({
      ...overlay(),
      x: 5,
      y: -2,
      size: 9,
      opacity: 4,
      rotation: 900,
      letterSpacing: 9,
      lineHeight: 0,
      strokeWidth: 5,
      text: 'x'.repeat(TEXT_LIMITS.maxTextLength + 50),
    });
    expect(clamped.x).toBe(1);
    expect(clamped.y).toBe(0);
    expect(clamped.size).toBe(TEXT_LIMITS.maxSize);
    expect(clamped.opacity).toBe(TEXT_LIMITS.maxOpacity);
    expect(clamped.rotation).toBe(TEXT_LIMITS.maxRotation);
    expect(clamped.letterSpacing).toBe(TEXT_LIMITS.maxLetterSpacing);
    expect(clamped.lineHeight).toBe(TEXT_LIMITS.minLineHeight);
    expect(clamped.strokeWidth).toBe(TEXT_LIMITS.maxStrokeWidth);
    expect(clamped.text).toHaveLength(TEXT_LIMITS.maxTextLength);
  });

  it('rejects unknown fonts, weights, alignments and colours', () => {
    const clamped = clampTextOverlay({
      ...overlay(),
      font: 'comic' as TextOverlay['font'],
      weight: 123,
      align: 'justify' as TextOverlay['align'],
      color: 'javascript:alert(1)',
      strokeColor: 'not-a-colour',
    });
    expect(clamped.font).toBe('sans');
    expect(clamped.weight).toBe(700);
    expect(clamped.align).toBe('center');
    expect(clamped.color).toBe('#ffffff');
    expect(clamped.strokeColor).toBe('#0f172a');
  });
});

describe('fonts and lines', () => {
  it('every font stack is local (no remote URL)', () => {
    for (const font of TEXT_FONTS) {
      expect(font.stack).not.toMatch(/https?:/i);
      expect(font.stack.length).toBeGreaterThan(0);
    }
  });

  it('builds a canvas font string with the chosen style and size', () => {
    const string = textFontString(
      overlay({ font: 'serif', weight: 800, italic: true }),
      48,
    );
    expect(string.startsWith('italic 800 48px ')).toBe(true);
    expect(string).toContain(textFontStack('serif'));
  });

  it('normalises CRLF and caps the number of lines', () => {
    expect(splitTextLines('a\r\nb\rc')).toEqual(['a', 'b', 'c']);
    const many = Array.from({ length: TEXT_LIMITS.maxLines + 5 }, (_, i) => `l${i}`).join('\n');
    expect(splitTextLines(many)).toHaveLength(TEXT_LIMITS.maxLines);
  });
});

describe('measureTextOverlay', () => {
  it('sizes the font against the canvas height and finds the widest line', () => {
    const ctx = new FakeContext();
    const metrics = measureTextOverlay(ctx, overlay({ text: 'AA\nB', size: 0.1 }), 1000, 500);
    expect(metrics.fontSize).toBe(50);
    expect(metrics.lineHeight).toBeCloseTo(50 * 1.15);
    expect(metrics.blockWidth).toBe(20);
    expect(metrics.blockHeight).toBeCloseTo(50 * 1.15 + 50);
    expect(ctx.letterSpacing).toBe('0px');
  });
});

describe('drawTextOverlays', () => {
  it('does nothing for a zero-sized canvas', () => {
    const ctx = new FakeContext();
    drawTextOverlays(ctx, [overlay()], 0, 500);
    expect(ctx.fills).toHaveLength(0);
    expect(ctx.saves).toBe(0);
  });

  it('skips overlays whose text is only whitespace', () => {
    const ctx = new FakeContext();
    drawTextOverlays(ctx, [overlay({ text: '   ' })], 800, 600);
    expect(ctx.fills).toHaveLength(0);
  });

  it('draws each non-empty line at the centred block position', () => {
    const ctx = new FakeContext();
    drawTextOverlays(ctx, [overlay({ text: 'AA\nB', x: 0.5, y: 0.5, size: 0.1 })], 1000, 500);
    expect(ctx.fills).toHaveLength(2);
    expect(ctx.translates).toEqual([[500, 250]]);
    expect(ctx.fills[0].text).toBe('AA');
    expect(ctx.fills[1].text).toBe('B');
    expect(ctx.fills[0].x).toBe(0);
    expect(ctx.fills[0].textAlign).toBe('center');
    // Two lines centred vertically: first above the middle, second below.
    expect(ctx.fills[0].y).toBeCloseTo(-(50 * 1.15) / 2);
    expect(ctx.fills[1].y).toBeCloseTo((50 * 1.15) / 2);
  });

  it('matches the DOM preview by shifting the alphabetic baseline', () => {
    class FontMetricContext extends FakeContext {
      override measureText(text: string): TextMetrics {
        if (text === 'Mg') {
          return { width: 20, fontBoundingBoxAscent: 40, fontBoundingBoxDescent: 10 } as TextMetrics;
        }
        return super.measureText(text);
      }
    }
    const ctx = new FontMetricContext();
    drawTextOverlays(ctx, [overlay({ text: 'AA', size: 0.1, lineHeight: 1.15 })], 1000, 500);
    expect(ctx.fills[0].y).toBeCloseTo((40 - 10) / 2);
  });

  it('offsets the block for left and right line alignment', () => {
    const left = new FakeContext();
    drawTextOverlays(left, [overlay({ text: 'AA\nB', align: 'left' })], 1000, 500);
    expect(left.fills.every((call) => call.x === -10 && call.textAlign === 'left')).toBe(true);

    const right = new FakeContext();
    drawTextOverlays(right, [overlay({ text: 'AA\nB', align: 'right' })], 1000, 500);
    expect(right.fills.every((call) => call.x === 10 && call.textAlign === 'right')).toBe(true);
  });

  it('applies rotation, opacity and the requested font', () => {
    const ctx = new FakeContext();
    drawTextOverlays(
      ctx,
      [overlay({ rotation: 90, opacity: 0.5, font: 'mono', weight: 800, size: 0.1 })],
      1000,
      500,
    );
    expect(ctx.rotations[0]).toBeCloseTo(Math.PI / 2);
    expect(ctx.fills[0].globalAlpha).toBe(0.5);
    expect(ctx.fills[0].font).toContain('800 50px');
    expect(ctx.fills[0].font).toContain(textFontStack('mono'));
    expect(ctx.saves).toBe(1);
    expect(ctx.restores).toBe(1);
  });

  it('draws the outline before the fill when a stroke is set', () => {
    const ctx = new FakeContext();
    drawTextOverlays(
      ctx,
      [overlay({ text: 'Hi', strokeWidth: 0.1, strokeColor: '#ff0000', shadow: false, size: 0.1 })],
      1000,
      500,
    );
    expect(ctx.strokes).toHaveLength(1);
    expect(ctx.fills).toHaveLength(1);
    expect(ctx.strokes[0].text).toBe('Hi');
    expect(ctx.strokes[0].lineWidth).toBeCloseTo(5);
    expect(ctx.strokes[0].strokeStyle).toBe('#ff0000');
  });

  it('enables the shadow only when asked', () => {
    const shadowed = new FakeContext();
    drawTextOverlays(shadowed, [overlay({ shadow: true })], 1000, 500);
    expect(shadowed.fills[0].shadowColor).toBe('rgba(0, 0, 0, 0.55)');
    expect(shadowed.fills[0].shadowBlur).toBeGreaterThan(0);

    const plain = new FakeContext();
    drawTextOverlays(plain, [overlay({ shadow: false })], 1000, 500);
    expect(plain.fills[0].shadowColor).toBe('transparent');
    expect(plain.fills[0].shadowBlur).toBe(0);
  });
});
