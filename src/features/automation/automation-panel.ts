// The Automation tab is a preset library and workflow builder: it reads and
// manages saved Photo, Scene, Social, and composite Automation presets, and lets
// users apply them directly into the Studio. Batch execution stays disabled
// until the runner and real VIP entitlement ship (`AUTOMATION_RELEASE_ENABLED`).

import {
  AUTOMATION_MAX_CONCURRENCY,
  FREE_BATCH_LIMIT,
  VIP_BATCH_LIMIT,
} from './automation-limits';
import { presetSummary, validatePreset } from './preset-schema';
import { presetStore, type PresetStore } from './preset-store';
import {
  PRESET_KIND_LABELS,
  type AutomationPresetSettings,
  type Preset,
  type PresetKind,
} from './preset-types';

export interface AutomationPanelOptions {
  root: HTMLElement;
  /** Injected for tests; the shared browser store by default. */
  store?: PresetStore;
  /** Apply a preset (or composite workflow) directly into the active Studio workspace. */
  onApplyPreset?: (preset: Preset) => void;
  /** Jump to another Studio tab to create presets. */
  onNavigateTab?: (tab: 'step' | 'scene' | 'social') => void;
  /** Called whenever presets are created, renamed, duplicated, or deleted. */
  onPresetChange?: () => void;
}

export interface AutomationPanel {
  /** Re-read the preset store (e.g. after a preset is saved elsewhere). */
  refresh(): void;
}

const LIBRARY_KINDS: readonly PresetKind[] = ['photo', 'scene', 'social', 'automation'];
type PresetFilter = 'all' | PresetKind;

const FILTER_LABELS: Readonly<Record<PresetFilter, string>> = {
  all: 'All',
  photo: 'Photo',
  scene: 'Scene',
  social: 'Social',
  automation: 'Automation',
};

const EMPTY_COPY: Readonly<Record<PresetKind, string>> = {
  photo: 'Configure a photo in the Photo tab, then save its removal settings as a preset.',
  scene: 'Set up a scene in the Scene tab, then save its placement, shadow and effects.',
  social: 'Pick sizes in the Social tab, then save the selection as an export preset.',
  automation: 'Combine one Photo preset, one Scene preset and your Social exports.',
};

const EMPTY_TARGET_TAB: Readonly<Partial<Record<PresetKind, { tab: 'step' | 'scene' | 'social'; label: string }>>> = {
  photo: { tab: 'step', label: 'Open Photo tab' },
  scene: { tab: 'scene', label: 'Open Scene tab' },
  social: { tab: 'social', label: 'Open Social tab' },
};

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function template(): string {
  const filterButtons = (['all', ...LIBRARY_KINDS] as PresetFilter[])
    .map(
      (kind) =>
        `<button type="button" class="automationFilterBtn" data-filter="${kind}" aria-pressed="${kind === 'all'}">${FILTER_LABELS[kind]}</button>`,
    )
    .join('');

  return `
    <div class="automationPanelInner" data-automation-state="available">
      <header class="automationHero">
        <div class="automationHeroTop">
          <h3 class="automationTitle">Automation</h3>
          <span class="automationBadge">Available</span>
        </div>
        <p class="automationLead">
          One setup, a whole product batch. Save reusable Photo, Scene and Social presets,
          combine them into Automation workflows, and apply them across the Studio.
        </p>
      </header>

      <ol class="automationPipeline" aria-label="Batch pipeline">
        <li><span class="automationStepIndex">1</span><span><strong>Photo</strong><small>Remove the background with your Photo preset</small></span></li>
        <li><span class="automationStepIndex">2</span><span><strong>Scene</strong><small>Composite the cut-out and its effects</small></span></li>
        <li><span class="automationStepIndex">3</span><span><strong>Social</strong><small>Render each saved export size</small></span></li>
        <li><span class="automationStepIndex">4</span><span><strong>ZIP</strong><small>Download the successful results</small></span></li>
      </ol>

      <section class="automationSection" aria-labelledby="automationLibraryHeading">
        <div class="automationSectionHead">
          <div>
            <h4 id="automationLibraryHeading" class="automationSectionTitle">Preset library</h4>
            <span id="automationPresetCount" class="automationSectionCount">0 presets</span>
          </div>
          <button id="automationNewBtn" type="button" class="presetBarBtn presetBarBtn--primary" aria-expanded="false" aria-controls="automationBuilderForm">
            + New Automation Preset
          </button>
        </div>

        <form id="automationBuilderForm" class="automationBuilder" hidden>
          <label class="automationBuilderField automationBuilderField--full">
            <span>Workflow name</span>
            <input id="automationBuildName" type="text" maxlength="80" placeholder="e.g. Storefront White + IG Carousel" />
          </label>
          <label class="automationBuilderField">
            <span>Photo preset (required)</span>
            <select id="automationBuildPhoto"></select>
          </label>
          <label class="automationBuilderField">
            <span>Scene preset (optional)</span>
            <select id="automationBuildScene"></select>
          </label>
          <div class="automationBuilderField automationBuilderField--full">
            <span>Social export presets</span>
            <div id="automationBuildSocialList" class="automationSocialChecks"></div>
          </div>
          <div class="automationBuilderFoot">
            <p id="automationBuildError" class="automationBuilderError" role="alert"></p>
            <div class="socialSourceActions">
              <button id="automationBuildCancel" type="button" class="presetBarBtn">Cancel</button>
              <button id="automationBuildSave" type="submit" class="presetBarBtn presetBarBtn--primary">Save workflow</button>
            </div>
          </div>
        </form>

        <div id="automationFilters" class="automationFilters" role="group" aria-label="Filter presets by category">
          ${filterButtons}
        </div>
        <p id="automationFeedback" class="presetBarStatus" role="status" aria-live="polite"></p>
        <div id="automationPresetGrid" class="automationPresetGrid"></div>
      </section>

      <section class="automationSection automationLimits" aria-labelledby="automationLimitsHeading">
        <h4 id="automationLimitsHeading" class="automationSectionTitle">Batch limits</h4>
        <div class="automationLimitRow">
          <span class="automationLimitPlan">Free</span>
          <span class="automationLimitValue">${FREE_BATCH_LIMIT} images per batch</span>
        </div>
        <div class="automationLimitRow">
          <span class="automationLimitPlan">VIP</span>
          <span class="automationLimitValue">${VIP_BATCH_LIMIT} images per batch · planned</span>
        </div>
        <p id="automationBatchNote" class="automationNote">
          Presets are stored locally on this device. Batch execution is not enabled in this build;
          heavy jobs will run ${AUTOMATION_MAX_CONCURRENCY === 1 ? 'one at a time' : `${AUTOMATION_MAX_CONCURRENCY} at a time`} to protect memory.
        </p>
      </section>

      <div class="automationActions">
        <button id="automationStartBtn" type="button" class="automationStartBtn btn-obsidian" disabled aria-describedby="automationBatchNote">
          Start batch
        </button>
      </div>
      <p class="automationPrivacy">
        Images are processed locally in your browser. Presets store settings only — never
        your photos.
      </p>
    </div>
  `;
}

export function createAutomationPanel(options: AutomationPanelOptions): AutomationPanel {
  const store = options.store ?? presetStore;
  options.root.innerHTML = template();

  const must = <T extends HTMLElement>(selector: string): T => {
    const el = options.root.querySelector<T>(selector);
    if (!el) throw new Error(`Automation panel markup missing: ${selector}`);
    return el;
  };

  const grid = must<HTMLElement>('#automationPresetGrid');
  const countEl = must<HTMLElement>('#automationPresetCount');
  const feedbackEl = must<HTMLElement>('#automationFeedback');
  const filtersEl = must<HTMLElement>('#automationFilters');
  const filterBtns = Array.from(filtersEl.querySelectorAll<HTMLButtonElement>('.automationFilterBtn'));
  const newBtn = must<HTMLButtonElement>('#automationNewBtn');
  const builderForm = must<HTMLFormElement>('#automationBuilderForm');
  const buildNameInput = must<HTMLInputElement>('#automationBuildName');
  const buildPhotoSelect = must<HTMLSelectElement>('#automationBuildPhoto');
  const buildSceneSelect = must<HTMLSelectElement>('#automationBuildScene');
  const buildSocialList = must<HTMLElement>('#automationBuildSocialList');
  const buildErrorEl = must<HTMLElement>('#automationBuildError');
  const buildCancelBtn = must<HTMLButtonElement>('#automationBuildCancel');
  const buildSaveBtn = must<HTMLButtonElement>('#automationBuildSave');

  let activeFilter: PresetFilter = 'all';
  let renamingId: string | null = null;
  let builderOpen = false;

  const setFeedback = (message: string): void => {
    feedbackEl.textContent = message;
  };

  function populateBuilderOptions(): void {
    const photoPresets = store.list('photo');
    const scenePresets = store.list('scene');
    const socialPresets = store.list('social');

    buildPhotoSelect.innerHTML = '';
    if (photoPresets.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Save a Photo preset first';
      buildPhotoSelect.appendChild(opt);
      buildPhotoSelect.disabled = true;
      buildSaveBtn.disabled = true;
      buildErrorEl.textContent = 'Save at least one Photo preset in the Photo tab first.';
    } else {
      buildPhotoSelect.disabled = false;
      buildSaveBtn.disabled = false;
      buildErrorEl.textContent = '';
      for (const p of photoPresets) {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.name;
        buildPhotoSelect.appendChild(opt);
      }
    }

    buildSceneSelect.innerHTML = '';
    const noneSceneOpt = document.createElement('option');
    noneSceneOpt.value = '';
    noneSceneOpt.textContent = 'None — transparent / Photo cut-out only';
    buildSceneSelect.appendChild(noneSceneOpt);
    for (const s of scenePresets) {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.name;
      buildSceneSelect.appendChild(opt);
    }

    buildSocialList.innerHTML = '';
    if (socialPresets.length === 0) {
      buildSocialList.appendChild(createEl('span', 'automationPresetEmpty', 'No social presets saved yet (optional).'));
    } else {
      for (const soc of socialPresets) {
        const label = createEl('label', 'automationSocialCheck');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = soc.id;
        label.append(cb, document.createTextNode(soc.name));
        buildSocialList.appendChild(label);
      }
    }
  }

  function setBuilderOpen(next: boolean): void {
    builderOpen = next;
    builderForm.hidden = !next;
    newBtn.setAttribute('aria-expanded', String(next));
    if (next) {
      populateBuilderOptions();
      buildNameInput.focus();
    }
  }

  function validateForAll(preset: Preset, allPresets: readonly Preset[] = store.list()) {
    return validatePreset(preset, allPresets);
  }

  function presetCard(preset: Preset): HTMLElement {
    const card = createEl('li', 'automationPresetCard');
    card.dataset.presetId = preset.id;
    const validation = validateForAll(preset);
    card.dataset.available = String(validation.available);

    const head = createEl('div', 'automationPresetCardHead');
    head.appendChild(createEl('span', 'automationPresetName', preset.name));
    if (!validation.available) {
      head.appendChild(createEl('span', 'automationPresetFlag', 'Needs attention'));
    }
    card.appendChild(head);

    card.appendChild(createEl('span', 'automationPresetSummary', presetSummary(preset)));
    if (validation.issues.length > 0) {
      card.appendChild(createEl('span', 'automationPresetIssue', validation.issues[0]));
    } else if (validation.warnings.length > 0) {
      card.appendChild(createEl('span', 'automationPresetWarning', validation.warnings[0]));
    }

    if (renamingId === preset.id) {
      const form = createEl('form', 'automationInlineRename');
      const input = document.createElement('input');
      input.type = 'text';
      input.maxLength = 80;
      input.value = preset.name;
      input.setAttribute('aria-label', `Rename ${preset.name}`);
      const saveBtn = createEl('button', 'automationCardBtn', 'Save');
      saveBtn.type = 'submit';
      const cancelBtn = createEl('button', 'automationCardBtn', 'Cancel');
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => {
        renamingId = null;
        refresh();
      });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const nextName = input.value.trim();
        if (!nextName) return;
        const renamed = store.rename(preset.id, nextName);
        renamingId = null;
        if (renamed) {
          setFeedback(`Renamed preset to "${renamed.name}".`);
          options.onPresetChange?.();
        }
        refresh();
      });
      form.append(input, saveBtn, cancelBtn);
      card.appendChild(form);
    }

    const actions = createEl('div', 'automationCardActions');
    if (options.onApplyPreset) {
      const applyBtn = createEl('button', 'automationCardBtn', 'Apply');
      applyBtn.type = 'button';
      applyBtn.dataset.presetAction = 'apply';
      applyBtn.disabled = !validation.available;
      applyBtn.title = validation.available
        ? `Apply "${preset.name}"`
        : validation.issues[0] ?? 'Fix preset references before applying';
      applyBtn.addEventListener('click', () => {
        options.onApplyPreset?.(preset);
        setFeedback(`Applied "${preset.name}".`);
      });
      actions.appendChild(applyBtn);
    }

    const renameBtn = createEl('button', 'automationCardBtn', 'Rename');
    renameBtn.type = 'button';
    renameBtn.dataset.presetAction = 'rename';
    renameBtn.addEventListener('click', () => {
      renamingId = renamingId === preset.id ? null : preset.id;
      refresh();
      const input = grid.querySelector<HTMLInputElement>(
        `[data-preset-id="${preset.id}"] .automationInlineRename input`,
      );
      input?.focus();
      input?.select();
    });

    const dupBtn = createEl('button', 'automationCardBtn', 'Duplicate');
    dupBtn.type = 'button';
    dupBtn.dataset.presetAction = 'duplicate';
    dupBtn.addEventListener('click', () => {
      const copy = store.duplicate(preset.id);
      if (copy) {
        setFeedback(`Duplicated as "${copy.name}".`);
        options.onPresetChange?.();
      }
      refresh();
    });

    const delBtn = createEl('button', 'automationCardBtn automationCardBtn--danger', 'Delete');
    delBtn.type = 'button';
    delBtn.dataset.presetAction = 'delete';
    delBtn.addEventListener('click', () => {
      if (store.remove(preset.id)) {
        if (renamingId === preset.id) renamingId = null;
        setFeedback(`Deleted "${preset.name}".`);
        options.onPresetChange?.();
      }
      refresh();
    });

    actions.append(renameBtn, dupBtn, delBtn);
    card.appendChild(actions);
    return card;
  }

  function kindCard(kind: PresetKind, presets: readonly Preset[]): HTMLElement {
    const card = createEl('article', 'automationPresetGroup');
    card.dataset.kind = kind;
    const head = createEl('div', 'automationPresetGroupHead');
    head.appendChild(createEl('h5', 'automationPresetGroupTitle', PRESET_KIND_LABELS[kind]));
    head.appendChild(createEl('span', 'automationPresetGroupCount', String(presets.length)));
    card.appendChild(head);

    if (presets.length === 0) {
      card.appendChild(createEl('p', 'automationPresetEmpty', EMPTY_COPY[kind]));
      const target = EMPTY_TARGET_TAB[kind];
      if (target && options.onNavigateTab) {
        const navBtn = createEl('button', 'automationCardBtn', target.label);
        navBtn.type = 'button';
        navBtn.addEventListener('click', () => options.onNavigateTab?.(target.tab));
        card.appendChild(navBtn);
      }
      return card;
    }
    const list = createEl('ul', 'automationPresetList');
    for (const preset of presets) list.appendChild(presetCard(preset));
    card.appendChild(list);
    return card;
  }

  for (const btn of filterBtns) {
    btn.addEventListener('click', () => {
      const next = (btn.dataset.filter ?? 'all') as PresetFilter;
      activeFilter = next;
      for (const b of filterBtns) {
        b.setAttribute('aria-pressed', String(b === btn));
      }
      refresh();
    });
  }

  newBtn.addEventListener('click', () => setBuilderOpen(!builderOpen));
  buildCancelBtn.addEventListener('click', () => setBuilderOpen(false));
  builderForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const photoPresetId = buildPhotoSelect.value;
    if (!photoPresetId) {
      buildErrorEl.textContent = 'Select a Photo preset first.';
      return;
    }
    const scenePresetId = buildSceneSelect.value || null;
    const socialPresetIds = Array.from(
      buildSocialList.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:checked'),
    ).map((cb) => cb.value);
    if (socialPresetIds.length === 0) {
      buildErrorEl.textContent = 'Choose at least one Social export preset (save one in the Social tab first).';
      return;
    }

    const photoName = store.get(photoPresetId)?.name ?? 'Photo';
    const workflowName = buildNameInput.value.trim() || `${photoName} Workflow`;
    const settings: AutomationPresetSettings = {
      photoPresetId,
      scenePresetId,
      socialPresetIds,
    };
    const created = store.create('automation', workflowName, settings);
    buildNameInput.value = '';
    setBuilderOpen(false);
    setFeedback(`Saved workflow "${created.name}".`);
    options.onPresetChange?.();
    refresh();
  });

  function refresh(): void {
    const presets = store.list();
    const visibleKinds = activeFilter === 'all' ? LIBRARY_KINDS : [activeFilter];
    grid.innerHTML = '';
    for (const kind of visibleKinds) {
      grid.appendChild(kindCard(kind, presets.filter((preset) => preset.kind === kind)));
    }
    countEl.textContent = `${presets.length} preset${presets.length === 1 ? '' : 's'}`;
    if (builderOpen) populateBuilderOptions();
  }

  refresh();
  return { refresh };
}

