# Deployment Runbook

Step-by-step deployment procedures for SmartCut AI Background Remover.

## Prerequisites

### Cloudflare Account Setup

1. **Account created** with Workers, Pages, R2, D1, Queues enabled
2. **Custom domain** `smartcut-ai.com` added to Cloudflare DNS
3. **Wrangler authenticated**: `wrangler login`
4. **API token** created with permissions:
   - Account: Workers Scripts, Pages, R2, D1, Queues
   - Zone: DNS Read (for custom domain)

### Required Secrets (Set via `wrangler secret put`)

```bash
# PayPal
wrangler secret put PAYPAL_CLIENT_ID --env production
wrangler secret put PAYPAL_CLIENT_SECRET --env production
wrangler secret put PAYPAL_ENVIRONMENT --env production  # "production"
wrangler secret put PAYPAL_WEBHOOK_ID --env production
wrangler secret put PAYPAL_PLAN_VIP_MONTHLY --env production
wrangler secret put PAYPAL_PLAN_VIP_YEARLY --env production

# App
wrangler secret put APP_URL --env production  # "https://smartcut-ai.com"
```

### Required Resources (Created Once)

```bash
# D1 Database
wrangler d1 create remove-bg-db --env production
# Note the database_id and update wrangler.toml

# R2 Buckets
wrangler r2 bucket create model-assets --env production
wrangler r2 bucket create user-uploads --env production
wrangler r2 bucket create user-results --env production

# Queue
wrangler queues create remove-bg-batch-jobs --env production

# Custom domain for R2 public assets
wrangler r2 custom-domain add model-assets assets.smartcut-ai.com --env production
```

---

## Deployment Steps

### 1. Pre-Deployment Checklist

```bash
# Verify clean working tree
git status

# Run full verification
npm run verify

# Check bundle size
npm run build
ls -lh dist/assets/*.wasm dist/assets/*.onnx

# Verify R2 inventory
npm run r2:inventory
cat scripts/r2-asset-inventory.json
```

### 2. Database Migration

```bash
# Local development (test first)
npm run cf:d1:migrate:local

# Production
npm run cf:d1:migrate:remote

# Verify migration
wrangler d1 execute remove-bg-db --env production --command "SELECT * FROM users LIMIT 1"
```

### 3. Upload Model Assets to R2

```bash
# Dry run first
npm run r2:upload:dry

# Actual upload
npm run r2:upload

# Verify uploads
wrangler r2 object list model-assets --env production
wrangler r2 object list model-assets --env production --prefix models/
wrangler r2 object list model-assets --env production --prefix wasm/
```

### 4. Deploy Worker

```bash
# Deploy to production
npm run cf:deploy

# Or with explicit env
wrangler deploy --env production

# Verify worker
curl https://your-worker.yourdomain.com/api/v1/health
curl https://your-worker.yourdomain.com/models-manifest.json
```

### 5. Deploy Pages (Frontend)

```bash
# Deploy to production
npm run cf:deploy:pages

# Or with explicit env
wrangler pages deploy dist --project-name=remove-photo-bg --env production

# Verify deployment
curl -I https://smartcut-ai.com
curl -I https://smartcut-ai.com/models-manifest.json
```

### 6. Configure PayPal Webhook

1. Go to PayPal Developer Dashboard → App → Webhooks
2. Add webhook URL: `https://your-worker.yourdomain.com/api/webhooks/paypal`
3. Subscribe to events:
   - `BILLING.SUBSCRIPTION.ACTIVATED`
   - `BILLING.SUBSCRIPTION.CANCELLED`
   - `BILLING.SUBSCRIPTION.EXPIRED`
   - `BILLING.SUBSCRIPTION.PAYMENT.FAILED`
   - `BILLING.SUBSCRIPTION.PAYMENT.COMPLETED`
4. Copy Webhook ID → `wrangler secret put PAYPAL_WEBHOOK_ID`

### 7. Smoke Tests

```bash
# Health check
curl https://smartcut-ai.com/api/v1/health

# Model manifest
curl https://smartcut-ai.com/models-manifest.json | jq '.models | length'

# Model asset redirect
curl -I https://smartcut-ai.com/models/model_512_int8_fp16.onnx

# WASM asset redirect
curl -I https://smartcut-ai.com/wasm/ort-wasm-simd-threaded.jsep.wasm

# Entitlement (requires auth)
# curl -H "Authorization: Bearer test-user-id" https://smartcut-ai.com/api/v1/entitlement
```

### 8. Browser E2E Tests

```bash
# Run full browser test suite
npm run test:browser

# Should pass all 141+ checks
```

### 9. Post-Deployment Verification

- [ ] Site loads at `https://smartcut-ai.com`
- [ ] Free model processes image locally
- [ ] Model manifest loads from R2
- [ ] WASM loads from R2 custom domain
- [ ] PayPal checkout creates session (sandbox)
- [ ] Webhook receives test event (PayPal sandbox simulator)
- [ ] Quota enforcement works (free=5, VIP=50)
- [ ] Batch job creation works
- [ ] Upload → R2 → signed URL flow works

---

## Environment Promotion

### Development → Preview → Production

| Env | Command | URL |
|-----|---------|-----|
| Dev | `npm run cf:dev` | `https://<hash>.workers.dev` |
| Preview | `npm run cf:deploy:preview` | `https://<branch>.smartcut-ai.pages.dev` |
| Production | `npm run cf:deploy` | `https://smartcut-ai.com` |

### Preview Deployment (Per PR)

```bash
# Automatic via GitHub Actions on PR
# Or manual:
wrangler pages deploy dist --project-name=remove-photo-bg --branch=feature-xyz
```

---

## Rollback Procedures

See [ROLLBACK_RUNBOOK.md](./ROLLBACK_RUNBOOK.md)

### Quick Rollback (Frontend Only)

```bash
# List recent deployments
wrangler pages deployment list --project-name=remove-photo-bg --env production

# Promote previous deployment
wrangler pages deployment promote <deployment-id> --project-name=remove-photo-bg --env production
```

### Worker Rollback

```bash
# List versions
wrangler versions list --env production

# Rollback to previous
wrangler rollback <version-id> --env production
```

---

## Monitoring & Alerts

### Key Metrics to Watch

| Metric | Target | Alert Threshold |
|--------|--------|-----------------|
| Worker CPU time | < 50ms | > 100ms |
| Worker errors | 0% | > 1% |
| R2 GET latency | < 100ms | > 500ms |
| D1 query latency | < 50ms | > 200ms |
| Queue processing lag | < 30s | > 5min |
| PayPal webhook success | 100% | < 99% |

### Log Queries

```bash
# Worker logs
wrangler tail --env production --format=json | jq 'select(.level=="error")'

# D1 queries
wrangler d1 execute remove-bg-db --env production --command "SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 20"
```

---

## Emergency Contacts

| Role | Contact |
|------|---------|
| Cloudflare Support | Enterprise portal |
| PayPal Developer Support | developer.paypal.com/support |
| Domain Registrar | Check domain provider |

---

## Version History

| Date | Version | Changes | Deployed By |
|------|---------|---------|-------------|
| 2026-01-15 | 1.0.0 | Initial deployment | - |

---

*Keep this runbook updated. Run through it before every production deployment.*