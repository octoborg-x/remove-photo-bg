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

/** Clamps a before-side zoom percentage to 0–1000, rounded to the 1% step. */
export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 100;
  return Math.max(0, Math.min(1000, Math.round(value)));
}

/** The centre grip cycles through these multipliers: ×1 → ×2 → ×3 → ×5 → ×10 → ×1. */
export const COMPARE_ZOOM_STEPS: readonly number[] = [100, 200, 300, 500, 1000];

/** The next zoom percentage after `current`, wrapping from ×10 back to ×1. */
export function nextCompareZoom(current: number): number {
  const value = clampZoom(current);
  return COMPARE_ZOOM_STEPS.find((step) => step > value) ?? COMPARE_ZOOM_STEPS[0];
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

    // Pointer drags start on the divider only. Touching the photo is reserved
    // for the original-side pan gesture below, so the split never jumps when
    // the user means to inspect or move the image.
    const stage = figure.querySelector<HTMLElement>('.compareStage');
    if (!stage) return;
    stage.querySelectorAll('img').forEach((img) => {
      img.draggable = false;
    });

    // The retouch brush overlays this stage and owns the pointer while it is
    // open. Capturing here would steal the stroke's moves and its pointerup.
    const brushActive = (): boolean => figure.classList.contains('retouchOn');
    const readZoom = (): number => {
      const raw = Number(figure.style.getPropertyValue('--before-zoom'));
      return Number.isFinite(raw) && raw > 0 ? raw : 1;
    };
    const readPan = (name: '--before-pan-x' | '--before-pan-y'): number => {
      const raw = Number.parseFloat(figure.style.getPropertyValue(name));
      return Number.isFinite(raw) ? raw : 0;
    };
    const applyPan = (x: number, y: number): void => {
      figure.style.setProperty('--before-pan-x', `${x}px`);
      figure.style.setProperty('--before-pan-y', `${y}px`);
    };
    const panBounds = (): { x: number; y: number } => {
      const scale = readZoom();
      const rect = stage.getBoundingClientRect();
      return {
        x: Math.max(0, (rect.width * (scale - 1)) / 2),
        y: Math.max(0, (rect.height * (scale - 1)) / 2),
      };
    };
    // The scaled image covers the stage only while its pan stays inside this
    // box. At 100% or less there is no spare image, so the pan resets to zero.
    const clampPan = (): void => {
      const bounds = panBounds();
      applyPan(
        Math.max(-bounds.x, Math.min(bounds.x, readPan('--before-pan-x'))),
        Math.max(-bounds.y, Math.min(bounds.y, readPan('--before-pan-y'))),
      );
      figure.dataset.pannable = String(bounds.x > 0.5 || bounds.y > 0.5);
    };

    // The before-side zoom lives over the stage. Stop its gestures from
    // reaching the divider drag underneath; the hand glyph is only a sign.
    const grip = stage.querySelector<HTMLElement>('.compareGrip');
    const zoom = figure.querySelector<HTMLElement>('.compareZoom');
    const zoomRange = zoom?.querySelector<HTMLInputElement>('.compareZoomRange') ?? null;
    const zoomValue = zoom?.querySelector<HTMLElement>('.compareZoomValue') ?? null;
    const applyZoom = (value: number): void => {
      const next = clampZoom(value);
      if (zoomRange) zoomRange.value = String(next);
      if (zoomValue) zoomValue.textContent = `${next}%`;
      figure.style.setProperty('--before-zoom', String(next / 100));
      if (grip && zoomRange) {
        const multiplier = next / 100;
        const label = Number.isInteger(multiplier) ? String(multiplier) : multiplier.toFixed(1);
        grip.textContent = `×${label}`;
        grip.title = `Original zoom ×${label} — click to cycle ×2, ×3, ×5, ×10; drag to move the split`;
        grip.setAttribute(
          'aria-label',
          `Compare split. Original zoom ×${label}. Click to cycle the zoom; drag to move.`,
        );
      }
      clampPan();
    };
    const cycleZoom = (): void => {
      if (!zoomRange) return;
      applyZoom(nextCompareZoom(Number(zoomRange.value)));
    };
    if (zoomRange) {
      applyZoom(Number(zoomRange.value));
      zoomRange.addEventListener('input', () => applyZoom(Number(zoomRange.value)));
    }
    if (zoom) {
      zoom.querySelectorAll<HTMLButtonElement>('[data-compare-zoom]').forEach((button) => {
        button.addEventListener('click', () => {
          const delta = button.dataset.compareZoom === 'in' ? 1 : -1;
          applyZoom(Number(zoomRange?.value ?? 100) + delta);
        });
      });
      zoom.addEventListener('pointerdown', (event) => event.stopPropagation());
      zoom.addEventListener('click', (event) => event.stopPropagation());
    }

    // Drag the original photo itself to pan it while it is zoomed in. The
    // gesture is limited to the visible left side of the split.
    const beforeClip = figure.querySelector<HTMLElement>('.compareBeforeClip');
    if (beforeClip) {
      let panning = false;
      let startX = 0;
      let startY = 0;
      let startPanX = 0;
      let startPanY = 0;
      beforeClip.addEventListener('pointerdown', (e) => {
        if (brushActive()) return;
        if (figure.dataset.compareOn === 'false') return;
        if (e.button !== 0) return;
        const bounds = panBounds();
        if (bounds.x <= 0.5 && bounds.y <= 0.5) return;
        e.preventDefault();
        e.stopPropagation();
        panning = true;
        startX = e.clientX;
        startY = e.clientY;
        startPanX = readPan('--before-pan-x');
        startPanY = readPan('--before-pan-y');
        figure.dataset.panning = 'true';
        try {
          beforeClip.setPointerCapture(e.pointerId);
        } catch {
          // Capture is an optimisation; `panning` alone keeps the gesture alive.
        }
      });
      beforeClip.addEventListener('pointermove', (e) => {
        if (!panning) return;
        e.preventDefault();
        e.stopPropagation();
        const bounds = panBounds();
        applyPan(
          Math.max(-bounds.x, Math.min(bounds.x, startPanX + (e.clientX - startX))),
          Math.max(-bounds.y, Math.min(bounds.y, startPanY + (e.clientY - startY))),
        );
      });
      const stopPan = (): void => {
        if (!panning) return;
        panning = false;
        figure.dataset.panning = 'false';
      };
      beforeClip.addEventListener('pointerup', stopPan);
      beforeClip.addEventListener('pointercancel', stopPan);
    }

    // A sidebar or window resize changes the spare image a zoomed original has,
    // so re-clamp the pan before it can expose an edge.
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => clampPan()).observe(stage);
    }

    let dragging = false;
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
      figure.dataset.dragging = 'false';
    };
    const setFromPointer = (clientX: number): void => {
      if (figure.dataset.compareOn === 'false') return;
      const rect = stage.getBoundingClientRect();
      if (rect.width === 0) return;
      const pct = ((clientX - rect.left) / rect.width) * 100;
      range.value = String(Math.round(pct));
      apply(pct);
    };
    // The centre grip is both a split handle and a zoom button. A short press
    // cycles ×1 → ×2 → ×3 → ×5 → ×10 → ×1; a horizontal drag moves the split.
    if (grip && zoomRange) {
      grip.setAttribute('role', 'button');
      grip.tabIndex = 0;
      let gripPointer = -1;
      let gripStartX = 0;
      let gripMoved = false;
      grip.addEventListener('pointerdown', (e) => {
        if (brushActive()) return;
        if (figure.dataset.compareOn === 'false') return;
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        gripPointer = e.pointerId;
        gripStartX = e.clientX;
        gripMoved = false;
        try {
          grip.setPointerCapture(e.pointerId);
        } catch {
          // Capture is an optimisation; the button still receives the gesture.
        }
      });
      grip.addEventListener('pointermove', (e) => {
        if (e.pointerId !== gripPointer) return;
        if (!gripMoved && Math.abs(e.clientX - gripStartX) <= 3) return;
        gripMoved = true;
        e.preventDefault();
        e.stopPropagation();
        figure.dataset.dragging = 'true';
        setFromPointer(e.clientX);
      });
      const endGrip = (e: PointerEvent, cancelled = false): void => {
        if (e.pointerId !== gripPointer) return;
        gripPointer = -1;
        figure.dataset.dragging = 'false';
        if (!cancelled && !gripMoved) cycleZoom();
      };
      grip.addEventListener('pointerup', (e) => endGrip(e));
      grip.addEventListener('pointercancel', (e) => endGrip(e, true));
      // Keyboard activation reports detail 0. Pointer clicks are handled on
      // pointerup so a drag that starts on the grip is never also a zoom step.
      grip.addEventListener('click', (e) => {
        if (e.detail !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        cycleZoom();
      });
      grip.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        e.stopPropagation();
        cycleZoom();
      });
    }
    const divider = stage.querySelector<HTMLElement>('.compareDivider');
    divider?.addEventListener('pointerdown', (e) => {
      if (brushActive()) return;
      if (figure.dataset.compareOn === 'false') return;
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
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
      if (dragging || stage.hasPointerCapture?.(e.pointerId)) {
        e.preventDefault();
        setFromPointer(e.clientX);
      }
    });
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  });
}
