# Automation tab — architecture audit

The Automation tab orchestrates existing features. It must not fork the Photo,
Scene, Bulk or Social editors. This note maps the reusable entry points that the
pipeline will call, and the gaps that need a small refactor before the first real
run.

Status (2026-12-25): **preset library, batch runner and premium models live for
every plan.** `AUTOMATION_RELEASE_ENABLED` in
`src/features/automation/automation-limits.ts` is `true`. `Start batch` walks the
queue one image at a time, asks `main.ts` for a cut-out (`cutoutForItem` — a
stored Library cut-out is reused as-is, a raw image runs the active model through
`runSmoke`), composites the preselected Photo, Scene and Social output and
downloads a ZIP. Batches are uncapped on every plan; the runner still processes
one image at a time for memory safety. The four real VIP model packs live in
`src/domain/models/vip-models.ts`; the engine sidebar downloads one to this device
after a confirmation. The limits box quotes the queue (`quoteBatch`: handling fee
+ active model's per-image rate; already-cut-out Library items are free), and
`chargeBatch` reserves that quote in the $5 demo wallet. The runner refunds the
per-image part for every queued image it never reached, including the handling
fee when it reaches none. Only a batch or a successful premium cut-out charges;
editing and free-model removal never do. The manual limit in the Studio profile
menu caps both.

The workspace is four steps behind one strip — Preview (dimensions, live canvas,
scene carousel), Model (picker plus cut-out engine fields), Editor (cut-out,
Scene & effects, custom and Social dimensions) and Batch (queue plus limits, with
`Start batch` in its header). Model and Editor each own a Sync switch and a
Default button. There is no preview-source select, no collapsible section, no
resize handle and no Automation kebab: each step panel scrolls on its own.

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
| `catalog.ts` | `sceneById`, `FREE_SCENES` | Every scene is free; there is no locked tier. |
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
- `automation-limits.ts` — uncapped batch limits (`FREE_BATCH_LIMIT` and
  `VIP_BATCH_LIMIT` are both `Infinity`), `checkBatchSize`, the release flag and
  `AUTOMATION_MAX_CONCURRENCY = 1`.
- `automation-panel.ts` — the live preset library and batch-limit panel. It
  owns its preselections: there is no "Apply to Studio" action, and the
  `Studio cut-out` preview source mirrors the Photo tab's active scene through
  `getStudioScene` so the preview and the batch output composite the same scene
  the user sees there.

Presets never store source photos, masks, blobs or object URLs. A custom scene
background is stored as a name plus a session marker and is reported as
session-only after a reload.

## Next milestones

1. ~~Extract the photo pipeline and the Scene frame renderer.~~ The runner reuses
   `runSmoke` and the Scene panel's own `drawScene` path.
2. ~~Add "Save as preset" to the Photo, Scene and Social tabs.~~ Shipped through
   `presetStore`.
3. ~~Bounded batch runner with per-image status and cancellation.~~ Shipped:
   `AUTOMATION_MAX_CONCURRENCY = 1`, `Stop batch` cancels after the current image.
4. ~~Preview/summary step and ZIP download.~~ Shipped; outputs follow the
   preselected Social formats (or the Scene size / Photo size when none).
5. ~~Package the VIP model packs.~~ Shipped: `#vipModelSelect` lists four real
   Hugging Face ONNX packs, a Free account downloads one after confirmation and
   it runs in the same browser worker. Keep `#computeModeToggle` disabled until a
   server-side path and its consent exist.
