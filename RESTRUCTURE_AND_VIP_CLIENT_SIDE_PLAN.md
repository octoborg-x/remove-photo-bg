# SmartCutAI — Phase 1: Restructuring + Client-Side VIP

Sequencing: client-side VIP first (PayPal one-time payment + download-gated model
packs). Server-side inference is explicitly deferred — not part of this phase.

---

## 1. Landing vs. Studio split

**Problem found in the current build:** `index-Dha73_wC.js` loads unconditionally
in `<head>` for every visitor, including someone who never opens the Studio — the
full editor/ONNX-runtime bundle ships to pure landing-page traffic.

**What to do:**
- Keep one Cloudflare Pages project for now (no need for a separate deploy yet).
- Code-split: lazy-import the Studio bundle only when "Open Studio" is clicked
  (route `/studio` or the existing `#studio` trigger, deferred instead of eager).
- Landing page stays pure static marketing — it never needs to know about auth,
  entitlements, or payment.
- Move Studio to its own subdomain (`studio.<domain>`) **later**, once real login
  exists — separate origins make session cookies/CSP cleaner, but it's a
  "when you need it" step, not a day-one one.

**Quick-inference widget (new, landing-page-only):**
- A drop-image-here box lives directly on the landing page itself — no Studio
  needed — for an instant single-image, free-model result.
- It's a **third, separate lazy-loaded chunk**, not part of the landing shell
  and not part of Studio's bundle: the landing page's *text and layout* load
  first, fully lightweight; only when a visitor actually drops/selects an image
  does the ONNX runtime + free model (the heavy part) load.
- Keep it deliberately thin: free model only, one image at a time, no batch, no
  VIP picker, no entitlement check — none of that belongs on the public page.
  Opening Studio stays the only way to reach VIP models or automation.

---

## 2. Payment: one-time PayPal + Worker + D1

**Decision:** PayPal **Orders API** (create → capture), *not* Subscriptions.
`src/adapters/billing/paypal-provider.ts` currently implements Subscriptions
(`/v1/billing/subscriptions`, Billing Plans, `BILLING.SUBSCRIPTION.*` webhooks) —
**this needs to be replaced**, not reused.

**Why Orders over Subscriptions:** validity/expiry is your own business logic,
not PayPal's. A one-time payment just means money moved once; whether it grants
30 days of access is a fact only your DB needs to track.

**Schema:**
```sql
CREATE TABLE entitlements (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL,
  paypal_order_id TEXT NOT NULL UNIQUE,   -- idempotency: never grant twice for one order
  product         TEXT NOT NULL,          -- 'vip_pack_<model>' | 'vip_unlimited_month'
  amount_cents    INTEGER NOT NULL,
  captured_at     INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL,       -- captured_at + 30 days, set by you
  granted_at      INTEGER,                -- set once, on first successful model
                                           -- download; never cleared (see §4)
  status          TEXT NOT NULL DEFAULT 'active'
);
```
- Capture the order **server-side** (Worker calls PayPal, gets `COMPLETED` back
  synchronously) and write the row then — never grant from a client-side
  "payment succeeded" message alone.
- Register `PAYMENT.CAPTURE.COMPLETED` (+ `CHECKOUT.ORDER.APPROVED`) as a webhook
  safety net for the case where the browser closes between approval and your
  server finishing the write.

**Manual/human-only PayPal Dashboard tasks** (adapted from
`docs/operations/DEPLOYMENT_RUNBOOK.md` for Orders instead of Subscriptions — no
Billing Plan creation step needed this way):
1. Create the PayPal app (sandbox *and* production) → `PAYPAL_CLIENT_ID` /
   `PAYPAL_CLIENT_SECRET` for each.
2. Register the webhook URL (`/api/webhooks/paypal`), subscribed to
   `CHECKOUT.ORDER.APPROVED` + `PAYMENT.CAPTURE.COMPLETED` → copy the Webhook ID
   into `PAYPAL_WEBHOOK_ID`.
3. Push secrets via `wrangler secret put` for both `--env production` and
   `--env preview`.
4. Manually test the sandbox checkout + PayPal's webhook simulator before going
   live.
5. Check PayPal's fee/payout terms for a Morocco-based seller account
   specifically (flagged as unverified in `docs/business/UNIT_ECONOMICS.md`).

---

## 3. VIP model download gate

The one moment that's genuinely enforceable — everything else downstream is the
user's own device and can't be policed.

```
GET /api/v1/models/:modelId
  → SELECT 1 FROM entitlements
    WHERE user_id = ? AND (expires_at > unixepoch() OR granted_at IS NOT NULL)
  → active/previously-granted → issue a single-use download token (your own
                                  Worker proxies the R2 object — not a raw
                                  presigned URL — so you can track consumption),
                                  Content-Disposition: attachment, ~30–60 min TTL,
                                  Range-request/resume support
  → neither                   → 403
```
- **Single-use:** mark the token consumed once the full file has been streamed,
  not after the first byte — a large file (up to 471 MB) is routinely fetched
  as several Range requests during one resume-friendly download, and burning
  the token on the first partial request would break that. Once marked
  consumed, any further attempt (including the original link, shared or not)
  needs a fresh token — which still requires passing the entitlement check
  again. This mainly stops a link from being shared *before* anyone has used
  it; it does nothing once the file itself has reached a disk, same as always.
- `granted_at` means: once a specific model has been successfully pulled while
  entitled, that account can always re-fetch *that exact model* later (a fresh
  token, same gate) — cache loss or a later lapse don't claw back something
  already paid for and received. New acquisitions still require a
  currently-active entitlement.
- Keep the token's TTL modest (30–60 min), not 24h/3 days — a longer window
  mainly increases how many people a leaked link can reach before it dies or
  gets used; re-issuing a fresh one later is one cheap DB query.

**Local-file resilience (fallback for cleared cache/new device):**
- Serve the download as a real OS-level file (not just into IndexedDB) via
  `Content-Disposition: attachment`.
- Add a "Load model from file" picker/drag-zone in Studio: compute the
  selected file's SHA-256 client-side, match against the known manifest hashes
  you already publish (`models-manifest.json`) to auto-label it correctly and
  load it — no server round-trip needed. This is integrity verification, not a
  license check; anything that matches a known-good hash loads, by design.
- Add `navigator.storage.persist()` right after a successful download to lower
  (not eliminate) the odds of silent browser storage eviction.

---

## 4. Automation tab gating

**Design decision (overrides the currently-shipped state):** Automation is
gated to accounts holding any VIP pack — not available to public free users.
(Today's code has `AUTOMATION_RELEASE_ENABLED = true`, uncapped for everyone —
that needs to change to match this.)

**Resolved: permanent after one purchase**, same rule as `granted_at` for
models — owning any VIP pack, ever, unlocks Automation for that account for
good, independent of later lapse.

```
GET /api/v1/entitlements/summary   (once per Studio session load)
  → SELECT 1 FROM entitlements WHERE user_id = ?   -- any row at all, no
                                                    -- expires_at check
  → any row → Automation tab enabled, permanently
  → none    → tab hidden/disabled
```

**Honest limit:** the batch loop calls the same inference function the free
single-image editor needs exposed anyway. This check secures the convenient
loop-it-for-you UI, not the underlying capability — there's no deeper
technical boundary available here, and none is worth building.

---

## 5. Pricing — one-time packs only, no subscription

No per-image metering needed for anything client-side — VIP models run
`browser-wasm`, so there's no marginal compute cost to protect, unlike a
server-inference competitor.

| Pack | Price | Model(s) |
|---|---|---|
| Lowest | $4.99 | BiRefNet Lite (1024², lowest) |
| Performance | $7.99 | BiRefNet General (1024², performance) *and* BEN2 Base (1024², performance) — confirm if these two should actually differ in price |
| Ultra | $9.99 | BiRefNet HR Matting (2048², ultra) |

Each purchase is one-time, grants that model forever (`granted_at`), and — per
§4 — unlocks Automation permanently too, on any of the three. That's why
dropping the monthly tier holds together: the main case for a subscription was
"unlimited automation as a live perk," and the $4.99 pack alone already
delivers that for good, so there's no remaining gap a subscription would fill.
Trade-off worth naming: no recurring revenue line — growth from here comes from
releasing new packs over time for existing customers to buy (same shape as
game DLC or sample-pack sales), not from monthly churn protection.

---

## 6. Residual risk, accepted deliberately

- No session keys, TTL re-checks, or heartbeat revocation on a downloaded
  model — once it's on disk, it's theirs, by design.
- A determined user can still script around the Automation UI and call the
  exposed inference function directly — accepted, since that function must
  stay exposed for the free editor regardless.
- Don't put a future flagship/most-differentiated model behind this path if one
  gets built — keep that one server-side only, where confidentiality is real.
- Per-account watermarking and download rate-limiting are worth adding later
  for traceability, not required for this phase.

---

## 7. Build order

1. Replace `paypal-provider.ts` (Subscriptions → Orders create/capture).
2. Create the `entitlements` table in D1.
3. Build the model-download gate (`/api/v1/models/:modelId`).
4. Build the entitlement-summary gate for the Automation tab.
5. Add the "Load model from file" picker to Studio.
6. Code-split Studio out of the landing page's eager bundle.
7. Complete the manual PayPal Dashboard checklist (§2).
8. Ship pricing: one-time packs + flat monthly tier.
9. Deferred: server-side inference, forensic watermarking, any session-key scheme.

---

## Implementation status (2026-01-02)

Phase 1 is implemented and merged into `main`. What exists now:

| Plan item | Status | Where |
|---|---|---|
| §2 PayPal manual setup | Documented checklist (needs the owner's Dashboard work) | `docs/operations/PAYPAL_SETUP.md` |
| §3.1 Model-download gate | Done: entitlement check → single-use token → Range-aware R2 stream, spent only on the final byte | `src/worker/model-gate.ts`, `src/worker-entry.ts` |
| §3 Restructure to Cloudflare | Done: one Worker, static assets + `/api/*`, D1 migrations, private R2 bucket, `public/_headers` | `wrangler.toml`, `src/worker-entry.ts`, `migrations/` |
| VIP billing | Done: PayPal Orders for the three packs, Subscriptions for the monthly tier, signature-verified idempotent webhooks | `src/adapters/billing/`, `src/worker/billing-routes.ts` |
| Client-side VIP gating | Done: Automation tab locked until a purchase, gated pack download, re-install-from-file, landing checkout buttons | `src/main.ts`, `src/features/account/`, `index.html` |
| Pricing | Done: $4.99 / $7.99 / $9.99 one-time packs + $19/month tier, both live on the landing page | `src/domain/pricing/packs.ts` |

Deferred exactly as planned: server-side inference, forensic watermarking, and
session-key schemes. The account id is a per-device UUID in `localStorage`, not
authentication — see the "What this identity is (and is not)" section of
`PAYPAL_SETUP.md`. Real sessions are the next milestone before any price change.
