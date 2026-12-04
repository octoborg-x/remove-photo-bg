import { describe, it, expect } from 'vitest';
import { DEFAULT_BACKGROUND } from '../background-removal/background-color';
import { DEFAULT_ADJUSTMENTS } from '../scenes/placement';
import { DEFAULT_SCENE_BACKDROP, DEFAULT_SCENE_FORMAT } from '../scenes/scene-editor';
import { defaultEffects } from '../scenes/effects/effect-types';
import { FREE_SCENES } from '../scenes/catalog';
import { PRESET_SCHEMA_VERSION } from './preset-types';
import {
  PRESET_STORAGE_KEY,
  createPresetStore,
  loadPresets,
  memoryStorage,
  savePresets,
} from './preset-store';

const PHOTO_SETTINGS = {
  mask: { threshold: 20, feather: 4 },
  background: DEFAULT_BACKGROUND,
  format: 'png' as const,
};

const SCENE_SETTINGS = {
  sceneId: FREE_SCENES[0].id,
  adjustments: DEFAULT_ADJUSTMENTS,
  backdrop: DEFAULT_SCENE_BACKDROP,
  sizePresetId: 'scene',
  format: DEFAULT_SCENE_FORMAT,
  effects: defaultEffects(),
  customBackground: null,
};

function storeAt(storage = memoryStorage()) {
  let clock = 1000;
  const store = createPresetStore(storage, () => clock, (t) => `id-${t}`);
  const at = (timestamp: number) => {
    clock = timestamp;
  };
  return { store, at };
}

describe('preset store CRUD', () => {
  it('creates, lists and reads a preset', () => {
    const { store } = storeAt();
    const created = store.create('photo', 'Spring', PHOTO_SETTINGS);
    expect(created.id).toBe('id-1000');
    expect(store.list()).toHaveLength(1);
    expect(store.list('photo')).toHaveLength(1);
    expect(store.list('scene')).toHaveLength(0);
    expect(store.get(created.id)).toEqual(created);
  });

  it('updates, renames and re-validates settings', () => {
    const { store, at } = storeAt();
    const created = store.create('photo', 'Spring', PHOTO_SETTINGS);
    at(2000);
    const updated = store.update(created.id, {
      name: '  Summer  ',
      settings: { mask: { threshold: 500, feather: 1 } },
    });
    expect(updated?.name).toBe('Summer');
    expect(updated?.updatedAt).toBe(2000);
    if (updated?.kind === 'photo') {
      expect(updated.settings.mask).toEqual({ threshold: 100, feather: 1 });
    }
    at(3000);
    const renamed = store.rename(created.id, 'Autumn');
    expect(renamed?.name).toBe('Autumn');
    expect(renamed?.updatedAt).toBe(3000);
  });

  it('duplicates a preset with a deep-copied settings object', () => {
    const { store, at } = storeAt();
    const created = store.create('scene', 'Studio', SCENE_SETTINGS);
    at(2000);
    const copy = store.duplicate(created.id);
    expect(copy?.id).toBe('id-2000');
    expect(copy?.name).toBe('Studio copy');
    expect(copy?.createdAt).toBe(2000);
    expect(copy).not.toBe(created);
    if (copy?.kind === 'scene') {
      expect(copy.settings).not.toBe((created as typeof copy).settings);
      expect(copy.settings.adjustments).not.toBe((created as typeof copy).settings.adjustments);
      expect(copy.settings).toEqual((created as typeof copy).settings);
    }
    expect(store.list()).toHaveLength(2);
  });

  it('removes a preset and clears the store', () => {
    const { store } = storeAt();
    const a = store.create('photo', 'A', PHOTO_SETTINGS);
    store.create('scene', 'B', SCENE_SETTINGS);
    expect(store.remove(a.id)).toBe(true);
    expect(store.remove('missing')).toBe(false);
    expect(store.list()).toHaveLength(1);
    store.clear();
    expect(store.list()).toHaveLength(0);
  });

  it('returns null for edits of a missing preset', () => {
    const { store } = storeAt();
    expect(store.update('missing', { name: 'x' })).toBeNull();
    expect(store.rename('missing', 'x')).toBeNull();
    expect(store.duplicate('missing')).toBeNull();
  });

  it('lists newest first', () => {
    const { store, at } = storeAt();
    store.create('photo', 'First', PHOTO_SETTINGS);
    at(2000);
    store.create('photo', 'Second', PHOTO_SETTINGS);
    at(3000);
    const third = store.create('photo', 'Third', PHOTO_SETTINGS);
    at(4000);
    store.update(third.id, { name: 'Third' });
    expect(store.list('photo').map((p) => p.name)).toEqual(['Third', 'Second', 'First']);
  });
});

describe('preset persistence', () => {
  it('round-trips through the shared storage key', () => {
    const storage = memoryStorage();
    const { store } = storeAt(storage);
    store.create('photo', 'Spring', PHOTO_SETTINGS);
    const reloaded = createPresetStore(storage);
    expect(reloaded.list().map((p) => p.name)).toEqual(['Spring']);
  });

  it('drops malformed records and duplicate ids', () => {
    const storage = memoryStorage();
    storage.setItem(
      PRESET_STORAGE_KEY,
      JSON.stringify({
        version: PRESET_SCHEMA_VERSION,
        presets: [
          { kind: 'photo', id: 'a', name: 'A', settings: PHOTO_SETTINGS },
          { kind: 'photo', id: 'a', name: 'A again', settings: PHOTO_SETTINGS },
          { kind: 'nope', id: 'b' },
          null,
        ],
      }),
    );
    const presets = loadPresets(storage);
    expect(presets).toHaveLength(1);
    expect(presets[0].name).toBe('A again');
  });

  it('ignores invalid JSON and a newer schema version', () => {
    const storage = memoryStorage();
    storage.setItem(PRESET_STORAGE_KEY, '{not json');
    expect(loadPresets(storage)).toEqual([]);
    storage.setItem(
      PRESET_STORAGE_KEY,
      JSON.stringify({ version: PRESET_SCHEMA_VERSION + 1, presets: [] }),
    );
    expect(loadPresets(storage)).toEqual([]);
  });

  it('keeps working in memory when storage rejects the write', () => {
    const failing = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {},
    };
    const { store } = storeAt(failing);
    const created = store.create('photo', 'No disk', PHOTO_SETTINGS);
    expect(store.get(created.id)).toBeDefined();
    expect(store.list()).toHaveLength(1);
  });

  it('serialises only plain JSON (no blobs or functions)', () => {
    const { store } = storeAt();
    const presets = [store.create('photo', 'P', PHOTO_SETTINGS)];
    const json = JSON.stringify({ version: PRESET_SCHEMA_VERSION, presets });
    expect(json).toContain('"kind":"photo"');
    expect(json).not.toContain('Blob');
    const storage = memoryStorage();
    expect(savePresets(storage, presets)).toBe(true);
    expect(loadPresets(storage)).toHaveLength(1);
  });
});
