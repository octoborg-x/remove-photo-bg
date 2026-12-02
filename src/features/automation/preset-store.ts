// Browser-local preset storage. One JSON record holds every preset; writes are
// best-effort so a full or blocked localStorage never breaks the editor (the
// in-memory copy stays usable for the session).

import {
  PRESET_SCHEMA_VERSION,
  type Preset,
  type PresetKind,
} from './preset-types';
import {
  clonePresetSettings,
  createPreset,
  newPresetId,
  normalizePreset,
  normalizePresetName,
  withPresetSettings,
} from './preset-schema';

export const PRESET_STORAGE_KEY = 'remove-bg:automation-presets';

export interface PresetStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface PresetFile {
  version: number;
  presets: Preset[];
}

export function memoryStorage(): PresetStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function defaultStorage(): PresetStorage {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // Access can throw in private modes; fall back to session memory.
  }
  return memoryStorage();
}

/** Reads and validates the stored file, dropping malformed records. */
export function loadPresets(storage: PresetStorage, now: number = Date.now()): Preset[] {
  let raw: string | null;
  try {
    raw = storage.getItem(PRESET_STORAGE_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object') return [];
  const file = parsed as Partial<PresetFile>;
  if (typeof file.version === 'number' && file.version > PRESET_SCHEMA_VERSION) return [];
  const records = Array.isArray(file.presets) ? file.presets : [];
  const byId = new Map<string, Preset>();
  for (const record of records) {
    const preset = normalizePreset(record, now);
    if (preset) byId.set(preset.id, preset);
  }
  return [...byId.values()];
}

export function savePresets(storage: PresetStorage, presets: readonly Preset[]): boolean {
  const file: PresetFile = { version: PRESET_SCHEMA_VERSION, presets: [...presets] };
  try {
    storage.setItem(PRESET_STORAGE_KEY, JSON.stringify(file));
    return true;
  } catch {
    return false;
  }
}

export interface PresetPatch {
  name?: string;
  settings?: unknown;
}

export interface PresetStore {
  list(kind?: PresetKind): Preset[];
  get(id: string): Preset | undefined;
  /** Insert or replace a preset (validated on the way in). */
  save(preset: Preset): Preset;
  create(kind: PresetKind, name: string, settings: unknown): Preset;
  update(id: string, patch: PresetPatch): Preset | null;
  rename(id: string, name: string): Preset | null;
  duplicate(id: string, name?: string): Preset | null;
  remove(id: string): boolean;
  clear(): void;
}

export function createPresetStore(
  storage: PresetStorage = defaultStorage(),
  now: () => number = Date.now,
  idFactory: (timestamp: number) => string = newPresetId,
): PresetStore {
  let cache: Preset[] | null = null;

  function all(): Preset[] {
    if (!cache) cache = loadPresets(storage, now());
    return cache;
  }

  function persist(): void {
    savePresets(storage, all());
  }

  function findIndex(id: string): number {
    return all().findIndex((preset) => preset.id === id);
  }

  function update(id: string, patch: PresetPatch): Preset | null {
    const index = findIndex(id);
    if (index < 0) return null;
    const current = all()[index];
    const timestamp = now();
    const next: Preset =
      patch.settings === undefined
        ? { ...current, name: normalizePresetName(patch.name ?? current.name), updatedAt: timestamp }
        : {
            ...withPresetSettings(current, patch.settings, timestamp),
            name: normalizePresetName(patch.name ?? current.name),
          };
    all()[index] = next;
    persist();
    return next;
  }

  return {
    list(kind?: PresetKind): Preset[] {
      const presets = kind ? all().filter((preset) => preset.kind === kind) : [...all()];
      return presets.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
    },

    get(id: string): Preset | undefined {
      return all().find((preset) => preset.id === id);
    },

    save(preset: Preset): Preset {
      const normalized = normalizePreset(preset, now());
      if (!normalized) throw new Error('Invalid preset record');
      const index = findIndex(normalized.id);
      if (index >= 0) all()[index] = normalized;
      else all().push(normalized);
      persist();
      return normalized;
    },

    create(kind: PresetKind, name: string, settings: unknown): Preset {
      const timestamp = now();
      const preset = createPreset(kind, name, settings, timestamp, idFactory(timestamp));
      all().push(preset);
      persist();
      return preset;
    },

    update,

    rename(id: string, name: string): Preset | null {
      return update(id, { name });
    },

    duplicate(id: string, name?: string): Preset | null {
      const source = all().find((preset) => preset.id === id);
      if (!source) return null;
      const timestamp = now();
      const copy: Preset = {
        ...source,
        id: idFactory(timestamp),
        name: normalizePresetName(name ?? `${source.name} copy`),
        createdAt: timestamp,
        updatedAt: timestamp,
        settings: clonePresetSettings(source),
      } as Preset;
      all().push(copy);
      persist();
      return copy;
    },

    remove(id: string): boolean {
      const index = findIndex(id);
      if (index < 0) return false;
      all().splice(index, 1);
      persist();
      return true;
    },

    clear(): void {
      cache = [];
      try {
        storage.removeItem(PRESET_STORAGE_KEY);
      } catch {
        // Best-effort: the in-memory cache is already empty.
      }
    },
  };
}

/** Shared store backed by this browser's localStorage. */
export const presetStore: PresetStore = createPresetStore();
