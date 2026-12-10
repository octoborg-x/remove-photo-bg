#!/usr/bin/env node
/** Hugging Face Model Inventory Scanner
 * 
 * Discovers existing HF repos, revisions, files, licenses, and Space configs.
 * Requires: HF_TOKEN with repo.read access
 * Run: npx tsx scripts/hf-inventory.ts
 */

import { HfInference } from '@huggingface/inference';
import { resolve } from 'node:path';
import { writeFileSync } from 'node:fs';

interface HFRepo {
  repoId: string;
  private: boolean;
  gated: boolean;
  disabled: boolean;
  lastModified: string;
  tags: string[];
  siblings: Array<{
    rfilename: string;
    size: number;
    lfs?: { size: number };
    blobId?: string;
  }>;
  cardData?: {
    license?: string;
    tags?: string[];
    modelIndex?: Array<{
      name: string;
      results: Array<{
        task: { name: string; type: string };
        dataset: { name: string; type: string };
        metrics: Array<{ name: string; type: string; value: number; verified: boolean }>;
      }>;
    }>;
    library_name?: string;
  };
}

interface HFSpace {
  id: string;
  title: string;
  owner: string;
  private: boolean;
  gpu?: string;
  sdk: string;
  runtime: {
    stage: string;
    hardware: string;
  };
  lastModified: string;
}

interface InventoryResult {
  generatedAt: string;
  organization: string;
  repos: HFRepo[];
  spaces: HFSpace[];
  modelCandidates: Array<{
    repoId: string;
    suggestedName: string;
    reason: string;
  }>;
}

async function main(): Promise<void> {
  const token = process.env.HF_TOKEN;
  if (!token) {
    console.error('ERROR: HF_TOKEN environment variable required');
    console.error('Get token from: https://huggingface.co/settings/tokens');
    process.exit(1);
  }

  const hf = new HfInference(token);
  
  // Get authenticated user to find org
  const user = await hf.whoami();
  const org = user.name; // or user.orgs[0] if part of org
  console.log(`Authenticated as: ${org}`);

  // List repos in org
  const repos = await hf.listRepos({ author: org, repoType: 'model' });
  console.log(`Found ${repos.length} model repos in ${org}`);

  const repoDetails: HFRepo[] = [];
  const modelCandidates: InventoryResult['modelCandidates'] = [];

  for (const repo of repos) {
    try {
      const info = await hf.repoInfo({ repo: repo.id, repoType: 'model' });
      repoDetails.push(info as HFRepo);

      // Check if matches our VIP model patterns
      const repoName = repo.id.split('/').pop() || '';
      if (repoName.includes('birefnet') || repoName.includes('ben2') || repoName.includes('BEN2')) {
        modelCandidates.push({
          repoId: repo.id,
          suggestedName: repoName.toLowerCase().replace(/[^a-z0-9]/g, '-'),
          reason: 'Matches VIP model pattern (BiRefNet/BEN2)',
        });
      }
    } catch (e) {
      console.warn(`Failed to get info for ${repo.id}: ${e}`);
    }
  }

  // List spaces
  const spaces = await hf.listRepos({ author: org, repoType: 'space' });
  const spaceDetails: HFSpace[] = [];
  
  for (const space of spaces) {
    try {
      const info = await hf.repoInfo({ repo: space.id, repoType: 'space' });
      spaceDetails.push(info as HFSpace);
    } catch (e) {
      console.warn(`Failed to get space info for ${space.id}: ${e}`);
    }
  }

  const result: InventoryResult = {
    generatedAt: new Date().toISOString(),
    organization: org,
    repos: repoDetails,
    spaces: spaceDetails,
    modelCandidates,
  };

  const outputPath = resolve('scripts/hf-inventory.json');
  writeFileSync(outputPath, JSON.stringify(result, null, 2));
  console.log(`\nInventory written to ${outputPath}`);
  console.log(`\n=== SUMMARY ===`);
  console.log(`Organization: ${org}`);
  console.log(`Model repos: ${repoDetails.length}`);
  console.log(`Spaces: ${spaceDetails.length}`);
  console.log(`Model candidates for migration: ${modelCandidates.length}`);
  
  for (const c of modelCandidates) {
    console.log(`  - ${c.repoId} -> ${c.suggestedName} (${c.reason})`);
  }
}

main().catch(console.error);