// Encoding and download helpers for scene exports. The canvas passed in already
// holds the final frame (scene + shadows + product), so this only picks the
// encoder and keeps the chosen resolution.

import { canEncode } from '../background-removal/export-image';
import {
  SCENE_EXPORT_QUALITY,
  sceneFormatInfo,
  type SceneExportFormat,
} from './scene-editor';

/** True when this browser can encode the format; WebP is not universal. */
export function sceneFormatSupported(format: SceneExportFormat): boolean {
  return format === 'webp-scene' ? canEncode('webp') : true;
}

function flattenOnto(canvas: HTMLCanvasElement, backdrop: string): HTMLCanvasElement {
  const flat = document.createElement('canvas');
  flat.width = canvas.width;
  flat.height = canvas.height;
  const ctx = flat.getContext('2d');
  if (!ctx) return canvas;
  ctx.fillStyle = backdrop;
  ctx.fillRect(0, 0, flat.width, flat.height);
  ctx.drawImage(canvas, 0, 0);
  return flat;
}

/**
 * Data URL for a finished scene canvas. Transparency survives PNG/WebP; JPEG is
 * flattened onto the backdrop because the format has no alpha channel.
 */
export function encodeSceneCanvas(
  canvas: HTMLCanvasElement,
  format: SceneExportFormat,
  backdrop: string,
): string {
  const info = sceneFormatInfo(format);
  if (info.mime === 'image/jpeg') {
    return flattenOnto(canvas, backdrop).toDataURL('image/jpeg', SCENE_EXPORT_QUALITY);
  }
  if (info.mime === 'image/webp' && canEncode('webp')) {
    return canvas.toDataURL('image/webp', SCENE_EXPORT_QUALITY);
  }
  return canvas.toDataURL('image/png');
}

/** Starts a download for an encoded image. Uses a data URL, so no object URL leaks. */
export function triggerDownload(dataUrl: string, filename: string): void {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
}
