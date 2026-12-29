# remove-bg-photo

Browser-first background remover for product/marketplace photos. The BiRefNet
segmentation model runs **inside the user's browser** (ONNX Runtime Web via a
Web Worker); no image pixels leave the device.

> **All five MVP phases are complete** (delivery: [`PHASE5_REPORT.md`](./PHASE5_REPORT.md)).
> Phase 1 (feasibility) is closed in [`PHASE1_REPORT.md`](./PHASE1_REPORT.md);
> Phase 2 (product workflow) in [`PHASE2_REPORT.md`](./PHASE2_REPORT.md); Phase 3
> (legal/privacy documents, footer links, restrictive CSP) in
> [`PHASE3_REPORT.md`](./PHASE3_REPORT.md); Phase 4 (ESLint, Vitest unit tests,
> puppeteer-core browser tests, `npm run verify`) in
> [`PHASE4_REPORT.md`](./PHASE4_REPORT.md). Hardware (WebGPU) tests remain
> postponed until a GPU machine is available.

## Live site

**https://remove-photo-bg.vercel.app**

[![SmartCutAI landing page: hero with the SmartCutAI lockup, the drag-and-drop upload panel, and before/after examples](./docs/screenshots/live-site.png)](https://remove-photo-bg.vercel.app/)

## Quick start

```bash
npm ci                 # install (Node ≥ 20)
npm run fetch-models   # download + SHA-256-verify the model into public/models/
npm run dev            # http://localhost:12000  (dev:local → Vite's 5173)
```

Open the URL the dev server prints (not `index.html` directly — the page needs
Vite to compile `src/main.ts`). Pick a photo, press **Remove background**, and
download the cut-out as PNG (transparent, default), JPG, or WebP.

```bash
npm run verify         # lint + typecheck + unit tests + production build
npm run test:browser   # real-browser flow tests (needs Chromium + fetched model)
```

No secret or account is required — inference is entirely local. See
[`.env.example`](./.env.example) for the one optional build-time variable.

### Browser requirements

- A modern browser with **Web Workers + WebAssembly SIMD/threads**: Chrome/Edge
  ≥ 90, Firefox ≥ 90, Safari ≥ 15. WebGPU is used automatically on desktop when
  a modern hardware adapter is present; a phone adapter the gate has no evidence
  for defaults to WASM (CPU) and remains selectable. Otherwise the app runs on
  WASM.
- First visit downloads the model once (~68 MB by default) and caches it in the
  Cache API; later visits load it from the device.
- **Adaptive source size.** A decoded source is capped before it is read into an
  `ImageData`: 4096 px on desktop (the documented upload limit), 3072 px on a
  phone, and 2048 px on a phone reporting ≤ 2 GB of memory (or ≤ 2 cores). The
  original is never upscaled. A larger photo is reduced instead of rejected, and
  the Console states the change. `?maxSourceSide=` overrides the cap for
  scripted runs. See `MOBILE_OPTIMIZATION_REPORT.md`.

## Result — WASM path on a real phone

![BiRefNet_lite smoke test on an Android phone, WASM provider: input vase photo above a clean transparent-background cutout, with the run log below](./docs/screenshots/phone-wasm-smoke-test.jpg)

Android phone (Chrome 155, mobile UA), `provider=wasm`: 960×1400 input →
transparent PNG, 28.8% opaque, **6880 ms average over 5 warm inferences**.
The same page on the same phone with `provider=webgpu` (Adreno-6xx) was **not
faster** (≈6.6–6.7 s warm) and **mis-segmented the subject** (opaque rails left
on the object), while WASM was clean in every run. Evidence recorded in
`HARDWARE_TESTING.md` §4 and `smoke-results/device-phone-adreno-6xx/`.

The runtime is selectable in the UI (Advanced options → **Runtime**), with
`?provider=wasm` / `?provider=webgpu` overrides. WebGPU is the default **only
when a modern hardware GPU is present**: an adapter that is a software renderer
or is known to be slower or less accurate than the CPU path (Adreno 6xx, Intel
Gen-9) is skipped and the app runs on WASM. `classifyGpuAdapter()` in
`src/features/background-removal/provider-gate.ts` makes that call; the WASM
fallback still catches a GPU that fails to build/run the session, and
`?provider=wasm` rules the GPU out. See `PHASE1_REPORT.md`
§9 for why a wrong-but-clean mask was possible on the phone, and the fallback
behavior described below.

## What works (Phase 1)

- Model download + self-hosted serving (`fetch-models` verifies SHA-256).
- **Persistent model loading:** a service worker (`public/sw.js`) stores the
  model and the ONNX Runtime WASM binaries in the Cache API, so only the first
  visit downloads them. Later visits (including after closing the tab or
  restarting the browser) load from the device instead of re-fetching ~65 MB.
- ONNX Runtime Web (1.29.0) inference on **WASM (threaded)** or **WebGPU**,
  selectable in the UI and via `?provider=wasm` / `?provider=webgpu`. Default:
  WebGPU **only when a modern hardware GPU is present** — a software renderer
  (e.g. SwiftShader/llvmpipe) or a GPU known to be slower or less accurate than
  the CPU path (Adreno 6xx, Intel Gen-9) falls back to WASM. The check lives in
  `classifyGpuAdapter()` in `src/features/background-removal/provider-gate.ts`.
- Minimal page + Worker pre/post-processing: mask upscale to original
  dimensions, alpha composite, and a **format picker** for the download
  (PNG with transparency — the default — plus JPG on a white background and
  WebP when the browser can encode it).
- **Smart Scenes** (non-AI product backgrounds): place the cut-out on any of the
  twenty Free Pack environments, adjust position/scale/shadow, and export a
  composited PNG, JPG or WebP. See [Smart Scenes](#smart-scenes-product-backgrounds).
- Headless smoke harness (`run-smoke.mjs`) that records every network request
  (privacy check) and downloads the resulting PNG.
- Native-CPU reference inference (`reference-inference.py`) that produces the
  same model's masks fast, for correctness cross-checks.

### One inference implementation (the classic worker)

There is exactly **one** inference implementation, and it is
[`public/inference-worker.js`](./public/inference-worker.js) — a **classic**
(not module) Web Worker loaded by `src/main.ts` as
`new Worker('/inference-worker.js', { type: 'classic' })`. It is the only file
in the repo that calls `onnxruntime`'s `InferenceSession.create`.

It is deliberately *not* a TypeScript module worker under `src/`. A module
worker would be bundled by Vite, and Vite refuses to bundle the ONNX Runtime
loader files (`/wasm/*.mjs`, `/wasm/*.wasm`) that live in `public/` — they must
be fetched at runtime as plain same-origin static files, which is what
`importScripts('/wasm/ort.wasm.min.js')` gives us. Keeping the worker as a
plain file in `public/` also keeps its URLs (`/inference-worker.js`,
`/wasm/…`) out of the hashed build output, so the service worker can cache them
by a stable name. This is a hard constraint of the runtime, not a preference.

> An earlier Phase-1 experiment left a second, TypeScript "reference" worker at
> `src/features/background-removal/model.worker.ts`. It was never referenced by
> the app, so editing it changed nothing at runtime — a real drift hazard. It
> has been removed. `single-inference-worker.test.ts` now fails the build if a
> second session-creating worker appears or if the page stops loading the
> classic worker, so the two cannot diverge again.

## Requirements

- Node.js ≥ 20 (tested on v24)
- A browser with Web Workers + WebAssembly SIMD/threads (see
  [Browser requirements](#browser-requirements)); WebGPU is optional
- System Chromium for the headless smoke/browser tests (`/usr/bin/chromium`;
  override with `CHROME_BIN`)
- Python 3 + `pip` (only for the optional reference-inference script)
- A GPU with WebGPU is recommended for latency (see `PHASE1_REPORT.md`); WASM
  works everywhere

## Setup

See [Quick start](#quick-start) for the three commands. Open the URL the dev
server prints, not `index.html` itself: the page needs Vite to compile
`src/main.ts`, so opening the file directly (or through an editor's file
preview) renders a page that cannot start. On a remote sandbox, use the https
URL that forwards port 12000.

## Persistent model loading

The model and the ONNX Runtime WASM binaries (~14 MB) are large enough that
re-downloading them on every visit is the dominant cost of using the app. A
single model is served — the smallest artifact, weight-only quantised and
materialised to fp32 so the runtime kernels and the mask are identical to the
full-precision teacher:

The served artifact is named **Background Model 512 (INT8/FP16)** (technical id `birefnet-lite-engine-512-int8-fp16`), an
optimised **BiRefNet Lite** variant — the file keeps its precision-stating name:

| id (product name) | file | size | what |
|---|---|---|---|
| `birefnet-lite-engine-512-int8-fp16` (Background Model 512 (INT8/FP16)) | `models/model_512_int8_fp16.onnx` | 60.8 MB | int8 backbone + fp16 decoder; PyTorch debug metadata and duplicate initializers stripped (lossless). On the repo test images it reproduces the fp32 teacher at IoU@0.5 0.9987 with 0 pixels crossing the 0.5 threshold; on the wider 62-image eval set it averages 0.981 with one empty-mask miss (`clothing-04.jpg`). |

Every artifact was the raw export with its PyTorch `torch.onnx` debug metadata
and duplicate initializers removed (`scripts/distill/optimize-onnx.py --scope
none`), which is lossless: outputs are bit-identical, only the download is
smaller. See `OPTIMIZATION_REPORT.md` for the wider-set caveat.

Three weight-precision variants existed earlier (`model_512_int8_fp16`,
`model_512_int0_fp16`, `model_512_int0_fp32`). They are the **same graph**, and
because every variant is materialised to fp32 before running, the larger two
changed no visible output — only the download size. They were therefore removed
and the smallest is served alone; `?model=` still resolves for scripted runs.

A service worker (`public/sw.js`) keeps them on the device:

- On the first visit, `/models/*` and `/wasm/*` are fetched from the network and
  stored in a versioned Cache API bucket (`remove-bg-assets-<version>`).
- On every later visit the service worker serves them cache-first, so the model
  loads from the device. This survives closing the tab and restarting the
  browser (subject to the browser's normal storage-eviction rules).
- The page waits for the service worker to control it *before* starting the
  inference worker, so the worker's own fetches are cached on the first visit
  too. If the worker cannot take control within 5 s, the app still starts (a
  cache miss is a performance problem, not a correctness one).
- The page log reports `Asset cache ready (N artifact(s) already on this
  device)` and lists what was newly cached.
- The load is reported as named checkpoints (see below), so the UI says what is
  happening rather than only a percentage.

### Loading checkpoints and the three user-visible phases

The worker emits a `loading-progress` message at each milestone, and the page
renders it on the stage line and logs each stage once. The stages are:

`queued` → `runtime` → `cache-check` → `downloading` → `downloaded` →
`creating-session` → `session-ready` → `ready`

The UI groups those stages into the three things a visitor actually cares about,
so "waiting" is never a blank screen:

1. **Downloading the model** — the one measurable step. A small animated ring
   appears next to the model name and fills with the real percentage; the copy
   reads `Downloading <model> — 42%`.
2. **Preparing the model** — cache lookup, ONNX Runtime load and session
   creation. The ring spins indeterminately (there is no honest percentage here)
   and the copy reads `Preparing the model…`.
3. **Removing the background** — inference and compositing, shown in a small
   collapsed **Processing** panel that expands to a live step list
   (Download model → Prepare model → Remove background → Create image) plus the
   run log. While it works, the word *Processing* animates its colour.

Each progress message carries a monotonic `percent`, the bytes transferred and
expected total (while downloading), and the elapsed time since loading began.
On a cached visit the whole load takes ~1–2 s instead of the first-visit
download time.

### First-visit download confirmation

Before the first large download the page reads the (Chromium-only) Network
Information API. Wi-Fi, ethernet, and an unknown/desktop connection load
straight away; a **cellular or data-saver** connection shows a confirmation
stating the model size, and the download starts only after **Download**. A
phone or tablet with no Wi-Fi signal is treated as metered even on a fast link,
because Chrome on Android reports only `effectiveType: '4g'` for LTE and omits
the `type` field. The confirmation is skipped when the model is **already on
the device** (a Cache API check, so there is nothing left to download). Consent
is not remembered: the prompt is a per-session decision, so a later visit over
mobile data asks again. The model size is stated next to the model name
regardless of connection, and pressing **Remove background** also starts a
paused download. `?model=`/ `?provider=` overrides skip the prompt.

### Export format

The download section offers a format radio group — **PNG** (default; keeps the
transparent cut-out), **JPG** (composited onto white), and **WebP** (keeps
transparency, smaller file) — and a single download link that re-encodes the
result when the choice changes, without re-running inference. A format the
browser cannot encode (WebP on some builds) is shown disabled rather than
silently producing a mislabelled file. The choice is persisted and can be
forced with `?format=png|jpeg|webp`.

The background picker sits beside the formats. A transparent background lets
PNG and WebP keep the cut-out's alpha; a solid colour is composited underneath
and switches the format to JPG, because a colour has no transparency to carry.
Choosing PNG or WebP therefore clears a solid colour — those formats exist to
carry alpha — while a see-through colour (alpha below 100%) is kept, since it
already carries alpha. The alpha slider only refines a chosen colour and is
inert on a transparent background, so it can never silently flatten a cut-out.

### Smart Scenes (product backgrounds)

The **Scenes** tab turns a finished cut-out into a product shot. It composites
the existing transparent result onto one of twenty static environments — beige
stone, botanical, marble, desk, dark studio, concrete, urban, pedestal, wood,
kitchen, fresh studio and a dark restaurant — grouped as Cosmetics, Electronics,
Fashion and Food. No model runs here: switching scenes re-draws with Canvas 2D
and never repeats background removal.

Controls cover horizontal/vertical position, product scale, a reset, shadow
on/off with opacity/blur/offset, background fit (cover or contain) and a backdrop
colour. Exports use the chosen resolution preset (square, portrait, story,
landscape, scene, print) in PNG (scene or transparent), JPG or WebP, encoded
from the same render configuration as the preview.

There is no locked tier. The event and interior environments (Ramadan nights,
Eid celebration, national celebration, seasonal botanical, Moroccan riad,
professional studio, lifestyle home, luxury editorial) are ordinary Free Pack
scenes, alongside the fifteen studio environments. Nothing is gated, there is no
checkout, and no premium artwork ships.

Architecture, the scene schema and the asset pipeline are documented in
[`docs/smart-scenes.md`](./docs/smart-scenes.md); the background files and their
provenance are in [`docs/scenes-assets.md`](./docs/scenes-assets.md).

### If something goes wrong

Failures are explained in plain language with a one-tap retry instead of a raw
exception:

- **Download failed** — retry the download, or pick a smaller model.
- **Out of memory** — close other tabs, try a smaller photo, or use a smaller model.
- **Engine did not start** — reload the page and try again.

To force a re-download after changing the model or upgrading ONNX Runtime, bump
`CACHE_VERSION` in `public/sw.js`. Vercel response headers are configured in `vercel.json`; the service worker
handles versioned asset caching.

## Browser smoke test (headless)

```bash
# model load + 1 inference + transparency PNG + network request log
node scripts/run-smoke.mjs "http://localhost:5173/" \
  --image test-images/glass-wine.jpg --runs 1 --out smoke-results-final
```

Outputs to `--out`:
- `output.png` — transparent PNG (result of the pipeline)
- `requests.json` — every network request made during processing (privacy: must all be first-party)
- `summary.json` — provider, timings, page log

## WebGPU on a real GPU (Google Colab, free T4)

The sandbox and CI have no GPU, so the app's WebGPU path cannot be exercised
there. Google's official headless-Chrome-with-Vulkan recipe runs on a free Colab
T4; cost: $0.

**A tunnel from a GPU-less machine cannot test WebGPU.** WebGPU uses the
*browser's* local GPU, so the browser must run on the machine that owns the GPU —
the tunnel only moves bytes, not GPU access. Run the whole test **on Colab**
(the app is built and served there too):

```bash
# In a Colab cell with Runtime → Change runtime type → T4 GPU:
!git clone <repo> && cd <repo> && bash scripts/colab-webgpu.sh
```

`scripts/colab-webgpu.sh` does the whole thing — GPU/driver check, the NVIDIA
driver + Vulkan install, Chrome install, `npm ci`, `fetch-models --webgpu`,
`build`, then `RUN_GPU=1 npm run eval:run -- --provider webgpu` against a local
`vite preview` server. Narrow it with `--only <category>` / `--provider wasm`.

**Two traps the flags and the driver install exist to avoid** (both documented by
Chrome's guide, <https://developer.chrome.com/blog/supercharge-web-ai-testing>):

1. Headless Chrome disables the GPU by default and gates WebGPU behind flags on
   Linux. With `RUN_GPU=1` the harness uses the new headless mode and adds
   `--use-angle=vulkan --enable-features=Vulkan --disable-vulkan-surface
   --enable-unsafe-webgpu` (see `scripts/lib/gpu-browser.mjs`). Without them
   `chrome://gpu` reports WebGPU as *disabled* or *software only*.
2. Colab's default userspace GL driver makes Chrome fall back to **SwiftShader**,
   where WebGPU is "available" but software — a timing there is not a GPU
   timing. The script installs `libnvidia-gl-<major>` + `vulkan-tools` so
   `vulkaninfo --summary` names the real GPU.

The harness refuses to run on a software adapter: `assertHardwareGpu()` throws
with the driver-fix hint rather than recording a fake WebGPU result.

To drive a **deployed** URL instead (browser on Colab → Vercel), skip the build
and point the smoke driver at it:

```bash
RUN_GPU=1 node scripts/run-smoke.mjs <page-url> --provider webgpu --runs 5
```

`RUN_GPU=1` is the supported path for any host with a real GPU (it also drops the
`--disable-gpu`/`--disable-webgpu` flags the sandbox needs).

## Reference inference (native CPU, fast)

```bash
pip install pillow numpy onnxruntime
python3 scripts/reference-inference.py                # default: the 3 test images
python3 scripts/reference-inference.py test-images/glass-wine.jpg
# outputs smoke-results/reference/*.mask.png + summary.json (~12 s/image, vs >10 min WASM)
```

## Model quality evaluation (fixed image set)

Model comparisons in `PHASE*_REPORT.md` mostly measure *agreement with another
model*, which does not answer the customer's question: does the cut-out look
right? `eval/` adds a fixed, licence-verified image set and a harness that runs
the **real deployed pipeline** over it, so results are reproducible and can be
diffed after any model or runtime change.

- `eval/manifest.json` — 64 images across 8 categories (ordinary product,
  clothing, hair/fur, glass & transparent packaging, small accessory, complex
  background, large image, thin structure), 8 each. Every entry records the
  licence, source page, pinned thumbnail URL, dimensions and SHA-256.
- `eval/ATTRIBUTION.md` — the per-image credit list (generated from the
  manifest). The set uses only CC0, public domain, "no restrictions" and CC BY
  images: no ShareAlike, so the redistributed set imposes no copyleft on the
  repository (which is otherwise copyleft-free; see `LICENSE_AUDIT.md`).
- `eval/images/` — the images themselves (committed, so the set is stable).
- `scripts/eval/build-eval-set.py` — rebuilds the manifest from Wikimedia
  Commons. It searches by category, keeps only approved licences and browser-
  decodable rasters, and pins a standard-width thumbnail URL per image.
- `scripts/eval/run-eval.mjs` — drives the shipped page over every image via the
  genuine upload path and records success/failure, output dimensions, timing and
  peak browser memory, saving each output PNG under `eval-results/<run>/`.
- `scripts/eval/analyze-eval.py` — measures edge-character metrics from those
  PNGs (foreground share, soft-edge band, edge contrast, components, speckle)
  and writes `quality.json` / `quality.md`.
- `scripts/eval/accuracy-benchmark.py` — the quantitative layer: a per-image
  checklist (identity, success, dimensions, timing, alpha character, empty,
  segmentation character) scored against `eval/thresholds.json` into
  PASS/REVIEW/FAIL verdicts, plus IoU/Dice/boundary-F/MAE wherever a ground-truth mask
  exists. Writes `benchmark.json` / `checklist.csv` / `benchmark.md`. See
  [`docs/accuracy-benchmark.md`](./docs/accuracy-benchmark.md).

```bash
npm run eval:set                       # download the pinned images (once)
npm run build
npm run eval:run -- --provider wasm --out eval-results/wasm
npm run eval:analyze                   # or: python3 scripts/eval/analyze-eval.py eval-results/wasm
npm run eval:benchmark -- eval-results/wasm   # per-image checklist + verdicts
# WebGPU, on a machine that has it (a real GPU; NOT this sandbox).
# On Colab, scripts/colab-webgpu.sh does the driver + flags + run in one step:
#   bash scripts/colab-webgpu.sh            # see "WebGPU on a real GPU" above
RUN_GPU=1 npm run eval:run -- --provider webgpu --out eval-results/webgpu
```

`eval:run` prints the current operation on an interval — the app's live stage
line plus the newest Console line — while it waits on the model or an image, so a
stall shows where it is. Tune the cadence with `EVAL_PROGRESS_MS` (ms) or silence
it with `--quiet` (or `EVAL_QUIET=1`). A `--provider webgpu` run without
`RUN_GPU=1` warns up front: this Chromium disables WebGPU, so the forced GPU path
would fail with `backend not found`.

The metrics are descriptive, not accuracy scores (there is no ground-truth mask
for these images). Use them for regression comparison and review
`eval-results/<run>/outputs/*.png` visually — a mask that looks correct to the
customer matters more than a faster inference time. See
[`EVALUATION.md`](./EVALUATION.md) for the full method and the recorded baseline
(64/64 succeeded, 0 wrong dimensions, mean 4.1 s/image, 8 empty outputs). To turn
the descriptive metrics into an actual accuracy score, add reference masks under
`eval/ground-truth/` and re-run `eval:benchmark` — see
[`docs/accuracy-benchmark.md`](./docs/accuracy-benchmark.md).

### Evaluation gallery (original, before and after — all 64 images)

`public/eval-gallery/` is a static, self-contained page covering all 64 evaluation
images. Every card stacks **three layers**:

| Layer | Image | Revealed by |
|---|---|---|
| 0 (bottom) | the older pipeline's cut-out | always visible on the left of the vertical bar |
| 1 (middle) | the newer pipeline's cut-out | the horizontal bar (`--x`) wipes it in from the right |
| 2 (top) | the source photo | the vertical bar (`--y`) reveals it from the top |

So the same card shows the source photo, and lets you wipe the old cut-out against
the new one — the before/after of a pipeline change (the committed copy compares the
`eval-results/wasm` run with the `eval-results/after-145` run from issue #145).
Both bars have a grip to drag, and each axis has a range input underneath so the
comparison works with the keyboard and screen readers. Cards are badged with the
newer run's accuracy-benchmark verdict (`PASS` / `REVIEW` / `FAIL(gate)` /
`FAIL(empty)`) and filterable by category and verdict.

The gallery is built in two steps, both writing WebP (the eval PNGs are ~3 MB each,
192 MB total) with a headless browser — the same approach as `build-demo`:

```bash
# 1. one gallery per run, into scratch dirs under eval-results/ (gitignored)
node scripts/build-eval-gallery.mjs --wasm eval-results/wasm --gpu eval-results/webgpu   # -> eval-results/gallery-backends
node scripts/build-eval-gallery.mjs --run eval-results/after-145                        # -> eval-results/gallery-2up

# 2. merge them into the committed page (copies the WebP files, no re-encode)
node scripts/merge-eval-galleries.mjs \
  --first eval-results/gallery-backends --second eval-results/gallery-2up \
  --out public/eval-gallery
```

`--first-layer` / `--second-layer` pick which WebP suffix each source contributes
(`wasm` / `cutout` by default). The merged page is 192 WebP files, ~15 MB; the two
galleries it replaces were ~26 MB. Serve it over HTTP
(`python3 -m http.server -d public`) and open `/eval-gallery/` — the page fetches
`gallery.json`, so opening the file directly will not work. `gallery.json` records
both sources in its `sources` array so the provenance of each layer stays visible.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Vite dev server on port 12000 (the port remote sandboxes forward) |
| `npm run dev:local` | Vite dev server on its default port 5173 |
| `npm run build` | typecheck + production build |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint (flat config) over `src/`, `scripts/`, `public/` |
| `npm run test` | Vitest unit tests (validation, mask maths, progress, manifest) |
| `npm run test:browser` | puppeteer-core flow tests (upload, inference, exports, errors, keyboard) |
| `npm run eval:set` | download the fixed evaluation images (`eval/images/`) |
| `npm run eval:run` | run the deployed pipeline over the evaluation set (WASM; `RUN_GPU=1` for WebGPU) |
| `npm run eval:analyze` | edge-character metrics from an evaluation run's output PNGs |
| `npm run eval:benchmark -- <run-dir>` | per-image accuracy checklist + PASS/REVIEW/FAIL verdicts (+ IoU/Dice with ground truth) |
| `npm run eval:gallery:backends` | build the scratch original/WASM/WebGPU gallery for all 64 eval images |
| `npm run eval:gallery:single` | build the scratch original-vs-cut-out gallery for one run |
| `npm run eval:gallery:merge` | merge two galleries into the committed `public/eval-gallery/` page |
| `npm run verify` | lint + typecheck + unit tests + build |
| `npm run fetch-models` | download + verify model/WASM artifacts (also prepares `public/wasm/` for local dev) |
| `npm run license:audit` | dependency licence audit (all permissive; see `LICENSE_AUDIT.md`) |
| `node scripts/run-smoke.mjs <url> [--image …] [--runs n] [--out dir]` | headless browser smoke test |

## Deployment

### Vercel (Hobby)

Vercel serves the application and WebGPU-capable ONNX Runtime assets from the
same origin. Model weights remain hosted on Hugging Face and are fetched at
runtime by the service worker.

Deploy (one-time manual steps in the dashboard):

1. Sign up at vercel.com with GitHub (**Hobby, no card**).
2. **Add New → Project → import `octoborg-x/remove-photo-bg`**.
3. Framework preset: **Vite** (or leave auto-detect). Build command will be
   `npm run vercel:build` (from `vercel.json`), output `dist`.
4. **Add an environment variable**: `VITE_ASSET_BASE =
   https://huggingface.co/spaces/Octoborg/remove-photo-bg/resolve/main/`.
   Without it the app compiles `ASSET_BASE=''` and tries to fetch
   `/models/*.onnx` same-origin, which fails — see `src/asset-cache.ts`.
5. **Deploy**; the build runs `fetch-models --webgpu --no-models` (bakes the
   jsep runtime, skips the hundreds-of-MB model bodies — models come from HF at
   runtime via the service worker) then `vite build` then strips `dist/models/`.

That produces a WebGPU-capable site. Verify it with the smoke driver on a
GPU host (`RUN_GPU=1 node scripts/run-smoke.mjs <page-url> --provider webgpu`).

**Branch deployments.** `vercel.json` limits builds to the three release
branches (`git.deploymentEnabled`: `main`, `staging`, `production`), so pushing
a feature branch or opening a pull request does **not** create a preview
deployment. Each branch keeps a stable alias:

| Branch | URL |
|---|---|
| `production` (production domain) | https://remove-photo-bg.vercel.app |
| `main` | https://main-remove-photo-bg.vercel.app |
| `staging` | https://staging-remove-photo-bg.vercel.app |
| `production` | https://production-remove-photo-bg.vercel.app |

Add the production domain and the three branch aliases once under **Project →
Settings → Domains**.

See [`DEPLOY.md`](./DEPLOY.md) for the asset architecture and deployment details.

## Privacy

- Processing happens entirely in the browser; pixels never leave the device.
  See [`PRIVACY.md`](./PRIVACY.md).
- A restrictive Content-Security-Policy is applied in development and preview
  by `vite.config.ts`, and in production by Vercel response headers in
  `vercel.json`: `default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`,
  `connect-src 'self'` plus the Hugging Face VIP model origins, and the
  asset origin when `VITE_ASSET_BASE` is set, `worker-src 'self' blob:`, `object-src 'none'`, `frame-ancestors 'none'`.
  `'wasm-unsafe-eval'` is the minimal allowance onnxruntime-web needs to compile
  its WebAssembly module; no JS `eval` is permitted.
- The smoke harness records all network requests; results are in
  `PHASE1_REPORT.md`, `PHASE2_REPORT.md`, and `smoke-results*/requests.json`.
- **Optional, privacy-first product analytics** (added 2026-11-14) measure
  anonymous usage (sessions, processing success/failure, download actions,
  first-success, and optional quality reports) with consent, no image data, and
  no third-party SDKs. Analytics is **off by default** and stays off unless
  `VITE_ANALYTICS_ENDPOINT` is configured. See
  [`docs/analytics-architecture.md`](./docs/analytics-architecture.md),
  [`docs/analytics-events.md`](./docs/analytics-events.md),
  [`docs/analytics-deployment.md`](./docs/analytics-deployment.md), and
  [`docs/quality-reporting.md`](./docs/quality-reporting.md).

## Repository code licence

The original Project Materials in this repository are **proprietary and
all-rights-reserved** under [LICENSE](./LICENSE). Unless you have separate
written permission from the copyright holder, you may not use, copy, modify,
redistribute, sublicense, sell, or create derivative works from those materials.
Repository access is not a licence to reuse the code.

This proprietary licence covers only original project materials owned by the
copyright holder, such as application source, project scripts, configuration,
and project documentation. It does **not** relicense third-party components,
model weights, ONNX Runtime binaries, npm dependencies, datasets, or other
externally sourced materials. Those remain subject to their own licences and
required notices, documented below. If a third-party licence grants rights
that cannot be restricted by this repository licence, that third-party licence
continues to govern that component.

A private GitHub repository controls who can access the repository; the
licence separately states what recipients are permitted to do with the
copyrighted materials. See [LICENSE](./LICENSE) for the terms.

## Licensing / notices

- [`THIRD_PARTY_LEGAL_NOTICES.md`](./THIRD_PARTY_LEGAL_NOTICES.md) — model and
  dependency provenance, hashes, and exact licence texts.
- [`LICENSE_AUDIT.md`](./LICENSE_AUDIT.md) — full dependency licence audit
  (Phase 3): 247 packages, all permissive, no copyleft. Reproduce with
  `npm run license:audit`.
- [`MODEL_CARD.md`](./MODEL_CARD.md) — model provenance and semantics.
- The app footer links these documents; the build copies them into `dist/`
  (`scripts/copy-legal-docs.mjs`) so the links resolve on the deployed site.

## Known Phase-1 limitations

- Input resolution is the dominant memory cost, and it is fixed per export.
  The original 1024×1024 export peaked at ~1.5 GB of transient activation memory
  in native CPU inference (largest single tensor 411 MB), and its graph
  hard-codes 1024 via `Split`/`Resize` constants, so it cannot be fed a smaller
  image. That exceeded both the browser's WASM heap and the GPU memory of the
  target devices, failing inside `OrtRun()` with `ERROR_CODE: 6 … std::bad_alloc`.
  The shipped model is therefore the same official `BiRefNet_lite` backbone
  exported at a fixed 512×512 input, which peaks at ~1.1 GB and runs on both
  WebGPU and WASM.
- **Extreme aspect ratios used to return an empty mask; fixed.** Stretching a
  non-square photo into the 512×512 input collapsed the subject on some images:
  a 1005×260 logo (≈3.9:1) came back with a peak probability of 0.0002, and
  several near-square eval photos (`accessory-08`, `ordinary-product-08`,
  `thin-structure-04`) likewise segmented to nothing. Pre-processing now fits
  the image into the square preserving its aspect ratio (letterbox) and crops
  the border off the mask before upscaling. The letterbox border is filled by
  **replicating the content's edge pixels** outward rather than a flat colour: a
  flat (black) border made the model flood the mask on wide images (the 1005×260
  logo came back ~56% foreground with an opaque backdrop at ~249/255; edge
  replication gives ~24% with a clean 0-alpha backdrop). On ordinary photos the
  two agree to ~0.99 IoU, so this only affects the degenerate cases. See
  `image-preprocess.ts` / `mask-postprocess.ts`.
- **Known quality limitation (measured):** the 512 input reproduces the 1024
  mask at IoU 0.992 with sub-1/255 mean difference, but its edge is genuinely
  softer — the transition band at the subject boundary is ~1.5–1.8× wider
  (≈2.4 px vs ≈1.4 px). The difference is edge-localised and most visible on
  specular/glass detail (a wine-glass rim reads slightly softer and fainter);
  product and fur silhouettes are visually equivalent. This is an accepted
  trade-off, not a defect. Note that an earlier edge-sharpness metric reported
  the opposite direction; that was a grid-sampling artifact, corrected in
  `PHASE1_REPORT.md` §6.
- WASM/CPU inference on the 512×512 export takes roughly 3–6 s per image
  (native CPU ~2.2 s), so the CPU path is usable rather than a last resort.
- A quantised variant was evaluated and rejected: dynamic int8 shrank the file
  by only 12% and ran 2.3× slower, because Conv dominates and its kernels stay
  float. fp16 weights ran ~2× slower on CPU for the same reason.
- Mitigations in place: WebGPU is the default when a GPU adapter exists, the
  high-performance GPU adapter is requested, and a WebGPU session failure falls
  back to WASM and reports it in the log ("provider fallback: webgpu -> wasm").
  A GPU run that aborts **mid-execution** does not rebuild WASM inside the same
  worker (whose shared ORT module the aborted run may have corrupted): the page
  discards the worker and retries on a **fresh** one pinned to the CPU (PR #124,
  `HARDWARE_TESTING.md` §8).
- WebGPU is **on by default on desktop when a modern hardware adapter passes
  the gate**; it is always *offered* whenever an adapter exists. On a phone, an
  adapter the classifier has no evidence for is not the default: the app logs
  `unverified mobile GPU adapter; defaulting to CPU for reliability` and runs
  WASM. The GPU stays selectable and `?provider=webgpu` still forces it. A GPU
  that fails to build/run the session falls back to WASM automatically; a
  silently-wrong mask (observed on Adreno-6xx) is the reason the fallback path
  exists, so verify results on a new device before trusting the GPU path
  (`HARDWARE_TESTING.md` §3, `PHASE1_REPORT.md` §9).
- WebGPU runs are bounded by a watchdog: 180 s for the first run (it compiles
  shaders), then 120 s on desktop and **30 s on a phone** (≈4× the measured
  6.5–7.3 s warm time). A run that never settles would otherwise leave the UI
  with no output and no error. On timeout the run falls back to WASM. WASM runs
  are deliberately unbounded — they are slow, not stalled.
- The shipped model is float32 internally, so WebGPU no longer depends on the
  adapter's `shader-f16` feature (fp16 emulation was the cause of the Intel
  Gen-9 stalls). The log still reports `shader-f16=yes|no` for the chosen
  adapter, since other model builds may require it.
- `?provider=wasm` and `?provider=webgpu` force a specific backend. Use
  `?provider=wasm` to rule the GPU out when diagnosing a stall; the default
  (no flag) is WebGPU when an adapter exists, else WASM.
- **Mask adjustments:** the UI exposes a mask **threshold** (0–100%, hard cut
  below the cut-off) and **feather** (0–64 px box blur at output resolution).
  Both default to 0/off so the raw model mask is unchanged; they persist in
  `localStorage` and can be driven from URLs for testing
  (`?maskThreshold=30&maskFeather=8`).
- All five MVP phases are complete: the product UI (Phase 2), legal/privacy
  docs + CSP (Phase 3), and the lint/unit/browser test suite (Phase 4) are all
  in. See [`PHASE5_REPORT.md`](./PHASE5_REPORT.md) for the delivery summary.
