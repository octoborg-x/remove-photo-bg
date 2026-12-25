import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  FREE_SCENES,
  FREE_PACK_SCENE_COUNT,
  SCENE_CATEGORY_OPTIONS,
  SCENE_CATEGORY_LABELS,
  defaultScene,
  filterScenes,
  freeSceneAssetPaths,
  sceneById,
  sceneCardState,
  sceneCountByCategory,
} from './catalog';

const ROOT = resolve(__dirname, '..', '..', '..');

const REQUIRED_FREE_IDS = [
  'free-cosmetics-beige-stone',
  'free-cosmetics-botanical',
  'free-cosmetics-marble',
  'free-electronics-desk',
  'free-electronics-dark',
  'free-electronics-concrete',
  'free-fashion-urban',
  'free-fashion-pedestal',
  'free-fashion-wood',
  'free-food-kitchen',
  'free-food-fresh',
  'free-food-premium',
  'free-events-ramadan-nights',
  'free-events-eid-celebration',
  'free-events-national-celebration',
  'free-events-seasonal-botanical',
  'free-interiors-moroccan-riad',
  'free-interiors-professional-studio',
  'free-interiors-lifestyle-home',
  'free-interiors-luxury-editorial',
];

describe('free scene catalog', () => {
  it('registers the 12 studio scenes plus the eight event/interior scenes', () => {
    expect(FREE_PACK_SCENE_COUNT).toBe(20);
    expect(FREE_SCENES).toHaveLength(20);
    expect(FREE_SCENES.map((s) => s.id)).toEqual(REQUIRED_FREE_IDS);
  });

  it('uses unique ids', () => {
    const ids = FREE_SCENES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('counts three studio scenes per product category and four per scene collection', () => {
    expect(sceneCountByCategory()).toEqual({
      cosmetics: 3,
      electronics: 3,
      fashion: 3,
      food: 3,
      events: 4,
      interiors: 4,
    });
    for (const scene of FREE_SCENES) {
      expect(SCENE_CATEGORY_LABELS[scene.category]).toBeTruthy();
    }
  });

  it('resolves assets under /scenes/free and /scenes/thumbnails', () => {
    for (const scene of FREE_SCENES) {
      expect(scene.background).toBe(`/scenes/free/${scene.id}.webp`);
      expect(scene.thumbnail).toBe(`/scenes/thumbnails/${scene.id}.webp`);
    }
    const paths = freeSceneAssetPaths();
    expect(paths).toHaveLength(40);
    expect(new Set(paths).size).toBe(40);
  });

  it('ships every background and thumbnail on disk', () => {
    for (const path of freeSceneAssetPaths()) {
      const onDisk = resolve(ROOT, 'public', path.replace(/^\//, ''));
      expect(existsSync(onDisk), `${path} is missing`).toBe(true);
    }
  });

  it('keeps every placement inside the frame', () => {
    for (const scene of FREE_SCENES) {
      const { x, y, maxWidth, maxHeight } = scene.placement;
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(1);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(1);
      expect(maxWidth).toBeGreaterThan(0.1);
      expect(maxWidth).toBeLessThanOrEqual(0.6);
      expect(maxHeight).toBeGreaterThan(0.1);
      expect(maxHeight).toBeLessThanOrEqual(0.7);
    }
  });

  it('defines a usable shadow default per scene', () => {
    for (const scene of FREE_SCENES) {
      expect(scene.shadow.enabled).toBe(true);
      expect(scene.shadow.opacity).toBeGreaterThan(0);
      expect(scene.shadow.opacity).toBeLessThanOrEqual(0.6);
      expect(scene.shadow.blur).toBeGreaterThan(0);
      expect(scene.shadow.offsetY).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('event and interior scenes', () => {
  it('offers Ramadan, Eid, national and seasonal backgrounds as events', () => {
    const events = filterScenes('events');
    expect(events.map((s) => s.id)).toEqual([
      'free-events-ramadan-nights',
      'free-events-eid-celebration',
      'free-events-national-celebration',
      'free-events-seasonal-botanical',
    ]);
    expect(events.map((s) => s.name)).toContain('Ramadan Nights');
    expect(events.map((s) => s.name)).toContain('National Celebration');
  });

  it('offers the studio and lifestyle interiors', () => {
    expect(filterScenes('interiors').map((s) => s.name)).toEqual([
      'Moroccan Riad',
      'Professional Studio',
      'Lifestyle Home',
      'Luxury Editorial',
    ]);
  });
});

describe('category filtering', () => {
  it('offers All plus the six scene categories', () => {
    expect(SCENE_CATEGORY_OPTIONS.map((o) => o.id)).toEqual([
      'all',
      'cosmetics',
      'electronics',
      'fashion',
      'food',
      'events',
      'interiors',
    ]);
  });

  it('returns every scene for All', () => {
    expect(filterScenes('all')).toHaveLength(20);
  });

  it('returns only the selected category', () => {
    for (const category of ['cosmetics', 'electronics', 'fashion', 'food'] as const) {
      const scenes = filterScenes(category);
      expect(scenes).toHaveLength(3);
      expect(scenes.every((s) => s.category === category)).toBe(true);
    }
    for (const category of ['events', 'interiors'] as const) {
      const scenes = filterScenes(category);
      expect(scenes).toHaveLength(4);
      expect(scenes.every((s) => s.category === category)).toBe(true);
    }
  });
});

describe('scene lookup and asset state', () => {
  it('resolves a scene by id and tolerates unknown ids', () => {
    expect(sceneById('free-food-fresh')?.name).toBe('Fresh Minimal Studio');
    expect(sceneById('free-events-ramadan-nights')?.name).toBe('Ramadan Nights');
    expect(sceneById('does-not-exist')).toBeUndefined();
    expect(sceneById(null)).toBeUndefined();
    expect(sceneById(undefined)).toBeUndefined();
  });

  it('defaults to the first free scene', () => {
    expect(defaultScene().id).toBe(FREE_SCENES[0].id);
  });

  it('marks a scene unavailable when its background failed to load', () => {
    const scene = FREE_SCENES[0];
    expect(sceneCardState(scene)).toBe('free');
    expect(sceneCardState(scene, new Set([scene.background]))).toBe('unavailable');
    // A failed thumbnail alone must not disable a usable scene.
    expect(sceneCardState(scene, new Set([scene.thumbnail]))).toBe('free');
  });

  it('keeps every scene selectable', () => {
    expect(FREE_SCENES.every((scene) => sceneCardState(scene) === 'free')).toBe(true);
  });
});
