// Inline text tool for the Photo result. The fields live in the Photo sidebar
// (like crop/resize) and the text itself is dragged directly on the product
// stage. The stage shows the real glyphs while the tool is open, so the result
// is WYSIWYG; `main.ts` rasterises the same data only when the user applies it.

import {
  TEXT_FONTS,
  TEXT_LIMITS,
  TEXT_WEIGHTS,
  clampTextOverlay,
  createTextOverlay,
  textFontStack,
  type TextOverlay,
} from './text-overlay';

export interface TextToolOptions {
  /** Sidebar panel that receives the fields and apply controls. */
  root: HTMLElement;
  /** The product stage the draggable text boxes are placed on. */
  getStage: () => HTMLElement | null;
  /** Product rectangle when the scene stage hosts the overlay. */
  getDisplayRect?: () => DisplayedRect | null;
  /** Full-resolution result size, used for the pixel hint only. */
  getSize: () => { width: number; height: number } | null;
  onChange: (overlays: TextOverlay[]) => void;
  onApply: (overlays: TextOverlay[]) => void;
  onCancel: () => void;
  onClose: () => void;
}

export interface TextTool {
  open(initial: readonly TextOverlay[]): void;
  close(): void;
  isOpen(): boolean;
}

type Handle = 'size' | 'rotate';

interface DragState {
  kind: 'move' | 'size' | 'rotate';
  pointerId: number;
  id: string;
  box: HTMLElement;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  rectWidth: number;
  rectHeight: number;
  centerX: number;
  centerY: number;
  startDist: number;
  startSize: number;
  startAngle: number;
  startRotation: number;
}

export interface DisplayedRect {
  left: number;
  top: number;
  width: number;
  height: number;
  stageLeft: number;
  stageTop: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function cloneOverlays(list: readonly TextOverlay[]): TextOverlay[] {
  return list.map((overlay) => ({ ...overlay }));
}

function icon(paths: string): string {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

function panelTemplate(): string {
  const fontOptions = TEXT_FONTS.map(
    (font) => `<option value="${font.id}">${font.label}</option>`,
  ).join('');
  const weightOptions = TEXT_WEIGHTS.map(
    (weight) => `<option value="${weight}">${weight}</option>`,
  ).join('');
  return `
    <div class="photoToolHead">
      <span class="photoToolTitle">Add text</span>
      <button id="textToolClose" type="button" class="photoToolClose" aria-label="Close text tool">
        ${icon('<path d="M18 6 6 18" /><path d="m6 6 12 12" />')}
      </button>
    </div>
    <div class="photoToolBody">
      <div class="textToolLayerRow">
        <select id="textToolLayerSelect" class="textToolSelect" aria-label="Text layer"></select>
        <button id="textToolAdd" type="button" class="textToolIconBtn" aria-label="Add text layer" title="Add text">
          ${icon('<path d="M12 5v14M5 12h14" />')}
        </button>
        <button id="textToolDelete" type="button" class="textToolIconBtn" aria-label="Delete text layer" title="Delete text">
          ${icon('<path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M19 6v14H5V6" />')}
        </button>
      </div>

      <label class="textToolField textToolFieldWide" for="textToolInput">
        <span>Text</span>
        <textarea id="textToolInput" rows="2" maxlength="${TEXT_LIMITS.maxTextLength}" placeholder="Type your text…"></textarea>
      </label>

      <div class="textToolGrid">
        <label class="textToolField" for="textToolFont">
          <span>Font</span>
          <select id="textToolFont">${fontOptions}</select>
        </label>
        <label class="textToolField" for="textToolWeight">
          <span>Weight</span>
          <select id="textToolWeight">${weightOptions}</select>
        </label>
      </div>

      <label class="textToolSlider" for="textToolSize">
        <span>Size <b id="textToolSizeValue">9.0%</b></span>
        <input id="textToolSize" type="range" min="2" max="40" step="0.5" />
      </label>

      <div class="textToolGrid">
        <label class="textToolField" for="textToolColor">
          <span>Colour</span>
          <input id="textToolColor" type="color" />
        </label>
        <label class="textToolField" for="textToolOutlineColor">
          <span>Outline</span>
          <input id="textToolOutlineColor" type="color" />
        </label>
      </div>

      <div class="textToolRow">
        <div class="textToolSegmented" role="group" aria-label="Text alignment">
          <button type="button" data-align="left" aria-pressed="false" aria-label="Align left" title="Align left">
            ${icon('<path d="M4 6h16M4 12h10M4 18h14" />')}
          </button>
          <button type="button" data-align="center" aria-pressed="true" aria-label="Align centre" title="Align centre">
            ${icon('<path d="M4 6h16M7 12h10M5 18h14" />')}
          </button>
          <button type="button" data-align="right" aria-pressed="false" aria-label="Align right" title="Align right">
            ${icon('<path d="M4 6h16M10 12h10M6 18h14" />')}
          </button>
        </div>
        <label class="textToolCheck" for="textToolItalic">
          <input id="textToolItalic" type="checkbox" />
          <span>Italic</span>
        </label>
      </div>

      <div class="textToolSliders">
        <label class="textToolSlider" for="textToolSpacing">
          <span>Spacing <b id="textToolSpacingValue">0%</b></span>
          <input id="textToolSpacing" type="range" min="-10" max="50" step="1" />
        </label>
        <label class="textToolSlider" for="textToolLineHeight">
          <span>Line height <b id="textToolLineHeightValue">115%</b></span>
          <input id="textToolLineHeight" type="range" min="80" max="300" step="5" />
        </label>
        <label class="textToolSlider" for="textToolRotation">
          <span>Rotation <b id="textToolRotationValue">0°</b></span>
          <input id="textToolRotation" type="range" min="-180" max="180" step="1" />
        </label>
        <label class="textToolSlider" for="textToolOpacity">
          <span>Opacity <b id="textToolOpacityValue">100%</b></span>
          <input id="textToolOpacity" type="range" min="5" max="100" step="1" />
        </label>
      </div>

      <div class="textToolRow">
        <label class="textToolCheck" for="textToolShadow">
          <input id="textToolShadow" type="checkbox" />
          <span>Shadow</span>
        </label>
        <label class="textToolCheck" for="textToolOutline">
          <input id="textToolOutline" type="checkbox" />
          <span>Outline</span>
        </label>
      </div>

      <label class="textToolSlider" for="textToolOutlineWidth">
        <span>Outline width <b id="textToolOutlineWidthValue">0%</b></span>
        <input id="textToolOutlineWidth" type="range" min="0" max="20" step="1" />
      </label>

      <p class="imageEditHint">Drag the text on the photo to move it. The corner handle resizes, the top handle rotates. Press Enter for a new line.</p>
    </div>
    <div class="photoToolActions">
      <button id="textToolCancel" type="button" class="imageEditCancel">Cancel</button>
      <button id="textToolApply" type="button" class="btn-obsidian imageEditApply">Apply text</button>
    </div>
  `;
}

export function createTextTool(options: TextToolOptions): TextTool {
  const { root } = options;
  root.hidden = true;
  root.innerHTML = panelTemplate();

  const closeBtn = root.querySelector<HTMLButtonElement>('#textToolClose')!;
  const layerSelect = root.querySelector<HTMLSelectElement>('#textToolLayerSelect')!;
  const addBtn = root.querySelector<HTMLButtonElement>('#textToolAdd')!;
  const deleteBtn = root.querySelector<HTMLButtonElement>('#textToolDelete')!;
  const textInput = root.querySelector<HTMLTextAreaElement>('#textToolInput')!;
  const fontSelect = root.querySelector<HTMLSelectElement>('#textToolFont')!;
  const weightSelect = root.querySelector<HTMLSelectElement>('#textToolWeight')!;
  const sizeInput = root.querySelector<HTMLInputElement>('#textToolSize')!;
  const sizeValue = root.querySelector<HTMLElement>('#textToolSizeValue')!;
  const colorInput = root.querySelector<HTMLInputElement>('#textToolColor')!;
  const outlineColorInput = root.querySelector<HTMLInputElement>('#textToolOutlineColor')!;
  const alignButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>('[data-align]'),
  );
  const italicInput = root.querySelector<HTMLInputElement>('#textToolItalic')!;
  const spacingInput = root.querySelector<HTMLInputElement>('#textToolSpacing')!;
  const spacingValue = root.querySelector<HTMLElement>('#textToolSpacingValue')!;
  const lineHeightInput = root.querySelector<HTMLInputElement>('#textToolLineHeight')!;
  const lineHeightValue = root.querySelector<HTMLElement>('#textToolLineHeightValue')!;
  const rotationInput = root.querySelector<HTMLInputElement>('#textToolRotation')!;
  const rotationValue = root.querySelector<HTMLElement>('#textToolRotationValue')!;
  const opacityInput = root.querySelector<HTMLInputElement>('#textToolOpacity')!;
  const opacityValue = root.querySelector<HTMLElement>('#textToolOpacityValue')!;
  const shadowInput = root.querySelector<HTMLInputElement>('#textToolShadow')!;
  const outlineInput = root.querySelector<HTMLInputElement>('#textToolOutline')!;
  const outlineWidthInput = root.querySelector<HTMLInputElement>('#textToolOutlineWidth')!;
  const outlineWidthValue = root.querySelector<HTMLElement>('#textToolOutlineWidthValue')!;
  const cancelBtn = root.querySelector<HTMLButtonElement>('#textToolCancel')!;
  const applyBtn = root.querySelector<HTMLButtonElement>('#textToolApply')!;

  const controls: Array<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement
  > = [
    textInput,
    fontSelect,
    weightSelect,
    sizeInput,
    colorInput,
    outlineColorInput,
    italicInput,
    spacingInput,
    lineHeightInput,
    rotationInput,
    opacityInput,
    shadowInput,
    outlineInput,
    outlineWidthInput,
    ...alignButtons,
  ];

  let open = false;
  let overlays: TextOverlay[] = [];
  let selectedId: string | null = null;
  let overlayEl: HTMLElement | null = null;
  let boxEls = new Map<string, HTMLElement>();
  let drag: DragState | null = null;
  let resizeObserver: ResizeObserver | null = null;

  function selected(): TextOverlay | null {
    return overlays.find((overlay) => overlay.id === selectedId) ?? null;
  }

  function displayedRect(): DisplayedRect | null {
    const custom = options.getDisplayRect?.();
    if (custom) return custom;
    const stage = options.getStage();
    const img = stage?.querySelector<HTMLImageElement>('.compareAfter');
    if (!stage || !img) return null;
    const stageRect = stage.getBoundingClientRect();
    const imgRect = img.getBoundingClientRect();
    if (imgRect.width === 0 || imgRect.height === 0) return null;
    const naturalWidth = img.naturalWidth || imgRect.width;
    const naturalHeight = img.naturalHeight || imgRect.height;
    const scale = Math.min(imgRect.width / naturalWidth, imgRect.height / naturalHeight);
    const width = naturalWidth * scale;
    const height = naturalHeight * scale;
    return {
      left: imgRect.left - stageRect.left + (imgRect.width - width) / 2,
      top: imgRect.top - stageRect.top + (imgRect.height - height) / 2,
      width,
      height,
      stageLeft: stageRect.left,
      stageTop: stageRect.top,
    };
  }

  function boxCenter(overlay: TextOverlay, rect: DisplayedRect): { x: number; y: number } {
    return {
      x: rect.stageLeft + rect.left + overlay.x * rect.width,
      y: rect.stageTop + rect.top + overlay.y * rect.height,
    };
  }

  function applyBoxStyle(box: HTMLElement, overlay: TextOverlay): void {
    const rect = displayedRect();
    if (!rect) return;
    const fontSize = overlay.size * rect.height;
    box.style.left = `${rect.left + overlay.x * rect.width}px`;
    box.style.top = `${rect.top + overlay.y * rect.height}px`;
    box.style.setProperty('--text-rot', `${overlay.rotation}deg`);
    box.dataset.selected = String(overlay.id === selectedId);
    box.setAttribute(
      'aria-label',
      `Text layer: ${overlay.text.trim().slice(0, 48) || 'empty'}`,
    );
    const glyph = box.querySelector<HTMLElement>('.textToolGlyph');
    if (!glyph) return;
    glyph.textContent = overlay.text.length ? overlay.text : ' ';
    glyph.style.fontFamily = textFontStack(overlay.font);
    glyph.style.fontSize = `${fontSize}px`;
    glyph.style.fontWeight = String(overlay.weight);
    glyph.style.fontStyle = overlay.italic ? 'italic' : 'normal';
    glyph.style.color = overlay.color;
    glyph.style.letterSpacing = `${overlay.letterSpacing}em`;
    glyph.style.lineHeight = String(overlay.lineHeight);
    glyph.style.textAlign = overlay.align;
    glyph.style.opacity = String(overlay.opacity);
    glyph.style.textShadow = overlay.shadow
      ? '0 0.05em 0.14em rgba(0, 0, 0, 0.55)'
      : 'none';
    glyph.style.setProperty(
      '-webkit-text-stroke',
      overlay.strokeWidth > 0
        ? `${overlay.strokeWidth * fontSize}px ${overlay.strokeColor}`
        : '',
    );
  }

  function layoutBoxes(): void {
    for (const overlay of overlays) {
      const box = boxEls.get(overlay.id);
      if (box) applyBoxStyle(box, overlay);
    }
  }

  function syncPanelValues(): void {
    const overlay = selected();
    const disabled = !overlay;
    for (const control of controls) control.disabled = disabled;
    addBtn.disabled = false;
    if (!overlay) {
      layerSelect.replaceChildren();
      textInput.value = '';
      return;
    }

    layerSelect.value = overlay.id;
    if (textInput.value !== overlay.text) textInput.value = overlay.text;
    fontSelect.value = overlay.font;
    weightSelect.value = String(overlay.weight);
    italicInput.checked = overlay.italic;
    colorInput.value = overlay.color.startsWith('#') ? overlay.color.slice(0, 7) : '#ffffff';
    outlineColorInput.value = overlay.strokeColor.startsWith('#')
      ? overlay.strokeColor.slice(0, 7)
      : '#0f172a';
    sizeInput.value = String(Math.round(overlay.size * 1000) / 10);
    const canvas = options.getSize();
    sizeValue.textContent = canvas
      ? `${(overlay.size * 100).toFixed(1)}% · ${Math.round(overlay.size * canvas.height)}px`
      : `${(overlay.size * 100).toFixed(1)}%`;
    spacingInput.value = String(Math.round(overlay.letterSpacing * 100));
    spacingValue.textContent = `${Math.round(overlay.letterSpacing * 100)}%`;
    lineHeightInput.value = String(Math.round(overlay.lineHeight * 100));
    lineHeightValue.textContent = `${Math.round(overlay.lineHeight * 100)}%`;
    rotationInput.value = String(Math.round(overlay.rotation));
    rotationValue.textContent = `${Math.round(overlay.rotation)}°`;
    opacityInput.value = String(Math.round(overlay.opacity * 100));
    opacityValue.textContent = `${Math.round(overlay.opacity * 100)}%`;
    shadowInput.checked = overlay.shadow;
    outlineInput.checked = overlay.strokeWidth > 0;
    outlineWidthInput.value = String(Math.round(overlay.strokeWidth * 100));
    outlineWidthValue.textContent = `${Math.round(overlay.strokeWidth * 100)}%`;
    outlineWidthInput.disabled = overlay.strokeWidth <= 0;
    outlineColorInput.disabled = overlay.strokeWidth <= 0;
    for (const button of alignButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.align === overlay.align));
    }
  }

  function syncLayerOptions(): void {
    const previous = layerSelect.value;
    layerSelect.replaceChildren(
      ...overlays.map((overlay, index) => {
        const option = document.createElement('option');
        option.value = overlay.id;
        option.textContent = overlay.text.trim().split('\n')[0].slice(0, 24) || `Text ${index + 1}`;
        return option;
      }),
    );
    if (selectedId) layerSelect.value = selectedId;
    else if (previous) layerSelect.value = previous;
    deleteBtn.disabled = overlays.length === 0;
  }

  function renderBoxes(): void {
    if (!overlayEl) return;
    overlayEl.replaceChildren();
    boxEls = new Map();
    for (const overlay of overlays) {
      const box = document.createElement('div');
      box.className = 'textToolBox';
      box.dataset.id = overlay.id;
      box.tabIndex = 0;
      box.setAttribute('role', 'button');
      // Keep the markup on one line: the box preserves whitespace, so template
      // indentation becomes extra line boxes and makes the selection taller
      // than the glyph it wraps.
      box.innerHTML =
        '<span class="textToolGlyph"></span><span class="textToolHandle textToolHandleSize" data-handle="size" aria-hidden="true"></span><span class="textToolHandle textToolHandleRotate" data-handle="rotate" aria-hidden="true"></span>';
      box.addEventListener('pointerdown', onBoxPointerDown);
      box.addEventListener('pointermove', onBoxPointerMove);
      box.addEventListener('pointerup', endDrag);
      box.addEventListener('pointercancel', endDrag);
      box.addEventListener('keydown', onBoxKeyDown);
      overlayEl.appendChild(box);
      boxEls.set(overlay.id, box);
      applyBoxStyle(box, overlay);
    }
    syncLayerOptions();
    syncPanelValues();
  }

  function selectOverlay(id: string | null): void {
    selectedId = id;
    for (const [overlayId, box] of boxEls) {
      box.dataset.selected = String(overlayId === id);
    }
    syncLayerOptions();
    syncPanelValues();
  }

  function updateSelected(patch: Partial<TextOverlay>): void {
    const overlay = selected();
    if (!overlay) return;
    Object.assign(overlay, clampTextOverlay({ ...overlay, ...patch }));
    const box = boxEls.get(overlay.id);
    if (box) applyBoxStyle(box, overlay);
    syncPanelValues();
    syncLayerOptions();
    options.onChange(cloneOverlays(overlays));
  }

  function addOverlay(): void {
    const overlay = createTextOverlay({ text: 'Your text' });
    overlays.push(overlay);
    selectedId = overlay.id;
    renderBoxes();
    layoutBoxes();
    options.onChange(cloneOverlays(overlays));
    textInput.focus();
    textInput.select();
  }

  function deleteSelected(): void {
    if (!selectedId) return;
    const index = overlays.findIndex((overlay) => overlay.id === selectedId);
    if (index < 0) return;
    overlays.splice(index, 1);
    selectedId = overlays[Math.min(index, overlays.length - 1)]?.id ?? null;
    renderBoxes();
    layoutBoxes();
    options.onChange(cloneOverlays(overlays));
  }

  function onBoxPointerDown(event: PointerEvent): void {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const box = event.currentTarget as HTMLElement;
    const id = box.dataset.id;
    const overlay = overlays.find((item) => item.id === id);
    const rect = displayedRect();
    if (!id || !overlay || !rect) return;
    selectOverlay(id);
    const center = boxCenter(overlay, rect);
    const handle = (event.target as HTMLElement).dataset.handle as Handle | undefined;
    drag = {
      kind: handle === 'size' ? 'size' : handle === 'rotate' ? 'rotate' : 'move',
      pointerId: event.pointerId,
      id,
      box,
      startX: event.clientX,
      startY: event.clientY,
      originX: overlay.x,
      originY: overlay.y,
      rectWidth: rect.width,
      rectHeight: rect.height,
      centerX: center.x,
      centerY: center.y,
      startDist: Math.max(1, Math.hypot(event.clientX - center.x, event.clientY - center.y)),
      startSize: overlay.size,
      startAngle: Math.atan2(event.clientY - center.y, event.clientX - center.x),
      startRotation: overlay.rotation,
    };
    try {
      box.setPointerCapture(event.pointerId);
    } catch {
      // Capture is an optimisation; the drag state keeps it working.
    }
    event.stopPropagation();
    event.preventDefault();
  }

  function onBoxPointerMove(event: PointerEvent): void {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const overlay = overlays.find((item) => item.id === drag!.id);
    if (!overlay) return;
    if (drag.kind === 'move') {
      overlay.x = clamp(drag.originX + (event.clientX - drag.startX) / drag.rectWidth, 0, 1);
      overlay.y = clamp(drag.originY + (event.clientY - drag.startY) / drag.rectHeight, 0, 1);
    } else if (drag.kind === 'size') {
      const distance = Math.hypot(event.clientX - drag.centerX, event.clientY - drag.centerY);
      overlay.size = clamp(
        drag.startSize * (distance / drag.startDist),
        TEXT_LIMITS.minSize,
        TEXT_LIMITS.maxSize,
      );
    } else {
      const angle = Math.atan2(event.clientY - drag.centerY, event.clientX - drag.centerX);
      overlay.rotation = clamp(
        drag.startRotation + ((angle - drag.startAngle) * 180) / Math.PI,
        TEXT_LIMITS.minRotation,
        TEXT_LIMITS.maxRotation,
      );
    }
    applyBoxStyle(drag.box, overlay);
    syncPanelValues();
    options.onChange(cloneOverlays(overlays));
  }

  function endDrag(event: PointerEvent): void {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const box = drag.box;
    drag = null;
    if (box.hasPointerCapture(event.pointerId)) box.releasePointerCapture(event.pointerId);
    syncLayerOptions();
    options.onChange(cloneOverlays(overlays));
  }

  function onBoxKeyDown(event: KeyboardEvent): void {
    const overlay = selected();
    if (!overlay) return;
    const step = event.shiftKey ? 0.05 : 0.01;
    let handled = true;
    switch (event.key) {
      case 'ArrowLeft':
        updateSelected({ x: overlay.x - step });
        break;
      case 'ArrowRight':
        updateSelected({ x: overlay.x + step });
        break;
      case 'ArrowUp':
        updateSelected({ y: overlay.y - step });
        break;
      case 'ArrowDown':
        updateSelected({ y: overlay.y + step });
        break;
      case 'Delete':
        deleteSelected();
        break;
      default:
        handled = false;
    }
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function ensureOverlay(): boolean {
    const stage = options.getStage();
    if (!stage) return false;
    if (!overlayEl) {
      overlayEl = document.createElement('div');
      overlayEl.id = 'textToolLayer';
      overlayEl.className = 'textToolLayer';
      overlayEl.hidden = true;
      // The stage's product-drag handler must not start on empty layer space.
      overlayEl.addEventListener('pointerdown', (event) => {
        if (event.target === overlayEl) event.stopPropagation();
      });
    }
    if (overlayEl.parentElement !== stage) stage.appendChild(overlayEl);
    return true;
  }

  function openTool(initial: readonly TextOverlay[]): void {
    if (!ensureOverlay() || !overlayEl) return;
    overlays = initial.length
      ? initial.map((overlay) => clampTextOverlay({ ...overlay }))
      : [createTextOverlay()];
    selectedId = overlays[0]?.id ?? null;
    open = true;
    root.hidden = false;
    overlayEl.hidden = false;
    renderBoxes();
    layoutBoxes();
    options.onChange(cloneOverlays(overlays));
    window.addEventListener('resize', layoutBoxes);
    resizeObserver?.disconnect();
    resizeObserver = new ResizeObserver(layoutBoxes);
    const stage = options.getStage();
    if (stage) resizeObserver.observe(stage);
    requestAnimationFrame(layoutBoxes);
    window.setTimeout(layoutBoxes, 80);
    textInput.focus();
    textInput.select();
  }

  function closeTool(): void {
    if (!open) return;
    open = false;
    root.hidden = true;
    if (overlayEl) {
      overlayEl.hidden = true;
      overlayEl.replaceChildren();
    }
    boxEls = new Map();
    drag = null;
    window.removeEventListener('resize', layoutBoxes);
    resizeObserver?.disconnect();
    resizeObserver = null;
    options.onClose();
  }

  function cancel(): void {
    options.onCancel();
    closeTool();
  }

  textInput.addEventListener('input', () => updateSelected({ text: textInput.value }));
  fontSelect.addEventListener('change', () =>
    updateSelected({ font: fontSelect.value as TextOverlay['font'] }),
  );
  weightSelect.addEventListener('change', () =>
    updateSelected({ weight: Number(weightSelect.value) }),
  );
  sizeInput.addEventListener('input', () => updateSelected({ size: Number(sizeInput.value) / 100 }));
  colorInput.addEventListener('input', () => updateSelected({ color: colorInput.value }));
  outlineColorInput.addEventListener('input', () =>
    updateSelected({ strokeColor: outlineColorInput.value }),
  );
  italicInput.addEventListener('change', () => updateSelected({ italic: italicInput.checked }));
  spacingInput.addEventListener('input', () =>
    updateSelected({ letterSpacing: Number(spacingInput.value) / 100 }),
  );
  lineHeightInput.addEventListener('input', () =>
    updateSelected({ lineHeight: Number(lineHeightInput.value) / 100 }),
  );
  rotationInput.addEventListener('input', () =>
    updateSelected({ rotation: Number(rotationInput.value) }),
  );
  opacityInput.addEventListener('input', () =>
    updateSelected({ opacity: Number(opacityInput.value) / 100 }),
  );
  shadowInput.addEventListener('change', () => updateSelected({ shadow: shadowInput.checked }));
  outlineInput.addEventListener('change', () =>
    updateSelected({ strokeWidth: outlineInput.checked ? 0.04 : 0 }),
  );
  outlineWidthInput.addEventListener('input', () =>
    updateSelected({ strokeWidth: Number(outlineWidthInput.value) / 100 }),
  );
  for (const button of alignButtons) {
    button.addEventListener('click', () =>
      updateSelected({ align: button.dataset.align as TextOverlay['align'] }),
    );
  }
  layerSelect.addEventListener('change', () => selectOverlay(layerSelect.value));
  addBtn.addEventListener('click', addOverlay);
  deleteBtn.addEventListener('click', deleteSelected);
  applyBtn.addEventListener('click', () => {
    options.onApply(overlays.map((overlay) => clampTextOverlay({ ...overlay })));
    closeTool();
  });
  cancelBtn.addEventListener('click', cancel);
  closeBtn.addEventListener('click', cancel);
  document.addEventListener(
    'keydown',
    (event) => {
      if (!open || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    },
    true,
  );

  return {
    open: openTool,
    close: closeTool,
    isOpen: () => open,
  };
}
