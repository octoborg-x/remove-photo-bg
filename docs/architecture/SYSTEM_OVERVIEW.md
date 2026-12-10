# System Overview

High-level architecture of SmartCut AI Background Remover.

## Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              CLIENT (Browser)                                │
│  ┌─────────────────────────────────────────────────────────────────────┐    │
│  │                        Studio (React/TypeScript)                     │    │
│  │  ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐      │    │
│  │  │  Photo  │ │  Scene  │ │  Bulk   │ │ Library │ │Social/  │      │    │
│  │  │ (Editor)│ │         │ │         │ │         │ │Automation│      │    │
│  │  └────┬────┘ └────┬────┘ └────┬────┘ └────┬────┘ └────┬────┘      │    │
│  └───────┼───────────┼───────────┼───────────┼───────────┼───────────┘    │
│          │           │           │           │           │                │
│    ┌─────▼─────┐ ┌───▼───┐ ┌─────▼─────┐ ┌───▼───┐ ┌────▼────┐          │
│    │Inference  │ │Scene  │ │Batch      │ │Session│ │Export   │          │
│    │Engine     │ │Compositor│ │Queue     │ │Library│ │Pipeline │          │
│    └─────┬─────┘ └───┬───┘ └─────┬─────┘ └───┬───┘ └────┬────┘          │
└──────────┼───────────┼───────────┼───────────┼───────────┼────────────────┘
           │           │           │           │           │
           ▼           ▼           ▼           ▼           ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                            CLOUDFLARE EDGE                                   │
│                                                                             │
│  ┌──────────────────┐  ┌──────────────┐  ┌─────────────┐  ┌────────────┐  │
│  │   Cloudflare     │  │   Cloudflare │  │  Cloudflare │  │ Cloudflare │  │
│  │   Workers        │  │   R2         │  │   D1        │  │  Queues    │  │
│  │   (API + Worker) │  │   (Storage)  │  │  (Database) │  │  (Async)   │  │
│  └────────┬─────────┘  └──────┬───────┘  └──────┬──────┘  └─────┬──────┘  │
│           │                   │                   │               │         │
│    ┌──────▼──────┐    ┌───────▼───────┐  ┌───────▼───────┐ ┌────▼────┐   │
│    │ /models/*   │    │ model-assets  │  │ users         │ │batch-   │   │
│    │ /wasm/*     │    │ user-uploads  │  │ quotas        │ │jobs     │   │
│    │ /api/v1/*   │    │ user-results  │  │ batch_jobs    │ │         │   │
│    │ /api/webhooks│   │               │  │ uploads       │ │         │   │
│    └─────────────┘    └───────────────┘  │ exports       │ └─────────┘   │
│                                          │ usage_ledger  │               │
│                                          │ webhook_events│               │
│                                          └───────────────┘               │
└─────────────────────────────────────────────────────────────────────────────┘
           │                   │                   │
           ▼                   ▼                   ▼
┌──────────────────┐  ┌──────────────┐  ┌─────────────┐
│  PayPal API      │  │  Hugging Face│  │  Modal (Fut.)│
│  (Billing)       │  │  (Models)    │  │  GPU Inference│
└──────────────────┘  └──────────────┘  └─────────────┘
```

## Component Responsibilities

### Frontend (Studio)
- **Photo Tab (Editor)**: Single-image background removal, crop/resize/retouch
- **Scene Tab**: Product placement on backgrounds with shadows/effects
- **Bulk Tab**: Batch processing queue (5×5 grid)
- **Library Tab**: Session-based history with versions
- **Social Tab**: Multi-format export (platform presets)
- **Automation Tab**: Preset library for batch workflows

### Inference Engine
- **Local (Free)**: ONNX Runtime Web (WASM/WebGPU) - BiRefNet-Lite 512px int8
- **Remote (VIP)**: Cloudflare Worker → Modal/HF Space GPU inference
- **Model Provider Manager**: Runtime selection, fallback, lazy loading

### Cloudflare Worker API
| Route | Purpose |
|-------|---------|
| `GET /models-manifest.json` | Model registry (R2 or static) |
| `GET /models/*, /wasm/*` | Redirect to R2 custom domain |
| `GET /api/v1/entitlement` | User tier + quota check |
| `POST /api/v1/checkout/session` | PayPal subscription creation |
| `POST /api/webhooks/paypal` | PayPal webhook handling |
| `POST /api/v1/batch-jobs` | Idempotent batch job creation |
| `POST /api/v1/uploads` | Multipart upload → R2 |
| `POST /api/v1/exports/:id/signed-url` | Signed download URL |
| `POST /api/v1/billing/portal` | PayPal subscription management |

### Storage (R2)
| Bucket | Purpose | Public Access |
|--------|---------|---------------|
| `model-assets` | ONNX models, WASM binaries | Yes (custom domain) |
| `user-uploads` | User source images | No (signed URLs) |
| `user-results` | Processed outputs | No (signed URLs) |

### Database (D1)
| Table | Purpose |
|-------|---------|
| `users` | User accounts, tier, email |
| `user_quotas` | Daily limits (free=5, VIP=50) |
| `batch_jobs` | Batch job metadata |
| `batch_job_items` | Individual images in batch |
| `uploads` | Upload records (R2 keys) |
| `export_results` | Export records (R2 keys) |
| `usage_ledger` | Immutable billing audit trail |
| `webhook_events` | Idempotent webhook processing |
| `model_manifest_versions` | Manifest versioning |

### Queue (Batch Processing)
- `remove-bg-batch-jobs`: Async batch job processing
- Consumer: Worker processes items, updates status, stores results

### Billing (PayPal)
- Subscriptions only (monthly/yearly)
- Webhook-driven entitlement updates
- Server-side tier enforcement
- No client-side trust

---

## Data Flows

### Free Single Image
```
User → Photo Tab → Load Image → Local Inference (WASM/WebGPU) → Result → Library
```
- No network requests for inference
- Result stored in IndexedDB (optional persistence)

### VIP Single Image (Future)
```
User → Photo Tab → Select VIP Model → Upload → R2 → Queue → GPU Inference → R2 → Signed URL → Result
```
- Requires entitlement check
- Quota decremented on success

### Batch Processing
```
User → Bulk Tab → Add Images → Create Batch Job (idempotent) → Queue
                                                          ↓
Worker Consumer ← Process Items ← Update Status → Store Results → R2
```

### Scene Composition
```
User → Scene Tab → Select Background → Adjust (shadow/position) → Canvas 2D Composite → Export
```
- Pure client-side (no model, no API)
- Uses existing cutout from Photo tab

---

## Security Model

### Authentication
- **No auth required** for free tier
- **Bearer token** (user ID) for VIP endpoints
- Token format: `user_id:signature` (future: JWT)

### Authorization
- Server-side entitlement check on every paid endpoint
- Quota enforced in Worker before processing
- User ownership verified for uploads/exports

### Data Protection
- No image data leaves browser for free tier
- VIP uploads encrypted in transit (TLS) and at rest (R2)
- R2 objects private by default, accessed via signed URLs
- Usage ledger immutable, append-only

### Webhook Security
- PayPal signature verification via PayPal API
- Idempotency keys prevent duplicate processing
- Events stored before processing

---

## Observability

### Metrics (Cloudflare Workers)
- Request count, latency, errors
- CPU time per request
- Subrequest counts

### Logs
- `wrangler tail` for real-time logs
- Structured JSON logging in Worker

### Database
- D1 query analytics in Cloudflare Dashboard
- Audit log table for billing events

### Client
- Privacy-first analytics (consent-gated)
- No image data in analytics

---

## Scaling Considerations

| Component | Current Limit | Scaling Strategy |
|-----------|---------------|------------------|
| Free inference | User device | Unlimited |
| VIP inference | GPU queue | Modal/HF horizontal |
| R2 storage | Unlimited | Automatic |
| D1 | 10GB/db, 100K rows/s | Read replicas (future) |
| Queues | 1000 msg/batch | Multiple consumers |
| Workers | 30s CPU, 128MB | Split heavy ops |

---

## Future Extensions

1. **Modal GPU Inference** - Replace HF Space for production
2. **Multi-region** - Cloudflare Workers already global
3. **Webhooks for completion** - Notify clients when batch done
4. **Model A/B testing** - Registry supports variants
5. **Team workspaces** - Extend user model with orgs

---

*Last updated: 2026-01-15*