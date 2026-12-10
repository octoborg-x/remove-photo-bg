# Model Registry

This document describes the model registry for SmartCut AI Background Remover.

## Registry Overview

The model registry (`src/features/model-registry/`) contains all production models with full provenance, quality metrics, and status tracking.

## Models

### Free Tier

| Model | ID | Input | Output | Status | Runtime |
|-------|----|-------|--------|--------|---------|
| BiRefNet-Lite | `birefnet-lite-512-int8` | 512×512 | Binary Mask | ✅ Approved | WebGPU, WASM |

### VIP Tier (Candidate)

| Model | ID | Input | Output | Status | Runtime |
|-------|----|-------|--------|--------|---------|
| BiRefNet HR Matting | `birefnet-hr-matting` | 2048×2048 | Alpha Matte | 🟡 Candidate | Remote |
| BEN2 Base | `ben2-base` | 1024×1024 | Alpha Matte | 🟡 Candidate | Remote |
| BiRefNet-V2 DIS5K | `birefnet-v2-dis5k` | 1024×1024 | Binary Mask | 🟡 Candidate | Remote |
| BiRefNet-V2 Lite DIS5K | `birefnet-v2-lite-dis5k` | 1024×1024 | Binary Mask | 🟡 Candidate | Remote |

### Excluded

| Model | Reason |
|-------|--------|
| BEN3 | Public repo releases only hypothesis-generator stage; headline score applies to non-public full pipeline |

## Model Definition Schema

Every model entry contains:

```typescript
interface ModelDefinition {
  id: string;
  displayName: string;
  tier: "free" | "vip";
  task: "background-removal" | "portrait-matting" | "general-segmentation";
  sourceRepo: string;
  sourceRevision: string;
  artifactUrl: string;
  sha256: string;
  license: string;
  inputWidth: number;
  inputHeight: number;
  outputType: "alpha-matte" | "mask";
  runtimeSupport: Array<"webgpu" | "wasm" | "remote">;
  trainedOn: string | null;
  trainingDataset: string | null;
  qualityMetrics: QualityMetric[];
  status: "candidate" | "testing" | "approved" | "deprecated";
}
```

## Quality Metrics

Each quality metric includes:
- **Metric name** (e.g., MAE, S-measure, FPS)
- **Value** (numeric)
- **Dataset** (e.g., DIS5K, DIS-TE1-4)
- **Source URL** (paper or benchmark reference)
- **Variant Specific** (whether metric applies to this exact variant)
- **Hardware Context** (GPU, resolution, when relevant)

## Model Status Lifecycle

```
candidate → testing → approved → deprecated
```

- **Candidate**: Source/license/artifact review incomplete
- **Testing**: Loaded in reproducible harness; evaluation ongoing
- **Approved**: License, integrity, compatibility, quality, regression tests passed
- **Deprecated**: Retained for reproducibility; not selectable by new users

## Usage

```typescript
import { modelRegistry } from '@/features/model-registry';

// Get models available to user
const models = modelRegistry.getAvailableForUser('vip'); // or 'free'

// Check if specific model available
const canUse = modelRegistry.isAvailable('birefnet-hr-matting', 'vip');

// Get manifest for frontend
const manifest = modelRegistry.getManifest();
```

## Adding New Models

1. Add model definition to `src/features/model-registry/types.ts`
2. Run acceptance tests: `npm run test:model-acceptance`
3. Update status to `testing` during evaluation
4. Update to `approved` after all tests pass
5. Regenerate manifest

## Verification Checklist

Before promoting to `approved`:

- [ ] SHA256 verified against artifact
- [ ] License confirmed (MIT for all current models)
- [ ] Input/output dimensions validated
- [ ] Alpha/mask output correctly interpreted
- [ ] Sample categories tested (portrait, hair/fur, product, etc.)
- [ ] Latency/memory measured on target hardware
- [ ] WebGPU/WASM/Remote paths tested
- [ ] Compared against free model and prior revision
- [ ] VIP gating enforced server-side
- [ ] BEN3 excluded from registry