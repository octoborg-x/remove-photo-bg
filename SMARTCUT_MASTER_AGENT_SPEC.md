# SmartCut --- Master Agent Implementation Specification

**Project:** `octoborg-x/remove-photo-bg`\
**Prepared:** 2026-12-08\
**Purpose:** Single execution brief for an autonomous coding agent to
audit, refactor, modernize, test, and migrate SmartCut to Cloudflare;
establish a Hugging Face model-testing workflow; and refresh the Studio
and landing-page positioning.

> **Execution rule:** Inspect the repository before changing it. This
> document is the target specification, not evidence that any
> implementation already exists. Do not invent current app behavior,
> model training dates, quality scores, pricing, or deployment status.
> Record findings and reconcile this plan with the actual codebase
> before implementation.

------------------------------------------------------------------------

## 0. Mission and success criteria

Deliver a production-ready SmartCut application with:

1.  A cleaned, maintainable frontend and inference architecture;
    obsolete code removed only after proving it is unused.
2.  A polished, accessible, responsive Studio experience with reliable
    upload, inference, preview, export, and error recovery.
3.  The existing **\$0-first free pipeline** preserved: one-image,
    in-browser ONNX/WASM inference with no required account, API call,
    server inference, or paid infrastructure.
4.  Cloudflare hosting and API migration, with every static asset above
    **25 MiB** stored and delivered from Cloudflare R2.
5.  Existing and approved new model repositories copied into the
    existing Hugging Face organization/space without overwriting
    unrelated assets.
6.  A temporary Hugging Face GPU test workflow that can be manually run
    for approximately five minutes per day, with explicit shutdown/pause
    and a later migration path to Modal.
7.  Accurate model registry metadata, including model family, intended
    use, input size, license, training provenance where known, and
    sourced quality metrics.
8.  A truthful landing page with updated model, quality, feature, and
    pricing information.
9.  Automated tests, deployment checks, security controls, and
    documented rollback procedures.

### Non-negotiable product constraints

-   Free single-image inference remains local to the user's device.
-   No server-side entitlement or billing gate may be trusted to the
    browser.
-   Do not make free users sign in merely to use the existing free path.
-   Never expose Hugging Face, Cloudflare, billing, database, or
    inference-provider secrets in client code.
-   Do not claim a model is "trained by SmartCut" or publish a training
    date unless the repository/model card proves it.
-   Do not present internal manual test impressions as official
    benchmark results.
-   No GPU is to run continuously for the daily manual test workflow.
-   No model may be advertised as production-ready until its license,
    artifact integrity, runtime compatibility, and acceptance tests
    pass.

------------------------------------------------------------------------

## 1. Source material and precedence

Use these source documents as project inputs:

-   Repository: <https://github.com/octoborg-x/remove-photo-bg>
-   Security, idempotency, API, database, stack, and architecture notes
    supplied in `2026-12-08-merged.md`.
-   VIP Model Pack specification in that same file.

### Preserve these source-derived facts unless repository inspection disproves them

The supplied architecture audit describes the shipped `dist/` as a
static SPA, with no first-party API calls in the built bundle; the
existing free inference model is `birefnet-lite-engine-512-int8-fp16`,
approximately 58 MB, running client-side through `onnxruntime-web` with
WASM SIMD and WebGPU where available. It describes VIP as marketing copy
rather than an implemented entitlement system at the time of that audit.
Treat these as **audit assertions to verify**, not unquestionable
current facts.

The source recommends keeping free inference client-side and introducing
a server-controlled paid tier only where paid resources are consumed.
Preserve this separation.

### Resolve source architecture conflicts

The supplied backend notes were written for Vercel. This project now
targets Cloudflare. Port the security and domain principles, not the
Vercel-specific hosting assumptions:

-   Replace Vercel Functions/Blob/Queues/Cron with Cloudflare Workers,
    R2, Queues, and Cron Triggers where appropriate.
-   Do not blindly carry over Vercel runtime assumptions or
    Vercel-specific packages.
-   Keep the domain layer portable so inference, billing, database, and
    object-storage providers remain replaceable.
-   Keep the existing database only if repository inspection shows it is
    already provisioned and migration is lower risk. Otherwise choose a
    Cloudflare-compatible persistence design and document the trade-off.

------------------------------------------------------------------------

## 2. Phase 0 --- Repository reconnaissance and baseline

Before editing:

1.  Clone and inspect the repository, branches, package manager,
    lockfile, build scripts, CI, deployment config, environment
    variables, and recent commit history.
2.  Identify framework and versions, route structure, component system,
    styling approach, state management, test tools, inference runtime,
    model manifest, WASM files, and all asset-loading paths.
3.  Run the existing install, lint, typecheck, tests, and production
    build. Save baseline output.
4.  Inspect `package.json` and dependency graph. Identify abandoned,
    duplicated, unused, vulnerable, oversized, and browser-incompatible
    dependencies.
5.  Search for dead routes, unused components, duplicate utilities,
    stale feature flags, deprecated API calls, unreachable branches,
    obsolete comments, demo/test content, hard-coded model URLs, and
    outdated marketing copy.
6.  Map all current Studio workflows and screenshot/test them before
    refactoring.
7.  Record actual asset sizes. Identify all `.wasm`, `.onnx`, `.data`,
    `.bin`, model, and other large files.
8.  Verify the existing model license and source for every shipped
    artifact.
9.  Produce `docs/audit/BASELINE.md` with:
    -   current architecture and dependency inventory;
    -   baseline test/build results;
    -   routes and user workflows;
    -   model and asset inventory with exact byte sizes and hashes;
    -   obsolete-code candidates with evidence of non-use;
    -   security and accessibility findings;
    -   migration risks and rollback plan.

**Do not delete code merely because it looks old.** Confirm no imports,
dynamic imports, route references, configuration references, or runtime
consumers remain. Remove in small, reviewable commits.

------------------------------------------------------------------------

## 3. Phase 1 --- Refactor and architecture

### 3.1 Architecture principles

Use a pragmatic modular architecture, not an elaborate enterprise
scaffold.

-   Separate UI, application orchestration, domain logic, and
    infrastructure adapters.
-   Keep pure domain functions independent of browser globals, network
    clients, databases, and provider SDKs.
-   Inject dependencies into domain functions.
-   Keep HTTP handlers thin: authenticate, validate, call a domain
    operation, map typed errors to responses.
-   Use one source of truth for schemas and model metadata.
-   Prefer explicit types and narrow interfaces. No `any`; do not
    suppress TypeScript errors to make builds pass.
-   One concern per module. Avoid a catch-all `utils.ts`.
-   Avoid unnecessary frameworks, dependencies, abstractions, and state
    libraries.
-   Preserve current framework where it remains supportable; do not
    rewrite the frontend merely for novelty.

### 3.2 Suggested logical module boundaries

Adapt names to the existing project rather than mechanically imposing
this tree:

``` text
src/
  app/                  # app shell, routes, page composition
  features/
    studio/             # editor workflow, panels, controls, preview
    upload/             # validation, upload state, file handling
    inference/          # orchestration, runtime selection, preprocessing
    export/             # alpha handling, formats, dimensions, download
    models/             # registry, manifest, model selection
    account/            # only if account functionality exists
    billing/            # only if paid features are implemented
  components/
    ui/                 # reusable primitives and design-system components
  domain/
    models/
    jobs/
    entitlements/
    pricing/
  adapters/
    inference/
    storage/
    auth/
    billing/
    database/
  schemas/
  lib/
workers/
  api/
  queues/
  cron/
public/
  assets/               # small static assets only
docs/
  audit/
  architecture/
  operations/
  testing/
```

### 3.3 TypeScript and quality rules

-   Enable strict TypeScript settings where practical; fix errors rather
    than weakening compiler checks.
-   Use discriminated unions for job/inference states.
-   Make async work cancellable where the runtime permits; release
    object URLs, bitmaps, tensors, and GPU resources.
-   Centralize error classification; do not expose stack traces or
    provider error bodies to users.
-   Use structured logs with request/job/model identifiers and no
    secrets or unnecessary personal data.
-   Validate external data at boundaries with Zod or the existing
    equivalent.
-   Validate environment variables at startup/deploy time.
-   Add dependency/license review and lockfile integrity checks.
-   Do not log image bytes, access tokens, signed URLs, or raw provider
    payloads containing secrets.

### 3.4 Inference adapter contract

Define a small provider-neutral contract. Example shape (adapt to the
actual engine):

``` ts
type InferenceRequest = {
  image: ImageInput;
  modelId: string;
  signal?: AbortSignal;
};

type InferenceResult = {
  alphaMask: ImageDataLike;
  modelId: string;
  runtime: "webgpu" | "wasm" | "remote";
  durationMs: number;
  warnings: string[];
};

interface InferenceProvider {
  supports(model: ModelDefinition, capabilities: RuntimeCapabilities): boolean;
  run(input: InferenceRequest): Promise<InferenceResult>;
  dispose?(): Promise<void> | void;
}
```

The free path must choose a compatible local runtime and never silently
fall back to a paid remote endpoint. If local inference is unavailable,
explain the limitation and offer a clear retry/device-support path.

------------------------------------------------------------------------

## 4. Phase 2 --- Studio frontend UI/UX

Modernize the Studio as a focused image-editing workspace. Do not change
inference semantics while changing presentation.

### 4.1 Primary Studio workflow

1.  **Import:** drag-and-drop, file picker, paste where supported;
    validate MIME, extension, dimensions, and size.
2.  **Prepare:** show selected filename, dimensions, file size, and
    clear replace/remove actions.
3.  **Process:** explicit model/runtime label, progress state,
    cancel/retry behavior, and no false progress percentages.
4.  **Inspect:** high-quality preview on a neutral checkerboard or
    configurable background; before/after comparison with accessible
    controls.
5.  **Refine:** background color/transparent preview, edge refinement
    only where implemented, and sensible presets.
6.  **Export:** transparent PNG as the primary output; offer other
    formats only when alpha behavior is correct and supported.
7.  **Recover:** preserve the source image and allow retry after
    inference/export failure.

### 4.2 Layout guidance

-   Desktop: central canvas/preview, contextual left import/history area
    if needed, right-side settings/exports. Avoid crowded toolbars.
-   Mobile: single-column workflow with compact controls and a clear
    preview/export sequence.
-   Keep the main action visually dominant; secondary settings should
    not compete with it.
-   Make model choice understandable: "Fast", "Portrait / fine edges",
    or "General purpose" descriptions backed by model registry metadata.
-   Clearly distinguish free/local models from VIP/server models.
-   Avoid showing disabled VIP controls as if they are available to free
    users.
-   Use progressive disclosure for advanced settings.
-   Provide empty, loading, processing, completed, failed, offline,
    unsupported-device, and quota states.

### 4.3 UX reliability

-   Never lose the original image during processing.
-   Disable duplicate submission while a job is active; allow safe
    cancellation.
-   Show actionable errors, not raw exception strings.
-   Keep the export action unavailable until a valid result exists.
-   Confirm destructive reset when it would discard a completed result
    or edits.
-   Use deterministic file naming and correct MIME types.
-   Ensure transparency is real alpha, not a checkerboard baked into the
    exported image.
-   Prevent stale async results from replacing a newer selected image.
-   Revoke object URLs and dispose inference resources on
    replacement/unmount.
-   Use stable state transitions and test invalid transitions.

### 4.4 Accessibility and design system

-   Meet WCAG 2.2 AA as the target.
-   Full keyboard navigation, visible focus, semantic labels, accessible
    dialogs, screen-reader status announcements, and reduced-motion
    support.
-   Never communicate state using color alone.
-   Maintain readable contrast, touch targets, and responsive
    typography.
-   Build reusable tokens for spacing, typography, radii, borders,
    surfaces, shadows, and motion.
-   Reuse existing UI primitives where sound; remove duplicate one-off
    controls.
-   Avoid visual effects that reduce canvas contrast or make the editor
    feel slower.

### 4.5 Studio acceptance criteria

-   Main workflow works at common desktop and mobile breakpoints.
-   Keyboard-only user can import, process, compare, and export.
-   No duplicate processing on rapid clicks.
-   Cancel/retry and image replacement do not produce stale results.
-   Exported PNG retains alpha and expected dimensions.
-   Errors are understandable and recoverable.
-   No regressions to the free local inference path.

------------------------------------------------------------------------

## 5. Phase 3 --- Preserve and harden the \$0-first free pipeline

### 5.1 Free path contract

The free tier remains:

-   One image per operation.
-   In-browser ONNX inference.
-   Existing BiRefNet-lite int8, 512px model as the default unless audit
    proves a compatibility issue.
-   WASM SIMD where supported and WebGPU where supported.
-   No required login, billing, database, server inference, or
    first-party API call.
-   No telemetry that is required for inference to work.
-   No remote fallback that unexpectedly incurs cost.

### 5.2 Runtime selection

-   Feature-detect WebGPU and required capabilities; never assume
    availability.
-   Keep a reliable WASM fallback.
-   Handle unsupported SIMD/WebGPU, low memory, context loss, model
    download failure, and browser tab suspension.
-   Lazy-load runtime/model code only when needed.
-   Cache immutable model assets with versioned URLs and content hashes.
-   Verify manifest integrity and avoid mutable "latest" asset URLs in
    production.
-   Do not download all premium models to free users.
-   Record runtime/model version in local diagnostic output without
    collecting image content.

### 5.3 Performance and reliability

Set and measure budgets for: - initial application JS; - time to
interactive; - model download size; - model initialization; - inference
latency by device class; - peak memory; - export latency.

Use representative low-, mid-, and high-range devices. Optimize only
against measured regressions. Add memory cleanup and repeated-run tests.

------------------------------------------------------------------------

## 6. Phase 4 --- Cloudflare migration

### 6.1 Target topology

``` text
Browser
  |
  +-- Cloudflare static assets / Workers frontend
  |      +-- small app assets (<= 25 MiB per file)
  |      +-- model manifest
  |
  +-- R2 custom asset domain
  |      +-- ONNX checkpoints > 25 MiB
  |      +-- WASM/runtime files > 25 MiB
  |      +-- large model shards and versioned assets
  |
  +-- Cloudflare Worker API (only for paid/account features)
         +-- session/auth verification
         +-- Zod request validation
         +-- entitlement and quota enforcement
         +-- idempotent job creation
         +-- billing webhook verification
         +-- queue producer/status APIs
              |
              +-- Cloudflare Queues / Workers consumers
              +-- D1 or existing Postgres through a compatible adapter
              +-- R2 private user uploads/results
              +-- Cron Triggers for cleanup/reconciliation
```

Use Cloudflare Workers with static assets for the unified app/API
deployment if compatible with the existing framework. Cloudflare Pages
is also acceptable if it is the least-risk migration path. Choose one
deployment model and document why; do not run two competing production
architectures.

### 6.2 25 MiB asset routing rule

Cloudflare Pages and Workers static asset limits are **25 MiB per
individual asset**. Therefore:

-   Files at or below 25 MiB may be deployed as static assets, subject
    to file-count and deployment constraints.
-   Files larger than 25 MiB must be stored in R2 and served through a
    controlled custom domain such as `static.example.com`.
-   Inventory by exact bytes; do not interpret "25 MB" as a safe
    boundary without checking MiB.
-   Put every large `.wasm`, `.onnx`, model shard, and other binary
    asset in R2.
-   Keep manifests and small metadata files in the app deployment.
-   Preserve directory/key structure or update every manifest reference
    consistently.
-   Use immutable, content-hashed or versioned object keys.
-   Set correct `Content-Type`, `Cache-Control`, CORS, and range-request
    behavior as required by the runtime.
-   Validate R2 delivery from supported browsers before removing old
    origins.

Use separate R2 buckets or clear key prefixes for: 1. public, immutable
model/runtime assets; 2. private user uploads; 3. private generated
results and temporary outputs.

Never place private uploads/results in a public model bucket.

### 6.3 R2 asset migration procedure

1.  Generate an inventory: path, size, SHA-256, current URL, MIME type,
    license/source, target key.
2.  Create development and production buckets.
3.  Configure a dedicated custom domain for public immutable model
    assets.
4.  Upload assets and verify object size/hash after upload.
5.  Configure CORS for the production app origin(s), including only
    required methods and headers.
6.  Test direct browser fetch, range requests if needed, cache behavior,
    and WASM/ONNX runtime loading.
7.  Update model manifest and runtime URLs.
8.  Test fresh browser, warm cache, offline/retry, and corrupted/partial
    download scenarios.
9.  Deploy app and monitor asset failures.
10. Retain old asset origin until rollback window closes.

Use multipart upload for large files where appropriate. Do not proxy
large model or user-image bodies through a Worker unless there is a
compelling, measured reason.

### 6.4 Cloudflare backend services

Preferred starting design:

-   **Workers:** API and lightweight request orchestration.
-   **R2:** large public model assets and private user files.
-   **Queues:** asynchronous paid/batch inference jobs when the workload
    requires background execution.
-   **Cron Triggers:** cleanup, reconciliation, and scheduled
    maintenance.
-   **D1:** viable native relational persistence for a new, modest
    transactional workload if SQLite semantics and limits fit.
-   **Existing Neon/Postgres:** retain temporarily if already
    provisioned and migration risk is high; use a Cloudflare-compatible
    connection approach such as Hyperdrive where supported. Do not
    migrate database and hosting simultaneously without a tested
    rollback.
-   **Durable Objects:** use only if strong per-key coordination, rate
    limiting, or stateful coordination is needed; do not add by default.

Select D1 vs Postgres after inspecting existing schema, transactions,
concurrency needs, data volume, and migration cost. Keep Drizzle if
supported by the chosen driver and it remains a good fit.

### 6.5 Cloudflare deployment and operations

-   Add `wrangler.toml`/`wrangler.jsonc` and environment-specific
    bindings.
-   Keep development, preview/staging, and production resources
    isolated.
-   Use Cloudflare secrets for API keys and webhook secrets.
-   Never commit `.dev.vars`, tokens, service credentials, or generated
    secret files.
-   Add CI for typecheck, lint, unit tests, integration tests, build,
    migration checks, and deployment.
-   Use gradual deployment/rollback where supported.
-   Add health checks and structured observability.
-   Document DNS, custom domains, TLS, caching, redirects, security
    headers, and rollback.
-   Verify current Cloudflare quotas/pricing before launch; do not
    promise a permanently \$0 commercial service.

### 6.6 Upload flow for private files

For large user uploads:

1.  Authenticated Worker validates request metadata and entitlement.
2.  Worker issues a short-lived, scoped upload authorization or
    presigned URL.
3.  Browser uploads directly to private R2.
4.  Worker verifies ownership, object key, expected size, and content
    metadata before job creation.
5.  Results remain private and are delivered using short-lived
    authorized URLs.
6.  Cleanup jobs expire temporary inputs and outputs according to
    documented retention policy.

Do not trust a client-supplied URL as proof of ownership. Avoid
arbitrary URL fetching/SSRF.

------------------------------------------------------------------------

## 7. Phase 5 --- API, security, billing, and idempotency

Implement paid features only after the free pipeline and deployment are
stable.

### 7.1 Security invariants

-   Server-side entitlement check for every paid operation.
-   User identity comes from a verified session, never a request-body
    `userId`.
-   Validate all request bodies and query parameters before database or
    provider I/O.
-   Validate environment variables at startup.
-   Rate-limit authenticated endpoints by user ID and unauthenticated
    surfaces by IP.
-   Use typed domain errors; map them to safe HTTP responses at the
    boundary.
-   Never return stack traces, raw SQL/provider errors, secrets, or
    internal paths.
-   Use structured logs with `userId`, `jobId`, `modelId`, and event
    names, while minimizing personal data.
-   Store secrets only in Cloudflare secrets or the chosen provider's
    encrypted secret manager.
-   Separate dev/staging/production credentials.

### 7.2 Idempotency --- mandatory for paid resources

Use the supplied idempotency pattern: lookup first for fast replay, but
rely on a database unique constraint as the atomicity guard. On a unique
conflict, re-read and return the winning record.

Required uniqueness constraints:

-   `batch_jobs(user_id, idempotency_key)`;
-   `webhook_events(provider, event_id)`;
-   `usage_ledger(idempotency_key)`;
-   any credit purchase/consumption key that can otherwise be replayed.

Use deterministic per-image ledger keys such as
`${jobId}:${imageIndex}`. Never generate a new random key for a retry of
the same logical action.

Test concurrent duplicate submissions and prove only one paid job/usage
record is created.

### 7.3 Webhook verification

-   Verify provider signature using the provider's official SDK/method
    before parsing or processing event semantics.
-   Never compare HMAC strings with ordinary `===`.
-   Persist event ID with a unique constraint.
-   Duplicate event returns success without reapplying state.
-   Update subscription/credit state transactionally after durable event
    recording.
-   Do not grant entitlement based on checkout redirect or browser
    callback.
-   Return success only when the event is durably recorded; make
    downstream work retry-safe.

### 7.4 Suggested API surface

Adapt to existing routes and naming:

``` text
POST /api/v1/checkout/session
POST /api/webhooks/{provider}
GET  /api/v1/entitlement
POST /api/v1/batch-jobs
GET  /api/v1/batch-jobs/{id}
POST /api/v1/uploads
POST /api/v1/exports/{id}/signed-url
```

Every request/response shape must be schema-validated. Return `404` for
a job that does not belong to the caller to avoid leaking its existence.

Suggested job states:

``` ts
type JobStatus = "queued" | "processing" | "completed" | "failed" | "canceled";
```

Do not expose paid batch controls to the free user as an active
capability. The UI may cache entitlement for display only; the API must
re-check it at execution time.

### 7.5 Billing provider

Keep billing behind a `BillingProvider` adapter. The supplied notes
discuss Polar, Lemon Squeezy, and Paddle, but availability,
seller-country support, onboarding, fees, and payout rules must be
re-verified before selecting one. Do not assume Stripe or any other
provider is available for a Morocco-based seller without checking
current official eligibility.

------------------------------------------------------------------------

## 8. Phase 6 --- Hugging Face model organization and temporary GPU testing

### 8.1 Repository organization

Use the **existing Hugging Face organization/space** and preserve
existing models. The organization slug and current repo inventory are
not specified in the supplied source; discover them from the
authenticated Hugging Face account before writing anything.

-   Inventory existing model repos, revisions, files, licenses, and
    current Space configuration.
-   Do not overwrite or delete existing models.
-   Copy approved model artifacts and model cards into clearly named
    repos under the existing organization.
-   Preserve upstream attribution, license, source commit/revision, and
    conversion/export provenance.
-   Use Git LFS/Xet-compatible upload workflows for large files as
    appropriate.
-   Pin exact revisions in the application model manifest.
-   Do not store HF tokens in repository files or frontend code.
-   Record hashes for every copied artifact.

Suggested naming pattern (replace `${HF_ORG}` only after verifying the
real org):

``` text
${HF_ORG}/smartcut-birefnet-hr-matting
${HF_ORG}/smartcut-ben2-base
${HF_ORG}/smartcut-birefnet-v2-dis5k
${HF_ORG}/smartcut-birefnet-v2-lite-dis5k
${HF_ORG}/smartcut-gpu-smoke-test
```

If matching repositories already exist, update them safely through a new
revision rather than creating duplicates.

### 8.2 Temporary GPU Space

Create or adapt one private/unlisted test Space if supported by the
account and workflow. It is a **manual evaluation harness**, not a
public production inference API.

Required controls:

-   CPU/static configuration by default where possible.
-   GPU is enabled only for a deliberate test session.
-   Run one manual session of about five minutes per day.
-   Capture model load time, warm-up time, per-image latency, peak VRAM,
    peak RAM, throughput, and errors.
-   Run a fixed, versioned evaluation image set with appropriate rights.
-   Compare outputs using the same preprocessing, postprocessing, and
    evaluation settings.
-   Save structured results and environment metadata.
-   Stop, pause, or downgrade GPU hardware immediately after the test.
-   Verify the Space is no longer running on paid GPU hardware.
-   Do not schedule an always-on GPU or unattended daily GPU process.

Hugging Face's published Spaces pricing lists T4 small at \$0.40/hour
and L4 at \$0.80/hour at the time checked. Five minutes of active
runtime is approximately \$0.033 for T4 or \$0.067 for L4 before any
billing-minute rounding or other costs. A 30-day five-minute schedule is
approximately \$1.00 or \$2.00 respectively if each session is actually
limited to five billed minutes. GPU Spaces are billed while running; an
upgraded Space can remain running indefinitely unless paused or
configured to sleep. Verify the actual account price and billing
behavior before each test cycle.

**Do not promise the GPU test is \$0.** Free CPU/ZeroGPU/community-grant
access may be available, but capacity and eligibility are not
guaranteed. If using a free grant/ZeroGPU, document queue, duration, and
hardware variability.

### 8.3 Daily five-minute manual test protocol

1.  Confirm test dataset version and model revision.
2.  Enable the chosen GPU and note start time/hardware.
3.  Load model; record cold-start and initialization duration.
4.  Warm up with a fixed small number of images; exclude warm-up from
    steady-state latency.
5.  Run the fixed evaluation set; record per-image metrics and runtime.
6.  Save JSON/CSV result with model hash, runtime version, GPU, input
    dimensions, timestamp, and evaluation script commit.
7.  Compare against the prior accepted revision.
8.  Pause/downgrade the Space and verify GPU billing stops.
9.  Update `docs/models/EVALUATION_LOG.md`.

The test harness must fail loudly if it cannot confirm model revision,
dataset version, or output dimensions.

### 8.4 Later Modal migration

Keep the inference API behind an adapter so Modal can replace Hugging
Face for production GPU inference later. Do not couple the frontend or
domain layer to Gradio, HF Space URLs, or Modal SDK calls.

Before production Modal rollout, benchmark actual concurrency, cold
starts, queue time, GPU utilization, model memory, throughput, retry
behavior, and per-image cost. Modal is a future target, not a current
dependency.

------------------------------------------------------------------------

## 9. Phase 7 --- Model registry, provenance, and quality claims

### 9.1 Registry schema

Every model entry must contain fields equivalent to:

``` ts
type ModelDefinition = {
  id: string;
  displayName: string;
  tier: "free" | "vip";
  task: "background-removal" | "portrait-matting" | "general-segmentation";
  sourceRepo: string;
  sourceRevision: string;
  artifactUrl: string;
  sha256: string;
  license: string;
  inputWidth: number;
  inputHeight: number;
  outputType: "alpha-matte" | "mask";
  runtimeSupport: Array<"webgpu" | "wasm" | "remote">;
  trainedOn: string | null;
  trainingDataset: string | null;
  qualityMetrics: Array<{
    metric: string;
    value: number;
    dataset: string;
    sourceUrl: string;
    variantSpecific: boolean;
  }>;
  status: "candidate" | "testing" | "approved" | "deprecated";
};
```

Add optional architecture, parameter count, quantization, file size,
hardware benchmark context, and model-card URL. Keep `trainedOn` null
when no trustworthy date is available. "Imported to HF" is not a
training event.

### 9.2 Model entries required by supplied VIP Model Pack

#### Existing free model --- preserve

**BiRefNet-lite engine, int8, 512px**

-   Existing free-tier default.
-   Browser-side ONNX/WASM; WebGPU when supported.
-   Do not change its default configuration or gate it behind VIP.
-   Verify actual artifact path, model version, size, license, and
    output behavior during audit.

#### VIP model 1 --- BiRefNet_HR-matting (v1)

-   Upstream: `ZhengPeng7/BiRefNet-matting`
-   ONNX export reference: `PinkPixel/birefnet-hr-matting-onnx`
-   License in supplied specification: MIT; verify the exact export and
    upstream license files.
-   Input: 2048 × 2048.
-   Output: soft alpha matte, not merely a hard binary mask.
-   Intended use: portrait, hair, fur, and fine edges.
-   Quality reference caveat: no official benchmark table isolating this
    HR-matting variant was identified in the supplied specification. The
    closest cited reference is the **base BiRefNet method**, as reported
    in the BEN3 model card on DIS-TE1--4 (2,000 test images): Weighted F
    0.858, Max F 0.900, MAE 0.035, S-measure 0.901, Mean E-measure
    0.934. Label this explicitly as a method-level reference, **not an
    HR-matting-specific score**.

#### VIP model 2 --- BEN2 Base

-   Upstream: `PramaLLC/BEN2`
-   ONNX export reference: `moonbox-dev/BEN2-ONNX`
-   License: MIT for the Base model only; verify export license and do
    not include the proprietary enhanced/commercial model.
-   Input: 1024 × 1024.
-   Intended use: lower-cost portrait option with confidence-guided
    refinement for uncertain pixels and fine edges.
-   Supplied official evaluation reference (arXiv:2501.06230): MAE
    0.0244 and S-measure 0.937 on DIS5K.
-   Preserve dataset and metric labels exactly; do not imply this is a
    direct head-to-head comparison against other models unless test
    protocols match.

#### VIP model 3 --- BiRefNet-V2 (DIS5K)

-   Upstream: `ZhengPeng7/BiRefNet-V2-DIS5K`
-   Paper reference: `arXiv:2611.11272`
-   License in supplied specification: MIT; verify exact repo/license.
-   Input: 1024 × 1024.
-   Intended use: default general-purpose VIP model for unknown image
    types and unattended workflows.
-   Supplied paper summary: improves on BiRefNet v1 across reported
    metrics on DIS, COD, and HRSOD.
-   Supplied runtime figure: 18.4 FPS and 3.2 GB peak memory at 1024 ×
    1024 on one RTX 5090, versus v1 at 15.3 FPS and 3.5 GB on the same
    hardware.
-   Publish these numbers only with the paper citation and
    hardware/context label.

#### VIP model 4 --- BiRefNet-V2_lite-DIS5K

-   Upstream: `ZhengPeng7/BiRefNet-V2_lite-DIS5K`
-   License in supplied specification: MIT; verify exact repo/license.
-   Input: 1024 × 1024; smaller backbone.
-   Intended use: lower-cost, high-volume VIP batch/automation.
-   Supplied paper scaling-study reference: DINOv3-S+ backbone, 35M
    parameters, 0.907 on DIS-VD at 34.1 FPS; compared in that study with
    fully fine-tuned Swin-L BiRefNet v1 at 0.891 on the same benchmark.
-   Do not omit benchmark dataset or architecture context. Do not assume
    FPS hardware context if the paper does not explicitly provide it.

#### Explicitly excluded from production registry --- BEN3

-   `PramaLLC/BEN3` is evaluation-only for this task.
-   Supplied source says the public repo releases only the
    hypothesis-generator stage; headline Weighted F 0.905 on DIS-TE1--4
    applies to a non-public full fusion pipeline, while the public
    generator reports 0.8915.
-   Do not wire BEN3 into the production VIP registry.
-   Do not market the non-public full-pipeline score as the score of the
    public checkpoint.

### 9.3 Model status and quality labels

Use explicit states:

-   **Candidate:** source/license/artifact review incomplete.
-   **Testing:** loaded in a reproducible harness; evaluation ongoing.
-   **Approved:** license, integrity, compatibility, quality, and
    regression tests passed.
-   **Deprecated:** retained only for reproducibility/rollback; not
    selectable by new users.

Every quality metric must include dataset, metric name, value, source
URL, model variant specificity, and hardware context when relevant. A
score from one dataset is not a universal "quality percentage."

### 9.4 Model acceptance tests

-   Verify checksum and artifact revision.
-   Load model in target runtime.
-   Validate input preprocessing and output dimensions/range.
-   Confirm alpha output is correctly interpreted.
-   Run portrait, hair/fur, product, transparent/white/complex
    background, low-light, and edge-case samples.
-   Measure latency, peak memory, failure rate, and output quality.
-   Test browser fallback and GPU path independently.
-   Compare against current free model and previous approved revision.
-   Confirm VIP gating cannot be bypassed from the client.
-   Ensure BEN3 is absent from production model selector/manifest.

------------------------------------------------------------------------

## 10. Phase 8 --- Landing page, product messaging, and pricing

### 10.1 Replace stale claims with registry-driven facts

Audit every landing-page number and claim: model count, model names,
resolution, quality, speed, batch size, pricing, free-tier limits,
supported formats, and feature availability.

-   Generate model-related copy from the same registry used by the
    Studio wherever practical.
-   Display only approved models as available.
-   Distinguish "available now" from "in evaluation" and "planned."
-   Do not describe Hugging Face test models as production inference.
-   Do not publish invented training dates or "trained" badges.
-   Use "model updated/imported" only when that is the event actually
    recorded.
-   Remove outdated "VIP adds..." claims unless those features are
    implemented and server-enforced.
-   Cite public benchmark sources next to the metric or in a clear
    methodology section.
-   Do not combine incomparable metrics into a single percentage or
    leaderboard.

### 10.2 Marketing positioning

Recommended product hierarchy:

-   **Free:** private, local, one-image background removal; no account
    required; runs on the user's device.
-   **VIP / Pro (only after implementation):** higher-quality model
    choices, batch processing, and automation only where each feature is
    actually deployed, entitlement-protected, and costed.
-   **Coming soon:** clearly labeled future features; do not imply
    availability.

Focus copy on user outcomes (clean edges, transparent exports, faster
workflow, batch productivity) and explain model choice in plain
language. Avoid unsupported superlatives such as "best," "perfect," or
"100% accurate."

### 10.3 Per-image variable cost model

Do not set a final price from GPU hourly price alone. Calculate full
variable cost per successful image:

``` text
C_image =
  C_inference
+ C_input_storage
+ C_output_storage
+ C_R2_operations
+ C_egress_or_delivery
+ C_queue_and_worker
+ C_retry_and_failure_allowance
+ C_payment_variable_fee
+ C_other_provider_costs
```

For GPU inference:

``` text
C_inference_per_image =
  (GPU_cost_per_second × measured_seconds_per_image)
  + amortized_model_load_cost
  + allocated_idle_or_warm_capacity_cost
```

For a manually started, short-lived GPU test Space, allocate the actual
billed session cost across the test images; do not confuse this
evaluation cost with production marginal cost.

### 10.4 Base price and value-based price

Use a two-part pricing decision:

**Cost floor**

``` text
minimum_net_revenue_per_image =
  C_image / (1 - target_gross_margin)
```

Then account for payment processor fees, taxes handled by the merchant
of record, refunds, and currency conversion. If a payment fee is a
percentage plus fixed amount, calculate the effective fee at each
expected transaction size.

**Value ceiling**

Estimate what the workflow is worth to the customer: time saved, images
processed, consistency, avoided manual editing, and business throughput.
Validate willingness to pay with interviews and conversion tests. Price
by customer segment and usage pattern, not only by raw GPU seconds.

### 10.5 Recommended commercial structure to test

-   Keep the free local single-image flow free and independent.
-   Test a prepaid credit pack or usage-based per-image price for
    variable inference workloads.
-   Offer a subscription only if users receive recurring value (batch
    tools, workflow automation, priority access, or a meaningful
    included quota).
-   Include a clear quota and overage policy.
-   Consider model-specific credit weights only if measured
    compute/quality differences justify the complexity.
-   Do not sell "unlimited" GPU usage without concurrency, abuse, and
    cost controls.
-   Use a server-side usage ledger; do not rely on client counters.

### 10.6 Pricing experiments

Test at least: - one low-friction entry pack; - one larger pack with a
modest volume discount; - one recurring plan with a bounded monthly
allowance.

Measure: - conversion rate; - average revenue per paying user; - images
per paying user; - cost per successful image; - gross margin after
payment fees; - refund/chargeback rate; - repeat purchase and churn; -
support burden.

Do not choose prices until actual model latency, provider/GPU cost, R2
delivery, payment fees, and expected utilization are measured. Put
current assumptions and calculation date in
`docs/business/UNIT_ECONOMICS.md`.

------------------------------------------------------------------------

## 11. Phase 9 --- Testing strategy and release gates

### 11.1 Test pyramid

Prioritize tests in this order:

1.  Pure domain functions: entitlement, pricing, model eligibility,
    state transitions.
2.  Inference adapter tests: input/output contracts, runtime fallback,
    disposal, cancellation.
3.  Idempotency concurrency tests: same key submitted concurrently
    creates one job and one usage entry.
4.  Webhook signature rejection and duplicate-event tests.
5.  R2 integration tests: upload authorization, object ownership,
    MIME/size validation, signed URL expiry.
6.  API integration tests for paid endpoints.
7.  Studio component and workflow tests.
8.  Browser end-to-end tests across representative
    viewport/device/runtime configurations.

### 11.2 Required regression matrix

-   Existing free model loads and produces valid alpha output.
-   WASM path works without WebGPU.
-   WebGPU path works where supported.
-   Large model/WASM files load from R2.
-   25 MiB boundary behavior is correct.
-   Failed model fetch can retry.
-   Rapid double click does not duplicate a job.
-   Cancel and replace image do not leak memory or apply stale output.
-   PNG transparency is preserved.
-   Model registry filters free/VIP correctly.
-   Unauthorized users cannot call VIP endpoints successfully.
-   Forged webhook is rejected before event processing.
-   Duplicate webhook is harmless.
-   Concurrent idempotent requests create one billable operation.
-   Batch job ownership is enforced.
-   Rate limits return a retry hint.
-   Secrets are absent from built assets, logs, and repository history.

### 11.3 CI release gates

A release must pass:

-   clean install from lockfile;
-   lint;
-   TypeScript;
-   unit tests;
-   integration tests;
-   production build;
-   dependency/security scan;
-   model manifest validation;
-   asset hash/size validation;
-   accessibility smoke checks;
-   browser E2E smoke tests;
-   migration dry-run/rollback check where database changes exist.

Do not mark a test as passed if it was skipped, mocked away, or not run.
Report exact command and result.

------------------------------------------------------------------------

## 12. Phase 10 --- Rollout and rollback

### Staged rollout

1.  Baseline and audit only.
2.  Safe dead-code/dependency cleanup.
3.  Internal Studio refactor behind unchanged inference behavior.
4.  Add model registry and tests without exposing new models.
5.  Move large static assets to R2 and validate URLs.
6.  Deploy static frontend on Cloudflare staging.
7.  Move non-paid API endpoints if required.
8.  Add paid API/data/billing only after security and idempotency tests
    pass.
9.  Run Hugging Face manual GPU evaluations.
10. Approve VIP models one by one.
11. Update landing page only to reflect verified shipped capabilities.
12. Gradual production rollout and monitoring.

### Rollback requirements

-   Keep the previous frontend deployment available.
-   Keep old model asset URLs working during the rollback window.
-   Version model manifests and preserve the previous known-good
    manifest.
-   Make database migrations additive where possible; document
    down/forward recovery.
-   Never delete source model artifacts as part of a deployment cleanup.
-   If a model causes regressions, remove it from selectable registry
    while retaining its artifact and evaluation record.
-   If paid job processing fails, stop accepting new paid jobs safely;
    do not corrupt usage ledger or lose completed results.

------------------------------------------------------------------------

## 13. Documentation deliverables

The agent must create/update:

``` text
docs/audit/BASELINE.md
docs/architecture/SYSTEM_OVERVIEW.md
docs/architecture/CLOUDFLARE_DEPLOYMENT.md
docs/architecture/MODEL_ASSET_DELIVERY.md
docs/models/MODEL_REGISTRY.md
docs/models/EVALUATION_PROTOCOL.md
docs/models/EVALUATION_LOG.md
docs/business/UNIT_ECONOMICS.md
docs/operations/DEPLOYMENT_RUNBOOK.md
docs/operations/ROLLBACK_RUNBOOK.md
docs/testing/TEST_MATRIX.md
```

Also update README, environment example (without secrets), CI workflow,
and deployment configuration.

------------------------------------------------------------------------

## 14. Agent execution protocol

Work in small phases and report evidence after each phase.

For each phase:

1.  State the repository facts discovered.
2.  State files changed and why.
3.  State removed code/dependencies and proof they were unused.
4.  Run relevant tests and include exact outcomes.
5.  Record unresolved risks and decisions requiring owner approval.
6.  Do not silently change product scope, billing provider, database
    provider, model license, or public pricing.
7.  Commit in logical units with descriptive messages if repository
    write access is available.
8.  Never claim deployment, model upload, or GPU shutdown unless the
    action was actually performed and verified.

### Required final handoff

-   Architecture summary and migration map.
-   Obsolete code/dependency removal report.
-   Studio UX changes and accessibility results.
-   Free pipeline regression results.
-   Cloudflare resources/configuration and deployed URLs, if actually
    deployed.
-   R2 inventory with sizes, hashes, and verification status.
-   Hugging Face repos/revisions copied, if actually copied.
-   GPU test logs and verified pause/stop evidence.
-   Model registry with source citations and status.
-   Landing-page claims changed and evidence.
-   Unit economics with assumptions and sensitivity analysis.
-   Test matrix with pass/fail/skipped status.
-   Remaining risks, known limitations, and rollback instructions.

------------------------------------------------------------------------

## 15. Explicit unknowns --- verify, do not guess

The supplied files do not establish:

-   current repository contents or current branch state;
-   current frontend framework/version and test coverage;
-   the Hugging Face organization slug and existing model repository
    inventory;
-   whether all four VIP checkpoints have compatible ONNX exports;
-   exact artifact sizes, hashes, and export licenses;
-   training dates and training datasets for every model;
-   current production inference cost per image;
-   selected billing provider and confirmed seller-country eligibility;
-   final pricing, gross-margin target, or customer willingness to pay;
-   whether D1 or an existing Postgres database is the better migration
    choice;
-   whether any paid API, auth, or VIP functionality has since been
    implemented.

Resolve these during reconnaissance and record the evidence before
making irreversible changes.

------------------------------------------------------------------------

## 16. External references checked for this specification

Vendor prices and limits change. Re-check them before deployment or
purchasing capacity.

-   Cloudflare Pages limits (25 MiB maximum per individual static asset;
    larger files should be served from R2):
    https://developers.cloudflare.com/pages/platform/limits/
-   Cloudflare Workers limits (static asset size and request limits):
    https://developers.cloudflare.com/workers/platform/limits/
-   Cloudflare R2 limits (object and upload limits):
    https://developers.cloudflare.com/r2/platform/limits/
-   Cloudflare Pages-to-Workers migration guidance:
    https://developers.cloudflare.com/pages/migrate-to-workers/
-   Hugging Face Spaces overview and hardware:
    https://huggingface.co/docs/hub/spaces-overview
-   Hugging Face GPU Spaces billing and lifecycle:
    https://huggingface.co/docs/hub/spaces-gpus
-   Hugging Face current pricing: https://huggingface.co/pricing
-   BEN2 paper: https://arxiv.org/abs/2501.06230
-   BiRefNet-V2 paper reference supplied by project:
    https://arxiv.org/abs/2611.11272

**End of master specification.**
