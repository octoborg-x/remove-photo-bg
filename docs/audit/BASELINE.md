# Repository Baseline Audit

**Date:** 2026-12-08  
**Commit:** dfa671b (main)  
**Branch:** main (up to date with origin/main)

---

## 1. Current Architecture and Dependency Inventory

### 1.1 Framework & Versions

| Component | Version | Notes |
|-----------|---------|-------|
| TypeScript | 5.6.0 | Strict mode enabled |
| Vite | 5.4.21 | Build tool + dev server |
| Vitest | 2.1.9 | Unit test runner |
| ESLint | 9.39.5 | With typescript-eslint |
| Tailwind CSS | 4.3.5 | Vite plugin |
| onnxruntime-web | 1.29.0 | WASM inference runtime |
| onnxruntime-node | 1.29.0 | Dev-only for eval scripts |
| Puppeteer Core | 23.11.1 | Browser testing |

### 1.2 Project Structure

```
src/
├── main.ts (258KB) - Main orchestration, Studio shell, all feature wiring
├── style.css (224KB) - All styles, includes Tailwind
├── studio-ai.css (16KB) - Additional studio styles
├── fonts.css (1KB) - Font loading
├── test-setup.ts - Vitest setup
├── assets/ - Static assets
├── features/
│   ├── analytics/ - Privacy-first analytics (consent-gated)
│   ├── automation/ - Batch workflow presets (uncapped queue)
│   ├── background-removal/ - Core inference pipeline
│   ├── command-palette/ - Keyboard shortcuts
│   ├── compare-slider/ - Before/after comparison
│   ├── diagnostics/ - Quality metrics & reporting
│   ├── landing/ - Landing page ambient background
│   ├── scenes/ - Smart Scenes (static product backgrounds)
│   ├── social/ - Social export presets
│   ├── support-carousel/ - Help carousel
│   ├── showcase-gallery/ - Demo gallery
│   ├── theme/ - Dark/light theme
│   └── workspace-preview/ - Landing workspace preview
└── storage/
    ├── workspace-db.ts - IndexedDB persistence (30 projects, 100MB)
    └── quota.ts - Persistent storage request

public/
├── models/model_512_int8_fp16.onnx (60.8 MB) - Primary model
├── models-manifest.json - Model registry
├── wasm/ - onnxruntime-web WASM files
├── scenes/free/ - 8 WebP backgrounds (1600×1200)
├── scenes/premium/ - 8 concept WebP (locked)
├── eval-gallery/ - Evaluation images
├── test-images/ - Test images
├── sw.js - Service worker
└── demo/ - Demo assets
```

### 1.3 Key Architectural Patterns

- **Single-page application** built with Vite, served as static files
- **Client-side inference only** - No server inference for free tier
- **Web Workers** for inference (inference-worker.js, refinement-worker.js, scene-compositor-worker.js)
- **Service Worker** for offline caching (precache-manifest + per-model buckets)
- **IndexedDB** for workspace persistence (last 30 projects)
- **localStorage** for preferences (provider, mask adjust, export format, background)
- **No backend API** in the built bundle - pure static SPA

---

## 2. Baseline Test/Build Results

### 2.1 All Checks Pass

| Check | Command | Result |
|-------|---------|--------|
| Lint | `npm run lint` | ✅ Pass (0 errors) |
| TypeCheck | `npm run typecheck` | ✅ Pass (0 errors) |
| Unit Tests | `npm run test` | ✅ 833 tests pass (74 files) |
| Build | `npm run build` | ✅ Success (1.69s) |
| Eval Set Verify | `python3 scripts/eval/build-eval-set.py --verify` | ✅ 64 images OK |
| Accuracy Self-Test | `python3 scripts/eval/accuracy-benchmark.py --self-test` | ✅ OK |

### 2.2 Build Output Analysis

```
dist/
├── index.html (162 KB gzip: 28 KB)
├── assets/
│   ├── index-CuaD7icX.js (303 KB gzip: 94 KB)
│   ├── index-DddMqmwz.css (204 KB gzip: 36 KB)
│   ├── refinement-worker-BeZ1_Ky3.js (7 KB)
│   ├── scene-compositor-worker-CrleqsQ9.js (9.7 KB)
│   ├── plus-jakarta-sans-latin-eXO_dkmS.woff2 (27 KB)
│   └── jetbrains-mono-latin-6fWv1k7M.woff2 (31 KB)
├── models/model_512_int8_fp16.onnx (60.8 MB)
├── models-manifest.json (948 B)
├── wasm/
│   ├── ort.wasm.min.js (50 KB)
│   ├── ort-wasm-simd-threaded.mjs (24 KB)
│   └── ort-wasm-simd-threaded.wasm (13.3 MB)
├── sw.js (16 KB)
└── scenes/...
```

**Critical Finding:** The model file (60.8 MB) exceeds Cloudflare Pages' 25 MiB per-file limit and MUST be served from R2.

---

## 3. Routes and User Workflows

### 3.1 Application Routes

| Route | Description |
|-------|-------------|
| `/` | Landing page with demo workspace preview |
| `/?provider=wasm\|webgpu` | Force inference provider |
| `/?model=<id>` | Force model selection |
| `/?persist=1` | Enable IndexedDB persistence under automation |

### 3.2 Studio Tabs (STUDIO_TABS = ['step'])

Only **Photo tab is active** (others hidden with `data-empty-tab="true"`):

| Tab | ID | Status | Engine Controls |
|-----|-----|--------|-----------------|
| Photo | `step` | ✅ Active | ✅ Yes (console + sidebar) |
| Scene | `scene` | Hidden | ❌ No |
| Bulk | `bulk` | Hidden | ❌ No |
| Library | `library` | Hidden | ❌ No |
| Social | `social` | Hidden | ❌ No |
| Automation | `automation` | Hidden | ❌ No |

### 3.3 Core User Workflows

1. **Photo Processing**: Drop image → Auto-inference → Preview → Edit (crop/resize/retouch) → Export (PNG/JPG/ZIP)
2. **Library**: Session-only storage (12 entries), re-open without re-inference, versioning, ZIP export
3. **Smart Scenes**: Composite cut-out onto static backgrounds (Canvas 2D, no model), shadow/effects
4. **Social Export**: Platform presets, multi-size ZIP export (Photo or Scene source)
5. **Automation**: Preset library (Photo/Scene/Social/Composite), batch execution disabled (`AUTOMATION_RELEASE_ENABLED = false`)

---

## 4. Model and Asset Inventory

### 4.1 Shipped Model

| Property | Value |
|----------|-------|
| ID | `birefnet-lite-engine-512-int8-fp16` |
| Aliases | `qmix-cut-512` |
| File | `models/model_512_int8_fp16.onnx` |
| Size | 60,763,193 bytes (57.95 MiB) |
| SHA-256 | `10f1cf12d614b8b9db8a8dc9183c8525cbf6e020bb230e9b15daaf127012bc26` |
| Input Size | 512×512 |
| Output | Probability map (0-1) |
| Default | Yes |
| License | Apache-2.0 (from BiRefNet) |
| Source | Hugging Face model repo: `Octoborg/remove-photo-bg` |

### 4.2 WASM Runtime Assets

| File | Size | SHA-256 |
|------|------|---------|
| `ort.wasm.min.js` | 50,196 B | `f87630372da0668a72b4304e062365117cbe432d6060ca146799b1c1888460ae` |
| `ort-wasm-simd-threaded.mjs` | 24,218 B | `5a15f1fd086b3f6c2baf1f35105b8f502653b567e165cef80028870b39748747` |
| `ort-wasm-simd-threaded.wasm` | 13,961,845 B | `ec8580a9d7b9476ceee52e10a7f94124e4dc71a019d666ed6d4726697c109a4d` |

### 4.3 Scene Backgrounds (Free)

8 WebP files in `public/scenes/free/`, 1600×1200, thumbnails 480×360

### 4.4 Evaluation Set

64 test images in `public/eval-gallery/`, manifest verified

---

## 5. Obsolete Code Candidates

### 5.1 Hidden Studio Tabs (Code Still Present)

The following tabs are hidden via `data-empty-tab="true"` but all code remains:

| Tab | Panel ID | Key Files |
|-----|----------|-----------|
| Scene | `#panelScene` | `src/features/scenes/` (entire module) |
| Bulk | `#panelBulk` | `src/features/background-removal/bulk-batch.ts` |
| Library | `#panelLibrary` | `src/features/background-removal/session-library.ts` |
| Social | `#panelSocial` | `src/features/social/` |
| Automation | `#panelAutomation` | `src/features/automation/` |

**Evidence of non-use:** None - these are intentionally hidden but fully functional features. Removing would be a product decision, not dead code.

### 5.2 WebGPU WASM Files (Not Shipped by Default)

| File | Size | Status |
|------|------|--------|
| `ort.all.min.js` | ~37 MB | Only copied with `--webgpu` flag |
| `ort-wasm-simd-threaded.jsep.mjs` | - | Only copied with `--webgpu` flag |
| `ort-wasm-simd-threaded.jsep.wasm` | ~26 MB | Only copied with `--webgpu` flag |

**Note:** The CPU-only WASM bundle (13.3 MB) is the default. WebGPU files exceed 25 MiB limit and would need R2.

### 5.3 Vercel-Specific Build Script

`package.json:35` - `"vercel:build"` script references Vercel, strips large assets. May need Cloudflare equivalent.

### 5.4 Premium Scenes (Locked)

8 concept WebP files in `public/scenes/premium/` with `status: 'coming-soon'` - not selectable in UI.

---

## 6. Security and Accessibility Findings

### 6.1 Security

| Finding | Severity | Details |
|---------|----------|---------|
| No secrets in client code | ✅ Good | Analytics endpoint optional (`VITE_ANALYTICS_ENDPOINT`) |
| CSP strict by default | ✅ Good | `connect-src 'self'` unless analytics enabled |
| No upload path for images | ✅ Verified | `no-upload-path.test.ts` asserts no image data leaves browser |
| Model integrity verified | ✅ Good | SHA-256 pinned in manifest, verified at build |
| Rate limiting on analytics | ✅ Good | Cloudflare rate limiter (120 req/min) |
| CORS on HF space | ✅ Good | Model served from CORS-enabled HF space |

### 6.2 Accessibility

| Area | Status | Notes |
|------|--------|-------|
| Keyboard navigation | ✅ Tested | Command palette, all buttons accessible |
| Screen readers | ⚠️ Partial | Needs audit - complex canvas interactions |
| Color contrast | ✅ Tailwind | Uses design tokens, both themes |
| Focus management | ✅ Good | Visible focus rings, trap in modals |
| ARIA labels | ⚠️ Partial | Some canvas/tool areas lack labels |

---

## 7. Migration Risks and Rollback Plan

### 7.1 High-Risk Items

| Risk | Impact | Mitigation |
|------|--------|------------|
| Model file > 25 MiB | Blocks Cloudflare Pages deploy | **Must serve from R2** - create Worker to proxy |
| WASM threads need COEP/COOP | Breaks on some hosts | Service worker handles headers; verify on CF |
| WebGPU WASM > 25 MiB | Can't ship on Pages | Only enable for self-hosted/R2-served builds |
| IndexedDB persistence | Mobile Safari eviction | Best-effort only; `ensurePersistentStorage()` non-blocking |
| Service worker caching | Dev HMR conflicts | Dev: no manifest, shell cache empty |

### 7.2 Rollback Plan

1. **Frontend**: Keep previous Cloudflare Pages deployment active
2. **Model assets**: Keep old R2 URLs working during rollback window
3. **Model manifest**: Version manifests, preserve previous known-good
4. **Database**: D1 migrations are additive; document down/forward recovery
5. **Source artifacts**: Never delete model artifacts from HF space

### 7.3 Cloudflare Migration Specifics

| Resource | Current | Target | Notes |
|----------|---------|--------|-------|
| Static hosting | Vercel/any | Cloudflare Pages | Model must move to R2 |
| Analytics | Custom Worker | Cloudflare Workers + Analytics Engine + D1 | Already implemented |
| Model serving | HF Space | R2 (via Worker proxy) | Preserve SHA-256 verification |
| Build | GitHub Actions | Cloudflare Pages CI | Update workflow |

---

## 8. Summary

**Repository State:** Clean, all tests passing, build successful. The codebase is well-structured with clear feature boundaries.

**Critical Blockers for Cloudflare:**
1. Model file (60.8 MB) exceeds 25 MiB Pages limit → **Must use R2**
2. WebGPU WASM (26+ MB) also exceeds limit → **Gate behind R2 or self-hosted only**

**Recommended Phase 0 Actions:**
1. ✅ Baseline documented (this file)
2. Create R2 bucket and Worker for model/WASM delivery
3. Update `fetch-models.mjs` to upload to R2 instead of (or in addition to) `public/`
4. Update service worker to fetch from R2 Worker
5. Update CI to deploy to Cloudflare Pages

**No dead code removal recommended at this stage** - all hidden features are intentionally preserved for future activation.

