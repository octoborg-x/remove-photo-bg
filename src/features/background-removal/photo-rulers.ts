// Photoshop-style rulers for the Photo result stage. The ruler labels are in
// product pixels, not screen pixels: a tick at product x = 500 sits at the
// on-screen position that pixel maps to. The maths is pure so the step choice
// is unit-tested.

export interface RulerTick {
  /** Distance along the ruler, in screen pixels. */
  position: number;
  /** Product-pixel value the tick represents. */
  value: number;
}

/** Steps that read naturally on a pixel ruler. */
const NICE_STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000];

/** Screen room the final label needs before the ruler's end. */
const EDGE_LABEL_ROOM = 26;

/**
 * Major ticks for a ruler of `length` screen pixels representing `source`
 * product pixels. The step is the smallest nice value whose on-screen gap is at
 * least `minGap` px, so labels never overlap on a narrow stage.
 *
 * Only whole steps are kept: a synthetic tick at the exact product size would
 * put its label over the ruler's edge. A trailing step that lands too close to
 * the end is dropped for the same reason, so the last label always has room.
 */
export function rulerTicks(length: number, source: number, minGap = 48): RulerTick[] {
  if (!(length > 0) || !(source > 0)) return [];
  const screenPerPixel = length / source;
  const rawStep = minGap / screenPerPixel;
  const step = NICE_STEPS.find((value) => value >= rawStep) ?? NICE_STEPS[NICE_STEPS.length - 1];
  const ticks: RulerTick[] = [];
  for (let value = 0; value <= source; value += step) {
    ticks.push({ position: value * screenPerPixel, value });
  }
  while (ticks.length > 1 && length - ticks[ticks.length - 1].position < EDGE_LABEL_ROOM) {
    ticks.pop();
  }
  return ticks;
}

/** Short label for a tick; large values lose the trailing zeros' noise. */
export function rulerLabel(value: number): string {
  if (!Number.isFinite(value)) return '';
  return String(Math.round(value));
}
