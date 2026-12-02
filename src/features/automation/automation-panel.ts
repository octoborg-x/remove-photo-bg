// The Automation tab is a preset library: it explains the batch pipeline and
// reads the saved preset library, but it never runs inference. Batch execution
// stays disabled until the runner and real VIP entitlement ship; the pipeline
// itself reuses the existing Photo, Scene and Social modules, and nothing here
// duplicates their editors.

import {
  AUTOMATION_MAX_CONCURRENCY,
  FREE_BATCH_LIMIT,
  VIP_BATCH_LIMIT,
} from './automation-limits';
import { presetSummary, validatePreset } from './preset-schema';
import { presetStore, type PresetStore } from './preset-store';
import {
  PRESET_KIND_LABELS,
  type Preset,
  type PresetKind,
} from './preset-types';

export interface AutomationPanelOptions {
  root: HTMLElement;
  /** Injected for tests; the shared browser store by default. */
  store?: PresetStore;
}

export interface AutomationPanel {
  /** Re-read the preset store (e.g. after a preset is saved elsewhere). */
  refresh(): void;
}

const LIBRARY_KINDS: readonly PresetKind[] = ['photo', 'scene', 'social', 'automation'];

const EMPTY_COPY: Readonly<Record<PresetKind, string>> = {
  photo: 'Configure a photo in the Photo tab, then save its removal settings as a preset.',
  scene: 'Set up a scene in the Scene tab, then save its placement, shadow and effects.',
  social: 'Pick sizes in the Social tab, then save the selection as an export preset.',
  automation: 'Combine one Photo preset, one Scene preset and your Social exports.',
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
  return `
    <div class="automationPanelInner" data-automation-state="available">
      <header class="automationHero">
        <div class="automationHeroTop">
          <h3 class="automationTitle">Automation</h3>
          <span class="automationBadge">Available</span>
        </div>
        <p class="automationLead">
          One setup, a whole product batch. Save reusable Photo, Scene and Social presets,
          then apply them to every image in one run.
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
          <h4 id="automationLibraryHeading" class="automationSectionTitle">Preset library</h4>
          <span id="automationPresetCount" class="automationSectionCount">0 presets</span>
        </div>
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
        <button type="button" class="automationStartBtn btn-obsidian" disabled aria-describedby="automationBatchNote">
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

function presetCard(preset: Preset): HTMLElement {
  const card = createEl('li', 'automationPresetCard');
  const validation = validatePreset(preset);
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
    return card;
  }
  const list = createEl('ul', 'automationPresetList');
  for (const preset of presets) list.appendChild(presetCard(preset));
  card.appendChild(list);
  return card;
}

export function createAutomationPanel(options: AutomationPanelOptions): AutomationPanel {
  const store = options.store ?? presetStore;
  options.root.innerHTML = template();

  const grid = options.root.querySelector<HTMLElement>('#automationPresetGrid');
  const countEl = options.root.querySelector<HTMLElement>('#automationPresetCount');
  if (!grid || !countEl) throw new Error('Automation panel markup is incomplete');

  function refresh(): void {
    const presets = store.list();
    grid!.innerHTML = '';
    for (const kind of LIBRARY_KINDS) {
      grid!.appendChild(kindCard(kind, presets.filter((preset) => preset.kind === kind)));
    }
    countEl!.textContent = `${presets.length} preset${presets.length === 1 ? '' : 's'}`;
  }

  refresh();
  return { refresh };
}
