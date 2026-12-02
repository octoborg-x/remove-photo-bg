import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  FREE_SCENES,
  FREE_PACK_SCENE_COUNT,
  PREMIUM_PACKS,
  PREMIUM_SCENES,
  SCENE_CATEGORY_OPTIONS,
  SCENE_CATEGORY_LABELS,
  defaultScene,
  filterScenes,
  freeSceneAssetPaths,
  premiumBadgeLabel,
  premiumSceneAssetPaths,
  sceneById,
  sceneCardState,
  sceneCountByCategory,
  type Scene,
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
];

describe('free scene catalog', () => {
  it('registers exactly the 12 Free Pack scenes', () => {
    expect(FREE_PACK_SCENE_COUNT).toBe(12);
    expect(FREE_SCENES).toHaveLength(12);
    expect(FREE_SCENES.map((s) => s.id)).toEqual(REQUIRED_FREE_IDS);
  });

  it('uses unique ids', () => {
    const ids = FREE_SCENES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has three scenes in each of the four categories', () => {
    expect(sceneCountByCategory()).toEqual({ cosmetics: 3, electronics: 3, fashion: 3, food: 3 });
    for (const scene of FREE_SCENES) {
      expect(SCENE_CATEGORY_LABELS[scene.category]).toBeTruthy();
      expect(scene.pack).toBe('free');
    }
  });

  it('resolves assets under /scenes/free and /scenes/thumbnails', () => {
    for (const scene of FREE_SCENES) {
      expect(scene.background).toBe(`/scenes/free/${scene.id}.webp`);
      expect(scene.thumbnail).toBe(`/scenes/thumbnails/${scene.id}.webp`);
    }
    const paths = freeSceneAssetPaths();
    expect(paths).toHaveLength(24);
    expect(new Set(paths).size).toBe(24);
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

describe('category filtering', () => {
  it('offers All plus the four product categories', () => {
    expect(SCENE_CATEGORY_OPTIONS.map((o) => o.id)).toEqual([
      'all',
      'cosmetics',
      'electronics',
      'fashion',
      'food',
    ]);
  });

  it('returns every scene for All', () => {
    expect(filterScenes('all')).toHaveLength(12);
  });

  it('returns only the selected category', () => {
    for (const category of ['cosmetics', 'electronics', 'fashion', 'food'] as const) {
      const scenes = filterScenes(category);
      expect(scenes).toHaveLength(3);
      expect(scenes.every((s) => s.category === category)).toBe(true);
    }
  });
});

describe('scene lookup and asset state', () => {
  it('resolves a scene by id and tolerates unknown ids', () => {
    expect(sceneById('free-food-fresh')?.name).toBe('Fresh Minimal Studio');
    expect(sceneById('does-not-exist')).toBeUndefined();
    expect(sceneById(null)).toBeUndefined();
    expect(sceneById(undefined)).toBeUndefined();
  });

  it('defaults to the first free scene', () => {
    expect(defaultScene().id).toBe(FREE_SCENES[0].id);
  });

  it('marks a free scene unavailable when its background failed to load', () => {
    const scene = FREE_SCENES[0];
    expect(sceneCardState(scene)).toBe('free');
    expect(sceneCardState(scene, new Set([scene.background]))).toBe('unavailable');
    // A failed thumbnail alone must not disable a usable scene.
    expect(sceneCardState(scene, new Set([scene.thumbnail]))).toBe('free');
  });

  it('never reports a premium scene as selectable', () => {
    const premium: Scene = { ...FREE_SCENES[0], pack: 'luxury' };
    expect(sceneCardState(premium)).toBe('locked');
  });
});

describe('premium collections', () => {
  it('lists the five locked collections with badges and copy', () => {
    expect(PREMIUM_PACKS.map((p) => p.name)).toEqual([
      'Luxury Collection',
      'Seasonal Collection',
      'Moroccan Collection',
      'Professional Studio Collection',
      'Lifestyle Collection',
    ]);
    expect(PREMIUM_PACKS.map((p) => p.badge)).toEqual(['PRO', 'SOON', 'SOON', 'PRO', 'PRO']);
    for (const pack of PREMIUM_PACKS) {
      expect(pack.description.length).toBeGreaterThan(20);
      expect(pack.accent).toHaveLength(2);
      expect(premiumBadgeLabel(pack)).toBe(pack.badge);
    }
  });

  it('describes the collections with the product copy', () => {
    const byId = new Map(PREMIUM_PACKS.map((p) => [p.id, p]));
    expect(byId.get('luxury')?.description).toBe(
      'Premium environments for high-end product photography.',
    );
    expect(byId.get('seasonal')?.description).toBe(
      'Backgrounds for seasonal campaigns and special occasions.',
    );
    expect(byId.get('moroccan')?.description).toBe(
      'Distinctive environments inspired by Moroccan materials and architecture.',
    );
    expect(byId.get('studio')?.description).toBe(
      'Advanced studio environments for consistent product catalogs.',
    );
    expect(byId.get('lifestyle')?.description).toBe(
      'Beautiful environments for everyday lifestyle products.',
    );
  });
});

describe('premium scene previews', () => {
  it('registers the eight concept backgrounds', () => {
    expect(PREMIUM_SCENES.map((s) => s.id)).toEqual([
      'premium-luxury-editorial',
      'premium-seasonal-botanical',
      'premium-moroccan-riad',
      'premium-professional-studio',
      'premium-lifestyle-home',
      'premium-ramadan-nights',
      'premium-eid-celebration',
      'premium-national-celebration',
    ]);
    expect(new Set(PREMIUM_SCENES.map((s) => s.id)).size).toBe(PREMIUM_SCENES.length);
  });

  it('keeps every concept coming-soon and outside the free catalog', () => {
    const freeIds = new Set(FREE_SCENES.map((s) => s.id));
    const premiumPackIds = new Set(PREMIUM_PACKS.map((p) => p.id));
    for (const scene of PREMIUM_SCENES) {
      expect(scene.status).toBe('coming-soon');
      expect(scene.pack).not.toBe('free');
      expect(premiumPackIds.has(scene.pack)).toBe(true);
      expect(freeIds.has(scene.id)).toBe(false);
    }
  });

  it('groups Ramadan, Eid and national celebrations under Seasonal', () => {
    const seasonal = PREMIUM_SCENES.filter((s) => s.occasion !== null);
    expect(seasonal.map((s) => s.occasion)).toEqual(['Ramadan', 'Eid', 'National celebrations']);
    expect(seasonal.every((s) => s.pack === 'seasonal')).toBe(true);
  });

  it('resolves the committed background and thumbnail files', () => {
    const paths = premiumSceneAssetPaths();
    expect(paths).toHaveLength(16);
    expect(new Set(paths).size).toBe(16);
    for (const path of paths) {
      expect(path.startsWith('/scenes/')).toBe(true);
      const onDisk = resolve(ROOT, 'public', path.replace(/^\//, ''));
      expect(existsSync(onDisk), `${path} is missing`).toBe(true);
    }
  });
});
