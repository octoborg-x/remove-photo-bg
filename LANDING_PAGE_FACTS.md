# Landing-page facts

Every factual claim on the single-page app (`index.html`) is tied to evidence in
this repository. Numbers are from the repo's own harnesses; nothing on the page
is estimated or borrowed from another product. Re-check this file whenever a
figure on the page changes.

| Page claim | Value | Source |
|---|---|---|
| Model display name "Background Model 512 (INT8/FP16)", technical id `birefnet-lite-engine-512-int8-fp16` (retired id `qmix-cut-512` still resolves) | Display name + precision tag for the optimised BiRefNet Lite export; not a new architecture | `MODEL_CARD.md` ("Product name vs architecture"), `public/models-manifest.json` |
| Model download size | ~58 MB (60,763,193 B) | `public/models-manifest.json`, `MODEL_CARD.md` |
| One model served, quality equal to the larger variants | int8+fp16 vs fp32 teacher: IoU@0.5 0.9987, 0 pixels crossing the 0.5 threshold | `MODEL_CARD.md` ("Measured parity…") |
| Inference ~4 s per image (CPU/WASM) | 3.6–4.0 s warm on a desktop CPU; ~6.9 s on a phone | `PHASE2_REPORT.md`, `README.md`, `HARDWARE_TESTING.md` §4 |
| Works without a GPU; older/software GPUs default to CPU but stay selectable | `classifyGpuAdapter()` flags software renderers and known-slow GPUs, which become the non-default option and warn when chosen; verified in-browser | `src/features/background-removal/provider-gate.ts`, this change |
| 64-image evaluation, all exported, no crash | 64 images / 8 categories, 64 / 64 processed with no errors | `EVALUATION.md` |
| 59 of 64 outputs are usable cut-outs | 59 / 64 non-empty (5 empty or near-empty: `hair-fur-07`, `hair-fur-08`, `complex-bg-05`, `complex-bg-07`, `thin-structure-04`) | `artifacts/wasm-64-2026-11-26/quality.json` (2026-11-26 re-run), `EVALUATION.md` |
| No image upload; restrictive CSP; SHA-256-pinned model | 0 third-party requests in the smoke harness; CSP in `scripts/write-headers.mjs`; SHA-256 in the manifest | `PHASE2_REPORT.md`, `PHASE3_REPORT.md`, `scripts/run-smoke.mjs` |
| Input limits 20 MB mobile / 50 MB desktop, 4096 px; PNG·JPG·WebP output | `DEFAULT_UPLOAD_LIMITS`, `uploadLimitsForDevice`, `EXPORT_FORMATS` | `src/features/background-removal/image-validation.ts`, `src/features/background-removal/export-image.ts` |
| Social export presets | 15 presets across 8 platforms, exported as PNG files in one ZIP | `src/features/social/social-formats.ts`, `src/features/social/social-panel.ts` |
| Free batch allowance | Up to 5 active images per batch | `src/features/background-removal/bulk-batch.ts` (`BULK_LIMIT`) |
| Automation tab | Live for every plan: presets, batch queue, `Start batch` (free model, one image at a time) and ZIP export; Free caps at 5 images, VIP is uncapped | `src/features/automation/`, `docs/automation-architecture.md` |
| Automation VIP marker | `.tabVipBadge` on `#tabAutomation`; the badge advertises the planned model packs, not access | `index.html`, `src/style.css` |
| VIP model packs (planned) | Four browser-only WASM models listed, disabled, in the engine sidebar with estimated download and peak RAM; `#computeModeToggle` (browser-only / server-side) is disabled | `src/domain/models/vip-models.ts` |
| VIP pricing | Per image: Lowest $0.02, Performance $0.05, Ultra $0.10, with **start at $5** in the card's top-right corner and a **$5 gift credit** benefit | `index.html` |
| VIP unlimited batch and bulk social export | Planned entitlements; not implemented or purchasable | `LANDING_PAGE_BRIEF.md` status table; no shipping code |

## Demo images

The before/after pairs under `public/demo/` are the model's own outputs, not
mock-ups:

- `before` = the original photo.
- `after` = the RGBA cut-out produced by the pinned Background Model 512 (INT8/FP16)
  (`model_512_int8_fp16.onnx`, the same SHA-256 as
  `public/models-manifest.json`), downscaled and re-encoded to WebP.

All eight pairs (`perfume-bottle`, `golden-retriever`, `crystal-vase`,
`road-bicycle`, `flower-bouquet`, `wristwatch`, `denim-jacket`,
`coffee-machine`) use the originals in `test-images/` and are rebuilt by
`scripts/build-demo-assets.mjs` from full-resolution model cut-outs. Sources and
credits are in `public/demo/ATTRIBUTION.md`.

## Model provenance note

`npm run fetch-models` pins `model_512_int8_fp16.onnx` at **60,763,193 B /
`10f1cf12…12bc26`**, which is exactly the file the `Octoborg/remove-photo-bg`
Hugging Face Space serves — verified by a full download (SHA-256 match). This
pin is the value introduced by **PR #67** ("Shrink shipped ONNX artifacts
losslessly and re-pin them"), which is still **open/unmerged** at the time of
writing. The earlier mismatch was simply that `main` still carried the
pre-#67 pin (`524bd904…b17046`, 68,491,168 B) while the Space already served the
smaller artifact. `main` needs PR #67 merged (or an equivalent pin commit) to
carry the same hash; this branch does.

PR #67 also carries `OPTIMIZATION_REPORT.md` and the `scripts/distill/*` parity
tooling that the caveat below refers to; merge it to keep the docs' links live.
