# SmartCutAI — Automation Tab Product & Engineering Brief

**Prepared:** 2026-12-02  
**Repository:** https://github.com/octoborg-x/remove-photo-bg  
**Audience:** OpenHands coding agent  
**Status (2026-12-16):** Preset library and batch runner shipped for every plan.
`Start batch` runs the free model on this device, one image at a time, and
downloads the batch as a ZIP; Free stays at 5 images, VIP is uncapped. The VIP
model packs are planned and listed disabled in the engine sidebar. This section
below records the original brief.

## 1. Product intent

Create a new **Automation** tab that orchestrates the existing Photo, Scene, Bulk and Social capabilities into a repeatable batch pipeline.

The purpose is not to duplicate those editors. Users configure reusable presets in the existing tabs, then Automation applies the selected presets to many product photos consistently.

**VIP positioning:** automation is free to run today. The VIP pack adds the
higher-resolution model packs (all browser-only WASM) rather than access to the
tab.

## 2. User workflow

1. In **Photo**, configure background removal and any supported Photo-specific refinement options; save a reusable Photo Preset.
2. In **Scene**, choose a scene and configure placement, scale, position, fit, shadow, backdrop, photography effects and finishing controls; save a reusable Scene Preset.
3. In **Social**, choose the output format(s), dimensions/aspect ratios and export settings supported by the current Social tab; save a Social Export Preset.
4. Open **Automation**.
5. Select a folder or multiple input images (subject to browser file-picker support).
6. Select one Photo Preset, one Scene Preset and one or more Social Export Presets.
7. Review a summary and preview one sample output.
8. Start the batch.
9. Monitor per-image progress, warnings, failures and completion.
10. Download all successful outputs in a ZIP, grouped by social format/preset where practical.

The user should not need to reopen and manually configure Photo, Scene or Social for every image.

## 3. Tab relationship and responsibility boundaries

Automation coordinates the existing feature modules; it does not own or fork their editing logic.

| Existing tab | Preset responsibility | Automation responsibility |
|---|---|---|
| Photo | Create/manage Photo Presets for supported removal/refinement options | Apply selected Photo Preset to each input |
| Scene | Create/manage Scene Presets including scene ID, placement, shadow, backdrop and effects | Apply selected Scene Preset after a cut-out exists |
| Bulk | Own batch queue primitives, status, cancellation and ZIP/download helpers where reusable | Submit jobs and present the automated pipeline state |
| Social | Create/manage Social Export Presets for supported sizes, formats and platform-oriented layouts | Render each processed image to selected Social outputs |
| Automation (new) | No duplicate editor controls | Select presets, configure a run, orchestrate steps, review progress and download results |

Do not make Automation a second Photo editor, a second Scene editor or a second Social editor. Add “Save as preset” and “Manage presets” affordances to the relevant existing tabs, using their current state models.

## 4. Preset model

Create a versioned, serializable preset schema. Suggested conceptual types (adapt to existing TypeScript conventions):

- `PhotoPreset`: stable ID, name, schema version, supported Photo settings, creation/update timestamps.
- `ScenePreset`: stable ID, name, schema version, scene ID or user-background reference where permitted, placement, fit, backdrop, shadow and photography-effect/retouch values.
- `SocialExportPreset`: stable ID, name, schema version, selected output format, aspect ratio/dimensions and export options supported by the Social tab.
- `AutomationPreset` (optional composite): stable ID, name, references to one Photo Preset, one Scene Preset and one or more Social Export Presets.

Requirements:
- Presets must be serializable and validated when saved and loaded.
- Include schema versions and migrations/defaults for future changes.
- Do not store raw source photos or large binary image data inside preset records.
- For custom user backgrounds, define a safe persistence strategy; do not assume an object URL survives a reload. If persistence is not implemented, mark that preset as session-only or unavailable after reload.
- Prefer browser-local persistence (IndexedDB or the repository's existing persistence abstraction) unless the product architecture explicitly requires an account sync layer.
- Do not introduce a backend or remote image upload just to store presets.
- Support rename, duplicate, update/overwrite, delete and sensible empty states.
- Validate that referenced scene assets and settings still exist before a run.
- Handle deleted/unsupported presets with actionable messages instead of crashing.

## 5. Automation run pipeline

Recommended pipeline per input image:

`Input → Photo processing → Cut-out/refinement → Scene composition + effects → Social output render(s) → Export bundle`

Detailed behaviour:
1. Validate input file type, file size and image dimensions against current product limits.
2. Create a job record with a stable ID and original filename.
3. Run the existing Photo/background-removal pipeline using the selected Photo Preset.
4. Reuse the existing retouch/refinement operations where they can be applied deterministically. Do not simulate brush strokes or claim a saved manual mask is reusable unless mask persistence is implemented.
5. Pass the transparent result to the existing Scene compositor with the selected Scene Preset.
6. Apply saved photography effects/retouches using the same effect state and rendering code used by the Scene editor.
7. Render each selected Social Export Preset using the existing Social renderer/output definitions.
8. Store generated outputs in memory or temporary browser storage only as needed for the run.
9. Add successful output files to a ZIP; use safe, predictable filenames.
10. Release canvases, ImageBitmaps, object URLs and temporary buffers after download/cancellation.

The automation pipeline must call/reuse existing processing, scene composition, effect and social export modules. Refactor shared pure functions where necessary rather than copying code into Automation.

## 6. Batch limits and VIP entitlement

Target product rules:

| Plan | Batch size | Automation |
|---|---:|---|
| Free | Up to 5 images per batch | Not included |
| VIP | No cap: the queue accepts the whole catalogue | Included when released |

- Enforce the Free batch limit in the actual job submission path, not only in UI copy.
- Check VIP entitlement before allowing an Automation run. There is no image-count
  cap for VIP; the runner processes one image at a time for memory safety.
- If account/billing/entitlement infrastructure is not present, keep the feature behind a development flag and do not fake VIP access.
- Provide a clear upgrade/Coming Soon state when a Free user tries to access Automation.
- Do not use a per-image credit counter for local processing unless a future cost model justifies it.
- Do not start a large batch's inference jobs simultaneously. Use a bounded queue/concurrency strategy to protect memory and keep the browser responsive. Start conservatively (e.g. one or two heavy image jobs at a time) and profile across WebGPU and WASM devices.
- Keep cancellation responsive and define whether cancelling stops the current image, queued images, or both.

## 7. Run UX and failure handling

Automation UI should include:
- Preset selectors with names and short summaries.
- A sample preview before processing the full batch.
- Input count and plan limit.
- Estimated workflow stages, not a fabricated completion-time promise.
- Overall progress and per-image state: queued, processing, rendering, exporting, completed, failed, skipped or cancelled.
- Retry for failed images where safe.
- Cancel run action.
- Clear error detail for unsupported/corrupt files and missing preset assets.
- ZIP download for successful results, even if some images fail.
- A final summary: total, completed, failed, skipped and exported file count.

A single failed input must not abort all remaining jobs unless the browser/device enters an unrecoverable state. Keep errors associated with the original filename. Avoid retaining large image buffers after a job completes.

## 8. Preset creation in existing tabs

### Photo tab
Add a “Save as preset” action to the current Photo workspace. Include only settings that the current processing engine can apply consistently to another input. Clearly distinguish global removal settings from per-image manual corrections.

### Scene tab
Add a “Save as preset” action to the Scene workspace. Capture:
- Scene ID / asset reference
- Product placement, scale and position
- Fit and backdrop options
- Shadow settings
- Photography look/effect enabled state
- Tone, lighting and finishing controls that already exist

A saved Scene Preset must validate its background asset and pack entitlement at application time.

### Social tab
Add a “Save export preset” action for the current supported social output settings. The Social tab remains the source of truth for supported sizes, formats, aspect ratios and layout rules. Automation must consume its definitions rather than maintain a separate list.

### Preset library
Use one consistent preset-management pattern across tabs. Include clear labels for Photo, Scene and Social presets. Allow a composite Automation Preset to reference the component presets without copying their data. Decide whether a composite is a live reference or a snapshot and communicate that behaviour to the user.

## 9. Scene assets

There is no premium scene tier. The eight former concept scenes were rendered into
the Free Pack at 1600 × 1200 (thumbnails 480 × 360):
- `public/scenes/free/free-interiors-luxury-editorial.webp`
- `public/scenes/free/free-events-seasonal-botanical.webp`
- `public/scenes/free/free-interiors-moroccan-riad.webp`
- `public/scenes/free/free-interiors-professional-studio.webp`
- `public/scenes/free/free-interiors-lifestyle-home.webp`
- `public/scenes/free/free-events-ramadan-nights.webp`
- `public/scenes/free/free-events-eid-celebration.webp`
- `public/scenes/free/free-events-national-celebration.webp`

`catalog.test.ts` asserts every id resolves to a file on disk. See
`docs/scenes-assets.md` for provenance.

## 10. Accessibility, privacy and performance

- Keep all controls keyboard accessible with visible focus and correct labels.
- Announce progress/status updates accessibly without overwhelming screen readers.
- Respect reduced-motion preferences.
- Continue processing image pixels locally; do not add remote uploads or third-party image APIs.
- Avoid persisting customer photos by default.
- Bound queue concurrency and memory use; release temporary buffers.
- Test WebGPU and WASM/SIMD fallback paths.
- Ensure cancellation and tab navigation do not leave workers or object URLs running.
- Do not promise identical processing time across devices.

## 11. Implementation sequence

Build in small, testable milestones:

1. **Architecture audit:** map current Photo, Scene, Bulk and Social APIs, state models and export helpers; document reusable entry points.
2. **Preset foundation:** versioned schema, local persistence, validation and CRUD.
3. **Photo presets:** save/load/apply current reusable Photo settings.
4. **Scene presets:** save/load/apply scene, placement, shadow, backdrop and effects.
5. **Social export presets:** save/load/apply supported social formats.
6. **Automation UI:** preset selection, file selection, preview and run summary.
7. **Pipeline integration:** sequential/bounded processing through existing modules.
8. **VIP entitlement and batch cap:** Free 5 / VIP 50 only after account entitlement is real.
9. **ZIP, progress, cancellation and recovery:** resilient per-image results.
10. **QA and release:** browser tests, accessibility, memory/performance and device fallback checks.

Do not attempt all milestones in one unreviewed change. Keep the feature unavailable to end users until the full vertical slice works.

## 12. Testing and acceptance criteria

- A user can create, rename, duplicate, update and delete Photo, Scene and Social presets.
- Presets survive reload according to the documented persistence model.
- Invalid or stale preset references fail gracefully.
- Automation applies the chosen Photo → Scene/effects → Social pipeline to each selected image.
- Outputs match the corresponding manual tab exports for equivalent settings.
- The same source image can produce multiple selected Social formats in one run.
- Free users cannot exceed the Free batch limit or access VIP Automation.
- VIP users have no image-count cap when entitlements are available; memory is protected by the bounded runner, not a batch limit.
- Queue concurrency is bounded and tested on WebGPU and WASM paths.
- One failed image does not discard successful outputs.
- Cancellation stops queued work and cleans up temporary resources.
- ZIP filenames are deterministic, safe and collision-resistant.
- No image upload is introduced.
- The Automation tab remains hidden/Coming Soon until all required checks pass.
- Run `npm run verify` and relevant browser tests; report actual results and known limitations.

## 13. Non-goals for the first release

- Auto-publishing to social networks.
- Remote image storage or cloud rendering.
- Team collaboration or shared brand libraries.
- API access, marketplace integrations or scheduled publishing.
- AI-generated backgrounds at runtime.
- Fully automated manual brush strokes or per-image masks unless a deterministic reusable-mask model is designed and tested.
