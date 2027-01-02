// The WebGPU ONNX Runtime binary, served from R2.
//
// `ort-wasm-simd-threaded.jsep.wasm` is 26.5 MiB, which is over the 25 MiB
// per-file cap Cloudflare applies to Worker static assets. The CPU runtime
// (13.3 MiB) ships in `dist/wasm/` as before; this one is uploaded to the
// private bucket by `npm run models:upload` and streamed from here, so the
// WebGPU path keeps working on the same origin (the threaded runtime needs
// same-origin files under COEP: require-corp).
//
// A 404 is a valid answer: `webGpuRuntimeHosted()` probes this URL and the app
// falls back to the CPU runtime when the binary is not there.

import type { Env } from './env.js';
import { errorResponse } from './http.js';

export const JSEP_WASM_PATH = '/wasm/ort-wasm-simd-threaded.jsep.wasm';
export const JSEP_WASM_KEY = 'wasm/ort-wasm-simd-threaded.jsep.wasm';

const HEADERS = {
  'Content-Type': 'application/wasm',
  // Immutable per deploy: the ORT version is pinned by package.json.
  'Cache-Control': 'public, max-age=604800',
  'Accept-Ranges': 'bytes',
};

export async function serveRuntimeWasm(env: Env, request: Request): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return errorResponse('Method not allowed', 405);
  }
  const head = await env.MODEL_ASSETS.head(JSEP_WASM_KEY);
  if (!head) return errorResponse('Not found', 404);

  if (request.method === 'HEAD') {
    return new Response(null, {
      status: 200,
      headers: { ...HEADERS, 'Content-Length': String(head.size) },
    });
  }

  const object = await env.MODEL_ASSETS.get(JSEP_WASM_KEY);
  if (!object || !('body' in object) || !object.body) return errorResponse('Not found', 404);
  return new Response(object.body as unknown as ReadableStream, {
    headers: { ...HEADERS, 'Content-Length': String(head.size) },
  });
}
