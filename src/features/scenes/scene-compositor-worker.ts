// Module worker entry for scene compositing. It draws one frame on an
// OffscreenCanvas and transfers the result back as an ImageBitmap. All drawing
// lives in scene-render.ts, which the main-thread fallback uses too.

import { createOffscreenSurface, drawScene } from './scene-render';
import type { SceneWorkerRequest } from './compositor';

self.onmessage = (event: MessageEvent<SceneWorkerRequest>) => {
  const msg = event.data;
  if (!msg || msg.kind !== 'render') return;
  try {
    const surface = createOffscreenSurface(msg.width, msg.height);
    drawScene(
      surface.ctx,
      {
        width: msg.width,
        height: msg.height,
        product: msg.product,
        productWidth: msg.product.width,
        productHeight: msg.product.height,
        background: msg.background,
        backgroundWidth: msg.background?.width ?? 0,
        backgroundHeight: msg.background?.height ?? 0,
        placement: msg.placement,
        adjustments: msg.adjustments,
        shadow: msg.shadow,
        backdrop: msg.backdrop,
        transparent: msg.transparent,
        effects: msg.effects,
        hideProduct: msg.hideProduct === true,
      },
      createOffscreenSurface,
    );
    const bitmap = (surface.canvas as OffscreenCanvas).transferToImageBitmap();
    self.postMessage({ kind: 'rendered', jobId: msg.jobId, bitmap }, [bitmap]);
  } catch (err) {
    self.postMessage({
      kind: 'error',
      jobId: msg.jobId,
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    msg.product.close();
    msg.background?.close();
  }
};
