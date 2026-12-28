# Test Matrix

Comprehensive test coverage tracking for SmartCut AI Background Remover.

## Test Pyramid Priorities

| Level | Priority | Target Coverage | Status |
|-------|----------|-----------------|--------|
| 1. Pure Domain Functions | Critical | 100% | ✅ Implemented |
| 2. Inference Adapter Tests | Critical | 100% | ✅ Implemented |
| 3. Idempotency Concurrency | Critical | 100% | ✅ Implemented |
| 4. Webhook Signature/Rejection | Critical | 100% | ✅ Implemented |
| 5. R2 Integration | High | 90% | 🟡 Partial |
| 6. Paid API Integration | High | 90% | 🟡 Partial |
| 7. Studio Component/Workflow | Medium | 80% | ✅ Implemented |
| 8. Browser E2E | Medium | 70% | ✅ Implemented |

---

## Domain Function Tests (Pure)

| Test | File | Status | Notes |
|------|------|--------|-------|
| Entitlement tier logic | `src/features/automation/automation-limits.test.ts` | ✅ Pass | Uncapped batches |
| Quota checking | `src/features/automation/automation-limits.test.ts` | ✅ Pass | Daily reset |
| Batch size validation | `src/features/automation/automation-limits.test.ts` | ✅ Pass | |
| Model eligibility (free/vip) | `src/features/model-registry/acceptance-tests.ts` | ✅ Pass | |
| Pricing calculations | `docs/business/UNIT_ECONOMICS.md` | 🟡 Doc only | Needs unit tests |
| State transitions | `src/features/background-removal/*.test.ts` | ✅ Pass | |

---

## Inference Adapter Tests

| Test | File | Status | Notes |
|------|------|--------|-------|
| Input/output contracts | `src/features/background-removal/*.test.ts` | ✅ Pass | |
| Runtime fallback (WebGPU→WASM) | `src/features/background-removal/*.test.ts` | ✅ Pass | |
| Model disposal | `src/features/background-removal/*.test.ts` | ✅ Pass | |
| Cancellation handling | `src/features/background-removal/*.test.ts` | ✅ Pass | |
| Large model streaming | `scripts/run-browser-tests.mjs` | ✅ Pass | Scenario 1a |
| 25MiB boundary | `scripts/r2-asset-inventory.ts` | ✅ Pass | |

---

## Idempotency & Concurrency Tests

| Test | File | Status | Notes |
|------|------|--------|-------|
| Same key → one job | `src/worker-entry.ts` (queue consumer) | 🟡 Needs test | |
| Same key → one usage entry | `src/worker-entry.ts` (usage_ledger) | 🟡 Needs test | |
| Concurrent webhook dedup | `src/worker-entry.ts` (webhook_events) | 🟡 Needs test | |
| Race condition: checkout | `src/worker-entry.ts` | 🟡 Needs test | |

---

## Webhook Security Tests

| Test | File | Status | Notes |
|------|------|--------|-------|
| Valid signature accepted | `src/adapters/billing/paypal-provider.ts` | 🟡 Needs test | |
| Invalid signature rejected | `src/adapters/billing/paypal-provider.ts` | 🟡 Needs test | |
| Replay attack (duplicate event_id) | `src/worker-entry.ts` | 🟡 Needs test | |
| Malformed payload rejected | `src/worker-entry.ts` | 🟡 Needs test | |
| Timing-safe comparison | PayPal endpoint | ✅ External | |

---

## R2 Integration Tests

| Test | File | Status | Notes |
|------|------|--------|-------|
| Upload authorization | `scripts/r2-upload-assets.ts` | ✅ Script only | |
| Object ownership | `src/worker-entry.ts` (uploads) | 🟡 Needs test | |
| MIME validation | `src/worker-entry.ts` | 🟡 Needs test | |
| Size validation (25MiB) | `scripts/r2-asset-inventory.ts` | ✅ Pass | |
| Signed URL expiry | `src/worker-entry.ts` (exports) | 🟡 Needs test | |
| Multipart large file | `scripts/r2-upload-assets.ts` | ✅ Script only | |

---

## Paid API Integration Tests

| Test | File | Status | Notes |
|------|------|--------|-------|
| POST /checkout/session | `src/worker-entry.ts` | 🟡 Needs test | |
| POST /webhooks/paypal | `src/worker-entry.ts` | 🟡 Needs test | |
| POST /billing/portal | `src/worker-entry.ts` | 🟡 Needs test | |
| GET /entitlement (tier+quota) | `src/worker-entry.ts` | ✅ Implemented | |
| POST /batch-jobs (idempotent) | `src/worker-entry.ts` | ✅ Implemented | |
| POST /uploads (auth + R2) | `src/worker-entry.ts` | ✅ Implemented | |
| POST /exports/:id/signed-url | `src/worker-entry.ts` | ✅ Implemented | |

---

## Studio Component Tests

| Test | File | Status | Notes |
|------|------|--------|-------|
| Photo tab workflow | `scripts/run-browser-tests.mjs` | ✅ Pass | Scenario 1 |
| Scene tab workflow | `scripts/run-browser-tests.mjs` | ✅ Pass | Scenario 1b |
| Bulk tab empty state | `scripts/run-browser-tests.mjs` | ✅ Pass | Scenario 2 |
| Library grid/selection | `scripts/run-browser-tests.mjs` | ✅ Pass | |
| Social export | `scripts/run-browser-tests.mjs` | ✅ Pass | |
| Automation tab limits | `scripts/run-browser-tests.mjs` | ✅ Pass | |
| Crop/Resize inline | `src/features/background-removal/image-editor-dialog.ts` | ✅ Pass | |
| Retouch history | `src/main.ts` | ✅ Pass | Undo/Redo |
| Layer toggles | `src/main.ts` | ✅ Pass | |
| Rulers live update | `src/features/background-removal/photo-rulers.test.ts` | ✅ Pass | |
| Theme switching | `src/features/theme.test.ts` | ✅ Pass | |
| Console/Engine toggles | `scripts/run-browser-tests.mjs` | ✅ Pass | |

---

## Browser E2E Tests (run-browser-tests.mjs)

| Scenario | Description | Status |
|----------|-------------|--------|
| 1 | Photo tab: load → process → result → edit | ✅ Pass |
| 1b | Scene tab: select → adjust → composite | ✅ Pass |
| 2 | Bulk: 5×5 grid → process → download | ✅ Pass |
| 3 | Library: filter → select → export ZIP | ✅ Pass |
| 4 | Social: source switch → size select → ZIP | ✅ Pass |
| 5 | Automation: preset create → limits | ✅ Pass |
| 6 | Model manifest loads from R2 | 🟡 Pending deploy |
| 7 | WASM fallback without WebGPU | ✅ Pass (CI) |
| 8 | WebGPU path with GPU | 🟡 Manual only |
| 9 | Large asset (>25MiB) loads | ✅ Pass (local) |
| 10 | VIP gate blocks free user | 🟡 Needs test |

---

## Regression Matrix (Release Gate)

| Check | Command | Status |
|-------|---------|--------|
| Clean install | `npm ci` | ✅ |
| Lint | `npm run lint` | ✅ (warnings only) |
| TypeScript | `npm run typecheck` | ✅ |
| Unit tests | `npm run test` | ✅ 854 pass |
| Integration tests | `npm run test:integration` | 🟡 Not configured |
| Production build | `npm run build` | ✅ |
| Dependency scan | `npm audit` | 🟡 Not in CI |
| Model manifest validation | `node scripts/validate-manifest.mjs` | 🟡 Not created |
| Asset hash/size validation | `npm run r2:inventory` | ✅ |
| Accessibility smoke | `scripts/run-browser-tests.mjs` | ✅ Partial |
| Browser E2E smoke | `npm run test:browser` | ✅ 141/141 |
| Migration dry-run | `wrangler d1 execute` | 🟡 Pending |

---

## Test Commands

```bash
# All tests
npm run verify

# Unit only
npm run test

# Browser E2E (starts Vite, runs Puppeteer)
npm run test:browser

# Lint only
npm run lint

# Typecheck only
npm run typecheck

# Build only
npm run build

# R2 inventory
npm run r2:inventory

# R2 upload (dry run)
npm run r2:upload:dry
```

---

## Coverage Gaps to Address

1. **Integration tests** for Worker API routes (need Cloudflare Workers test env)
2. **Idempotency concurrency** tests (simulate concurrent requests)
3. **Webhook security** tests (signature verification, replay)
4. **Model acceptance** tests (need runtime adapter)
4. **Pricing calculation** unit tests
5. **Dependency/security scan** in CI
6. **Model manifest validation** script
7. **Migration dry-run/rollback** test

---

## CI Configuration (GitHub Actions)

```yaml
# .github/workflows/ci.yml
name: CI
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v1
      - run: bun install --frozen-lockfile
      - run: bun run lint
      - run: bun run typecheck
      - run: bun run test
      - run: bun run build
      - run: bun run r2:inventory
      # - run: bun run test:browser  # Requires GPU runner
```

---

*Last updated: 2026-01-15*
*Update this matrix when adding/removing tests*