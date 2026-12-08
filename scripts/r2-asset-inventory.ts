#!/usr/bin/env node
/** R2 Asset Inventory Generator
 * 
 * Scans public/ for assets > 25 MiB that must go to R2.
 * Generates inventory.json with path, size, SHA-256, target R2 key.
 * Run: npx tsx scripts/r2-asset-inventory.ts
 */

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const TWENTY_FIVE_MIB = 25 * 1024 * 1024;
const PUBLIC_DIR = resolve('public');
const OUTPUT_FILE = resolve('scripts/r2-asset-inventory.json');

interface AssetEntry {
  localPath: string;
  relativePath: string;
  sizeBytes: number;
  sizeMiB: number;
  sha256: string;
  mimeType: string;
  targetBucket: 'model-assets' | 'user-uploads' | 'user-results';
  targetKey: string;
  publicUrl: string;
  exceedsLimit: boolean;
}

function getMimeType(path: string): string {
  if (path.endsWith('.wasm')) return 'application/wasm';
  if (path.endsWith('.onnx')) return 'application/octet-stream';
  if (path.endsWith('.mjs') || path.endsWith('.js')) return 'application/javascript';
  if (path.endsWith('.json')) return 'application/json';
  if (path.endsWith('.webp')) return 'image/webp';
  if (path.endsWith('.png')) return 'image/png';
  return 'application/octet-stream';
}

function walkDir(dir: string, baseDir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkDir(fullPath, baseDir));
    } else {
      files.push(relative(baseDir, fullPath));
    }
  }
  return files;
}

function computeSha256(filePath: string): string {
  const buffer = readFileSync(filePath);
  return createHash('sha256').update(buffer).digest('hex');
}

async function main(): Promise<void> {
  console.log('Scanning public/ for assets...');
  const files = walkDir(PUBLIC_DIR, PUBLIC_DIR);
  const inventory: AssetEntry[] = [];

  for (const relPath of files) {
    const fullPath = join(PUBLIC_DIR, relPath);
    const stats = statSync(fullPath);
    const sizeBytes = stats.size;
    const sizeMiB = sizeBytes / (1024 * 1024);
    const exceedsLimit = sizeBytes > TWENTY_FIVE_MIB;

    const sha256 = computeSha256(fullPath);
    const mimeType = getMimeType(relPath);

    // Determine target bucket and key
    let targetBucket: AssetEntry['targetBucket'] = 'model-assets';
    const targetKey = relPath;

    if (relPath.startsWith('models/') || relPath.startsWith('wasm/')) {
      targetBucket = 'model-assets';
    } else if (relPath.startsWith('uploads/')) {
      targetBucket = 'user-uploads';
    } else if (relPath.startsWith('results/')) {
      targetBucket = 'user-results';
    }

    // Public URL (will use custom domain in production)
    const publicUrl = `https://models.smartcut-ai.com/${targetKey}`;

    inventory.push({
      localPath: fullPath,
      relativePath: relPath,
      sizeBytes,
      sizeMiB: Math.round(sizeMiB * 100) / 100,
      sha256,
      mimeType,
      targetBucket,
      targetKey,
      publicUrl,
      exceedsLimit,
    });

    const status = exceedsLimit ? '⚠️  EXCEEDS 25 MiB' : 'OK';
    console.log(`  ${relPath}: ${sizeMiB.toFixed(2)} MiB ${status}`);
  }

  // Separate into must-migrate and can-stay
  const mustMigrate = inventory.filter(a => a.exceedsLimit);
  const canStay = inventory.filter(a => !a.exceedsLimit);

  console.log('\n=== SUMMARY ===');
  console.log(`Total assets: ${inventory.length}`);
  console.log(`Must migrate to R2 (>25 MiB): ${mustMigrate.length}`);
  console.log(`Can stay as static assets: ${canStay.length}`);

  if (mustMigrate.length > 0) {
    console.log('\n=== ASSETS REQUIRING R2 MIGRATION ===');
    for (const asset of mustMigrate) {
      console.log(`  ${asset.relativePath} (${asset.sizeMiB} MiB) -> ${asset.targetBucket}/${asset.targetKey}`);
    }
  }

  // Write inventory
  const output = {
    generatedAt: new Date().toISOString(),
    thresholdMiB: 25,
    assets: inventory,
  };

  const { writeFileSync } = await import('node:fs');
  writeFileSync(OUTPUT_FILE, JSON.stringify(output, null, 2));
  console.log(`\nInventory written to ${OUTPUT_FILE}`);
}

main();