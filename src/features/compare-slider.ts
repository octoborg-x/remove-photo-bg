// Before/after comparison slider for the landing page.
//
// Each `[data-compare]` figure holds two stacked images (`.compareBefore`,
// `.compareAfter`) and a range input. The range is the single source of truth:
// it is focusable, keyboard-operable (arrow keys, Home/End) and screen-reader
// labelled, so the comparison works without a pointer. Dragging on the image
// updates the same range, so both inputs stay in sync.

/** Clamps a divider position to the valid 0–100 range. NaN falls back to 50. */
export function clampPercent(value: number): number {
  if (Number.isNaN(value)) return 50;
  return Math.max(0, Math.min(100, value));
}

/** Clamps a before-side zoom percentage to 0–200, rounded to the 1% step. */
export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 100;
  return Math.max(0, Math.min(200, Math.round(value)));
}

export type GestureAxis = 'none' | 'horizontal' | 'vertical';

/**
 * Decides whether a pointer gesture is a horizontal slider drag or a vertical
 * page scroll. The threshold keeps a tap or a tiny jitter from picking an axis;
 * ties go horizontal so a deliberate sideways drag always moves the divider.
 */
export function gestureAxis(dx: number, dy: number, threshold = 6): GestureAxis {
  if (Math.abs(dx) < threshold && Math.abs(dy) < threshold) return 'none';
  return Math.abs(dx) >= Math.abs(dy) ? 'horizontal' : 'vertical';
}

/** Wires every comparison figure under `root`. Safe to call once on load. */
export function initCompareSliders(root: ParentNode = document): void {
  const figures = root.querySelectorAll<HTMLElement>('[data-compare]');
  figures.forEach((figure) => {
    const range = figure.querySelector<HTMLInputElement>('.compareRange');
    if (!range) return;

    const apply = (value: number): void => {
      figure.style.setProperty('--pos', `${clampPercent(value)}%`);
    };

    const initial = Number(figure.dataset.pos);
    const start = Number.isFinite(initial) ? initial : Number(range.value);
    range.value = String(start);
    apply(start);

    range.addEventListener('input', () => apply(Number(range.value)));

    // Pointer drag on the stage moves the same divider. `dragging` carries the
    // gesture as well as pointer capture: dragging an `<img>` starts a native
    // drag-and-drop, which fires `pointercancel` and drops the capture, so
    // capture alone silently stops the drag after the first move.
    const stage = figure.querySelector<HTMLElement>('.compareStage');
    if (!stage) return;
    stage.querySelectorAll('img').forEach((img) => {
      img.draggable = false;
    });

    // The before-side zoom lives over the stage. Stop its gestures from
    // reaching the divider drag underneath.
    const zoom = figure.querySelector<HTMLElement>('.compareZoom');
    if (zoom) {
      const zoomRange = zoom.querySelector<HTMLInputElement>('.compareZoomRange');
      const zoomValue = zoom.querySelector<HTMLElement>('.compareZoomValue');
      const applyZoom = (value: number): void => {
        const next = clampZoom(value);
        if (zoomRange) zoomRange.value = String(next);
        if (zoomValue) zoomValue.textContent = `${next}%`;
        figure.style.setProperty('--before-zoom', String(next / 100));
      };
      if (zoomRange) {
        applyZoom(Number(zoomRange.value));
        zoomRange.addEventListener('input', () => applyZoom(Number(zoomRange.value)));
      }
      zoom.querySelectorAll<HTMLButtonElement>('[data-compare-zoom]').forEach((button) => {
        button.addEventListener('click', () => {
          const delta = button.dataset.compareZoom === 'in' ? 1 : -1;
          applyZoom(Number(zoomRange?.value ?? 100) + delta);
        });
      });
      zoom.addEventListener('pointerdown', (event) => event.stopPropagation());
      zoom.addEventListener('click', (event) => event.stopPropagation());
    }
    let dragging = false;
    // Landing comparisons decide the gesture axis before capturing: a sideways
    // drag moves the divider, a vertical drag scrolls the page.
    const landing = !figure.classList.contains('resultCompare');
    let axis: GestureAxis = 'none';
    let startX = 0;
    let startY = 0;
    let lastY = 0;
    // Hover state drives the result editor's divider styling: away from the
    // photo the bar is fully opaque and the centre grip is faded out.
    stage.addEventListener('pointerenter', () => {
      figure.dataset.hover = 'true';
    });
    stage.addEventListener('pointerleave', () => {
      figure.dataset.hover = 'false';
    });
    const stop = (): void => {
      dragging = false;
      axis = 'none';
      figure.dataset.dragging = 'false';
    };
    // The retouch brush overlays this stage and owns the pointer while it is
    // open. Capturing here would steal the stroke's moves and its pointerup.
    const brushActive = (): boolean => figure.classList.contains('retouchOn');
    const setFromPointer = (clientX: number): void => {
      if (figure.dataset.compareOn === 'false') return;
      const rect = stage.getBoundingClientRect();
      if (rect.width === 0) return;
      const pct = ((clientX - rect.left) / rect.width) * 100;
      range.value = String(Math.round(pct));
      apply(pct);
    };
    stage.addEventListener('pointerdown', (e) => {
      if (brushActive()) return;
      if (landing) {
        // Do not capture or preventDefault yet: a vertical gesture must be
        // left to the browser so it scrolls the page.
        axis = 'none';
        startX = e.clientX;
        startY = e.clientY;
        lastY = e.clientY;
        return;
      }
      e.preventDefault();
      dragging = true;
      figure.dataset.dragging = 'true';
      try {
        stage.setPointerCapture(e.pointerId);
      } catch {
        // Capture is an optimisation; `dragging` alone keeps the drag working.
      }
      setFromPointer(e.clientX);
    });
    stage.addEventListener('pointermove', (e) => {
      if (brushActive()) return;
      if (!landing) {
        if (dragging || stage.hasPointerCapture?.(e.pointerId)) setFromPointer(e.clientX);
        return;
      }
      if (axis === 'none') {
        const next = gestureAxis(e.clientX - startX, e.clientY - startY);
        if (next === 'none') return;
        axis = next;
        if (axis === 'vertical') {
          // Touch scrolling is native via `touch-action: pan-y`; a mouse drag
          // has no native scroll, so move the page ourselves.
          if (e.pointerType !== 'touch') {
            try {
              stage.setPointerCapture(e.pointerId);
            } catch {
              // A non-captured vertical drag still scrolls.
            }
            e.preventDefault();
          }
          return;
        }
        dragging = true;
        figure.dataset.dragging = 'true';
        try {
          stage.setPointerCapture(e.pointerId);
        } catch {
          // Capture is an optimisation; `dragging` alone keeps the drag working.
        }
        setFromPointer(e.clientX);
        return;
      }
      if (axis === 'vertical') {
        if (e.pointerType !== 'touch') {
          window.scrollBy(0, lastY - e.clientY);
          lastY = e.clientY;
          e.preventDefault();
        }
        return;
      }
      if (dragging) setFromPointer(e.clientX);
    });
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  });
}
