// Main-thread client for scene compositing.
//
// Runs the draw in the module worker (OffscreenCanvas) when the browser supports
// it, and falls back to the identical `drawScene` on the main thread otherwise.
// The worker owns its OffscreenCanvas, so the UI thread never blocks on a
// full-resolution export.

import type { ScenePlacement, SceneShadow } from './catalog';
import type { SceneAdjustments } from './placement';
import type { SceneEffectsState } from './effects/effect-types';
import { createCanvasSurface, drawScene } from './scene-render';

export type SceneImage = ImageBitmap | HTMLImageElement | HTMLCanvasElement | OffscreenCanvas;

export interface SceneComposeRequest {
  width: number;
  height: number;
  /** Any transparent product cut-out; the compositor never rewrites its alpha. */
  product: SceneImage;
  background: SceneImage | null;
  placement: ScenePlacement;
  adjustments: SceneAdjustments;
  shadow: SceneShadow;
  backdrop: string;
  transparent: boolean;
  effects: SceneEffectsState;
  hideProduct?: boolean;
}

export interface SceneComposeResult {
  mode: 'worker' | 'main';
  /** Wall-clock time of the draw, for the console/status line. */
  ms: number;
}

export interface SceneWorkerRequest {
  kind: 'render';
  jobId: number;
  width: number;
  height: number;
  product: ImageBitmap;
  background: ImageBitmap | null;
  placement: ScenePlacement;
  adjustments: SceneAdjustments;
  shadow: SceneShadow;
  backdrop: string;
  transparent: boolean;
  effects: SceneEffectsState;
  hideProduct?: boolean;
}

/** How long a worker render gets before the main thread takes over. */
export const SCENE_COMPOSE_TIMEOUT_MS = 15000;

/** True when a module worker with OffscreenCanvas can be constructed. */
export function sceneWorkerSupported(): boolean {
  if (
    typeof Worker === 'undefined' ||
    typeof OffscreenCanvas === 'undefined' ||
    typeof createImageBitmap === 'undefined' ||
    typeof URL === 'undefined'
  ) {
    return false;
  }
  let url: string | null = null;
  try {
    url = URL.createObjectURL(new Blob(['export {};'], { type: 'text/javascript' }));
    const probe = new Worker(url, { type: 'module' });
    probe.terminate();
    return true;
  } catch {
    return false;
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

interface PendingJob {
  resolve: (bitmap: ImageBitmap) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

class SceneWorkerClient {
  private worker: Worker | null = null;
  private broken = false;
  private nextJobId = 1;
  private pending = new Map<number, PendingJob>();

  private ensureWorker(): Worker | null {
    if (this.broken) return null;
    if (this.worker) return this.worker;
    try {
      const worker = new Worker(new URL('./scene-compositor-worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (e: MessageEvent) => this.onMessage(e);
      worker.onerror = (e) => this.failAll(new Error(e.message || 'Scene compositor worker failed'));
      this.worker = worker;
      return worker;
    } catch {
      this.broken = true;
      return null;
    }
  }

  private onMessage(e: MessageEvent): void {
    const msg = e.data as {
      kind?: string;
      jobId?: number;
      bitmap?: ImageBitmap;
      message?: string;
    };
    if (typeof msg?.jobId !== 'number') return;
    const job = this.pending.get(msg.jobId);
    if (!job) {
      msg.bitmap?.close();
      return;
    }
    this.pending.delete(msg.jobId);
    clearTimeout(job.timer);
    if (msg.kind === 'rendered' && msg.bitmap) job.resolve(msg.bitmap);
    else job.reject(new Error(msg.message || 'Scene compositing failed'));
  }

  private failAll(err: Error): void {
    this.broken = true;
    for (const job of this.pending.values()) {
      clearTimeout(job.timer);
      job.reject(err);
    }
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
  }

  render(request: Omit<SceneWorkerRequest, 'kind' | 'jobId'>): Promise<ImageBitmap> {
    const worker = this.ensureWorker();
    if (!worker) return Promise.reject(new Error('No scene compositor worker'));
    const jobId = this.nextJobId++;
    return new Promise<ImageBitmap>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(jobId);
        reject(new Error('The scene compositor did not respond in time'));
      }, SCENE_COMPOSE_TIMEOUT_MS);
      this.pending.set(jobId, { resolve, reject, timer });
      try {
        // No transfer list: the ImageBitmaps are cloned, so the caller's cached
        // background stays valid for the next frame.
        worker.postMessage({ kind: 'render', jobId, ...request } satisfies SceneWorkerRequest);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(jobId);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  dispose(): void {
    this.failAll(new Error('Scene compositor disposed'));
    this.broken = false;
  }
}

const client = new SceneWorkerClient();

async function asBitmap(image: SceneImage): Promise<ImageBitmap> {
  if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) return image;
  return createImageBitmap(image as CanvasImageSource);
}

/**
 * Paints one scene frame into `target` at the requested pixel size. Uses the
 * worker when available and always resolves with the path that actually drew.
 * A worker failure falls back to the main thread, so the result is identical.
 */
export async function composeScene(
  target: HTMLCanvasElement,
  request: SceneComposeRequest,
): Promise<SceneComposeResult> {
  target.width = Math.max(1, Math.round(request.width));
  target.height = Math.max(1, Math.round(request.height));
  const started = performance.now();

  if (sceneWorkerSupported()) {
    let productBitmap: ImageBitmap | null = null;
    let backgroundBitmap: ImageBitmap | null = null;
    let productOwned = false;
    let backgroundOwned = false;
    try {
      productBitmap = await asBitmap(request.product);
      productOwned = productBitmap !== request.product;
      if (request.background) {
        backgroundBitmap = await asBitmap(request.background);
        backgroundOwned = backgroundBitmap !== request.background;
      }
      const rendered = await client.render({
        width: target.width,
        height: target.height,
        product: productBitmap,
        background: backgroundBitmap,
        placement: request.placement,
        adjustments: request.adjustments,
        shadow: request.shadow,
        backdrop: request.backdrop,
        transparent: request.transparent,
        effects: request.effects,
        hideProduct: request.hideProduct === true,
      });
      const ctx = target.getContext('2d');
      if (!ctx) throw new Error('Could not create a 2D canvas context');
      ctx.clearRect(0, 0, target.width, target.height);
      ctx.drawImage(rendered, 0, 0);
      rendered.close();
      return { mode: 'worker', ms: performance.now() - started };
    } catch {
      // Fall through to the main-thread path.
    } finally {
      if (productOwned) productBitmap?.close();
      if (backgroundOwned) backgroundBitmap?.close();
    }
  }

  const ctx = target.getContext('2d');
  if (!ctx) throw new Error('Could not create a 2D canvas context');
  drawScene(
    ctx,
    {
      width: target.width,
      height: target.height,
      product: request.product as CanvasImageSource,
      productWidth: request.product.width,
      productHeight: request.product.height,
      background: request.background as CanvasImageSource | null,
      backgroundWidth: request.background?.width ?? 0,
      backgroundHeight: request.background?.height ?? 0,
      placement: request.placement,
      adjustments: request.adjustments,
      shadow: request.shadow,
      backdrop: request.backdrop,
      transparent: request.transparent,
      effects: request.effects,
      hideProduct: request.hideProduct === true,
    },
    createCanvasSurface,
  );
  return { mode: 'main', ms: performance.now() - started };
}

/** Terminates the worker; the next compose starts a fresh one. */
export function disposeSceneCompositor(): void {
  client.dispose();
}
