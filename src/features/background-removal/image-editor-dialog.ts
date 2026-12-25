// The Photo editor's crop / resize controls. The numeric fields live in the
// Photo sidebar, and the crop box / resize frame sit directly over the product
// stage, so neither tool is a modal. Geometry comes from `image-edit.ts`, so the
// clamping rules are shared with the commit path in main.ts.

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
  /** Preview data URL shown over the product stage. */
  imageUrl: string;
  /** Full-resolution dimensions the apply handlers receive. */
  width: number;
  height: number;
}

export interface ImageEditorDialogOptions {
  /** Sidebar panel that receives the numeric fields and apply controls. */
  root: HTMLElement;
  /** Returns the product stage the crop/resize overlay is drawn on. */
  getStage: () => HTMLElement | null;
  /** Product rectangle inside the stage when the scene stage hosts the overlay. */
  displayRect?: () => { left: number; top: number; width: number; height: number } | null;
  onApplyCrop: (rect: CropRect) => void;
  onApplyResize: (size: Size) => void;
  onClose?: () => void;
  /** Reports the live target size (or null when no tool is open) to the rulers. */
  onPreview?: (size: Size | null) => void;
}

export interface ImageEditorDialog {
  openCrop(input: ImageEditInput): void;
  openResize(input: ImageEditInput): void;
  close(): void;
  isOpen(): boolean;
  /** The open tool, or null when closed, so its button can toggle it off. */
  activeMode(): ImageEditMode | null;
}

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

/** Keeps the clamped resize frame's corner handles inside the stage. */
const HANDLE_INSET = 6;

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

function panelTemplate(): string {
  return `
    <div class="photoToolHead">
      <span id="imageEditTitle" class="photoToolTitle">Crop photo</span>
      <button id="imageEditClose" type="button" class="photoToolClose" aria-label="Close">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M18 6 6 18" /><path d="m6 6 12 12" />
        </svg>
      </button>
    </div>
    <div class="photoToolBody">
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
    <div class="photoToolActions">
      <button id="imageEditCancel" type="button" class="imageEditCancel">Cancel</button>
      <button id="imageEditApply" type="button" class="btn-obsidian imageEditApply">Apply crop</button>
    </div>
  `;
}

function overlayTemplate(): string {
  const handles = (['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as Handle[])
    .map(createHandle)
    .join('');
  return `
    <div id="imageEditOverlay" class="imageEditOverlay imageEditOverlayInline" hidden>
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
    </div>
  `;
}

export function createImageEditorDialog(options: ImageEditorDialogOptions): ImageEditorDialog {
  const { root } = options;
  root.hidden = true;
  root.innerHTML = panelTemplate();

  const titleEl = root.querySelector<HTMLElement>('#imageEditTitle')!;
  const closeBtn = root.querySelector<HTMLButtonElement>('#imageEditClose')!;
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

  let overlay: HTMLElement | null = null;
  let stageEl: HTMLElement | null = null;
  let wrapEl: HTMLElement | null = null;
  let imageEl: HTMLImageElement | null = null;
  let cropBox: HTMLElement | null = null;
  let resizeFrame: HTMLElement | null = null;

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

  function scaledDisplayRect(rect: { left: number; top: number; width: number; height: number }): {
    left: number;
    top: number;
    width: number;
    height: number;
  } {
    if (mode !== 'resize') return rect;
    const scale = Math.max(0.01, Math.min(target.width / sourceWidth, target.height / sourceHeight));
    if (Math.abs(scale - 1) <= 0.001) return rect;
    const width = rect.width * scale;
    const height = rect.height * scale;
    return {
      left: rect.left + (rect.width - width) / 2,
      top: rect.top + (rect.height - height) / 2,
      width,
      height,
    };
  }

  function displayedImageRect(): { left: number; top: number; width: number; height: number } {
    if (!wrapEl || !imageEl) return { left: 0, top: 0, width: 0, height: 0 };
    const custom = options.displayRect?.();
    if (custom) return scaledDisplayRect(custom);
    const wrap = wrapEl.getBoundingClientRect();
    const img = imageEl.getBoundingClientRect();
    return {
      left: img.left - wrap.left,
      top: img.top - wrap.top,
      width: img.width,
      height: img.height,
    };
  }

  function layoutCropBox(): void {
    if (mode !== 'crop' || !cropBox) return;
    const img = displayedImageRect();
    if (img.width <= 0 || img.height <= 0) return;
    const left = img.left + (crop.x / sourceWidth) * img.width;
    const top = img.top + (crop.y / sourceHeight) * img.height;
    cropBox.style.left = `${left}px`;
    cropBox.style.top = `${top}px`;
    cropBox.style.width = `${(crop.width / sourceWidth) * img.width}px`;
    cropBox.style.height = `${(crop.height / sourceHeight) * img.height}px`;
  }

  function layoutResizeFrame(): void {
    if (!resizeFrame || !wrapEl) return;
    const wrap = wrapEl.getBoundingClientRect();
    const img = displayedImageRect();
    const clipped =
      img.left < -0.5 ||
      img.top < -0.5 ||
      img.width > wrap.width + 0.5 ||
      img.height > wrap.height + 0.5;
    // A preview bigger than the stage is clipped by it; the frame overlay then
    // hugs the visible box (and loses its border and guides) so the oversized
    // product is never painted over by the container's own chrome.
    resizeFrame.dataset.clipped = String(clipped);
    const inset = clipped ? HANDLE_INSET : 0;
    const left = Math.max(inset, img.left);
    const top = Math.max(inset, img.top);
    const right = Math.min(wrap.width - inset, img.left + img.width);
    const bottom = Math.min(wrap.height - inset, img.top + img.height);
    resizeFrame.style.left = `${left}px`;
    resizeFrame.style.top = `${top}px`;
    resizeFrame.style.width = `${Math.max(0, right - left)}px`;
    resizeFrame.style.height = `${Math.max(0, bottom - top)}px`;
  }

  // The preview always shows the true target size, scaled about the photo's
  // centre. A target bigger than the stage is allowed to grow past it: the
  // stage clips the overflow, so the product is visibly larger than its
  // container without painting into the sidebar.
  function applyResizePreview(): void {
    if (!imageEl) return;
    if (mode !== 'resize') {
      imageEl.style.transform = '';
      return;
    }
    const display = Math.max(0.01, Math.min(target.width / sourceWidth, target.height / sourceHeight));
    imageEl.style.transform = Math.abs(display - 1) > 0.001 ? `scale(${display})` : '';
    layoutResizeFrame();
  }

  function applySceneImageRect(): void {
    if (!imageEl || !overlay) return;
    const rect = options.displayRect?.();
    if (!rect) {
      overlay.classList.remove('imageEditOverlayScene');
      imageEl.style.position = '';
      imageEl.style.left = '';
      imageEl.style.top = '';
      imageEl.style.width = '';
      imageEl.style.height = '';
      return;
    }
    overlay.classList.add('imageEditOverlayScene');
    imageEl.style.position = 'absolute';
    imageEl.style.left = `${rect.left}px`;
    imageEl.style.top = `${rect.top}px`;
    imageEl.style.width = `${rect.width}px`;
    imageEl.style.height = `${rect.height}px`;
  }

  function relayout(): void {
    if (!open) return;
    applySceneImageRect();
    if (mode === 'crop') layoutCropBox();
    else applyResizePreview();
  }

  function pointToSource(event: PointerEvent): { x: number; y: number } {
    if (!imageEl) return { x: 0, y: 0 };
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
    options.onPreview?.(target);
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
    } else if (targetEl === cropBox || cropBox?.contains(targetEl)) {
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
    stageEl?.setPointerCapture(event.pointerId);
    // The product stage below also listens for pointerdown to drag the product;
    // editing owns the gesture while a tool is open.
    event.stopPropagation();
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
    if (event.button !== 0 || !imageEl) return;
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
    event.stopPropagation();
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

  function wireOverlay(): void {
    if (!overlay) return;
    const resizeCorners = Array.from(overlay.querySelectorAll<HTMLElement>('.imageEditResizeCorner'));
    stageEl?.addEventListener('pointerdown', (event) => {
      if (mode === 'crop') startCropDrag(event);
    });
    stageEl?.addEventListener('pointermove', (event) => {
      if (mode === 'crop') moveCropDrag(event);
    });
    stageEl?.addEventListener('pointerup', endDrag);
    stageEl?.addEventListener('pointercancel', endDrag);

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
  }

  function ensureOverlay(): boolean {
    const stage = options.getStage();
    if (!stage) return false;
    if (!overlay) {
      const holder = document.createElement('div');
      holder.innerHTML = overlayTemplate();
      overlay = holder.firstElementChild as HTMLElement;
      stageEl = overlay.querySelector<HTMLElement>('#imageEditStage')!;
      wrapEl = overlay.querySelector<HTMLElement>('.imageEditCanvasWrap')!;
      imageEl = overlay.querySelector<HTMLImageElement>('#imageEditImage')!;
      cropBox = overlay.querySelector<HTMLElement>('#imageEditCropBox')!;
      resizeFrame = overlay.querySelector<HTMLElement>('#imageEditResizeFrame')!;
      wireOverlay();
    }
    if (overlay.parentElement !== stage) stage.appendChild(overlay);
    return true;
  }

  function openWith(nextMode: ImageEditMode, input: ImageEditInput): void {
    if (!ensureOverlay() || !overlay || !imageEl) return;
    mode = nextMode;
    sourceWidth = Math.max(1, Math.round(input.width));
    sourceHeight = Math.max(1, Math.round(input.height));
    root.hidden = false;
    overlay.hidden = false;
    open = true;
    titleEl.textContent = mode === 'crop' ? 'Crop photo' : 'Resize photo';
    applyBtn.textContent = mode === 'crop' ? 'Apply crop' : 'Apply resize';
    cropFields.hidden = mode !== 'crop';
    resizeFields.hidden = mode !== 'resize';
    if (cropBox) {
      cropBox.dataset.active = String(mode === 'crop');
      cropBox.hidden = mode !== 'crop';
    }
    if (resizeFrame) resizeFrame.hidden = mode !== 'resize';
    imageEl.style.transform = '';
    hintEl.textContent =
      mode === 'crop'
        ? 'Drag on the photo to draw a crop, drag inside to move it, or drag a handle to resize.'
        : 'Drag any corner, use the Scale slider, or type a width and height — the preview resizes live and is clipped when it grows past the stage.';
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
    applyBtn.focus();
  }

  function close(): void {
    if (!open) return;
    open = false;
    root.hidden = true;
    if (overlay) overlay.hidden = true;
    drag = null;
    if (overlay) overlay.classList.remove('imageEditOverlayScene');
    if (imageEl) {
      imageEl.style.transform = '';
      imageEl.style.position = '';
      imageEl.style.left = '';
      imageEl.style.top = '';
      imageEl.style.width = '';
      imageEl.style.height = '';
      imageEl.removeAttribute('src');
    }
    window.removeEventListener('resize', relayout);
    options.onPreview?.(null);
    options.onClose?.();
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
    activeMode: () => (open ? mode : null),
  };
}
