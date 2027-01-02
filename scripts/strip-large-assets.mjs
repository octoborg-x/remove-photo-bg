// Removes model weights from the deployment bundle and enforces Cloudflare's
// per-asset size cap. The model is served from the Hugging Face asset origin
// (VITE_ASSET_BASE), and the service worker fetches and caches it for browser
// inference.
//
// The CPU WASM runtime (`ort-wasm-simd-threaded.wasm`, 13.3 MiB) stays: it fits
// under the cap and must be same-origin for the threaded runtime (see
// fetch-models.mjs). The WebGPU runtime (`ort-wasm-simd-threaded.jsep.wasm`,
// 26.5 MiB) is over the cap, so it is dropped here and served from R2 by the
// Worker (`src/worker/runtime-assets.ts`, uploaded by `npm run models:upload`).
//
// Run after `vite build`; wired into `npm run cf:build`.
import { rmSync, existsSync, statSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = resolve(ROOT, 'dist');

if (!existsSync(DIST)) {
  console.error('dist/ not found — run `vite build` first.');
  process.exit(1);
}

// Model weights always leave the bundle; the CPU WASM runtime and the app shell
// stay.
const TARGETS = ['models'];
for (const dir of TARGETS) {
  const path = resolve(DIST, dir);
  if (!existsSync(path)) continue;
  rmSync(path, { recursive: true, force: true });
  console.log(`Removed dist/${dir}/`);
}

// Cloudflare Workers static assets: 25 MiB per file. Anything above it is
// dropped with a warning instead of failing the deploy, because the app already
// degrades gracefully when a runtime file is missing.
const MAX_ASSET = 25 * 1024 * 1024;

function walk(dir) {
  let biggest = { size: 0, path: '' };
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      const inner = walk(full);
      if (inner.size > biggest.size) biggest = inner;
    } else {
      const size = statSync(full).size;
      if (size > biggest.size) biggest = { size, path: full };
    }
  }
  return biggest;
}
function oversized(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) oversized(full, out);
    else if (statSync(full).size > MAX_ASSET) out.push(full);
  }
  return out;
}

for (const file of oversized(DIST)) {
  rmSync(file, { force: true });
  console.log(`Removed ${file.replace(ROOT + '/', '')} (over the 25 MiB asset cap)`);
}

const largest = walk(DIST);
console.log(`Largest remaining file: ${largest.path.replace(ROOT + '/', '')} (${largest.size} bytes)`);
if (largest.size > MAX_ASSET) {
  console.error('ERROR: a deployment asset still exceeds the 25 MiB Cloudflare cap.');
  process.exit(1);
}