// The Photo editor's crop / resize dialog. Crop is both manual (drag a new box
// on the photo, drag its edges and corners) and numeric (X/Y/width/height); the
// resize dialog pairs width/height inputs with an aspect lock and a scale slider
// and corner drag. Geometry comes from `image-edit.ts`, so the clamping rules
// are shared with the commit path in main.ts.

import {
  MIN_CROP_SIDE,
  clampCropRect,
  resizeSize,
  resizeToHeight,
  resizeToWidth,
  type CropRect,
  type Size,
} from './image-edit';

export type ImageEditMode = 'crop' | 'resize';

export interface ImageEditInput {
  /** Preview data URL shown in the dialog. */
  imageUrl: string;
  /** Full-resolution dimensions the apply handlers receive. */
  width: number;
  height: number;
}

export interface ImageEditorDialogOptions {
  root: HTMLElement;
  onApplyCrop: (rect: CropRect) => void;
  onApplyResize: (size: Size) => void;
  onClose?: () => void;
}

export interface ImageEditorDialog {
  openCrop(input: ImageEditInput): void;
  openResize(input: ImageEditInput): void;
  close(): void;
  isOpen(): boolean;
}

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

/** Pixels kept clear around the resize preview, enough for the corner handles,
 *  so a scaled-up photo never paints into the stage's inset gutter. */
const PREVIEW_INSET = 14;

interface DragState {
  kind: 'new' | 'move' | 'resize' | 'scale';
  startX: number;
  startY: number;
  crop: CropRect;
  handle?: Handle;
  corner?: 'nw' | 'ne' | 'se' | 'sw';
  imageWidth: number;
  imageHeight: number;
  baseWidth: number;
  baseHeight: number;
  scalePercent: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function createHandle(handle: Handle): string {
  return `<span class="imageEditHandle" data-handle="${handle}" aria-hidden="true"></span>`;
}

function template(): string {
  const handles = (['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as Handle[])
    .map(createHandle)
    .join('');
  return `
    <div id="imageEditDialog" class="imageEditDialog" role="dialog" aria-modal="true" aria-labelledby="imageEditTitle" tabindex="-1">
      <header class="imageEditHead">
        <h4 id="imageEditTitle">Crop photo</h4>
        <button id="imageEditClose" type="button" class="imageEditClose" aria-label="Close">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M18 6 6 18" /><path d="m6 6 12 12" />
          </svg>
        </button>
      </header>
      <div class="imageEditBody">
        <div id="imageEditStage" class="imageEditStage checkerboard-pattern">
          <div class="imageEditCanvasWrap">
            <img id="imageEditImage" class="imageEditImage" alt="Cut-out preview" />
            <div id="imageEditCropBox" class="imageEditCropBox" data-active="true">
              <span class="imageEditGrid" aria-hidden="true"></span>
              ${handles}
            </div>
            <div id="imageEditResizeFrame" class="imageEditResizeFrame" hidden>
              <span class="imageEditGrid" aria-hidden="true"></span>
              <span class="imageEditResizeCorner" data-corner="nw" aria-hidden="true"></span>
              <span class="imageEditResizeCorner" data-corner="ne" aria-hidden="true"></span>
              <span class="imageEditResizeCorner" data-corner="sw" aria-hidden="true"></span>
              <span id="imageEditResizeHandle" class="imageEditResizeCorner" data-corner="se" aria-hidden="true"></span>
            </div>
          </div>
        </div>
        <div class="imageEditFields">
          <div id="imageEditCropFields" class="imageEditFieldGrid">
            <label class="imageEditField" for="imageEditX"><span>X</span><input id="imageEditX" type="number" min="0" step="1" inputmode="numeric" /></label>
            <label class="imageEditField" for="imageEditY"><span>Y</span><input id="imageEditY" type="number" min="0" step="1" inputmode="numeric" /></label>
            <label class="imageEditField" for="imageEditW"><span>Width</span><input id="imageEditW" type="number" min="1" step="1" inputmode="numeric" /></label>
            <label class="imageEditField" for="imageEditH"><span>Height</span><input id="imageEditH" type="number" min="1" step="1" inputmode="numeric" /></label>
          </div>
          <div id="imageEditResizeFields" class="imageEditResizeFields">
            <div class="imageEditFieldGrid">
              <label class="imageEditField" for="imageEditWidth"><span>Width</span><input id="imageEditWidth" type="number" min="16" step="1" inputmode="numeric" /></label>
              <label class="imageEditField" for="imageEditHeight"><span>Height</span><input id="imageEditHeight" type="number" min="16" step="1" inputmode="numeric" /></label>
            </div>
            <label class="imageEditLock" for="imageEditLockAspect">
              <input id="imageEditLockAspect" type="checkbox" checked />
              <span>Keep aspect ratio</span>
            </label>
            <label class="imageEditScale" for="imageEditScale">
              <span class="imageEditScaleHead"><span>Scale</span><span id="imageEditScaleValue">100%</span></span>
              <input id="imageEditScale" type="range" min="10" max="300" step="1" value="100" />
            </label>
          </div>
          <p id="imageEditHint" class="imageEditHint"></p>
        </div>
      </div>
      <footer class="imageEditActions">
        <button id="imageEditCancel" type="button" class="imageEditCancel">Cancel</button>
        <button id="imageEditApply" type="button" class="btn-obsidian imageEditApply">Apply crop</button>
      </footer>
    </div>
  `;
}

export function createImageEditorDialog(options: ImageEditorDialogOptions): ImageEditorDialog {
  const { root } = options;
  root.classList.add('imageEditOverlay');
  root.hidden = true;
  root.innerHTML = template();

  const dialog = root.querySelector<HTMLElement>('#imageEditDialog')!;
  const titleEl = root.querySelector<HTMLElement>('#imageEditTitle')!;
  const closeBtn = root.querySelector<HTMLButtonElement>('#imageEditClose')!;
  const stageEl = root.querySelector<HTMLElement>('#imageEditStage')!;
  const wrapEl = root.querySelector<HTMLElement>('.imageEditCanvasWrap')!;
  const imageEl = root.querySelector<HTMLImageElement>('#imageEditImage')!;
  const cropBox = root.querySelector<HTMLElement>('#imageEditCropBox')!;
  const resizeFrame = root.querySelector<HTMLElement>('#imageEditResizeFrame')!;
  const resizeCorners = Array.from(root.querySelectorAll<HTMLElement>('.imageEditResizeCorner'));
  const cropFields = root.querySelector<HTMLElement>('#imageEditCropFields')!;
  const resizeFields = root.querySelector<HTMLElement>('#imageEditResizeFields')!;
  const hintEl = root.querySelector<HTMLElement>('#imageEditHint')!;
  const applyBtn = root.querySelector<HTMLButtonElement>('#imageEditApply')!;
  const cancelBtn = root.querySelector<HTMLButtonElement>('#imageEditCancel')!;
  const xInput = root.querySelector<HTMLInputElement>('#imageEditX')!;
  const yInput = root.querySelector<HTMLInputElement>('#imageEditY')!;
  const wInput = root.querySelector<HTMLInputElement>('#imageEditW')!;
  const hInput = root.querySelector<HTMLInputElement>('#imageEditH')!;
  const widthInput = root.querySelector<HTMLInputElement>('#imageEditWidth')!;
  const heightInput = root.querySelector<HTMLInputElement>('#imageEditHeight')!;
  const lockInput = root.querySelector<HTMLInputElement>('#imageEditLockAspect')!;
  const scaleInput = root.querySelector<HTMLInputElement>('#imageEditScale')!;
  const scaleValueEl = root.querySelector<HTMLElement>('#imageEditScaleValue')!;

  let open = false;
  let mode: ImageEditMode = 'crop';
  let sourceWidth = 1;
  let sourceHeight = 1;
  let crop: CropRect = { x: 0, y: 0, width: 1, height: 1 };
  let target: Size = { width: 1, height: 1 };
  let drag: DragState | null = null;

  function syncCropInputs(skip?: HTMLInputElement | null): void {
    const fields: Array<[HTMLInputElement, number]> = [
      [xInput, crop.x],
      [yInput, crop.y],
      [wInput, crop.width],
      [hInput, crop.height],
    ];
    for (const [field, value] of fields) {
      if (field !== skip) field.value = String(Math.round(value));
    }
  }

  function layoutCropBox(): void {
    if (mode !== 'crop') return;
    const img = displayedImageRect();
    if (img.width <= 0 || img.height <= 0) return;
    const left = img.left + (crop.x / sourceWidth) * img.width;
    const top = img.top + (crop.y / sourceHeight) * img.height;
    cropBox.style.left = `${left}px`;
    cropBox.style.top = `${top}px`;
    cropBox.style.width = `${(crop.width / sourceWidth) * img.width}px`;
    cropBox.style.height = `${(crop.height / sourceHeight) * img.height}px`;
  }

  function displayedImageRect(): { left: number; top: number; width: number; height: number } {
    const wrap = wrapEl.getBoundingClientRect();
    const img = imageEl.getBoundingClientRect();
    return {
      left: img.left - wrap.left,
      top: img.top - wrap.top,
      width: img.width,
      height: img.height,
    };
  }

  function layoutResizeFrame(): void {
    const img = displayedImageRect();
    resizeFrame.style.left = `${img.left}px`;
    resizeFrame.style.top = `${img.top}px`;
    resizeFrame.style.width = `${img.width}px`;
    resizeFrame.style.height = `${img.height}px`;
  }

  // Downscaling shows up immediately in the dialog: the image is scaled about
  // its centre. Upscaling is shown until the photo fills the stage, then capped
  // so the whole photo and its corner handles stay visible inside the stage's
  // rounded container (never under its inset gap).
  function applyResizePreview(): void {
    if (mode !== 'resize') {
      imageEl.style.transform = '';
      return;
    }
    const relative = Math.min(target.width / sourceWidth, target.height / sourceHeight);
    // Until the preview has layout metrics, never scale past the fitted size.
    let display = Math.min(relative, 1);
    const imgWidth = imageEl.offsetWidth;
    const imgHeight = imageEl.offsetHeight;
    if (imgWidth > 0 && imgHeight > 0) {
      // Measure the stage, not the wrap: the wrap is the image's own slot and
      // scaling to it would push the frame and handles into the stage gutter.
      const availableWidth = Math.max(1, stageEl.clientWidth - PREVIEW_INSET * 2);
      const availableHeight = Math.max(1, stageEl.clientHeight - PREVIEW_INSET * 2);
      const maxFit = Math.min(availableWidth / imgWidth, availableHeight / imgHeight);
      // Never shrink below the photo's fitted size: the inset only caps the
      // upscaled preview, so 100% still matches the stage's normal fit.
      display = Math.min(relative, Math.max(1, maxFit));
    }
    imageEl.style.transform = Math.abs(display - 1) > 0.001 ? `scale(${display})` : '';
    layoutResizeFrame();
  }

  function relayout(): void {
    if (!open) return;
    if (mode === 'crop') layoutCropBox();
    else applyResizePreview();
  }

  function pointToSource(event: PointerEvent): { x: number; y: number } {
    const img = imageEl.getBoundingClientRect();
    const sx = sourceWidth / Math.max(1, img.width);
    const sy = sourceHeight / Math.max(1, img.height);
    return {
      x: clamp((event.clientX - img.left) * sx, 0, sourceWidth),
      y: clamp((event.clientY - img.top) * sy, 0, sourceHeight),
    };
  }

  function setCrop(next: CropRect, skip?: HTMLInputElement | null): void {
    crop = clampCropRect(next, sourceWidth, sourceHeight);
    layoutCropBox();
    syncCropInputs(skip);
  }

  function cropFromFields(skip: HTMLInputElement): void {
    setCrop(
      {
        x: Number(xInput.value),
        y: Number(yInput.value),
        width: Number(wInput.value),
        height: Number(hInput.value),
      },
      skip,
    );
  }

  function setTarget(next: Size): void {
    target = next;
    widthInput.value = String(target.width);
    heightInput.value = String(target.height);
    scaleInput.value = String(clamp(Math.round((target.width / sourceWidth) * 100), 10, 300));
    scaleValueEl.textContent = `${scaleInput.value}%`;
    applyResizePreview();
  }

  function resizeFromWidth(skip: HTMLInputElement): void {
    setTarget(resizeToWidth(sourceWidth, sourceHeight, Number(widthInput.value), lockInput.checked));
    if (skip !== widthInput) widthInput.value = String(target.width);
  }

  function resizeFromHeight(skip: HTMLInputElement): void {
    setTarget(resizeToHeight(sourceWidth, sourceHeight, Number(heightInput.value), lockInput.checked));
    if (skip !== heightInput) heightInput.value = String(target.height);
  }

  function resizeFromScale(percent: number): void {
    setTarget(resizeSize(sourceWidth, sourceHeight, percent));
  }

  function resetCrop(): void {
    crop = clampCropRect(
      { x: 0, y: 0, width: sourceWidth, height: sourceHeight },
      sourceWidth,
      sourceHeight,
    );
    syncCropInputs();
    layoutCropBox();
  }

  function startCropDrag(event: PointerEvent): void {
    if (event.button !== 0) return;
    const targetEl = event.target as HTMLElement;
    const handle = targetEl.dataset.handle as Handle | undefined;
    const point = pointToSource(event);
    if (handle) {
      drag = {
        kind: 'resize',
        startX: point.x,
        startY: point.y,
        crop: { ...crop },
        handle,
        imageWidth: sourceWidth,
        imageHeight: sourceHeight,
        baseWidth: sourceWidth,
        baseHeight: sourceHeight,
        scalePercent: 100,
      };
    } else if (targetEl === cropBox || cropBox.contains(targetEl)) {
      // A full-frame box has nowhere to move: dragging inside it starts a new
      // selection instead, which is what the user is trying to do.
      const fullFrame =
        crop.x <= 0 && crop.y <= 0 && crop.width >= sourceWidth && crop.height >= sourceHeight;
      drag = {
        kind: fullFrame ? 'new' : 'move',
        startX: point.x,
        startY: point.y,
        crop: fullFrame
          ? { x: point.x, y: point.y, width: 0, height: 0 }
          : { ...crop },
        imageWidth: sourceWidth,
        imageHeight: sourceHeight,
        baseWidth: sourceWidth,
        baseHeight: sourceHeight,
        scalePercent: 100,
      };
    } else {
      drag = {
        kind: 'new',
        startX: point.x,
        startY: point.y,
        crop: { x: point.x, y: point.y, width: 0, height: 0 },
        imageWidth: sourceWidth,
        imageHeight: sourceHeight,
        baseWidth: sourceWidth,
        baseHeight: sourceHeight,
        scalePercent: 100,
      };
    }
    stageEl.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function moveCropDrag(event: PointerEvent): void {
    if (!drag) return;
    const point = pointToSource(event);
    if (drag.kind === 'new') {
      const left = Math.min(drag.startX, point.x);
      const top = Math.min(drag.startY, point.y);
      setCrop({
        x: left,
        y: top,
        width: Math.abs(point.x - drag.startX),
        height: Math.abs(point.y - drag.startY),
      });
      return;
    }
    if (drag.kind === 'move') {
      setCrop({
        x: drag.crop.x + (point.x - drag.startX),
        y: drag.crop.y + (point.y - drag.startY),
        width: drag.crop.width,
        height: drag.crop.height,
      });
      return;
    }
    if (drag.kind === 'resize' && drag.handle) {
      const start = drag.crop;
      let left = start.x;
      let top = start.y;
      let right = start.x + start.width;
      let bottom = start.y + start.height;
      const min = Math.min(MIN_CROP_SIDE, sourceWidth, sourceHeight);
      if (drag.handle.includes('w')) left = clamp(point.x, 0, right - min);
      if (drag.handle.includes('e')) right = clamp(point.x, left + min, sourceWidth);
      if (drag.handle.includes('n')) top = clamp(point.y, 0, bottom - min);
      if (drag.handle.includes('s')) bottom = clamp(point.y, top + min, sourceHeight);
      setCrop({ x: left, y: top, width: right - left, height: bottom - top });
    }
  }

  function startScaleDrag(event: PointerEvent, corner: 'nw' | 'ne' | 'se' | 'sw'): void {
    if (event.button !== 0) return;
    // `offsetWidth` is the untransformed fit, so a second drag starts from the
    // current percentage instead of compounding the live preview's scale.
    drag = {
      kind: 'scale',
      startX: event.clientX,
      startY: event.clientY,
      crop: { ...crop },
      corner,
      imageWidth: sourceWidth,
      imageHeight: sourceHeight,
      baseWidth: Math.max(1, imageEl.offsetWidth),
      baseHeight: Math.max(1, imageEl.offsetHeight),
      scalePercent: (target.width / sourceWidth) * 100,
    };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function moveScaleDrag(event: PointerEvent): void {
    if (!drag || drag.kind !== 'scale') return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    // Outward motion grows the box from every corner, not only the bottom-right.
    const xSign = drag.corner?.includes('w') ? -1 : 1;
    const ySign = drag.corner?.includes('n') ? -1 : 1;
    const delta = (((dx * xSign + dy * ySign) / 2) / Math.max(1, drag.baseWidth)) * 100;
    resizeFromScale(clamp(Math.round(drag.scalePercent + delta), 10, 300));
  }

  function endDrag(event: PointerEvent): void {
    if (!drag) return;
    if (drag.kind === 'new' || drag.kind === 'resize' || drag.kind === 'move') {
      setCrop(crop);
    }
    drag = null;
    const element = event.currentTarget as HTMLElement | null;
    if (element?.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId);
  }

  function openWith(nextMode: ImageEditMode, input: ImageEditInput): void {
    mode = nextMode;
    sourceWidth = Math.max(1, Math.round(input.width));
    sourceHeight = Math.max(1, Math.round(input.height));
    root.hidden = false;
    open = true;
    titleEl.textContent = mode === 'crop' ? 'Crop photo' : 'Resize photo';
    applyBtn.textContent = mode === 'crop' ? 'Apply crop' : 'Apply resize';
    cropFields.hidden = mode !== 'crop';
    resizeFields.hidden = mode !== 'resize';
    cropBox.dataset.active = String(mode === 'crop');
    cropBox.hidden = mode !== 'crop';
    resizeFrame.hidden = mode !== 'resize';
    imageEl.style.transform = '';
    hintEl.textContent =
      mode === 'crop'
        ? 'Drag on the photo to draw a crop, drag inside to move it, or drag a handle to resize.'
        : 'Drag any corner, use the Scale slider, or type a width and height — the preview shrinks live.';
    imageEl.onload = () => {
      relayout();
    };
    imageEl.src = input.imageUrl;
    resetCrop();
    setTarget({ width: sourceWidth, height: sourceHeight });
    window.addEventListener('resize', relayout);
    // Data URLs can be ready before `load` is dispatched (and after it, when the
    // same preview is reused), so lay out from `decode()` as well.
    if (imageEl.complete && imageEl.naturalWidth > 0) relayout();
    void imageEl.decode().catch(() => {}).then(() => relayout());
    dialog.focus();
  }

  function close(): void {
    if (!open) return;
    open = false;
    root.hidden = true;
    drag = null;
    imageEl.style.transform = '';
    imageEl.removeAttribute('src');
    window.removeEventListener('resize', relayout);
    options.onClose?.();
  }

  stageEl.addEventListener('pointerdown', (event) => {
    if (mode === 'crop') startCropDrag(event);
  });
  stageEl.addEventListener('pointermove', (event) => {
    if (mode === 'crop') moveCropDrag(event);
  });
  stageEl.addEventListener('pointerup', endDrag);
  stageEl.addEventListener('pointercancel', endDrag);

  for (const corner of resizeCorners) {
    corner.addEventListener('pointerdown', (event) => {
      if (mode === 'resize') {
        startScaleDrag(event, (corner.dataset.corner as 'nw' | 'ne' | 'se' | 'sw') ?? 'se');
      }
    });
    corner.addEventListener('pointermove', (event) => {
      if (mode === 'resize') moveScaleDrag(event);
    });
    corner.addEventListener('pointerup', endDrag);
    corner.addEventListener('pointercancel', endDrag);
  }

  for (const input of [xInput, yInput, wInput, hInput]) {
    input.addEventListener('input', () => cropFromFields(input));
  }
  widthInput.addEventListener('input', () => resizeFromWidth(widthInput));
  heightInput.addEventListener('input', () => resizeFromHeight(heightInput));
  scaleInput.addEventListener('input', () => resizeFromScale(Number(scaleInput.value)));
  lockInput.addEventListener('change', () => resizeFromWidth(widthInput));

  applyBtn.addEventListener('click', () => {
    if (mode === 'crop') options.onApplyCrop(crop);
    else options.onApplyResize(target);
    close();
  });
  cancelBtn.addEventListener('click', close);
  closeBtn.addEventListener('click', close);
  root.addEventListener('pointerdown', (event) => {
    if (event.target === root) close();
  });
  document.addEventListener(
    'keydown',
    (event) => {
      if (!open || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    },
    true,
  );
  return {
    openCrop: (input) => openWith('crop', input),
    openResize: (input) => openWith('resize', input),
    close,
    isOpen: () => open,
  };
}
