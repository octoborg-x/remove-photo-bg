// Registers the asset service worker that persists the model and WASM runtime
// across page loads (see public/sw.js). The worker must be registered — and the
// page must be under its control — before the inference worker starts, or the
// inference worker's own fetches miss the cache and re-download everything.

const READY_TIMEOUT_MS = 5000;

/**
 * Origin that serves the heavy binaries (model + WASM), or '' when this origin
 * serves them itself. Configured at build time with `VITE_ASSET_BASE` so the
 * static site can stay small while the ~230 MB of artifacts live on R2.
 *
 * A trailing slash is kept so that relative paths resolve against the base as a
 * directory (a slash-less base makes `new URL()` treat the last path segment as
 * a file). When VITE_ASSET_BASE is empty the result must stay '' — never '/',
 * which would be truthy and make the service worker treat same-origin
 * model/WASM requests as remote.
 */
export const ASSET_BASE: string = (() => {
  const base = (import.meta.env.VITE_ASSET_BASE ?? '').trim();
  if (!base) return '';
  return base.replace(/\/+$/, '') + '/';
})();

/** Full URL for a persistent asset path (e.g. 'models/model_512.onnx'). */
export function assetUrl(path: string): string {
  const clean = path.replace(/^\/+/, '');
  return ASSET_BASE ? `${ASSET_BASE}${clean}` : `/${clean}`;
}

export type AssetCacheStatus = 'controlling' | 'unsupported' | 'timeout' | 'failed';

/**
 * Registers the asset service worker and resolves once the page is controlled
 * by it (or once it is clear that control will not happen in time). Never
 * rejects: a cache miss is a performance problem, not a correctness one, so the
 * app must still start.
 */
export async function ensureAssetCache(onLog?: (msg: string) => void): Promise<AssetCacheStatus> {
  if (!('serviceWorker' in navigator)) {
    onLog?.('Service worker unavailable; model will be re-downloaded on each visit.');
    return 'unsupported';
  }

  // A first-ever registration activates but does not control the current page
  // until the next navigation; `clients.claim()` in the worker's activate handler
  // closes that gap. If that does not arrive in time, load without the cache
  // rather than blocking startup. Registration itself is inside the timeout too:
  // a stalled `/sw.js` fetch would otherwise hang the app before it ever starts
  // the inference worker (the page would sit at "Starting…" forever).
  let registerError: unknown = null;
  const claimed = (async () => {
    const swUrl = ASSET_BASE ? `/sw.js?base=${encodeURIComponent(ASSET_BASE)}` : '/sw.js';
    try {
      await navigator.serviceWorker.register(swUrl, { scope: '/' });
    } catch (err) {
      registerError = err;
      return;
    }
    if (navigator.serviceWorker.controller) return;
    await new Promise<void>((resolve) => {
      const onChange = () => {
        if (navigator.serviceWorker.controller) {
          navigator.serviceWorker.removeEventListener('controllerchange', onChange);
          resolve();
        }
      };
      navigator.serviceWorker.addEventListener('controllerchange', onChange);
    });
  })();

  const ready = await Promise.race([
    claimed.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), READY_TIMEOUT_MS)),
  ]);

  if (registerError) {
    onLog?.(
      `Asset cache registration failed: ${registerError instanceof Error ? registerError.message : String(registerError)}`,
    );
    return 'failed';
  }
  if (!ready) {
    onLog?.('Asset cache is still starting; this first load may not be cached.');
    return 'timeout';
  }
  return 'controlling';
}

/** Subscribes to the service worker's cache status messages. Returns an unsubscribe function. */
export function onAssetCacheMessage(
  handler: (msg: { kind: 'asset-cache-hit' | 'asset-cached'; url: string }) => void,
): () => void {
  if (!('serviceWorker' in navigator)) return () => {};
  const listener = (event: MessageEvent) => {
    const data = event.data as { kind?: string; url?: string };
    if (data?.kind === 'asset-cache-hit' || data?.kind === 'asset-cached') {
      handler(data as { kind: 'asset-cache-hit' | 'asset-cached'; url: string });
    }
  };
  navigator.serviceWorker.addEventListener('message', listener);
  return () => navigator.serviceWorker.removeEventListener('message', listener);
}

/**
 * Reports whether the large artifacts are already persisted, so the UI can say
 * "first download" versus "loading from device". Returns the count of cached
 * model/WASM entries. Model buckets (per-model, see sw.js) are counted too, so
 * a visit that cached a different model still reports the real on-device state.
 */
export async function cachedAssetCount(): Promise<number> {
  if (!('caches' in window)) return 0;
  const names = await caches.keys();
  let count = 0;
  for (const name of names) {
    if (!name.startsWith('remove-bg-assets-') && !name.startsWith('remove-bg-model-')) continue;
    const cache = await caches.open(name);
    count += (await cache.keys()).length;
  }
  return count;
}

/**
 * Whether a specific artifact is already on this device, so the metered-link
 * preflight can skip its "download over mobile data?" prompt when there is
 * nothing to download. The service worker stores the model under the request URL
 * it intercepted (the same-origin manifest URL), across the shared asset bucket
 * and the per-model buckets, so every bucket is searched. `ignoreVary` is
 * required for the same reason as in the service worker: the dev server sends
 * `Vary: Origin`, and the URL is the only real cache key.
 */
export async function isUrlCached(url: string, sha256?: string | null): Promise<boolean> {
  // `typeof` keeps this safe in a non-browser (unit-test) context, where the
  // Cache API and `location` do not exist.
  if (typeof caches === 'undefined' || typeof location === 'undefined') return false;
  const absolute = new URL(url, location.href).toString();
  const sha = sha256?.trim().toLowerCase() || null;
  const names = await caches.keys();
  for (const name of names) {
    if (!name.startsWith('remove-bg-assets-') && !name.startsWith('remove-bg-model-')) continue;
    // Per-model buckets carry the revision suffix. The shared asset bucket has
    // no revision tag, so it cannot prove that a model is the selected one.
    if (sha && name.startsWith('remove-bg-model-') && !name.endsWith(`-${sha.slice(0, 8)}`)) {
      continue;
    }
    if (sha && name.startsWith('remove-bg-assets-')) continue;
    const cache = await caches.open(name);
    const hit = await cache.match(absolute, { ignoreVary: true });
    if (hit) return true;
  }
  return isModelStoredInIndexedDb(absolute, sha);
}

const MODEL_CACHE_DB = 'remove-bg-model-cache';

/**
 * Whether the inference worker already assembled the full model in its
 * IndexedDB store (the resumable download's completion record). This keeps the
 * metered preflight from asking about a download that is already on the device
 * even when the service-worker cache was evicted or never populated.
 *
 * `indexedDB.databases()` is checked first: opening a missing database would
 * create an empty one, and the worker's `onupgradeneeded` would then never run
 * to create the object stores.
 */
async function isModelStoredInIndexedDb(url: string, sha256: string | null): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return false;
  try {
    if (typeof indexedDB.databases !== 'function') return false;
    const databases = await indexedDB.databases();
    if (!databases.some((db) => db.name === MODEL_CACHE_DB)) return false;
    const db = await new Promise<IDBDatabase | null>((resolve) => {
      const request = indexedDB.open(MODEL_CACHE_DB);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
    if (!db) return false;
    try {
      if (!db.objectStoreNames.contains('models')) return false;
      // The worker keys records by the manifest URL plus its sha256
      // (`/models/x.onnx#<sha>`), while this function receives the absolute
      // request URL. Match either form (and the old URL-only records) by reading
      // keys only: reading the value would pull the whole 58 MB model into the
      // main thread just to answer a boolean.
      const pathname = new URL(url).pathname;
      const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
        const tx = db.transaction('models', 'readonly');
        const getAllKeys = tx.objectStore('models').getAllKeys();
        getAllKeys.onsuccess = () => resolve(getAllKeys.result);
        getAllKeys.onerror = () => reject(getAllKeys.error);
      });
      return keys.some((key) => {
        if (typeof key !== 'string') return false;
        const [base, revision] = key.split('#');
        if (base !== url && base !== pathname) return false;
        return !sha256 || revision === sha256;
      });
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}
