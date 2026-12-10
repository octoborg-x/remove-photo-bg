# Cloudflare Deployment Guide

Complete deployment configuration and procedures for SmartCut AI on Cloudflare.

## Resource Inventory

### Workers
| Name | Environment | Route | Purpose |
|------|-------------|-------|---------|
| `remove-photo-bg-worker` | production | `api.smartcut-ai.com/*` | API + Asset redirects |
| `remove-photo-bg-worker` | preview | `api-<branch>.smartcut-ai.pages.dev/*` | PR previews |
| `remove-photo-bg-worker` | development | `<hash>.workers.dev/*` | Local dev |

### Pages
| Project | Environment | Domain | Purpose |
|---------|-------------|--------|---------|
| `remove-photo-bg` | production | `smartcut-ai.com` | Frontend |
| `remove-photo-bg` | preview | `<branch>.smartcut-ai.pages.dev` | PR previews |

### R2 Buckets
| Bucket | Environment | Custom Domain | Purpose |
|--------|-------------|---------------|---------|
| `model-assets` | production | `assets.smartcut-ai.com` | Models, WASM (public) |
| `model-assets` | preview | `assets-preview.smartcut-ai.com` | Preview models |
| `user-uploads` | production | (none) | User images (private) |
| `user-uploads` | preview | (none) | Preview uploads |
| `user-results` | production | (none) | Processed results (private) |
| `user-results` | preview | (none) | Preview results |

### D1 Databases
| Name | Environment | Binding | Purpose |
|------|-------------|---------|---------|
| `remove-bg-db` | production | `DB` | Users, quotas, jobs, billing |
| `remove-bg-db-preview` | preview | `DB` | Preview data |

### Queues
| Name | Environment | Consumer | Purpose |
|------|-------------|----------|---------|
| `remove-bg-batch-jobs` | production | Worker (scheduled) | Batch processing |
| `remove-bg-batch-jobs-preview` | preview | Worker (scheduled) | Preview batch |

---

## wrangler.toml Configuration

```toml
name = "remove-photo-bg-worker"
main = "src/worker-entry.ts"
compatibility_date = "2024-12-01"
compatibility_flags = ["nodejs_compat"]

# Assets served by Worker
[assets]
directory = "dist"
binding = "ASSETS"
not_found_handling = "fetch"

# Build
[build]
command = "npm run build"
watch_dir = "src"

# Env vars (non-secret)
[vars]
APP_ENV = "production"
MODEL_MANIFEST_URL = "https://assets.smartcut-ai.com/models-manifest.json"
MODEL_ASSETS_PUBLIC_URL = "https://assets.smartcut-ai.com/models"
WASM_ASSETS_PUBLIC_URL = "https://assets.smartcut-ai.com/wasm"
R2_PUBLIC_DOMAIN = "https://assets.smartcut-ai.com"
APP_URL = "https://smartcut-ai.com"

# Bindings
[[d1_databases]]
binding = "DB"
database_name = "remove-bg-db"
database_id = "<production-db-id>"

[[r2_buckets]]
binding = "MODEL_ASSETS"
bucket_name = "model-assets"

[[r2_buckets]]
binding = "USER_UPLOADS"
bucket_name = "user-uploads"

[[r2_buckets]]
binding = "USER_RESULTS"
bucket_name = "user-results"

[[queues]]
binding = "BATCH_QUEUE"
queue_name = "remove-bg-batch-jobs"

# Triggers
[triggers]
crons = ["0 3 * * *"]  # Daily cleanup at 3 AM

# Observability
[observability]
enabled = true
head_sampling_rate = 0.1
tail_sampling_rate = 1.0

# Production environment
[env.production]
vars = { APP_ENV = "production" }
d1_databases = [{ binding = "DB", database_name = "remove-bg-db", database_id = "<prod-id>" }]
r2_buckets = [
  { binding = "MODEL_ASSETS", bucket_name = "model-assets" },
  { binding = "USER_UPLOADS", bucket_name = "user-uploads" },
  { binding = "USER_RESULTS", bucket_name = "user-results" }
]
queues = [{ binding = "BATCH_QUEUE", queue_name = "remove-bg-batch-jobs" }]

# Preview environment (per PR)
[env.preview]
vars = { APP_ENV = "preview" }
d1_databases = [{ binding = "DB", database_name = "remove-bg-db-preview", database_id = "<preview-id>" }]
r2_buckets = [
  { binding = "MODEL_ASSETS", bucket_name = "model-assets-preview" },
  { binding = "USER_UPLOADS", bucket_name = "user-uploads-preview" },
  { binding = "USER_RESULTS", bucket_name = "user-results-preview" }
]
queues = [{ binding = "BATCH_QUEUE", queue_name = "remove-bg-batch-jobs-preview" }]

# Development environment
[env.development]
vars = { APP_ENV = "development" }
d1_databases = [{ binding = "DB", database_name = "remove-bg-db-dev", database_id = "<dev-id>", preview_database_id = "<dev-preview-id>" }]
r2_buckets = [
  { binding = "MODEL_ASSETS", bucket_name = "model-assets-dev", preview_bucket_name = "model-assets-dev" },
  { binding = "USER_UPLOADS", bucket_name = "user-uploads-dev", preview_bucket_name = "user-uploads-dev" },
  { binding = "USER_RESULTS", bucket_name = "user-results-dev", preview_bucket_name = "user-results-dev" }
]
queues = [{ binding = "BATCH_QUEUE", queue_name = "remove-bg-batch-jobs-dev", preview_queue_name = "remove-bg-batch-jobs-dev" }]
```

---

## Secrets Management

### Required Secrets (All Environments)

```bash
# PayPal Production
wrangler secret put PAYPAL_CLIENT_ID --env production
wrangler secret put PAYPAL_CLIENT_SECRET --env production
wrangler secret put PAYPAL_ENVIRONMENT --env production  # "production"
wrangler secret put PAYPAL_WEBHOOK_ID --env production
wrangler secret put PAYPAL_PLAN_VIP_MONTHLY --env production
wrangler secret put PAYPAL_PLAN_VIP_YEARLY --env production

# PayPal Sandbox (Preview/Dev)
wrangler secret put PAYPAL_CLIENT_ID --env preview
wrangler secret put PAYPAL_CLIENT_SECRET --env preview
wrangler secret put PAYPAL_ENVIRONMENT --env preview  # "sandbox"
wrangler secret put PAYPAL_WEBHOOK_ID --env preview
wrangler secret put PAYPAL_PLAN_VIP_MONTHLY --env preview
wrangler secret put PAYPAL_PLAN_VIP_YEARLY --env preview

# App URL
wrangler secret put APP_URL --env production  # "https://smartcut-ai.com"
wrangler secret put APP_URL --env preview     # "https://<branch>.smartcut-ai.pages.dev"
```

### List Secrets

```bash
wrangler secret list --env production
```

---

## Local Development

### Start Dev Server

```bash
# Terminal 1: Vite dev server
npm run dev

# Terminal 2: Worker dev (with D1/R2/Queue local)
npm run cf:dev
# Or: wrangler dev --env development
```

### Local D1

```bash
# Apply migrations locally
npm run cf:d1:migrate:local

# Query local DB
wrangler d1 execute remove-bg-db-dev --local --command "SELECT * FROM users"
```

### Local R2

```bash
# List local buckets
wrangler r2 bucket list --local

# Upload test asset
wrangler r2 object put model-assets/test.txt --file=test.txt --local
```

---

## CI/CD Pipeline (GitHub Actions)

### `.github/workflows/ci.yml`

```yaml
name: CI
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

env:
  NODE_VERSION: '20'

jobs:
  test:
    name: Test & Build
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v1
        with:
          bun-version: latest
      - run: bun install --frozen-lockfile
      - run: bun run lint
      - run: bun run typecheck
      - run: bun run test
      - run: bun run build
      - run: bun run r2:inventory

  deploy-preview:
    name: Deploy Preview
    needs: test
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v1
      - run: bun install --frozen-lockfile
      - run: bun run build
      - uses: cloudflare/wrangler-action@v3
        with:
          apiToken: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          accountId: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
          command: pages deploy dist --project-name=remove-photo-bg --branch=${{ github.head_ref }}

  deploy-production:
    name: Deploy Production
    needs: test
    if: github.event_name == 'push' && github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    environment: production
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v1
      - run: bun install --frozen-lockfile
      - run: bun run build
      - uses: cloudflare/wrangler-action@v3
        with:
          apiToken: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          accountId: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
          command: deploy --env production
      - uses: cloudflare/wrangler-action@v3
        with:
          apiToken: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          accountId: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
          command: pages deploy dist --project-name=remove-photo-bg --env production
```

---

## Resource Creation Commands

### One-Time Setup

```bash
# 1. Create D1 databases
wrangler d1 create remove-bg-db --env production
wrangler d1 create remove-bg-db-preview --env preview

# 2. Create R2 buckets
wrangler r2 bucket create model-assets --env production
wrangler r2 bucket create user-uploads --env production
wrangler r2 bucket create user-results --env production

wrangler r2 bucket create model-assets-preview --env preview
wrangler r2 bucket create user-uploads-preview --env preview
wrangler r2 bucket create user-results-preview --env preview

# 3. Create Queues
wrangler queues create remove-bg-batch-jobs --env production
wrangler queues create remove-bg-batch-jobs-preview --env preview

# 4. Add custom domain for model assets
wrangler r2 custom-domain add model-assets assets.smartcut-ai.com --env production

# 5. Add Pages custom domain
wrangler pages domain add smartcut-ai.com --project-name=remove-photo-bg --env production
```

### Get Resource IDs for wrangler.toml

```bash
# D1 database IDs
wrangler d1 list --env production
wrangler d1 list --env preview

# Update wrangler.toml with database_id values
```

---

## DNS Configuration

### Cloudflare DNS Records

| Type | Name | Content | Proxy | Purpose |
|------|------|---------|-------|---------|
| CNAME | @ | `remove-photo-bg.pages.dev` | Proxied | Frontend root |
| CNAME | www | `remove-photo-bg.pages.dev` | Proxied | Frontend www |
| CNAME | api | `<worker-subdomain>.workers.dev` | Proxied | Worker API |
| CNAME | assets | `<r2-subdomain>.r2.cloudflarestorage.com` | Proxied | Model assets |

### SSL/TLS Settings

- **Encryption Mode**: Full (Strict)
- **Always Use HTTPS**: On
- **Automatic HTTPS Rewrites**: On
- **Minimum TLS Version**: 1.2

---

## Monitoring & Alerts

### Worker Metrics (Cloudflare Dashboard)

| Metric | Query | Alert |
|--------|-------|-------|
| Requests | `sum(rate(workers_requests_total[5m]))` | - |
| Errors | `sum(rate(workers_errors_total[5m]))` | > 1% |
| CPU Time | `histogram_quantile(0.99, workers_cpu_time_ms)` | > 100ms |
| Subrequests | `sum(rate(workers_subrequests_total[5m]))` | - |

### D1 Metrics

| Metric | Alert |
|--------|-------|
| Query latency p99 | > 200ms |
| Rows read/sec | - |
| Storage used | > 8GB |

### R2 Metrics

| Metric | Alert |
|--------|-------|
| GET latency p99 | > 500ms |
| Storage used | - |
| Class A operations | - |

### Queue Metrics

| Metric | Alert |
|--------|-------|
| Messages pending | > 1000 |
| Processing latency | > 5min |
| Consumer errors | > 0 |

---

## Cost Estimation (Monthly)

| Service | Free Tier | Estimated Usage | Estimated Cost |
|---------|-----------|-----------------|----------------|
| Workers | 100K req/day | 50K req/day | $0 |
| Workers CPU | 10M ms/day | 5M ms/day | $0 |
| Pages | 500 builds/mo | 50 builds/mo | $0 |
| R2 Storage | 10 GB | 5 GB | $0 |
| R2 Class A | 1M ops/mo | 100K ops/mo | $0 |
| R2 Class B | 10M ops/mo | 1M ops/mo | $0 |
| D1 | 5 GB, 5M rows | 1 GB, 1M rows | $0 |
| Queues | 1M msgs/mo | 10K msgs/mo | $0 |
| **Total** | | | **$0-5/mo** |

---

## Troubleshooting

### Worker Not Deploying

```bash
# Check logs
wrangler tail --env production

# Common issues:
# - Secrets not set: wrangler secret list
# - Binding mismatch: check wrangler.toml vs dashboard
# - Build failure: run npm run build locally first
```

### R2 Custom Domain Not Working

```bash
# Verify domain ownership in Cloudflare
# Check custom domain status
wrangler r2 custom-domain list model-assets --env production

# Purge cache
curl -X POST "https://api.cloudflare.com/client/v4/zones/<zone_id>/purge_cache" \
  -H "Authorization: Bearer <CF_API_TOKEN>" \
  -d '{"files":["https://assets.smartcut-ai.com/*"]}'
```

### D1 Migration Failed

```bash
# Check migration status
wrangler d1 migrations list remove-bg-db --env production

# Apply specific migration
wrangler d1 migrations apply remove-bg-db --env production --local
```

### PayPal Webhook Failing

```bash
# Check Worker logs for webhook errors
wrangler tail --env production --format=json | grep webhook

# Test webhook with PayPal simulator
# Verify webhook URL in PayPal Dashboard matches Worker URL
# Verify PAYPAL_WEBHOOK_ID secret matches
```

---

*Last updated: 2026-01-15*
*Update after every infrastructure change*