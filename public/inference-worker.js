// Phase 1 inference worker (classic worker).
//
// Loads onnxruntime-web through the legacy UMD bundle via importScripts so the
// WASM loader files (under /wasm/) are NOT transformed by Vite's module pipeline
// (which refuses dynamic import() of /public files).
//
// Which ORT bundle to load is decided by the main thread (it knows whether the
// browser has a GPU) and passed on the worker URL:
//   - `?runtime=webgpu`  -> `ort.all.min.js`  (includes the WebGPU backend; the
//     loader then pulls `ort-wasm-simd-threaded.jsep.wasm`, 26.5 MiB)
//   - otherwise          -> `ort.wasm.min.js` (CPU-only, loads
//     `ort-wasm-simd-threaded.wasm`, 13.3 MiB)
//
// The CPU-only bundle is the default because the jsep binary exceeds the
// per-file cap of typical free static hosts (Cloudflare Pages' 25 MiB) and
// cannot live on a foreign origin (ORT's pthread workers bypass the service
// worker, so a cross-origin .wasm never gets the CORP header a COEP page
// demands — verified). Hosts that CAN serve the jsep binary same-origin (local
// preview, larger static hosts) get a working WebGPU path automatically.
// With the CPU-only bundle, a `webgpu` request degrades to WASM via the
// provider-restart path (the main thread retries on a fresh worker) with a clear
// message instead of hanging.
//
// Message protocol (see src/features/background-removal/types.ts):
//   in:  {kind:'set-model', modelUrl} | {kind:'run', runId, tensor, width, height} | {kind:'dispose'}
//   out: {kind:'loading-progress', stage, percent, bytes?, totalBytes?, elapsedMs, detail?}
//        | {kind:'load-time', ms, provider, adapter}
//        | {kind:'provider-restart', from, to, reason, runId}
//        | {kind:'inference-time', ms, runId} | {kind:'result-ready', mask, width, height}
//        | {kind:'error', message, runId?, fatal?}

const RUNTIME = new URL(self.location.href).searchParams.get('runtime') || 'wasm';
importScripts(RUNTIME === 'webgpu' ? '/wasm/ort.all.min.js' : '/wasm/ort.wasm.min.js');

// The UMD bundle declares a top-level `var ort` (a global in this classic
// worker), so `ort` is available directly. Do NOT redeclare it.

ort.env.wasm.wasmPaths = '/wasm/';
// Start the runtime download now, while the model is still arriving. ORT would
// otherwise fetch this only after the model download finishes, adding a serial
// network step to the first load. `typeof importScripts` is false in the Node
// test harness, where the runtime is injected.
let wasmBinaryPromise = null;
if (typeof importScripts === 'function') {
  const wasmFile =
    RUNTIME === 'webgpu' ? 'ort-wasm-simd-threaded.jsep.wasm' : 'ort-wasm-simd-threaded.wasm';
  wasmBinaryPromise = fetch('/wasm/' + wasmFile)
    .then((res) => {
      if (!res.ok) return null;
      const type = (res.headers.get('content-type') || '').toLowerCase();
      if (type.includes('text/html')) return null;
      return res.arrayBuffer();
    })
    .catch(() => null);
}
// Use all available cores for the threaded WASM build when SharedArrayBuffer is available.
if (typeof SharedArrayBuffer !== 'undefined' && typeof navigator !== 'undefined' && navigator.hardwareConcurrency) {
  ort.env.wasm.numThreads = Math.min(4, navigator.hardwareConcurrency);
} else {
  ort.env.wasm.numThreads = 1;
}
// On battery-saver laptops the default adapter is often the integrated GPU, which
// cannot fit this model's 411 MB intermediate tensors. Ask for the discrete GPU.
if (ort.env.webgpu) {
  ort.env.webgpu.powerPreference = 'high-performance';
}

// WebGPU is attempted whenever the browser exposes `navigator.gpu` (see
// src/features/background-removal/provider-gate.ts on the main thread). There
// is no allowlist: a session that fails to build on the GPU, or a GPU run that
// allocates/fails, asks the main thread to retry on a fresh WASM worker (see the
// provider-restart message) with a clear message. The shipped
// CPU-only ORT bundle (ort.wasm.min.js) has no WebGPU backend, so on hosts that
// only serve it the webgpu attempt degrades to WASM with a provider-restart
// notice instead of hanging — same path a validated-but-unsupported device takes.

let session = null;
let lastProvider = 'none';
let modelUrl = null;
let lastError = null;
let adapterLabel = '';
// Structured diagnostics for the copyable report. Download and session-build
// times are separated so a slow start can be attributed to the network or to
// shader/optimizer work; `webgpuSessionInitialized` distinguishes "a GPU adapter
// exists" from "a WebGPU session actually built"; `sessionFallbackReason` records
// why a webgpu candidate had to fall back to WASM at build time.
let modelDownloadMs = 0;
let sessionInitMs = 0;
let webgpuSessionInitialized = false;
let sessionFallbackReason = null;
let MODEL_SIZE = 512;
// The shipped exports apply sigmoid internally and return probabilities; the
// older 1024 export returned raw logits.
let outputIsProbability = true;
// VIP packs use their own graph IO names and output normalisation. Defaults keep
// the free model's original contract exactly.
let inputName = 'input_image';
let outputName = 'output_image';
let outputNormalization = null;
let currentModelId = null;
// Manifest revision for the current model. It is part of the IndexedDB key, so
// a re-upload at the same URL cannot be served from the previous revision.
let modelSha256 = null;
// Absolute CORS URL for the model when it lives on a separate asset host. The
// worker tries it first so the load does not wait for the service worker to
// install/claim; modelUrl remains the cache key and the SW fallback.
let directModelUrl = null;
let modelVerified = false;
let lowMemory = false;
let warmupRequested = false;
let warmupPromise = null;
let fullWritePromise = null;

function post(msg) {
  self.postMessage(msg);
}

// ——— Loading progress ———
// A single wall-clock origin for the whole load, so every checkpoint carries a
// consistent elapsed time for the UI. Stages and percentages are emitted from the
// worker (which knows the real byte counts) rather than inferred on the page.
let loadStartedAt = performance.now();
const PROGRESS_INTERVAL_MS = 250;
let lastStage = null;
let lastReportAt = 0;

function reportProgress(stage, percent, extra) {
  const now = performance.now();
  // Stage changes always go through: a new stage describes new work, even when
  // its percentage equals the previous stage's (the download starts at the same
  // 15% the cache probe ended on, and suppressing that left the UI stuck on
  // "Checking on-device storage…" for the whole download).
  if (stage === lastStage && stage === 'downloading' && now - lastReportAt < PROGRESS_INTERVAL_MS) {
    return;
  }
  lastStage = stage;
  lastReportAt = now;
  post({
    kind: 'loading-progress',
    stage,
    percent,
    elapsedMs: now - loadStartedAt,
    ...(extra || {}),
  });
}

// ORT reports provider allocation failures as bare C++ text (e.g.
// "failed to call OrtRun(). ERROR_CODE: 6, ERROR_MESSAGE: std::bad_alloc").
// BiRefNet's decoder allocates 411 MB tensors, so an under-provisioned GPU
// device fails here rather than at session creation.
const ALLOC_FAILURE = /bad_alloc|out of memory|outofmemory|allocation failed|allocation error|exceeds the (max|buffer)/i;
// A lost device and a dead adapter surface as these strings.
const DEVICE_LOST = /device (was )?lost|device removed|adapter (was )?lost|context lost|GPUDevice/i;

function isProviderFailure(err) {
  // A timeout is a provider failure too: the run never settled, so the only way
  // to make progress is to switch providers. Matching it by message text is
  // fragile, so it is flagged explicitly below.
  if (err && err.name === 'ProviderTimeoutError') return true;
  const text = err instanceof Error ? err.message : String(err);
  return ALLOC_FAILURE.test(text) || DEVICE_LOST.test(text);
}

// Downloads the model bytes ourselves so the UI shows real progress on slow
// mobile/cellular links (ORT's own fetch has no progress callback). Returns an
// ArrayBuffer; the session is built from those bytes so a provider retry
// doesn't re-download the 185 MB over the network.
// A stalled transfer is indistinguishable from a slow one from the outside: the
// response headers arrive, the request sits "pending" in the network panel, and
// no bytes ever come (a proxy buffering the whole 185 MB before forwarding it
// looks exactly like this). Without a watchdog the page waits forever with a
// frozen progress line, so fail loudly instead.
const STALL_TIMEOUT_MS = 30000;

function humanBytes(n) {
  if (!n) return '0 B';
  if (n < 1048576) return Math.round(n / 1024) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}

// The in-flight model download's AbortController, so the main thread can stop a
// transfer the moment the connection becomes metered (see the 'cancel-model'
// message). Null whenever nothing is downloading. `downloadAbortReason` is set
// just before abort() so the fetch failure is reported as a deliberate cancel
// rather than a network error.
let downloadController = null;
let downloadAbortReason = null;

function cancelError(reason) {
  const err = new Error(reason);
  err.name = 'CancelError';
  return err;
}

// ——— Resumable model bytes ———
// The model is tens of megabytes, so a connection that drops mid-transfer must
// not throw the received bytes away. Chunks are kept in IndexedDB; the next
// attempt asks for the remaining range and appends. The browser may evict this
// store like any other, in which case the download simply starts over. Nothing
// here is required for a normal load: every helper degrades to a no-op when
// IndexedDB is unavailable (older browsers, the Node test harness).
const MODEL_CACHE_DB = 'remove-bg-model-cache';
const MODEL_CACHE_VERSION = 1;
const PARTIAL_CHUNK_BYTES = 4 * 1024 * 1024;

function openModelCacheDb() {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    let request;
    try {
      request = indexedDB.open(MODEL_CACHE_DB, MODEL_CACHE_VERSION);
    } catch {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('partial')) {
        db.createObjectStore('partial', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('models')) {
        db.createObjectStore('models', { keyPath: 'url' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

function idbRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function idbTransactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

/** Key for the current manifest revision. Tests and older callers may omit the
 *  sha; then the URL is the key, preserving the previous behaviour. */
function modelCacheKey() {
  return modelSha256 ? `${modelUrl}#${modelSha256}` : modelUrl;
}

function toArrayBuffer(bytes) {
  if (bytes instanceof ArrayBuffer) return bytes;
  if (ArrayBuffer.isView(bytes)) return bytes.buffer;
  return null;
}

async function sha256Hex(bytes) {
  const subtle = typeof crypto !== 'undefined' ? crypto.subtle : null;
  if (!subtle || typeof subtle.digest !== 'function') return null;
  const digest = await subtle.digest('SHA-256', bytes instanceof ArrayBuffer ? bytes : bytes.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function verifyModelBytes(bytes, expectedSha) {
  if (!expectedSha) return true;
  const actual = await sha256Hex(bytes);
  // A non-secure context has no crypto.subtle; the build-time pin is the only
  // check there. Do not block the app.
  if (!actual) return true;
  return actual === expectedSha.toLowerCase();
}

/** Full model bytes already assembled on this device, or null. A record from a
 *  different manifest revision is discarded instead of being used. */
async function readFullModel(key, expectedSha) {
  const db = await openModelCacheDb();
  if (!db) return null;
  let record = null;
  try {
    const tx = db.transaction('models', 'readonly');
    record = await idbRequest(tx.objectStore('models').get(key));
  } catch {
    return null;
  } finally {
    db.close();
  }
  const bytes = toArrayBuffer(record?.bytes);
  if (!bytes) return null;
  if (expectedSha && record?.sha256 && record.sha256 !== expectedSha) {
    await deleteFullModel(key);
    return null;
  }
  if (expectedSha && !record?.verified) {
    if (!(await verifyModelBytes(bytes, expectedSha))) {
      await deleteFullModel(key);
      return null;
    }
  }
  return bytes;
}

async function writeFullModel(key, bytes, sha256, verified) {
  const db = await openModelCacheDb();
  if (!db) return false;
  try {
    const tx = db.transaction('models', 'readwrite');
    const store = tx.objectStore('models');
    // One model is served at a time; drop older revisions so the store cannot
    // grow without bound across deployments.
    store.clear();
    store.put({ url: key, bytes, sha256: sha256 || null, verified: verified === true });
    await idbTransactionDone(tx);
    return true;
  } catch {
    // Best effort: the service worker cache and the network still work.
    return false;
  } finally {
    db.close();
  }
}

async function deleteFullModel(key) {
  const db = await openModelCacheDb();
  if (!db) return;
  try {
    const tx = db.transaction('models', 'readwrite');
    tx.objectStore('models').delete(key);
    await idbTransactionDone(tx);
  } catch {
    // Ignore.
  } finally {
    db.close();
  }
}

/** Persists the full record in the background and keeps the resume chunks until
 *  that succeeds, so a page close during the write still leaves a resume path. */
function persistFullModel(key, bytes, sha256, verified) {
  const sourceUrl = modelUrl;
  const revision = modelSha256;
  const task = (async () => {
    const ok = await writeFullModel(key, bytes, sha256, verified);
    if (ok) {
      await clearPartialChunks(key);
      post({ kind: 'model-persisted', url: sourceUrl, sha256: revision });
    }
    return ok;
  })();
  fullWritePromise = task;
  return task;
}

function partialPrefix(key) {
  return `${key}|`;
}

/** Reads every stored chunk for this key, in order, or null when none exist. */
async function readPartialChunks(key) {
  const db = await openModelCacheDb();
  if (!db) return null;
  try {
    const tx = db.transaction('partial', 'readonly');
    const all = await idbRequest(tx.objectStore('partial').getAll());
    const prefix = partialPrefix(key);
    const mine = all
      .filter((record) => record && typeof record.id === 'string' && record.id.startsWith(prefix) && record.bytes)
      .sort((a, b) => a.index - b.index);
    if (!mine.length) return null;
    for (let i = 0; i < mine.length; i += 1) {
      if (mine[i].index !== i) return null;
    }
    const total = mine.reduce((sum, record) => sum + record.bytes.byteLength, 0);
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const record of mine) {
      bytes.set(record.bytes, offset);
      offset += record.bytes.byteLength;
    }
    return { bytes, count: mine.length };
  } catch {
    return null;
  } finally {
    db.close();
  }
}

async function writePartialChunk(key, index, bytes) {
  const db = await openModelCacheDb();
  if (!db) return;
  try {
    const tx = db.transaction('partial', 'readwrite');
    tx.objectStore('partial').put({ id: `${key}|${index}`, url: key, index, bytes });
    await idbTransactionDone(tx);
  } catch {
    // Ignore: a resume is an optimisation, never a requirement.
  } finally {
    db.close();
  }
}

/** Deletes resume chunks by key only; the bytes never need to be read back. */
async function clearPartialChunks(key) {
  const db = await openModelCacheDb();
  if (!db) return;
  try {
    const tx = db.transaction('partial', 'readwrite');
    const store = tx.objectStore('partial');
    const keys = await idbRequest(store.getAllKeys());
    const prefix = partialPrefix(key);
    for (const id of keys) {
      if (typeof id === 'string' && id.startsWith(prefix)) store.delete(id);
    }
    await idbTransactionDone(tx);
  } catch {
    // Ignore.
  } finally {
    db.close();
  }
}

/** Drops chunks left by a different model/revision so a switch cannot pin old bytes. */
async function pruneOtherPartials(key) {
  const db = await openModelCacheDb();
  if (!db) return;
  try {
    const tx = db.transaction('partial', 'readwrite');
    const store = tx.objectStore('partial');
    const keys = await idbRequest(store.getAllKeys());
    const prefix = partialPrefix(key);
    for (const id of keys) {
      if (typeof id !== 'string' || !id.startsWith(prefix)) store.delete(id);
    }
    await idbTransactionDone(tx);
  } catch {
    // Ignore.
  } finally {
    db.close();
  }
}

function concatChunks(chunks, total) {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

// One retry on a stall: a proxy that wedged one connection usually serves a
// fresh request fine, and a second attempt is worth 30 s when the alternative is
// telling the user the app does not work.
async function downloadWithRetry(url, onProgress) {
  try {
    return await downloadAttempt(url, onProgress);
  } catch (err) {
    if (!err || (err.name !== 'StallError' && err.name !== 'RangeResetError')) throw err;
    post({
      kind: 'loading-progress',
      stage: 'downloading',
      percent: PCT.CACHE_DONE,
      elapsedMs: performance.now() - loadStartedAt,
      bytes: 0,
      detail:
        err.name === 'RangeResetError'
          ? 'stored partial did not match the server; starting over'
          : 'retrying after a stall',
    });
    return downloadAttempt(url, onProgress);
  }
}

/** A direct asset fetch is the fast path; the same-origin URL (and the service
 *  worker cache behind it) is the fallback. A deliberate cancel or a verified
 *  hash mismatch must not be retried on another transport. */
function canFallbackToServiceWorker(err) {
  return !!err && err.name !== 'CancelError' && err.name !== 'ModelHashError';
}

async function downloadModel(onProgress) {
  const primary = directModelUrl || modelUrl;
  try {
    return await downloadWithRetry(primary, onProgress);
  } catch (err) {
    if (primary === modelUrl || !canFallbackToServiceWorker(err)) throw err;
    post({
      kind: 'loading-progress',
      stage: 'downloading',
      percent: PCT.CACHE_DONE,
      elapsedMs: performance.now() - loadStartedAt,
      bytes: 0,
      detail: 'direct asset fetch failed; using the service-worker path',
    });
    return downloadWithRetry(modelUrl, onProgress);
  }
}

/** Validates the assembled model, verifies its manifest hash, and starts the
 *  durable write in the background so session creation is not blocked by it. */
async function acceptModelBytes(bytes, key) {
  assertModelSize(bytes.byteLength, modelUrl);
  let verified = true;
  if (modelSha256) {
    const actual = await sha256Hex(bytes);
    if (actual && actual !== modelSha256.toLowerCase()) {
      await clearPartialChunks(key);
      await deleteFullModel(key);
      const mismatch = new Error(
        'The downloaded model did not match its manifest SHA-256; it was discarded. ' +
          'Check the asset origin, then try again.',
      );
      mismatch.name = 'ModelHashError';
      throw mismatch;
    }
    // No crypto.subtle means no runtime check (non-secure context); the record
    // is marked unverified so a later secure read re-checks it.
    verified = !!actual;
  }
  modelVerified = !!modelSha256 && verified;
  persistFullModel(key, bytes.buffer, modelSha256, verified);
  return bytes.buffer;
}

async function downloadAttempt(url, onProgress) {
  const key = modelCacheKey();
  const controller = new AbortController();
  downloadController = controller;
  downloadAbortReason = null;
  let stallReason = null;
  let timer = null;
  const armStallTimer = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      stallReason =
        `The model download stalled: no data for ${STALL_TIMEOUT_MS / 1000}s ` +
        `(received ${humanBytes(received)} of ${totalKnown ? humanBytes(totalKnown) : 'an unknown total'}). ` +
        'The asset origin, or a proxy in front of it, is not streaming the file.';
      controller.abort();
    }, STALL_TIMEOUT_MS);
  };
  let received = 0;
  let totalKnown = 0;
  let partial = null;
  let chunkIndex = 0;
  let pending = [];
  let pendingBytes = 0;
  let out = null;
  const chunks = [];
  let downloaded = 0;

  const flushPending = async () => {
    if (pendingBytes === 0) return;
    const block = concatChunks(pending, pendingBytes);
    pending = [];
    pendingBytes = 0;
    await writePartialChunk(key, chunkIndex, block);
    chunkIndex += 1;
  };

  armStallTimer();
  try {
    await pruneOtherPartials(key);
    partial = await readPartialChunks(key);
    if (partial) {
      received = partial.bytes.byteLength;
      chunkIndex = partial.count;
      post({
        kind: 'loading-progress',
        stage: 'downloading',
        percent: PCT.CACHE_DONE,
        elapsedMs: performance.now() - loadStartedAt,
        bytes: received,
        detail: `resuming ${humanBytes(received)} already on this device`,
      });
    }

    const headers = received > 0 ? { Range: `bytes=${received}-` } : undefined;
    // CORS/no-store keeps the direct asset-host path independent of the service
    // worker; the same-origin fallback uses the same options and is still
    // intercepted by the SW when it is controlling.
    const res = await fetch(url, {
      signal: controller.signal,
      headers,
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
    });
    if (res.status === 416) {
      // The stored prefix already reaches the end of the object. A completed
      // download can leave chunks behind if the page was closed before the
      // final store/clear, so use them when the server confirms the length.
      const range = /bytes\s+\*\/(\d+)/i.exec(res.headers.get('content-range') || '');
      const total = range ? Number(range[1]) : 0;
      if (partial && partial.bytes.byteLength >= MIN_MODEL_BYTES && (!total || partial.bytes.byteLength >= total)) {
        const bytes = total && partial.bytes.byteLength > total ? partial.bytes.slice(0, total) : partial.bytes;
        onProgress(1, bytes.byteLength, bytes.byteLength);
        return acceptModelBytes(bytes, key);
      }
      await clearPartialChunks(key);
      const reset = new Error('The stored model prefix did not match the server; starting over.');
      reset.name = 'RangeResetError';
      throw reset;
    }
    if (!res.ok) throw new Error('Failed to download model: HTTP ' + res.status);
    assertIsModel(res, url);

    let startAt = 0;
    let total = Number(res.headers.get('content-length')) || 0;
    if (received > 0 && res.status === 206) {
      startAt = received;
      const range = /bytes\s+(\d+)-(\d+)\/(\d+|\*)/i.exec(res.headers.get('content-range') || '');
      if (range) {
        startAt = Number(range[1]);
        total = range[3] === '*' ? 0 : Number(range[3]);
      } else {
        total = startAt + (Number(res.headers.get('content-length')) || 0);
      }
      // A server that starts later than our stored bytes would leave a hole.
      // Start over rather than build a corrupt model.
      if (startAt !== received) {
        await clearPartialChunks(key);
        received = 0;
        startAt = 0;
        partial = null;
      }
    } else if (received > 0) {
      // The origin ignored the range and sent the whole file. Start over rather
      // than append a second copy.
      await clearPartialChunks(key);
      received = 0;
      chunkIndex = 0;
      partial = null;
    }
    totalKnown = total;
    if (startAt > 0 && totalKnown > 0) {
      out = new Uint8Array(totalKnown);
      out.set(partial.bytes.subarray(0, startAt), 0);
      partial = null;
    } else if (totalKnown > 0) {
      out = new Uint8Array(totalKnown);
    }

    if (!res.body) {
      const buf = await res.arrayBuffer();
      const bytes = new Uint8Array(buf);
      if (startAt > 0 && out) {
        out.set(bytes, startAt);
        received = out.byteLength;
      } else if (startAt > 0 && partial) {
        // The origin did not report a total, so the prefix is appended here
        // rather than into a preallocated buffer.
        out = new Uint8Array(partial.bytes.byteLength + bytes.byteLength);
        out.set(partial.bytes, 0);
        out.set(bytes, partial.bytes.byteLength);
        received = out.byteLength;
      } else {
        received = bytes.byteLength;
        out = bytes;
      }
      onProgress(1, received, total || received);
      return acceptModelBytes(out, key);
    }

    const reader = res.body.getReader();
    let writeOffset = startAt;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      armStallTimer();
      if (out) {
        if (writeOffset + value.length > out.length) {
          throw new Error('The model download grew past its advertised size.');
        }
        out.set(value, writeOffset);
      } else {
        chunks.push(value);
      }
      writeOffset += value.length;
      downloaded += value.length;
      received = startAt + downloaded;
      pending.push(value);
      pendingBytes += value.length;
      if (pendingBytes >= PARTIAL_CHUNK_BYTES) await flushPending();
      onProgress(totalKnown > 0 ? Math.min(1, received / totalKnown) : 0, received, totalKnown);
    }
    await flushPending();
    if (!out) {
      const rest = concatChunks(chunks, downloaded);
      if (startAt > 0 && partial) {
        out = new Uint8Array(partial.bytes.byteLength + rest.byteLength);
        out.set(partial.bytes, 0);
        out.set(rest, partial.bytes.byteLength);
      } else {
        out = rest;
      }
    }
    received = out.byteLength;
    return acceptModelBytes(out, key);
  } catch (err) {
    // Keep whatever arrived before the failure so the next attempt resumes.
    await flushPending().catch(() => {});
    // A deliberate cancel (metered switch/offline) takes precedence over the
    // stall heuristic: the fetch rejected with an AbortError, but the reason we
    // stopped is the connection change, not a stalled origin.
    if (downloadAbortReason) throw cancelError(downloadAbortReason);
    if (!stallReason) throw err;
    const stall = new Error(stallReason);
    stall.name = 'StallError';
    throw stall;
  } finally {
    clearTimeout(timer);
    if (downloadController === controller) downloadController = null;
  }
}

// A missing model file does not always 404: dev servers and SPAs answer unknown
// paths with their index.html (HTTP 200), so without this check the page
// "downloads" a few KB of HTML and ORT reports the opaque
// "Failed to load model because protobuf parsing failed".
const MIN_MODEL_BYTES = 1024 * 1024; // the smallest real export is ~15 MB

function assertIsModel(res, url) {
  const type = (res.headers.get('content-type') || '').toLowerCase();
  if (type.includes('text/html')) {
    throw new Error(
      `The model URL returned an HTML page, not the model (HTTP ${res.status} from ${url}). ` +
        'The model file is missing from the server. Run "npm run fetch-models" ' +
        '(or set VITE_ASSET_BASE to the origin that hosts it).',
    );
  }
}

function assertModelSize(bytes, url) {
  if (bytes < MIN_MODEL_BYTES) {
    throw new Error(
      `The model URL returned ${bytes} bytes, which is far too small for an ONNX model ` +
        `(${url}). The file is missing from the server. Run "npm run fetch-models".`,
    );
  }
}

let modelBytes = null;

// Progress is mapped onto fixed bands so each checkpoint is meaningful even
// before a byte total is known:
//   0-5   queued/runtime
//   5-15  probing cache
//   15-90 download (or a quick jump on a cache hit)
//   90-99 session creation
const PCT = { START: 0, RUNTIME: 5, CACHE_DONE: 15, DOWNLOAD_DONE: 90, SESSION_DONE: 99 };

async function createSession(providers) {
  for (const ep of providers) {
    try {
      if (!modelBytes) {
        reportProgress('cache-check', PCT.CACHE_DONE, { detail: 'checking for a cached model' });
        // A completed download is kept in IndexedDB as well as the service
        // worker cache, so a reload never depends on the network or the SW
        // being ready. An undersized record is a failed write, not a model.
        const stored = await readFullModel(modelCacheKey(), modelSha256);
        if (stored && stored.byteLength >= MIN_MODEL_BYTES) {
          modelBytes = stored;
          // readFullModel() only returns a record it has verified against the
          // manifest sha (or an old record with no expected sha). A non-secure
          // context has no crypto.subtle, so do not claim a runtime check there.
          modelVerified =
            !!modelSha256 && typeof crypto !== 'undefined' && !!crypto.subtle;
          modelDownloadMs = 0;
          reportProgress('cache-hit', PCT.DOWNLOAD_DONE, { detail: 'model already on this device' });
        } else {
          if (stored) await deleteFullModel(modelCacheKey());
          reportProgress('downloading', PCT.CACHE_DONE, { bytes: 0 });
          const dl0 = performance.now();
          modelBytes = await downloadModel((fraction, bytes, total) => {
            const complete = fraction >= 1;
            reportProgress(
              complete ? 'downloaded' : 'downloading',
              Math.round(PCT.CACHE_DONE + (PCT.DOWNLOAD_DONE - PCT.CACHE_DONE) * fraction),
              { bytes, totalBytes: total || undefined },
            );
          });
          modelDownloadMs = performance.now() - dl0;
        }
      } else {
        // A provider retry reuses the bytes already in memory; no re-download.
        modelDownloadMs = 0;
        reportProgress('cache-hit', PCT.DOWNLOAD_DONE, { detail: 'model already in memory' });
      }
      reportProgress('creating-session', PCT.DOWNLOAD_DONE, { detail: 'provider ' + ep });
      if (wasmBinaryPromise) {
        const wasmBinary = await wasmBinaryPromise;
        wasmBinaryPromise = null;
        if (wasmBinary && !ort.env.wasm.wasmBinary) ort.env.wasm.wasmBinary = wasmBinary;
      }
      const build0 = performance.now();
      session = await ort.InferenceSession.create(modelBytes, {
        executionProviders: [ep],
        graphOptimizationLevel: 'all',
      });
      inputName = session.inputNames?.[0] || 'input_image';
      outputName = session.outputNames?.[0] || 'output_image';
      sessionInitMs = performance.now() - build0;
      lastProvider = ep;
      if (ep === 'webgpu') {
        adapterLabel = describeAdapter();
        webgpuSessionInitialized = true;
      }
      // Keep the downloaded bytes in memory: a provider switch rebuilds the
      // session from them instead of re-fetching the model. They are freed when
      // the model URL actually changes or on dispose.
      reportProgress('session-ready', PCT.SESSION_DONE, { detail: ep });
      return ep;
    } catch (err) {
      session?.release?.();
      session = null;
      lastError = err;
      // Remember why the FIRST candidate (webgpu) failed so the report can say
      // "fell back to WASM" with a concrete reason rather than a bare guess.
      if (!sessionFallbackReason) {
        sessionFallbackReason = ep + ': ' + (err instanceof Error ? err.message : String(err));
      }
    }
  }
  throw lastError ?? new Error('No available execution provider (tried: ' + providers.join(', ') + ')');
}

function gpuFeatures() {
  const adapter = ort.env.webgpu?.adapter;
  return adapter?.features ? Array.from(adapter.features) : [];
}

// Adapter name/limits/features make memory and precision failures diagnosable
// from the page log.
function describeAdapter() {
  try {
    const adapter = ort.env.webgpu?.adapter;
    if (!adapter) return '';
    const info = adapter.info ?? {};
    const limits = adapter.limits ?? {};
    const name = [info.vendor, info.architecture, info.device, info.description]
      .filter(Boolean)
      .join(' ');
    const maxBuf = limits.maxStorageBufferBindingSize
      ? `, maxStorageBufferBindingSize=${Math.round(limits.maxStorageBufferBindingSize / 1048576)}MB`
      : '';
    const f16 = adapter.features
      ? `, shader-f16=${adapter.features.has('shader-f16') ? 'yes' : 'no'}`
      : '';
    return (name || 'unknown adapter') + maxBuf + f16;
  } catch {
    return '';
  }
}

// Structured adapter facts for the copyable diagnostic report, so the page does
// not have to re-parse the human-readable `adapterLabel`. All fields are
// best-effort: a browser that hides `info`/`limits` simply reports nulls.
function adapterDetails() {
  try {
    const adapter = ort.env.webgpu?.adapter;
    if (!adapter) return null;
    const info = adapter.info ?? {};
    const limits = adapter.limits ?? {};
    return {
      vendor: info.vendor ?? null,
      architecture: info.architecture ?? null,
      device: info.device ?? null,
      description: info.description ?? null,
      features: adapter.features ? Array.from(adapter.features) : [],
      maxStorageBufferBindingSize: limits.maxStorageBufferBindingSize ?? null,
      maxBufferSize: limits.maxBufferSize ?? null,
    };
  } catch {
    return null;
  }
}

// The first WebGPU run compiles kernels for the whole graph and can take far
// longer than a warm run, especially on older integrated GPUs. Later runs are
// bounded tightly because a stall there means the device is gone.
const FIRST_WEBGPU_TIMEOUT_MS = 180000;
const WEBGPU_TIMEOUT_MS = 120000;
// A warm run on the one measured phone took 6.5-7.3 s (HARDWARE_TESTING.md §4),
// so 30 s is ~4x the worst measured warm time. A warm run that has not settled
// by then is stalled, not slow; the old 120 s budget left a phone busy for two
// minutes before the fallback could start. The FIRST run keeps the long budget
// because it compiles shaders, which has no comparable measurement.
const MOBILE_WEBGPU_TIMEOUT_MS = 30000;
let webgpuRunCount = 0;
let deviceIsMobile = false;

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(message);
      err.name = 'ProviderTimeoutError';
      reject(err);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function normaliseMask(out) {
  const mode = outputNormalization || (outputIsProbability ? 'none' : 'sigmoid');
  const mask = new Float32Array(out.length);
  if (mode === 'minmax') {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < out.length; i++) {
      const v = out[i];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const span = max - min || 1;
    for (let i = 0; i < out.length; i++) mask[i] = (out[i] - min) / span;
  } else if (mode === 'sigmoid') {
    for (let i = 0; i < out.length; i++) mask[i] = 1 / (1 + Math.exp(-out[i]));
  } else {
    mask.set(out);
  }
  return mask;
}

async function runInference(tensor) {
  const feeds = {
    [inputName]: new ort.Tensor('float32', tensor, [1, 3, MODEL_SIZE, MODEL_SIZE]),
  };
  const t0 = performance.now();
  try {
    const run = session.run(feeds);
    // No watchdog for WASM: minutes-long CPU runs are expected, not stalls.
    let results;
    if (lastProvider === 'webgpu') {
      const warmLimit = deviceIsMobile ? MOBILE_WEBGPU_TIMEOUT_MS : WEBGPU_TIMEOUT_MS;
      const limit = webgpuRunCount === 0 ? FIRST_WEBGPU_TIMEOUT_MS : warmLimit;
      webgpuRunCount++;
      try {
        results = await withTimeout(
          run,
          limit,
          `WebGPU run did not finish in ${limit / 1000}s (device lost, or the shader stalled)`,
        );
      } catch (err) {
        // Race() left the GPU run pending; swallow its eventual rejection so an
        // abandoned run does not surface as an unhandled promise rejection.
        run.catch(() => {});
        throw err;
      }
    } else {
      results = await run;
    }
    const timeMs = performance.now() - t0;
    const out = results[outputName].data;
    // Normalise to a [0,1] probability map here, so the main thread never has to
    // know whether this export emits logits, probabilities or an unnormalised
    // matte.
    const mask = normaliseMask(out);
    return { mask, timeMs };
  } finally {
    for (const feed of Object.values(feeds)) feed.dispose?.();
  }
}

/** Compiles WebGPU shaders and allocates the model's buffers before the user's
 *  first run. The main thread only requests this when classifyGpuAdapter()
 *  marked the adapter usable; a forced/unknown GPU never reaches here. */
async function runWarmup() {
  try {
    const data = new Float32Array(MODEL_SIZE * MODEL_SIZE * 3);
    const tensor = new ort.Tensor('float32', data, [1, 3, MODEL_SIZE, MODEL_SIZE]);
    const run = session.run({ [inputName]: tensor });
    const limit = deviceIsMobile ? MOBILE_WEBGPU_TIMEOUT_MS : WEBGPU_TIMEOUT_MS;
    try {
      await withTimeout(
        run,
        limit,
        'WebGPU warmup did not finish; the first run will retry the provider path.',
      );
    } catch (err) {
      run.catch(() => {});
      throw err;
    } finally {
      tensor.dispose?.();
    }
  } catch (err) {
    post({
      kind: 'adapter-warning',
      message: 'GPU warmup failed: ' + (err instanceof Error ? err.message : String(err)),
    });
  }
}

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    if (msg.kind === 'set-model') {
      // A new set-model usually means a different model artefact: drop the
      // previous session so memory from one model never leaks into the next,
      // and reset the load timeline/progress so the UI reports a fresh load
      // (not a continuation of the previous model's). The downloaded bytes are
      // only dropped when the URL actually changes — a provider switch re-sends
      // the SAME url, and rebuilding the session on another execution provider
      // only needs those bytes in memory, so re-fetching them is pure waste
      // (the service worker would serve them from cache anyway). A cancelled
      // download leaves `modelBytes` null (it is only assigned once the whole
      // file has arrived), so resuming re-fetches from the start.
      await session?.release?.();
      session = null;
      const nextSha = typeof msg.sha256 === 'string' && msg.sha256 ? msg.sha256 : null;
      const nextKey = msg.modelUrl + (nextSha ? '#' + nextSha : '');
      const prevKey = modelCacheKey();
      if (nextKey !== prevKey) {
        modelBytes = null;
        modelVerified = false;
        fullWritePromise = null;
      }
      lastProvider = 'none';
      lastError = null;
      currentModelId = msg.modelId || null;
      modelUrl = msg.modelUrl;
      modelSha256 = nextSha;
      directModelUrl =
        typeof msg.directModelUrl === 'string' && msg.directModelUrl ? msg.directModelUrl : null;
      lowMemory = msg.lowMemory === true;
      warmupRequested = msg.warmup === true;
      warmupPromise = null;
      // Reset the per-load diagnostics so a stale value from a previous model or
      // provider never leaks into the next report.
      modelDownloadMs = 0;
      sessionInitMs = 0;
      webgpuSessionInitialized = false;
      sessionFallbackReason = null;
      if (msg.inputSize) MODEL_SIZE = msg.inputSize;
      if (typeof msg.mobile === 'boolean') deviceIsMobile = msg.mobile;
      if (typeof msg.outputIsProbability === 'boolean') {
        outputIsProbability = msg.outputIsProbability;
      }
      inputName = 'input_image';
      outputName = 'output_image';
      outputNormalization =
        msg.outputNormalization === 'none' ||
        msg.outputNormalization === 'sigmoid' ||
        msg.outputNormalization === 'minmax'
          ? msg.outputNormalization
          : null;
      loadStartedAt = performance.now();
      lastStage = null;
      lastReportAt = 0;
      // "Load model from file": the main thread sends the bytes it already
      // matched against the published SHA-256. Verify them here too (the hash is
      // the authority, not the page), then cache them under the canonical URL
      // key so the next visit behaves exactly like a completed download.
      if (msg.bytes) {
        const fileBytes = toArrayBuffer(msg.bytes);
        if (!fileBytes) throw new Error('The selected model file could not be read.');
        reportProgress('cache-check', PCT.CACHE_DONE, {
          detail: 'verifying the selected model file',
        });
        modelBytes = await acceptModelBytes(fileBytes, modelCacheKey());
      }
      reportProgress('queued', PCT.START);
      // Attempt WebGPU whenever the browser exposes it; a failed webgpu
      // candidate falls back to WASM inside createSession (no hang).
      const hasWebGPU = typeof navigator !== 'undefined' && !!navigator.gpu;
      const forced = msg.forceProvider;
      let candidates;
      if (forced) {
        candidates = [forced];
      } else if (hasWebGPU) {
        candidates = ['webgpu', 'wasm'];
      } else {
        candidates = ['wasm'];
      }
      reportProgress('runtime', PCT.RUNTIME, {
        detail: 'providers: ' + candidates.join(', '),
      });
      const ep = await createSession(candidates);
      if (ep === 'webgpu' && !gpuFeatures().includes('shader-f16')) {
        // The shipped model is float16 internally; without shader-f16 the driver
        // emulates it, which is where slow and stalled runs come from.
        post({
          kind: 'adapter-warning',
          message:
            'this GPU does not support shader-f16, but the model is float16. ' +
            'WebGPU will be slow or may stall; use ?provider=wasm to force the CPU.',
        });
      }
      // Warm the GPU while the user is still choosing a photo. The run handler
      // queues behind this promise, so the first real run does not pay shader
      // compilation. Only requested for adapters the main-thread gate approved.
      if (ep === 'webgpu' && warmupRequested) {
        warmupPromise = runWarmup();
      }
      // On a constrained device, release the full model buffer once the
      // background durable write has finished; a provider switch re-reads IDB.
      if (lowMemory) {
        const release = () => {
          modelBytes = null;
        };
        if (fullWritePromise) fullWritePromise.finally(release);
        else release();
      }
      const totalMs = performance.now() - loadStartedAt;
      reportProgress('ready', 100, { detail: ep });
      post({
        kind: 'load-time',
        ms: totalMs,
        provider: ep,
        adapter: adapterLabel,
        modelId: currentModelId,
        // Structured diagnostics for the copyable report.
        downloadMs: modelDownloadMs,
        sessionInitMs,
        webgpuSessionInitialized,
        fallbackReason: sessionFallbackReason,
        adapterDetails: adapterDetails(),
        sha256: modelSha256,
        verified: modelVerified,
      });
      return;
    }
    if (msg.kind === 'run') {
      if (!session) throw new Error('Model not loaded');
      if (warmupPromise) {
        await warmupPromise;
        warmupPromise = null;
      }
      let result;
      try {
        result = await runInference(msg.tensor);
      } catch (err) {
        if (lastProvider !== 'webgpu' || !isProviderFailure(err)) throw err;
        // A GPU run that failed mid-execution may leave the shared ORT runtime
        // (WebGPU and WASM live in one wasm module instance per worker) in a bad
        // state. Rebuilding a WASM session in THIS worker would inherit that
        // corruption and can silently return a numerically wrong mask — a flat,
        // low-confidence cut-out. So do not retry here: ask the main thread to
        // discard this worker entirely and retry on a fresh one (a clean module).
        const reason = err instanceof Error ? err.message : String(err);
        post({ kind: 'provider-restart', from: 'webgpu', to: 'wasm', reason, runId: msg.runId });
        return;
      }
      // result-ready first: the main thread renders the image before the promise
      // for this run settles, so the output is on screen before the summary.
      post({
        kind: 'result-ready',
        mask: result.mask,
        width: msg.width,
        height: msg.height,
        inputSize: MODEL_SIZE,
        // Echo the run id so the page can drop a late result that belongs to a
        // superseded run (a newer upload started before this one finished).
        runId: msg.runId,
      });
      post({ kind: 'inference-time', ms: result.timeMs, runId: msg.runId });
      return;
    }
    if (msg.kind === 'cancel-model') {
      // Stop an in-flight model download (the main thread sends this when the
      // connection becomes metered). The fetch rejects with an AbortError, which
      // downloadAttempt rethrows as a CancelError, and the set-model try/catch
      // below posts it back as a non-fatal error. Bytes are left in memory for a
      // provider switch, but a cancelled transfer has none yet.
      if (downloadController) {
        downloadAbortReason = msg.reason || 'Model download cancelled.';
        downloadController.abort();
      }
      return;
    }
    if (msg.kind === 'dispose') {
      await session?.release?.();
      session = null;
      modelBytes = null;
    }
  } catch (err) {
    post({
      kind: 'error',
      message: err instanceof Error ? err.message : String(err),
      runId: msg.kind === 'run' ? msg.runId : undefined,
      fatal: msg.kind === 'set-model',
      // A deliberate cancel (metered switch) is not a failure: the main thread
      // re-arms the download prompt instead of showing an error recovery.
      cancelled: err instanceof Error && err.name === 'CancelError',
    });
  }
};
