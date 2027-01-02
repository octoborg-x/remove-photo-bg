# Deployment — Cloudflare Workers

Cloudflare is the deployment target. One Worker serves the built Vite app from
static assets and adds the small APIs a browser cannot provide itself: PayPal
checkout, the entitlement summary and the gated VIP model download. Inference
stays in the browser.

The full sequence (resources, secrets, model upload, verification, rollback) is
in [`docs/operations/DEPLOYMENT_RUNBOOK.md`](docs/operations/DEPLOYMENT_RUNBOOK.md);
the PayPal Dashboard checklist is
[`docs/operations/PAYPAL_SETUP.md`](docs/operations/PAYPAL_SETUP.md).

## Asset architecture

| Artifact | Location | Reason |
|---|---|---|
| App shell, ONNX Runtime WASM | Cloudflare static assets (`dist/`, `ASSETS` binding) | Same-origin delivery keeps the threaded WASM runtime working and lets `public/_headers` set COOP/COEP + CSP. |
| Free model weights | Hugging Face `Octoborg/remove-photo-bg` | Fetched and cached by the service worker; too large for the deploy bundle. |
| VIP model packs | Private R2 bucket (`MODEL_ASSETS`) | Not publicly reachable. The Worker checks the entitlement and streams the bytes with a single-use token. |
| WebGPU runtime (`ort-wasm-simd-threaded.jsep.wasm`) | Same private R2 bucket, streamed at `/wasm/…jsep.wasm` | 26.5 MiB is over Cloudflare's 25 MiB per-asset cap; `strip-large-assets.mjs` drops it from `dist/` and `run_worker_first` routes the path to the Worker. |
| Entitlements, subscriptions | D1 (`DB`) | One row per purchase, one per subscription; see `migrations/`. |

## Routes

| Route | Purpose |
|---|---|
| `GET /api/v1/health` | Liveness, environment name. |
| `GET /api/v1/entitlements/summary` | What the account owns (unlocks the Automation tab). |
| `POST /api/v1/checkout/order` | Create a one-time pack order. |
| `POST /api/v1/checkout/capture` | Capture an approved order → entitlement row. |
| `POST /api/v1/checkout/subscription` | Create the Studio Monthly subscription. |
| `POST /api/webhooks/paypal` | Signature-verified PayPal events (idempotent). |
| `GET /api/v1/models/:modelId` | Entitlement check → single-use download token. |
| `GET /api/v1/models/:modelId/file?token=…` | Stream the pack (Range-aware). |
| everything else | Static assets, SPA fallback. |

## Branch deployments

Only the release branches deploy. `wrangler deploy` is run by CI on `main` and
`production`; `--env preview` deploys the preview Worker from `staging`. Feature
branches do not deploy.

| Branch | Worker | Environment |
|---|---|---|
| `production` | `smartcutai` | production D1 + R2, live PayPal |
| `main` | `smartcutai` | production D1 + R2, live PayPal |
| `staging` | `smartcutai-preview` | preview D1 + R2, sandbox PayPal |

## Why not Vercel any more

The static build alone cannot gate a download, take a payment or keep a
subscription state: those need a server. Workers provides that server, the static
assets and the private bucket in one deployment, and D1/R2 are already used by the
analytics Worker in `cloudflare/analytics-worker/`. The Vercel project should be
retired once DNS points at the Worker.
