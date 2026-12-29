// Lazy, bounded cache for scene backgrounds.
//
// Thumbnails are plain <img> elements (the browser fetches them only when the
// card scrolls into view). Full backgrounds are decoded on demand and kept in a
// small LRU so flicking between scenes does not re-download them, while the
// Free Pack's fifteen 1600 px WebPs never all sit in memory at once.

export type SceneBackgroundImage = ImageBitmap | HTMLImageElement;

/** Decoded backgrounds kept in memory. */
export const SCENE_ASSET_CACHE_SIZE = 4;

export function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${url}`));
    img.src = url;
  });
}

async function decode(url: string): Promise<SceneBackgroundImage> {
  if (typeof createImageBitmap === 'function' && typeof fetch === 'function') {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
    return createImageBitmap(await response.blob());
  }
  return loadImageElement(url);
}

export class SceneAssetCache {
  private entries = new Map<string, SceneBackgroundImage>();
  private inflight = new Map<string, Promise<SceneBackgroundImage | null>>();
  private failedAssets = new Set<string>();

  constructor(private readonly maxEntries: number = SCENE_ASSET_CACHE_SIZE) {}

  /** Backgrounds that failed to load, so the gallery can mark those cards. */
  get failed(): ReadonlySet<string> {
    return this.failedAssets;
  }

  /** Cached background without awaiting; used by the synchronous drag path. */
  peek(url: string): SceneBackgroundImage | null {
    const cached = this.entries.get(url);
    if (!cached) return null;
    this.entries.delete(url);
    this.entries.set(url, cached);
    return cached;
  }

  /** Cached background, or null when it could not be loaded. */
  async get(url: string): Promise<SceneBackgroundImage | null> {
    const cached = this.entries.get(url);
    if (cached) {
      this.entries.delete(url);
      this.entries.set(url, cached);
      return cached;
    }
    const pending = this.inflight.get(url);
    if (pending) return pending;
    const promise = this.load(url).finally(() => this.inflight.delete(url));
    this.inflight.set(url, promise);
    return promise;
  }

  private async load(url: string): Promise<SceneBackgroundImage | null> {
    try {
      const image = await decode(url);
      this.entries.set(url, image);
      this.evict();
      this.failedAssets.delete(url);
      return image;
    } catch {
      this.failedAssets.add(url);
      return null;
    }
  }

  private evict(): void {
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest === undefined) return;
      const image = this.entries.get(oldest);
      this.entries.delete(oldest);
      if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) image.close();
    }
  }

  clear(): void {
    for (const image of this.entries.values()) {
      if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) image.close();
    }
    this.entries.clear();
  }

  /** Drops cached/failed state so the next render retries every asset. */
  reset(): void {
    this.clear();
    this.inflight.clear();
    this.failedAssets.clear();
  }
}
