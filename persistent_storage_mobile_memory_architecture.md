# OpenHands (`oh`) Spec: Persistent Browser Storage & Mobile Memory Architecture (`remove-photo-bg`)

> **Target Repository:** `octoborg-x/remove-photo-bg`
> **Goal:** Eliminate data loss on mobile tab reload/eviction and prevent `256 MB` mobile RAM OOM crashes by persisting all user images, raw inference masks, ONNX models, ORT WASM loaders, and built Vite assets across the exact right browser storage primitives (`IndexedDB`, `Cache API`, `Service Worker`, and `localStorage`).

---

## 1. Why Mobile Reloads Happen & Why `localStorage` Cannot Store Images/Models

On mobile browsers (iOS Safari / Android Chrome), switching apps or backgrounding a tab when heap + WASM + canvas allocations approach **~256 MB** causes the OS to kill the renderer process (`jetsam` / low-memory killer). When the user returns, the page reloads cold and loses all work.

### Storage Tier Mapping (The Right Tool for Each Artifact)

| Artifact Type | Size | Storage Primitive | Why This Storage? | RAM Impact |
| :--- | :--- | :--- | :--- | :--- |
| **Built App Shell** (`index.html`, `/assets/*.js`, `/assets/*.css`, legal `.md`) | ~0.5–2 MB | **Cache API** (`sw.js` precache / runtime) | Instant offline/reload shell boot; versioned via build manifest. | Negligible |
| **ORT WASM & Loaders** (`/wasm/*.wasm`, `/wasm/*.mjs`, `/inference-worker.js`) | ~14–22 MB | **Cache API** (`remove-bg-assets-v*`) | Classic worker `importScripts('/wasm/ort.wasm.min.js')` & `fetch()` intercept transparently via Service Worker. | Streamed directly to WebAssembly compiler |
| **ONNX Models** (`model_512_int8_fp16.onnx`, etc.) | 68.5–193.5 MB | **Cache API** + `navigator.storage.persist()` | `Cache.put()` streams `Response` straight to disk without duplicating an `ArrayBuffer` on the JS heap. | Avoids 2× heap spike during download |
| **User Source Images** (original upload) | 0.5–8 MB each | **IndexedDB** (`Blob` store, `createImageBitmap` resized) | `localStorage` is capped at **5 MB** total, synchronous (blocks UI), and UTF-16 strings double binary size (+33% base64). IndexedDB stores native binary `Blob`s up to 50–80% of free device disk. | Disk-backed; only 1 active `ImageBitmap` in RAM at a time |
| **Inference Outputs** (512×512 alpha mask) | **262 KB** (`512×512` `Uint8Array`) | **IndexedDB** (`ArrayBuffer` / `Uint8Array`) | **CRITICAL:** Storing a `512×512` raw 1-channel alpha mask takes **256 KB** instead of a 4–16 MB full-res RGBA PNG! Changing `maskThreshold` or `maskFeather` on reload recomposites instantly in <15 ms without re-running ONNX inference. | Saves ~15–40 MB RAM per workspace item |
| **UI State & Active Session Pointer** | < 4 KB | **`localStorage`** | Synchronous read before first paint (`activeProjectId`, `model`, `provider`, `format`, `maskThreshold`, `maskFeather`). | ~0 KB |

---

## 2. Mobile RAM Budget (< 256 MB Guardrails)

To keep peak mobile memory safely below 256 MB while supporting 20+ persisted user projects in IndexedDB:

1. **Single Active Canvas Rule:** Only the currently selected `projectId` has an active decoded `ImageBitmap` or `<canvas>` in RAM. Switching projects or reloading releases previous bitmaps (`bitmap.close()` + `URL.revokeObjectURL()`).
2. **Pre-Inference Downscale on Mobile:** Before storing or running inference on a 12 MP (`4000×3000`, ~48 MB raw RGBA) mobile camera photo, downscale dimensions exceeding `2048px` on the longest edge via `createImageBitmap(file, { resizeWidth, resizeQuality: 'high' })` and encode to a `0.92` WebP/JPEG `Blob` (~400 KB) for IndexedDB storage.
3. **Store Raw 512×512 Mask (`262,144 bytes`), Not Full-Res Cutout PNG:**
   - Inference outputs a `512×512` `Float32Array` → quantize to `Uint8Array(262144)` (`0..255`).
   - Save `maskBytes: ArrayBuffer` (`256 KB`) + `maskWidth: 512`, `maskHeight: 512` in IndexedDB.
   - On page reload, fetch `sourceBlob` + `maskBytes` from IndexedDB and run the fast 2D canvas composite + threshold/feather pass (<15 ms). Zero ONNX model load required just to view or export a previous result!
4. **Release ONNX Session When Idle on Mobile:** On devices with `navigator.deviceMemory <= 4` (or mobile UAs), dispose the `InferenceSession` (`await session.release()`) after 30 seconds of inactivity so the ~150 MB WASM heap is reclaimed by the browser, while the `.onnx` weights remain warm in the Cache API (`~1s` reload if the user processes another photo).

---

## 3. Storage Quota & Eviction Protection (`src/storage/quota.ts`)

Create `src/storage/quota.ts` to request durable storage (`navigator.storage.persist()`) and enforce an LRU (Least Recently Used) cap so IndexedDB grows gracefully without hitting browser quota limits:

```ts
// src/storage/quota.ts
export interface StorageHealth {
  persisted: boolean;
  usageBytes: number;
  quotaBytes: number;
  percentUsed: number;
}

export async function ensurePersistentStorage(): Promise<StorageHealth> {
  let persisted = false;
  if (navigator.storage?.persist) {
    try {
      persisted = await navigator.storage.persist();
    } catch {
      persisted = false;
    }
  }

  if (navigator.storage?.estimate) {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    const percentUsed = quota > 0 ? Math.round((usage / quota) * 1000) / 10 : 0;
    return { persisted, usageBytes: usage, quotaBytes: quota, percentUsed };
  }

  return { persisted, usageBytes: 0, quotaBytes: 0, percentUsed: 0 };
}
```

---

## 4. IndexedDB Workspace & Inference Store (`src/storage/workspace-db.ts`)

Create a zero-dependency, strongly-typed IndexedDB wrapper (`remove-bg-workspace`, version `1`) with two object stores:
- `projects`: Metadata + lightweight thumbnails (`~25 KB` WebP) for instant filmstrip/history rendering on boot without loading full images.
- `artifacts`: Heavy binary payloads (`sourceBlob`, `maskBuffer` `Uint8Array(512*512)`), loaded **one at a time** only when a project is active.

```ts
// src/storage/workspace-db.ts
const DB_NAME = 'remove-bg-workspace';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_ARTIFACTS = 'artifacts';
const MAX_STORED_PROJECTS = 30; // ~30 projects * ~700 KB = ~21 MB total disk

export interface ProjectRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  width: number;
  height: number;
  modelId: string;
  provider: 'wasm' | 'webgpu';
  inferenceMs: number;
  maskThreshold: number;
  maskFeather: number;
  thumbnailBlob: Blob; // ~160px WebP preview (< 20 KB)
}

export interface ProjectArtifacts {
  id: string;
  sourceBlob: Blob;          // Original (or 2048px-capped) source image
  maskBuffer: ArrayBuffer;   // Raw 512x512 Uint8Array alpha mask (262,144 bytes)
  maskWidth: number;
  maskHeight: number;
}

function openWorkspaceDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        const projects = db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
        projects.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_ARTIFACTS)) {
        db.createObjectStore(STORE_ARTIFACTS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveWorkspaceItem(
  meta: ProjectRecord,
  artifacts: ProjectArtifacts
): Promise<void> {
  const db = await openWorkspaceDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PROJECTS, STORE_ARTIFACTS], 'readwrite');
    tx.objectStore(STORE_PROJECTS).put(meta);
    tx.objectStore(STORE_ARTIFACTS).put(artifacts);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  await pruneOldProjects(db, MAX_STORED_PROJECTS);
  db.close();
}

export async function listProjects(): Promise<ProjectRecord[]> {
  const db = await openWorkspaceDB();
  const items = await new Promise<ProjectRecord[]>((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const idx = tx.objectStore(STORE_PROJECTS).index('updatedAt');
    const req = idx.getAll();
    req.onsuccess = () => resolve((req.result as ProjectRecord[]).reverse());
    req.onerror = () => reject(req.error);
  });
  db.close();
  return items;
}

export async function loadProjectArtifacts(id: string): Promise<ProjectArtifacts | null> {
  const db = await openWorkspaceDB();
  const item = await new Promise<ProjectArtifacts | null>((resolve, reject) => {
    const tx = db.transaction(STORE_ARTIFACTS, 'readonly');
    const req = tx.objectStore(STORE_ARTIFACTS).get(id);
    req.onsuccess = () => resolve((req.result as ProjectArtifacts) ?? null);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return item;
}

export async function updateProjectMaskSettings(
  id: string,
  maskThreshold: number,
  maskFeather: number
): Promise<void> {
  const db = await openWorkspaceDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    const store = tx.objectStore(STORE_PROJECTS);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const record = getReq.result as ProjectRecord | undefined;
      if (record) {
        record.maskThreshold = maskThreshold;
        record.maskFeather = maskFeather;
        record.updatedAt = Date.now();
        store.put(record);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function deleteProject(id: string): Promise<void> {
  const db = await openWorkspaceDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PROJECTS, STORE_ARTIFACTS], 'readwrite');
    tx.objectStore(STORE_PROJECTS).delete(id);
    tx.objectStore(STORE_ARTIFACTS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

async function pruneOldProjects(db: IDBDatabase, maxKeep: number): Promise<void> {
  const all = await new Promise<ProjectRecord[]>((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const req = tx.objectStore(STORE_PROJECTS).index('updatedAt').getAll();
    req.onsuccess = () => resolve(req.result as ProjectRecord[]);
    req.onerror = () => reject(req.error);
  });

  if (all.length <= maxKeep) return;
  const toDelete = all.slice(0, all.length - maxKeep);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PROJECTS, STORE_ARTIFACTS], 'readwrite');
    for (const item of toDelete) {
      tx.objectStore(STORE_PROJECTS).delete(item.id);
      tx.objectStore(STORE_ARTIFACTS).delete(item.id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
```

---

## 5. Persisting Built Files, ORT WASM, Worker & ONNX Models (`public/sw.js` + Vite Plugin)

Currently, `public/sw.js` caches `/models/*` and `/wasm/*`. Extend it to also precache **all built Vite assets** (`/`, `/index.html`, `/inference-worker.js`, `/assets/*.js`, `/assets/*.css`, and legal markdown docs) so the entire application shell, worker, WASM binaries, and AI models load locally from the device on reload—even offline.

### Step 5A: Generate Build Asset Manifest in `vite.config.ts`

Add a small Vite plugin in `vite.config.ts` that emits `dist/precache-manifest.json` containing every hashed JS/CSS bundle produced by Rollup:

```ts
// Add inside plugins: [...] in vite.config.ts
{
  name: 'emit-precache-manifest',
  apply: 'build',
  generateBundle(_, bundle) {
    const assets = Object.keys(bundle)
      .filter((file) => /\.(js|css|svg|woff2|md)$/.test(file))
      .map((file) => `/${file}`);
    this.emitFile({
      type: 'asset',
      fileName: 'precache-manifest.json',
      source: JSON.stringify(
        ['/', '/index.html', '/inference-worker.js', ...assets],
        null,
        2
      ),
    });
  },
}
```

### Step 5B: Upgrade `public/sw.js` (Two-Bucket Cache Strategy)

Separate **App Shell + Built Files + ORT WASM** (`remove-bg-shell-<BUILD_ID>`) from **Heavy ONNX Model Weights** (`remove-bg-models-v1`) so deploying a UI code update never forces mobile users to re-download the 68.5 MB `.onnx` model!

```js
// public/sw.js
const SHELL_CACHE = 'remove-bg-shell-v2';
const MODEL_CACHE = 'remove-bg-models-v1'; // Stable across UI deploys!

const CORE_RUNTIME_URLS = [
  '/',
  '/index.html',
  '/inference-worker.js',
  '/wasm/ort.wasm.min.js',
  '/wasm/ort-wasm-simd-threaded.wasm',
  '/wasm/ort-wasm-simd-threaded.mjs',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await cache.addAll(CORE_RUNTIME_URLS.map((u) => new Request(u, { cache: 'reload' })));

      // Also precache hashed Vite build outputs if present
      try {
        const res = await fetch('/precache-manifest.json', { cache: 'no-store' });
        if (res.ok) {
          const urls = await res.json();
          await Promise.allSettled(urls.map((u) => cache.add(u)));
        }
      } catch {
        // Dev mode has no precache-manifest.json
      }
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k !== SHELL_CACHE && k !== MODEL_CACHE)
          .map((k) => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const isModel = url.pathname.endsWith('.onnx');
  const isWasmOrBuilt =
    url.origin === self.location.origin &&
    (url.pathname.startsWith('/wasm/') ||
      url.pathname.startsWith('/assets/') ||
      url.pathname === '/inference-worker.js' ||
      url.pathname === '/' ||
      url.pathname === '/index.html');

  if (isModel) {
    event.respondWith(cacheFirst(request, MODEL_CACHE));
  } else if (isWasmOrBuilt) {
    event.respondWith(cacheFirst(request, SHELL_CACHE));
  }
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, { ignoreSearch: false });
  if (cached) return cached;

  const response = await fetch(request);
  // Only cache complete 200 OK responses (never partial 206 range responses)
  if (response.ok && response.status === 200) {
    cache.put(request, response.clone());
  }
  return response;
}
```

---

## 6. Worker & Main-Thread Lifecycle Wiring (`public/inference-worker.js` & `src/main.ts`)

### 6A: Return Raw `Uint8Array` Mask from `public/inference-worker.js`

In `public/inference-worker.js`, after computing the `512×512` alpha channel (`Uint8Array(262144)`), send a cloned buffer back to `src/main.ts` alongside the composited preview so `main.ts` can persist the `256 KB` mask in IndexedDB:

```js
// Inside public/inference-worker.js after post-processing the 512x512 mask:
const rawMaskCopy = new Uint8Array(alphaMask512); // 262,144 bytes
self.postMessage(
  {
    type: 'inference-result',
    jobId,
    maskBuffer: rawMaskCopy.buffer,
    maskWidth: 512,
    maskHeight: 512,
    inferenceMs,
  },
  [rawMaskCopy.buffer] // Zero-copy Transferable back to main thread
);
```

### 6B: Auto-Restore Active Workspace on Page Reload (`src/main.ts`)

Wire startup in `src/main.ts` so a reloaded mobile tab restores the user's exact image, mask, and slider settings in **< 50 ms** without downloading or re-running the neural network:

1. **On Boot (`initApp`):**
   - Call `ensurePersistentStorage()` (non-blocking).
   - Read `localStorage.getItem('remove-bg:activeProjectId')`.
   - Call `listProjects()` from `src/storage/workspace-db.ts` to populate the recent history strip (using lightweight `< 20 KB` `thumbnailBlob` object URLs, revoking old URLs on re-render).
   - If `activeProjectId` exists, call `loadProjectArtifacts(activeProjectId)`:
     - Decode `sourceBlob` via `createImageBitmap(artifacts.sourceBlob)`.
     - Re-apply saved `maskThreshold` and `maskFeather` onto `new Uint8Array(artifacts.maskBuffer)` and render onto the single active output `<canvas>`.
     - Close the `ImageBitmap` immediately after drawing (`bitmap.close()`) to free decoded RGBA pixels from RAM!
2. **On Image Upload (`handleFileSelect`):**
   - Normalize oversized mobile photos (`> 2048px`) into a compressed WebP/JPEG `sourceBlob` (`< 600 KB`) and generate a `160px` `thumbnailBlob` (`< 20 KB`).
   - Save initial `ProjectRecord` + `sourceBlob` to IndexedDB **before** starting ONNX inference—so even if the browser kills the tab mid-inference, the uploaded photo is already saved on reload.
3. **On Inference Complete:**
   - Call `saveWorkspaceItem(meta, { id, sourceBlob, maskBuffer, maskWidth: 512, maskHeight: 512 })`.
   - Set `localStorage.setItem('remove-bg:activeProjectId', id)`.
4. **On Slider Change (`maskThreshold` / `maskFeather`):**
   - Recomposite from the in-memory `Uint8Array(262144)` mask (`0.25 MB` RAM) and debounce `updateProjectMaskSettings(id, threshold, feather)` (`300 ms`).

---

## 7. OpenHands (`oh`) Implementation Checklist & Verification

1. **Create files:**
   - `src/storage/quota.ts`
   - `src/storage/workspace-db.ts`
2. **Update build & Service Worker:**
   - Add `emit-precache-manifest` plugin to `vite.config.ts`.
   - Update `public/sw.js` with `SHELL_CACHE` + `MODEL_CACHE` split and `precache-manifest.json` precaching (ensure `200`-only caching).
3. **Update Worker & UI (`public/inference-worker.js`, `src/main.ts`, `index.html`):**
   - Transfer `maskBuffer` (`ArrayBuffer`, `262,144` bytes) from `inference-worker.js`.
   - Persist projects in IndexedDB (`saveWorkspaceItem`), restore active project on reload, add a compact horizontal recent-projects thumbnail strip + delete button, and call `bitmap.close()` / `URL.revokeObjectURL()` after canvas draws.
   - Add idle `session.release()` timer (`30s`) on mobile viewports/low-memory devices (`navigator.deviceMemory <= 4`).
4. **Verify:**
   - Run `npm run verify` (lint, typecheck, Vitest unit tests, production build).
   - Add unit tests in `tests/workspace-db.test.ts` verifying round-trip `Blob` + `512×512` `Uint8Array` mask persistence and LRU pruning at `MAX_STORED_PROJECTS`.
   - Verify via `npm run test:browser` that reloading the page restores the previously processed image and mask without network requests or re-running inference.