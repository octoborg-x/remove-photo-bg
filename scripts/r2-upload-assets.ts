#!/usr/bin/env node
/** R2 Asset Uploader
 * 
 * Uploads assets from inventory.json to R2 buckets.
 * Requires: wrangler login, R2 buckets created, CLOUDFLARE_API_TOKEN set
 * Run: npx tsx scripts/r2-upload-assets.ts [--dry-run]
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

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

interface Inventory {
  generatedAt: string;
  thresholdMiB: number;
  assets: AssetEntry[];
}

async function uploadToR2(
  bucket: string,
  key: string,
  filePath: string,
  mimeType: string,
  dryRun: boolean
): Promise<{ success: boolean; etag?: string; error?: string }> {
  if (dryRun) {
    console.log(`  [DRY RUN] Would upload ${filePath} -> ${bucket}/${key} (${mimeType})`);
    return { success: true };
  }

  // Use wrangler r2 put command
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync('wrangler', [
    'r2', 'object', 'put',
    `${bucket}/${key}`,
    '--file', filePath,
    '--content-type', mimeType,
    '--remote'
  ], { encoding: 'utf8', stdio: 'pipe' });

  if (result.status !== 0) {
    return { success: false, error: result.stderr || result.stdout };
  }

  // Extract ETag from output
  const etagMatch = result.stdout.match(/ETag:\s*"([^"]+)"/);
  return { success: true, etag: etagMatch?.[1] };
}

async function verifyUpload(
  bucket: string,
  key: string,
  expectedSha256: string,
  dryRun: boolean
): Promise<boolean> {
  if (dryRun) return true;

  const { spawnSync } = await import('node:child_process');
  const result = spawnSync('wrangler', [
    'r2', 'object', 'get',
    `${bucket}/${key}`,
    '--remote',
    '--output', '-'
  ], { encoding: 'utf8', stdio: 'pipe' });

  if (result.status !== 0) {
    console.error(`  Verification failed: ${result.stderr}`);
    return false;
  }

  const { createHash } = await import('node:crypto');
  const actualSha256 = createHash('sha256').update(result.stdout).digest('hex');
  return actualSha256 === expectedSha256;
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const inventoryPath = resolve('scripts/r2-asset-inventory.json');

  if (dryRun) {
    console.log('=== DRY RUN MODE ===\n');
  }

  // Load inventory
  const inventory: Inventory = JSON.parse(readFileSync(inventoryPath, 'utf8'));
  const mustMigrate = inventory.assets.filter(a => a.exceedsLimit);

  if (mustMigrate.length === 0) {
    console.log('No assets require R2 migration.');
    return;
  }

  console.log(`Uploading ${mustMigrate.length} assets to R2...\n`);

  let successCount = 0;
  let failCount = 0;

  for (const asset of mustMigrate) {
    console.log(`Uploading: ${asset.relativePath} (${asset.sizeMiB} MiB)`);
    
    const uploadResult = await uploadToR2(
      `remove-bg-${asset.targetBucket}`,
      asset.targetKey,
      asset.localPath,
      asset.mimeType,
      dryRun
    );

    if (!uploadResult.success) {
      console.error(`  ❌ FAILED: ${uploadResult.error}`);
      failCount++;
      continue;
    }

    console.log(`  ✅ Uploaded (ETag: ${uploadResult.etag || 'unknown'})`);

    // Verify
    const verified = await verifyUpload(
      `remove-bg-${asset.targetBucket}`,
      asset.targetKey,
      asset.sha256,
      dryRun
    );

    if (verified) {
      console.log(`  ✅ Verified (SHA-256 match)`);
      successCount++;
    } else {
      console.error(`  ❌ VERIFICATION FAILED: SHA-256 mismatch`);
      failCount++;
    }
  }

  console.log(`\n=== SUMMARY ===`);
  console.log(`Successful: ${successCount}`);
  console.log(`Failed: ${failCount}`);

  if (failCount > 0) {
    process.exit(1);
  }
}

main().catch(console.error);