# Model Evaluation Log

Structured log of all model evaluation sessions. Each entry captures the exact conditions, results, and comparisons.

---

## Evaluation Entries

### Template

```
## {model_id} - {ISO_timestamp}

- **Model Revision:** {git_sha}
- **Dataset:** {dataset_name} ({version})
- **GPU:** {gpu_type}
- **Duration:** {seconds}s
- **Cold Start:** {ms} ms
- **Warmup:** {count} images, {ms} ms
- **Test Images:** {count}
- **Avg Latency:** {ms} ms
- **p50 Latency:** {ms} ms
- **p95 Latency:** {ms} ms
- **Throughput:** {fps} FPS
- **Peak VRAM:** {mb} MB
- **Peak RAM:** {mb} MB
- **Quality Metrics:**
  - MAE: {value}
  - S-measure: {value}
  - Max F: {value}
- **Errors:** {count}
- **Script Commit:** {git_sha}
- **Artifact SHA256:** {sha256}
```

---

## 2026-01-15: Initial Registry Creation

*No GPU evaluations performed yet. Registry initialized with candidate models.*

### Models Registered (Candidate Status)

| Model | Source Revision | Artifact SHA256 | Status |
|-------|-----------------|-----------------|--------|
| birefnet-lite-512-int8 | main | PLACEHOLDER | approved (free) |
| birefnet-hr-matting | main | PLACEHOLDER | candidate |
| ben2-base | main | PLACEHOLDER | candidate |
| birefnet-v2-dis5k | main | PLACEHOLDER | candidate |
| birefnet-v2-lite-dis5k | main | PLACEHOLDER | candidate |

### Next Steps

1. Obtain HF_TOKEN and run `scripts/hf-inventory.ts`
2. Verify ONNX exports exist for all 4 VIP models
3. Download and SHA256 each artifact
4. Run first GPU test session for `birefnet-v2-dis5k` (default VIP)
5. Update statuses based on results

---

*Log maintained per evaluation session. Do not edit past entries.*