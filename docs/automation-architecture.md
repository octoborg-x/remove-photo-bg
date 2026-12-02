# Automation tab — architecture audit

The Automation tab orchestrates existing features. It must not fork the Photo,
Scene, Bulk or Social editors. This note maps the reusable entry points that the
pipeline will call, and the gaps that need a small refactor before the first real
run.

Status: **Preset library available; batch runner not enabled.** The Automation
tab is live and shows the pipeline, saved presets and batch limits. The start
button is disabled and `AUTOMATION_RELEASE_ENABLED` in
`src/features/automation/automation-limits.ts` is `false`; do not enable it to
fake VIP access.

## What already exists

### Photo (`src/features/background-removal/`)

| Module | Reusable entry point | Notes |
|---|---|---|
| `image-preprocess.ts` | `preprocessImage`, letterbox maths | Pure; safe to call from a batch runner. |
| `adaptive-downscale.ts` | `recommendSourceScale` | Device-aware source cap. |
| `mask-postprocess.ts` | `applyMaskAdjust`, `MaskAdjust` | Threshold/feather the preset stores. |
| `mask-resize.ts` | mask upscaling | Pure. |
| `composite.ts` | alpha compositing helpers | Pure. |
| `background-color.ts` | `BackgroundChoice`, `toRgba`, `opaqueFallback` | The Photo preset's background value. |
| `export-image.ts` | `ExportFormat`, `canEncode` | The Photo preset's format value. |
| `refinement-worker.ts` | progressive refinement worker | Worker protocol is reusable. |
| `brush-edit.ts` | manual brush maths | Not reusable as a preset: brush strokes are per-image. |

Gap: inference is orchestrated inside `src/main.ts` (`runSmoke`,
`startProcessing`, the worker/model wiring). A headless `processPhoto(input,
preset, signal)` needs to be extracted from that orchestration before Automation
can run unattended. Do not copy the orchestration into Automation.

### Scene (`src/features/scenes/`)

| Module | Reusable entry point | Notes |
|---|---|---|
| `catalog.ts` | `sceneById`, `PREMIUM_SCENES` | `sceneById` is free-only; `PREMIUM_SCENES` is locked preview metadata. |
| `scene-editor.ts` | `SceneEditorState`, reducers | The Scene preset captures this state. |
| `placement.ts` | `clampAdjustments`, `productRect`, `resolveOutputSize` | Pure geometry. |
| `shadow.ts` | `shadowPlan`, `anchorShadow` | Pure. |
| `effects/effect-state.ts` | `clampEffects` | The effects value the preset stores. |
| `effects/*` | tone/lighting/finishing transforms | Pure RGBA work. |
| `compositor.ts`, `scene-render.ts`, `scene-compositor-worker.ts` | compositing | Reused by `ScenePanel.renderFrame`. |
| `scene-panel.ts` | `hasScene()`, `renderFrame(width, height)` | Public API already used by Social. |

Gap: `ScenePanel` owns a DOM canvas. A batch runner should call the compositor
directly (or an extracted `renderSceneFrame(state, product, size)`), not drive
the panel's UI.

### Social (`src/features/social/`)

| Module | Reusable entry point | Notes |
|---|---|---|
| `social-formats.ts` | `SOCIAL_PLATFORMS`, `socialFormatById`, `socialExportFileName`, `socialZipFileName` | Pure and the single source of truth for sizes. |
| `social-panel.ts` | source switching + ZIP export | DOM-coupled; the render loop should be extracted. |

The Social preset stores `{ platformId, formatIds, source }`; it must not keep a
second copy of the platform list.

### Bulk (`src/main.ts`, `src/features/background-removal/`)

| Concern | Current location | Notes |
|---|---|---|
| Queue state and cancellation | `main.ts` (`bulkBatchRunning`, `renderBulk`, `startBulkBatch`) | Bound to the Bulk DOM. |
| ZIP creation | `zip.ts` (`createZipBlob`, `dataUrlToBytes`) | Reusable as-is. |
| Session library | `session-library.ts` | Pure reducer over entries. |
| Persistence | `storage/workspace-db.ts`, `quota.ts` | IndexedDB; not required for Automation presets. |

Automation should reuse the ZIP helper and the same bounded-queue discipline,
not the Bulk DOM state.

## Preset foundation (shipped in this milestone)

`src/features/automation/`:

- `preset-types.ts` — versioned `PhotoPreset`, `ScenePreset`,
  `SocialExportPreset` and composite `AutomationPreset` records.
- `preset-schema.ts` — validation/normalisation for every stored value,
  schema-version rejection, summaries and reference checks
  (`validatePreset`).
- `preset-store.ts` — localStorage-backed CRUD (`create`, `update`, `rename`,
  `duplicate`, `remove`, `clear`) with a best-effort write and an in-memory
  fallback. Key: `remove-bg:automation-presets`.
- `automation-limits.ts` — Free 5 / VIP 50 batch caps, `checkBatchSize`, the
  release flag and `AUTOMATION_MAX_CONCURRENCY = 1`.
- `automation-panel.ts` — the live preset library and batch-limit panel.

Presets never store source photos, masks, blobs or object URLs. A custom scene
background is stored as a name plus a session marker and is reported as
session-only after a reload.

## Next milestones

1. Extract `processPhoto()` from `main.ts` and a pure `renderSceneFrame()` from
   the Scene panel; cover both with tests.
2. Add "Save as preset" to the Photo, Scene and Social tabs, writing through
   `presetStore`.
3. Build the bounded batch runner (`AUTOMATION_MAX_CONCURRENCY`), per-image
   status, retry and cancellation.
4. Add the preview/summary step and ZIP download grouped by Social preset.
5. Implement real VIP entitlement and the batch runner, then flip
   `AUTOMATION_RELEASE_ENABLED`.
