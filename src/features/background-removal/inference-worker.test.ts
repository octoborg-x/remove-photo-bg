import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { indexedDB as fakeIndexedDb } from 'fake-indexeddb';

// Loads the real public/inference-worker.js into this Node process with a mocked
// `ort` runtime, so the model-load byte-reuse logic (the thing that decides
// whether a provider switch re-downloads the model) is exercised as real code
// rather than a re-implementation. The worker is a classic script: it reads
// `self`, calls `importScripts`, and posts via `self.postMessage`.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const WORKER_SRC = readFileSync(resolve(ROOT, 'public/inference-worker.js'), 'utf8');

const MODEL_BYTES = 1_500_000; // > MIN_MODEL_BYTES (1 MiB) so size validation passes
const ZERO_SHA256 = createHash('sha256').update(Buffer.alloc(MODEL_BYTES)).digest('hex');

function fakeResponse(size: number) {
  const chunk = new Uint8Array(size);
  let sent = false;
  return {
    ok: true,
    status: 200,
    headers: {
      get: (k: string) => {
        const key = k.toLowerCase();
        if (key === 'content-length') return String(size);
        if (key === 'content-type') return 'application/octet-stream';
        return null;
      },
    },
    body: {
      getReader: () => ({
        read: async () => {
          if (sent) return { done: true, value: undefined };
          sent = true;
          return { done: false, value: chunk };
        },
      }),
    },
  };
}

type WorkerMessage = { kind: string; stage?: string };

function makeWorker({
  hasGpu,
  fetchMock: injectedFetch,
  runMock,
  timerControl,
  indexedDBMock,
}: {
  hasGpu: boolean;
  fetchMock?: (url: string, opts: { signal: AbortSignal; headers?: Record<string, string> }) => Promise<unknown>;
  runMock?: () => Promise<unknown>;
  /** When set, the worker's setTimeout is observable and can be fired at once. */
  timerControl?: { instant: boolean; delays: number[] };
  /** Injected IndexedDB implementation for the resumable-download tests. */
  indexedDBMock?: IDBFactory;
}) {
  const posted: WorkerMessage[] = [];
  const fetchedUrls: string[] = [];
  const sessionsCreated: string[] = [];

  const ort = {
    env: { wasm: {} as Record<string, unknown>, webgpu: {} as Record<string, unknown> },
    Tensor: class {
      constructor() {}
    },
    InferenceSession: {
      create: async (_bytes: ArrayBuffer, opts: { executionProviders: string[] }) => {
        const ep = opts.executionProviders[0];
        sessionsCreated.push(ep);
        return { run: runMock ?? (async () => ({ output: {} })), release: async () => {} };
      },
    },
  };

  const selfMock = {
    location: { href: 'http://localhost/inference-worker.js' },
    postMessage: (m: WorkerMessage) => posted.push(m),
    onmessage: undefined as ((e: { data: unknown }) => void) | undefined,
  };

  const navigatorMock = hasGpu ? { gpu: {}, hardwareConcurrency: 4 } : { hardwareConcurrency: 4 };
  const fetchMock =
    injectedFetch ??
    (async (url: string) => {
      fetchedUrls.push(url);
      return fakeResponse(MODEL_BYTES);
    });

  const load = new Function(
    'self',
    'ort',
    'navigator',
    'fetch',
    'performance',
    'URL',
    'AbortController',
    'setTimeout',
    'clearTimeout',
    'indexedDB',
    // Strip the runtime importScripts: `ort` is injected instead.
    WORKER_SRC.replace(/^\s*importScripts\([^)]*\);\s*$/m, ''),
  );
  const setTimeoutMock = timerControl
    ? (fn: () => void, ms: number) => {
        timerControl.delays.push(ms);
        if (timerControl.instant) {
          fn();
          return 0;
        }
        return setTimeout(fn, ms);
      }
    : setTimeout;
  load(
    selfMock,
    ort,
    navigatorMock,
    fetchMock,
    performance,
    URL,
    AbortController,
    setTimeoutMock,
    clearTimeout,
    indexedDBMock,
  );

  const send = (msg: unknown) => selfMock.onmessage?.({ data: msg });
  const waitForLoad = () =>
    new Promise<void>((resolvePromise) => {
      const tick = setInterval(() => {
        if (posted.some((m) => m.kind === 'load-time' || m.kind === 'error')) {
          clearInterval(tick);
          resolvePromise();
        }
      }, 5);
    });

  return { send, waitForLoad, posted, fetchedUrls, sessionsCreated };
}

describe('inference worker — model byte reuse across provider switches', () => {
  it('does not re-download the model when only the provider changes', async () => {
    const w = makeWorker({ hasGpu: true });

    // First load: no forced provider, a GPU is present -> webgpu then wasm.
    w.send({ kind: 'set-model', modelUrl: '/models/model.onnx', inputSize: 512, outputIsProbability: true, modelId: 'm' });
    await w.waitForLoad();
    expect(w.fetchedUrls).toEqual(['/models/model.onnx']);

    // Provider switch: same URL, forced to wasm.
    w.send({ kind: 'set-model', modelUrl: '/models/model.onnx', inputSize: 512, outputIsProbability: true, modelId: 'm', forceProvider: 'wasm' });
    await w.waitForLoad();

    expect(w.fetchedUrls).toEqual(['/models/model.onnx']); // still a single fetch
    expect(w.posted.some((m) => m.kind === 'loading-progress' && m.stage === 'cache-hit')).toBe(true);
    expect(w.sessionsCreated).toEqual(['webgpu', 'wasm']);
  });

  it('stops the download on cancel-model and reports it as a non-fatal cancel', async () => {
    // A fetch that never resolves on its own, so the only way out is the abort.
    const hangingFetch = (_url: string, opts: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        opts.signal.addEventListener('abort', () => {
          const err = new Error('The operation was aborted.');
          err.name = 'AbortError';
          reject(err);
        });
      });
    const w = makeWorker({ hasGpu: false, fetchMock: hangingFetch });

    w.send({ kind: 'set-model', modelUrl: '/models/model.onnx', inputSize: 512, outputIsProbability: true, modelId: 'm' });
    await new Promise((r) => setTimeout(r, 20)); // let the download start
    w.send({ kind: 'cancel-model', reason: 'metered' });
    await w.waitForLoad();

    const err = w.posted.find((m) => m.kind === 'error') as
      | (WorkerMessage & { cancelled?: boolean; fatal?: boolean })
      | undefined;
    expect(err).toBeDefined();
    expect(err?.cancelled).toBe(true);
    expect(err?.fatal).toBe(true);
    // A cancelled load must not report success.
    expect(w.posted.some((m) => m.kind === 'load-time')).toBe(false);
  });

  it('re-downloads when the model URL actually changes', async () => {
    const w = makeWorker({ hasGpu: false });

    w.send({ kind: 'set-model', modelUrl: '/models/a.onnx', inputSize: 512, outputIsProbability: true, modelId: 'a' });
    await w.waitForLoad();
    w.send({ kind: 'set-model', modelUrl: '/models/b.onnx', inputSize: 512, outputIsProbability: true, modelId: 'b' });
    await w.waitForLoad();

    expect(w.fetchedUrls).toEqual(['/models/a.onnx', '/models/b.onnx']);
  });
});

describe('inference worker — mobile warm-run watchdog', () => {
  async function runUntilTimeout({ mobile }: { mobile: boolean }) {
    const timerControl = { instant: false, delays: [] as number[] };
    let runs = 0;
    const w = makeWorker({
      hasGpu: true,
      timerControl,
      runMock: () => {
        runs += 1;
        // The first (cold) run resolves so the warm budget is the one under test;
        // the second never settles, which is the stall the watchdog must catch.
        return runs === 1
          ? Promise.resolve({ output_image: { data: new Float32Array(512 * 512) } })
          : new Promise(() => {});
      },
    });

    w.send({
      kind: 'set-model',
      modelUrl: '/models/m.onnx',
      inputSize: 512,
      outputIsProbability: true,
      modelId: 'm',
      forceProvider: 'webgpu',
      mobile,
    });
    await w.waitForLoad();

    w.send({ kind: 'run', runId: 1, tensor: new Float32Array(1), width: 10, height: 10 });
    await new Promise<void>((resolve) => {
      const tick = setInterval(() => {
        if (w.posted.some((m) => m.kind === 'result-ready')) {
          clearInterval(tick);
          resolve();
        }
      }, 5);
    });

    timerControl.instant = true;
    w.send({ kind: 'run', runId: 2, tensor: new Float32Array(1), width: 10, height: 10 });
    const restart = await new Promise<WorkerMessage & { reason?: string }>((resolve) => {
      const tick = setInterval(() => {
        const found = w.posted.find((m) => m.kind === 'provider-restart');
        if (found) {
          clearInterval(tick);
          resolve(found as WorkerMessage & { reason?: string });
        }
      }, 5);
    });
    return { restart, delays: timerControl.delays };
  }

  it('uses a 30 s warm budget on a phone (4x the measured 6.5-7.3 s)', async () => {
    const { restart, delays } = await runUntilTimeout({ mobile: true });
    expect(delays).toContain(30000);
    expect(restart.reason).toMatch(/did not finish in 30s/);
  });

  it('keeps the 120 s warm budget on desktop', async () => {
    const { restart, delays } = await runUntilTimeout({ mobile: false });
    expect(delays).toContain(120000);
    expect(restart.reason).toMatch(/did not finish in 120s/);
  });
});

function waitForPost(
  posted: WorkerMessage[],
  predicate: (m: WorkerMessage) => boolean,
  timeoutMs = 5000,
): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const started = Date.now();
    const tick = setInterval(() => {
      if (posted.some(predicate)) {
        clearInterval(tick);
        resolvePromise();
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(tick);
        reject(new Error('timed out waiting for a worker message'));
      }
    }, 5);
  });
}

function waitForPersisted(w: ReturnType<typeof makeWorker>, timeoutMs = 5000): Promise<void> {
  return waitForPost(w.posted, (m) => m.kind === 'model-persisted', timeoutMs);
}

function clearModelCacheDb(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = fakeIndexedDb.deleteDatabase('remove-bg-model-cache');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => resolve();
  });
}

function readStore(storeName: 'models' | 'partial'): Promise<Array<Record<string, unknown>>> {
  return new Promise((resolve, reject) => {
    const open = fakeIndexedDb.open('remove-bg-model-cache');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction(storeName, 'readonly');
        const all = tx.objectStore(storeName).getAll();
        all.onsuccess = () => {
          db.close();
          resolve(all.result as Array<Record<string, unknown>>);
        };
        all.onerror = () => {
          db.close();
          reject(all.error);
        };
      } catch (err) {
        db.close();
        reject(err);
      }
    };
  });
}

describe('inference worker — resumable model download', () => {
  it('keeps partial bytes and resumes with a Range request after a drop', async () => {
    await clearModelCacheDb();

    const half = Math.floor(MODEL_BYTES / 2);
    const ranges: (string | undefined)[] = [];
    let attempt = 0;
    const w = makeWorker({
      hasGpu: false,
      indexedDBMock: fakeIndexedDb,
      fetchMock: async (_url, opts) => {
        ranges.push(opts.headers?.Range);
        attempt += 1;
        if (attempt === 1) {
          let sent = false;
          return {
            ok: true,
            status: 200,
            headers: {
              get: (k: string) => {
                const key = k.toLowerCase();
                if (key === 'content-length') return String(MODEL_BYTES);
                if (key === 'content-type') return 'application/octet-stream';
                return null;
              },
            },
            body: {
              getReader: () => ({
                read: async () => {
                  if (!sent) {
                    sent = true;
                    return { done: false, value: new Uint8Array(half) };
                  }
                  throw new Error('Failed to fetch');
                },
              }),
            },
          };
        }
        return {
          ok: true,
          status: 206,
          headers: {
            get: (k: string) => {
              const key = k.toLowerCase();
              if (key === 'content-length') return String(MODEL_BYTES - half);
              if (key === 'content-type') return 'application/octet-stream';
              if (key === 'content-range') return `bytes ${half}-${MODEL_BYTES - 1}/${MODEL_BYTES}`;
              return null;
            },
          },
          body: {
            getReader: () => {
              let sent = false;
              return {
                read: async () => {
                  if (sent) return { done: true, value: undefined };
                  sent = true;
                  return { done: false, value: new Uint8Array(MODEL_BYTES - half) };
                },
              };
            },
          },
        };
      },
    });

    w.send({
      kind: 'set-model',
      modelUrl: '/models/resume.onnx',
      inputSize: 512,
      outputIsProbability: true,
      modelId: 'resume',
    });
    await waitForPost(w.posted, (m) => m.kind === 'error');
    expect(w.posted.some((m) => m.kind === 'load-time')).toBe(false);

    w.send({
      kind: 'set-model',
      modelUrl: '/models/resume.onnx',
      inputSize: 512,
      outputIsProbability: true,
      modelId: 'resume',
    });
    await waitForPost(w.posted, (m) => m.kind === 'load-time');
    await waitForPersisted(w);

    expect(ranges[0]).toBeUndefined();
    expect(ranges[1]).toBe(`bytes=${half}-`);

    // A new worker (same device storage) loads the assembled model with no
    // network at all.
    const offline = makeWorker({
      hasGpu: false,
      indexedDBMock: fakeIndexedDb,
      fetchMock: async () => {
        throw new Error('Failed to fetch');
      },
    });
    offline.send({
      kind: 'set-model',
      modelUrl: '/models/resume.onnx',
      inputSize: 512,
      outputIsProbability: true,
      modelId: 'resume',
    });
    await waitForPost(offline.posted, (m) => m.kind === 'load-time');
    expect(offline.posted.some((m) => m.kind === 'error')).toBe(false);
  });

  it('finalises a complete stored prefix when the server answers 416', async () => {
    await clearModelCacheDb();

    const ranges: (string | undefined)[] = [];
    let attempt = 0;
    const w = makeWorker({
      hasGpu: false,
      indexedDBMock: fakeIndexedDb,
      fetchMock: async (_url, opts) => {
        ranges.push(opts.headers?.Range);
        attempt += 1;
        if (attempt === 1) {
          // All bytes arrive, then the connection drops before the worker can
          // store the assembled model. The chunks are left behind.
          let sent = false;
          return {
            ok: true,
            status: 200,
            headers: {
              get: (k: string) => {
                const key = k.toLowerCase();
                if (key === 'content-length') return String(MODEL_BYTES);
                if (key === 'content-type') return 'application/octet-stream';
                return null;
              },
            },
            body: {
              getReader: () => ({
                read: async () => {
                  if (!sent) {
                    sent = true;
                    return { done: false, value: new Uint8Array(MODEL_BYTES) };
                  }
                  throw new Error('Failed to fetch');
                },
              }),
            },
          };
        }
        return {
          ok: false,
          status: 416,
          headers: {
            get: (k: string) =>
              k.toLowerCase() === 'content-range' ? `bytes */${MODEL_BYTES}` : null,
          },
          body: null,
        };
      },
    });

    w.send({
      kind: 'set-model',
      modelUrl: '/models/resume.onnx',
      inputSize: 512,
      outputIsProbability: true,
      modelId: 'resume',
    });
    await waitForPost(w.posted, (m) => m.kind === 'error');

    w.send({
      kind: 'set-model',
      modelUrl: '/models/resume.onnx',
      inputSize: 512,
      outputIsProbability: true,
      modelId: 'resume',
    });
    await waitForPost(w.posted, (m) => m.kind === 'load-time');

    expect(ranges[0]).toBeUndefined();
    expect(ranges[1]).toBe(`bytes=${MODEL_BYTES}-`);
  });
});

describe('inference worker — manifest hash and cache revision', () => {
  it('accepts bytes that match the manifest sha', async () => {
    await clearModelCacheDb();
    const w = makeWorker({ hasGpu: false, indexedDBMock: fakeIndexedDb });

    w.send({
      kind: 'set-model',
      modelUrl: '/models/sha.onnx',
      sha256: ZERO_SHA256,
      inputSize: 512,
      outputIsProbability: true,
      modelId: 'sha',
    });
    await waitForPost(w.posted, (m) => m.kind === 'load-time');
    await waitForPersisted(w);

    expect(w.posted.some((m) => m.kind === 'error')).toBe(false);
  });

  it('rejects bytes that do not match the manifest sha', async () => {
    await clearModelCacheDb();
    const w = makeWorker({ hasGpu: false, indexedDBMock: fakeIndexedDb });

    w.send({
      kind: 'set-model',
      modelUrl: '/models/sha.onnx',
      sha256: '0'.repeat(64),
      inputSize: 512,
      outputIsProbability: true,
      modelId: 'sha',
    });
    await waitForPost(w.posted, (m) => m.kind === 'error');

    const err = w.posted.find((m) => m.kind === 'error') as
      | (WorkerMessage & { message?: string })
      | undefined;
    expect(err?.message).toMatch(/SHA-256/);
    expect(w.posted.some((m) => m.kind === 'load-time')).toBe(false);
  });

  it('does not reuse a cached model from a different manifest revision', async () => {
    await clearModelCacheDb();
    const first = makeWorker({ hasGpu: false, indexedDBMock: fakeIndexedDb });
    first.send({
      kind: 'set-model',
      modelUrl: '/models/sha.onnx',
      sha256: ZERO_SHA256,
      inputSize: 512,
      outputIsProbability: true,
      modelId: 'sha',
    });
    await waitForPost(first.posted, (m) => m.kind === 'load-time');
    await waitForPersisted(first);

    // Same URL, new revision: the old record must not satisfy the new key.
    const second = makeWorker({ hasGpu: false, indexedDBMock: fakeIndexedDb });
    second.send({
      kind: 'set-model',
      modelUrl: '/models/sha.onnx',
      sha256: '1'.repeat(64),
      inputSize: 512,
      outputIsProbability: true,
      modelId: 'sha',
    });
    await waitForPost(second.posted, (m) => m.kind === 'error');

    expect(second.fetchedUrls).toContain('/models/sha.onnx');
    const err = second.posted.find((m) => m.kind === 'error') as
      | (WorkerMessage & { message?: string })
      | undefined;
    expect(err?.message).toMatch(/SHA-256/);
  });
});

describe('inference worker — direct asset transport and single IDB writer', () => {
  it('fetches the direct asset URL first and keys the IDB record by the manifest URL', async () => {
    await clearModelCacheDb();
    const w = makeWorker({ hasGpu: false, indexedDBMock: fakeIndexedDb });
    const direct = 'https://cdn.example.com/models/direct.onnx';

    w.send({
      kind: 'set-model',
      modelUrl: '/models/direct.onnx',
      directModelUrl: direct,
      sha256: ZERO_SHA256,
      inputSize: 512,
      outputIsProbability: true,
      modelId: 'direct',
    });
    await waitForPost(w.posted, (m) => m.kind === 'load-time');
    await waitForPersisted(w);

    expect(w.fetchedUrls).toEqual([direct]);
    const models = await readStore('models');
    expect(models).toHaveLength(1);
    expect(models[0].url).toBe(`/models/direct.onnx#${ZERO_SHA256}`);
    expect(models[0].verified).toBe(true);
    expect(await readStore('partial')).toHaveLength(0);

    const load = w.posted.find((m) => m.kind === 'load-time') as
      | (WorkerMessage & { sha256?: string; verified?: boolean })
      | undefined;
    expect(load?.sha256).toBe(ZERO_SHA256);
    expect(load?.verified).toBe(true);
  });

  it('loads the direct model from IDB on a second visit without a network request', async () => {
    await clearModelCacheDb();
    const direct = 'https://cdn.example.com/models/direct.onnx';
    const first = makeWorker({ hasGpu: false, indexedDBMock: fakeIndexedDb });
    first.send({
      kind: 'set-model',
      modelUrl: '/models/direct.onnx',
      directModelUrl: direct,
      sha256: ZERO_SHA256,
      inputSize: 512,
      outputIsProbability: true,
      modelId: 'direct',
    });
    await waitForPost(first.posted, (m) => m.kind === 'load-time');
    await waitForPersisted(first);

    const seen: string[] = [];
    const second = makeWorker({
      hasGpu: false,
      indexedDBMock: fakeIndexedDb,
      fetchMock: async (url: string) => {
        seen.push(url);
        return fakeResponse(MODEL_BYTES);
      },
    });
    second.send({
      kind: 'set-model',
      modelUrl: '/models/direct.onnx',
      directModelUrl: direct,
      sha256: ZERO_SHA256,
      inputSize: 512,
      outputIsProbability: true,
      modelId: 'direct',
    });
    await waitForPost(second.posted, (m) => m.kind === 'load-time');

    expect(seen).toEqual([]);
    expect(second.posted.some((m) => m.kind === 'loading-progress' && m.stage === 'cache-hit')).toBe(
      true,
    );
    const secondLoad = second.posted.find((m) => m.kind === 'load-time') as
      | (WorkerMessage & { verified?: boolean })
      | undefined;
    expect(secondLoad?.verified).toBe(true);
  });

  it('falls back to the same-origin URL when the direct fetch fails', async () => {
    await clearModelCacheDb();
    const direct = 'https://cdn.example.com/models/fallback.onnx';
    const seen: string[] = [];
    const w = makeWorker({
      hasGpu: false,
      indexedDBMock: fakeIndexedDb,
      fetchMock: async (url: string) => {
        seen.push(url);
        if (url === direct) throw new TypeError('Failed to fetch');
        return fakeResponse(MODEL_BYTES);
      },
    });

    w.send({
      kind: 'set-model',
      modelUrl: '/models/fallback.onnx',
      directModelUrl: direct,
      sha256: ZERO_SHA256,
      inputSize: 512,
      outputIsProbability: true,
      modelId: 'fallback',
    });
    await waitForPost(w.posted, (m) => m.kind === 'load-time');
    await waitForPersisted(w);

    expect(seen).toEqual([direct, '/models/fallback.onnx']);
    const models = await readStore('models');
    expect(models).toHaveLength(1);
    expect(models[0].url).toBe(`/models/fallback.onnx#${ZERO_SHA256}`);
  });
});
