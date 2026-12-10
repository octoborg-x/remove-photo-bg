# Unit Economics

Cost analysis and pricing assumptions for SmartCut AI Background Remover.

**Last Updated:** 2026-01-15
**Calculation Date:** 2026-01-15
**Status:** Preliminary - requires actual measurements

---

## Cost Components (Per Successful Image)

```
C_image = C_inference + C_input_storage + C_output_storage + C_R2_operations + C_egress + C_queue + C_retry + C_payment + C_other
```

### 1. Inference Cost (C_inference)

#### GPU Inference (Remote VIP Models)

| Model | Input | GPU | Measured Latency | GPU Cost/hr | C_inference/image |
|-------|-------|-----|------------------|-------------|-------------------|
| birefnet-hr-matting | 2048² | T4 | TBD | $0.40/hr | TBD |
| ben2-base | 1024² | T4 | TBD | $0.40/hr | TBD |
| birefnet-v2-dis5k | 1024² | T4 | TBD | $0.40/hr | TBD |
| birefnet-v2-lite-dis5k | 1024² | T4 | TBD | $0.40/hr | TBD |

**Formula:**
```
C_inference = (GPU_cost_per_sec × measured_sec_per_image) + amortized_model_load + allocated_idle_cost
```

#### Local Inference (Free Model)
- **Cost:** $0 (runs on user's device)
- **Constraint:** 512×512, int8, WASM/WebGPU only

### 2. Storage Costs

| Component | Provider | Cost | Calculation |
|-----------|----------|------|-------------|
| C_input_storage | R2 | $0.015/GB/mo | ~5MB/image × 30 days = $0.000002 |
| C_output_storage | R2 | $0.015/GB/mo | ~2MB/image × 30 days = $0.000001 |
| C_R2_operations | R2 | $4.50/M Class A, $0.36/M Class B | ~10 ops/image = $0.00005 |

### 3. Delivery Costs

| Component | Provider | Cost |
|-----------|----------|------|
| C_egress | Cloudflare R2 | $0 (free egress) |
| C_queue | Cloudflare Queues | $0.40/M requests + $0.001/M GB-hr |
| C_worker | Cloudflare Workers | $0.50/M requests (first 10M free) |

### 4. Risk Allowances

| Component | Assumption | Cost |
|-----------|------------|------|
| C_retry | 2% retry rate | 2× C_inference |
| C_failure | 0.5% failure (refund) | 0.5% × price |
| C_fraud | 0.1% chargeback | 0.1% × price + $15 fee |

### 5. Payment Processing

| Provider | Fee Structure | Effective Rate |
|----------|---------------|----------------|
| PayPal | 3.49% + $0.49 (US) | ~4-5% |
| PayPal International | +1.5% cross-border | ~5.5-6.5% |

---

## Cost Floor Calculation

```
minimum_net_revenue_per_image = C_image / (1 - target_gross_margin)
```

### Assumptions

| Parameter | Value |
|-----------|-------|
| Target Gross Margin | 70% |
| Payment Fee (avg) | 5% |
| Refund/Chargeback Rate | 1% |
| Currency Buffer | 2% |

### Example: VIP Model at 1024² on T4

| Component | Cost/Image |
|-----------|------------|
| C_inference (est. 500ms @ $0.40/hr) | $0.000056 |
| C_storage (input+output+ops) | $0.000008 |
| C_queue + C_worker | $0.000001 |
| C_retry (2%) | $0.000001 |
| **Subtotal** | **$0.000066** |
| + Payment fees (5%) | $0.000069 |
| + Refund buffer (1%) | $0.000070 |
| + Currency (2%) | $0.000071 |
| **C_image** | **~$0.000071** |
| **Min Revenue @ 70% margin** | **$0.00024** |

**Conclusion:** GPU inference cost is negligible at scale. Fixed costs dominate.

---

## Fixed Costs (Monthly)

| Component | Cost |
|-----------|------|
| Cloudflare Workers (10M req) | $0 (free tier) |
| Cloudflare R2 (100GB) | $1.50 |
| Cloudflare Queues | $0 (low volume) |
| Cloudflare D1 | $0 (free tier) |
| Domain (smartcut-ai.com) | ~$1/mo |
| PayPal account | $0 |
| **Total Fixed** | **~$2.50/mo** |

---

## Pricing Scenarios

### Scenario A: Prepaid Credit Packs

| Pack | Images | Price | $/image | Margin @ C_image=$0.00007 |
|------|--------|-------|---------|---------------------------|
| Starter | 50 | $4.99 | $0.10 | 99.9% |
| Standard | 200 | $14.99 | $0.075 | 99.9% |
| Pro | 1000 | $59.99 | $0.06 | 99.9% |

### Scenario B: Subscription

| Plan | Monthly | Included | Overage | Effective $/img (at quota) |
|------|---------|----------|---------|---------------------------|
| VIP Monthly | $9.99 | 500 | $0.03 | $0.02 |
| VIP Yearly | $99 | 6000 | $0.02 | $0.0165 |

### Scenario C: Pay-per-image (Usage-based)

| Tier | Price/Image | Min Purchase |
|------|-------------|--------------|
| Standard | $0.05 | 10 images ($0.50) |
| Bulk | $0.03 | 500 images ($15) |

---

## Value Ceiling Analysis

### Customer Willingness to Pay

| Segment | Time Saved/Image | Hourly Rate | Max Price/Image |
|---------|------------------|-------------|-----------------|
| Pro Photographer | 5 min | $50/hr | $4.17 |
| E-commerce Seller | 2 min | $30/hr | $1.00 |
| Social Media Creator | 3 min | $20/hr | $1.00 |
| Casual User | 10 min | $15/hr | $2.50 |

### Competitive Benchmarks

| Service | Model | Pricing |
|---------|-------|---------|
| remove.bg | Cloud | $0.20-$0.90/img |
| Adobe Express | Cloud | Included in CC ($20/mo) |
| Canva Pro | Cloud | Included ($12/mo) |
| PhotoRoom | Cloud | $0.05-$0.15/img (API) |
| Local tools (free) | Local | $0 |

---

## Recommended Structure to Test

1. **Free Tier**: Unlimited local processing (512px, int8) - $0
2. **Credit Packs**: Prepaid, no expiration
   - 100 credits: $7.99 ($0.08/img)
   - 500 credits: $29.99 ($0.06/img)
   - 2000 credits: $99.99 ($0.05/img)
3. **Subscription** (only if recurring value proven):
   - $9.99/mo for 500 credits + batch/automation
   - Yearly: $99 for 6000 credits

### Credit Weights by Model

| Model | Credits/Image |
|-------|---------------|
| birefnet-lite (free) | 0 (free) |
| birefnet-v2-lite | 1 |
| ben2-base | 2 |
| birefnet-v2-dis5k | 2 |
| birefnet-hr-matting | 4 |

---

## Sensitivity Analysis

| Variable | Base | -50% | +50% | Impact on $/img |
|----------|------|------|------|-----------------|
| GPU Cost/hr | $0.40 | $0.20 | $0.60 | ±$0.00003 |
| Latency | 500ms | 250ms | 750ms | ±$0.00003 |
| Payment Fee | 5% | 3% | 7% | ±$0.000001 |
| Retry Rate | 2% | 1% | 5% | ±$0.000001 |
| Volume (images/mo) | 10000 | 5000 | 50000 | Fixed cost spread |

---

## Measurement Checklist (Before Final Pricing)

- [ ] Measure actual latency for each model on T4/L4
- [ ] Measure cold start + warmup
- [ ] Measure peak VRAM/RAM
- [ ] Measure R2 upload/download latency
- [ ] Measure Queue/Worker overhead
- [ ] Test PayPal fee structure for Morocco seller
- [ ] Survey 20+ target users for WTP
- [ ] Run conversion test at 3 price points

---

## Next Steps

1. Run GPU evaluation protocol for each VIP model
2. Populate actual latency/VRAM numbers
3. Calculate true C_inference
4. Finalize credit weights
5. Set up pricing experiment (A/B test)
6. Document in `docs/business/PRICING_EXPERIMENTS.md`