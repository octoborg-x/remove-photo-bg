# Model Evaluation Protocol

This document defines the standardized evaluation protocol for all models in the SmartCut AI registry.

## Evaluation Principles

1. **Reproducibility**: Fixed dataset version, model revision, preprocessing, postprocessing
2. **Transparency**: All metrics cited with source URL and hardware context
3. **Fairness**: Same protocol for all models; no cherry-picking
4. **Separation**: Evaluation cost ≠ production cost

## Dataset Standards

### Primary Datasets

| Dataset | Version | Images | Use Case | Source |
|---------|---------|--------|----------|--------|
| DIS5K | v1 | 5,000 | General segmentation | [DIS5K](https://github.com/xuebinqin/DIS) |
| DIS-TE1-4 | v1 | 2,000 | Portrait matting | [BiRefNet](https://arxiv.org/abs/2404.09544) |
| DIS-VD | v1 | Variable | General segmentation | [BiRefNet-V2](https://arxiv.org/abs/2611.11272) |
| COD10K | v1 | 10,000 | Camouflaged objects | [COD10K](https://github.com/DengPingFan/COD10K) |
| HRSOD | v1 | Variable | High-resolution SOD | [HRSOD](https://github.com/ZhengPeng7/HRSOD) |

### Dataset Integrity

- Store dataset checksums in `docs/models/dataset-checksums.json`
- Version datasets with git tags or release URLs
- Never modify evaluation datasets after first use

## Evaluation Metrics

### Quality Metrics (Segmentation/Matting)

| Metric | Range | Better | Description |
|--------|-------|--------|-------------|
| MAE (Mean Absolute Error) | [0, 1] | Lower | Pixel-wise difference from ground truth |
| MSE | [0, 1] | Lower | Mean squared error |
| S-measure | [0, 1] | Higher | Structure similarity |
| E-measure | [0, 1] | Higher | Enhanced alignment |
| F-measure (Max/Weighted) | [0, 1] | Higher | Precision-recall harmonic mean |
| IoU | [0, 1] | Higher | Intersection over Union |

### Performance Metrics

| Metric | Unit | Context |
|--------|------|---------|
| Latency (p50/p95/p99) | ms | Per-image inference |
| Throughput | FPS | Images/second |
| Peak VRAM | MB | GPU memory |
| Peak RAM | MB | System memory |
| Cold Start | ms | Model load + init |
| Model Size | MB | Artifact file size |

## Test Protocol (5-Minute GPU Session)

### Pre-Session (Manual)

1. [ ] Confirm test dataset version (check `dataset-checksums.json`)
2. [ ] Confirm model revision (git commit SHA)
3. [ ] Enable GPU in Space settings
4. [ ] Note start time and hardware (from `nvidia-smi`)

### Session Steps

1. **Cold Start** (measure)
   - Start timer
   - Load model with ONNX Runtime (CUDAExecutionProvider)
   - Record cold start time

2. **Warmup** (3-5 images, exclude from metrics)
   - Run fixed small batch
   - Discard timings

3. **Steady-State Evaluation** (20-30 images)
   - Run fixed evaluation dataset subset
   - Record per-image latency
   - Track peak VRAM/RAM via `nvidia-smi` polling

4. **Quality Evaluation** (optional, separate run)
   - Run full dataset with ground truth
   - Compute MAE, S-measure, F-measure, etc.
   - Save predictions for visual inspection

5. **Shutdown**
   - Stop Space
   - Verify GPU billing stops
   - Note end time

### Post-Session

1. Save structured results JSON
2. Update `EVALUATION_LOG.md`
3. Compare against prior revision
4. Document any anomalies

## Acceptance Criteria

### For `approved` Status

| Criterion | Threshold |
|-----------|-----------|
| SHA256 verified | ✅ Exact match |
| License confirmed | ✅ MIT or compatible |
| Input/output dims | ✅ Match spec |
| Alpha range | ✅ [0, 1] for matte, binary for mask |
| Portrait quality | ✅ Subjective pass |
| Hair/fur quality | ✅ Subjective pass |
| Product quality | ✅ Subjective pass |
| Latency (1024²) | < 200ms (VIP), < 100ms (free) |
| Peak VRAM | < 6GB (T4), < 10GB (L4) |
| Failure rate | 0% on test set |
| No BEN3 in registry | ✅ Verified |

## Artifact Management

### Model Artifacts

- Store ONNX files in Hugging Face repos (Git LFS)
- Pin exact revision in `sourceRevision` field
- Verify SHA256 on download
- Keep local cache for reproducibility

### Export Provenance

Track for each artifact:
- Upstream repo + commit
- Export script + version
- ONNX opset version
- Quantization method (if any)
- Conversion date

## Reporting Format

### JSON Result Schema

```json
{
  "model_id": "birefnet-v2-dis5k",
  "model_revision": "abc123",
  "dataset": "dis5k",
  "dataset_version": "v1",
  "gpu_type": "t4",
  "start_time": "2026-01-15T10:00:00Z",
  "end_time": "2026-01-15T10:05:00Z",
  "duration_seconds": 300,
  "cold_start_ms": 1200,
  "warmup_images": 3,
  "warmup_duration_ms": 450,
  "test_images": 20,
  "total_inference_ms": 15000,
  "avg_latency_ms": 750,
  "p50_latency_ms": 720,
  "p95_latency_ms": 890,
  "peak_vram_mb": 3200,
  "peak_ram_mb": 4500,
  "throughput_fps": 1.33,
  "quality_metrics": {
    "mae": 0.023,
    "s_measure": 0.94,
    "max_f": 0.91
  },
  "errors": [],
  "evaluation_script_commit": "def456",
  "artifact_sha256": "sha256:..."
}
```

### Markdown Log Entry

See `EVALUATION_LOG.md` for template.

## CI Integration

### Automated Checks (PR Gate)

- Model manifest validates against schema
- SHA256 placeholders flagged
- License field populated
- BEN3 excluded
- Status transitions require test results

### Manual Gates (Release)

- GPU test results attached to release notes
- Visual comparison screenshots
- Regression test against prior approved model

## Hardware Context Documentation

Always report:

| Field | Example |
|-------|---------|
| GPU Model | NVIDIA T4 / L4 / RTX 5090 |
| GPU Memory | 16GB / 24GB |
| Driver Version | 535.154.05 |
| CUDA Version | 12.2 |
| ONNX Runtime | 1.18.0 |
| Execution Provider | CUDAExecutionProvider |
| Input Resolution | 1024×1024 |
| Batch Size | 1 |

## Cost Attribution

**Evaluation cost ≠ Production cost**

- Evaluation: billed GPU minutes / test images
- Production: `C_inference + C_storage + C_egress + C_queue + C_retry + C_payment`
- Document assumptions in `UNIT_ECONOMICS.md`

## Revision History

| Date | Model | Revision | Status Change | Notes |
|------|-------|----------|---------------|-------|
| 2026-01-15 | All | Initial | candidate | Registry created |

---

*This protocol must be followed for every model evaluation. Deviations require documented justification.*