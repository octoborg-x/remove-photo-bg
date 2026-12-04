// Ensures the self-hosted ONNX Runtime WASM binaries and default model exist
// in public/ before dev/build starts. Fast no-op when already present.
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const hasCpuWasm = existsSync(resolve(ROOT, 'public/wasm/ort-wasm-simd-threaded.wasm'));
const hasGpuWasm = existsSync(resolve(ROOT, 'public/wasm/ort-wasm-simd-threaded.jsep.wasm'));
const hasModel = existsSync(resolve(ROOT, 'public/models/model_512_int8_fp16.onnx'));
const skipModels = Boolean(process.env.VITE_ASSET_BASE?.trim()) || process.env.VERCEL === '1';

if (hasCpuWasm && hasGpuWasm && (hasModel || skipModels)) {
  process.exit(0);
}

const fetchScript = resolve(ROOT, 'scripts/fetch-models.mjs');
const args = skipModels || hasModel ? [fetchScript, '--webgpu', '--no-models'] : [fetchScript, '--webgpu'];

try {
  execFileSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' });
} catch (err) {
  if (!args.includes('--no-models')) {
    console.warn('ensure-runtime-assets: model download failed, falling back to WASM-only setup.');
    execFileSync(process.execPath, [fetchScript, '--webgpu', '--no-models'], { cwd: ROOT, stdio: 'inherit' });
  } else {
    throw err;
  }
}
