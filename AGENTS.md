# Agent guide — remove-photo-bg

Guidance for AI agents working in this repository. `MVP_OPENHANDS.md` holds the product
spec and `PHASE*_REPORT.md` the history.

## Studio tabs

The Studio keeps three tabs live: Photo, Library and Automation (`STUDIO_TABS`
and the markup order match). `tabHasEngineControls()` is true for `step`, so the
console and the engine sidebar belong to Photo. On Library and Automation both
panels are hidden along with their top-bar toggles, but their open/closed state
is left untouched: returning to Photo restores whatever the user had open.
Library and Automation remain interactive feature surfaces; do not add
`data-empty-tab` or otherwise hide them. The Photo tab is the default workspace
and owns the result sidebar described below. The Automation tab and the Library's
"send selected" action share one gear + AI-chip icon (`#icon-automation-tab`, with `#icon-automation` kept as a compatibility alias), so the
destination is recognisable in both places. The tab strip icons are Photo (a
picture with a magic wand and sparkles), Library (a folder) and Automation (that
gear + AI chip). Each tab colours its icon from the logo: Photo cyan, Library blue,
Automation purple (`--logo-cyan` / `--logo-blue` / `--logo-purple` feed
`--tab-accent` in `src/style.css`). The active tab underline keeps the shared
`--brand-gradient` (cyan → blue → purple).

## Icon system

The UI renders one inline symbol sprite in `index.html` (`#icon-*`). Inline
SVGs use `<use href="#icon-name" />`; keep new geometry in the sprite rather
than pasting paths into components. The Photo tab uses `#icon-photo-tab` and
Automation uses `#icon-automation-tab`; `#icon-photo` is the plain photo glyph
and `#icon-automation` remains a compatibility alias. The v1.0.0 masters,
manifest and contact sheet live in `docs/icon-manifest.json`,
`docs/icon-system-contact-sheet.png`, and the icon brief. The runtime header,
footer and Studio mark use the retained C-and-diamond PNG lockups in
`public/assets/brand/` (`smartcutai-lockup.png`, `smartcutai-mark.png`, etc.);
do not add a second SVG brand mark there without an owner decision. The
favicon, Apple touch icon and PWA icons are generated from that same C mark, and
the shell, favicon and manifest all point at self-hosted assets.

## Studio chrome

The top bar carries a fullscreen grip. Dragging the grip or the bar's empty space
up past 44 px enters browser full screen; dragging down leaves it. The burger
button `#studioMenuBtn` replaces the old close and theme buttons: `#studioMenu`
holds Light / Dark / System default (synced with the landing theme menu) above a
divider and `#studioExit`, which closes the studio. Outside pointerdown and Escape
close the menu. `.studioTopBar` sits at `z-index: 30`, above the body but below the
splash. Browser coverage lives in Scenario 1 of `scripts/run-browser-tests.mjs`.

## Browser harnesses & the GPU path

The browser harnesses (`scripts/run-smoke.mjs`, `scripts/eval/run-eval.mjs`, and the
others) launch Chromium CPU-only by default: `headless: 'shell'` (the old
chrome-headless-shell, which has **no WebGPU**) plus `--disable-gpu`/`--disable-webgpu`.
That default is correct for the sandbox and CI. The shared launch profile lives in
`scripts/lib/gpu-browser.mjs` (`browserArgs`, `headlessMode`, `gpuRequested`,
`assertHardwareGpu`); set `RUN_GPU=1` on a host with a real GPU to switch to the new
headless mode plus the Vulkan/WebGPU flags headless Chrome needs, and to make the
harness refuse to run on a software adapter (SwiftShader/llvmpipe). **WebGPU uses the
browser's local GPU, so a tunnel from a GPU-less machine cannot test it** — run on the
GPU host. `scripts/colab-webgpu.sh` scripts the whole Colab T4 run (drivers, flags,
build, eval). See README "WebGPU on a real GPU".

## Deployment, Worker and VIP billing

The site deploys as **one Cloudflare Worker** (`src/worker-entry.ts`), not as a
static Vercel project. The Worker serves `dist/` through `env.ASSETS` and owns
`/api/*`; `run_worker_first = ["/api/*"]` in `wrangler.toml` is what keeps the SPA
fallback from swallowing an API 404. Inference still runs only in the browser:
there is no server-side inference, upload bucket, queue or result store, and the
`no-upload-path` test still enforces that (the only network writes are text-only
JSON from `src/adapters/billing/` and `src/features/analytics/`).

`npm run cf:build` = `vite build` + legal docs + `scripts/write-headers.mjs`
(generates `public/_headers` with COOP/COEP and the CSP) + `strip-large-assets`.
Deploy with `npm run cf:deploy`; `cf:deploy:preview` targets `[env.preview]`.
D1 schema lives in `migrations/` (`cf:d1:migrate:*`), and `schema.sql` is the
readable reference copy — keep the two in sync.

VIP packs are the one enforceable gate: the ONNX bytes sit in a private R2 bucket
(`MODEL_ASSETS`) and `src/worker/model-gate.ts` is the only reader. `GET
/api/v1/models/:modelId` checks the entitlement and returns a single-use token;
`GET /api/v1/models/:modelId/file?token=…` streams the bytes and spends the token
only after the final byte, so a multi-Range resume still works. The client uses
`/api/v1/models/<id>/file` as the **stable on-device cache key** and the token URL
only as the one-shot fetch target (`pendingModelDirectUrl` in `main.ts`), which is
why a re-download hits the same cache entry. `npm run models:upload` puts the
packs in R2 and refuses to upload bytes whose SHA-256 does not match the
catalogue.

Pricing is `src/domain/pricing/packs.ts`: three one-time packs plus
`STUDIO_MONTHLY`. Billing is PayPal only — Orders for a pack, Subscriptions for
the monthly tier — behind `src/adapters/billing/` (`client.ts` is the browser
side, `paypal-provider.ts` the server side). The Worker's webhook is the only
writer of entitlements and subscription state, and it verifies the signature
before trusting anything. Access rules are pure and unit-tested in
`src/domain/entitlements/access.ts`: a lapsed pack or subscription stops granting
*new* downloads, while a model already downloaded keeps working.

The account id is a per-device UUID in `localStorage`, sent as `X-Account-Id`. It
is **not authentication**; it is the seam where real sessions go later. Every
client call is best-effort: with no API (plain `vite dev`, static preview) the
Automation tab stays available and VIP packs fall back to the public demo URLs, so
a missing backend never takes a feature away. Setup checklists are
`docs/operations/PAYPAL_SETUP.md` and `docs/operations/DEPLOYMENT_RUNBOOK.md`.

## Analytics & quality reporting

Privacy-first product analytics live in `src/features/analytics/` (consent-gated,
best-effort, no image data) and a separate Cloudflare Worker in
`cloudflare/analytics-worker/` (Workers Analytics Engine + D1). Analytics is **off
by default**: with `VITE_ANALYTICS_ENDPOINT` unset there is no banner, no events,
and the CSP stays `connect-src 'self'` plus the fixed VIP model origins. See `docs/analytics-architecture.md`,
`docs/analytics-events.md`, `docs/analytics-deployment.md`, and
`docs/quality-reporting.md`. The `no-upload-path` test still forbids image-bearing
uploads everywhere except the text-only analytics module, which is separately
asserted to contain no image code.

## Durable workspace (IndexedDB)

`src/storage/workspace-db.ts` persists the last few photo projects locally so a
reload or a mobile renderer kill can show the existing result without a second
inference. `saveWorkspaceItem` writes a metadata record (name, dimensions,
model/provider, timing, mask settings, WebP thumbnail) plus a separate artifacts
record (downscaled source blob, quantized 8-bit raw mask, input size). The mask is
kept at the model's input resolution (512² ≈ 262 KB) and upscaled with bilinear
smoothing on restore, so a retouch starts from the same cut-out. `listProjects`
is newest-first, and `pruneOldProjects` drops the oldest artifacts beyond
`MAX_STORED_PROJECTS` (60) or `MAX_STORED_BYTES` (256 MB), always keeping the
newest project. Nothing leaves the browser. Crop, resize and retouch store the
finished PNG as `resultBlob` (with an empty mask) so restore is exact; a tiled
run stores its already-adjusted full-resolution mask and restore skips mask
recovery for it. A photo added to the Library before it is processed is stored
too (`hasResult: false`), so a batch of unprocessed imports survives a reload.

`ProjectEditState` rides beside the pixels: the editable `textOverlays` (plus
`textBaseBlob`, the pixels under them), `textVisible`, the Scene preset settings
(`ScenePresetSettings`, which carries shadow and photography effects),
`sceneEnabled`, the background/product layer eyes and the product drag offset.
`captureEditState()` runs on every workspace write, so a reopened project comes
back with its non-destructive layers instead of baked pixels only. Layer changes
that leave the pixels alone (scene, shadow, effects, layer eyes, product drag)
call the debounced `scheduleEditStateSave()`; text and crop/resize save
immediately. `applyEditState()` replays them after the restored result is on
stage, recomposing the text layer from `textBaseBlob` so it stays editable.

`src/storage/quota.ts` is best-effort only: `ensurePersistentStorage()` asks for
`navigator.storage.persist()` and never blocks on failure. `main.ts` persists the
source when a photo is added, then result/mask after each final (including crop,
resize and retouch), through a serialized `projectWriteQueue`. Writes are gated
by `navigator.webdriver` (Puppeteer stays deterministic); append `?persist=1` to
opt in under automation. `restorePersistedProject()` runs after the model wiring
and reopens the last workspace through `restoreWorkspaceProject()`: a stored
`resultBlob` is shown directly, a stored mask is recomposited, and
`applyEditState()` then restores the layers. Both paths reuse the normal
result/library UI but skip success analytics. `hydrateLibraryFromWorkspace()`
then lists the other stored projects in the Library tab (thumbnail as the card
image); opening one restores that project without inference.

The service worker (`public/sw.js`) precaches the app shell from the
build-generated `/precache-manifest.json` into a build-keyed
`remove-bg-shell-*` cache; in dev there is no manifest, the shell cache stays
empty, and shell requests are never intercepted, so HMR and page-level request
interception keep working. Models keep their own per-sha buckets; WASM stays in
the `CACHE_VERSION` bucket instead of being duplicated in the shell cache.

## Smart Scenes (static product backgrounds)

`src/features/scenes/` composites the existing cut-out onto static WebP
environments with Canvas 2D — **no model, no API, no GPU**. Keep it that way: the
feature must not import `features/background-removal` internals beyond the shared
export helpers, and it must never touch the product canvas's alpha (it only draws
it with `source-over`). Scene metadata lives in `catalog.ts`; positioning and
shadow maths are pure (`placement.ts`, `shadow.ts`) and unit-tested; the worker
is `scene-compositor-worker.ts` (hyphen, not `.worker.ts` — the
`single-inference-worker` guard forbids a second `*.worker.ts`). Backgrounds are
`public/scenes/free/<id>.webp` (1600 × 1200) with 480 × 360 thumbnails; see
`docs/scenes-assets.md` and `docs/smart-scenes.md`. The tab is
`#tabScene`/`#panelScene`, and it is **live**: `PREVIEW_ONLY_TABS` is empty, so
the panel is interactive and its title carries no badge. Before the first
cut-out exists the panel shows the lock note ("Process a photo first"), and the
scene tools unlock with a result. There is no Scene action in the Photo result
bar. Adding `scene` back to `PREVIEW_ONLY_TABS` turns the preview lock back on.
The Scene
tab owns a workspace: the composite stage on the left and the scene library
beside it. On phones both sidebars are in-flow bottom panels under the product
frame (the workspace is a flex column, the frame keeps at least 10.5rem), so the
photo stays visible while a panel is open; only the panel items scroll. The
gallery is a horizontal strip of exactly two rows. In the Photo sidebar's Scene
accordion the gallery and the device upload share the sidebar body scroll;
`.photoSidebar .sceneScroll` must stay `max-height: none`,
`overflow: visible`, `overscroll-behavior: auto`, because a nested scroll box
there trapped wheel/touch and made the device upload and the scene cards
unreachable. Inside the vertical scene menus `.sceneField` is `flex: none` (the
horizontal export bar is the only place it flex-grows); on phones the Scene and
Export accordions tighten their gaps and hide an empty status line. The
adjust/shadow/background/effects icons open their panel in `#sceneInspector`, a
tool sidebar docked right by default; its dock buttons move it left/right/bottom.
Shadow controls are opacity, blur, angle, distance, base and colour: `shadowPlan` rotates
the scene's cast vector by the user's angle, and `anchorShadow` pins both layers
to the opaque silhouette's own bottom edge so transparent padding cannot leave a
gap between the product and its shadow. The colour picker (`#sceneShadowColor`)
tints the mask through `shadowMaskRgba`; black is the default and the
`Default` button (`#sceneShadowColorDefault`) restores it. A crop, resize or retouch calls
`scenePanel.refreshProduct(true)`, which invalidates the cached product even
when the canvas identity is unchanged, so Scene always composites the edited
cut-out.
On left/right docks the panels cap at 32vw each, so opening both on a narrow
desktop cannot collapse the product frame. The library has its own dock buttons
(`data-scene-library-dock`) and the same three edges, applied to
`#sceneWorkspace[data-library-dock]`; the two panels only close each other when
they share an edge (or always on a phone), so the library can stay open beside
the tool sidebar. `#sceneLibraryBtn` brings the gallery back. Download is its own
tool, not a library footer: `#sceneExportBtn` (a download icon in
`.sceneActionsBar`) opens `#sceneMenuExport` in the same `#sceneInspector`
sidebar as adjust/shadow/background/effects. Format, size and the download button
live only in that panel; there is no `#sceneExport` footer and no export popover.
Both sidebars are resizable from the edge facing the product
(`#sceneInspectorResize`, `#sceneDrawerResize`) through one shared
`wireScenePanelResize` in `main.ts`. They are two views of **one sidebar frame**:
both read and write the same `--scene-side-size`/`--scene-side-height` (persisted
as `remove-bg:scene-sidebar`, `{inspectorDock, libraryDock, size, height}`; the
legacy `remove-bg:scene-inspector` / `remove-bg:scene-library-dock` values are
still migrated), so swapping the library for a tool never resizes — and never
re-renders — the product stage. A null size keeps the CSS defaults (18rem wide,
40% tall), so the panel box is fixed by the dock and the viewport — never by the
open tool's content or by whether the gallery images have loaded; switching
tools only scrolls `.sceneInspectorBody`. Dragging either panel stores the size
and the other reuses it, so the height no longer jumps when returning to Scenes. The studio shell is flush and square-cornered: the
`.studioBody` has no gutter, `.studioTabBody` carries one small 0.5rem inset
around the panel, and a studio-scoped `border-radius: 0` squares every surface
(spinners exempt).
The sidebar and the synchronous drag renderer are wired and
interactive.
`reduceStudio` no longer forces `tab: 'step'` on `preview`/`result` so a late
refinement cannot yank the user out of Scenes. The `.sceneLoading` and
`.sceneEmpty` labels are `pointer-events: none`, so a drag survives a
compositing round-trip. Browser coverage lives in Scenario 1b of
`scripts/run-browser-tests.mjs`.

Photography effects extend that same pipeline, never a second editor:
`src/features/scenes/effects/` holds the typed state/presets/reducers
(`effect-types.ts`, `effect-presets.ts`, `effect-state.ts`) and the pure RGBA
transforms (`tone.ts`, `lighting.ts`, `finishing.ts`). `SceneEditorState.effects`
is neutral by default (`enabled: true`, all values 0), and `sceneRenderKey`
includes every pixel-affecting value. `drawScene` processes the product on a temp
surface (tone → alpha-clipped lighting) and then applies vignette/grain to the
finished frame; neutral effects take the direct-draw fast path. The source
`lastResultCanvas` is read-only, alpha is preserved by every transform, and the
worker request carries `effects` as plain data. `#sceneEffectsBtn` opens
`#sceneMenuEffects`; `#sceneEffectsReset` resets effects only, and
`#sceneEffectsCompare` is a hold-to-compare that bypasses effects without
changing stored values. Do not add a model, API, dependency, or claim
physically accurate relighting / depth-aware blur.

Social exports always use what the canvas shows: the active Scene/Shadow/Effects
composite when it is on, otherwise the cut-out. There is no Photo/Scene source
switch, and custom dimensions and platform presets are both active at once (no
"Enable custom" gate).

There is **no premium tier**: `PREMIUM_PACKS`, `PREMIUM_SCENES`, the locked
cards and the premium badge are gone. The concept scenes that used to be locked
were re-rendered at 1600 × 1200 from the owner-supplied concepts and ship in the
Free Pack as `free-events-*` and `free-interiors-*`. The Ramadan, Eid,
national-celebration, beige-stone and kitchen scenes were later removed, so the
catalog is **15 free scenes** across six categories (two `cosmetics`, three
`electronics`, three `fashion`, two `food`, one `events`, four `interiors`).
Every scene is selectable; do not reintroduce a locked card without a real
entitlement and export path.

## Automation tab (preset library)

`src/features/automation/` holds the batch workflow, not a second editor.
`preset-types.ts` defines versioned Photo, Scene, Social export and composite
Automation presets; `preset-schema.ts` validates and normalises every stored
value; `preset-store.ts` is a localStorage-backed CRUD store under
`remove-bg:automation-presets`; `automation-limits.ts` owns the uncapped batch
limits (`FREE_BATCH_LIMIT` and `VIP_BATCH_LIMIT` are both `Infinity`),
`checkBatchSize`, `AUTOMATION_MAX_CONCURRENCY = 1` and
`AUTOMATION_RELEASE_ENABLED = true`. Presets store settings only — never source
photos, masks, blobs or object URLs; a custom scene background is session-only.

The tab is `#tabAutomation`/`#panelAutomation`, it is live for **every plan**, and
its title carries the `.tabVipBadge` VIP marker. `Start batch` is enabled once the
queue holds an image and the quote is affordable; the queue has no image cap on
either plan. The runner asks `main.ts` for one cut-out
per item (`cutoutForItem`), composites the preselected Photo/Scene/Social output
and downloads the batch as a ZIP. A blocked start also raises a toast, so a
charge failure cannot look like an unresponsive button. A Library item
that already has a cut-out is composited as-is so its crop/retouch/text edits
survive; a raw image runs the free model through the normal single-image path
(`runSmoke`), and `automationBatchActive` keeps the user on the Automation tab
during the run. Batches are uncapped; the runner still processes one image at a
time for memory safety. The button
becomes `Stop batch` while a run is in flight and the queue is locked. The engine
sidebar's
`#vipModelSelect` and the Automation Model step's `#automationModelSelect` are the
same picker: the free model plus four genuine VIP demo
packs (`src/domain/models/vip-models.ts`), listed below it smallest-download-first
with a `♛` crown, their per-image demo rate and their download size. Selecting an
uncached pack opens `#vipDownloadDialog` (size, peak RAM, license, rate); confirming
stores the choice under `remove-bg:model` and lets the worker download the
Hugging Face ONNX artifact through its normal resumable, SHA-256-verified path.
The pack becomes the active model and is cached for later visits. The picker marks
cached packs `on device`; a saved pack whose cache was cleared falls back to the
free model instead of downloading on boot. The disabled `#computeModeToggle`
previews the browser-only / server-side choice; every pack is a browser-only WASM
build. The architecture audit and next milestones are in
`docs/automation-architecture.md`.

There is **no "Apply to Studio" action**: the batch owns its own preselections and
never pushes them into the Photo, Scene or Export tabs.

The workspace is four steps behind one step strip (`#automationStepPreview`,
`#automationStepModel`, `#automationStepEditor`, `#automationStepBatch`, with
`data-automation-step` / `data-step-panel`); only the selected step is visible.
`Preview` holds the dimension strip (`#automationDimsCarousel`), the live canvas
and the scene carousel; until a cut-out exists it draws "Waiting for the current
photo cut-out…". Its header carries the `#automationPreviewSyncAll` switch and
`#automationPreviewDefaultBtn`, which mirror both the Model and Editor steps at
once. The note beside them names the active mode, including "Editor tools follow
the current Studio editor." when only the editor bundle is synced. The preview
canvas always renders at a 900 px max side while
keeping the selected target's aspect ratio, so a small custom size is downscaled
for display instead of being browser-upscaled from a 320 px floor. There is no
preview-source select: the preview always uses the Studio cut-out (or the batch
item during a run), so a stale "Scenes" sample can never disagree with the output.
`previewScene()` mirrors the Photo tab: when that
tab has a scene enabled, it takes its settings (`getStudioScene`) so the preview
**and the batch output** composite with the scene the user sees in Photo;
otherwise the Automation preselection applies. Moving a Scene control or picking
a scene card calls `takeOverSceneSource()`, which first seeds the bundle from the
scene on screen (`applyStudioSceneSettings`) and then detaches, so the control the
user just moved edits that scene instead of jumping back to the first default.
`renderSceneCarousel` highlights the effective scene.

`Model` holds the model picker (`#automationModelSelect`, the same free + VIP
list as the engine sidebar, smallest download first) with a summary line
(`#automationModelSummary`), an `#automationAutoModelBtn` "best quality / cost"
choice, the mask inputs (`#autoMaskThreshold`, `#autoMaskFeather`) and the cut-out
engine fields (`#automationEngineFields`, the old Photo block). The best-value
choice only considers packs already cached, so it never forces a download; with
no cached pack it stays on the free model.

`Editor` holds the cut-out settings (background/format), Scene & effects, custom
output dimensions (`automationCustomDims`, without a reset button) and Social
dimensions. A custom size is appended beside the selected Social sizes rather
than replacing them, so a batch can export both. While the Scene composite is
enabled the custom background controls are disabled, because the scene supplies
the backdrop.

The step strip carries ordered numbers (1 Preview, 2 Model, 3 Editor, 4 Batch)
and the Preview tab shows a small, slightly faded `#automationPreviewDirty` 8-ray
asterisk (`.automationStepStar` SVG) as a superscript over the last letter of
"Preview" when a config edit cannot be shown in the live sample; opening Preview
clears it.

`Batch` holds the Library/file queue and the limits box; `Start batch` sits in
its header. Starting a run collapses the Library/file picker into its
`#automationPicker` wrapper and turns `#automationPickerToggle` into "Show"; the
queued block stays visible and can be expanded manually at any time. Each queued
row carries a translucent, animated `--batch-item-progress` fill that grows to
100% while the item runs, and the block header shows the total percentage on the
right (`#automationBatchTotal`). There are no collapsible sections and no drag
handle: each step panel scrolls on its own (`overflow-y:auto`), and
`#automationFeedback` is the status line above the panels. On phones the step
strip stays at the top and the active panel fills the rest of the viewport, so
opening Shadow/Effects or the long Editor step scrolls inside the panel instead
of growing the page.

The Model and Editor steps each own a **Sync** switch and a **Default** button
(`#automationModelSyncToggle`/`#automationModelDefaultBtn`,
`#automationEditorSyncToggle`/`#automationEditorDefaultBtn`). While Sync is on
the step mirrors the Studio and the controls stay visible; editing any control
turns Sync off (it is only "on" for an untouched, custom-free step). Default
detaches and restores the initial bundle. The Preview header adds one
`#automationPreviewSyncAll` switch for both bundles and a
`#automationPreviewDefaultBtn`; it is "on" only when both steps are synced. The
Automation tab has no kebab menu.

The Studio's play control is `#inputProcessBtn` in `#studioTabActions` **before**
the Photo kebab, so the primary action sits at the tab-strip corner and the menu
follows it.

## Demo credit, premium models and VIP packs

`src/features/account/demo-credits.ts` is the local $5 demo wallet. A new Free
account starts at 500 cents (`DEMO_CREDIT_CENTS`) and the amount is stored under
`remove-bg:demo-credits`; it is a transparent on-device ledger, not a payment
balance. Only two things spend it: a successful premium (VIP) cut-out charges the
model's `demoRateCents` (`$0.02` Lowest, `$0.05` Performance, `$0.10` Ultra), and
`Start batch` reserves `AUTOMATION_BATCH_BASE_CENTS` (20) + billable images × the
active model's rate. Editing, free-model removal, a failed premium run and
Library items with an existing cut-out cost nothing. The batch refunds the
per-image part for every queued image it never reached; if it reaches none, the
handling fee comes back too. A premium run is charged only after its cut-out
succeeds, never at start.

The Studio profile menu shows `#studioUsageBlock` above Appearance: balance,
remaining bar, Automation / Premium-models split, a manual spending limit
(`DEMO_LIMIT_OPTIONS`: $0 paused through $5; the default is the full grant), and
the last three charges/refunds. `availableCreditCents` is the smaller of the
balance and the cap, and every preflight uses it. At zero available credit
`#studioUsageAction` opens the landing `#plans` in a new tab, so the studio and
its batch queue survive. The Automation limits box quotes the current queue
(`#automationQuote`) before `Start batch`; `#automationTopUpBtn` opens the same
plans. Keep the wallet best-effort and local; do not add an account, card or
network call without a real billing backend.

## Crop & resize (Photo result)

`#cropButton` / `#resizeButton` in the Photo result actions open
`src/features/background-removal/image-editor-dialog.ts` in **inline mode**: the
crop box and resize frame are appended to the product's `.compareStage`, so the
tool appears directly over the cut-out, while the numeric fields and the apply
button live in `#photoToolPanel` inside the Photo sidebar. Nothing is a modal and
the `#outputFrame` box never changes. Crop is manual (drag a rect on the photo,
drag the box to move, eight handles to resize) and numeric (X/Y/width/height
inputs); resize offers width/height inputs, an aspect lock, a scale slider and
any of the four corner handles. The editor owns the pointer gesture
(`stopPropagation`) so the product-drag handler underneath cannot steal it.
Geometry lives in `image-edit.ts` (clamped to `MIN_CROP_SIDE`, max side 8192) and
is unit-tested. The product can still be dragged (`productOffset`,
`clampProductOffset`, `offsetCanvas`) with a "Drag to move" hint; double-click/click
resets it. Resize shows the result live (`transform: scale()` about the image
centre; a target bigger than the stage grows past it and is clipped by the stage,
and the frame overlay then hugs the visible box with its border and guides hidden
— `data-clipped`) and a second corner drag continues from the current percentage,
not from 100%. The stage is a checkerboard with a visible border and 3×3 guides.
Applying an edit replaces `lastResultCanvas`/`lastPreviewCanvas`, recomputes
`lastResultAlpha` from the canvas (`alphaBytesFromCanvas`), crops/resizes
`lastResultImageData` for the compare "before", bumps `resultRevision` and writes
the edited PNG back to the library entry; `currentImageData` is never mutated, so
re-processing stays non-destructive.

Crop and resize act on the product layer only: they read the cut-out from
`productBase()` (the text base when a text layer exists, otherwise
`lastResultCanvas`) and never bake the Scene composite or the text layer into the
new pixels. A committed text layer is rebased onto the new product frame
(`rebaseTextOverlayForCrop`) and recomposed, while the Scene/Shadow/Effects layers
stay enabled and re-render around the new cut-out. The editor therefore shows the
product dimensions, not the scene export size, and neither layer is lost.

## Text overlay (Photo result)

`#textButton` opens `src/features/background-removal/text-tool.ts`: the fields live
in `#photoTextPanel` inside the Photo sidebar (like crop/resize) and the text
itself is dragged directly on the product. The layer is real DOM text over
`.compareStage` while the tool is open, so the preview is WYSIWYG; `Apply`
rasterises the same data with `drawTextOverlays` from the pure
`text-overlay.ts`. No model, no API, and no downloaded font — `font-src 'self'`
allows only the system stacks in `TEXT_FONTS`. `TextOverlay` is plain data
(position/size as fractions of the cut-out, rotation, opacity, colour, outline,
shadow, font/weight/italic/align/tracking/line-height), and `drawTextOverlays` is
the single rasteriser used by the preview, export and library write.

The tool snapshots the pre-text pixels on open (`textBaseCanvas`/
`textBasePreview`) and shows those behind the DOM glyphs, so re-opening a
committed layer never draws it twice. `Apply` composes onto the base, replaces
`lastResultCanvas`/`lastPreviewCanvas`, bumps `resultRevision`, writes the PNG to
the library entry and persists it; `Cancel` and the X close discard the
uncommitted edit and restore the snapshot. Crop, resize,
a fresh inference and `clearOutput` drop the editable layer (`clearTextSession`)
because the pixels are already baked; a retouch save re-draws the committed layer
on the regenerated pixels and rebases it. The browser coverage lives in Scenario 1
of `scripts/run-browser-tests.mjs`; `text-overlay.test.ts` covers the pure
clamping, measurement and draw maths.

Text is also a real layer row (`data-layer="text"`, `#photoLayerTextToggle`) in
the Photo layer list, above the product. The row appears only while text exists;
its eye toggles `photoTextVisible` and recomposes the preview/export from
`textBaseCanvas` without deleting the editable overlays. Opening the text tool
reveals a hidden layer, and Cancel restores the previous visibility. The layer
list renders only enabled layers: Product and Background always, Text when it
exists, and Scene/Shadow/Photography Effect only while their tool is enabled.
Disabled rows are removed (`hidden`, backed by `.photoLayerRow[hidden]`), and
`#sidebarLayersState` counts visible/enabled rows.

## Photo workspace sidebar, layers and rulers

The Photo result is wrapped by `#photoWorkspace` (grid: product + sidebar) and
`#photoStageShell` (left ruler / stage / bottom ruler). `#photoSidebar` is the
right-hand tool panel on desktop and an in-flow bottom panel on phones
(`≤639px`); `#photoSidebarToggle` in the result bar and `#photoSidebarCollapse`
open and close it. It holds the layer list, the crop/resize panel and the text
panel.

The layer list shows only enabled layers: transparent Background and Product
always, Text while text exists, and Scene/Shadow/Photography Effect only while
their tool is enabled. Each row has an eye toggle, and the eye is the separate
show/hide control: hiding an enabled layer keeps its row, while disabling a tool
removes its row. The Text eye (`#photoLayerTextToggle`) hides the text pixels but
keeps the editable overlays, so it can be shown again without re-entering the
tool. The checkerboard belongs to the `.photoLayerList` container, never to a
row, so the rows stay flat and only the container carries the transparency
style. Product/background visibility is applied through `data-bg-visible` /
`data-product-visible` on `.resultCompare`; `.photoLayerRow[hidden]` removes
disabled rows despite the row's flex display. When a Scene is applied the
Background row goes `data-disabled="true"` with a crossed-out eye and the
result-bar `#bgColorButton` is disabled, because the scene supplies the backdrop.

`photo-rulers.ts` is pure and unit-tested (`rulerTicks`, `rulerLabel`); it chooses
a nice pixel step so labels never collide, keeps only whole steps and drops a
trailing step whose label would be clipped by the ruler's end. `renderPhotoRulers`
in `main.ts` paints `#photoRulerLeft` / `#photoRulerBottom` in real product pixels,
offsets the ticks to the centred stage's edges, and is re-run on stage resize,
result render and the editor's live `onPreview` callback — so the rulers follow a
resize as it happens.

The Photo tab's three-dot menu (`#photoMenuWrap` in the tab strip, live only on
Photo) holds **New image** (`#photoMenuNew`, the old result-bar image input),
**Editor mode** (`#photoEditorModeToggle`) and **Rulers**
(`#photoRulersToggle`). Editor mode is one switch for the editing chrome: off
hides the result action strip and closes the tool sidebar together, on restores
both. Rulers writes `data-rulers="on|off"` on `#photoStageShell`, which drops the
two ruler tracks so the stage takes the freed space. A hairline divider separates
New image from the switches, and both switches reuse the Library kebab's
`saveSwitchTrack` / `saveSwitchKnob` design. Both toggles persist under
`remove-bg:photo-editor-mode` and `remove-bg:photo-rulers`.

`#photoUndoBtn` / `#photoRedoBtn` in the result actions are one Photo-tab history
stack (`PHOTO_HISTORY_LIMIT = 10`). Every pixel-changing edit (inference, crop,
resize, text apply, retouch save) records a snapshot of the PNG data URL, the
preview, the shared `imageData`/alpha references, the text layer and the
scene/background/layer settings. Undo and redo reload the snapshot, so they
restore pixels and non-destructive layers together. The snapshot stores PNG
data URLs rather than full-resolution canvases to keep a long history affordable.

The result action strip pins its history controls and its background/download/
sidebar controls at the two ends; only the brush-to-compare tool box
(`.resultActionsScroll`) scrolls on narrow screens. Its inset shadow appears on
the side that still hides a tool: dark slate in light mode, a white glow in dark
mode.

The Text and Scene layer rows carry an edit button (`#photoLayerTextEdit`,
`#photoLayerSceneEdit`) beside the eye. Text reopens the text tool with its
committed overlay; Scene opens the Scene accordion, so a restored layer can be
edited again after a reload.

`#photoSidebarReload` sits beside `#photoSidebarClose` in the Editor Tools head.
It calls `scenePanel.reloadAssets()`: clears the scene asset cache and failed
thumbnails, bumps a cache-busting query and rebuilds the gallery, so an offline
or failed scene load can be retried without reloading the page.

## Session Library

The tabs are **Photo, Scene, Bulk, Library** (`STUDIO_TABS` order and the markup
order must match). `session-library.ts` holds a pure reducer over `SessionEntry`
records (`add`, `set-result`, `add-version`, `activate`, `remove`), while
`main.ts` owns the blobs and object URLs. Every loaded photo adds a placeholder,
every inference result fills its cut-out (`storeLibraryResult`, serialised so a
preview cannot land after its refined final), and a re-process adds a new
version. Re-opening a completed entry restores the full-resolution PNG without
inference; an unprocessed entry re-runs from its stored blob. The grid supports a
name filter, per-card selection, select-all, ZIP export and delete-selected; the
kebab menu in the tab row holds the "save new cut-outs" toggle
(`remove-bg:library-save`) and the byte budget.

The Library survives a reload through the durable workspace: boot restores the
last project and `hydrateLibraryFromWorkspace()` lists every other stored project
(newest first) with its WebP thumbnail as the card image. A card that has a
`libraryProjectIds` entry reopens through `restoreWorkspaceProject(projectId,
{ entryId })`, which reloads the original photo, the result pixels and the
`ProjectEditState` layers (Scene, shadow, effects, editable text, layer eyes,
product offset) without inference, so an edited cut-out comes back editable.
Hydrated cards join `libraryResultBlobs` only once opened, and deleting a card
deletes its stored project (`deleteProject`).

## Opening images from Library / Bulk

Library and Bulk cards carry a pencil at the bottom-left (`data-edit-action`,
`createCardEditButton` in `main.ts`) that opens the shared `#openInMenu` with
**Open in Photo** and **Open in Scene**. Scene is disabled for an entry without a
cut-out. A photo opened from either queue loads with `loadImageFromFile(file,
..., false)`: it does **not** start inference. The play control is the small
green icon (`#inputProcessBtn`) at the right end of the studio tab strip — not a
large button over the photo — wired to `startProcessing()` → `runSmoke()`; the
result bar no longer has a `#processBtn` — re-process lives in the engine
controls (`#reprocessBtn`). A local file picked by the user still auto-starts.
`reopenEntry` and `openBulkItemInStep` both pass `autoProcess = false`.

## Range sliders

Every horizontal `input[type='range']` is `touch-action: pan-y`, and `main.ts`
runs a document-level pointer guard (`RangeGesture` / `restoreRangeValue`) that
restores the start value when a gesture is vertical. A page scroll or a vertical
drag over a slider therefore cannot move its thumb; a horizontal drag still
changes the value. A touch or pen tap that does not move commits the touched
position on pointer-up, so the thumb lands where the finger touched.

## Console & engine controls

The terminal (`#consoleToggle`) and the engine-controls sidebar
(`#sidebarToggle`) belong to the editor tab. `tabHasEngineControls` is true for
`step` (and `bulk` when present). On Library and Automation both panels are
hidden along with their top-bar toggles, but `data-console` and
`data-collapsed` are not changed: returning to Photo restores the panels exactly
as the user left them. The header runtime pill (`#enginePill`) shows CPU/GPU by
default; clicking it swaps that label for the live engine-usage percentage (and
back on the next click). The pill opens no panel. Usage is sampled every 100 ms
(`RUNTIME_LOAD_SAMPLE_MS` in `src/features/background-removal/runtime-load.ts`)
and moves with momentum toward the engine's busy/idle target. Only a photo run
(`studioView.running || studioView.refining`) counts as busy: model loading is
excluded, so the chip starts at 0% when the Studio opens and glides with real
values instead of stepping through coarse multiples of ten. The processing bar
starts a cached model in the prepare band (`initialProcPhase` /
`modelCachedOnDevice`), and the worker's `cache-check` stage keeps the current
phase, so a model already on the device never flashes "Download 0%" before its
session is built.

## Photo result stage

`#outputSection` carries no card styling of its own — no white background,
border or padding. The result stage (`#outputFrame`/`#outputBox`) fills the
Photo workspace directly and the `.studioTabBody` 0.5rem inset is the only gap,
so the Photo tab reads like the other tabs instead of nesting a second card.
The workspace's right sidebar (bottom on phones) is `#photoSidebar`; it is
independent of the engine-controls sidebar on the left.

The compare split's "before" layer is the original source. It must stay
`object-fit: cover`: a crop or resize can give the product a different aspect
ratio, and `contain` would letterbox the original so the edited product shows
through on the left of the divider. The generic `#outputBox img` rule therefore
excludes `.compareImg`; its `contain` out-specifies the `.compareBefore` rule
otherwise. The reveal clip lives on `.compareBeforeClip`, so the before image can
carry its own `scale(var(--before-zoom))` without moving the divider. The
`.compareZoom` control (bottom-left of `.compareStage`, `.compareZoomRange`
0–200% in 1% steps, `−`/`+` buttons) zooms only that original layer; it hides
when compare is off or retouch is open. A hand glyph before the zoom controls
signals that the original can be dragged: at >100% the visible left side pans via
`--before-pan-x`/`--before-pan-y`, clamped so the scaled image keeps covering the
stage. Only a pointerdown on `.compareDivider` starts a split drag; touching the
photo or the hand glyph never moves the divider.

## Retouch toolbar placement

The manual retouch bar (`#retouchPanel`) is **fixed-positioned over the photo**, not a
row in the tab body: opening it must not change `#outputFrame`'s box. `main.ts` places it
over the brush canvas (`#retouchCanvas`), drags it from `#retouchGrip` (or the toolbar's
empty space) with pointer capture, nudges it with the arrow keys, resets on double-click,
and clamps it to `.studioTabBody` (re-clamped on resize/scroll via ResizeObserver). On
phones (≤639px) the tool row is `nowrap` + `overflow-x: auto` and `#retouchSave` /
`#retouchCancel` sit outside it in `.retouchActions` so Save never scrolls away. The brush
popover lives outside `.retouchToolbar` so the scroll container cannot clip it.
Retouch history is one action stack (`RetouchHistory` in `main.ts`): brush
strokes and the automatic contour cleanup (`#retouchAutoCleanup`, the star) are
both undoable and redoable, so the star can be stepped back exactly like a stroke.

## Seeing an attached image (there is no vision model)

The default LLM profile here is **not vision-capable**, and every `inspect_image_with_vision`
profile fails (Gemini 401/NotFound). When the user attaches an image, do not tell them to
switch models — read the pixels locally with the recipe below. It is verified in this sandbox.

### 1. Extract the attachment bytes

Attachments are not files on disk; they are base64 inside the conversation event log at
`/workspace/conversations/<conversation-id>/events/event-*.json`. The payload is at
`llm_message.content[1].image_urls[0]` and looks like `data:image/png;base64,iVBOR…`.

```python
import json, base64, glob, os
conv = sorted(glob.glob('/workspace/conversations/*/'), key=os.path.getmtime)[-1]
for f in sorted(glob.glob(conv + 'events/*.json')):
    d = json.load(open(f))
    for c in (d.get('llm_message') or {}).get('content', []):
        if isinstance(c, dict) and c.get('image_urls'):
            head, b64 = c['image_urls'][0].split(',', 1)
            ext = 'png' if 'png' in head else 'jpg'
            open('/tmp/img/attached.' + ext, 'wb').write(base64.b64decode(b64))
```

(`grep -l image_urls events/*.json` finds the event files that carry an image.)

### 2. Install the tools once per sandbox

```bash
pip install pillow numpy
sudo apt-get update -qq && sudo apt-get install -y -qq tesseract-ocr
```

Chromium is already at `/usr/bin/chromium`; `sudo` works here.

### 3. Read it

Alpha statistics — the fastest useful signal for a background-removal *result*:

```python
from PIL import Image
import numpy as np
a = np.array(Image.open('/tmp/img/attached.png').convert('RGBA')).astype(int)
al = a[:, :, 3]
print('size', a.shape, 'frac a==0', round(float((al == 0).mean()), 4),
      'frac a==255', round(float((al == 255).mean()), 4))
ys, xs = np.where(al > 0)
print('opaque bbox x', xs.min(), xs.max(), 'y', ys.min(), ys.max())
```

Interpretation: high `frac a==0` → the background was removed. A near-fully-opaque
**rectangle** spanning the full width → the mask kept the background ("looks the same as the
original"). For a wide banner that is the mask-flood symptom (see PRs #75/#76).

ASCII-art layout (composite on white first so transparency reads as white):

```python
a = np.array(Image.open('/tmp/img/attached.png').convert('RGBA')).astype(float)
rgb, al = a[:, :, :3], a[:, :, 3]; w = al / 255.0
white = (rgb * w[..., None] + 255 * (1 - w[..., None])).astype('uint8')
Image.fromarray(white).save('/tmp/img/on_white.png')          # for OCR
chars = ' .:-=+*#%@'
g = np.array(Image.fromarray(al.astype('uint8')).resize((54, 108)))
for y in range(g.shape[0]):
    print('%4d|' % (y * 22) + ''.join(chars[min(9, int(g[y, x] / 25.6))] for x in range(g.shape[1])))
```

OCR the text — crop the region, upscale 3–5×, binarise, then tesseract; try several `--psm`:

```python
import subprocess
from PIL import Image, ImageOps
c = Image.open('/tmp/img/on_white.png').convert('L').crop((0, 1180, 1080, 1350))
c = ImageOps.autocontrast(c).resize((c.width * 4, c.height * 4), Image.LANCZOS)
c.save('/tmp/img/ocr.png')
for psm in (4, 6, 11):
    print(psm, subprocess.run(['tesseract', '/tmp/img/ocr.png', 'stdout', '--psm', str(psm)],
                              capture_output=True, text=True).stdout)
```

`--psm 11` (sparse) and `--psm 4` (column) find text `--psm 6` misses. For low-contrast
(grey-on-grey) text, `ImageOps.autocontrast` or a manual threshold helps; probe the crop's
luminance range (`np.array(crop).min(), .mean(), .max()`) to pick the threshold.

Optional real browser render (e.g. an HTML page, or a same-size comparison):

```bash
/usr/bin/chromium --headless --no-sandbox --disable-gpu \
  --screenshot=/tmp/img/shot.png --window-size=1080,2400 file:///tmp/img/on_white.png
```

For DOM work, use `puppeteer-core` — and run throwaway scripts **from the repo root**, or
`node /tmp/x.mjs` cannot resolve the module:

```js
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/chromium', headless: 'shell',
  args: ['--no-sandbox', '--disable-gpu'] });
const p = await b.newPage();
await p.goto('file:///tmp/img/on_white.png');
await p.screenshot({ path: '/tmp/img/shot.png' });
await b.close();
```

Chromium writes `dbus`/`bus.cc` noise to stderr — harmless; the screenshot still lands.

Report the facts (dimensions, alpha fractions, bbox, OCR text) before interpreting them.
