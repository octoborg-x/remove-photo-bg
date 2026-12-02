// Smart Scenes catalog: typed metadata for the static product-background
// environments. This module is pure data + selectors, so the editor, the
// compositor and the tests all read one source of truth and a new scene pack is
// added here without touching the UI or the rendering code.

export type SceneCategory = 'cosmetics' | 'electronics' | 'fashion' | 'food';

export type SceneCategoryFilter = 'all' | SceneCategory;

/** A free scene belongs to the free pack; the other ids are locked collections. */
export type ScenePackId = 'free' | 'luxury' | 'seasonal' | 'moroccan' | 'studio' | 'lifestyle';

export type PremiumBadge = 'PRO' | 'SOON';

/**
 * Where the product sits in the scene, in normalised scene coordinates.
 * `x`/`y` are the centre of the product box; `maxWidth`/`maxHeight` bound the
 * box as a fraction of the scene. Keeping this in metadata (never in a
 * component) lets each environment frame its own surface.
 */
export interface ScenePlacement {
  x: number;
  y: number;
  maxWidth: number;
  maxHeight: number;
}

/** Shadow defaults tuned per environment. Pixel values are at a 600 px product. */
export interface SceneShadow {
  enabled: boolean;
  blur: number;
  offsetX: number;
  offsetY: number;
  opacity: number;
}

export interface Scene {
  id: string;
  name: string;
  category: SceneCategory;
  pack: ScenePackId;
  /** Small WebP shown in the gallery. */
  thumbnail: string;
  /** Full-resolution WebP composited behind the product. */
  background: string;
  placement: ScenePlacement;
  shadow: SceneShadow;
}

/** A locked collection shown in the selector; it has no downloadable assets. */
export interface ScenePack {
  id: ScenePackId;
  name: string;
  badge: PremiumBadge;
  description: string;
  /** Representative placeholder gradient (never a fake photograph). */
  accent: readonly [string, string];
}

export interface SceneCategoryOption {
  id: SceneCategoryFilter;
  label: string;
}

export const SCENE_ASSET_ROOT = '/scenes';
export const SCENE_THUMBNAIL_ROOT = `${SCENE_ASSET_ROOT}/thumbnails`;
export const SCENE_FREE_ROOT = `${SCENE_ASSET_ROOT}/free`;
export const SCENE_PREMIUM_ROOT = `${SCENE_ASSET_ROOT}/premium`;

export const SCENE_CATEGORY_OPTIONS: readonly SceneCategoryOption[] = [
  { id: 'all', label: 'All' },
  { id: 'cosmetics', label: 'Cosmetics' },
  { id: 'electronics', label: 'Electronics' },
  { id: 'fashion', label: 'Fashion' },
  { id: 'food', label: 'Food' },
];

export const SCENE_CATEGORY_LABELS: Readonly<Record<SceneCategory, string>> = {
  cosmetics: 'Cosmetics & Skincare',
  electronics: 'Electronics & Technology',
  fashion: 'Fashion & Footwear',
  food: 'Food & Lifestyle',
};

function freeScene(
  id: string,
  name: string,
  category: SceneCategory,
  placement: ScenePlacement,
  shadow: Partial<SceneShadow> = {},
): Scene {
  return {
    id,
    name,
    category,
    pack: 'free',
    thumbnail: `${SCENE_THUMBNAIL_ROOT}/${id}.webp`,
    background: `${SCENE_FREE_ROOT}/${id}.webp`,
    placement,
    shadow: {
      enabled: true,
      blur: 18,
      offsetX: 0,
      offsetY: 12,
      opacity: 0.25,
      ...shadow,
    },
  };
}

/**
 * The 12 Free Pack environments. Placement values were tuned against the
 * supplied backgrounds so the product rests on each scene's surface.
 */
export const FREE_SCENES: readonly Scene[] = [
  freeScene('free-cosmetics-beige-stone', 'Beige Stone Studio', 'cosmetics', {
    x: 0.42,
    y: 0.5,
    maxWidth: 0.38,
    maxHeight: 0.5,
  }, { opacity: 0.2, blur: 16 }),
  freeScene('free-cosmetics-botanical', 'Botanical Natural Studio', 'cosmetics', {
    x: 0.4,
    y: 0.52,
    maxWidth: 0.4,
    maxHeight: 0.5,
  }, { opacity: 0.18, blur: 16 }),
  freeScene('free-cosmetics-marble', 'Clean Marble Bathroom', 'cosmetics', {
    x: 0.5,
    y: 0.52,
    maxWidth: 0.36,
    maxHeight: 0.52,
  }, { opacity: 0.16, blur: 18 }),
  freeScene('free-electronics-desk', 'Minimal Tech Desk', 'electronics', {
    x: 0.48,
    y: 0.48,
    maxWidth: 0.46,
    maxHeight: 0.46,
  }, { opacity: 0.22, blur: 18 }),
  freeScene('free-electronics-dark', 'Dark Premium Studio', 'electronics', {
    x: 0.5,
    y: 0.56,
    maxWidth: 0.48,
    maxHeight: 0.54,
  }, { opacity: 0.5, blur: 24, offsetY: 14 }),
  freeScene('free-electronics-concrete', 'Concrete Industrial Studio', 'electronics', {
    x: 0.5,
    y: 0.58,
    maxWidth: 0.46,
    maxHeight: 0.56,
  }, { opacity: 0.4, blur: 22 }),
  freeScene('free-fashion-urban', 'Urban Concrete', 'fashion', {
    x: 0.5,
    y: 0.58,
    maxWidth: 0.46,
    maxHeight: 0.58,
  }, { opacity: 0.3, blur: 20 }),
  freeScene('free-fashion-pedestal', 'Luxury Neutral Pedestal', 'fashion', {
    x: 0.5,
    y: 0.55,
    maxWidth: 0.42,
    maxHeight: 0.54,
  }, { opacity: 0.2, blur: 18 }),
  freeScene('free-fashion-wood', 'Warm Wooden Interior', 'fashion', {
    x: 0.5,
    y: 0.54,
    maxWidth: 0.48,
    maxHeight: 0.5,
  }, { opacity: 0.28, blur: 20 }),
  freeScene('free-food-kitchen', 'Rustic Kitchen', 'food', {
    x: 0.46,
    y: 0.52,
    maxWidth: 0.42,
    maxHeight: 0.5,
  }, { opacity: 0.26, blur: 18 }),
  freeScene('free-food-fresh', 'Fresh Minimal Studio', 'food', {
    x: 0.5,
    y: 0.55,
    maxWidth: 0.44,
    maxHeight: 0.54,
  }, { opacity: 0.18, blur: 18 }),
  freeScene('free-food-premium', 'Premium Dark Restaurant', 'food', {
    x: 0.5,
    y: 0.56,
    maxWidth: 0.4,
    maxHeight: 0.5,
  }, { opacity: 0.55, blur: 26, offsetY: 14 }),
];

/**
 * Locked collections. They are informational: the cards show a placeholder
 * gradient, a badge and the description, and can never be selected.
 */
export const PREMIUM_PACKS: readonly ScenePack[] = [
  {
    id: 'luxury',
    name: 'Luxury Collection',
    badge: 'PRO',
    description: 'Premium environments for high-end product photography.',
    accent: ['#1c1917', '#78716c'],
  },
  {
    id: 'seasonal',
    name: 'Seasonal Collection',
    badge: 'SOON',
    description: 'Backgrounds for seasonal campaigns and special occasions.',
    accent: ['#7c2d12', '#f59e0b'],
  },
  {
    id: 'moroccan',
    name: 'Moroccan Collection',
    badge: 'SOON',
    description: 'Distinctive environments inspired by Moroccan materials and architecture.',
    accent: ['#9a3412', '#0f766e'],
  },
  {
    id: 'studio',
    name: 'Professional Studio Collection',
    badge: 'PRO',
    description: 'Advanced studio environments for consistent product catalogs.',
    accent: ['#1e293b', '#94a3b8'],
  },
  {
    id: 'lifestyle',
    name: 'Lifestyle Collection',
    badge: 'PRO',
    description: 'Beautiful environments for everyday lifestyle products.',
    accent: ['#365314', '#a3e635'],
  },
];

/**
 * Premium artwork that is prepared but not selectable yet. These entries give
 * the landing preview and future scene wiring one source of truth; they are
 * deliberately kept out of `FREE_SCENES` and every entry stays `coming-soon`
 * until entitlement, selection and export work end-to-end.
 */
export type PremiumSceneStatus = 'coming-soon';

export interface PremiumScenePreview {
  id: string;
  pack: ScenePackId;
  name: string;
  occasion: string | null;
  /** Small WebP used by the landing preview. */
  thumbnail: string;
  /** Full concept background. */
  background: string;
  status: PremiumSceneStatus;
}

function premiumScene(
  id: string,
  pack: ScenePackId,
  name: string,
  file: string,
  occasion: string | null = null,
): PremiumScenePreview {
  return {
    id: `premium-${id}`,
    pack,
    name,
    occasion,
    thumbnail: `${SCENE_THUMBNAIL_ROOT}/premium-${id}.webp`,
    background: `${SCENE_PREMIUM_ROOT}/${file}.webp`,
    status: 'coming-soon',
  };
}

export const PREMIUM_SCENES: readonly PremiumScenePreview[] = [
  premiumScene('luxury-editorial', 'luxury', 'Luxury Editorial', 'luxury-editorial'),
  premiumScene('seasonal-botanical', 'seasonal', 'Seasonal Botanical', 'seasonal-botanical'),
  premiumScene('moroccan-riad', 'moroccan', 'Moroccan Riad', 'moroccan-riad'),
  premiumScene('professional-studio', 'studio', 'Professional Studio', 'professional-studio'),
  premiumScene('lifestyle-home', 'lifestyle', 'Lifestyle Home', 'lifestyle-home'),
  premiumScene('ramadan-nights', 'seasonal', 'Ramadan Nights', 'ramadan-nights', 'Ramadan'),
  premiumScene('eid-celebration', 'seasonal', 'Eid Celebration', 'eid-celebration', 'Eid'),
  premiumScene(
    'national-celebration',
    'seasonal',
    'National Celebration',
    'national-celebration',
    'National celebrations',
  ),
];

export const FREE_PACK_SCENE_COUNT = FREE_SCENES.length;


/** Scenes in the chosen category, or all of them for 'all'. */
export function filterScenes(filter: SceneCategoryFilter): readonly Scene[] {
  if (filter === 'all') return FREE_SCENES;
  return FREE_SCENES.filter((scene) => scene.category === filter);
}

export function sceneById(id: string | null | undefined): Scene | undefined {
  if (!id) return undefined;
  return FREE_SCENES.find((scene) => scene.id === id);
}

export function defaultScene(): Scene {
  return FREE_SCENES[0];
}

export function sceneCountByCategory(): Record<SceneCategory, number> {
  const counts: Record<SceneCategory, number> = { cosmetics: 0, electronics: 0, fashion: 0, food: 0 };
  for (const scene of FREE_SCENES) counts[scene.category] += 1;
  return counts;
}

/** Every asset the Free Pack references, for preflight and tests. */
export function freeSceneAssetPaths(): string[] {
  return FREE_SCENES.flatMap((scene) => [scene.thumbnail, scene.background]);
}

/** Every asset the premium preview references, for preflight and tests. */
export function premiumSceneAssetPaths(): string[] {
  return PREMIUM_SCENES.flatMap((scene) => [scene.thumbnail, scene.background]);
}

export type SceneCardState = 'free' | 'unavailable' | 'locked';

/**
 * The card's state. A scene whose background failed to load is marked
 * unavailable rather than silently composited over a blank surface.
 */
export function sceneCardState(
  scene: Scene,
  failedAssets: ReadonlySet<string> = new Set<string>(),
): SceneCardState {
  if (scene.pack !== 'free') return 'locked';
  return failedAssets.has(scene.background) ? 'unavailable' : 'free';
}

/** Locked packs are rendered with this copy next to the badge. */
export function premiumBadgeLabel(pack: ScenePack): string {
  return pack.badge === 'PRO' ? 'PRO' : 'SOON';
}
