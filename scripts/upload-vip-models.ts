#!/usr/bin/env node
/** VIP model + runtime uploader
 *
 * Puts two things into the private R2 bucket:
 *
 *  1. The VIP ONNX packs, so the Worker's download gate has something to stream.
 *     The catalogue in src/domain/models/vip-models.ts is the source of truth:
 *     each published artifact is downloaded, its SHA-256 verified, and the bytes
 *     written to `vip/<file>.onnx`.
 *  2. The WebGPU ONNX Runtime binary (`ort-wasm-simd-threaded.jsep.wasm`), which
 *     is over Cloudflare's 25 MiB per-asset cap, so the Worker streams it from
 *     `/wasm/ort-wasm-simd-threaded.jsep.wasm` instead of the static bundle.
 *
 * Requires: wrangler login (or CLOUDFLARE_API_TOKEN), the R2 bucket created.
 * Run: npx tsx scripts/upload-vip-models.ts [--dry-run] [--only=<modelId>] [--env=preview] [--skip-wasm]
 *
 * `wrangler r2 object put` uploads through R2's multipart path, which is how the
 * 471 MB Ultra pack gets in; a single PUT would exceed the 315 MB REST limit.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VIP_MODELS, type VipModelPlan } from '../src/domain/models/vip-models.js';

const DEFAULT_BUCKET = 'smartcutai-models';
const WASM_SOURCE = 'public/wasm/ort-wasm-simd-threaded.jsep.wasm';
const WASM_KEY = 'wasm/ort-wasm-simd-threaded.jsep.wasm';
const PREVIEW_BUCKET = 'smartcutai-models-preview';

function argValue(flag: string): string | null {
  const hit = process.argv.find((arg) => arg.startsWith(`--${flag}=`));
  return hit ? hit.slice(flag.length + 3) : null;
}

const dryRun = process.argv.includes('--dry-run');
const skipWasm = process.argv.includes('--skip-wasm');
const only = argValue('only');
const env = argValue('env');
const bucket = env === 'preview' ? PREVIEW_BUCKET : DEFAULT_BUCKET;

function r2Key(plan: VipModelPlan): string {
  return `vip/${plan.url.slice(plan.url.lastIndexOf('/') + 1)}`;
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function download(url: string): Promise<Uint8Array> {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`GET ${url} → ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

function upload(key: string, filePath: string): void {
  const result = spawnSync(
    'npx',
    [
      'wrangler',
      'r2',
      'object',
      'put',
      `${bucket}/${key}`,
      '--file',
      filePath,
      '--content-type',
      'application/octet-stream',
      '--remote',
    ],
    { stdio: 'inherit' },
  );
  if (result.status !== 0) throw new Error(`wrangler r2 object put exited ${result.status}`);
}

async function main(): Promise<void> {
  const plans = VIP_MODELS.filter((plan) => !only || plan.id === only);
  if (plans.length === 0) {
    console.error(`No VIP model matches --only=${only}`);
    process.exit(1);
  }

  console.log(`Uploading ${plans.length} pack(s) to ${bucket}${dryRun ? ' (dry run)' : ''}`);
  const work = mkdtempSync(join(tmpdir(), 'vip-models-'));
  try {
    for (const plan of plans) {
      const key = r2Key(plan);
      console.log(`\n${plan.id} → ${bucket}/${key}`);
      console.log(`  source ${plan.url}`);
      if (dryRun) {
        console.log(`  [dry run] would download ${plan.weightsBytes} bytes and upload`);
        continue;
      }
      const bytes = await download(plan.url);
      const actual = sha256(bytes);
      if (actual !== plan.sha256) {
        // Never publish bytes that do not match the hash the client verifies.
        throw new Error(`${plan.id}: SHA-256 mismatch\n  expected ${plan.sha256}\n  actual   ${actual}`);
      }
      console.log(`  sha256 verified (${bytes.byteLength} bytes)`);
      const filePath = join(work, key.slice(key.lastIndexOf('/') + 1));
      writeFileSync(filePath, bytes);
      upload(key, filePath);
      console.log('  uploaded');
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  if (!skipWasm) {
    console.log(`\nWebGPU runtime → ${bucket}/${WASM_KEY}`);
    if (!existsSync(WASM_SOURCE)) {
      console.log(`  [skip] ${WASM_SOURCE} is not present — run \`npm run fetch-models\``);
    } else if (dryRun) {
      console.log('  [dry run] would upload the runtime binary');
    } else {
      upload(WASM_KEY, WASM_SOURCE);
      console.log('  uploaded');
    }
  }

  console.log('\nDone.');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
