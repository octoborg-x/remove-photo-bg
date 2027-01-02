# Deployment runbook — Cloudflare Workers

SmartCutAI ships as **one Cloudflare Worker** that serves the built Vite app from
static assets and adds three small APIs: PayPal checkout, the entitlement
summary, and the gated VIP model download. Inference runs in the browser; there
is no server-side inference, upload bucket, queue or result store.

`wrangler.toml` is the source of truth for bindings. This page is the sequence to
stand a deployment up from zero.

## 1. Prerequisites

- [ ] Node 20+ and `npm ci`
- [ ] A Cloudflare account with Workers, D1 and R2 enabled
- [ ] `npx wrangler login` (or `CLOUDFLARE_API_TOKEN` in CI)
- [ ] A PayPal app + webhook (see `PAYPAL_SETUP.md`)

## 2. Create the resources once

```bash
# D1 — entitlements, model grants, download tokens, subscriptions, webhook log
npx wrangler d1 create smartcutai-db
npx wrangler d1 create smartcutai-db-preview

# R2 — private bucket holding the VIP ONNX packs
npx wrangler r2 bucket create smartcutai-models
npx wrangler r2 bucket create smartcutai-models-preview
```

Paste each `database_id` into `wrangler.toml` (`[[d1_databases]]` for production,
`[[env.preview.d1_databases]]` for preview).

Apply the schema:

```bash
npm run cf:d1:migrate:local     # local Miniflare database
npm run cf:d1:migrate:remote    # production D1
```

## 3. Secrets

```bash
npx wrangler secret put PAYPAL_CLIENT_ID
npx wrangler secret put PAYPAL_CLIENT_SECRET
npx wrangler secret put PAYPAL_ENVIRONMENT     # production | sandbox
npx wrangler secret put PAYPAL_WEBHOOK_ID
npx wrangler secret put PAYPAL_PLAN_ID         # Studio Monthly plan id
```

`APP_URL` and `APP_ENV` are plain `[vars]` in `wrangler.toml`. Leave `APP_URL`
empty to return the buyer to the origin they came from (correct for both the
`workers.dev` hostname and a custom domain); set it when PayPal must always return
to one canonical origin.

## 4. Upload the VIP packs

```bash
npm run models:upload -- --dry-run    # list what would be uploaded
npm run models:upload                 # upload to smartcutai-models
```

The script reads the catalogue in `src/domain/models/vip-models.ts`, downloads
each artifact from its published URL, verifies its SHA-256 and writes it to R2 at
`vip/<file>.onnx`. It also uploads the WebGPU ONNX Runtime binary to
`wasm/ort-wasm-simd-threaded.jsep.wasm`, because that file is over Cloudflare's
25 MiB per-asset cap: `strip-large-assets.mjs` removes it from `dist/` and the
Worker streams it from R2 on the same origin. The bucket stays private: the only
reader is the Worker, and the packs are served only after an entitlement check.

If the runtime binary is missing, `/wasm/ort-wasm-simd-threaded.jsep.wasm`
answers 404, `webGpuRuntimeHosted()` reports false, and the app runs on the CPU
runtime — the deploy is still usable, just without WebGPU.

## 5. Build and deploy

```bash
npm run cf:build          # vite build + legal docs + _headers CSP + strip models
npx wrangler deploy       # production
npx wrangler deploy --env preview
```

`npm run cf:build` is also what `[build] command` runs, so a bare
`npx wrangler deploy` does the same thing.

## 6. Verify

```bash
curl -s https://<origin>/api/v1/health
curl -s -H 'X-Account-Id: smoke-account-0001' https://<origin>/api/v1/entitlements/summary
curl -s -o /dev/null -w '%{http_code}\n' -H 'X-Account-Id: smoke-account-0001' \
  https://<origin>/api/v1/models/birefnet-hr-matting-fp16   # expect 402 before buying
```

Then, in a browser:

1. The landing page loads and the pricing card lists the three packs.
2. A pack purchase completes in sandbox and the Automation tab unlocks.
3. The chosen pack downloads and the cut-out runs on-device.
4. Reloading restores the last project without re-downloading the model.

## 7. Rollback

`npx wrangler rollback` returns the Worker to the previous version; static assets
roll back with it because they are part of the same deployment. D1 migrations are
additive (`CREATE TABLE IF NOT EXISTS`), so a rollback does not lose rows. See
`ROLLBACK_RUNBOOK.md` for the data-side procedure.

## Local development

```bash
npm run cf:dev    # Miniflare: the real Worker, local D1/R2, static assets from dist/
npm run dev       # plain Vite: no Worker, so checkout and the gate are unavailable
```

Under plain `vite dev` the client's entitlement calls fail softly: the Automation
tab stays available (no cached summary means "unknown", not "locked") and VIP
packs fall back to the public demo URLs. That is intentional — the app must never
lock a feature because an API is missing.
