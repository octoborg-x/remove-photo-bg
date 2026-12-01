# SmartCutAI — Scene Photography Effects
## OpenHands implementation brief

**Repository:** `octoborg-x/remove-photo-bg`  
**Feature:** Extend the existing Smart Scenes editor with a non-destructive photography effects layer.  
**Implementation style:** Inspect first, implement incrementally, preserve the current architecture, and prove parity between preview and export.

---

## 1. Mission

Extend the existing **Scene** experience so that, after background removal, users can:

1. Select one of the existing predefined scene backgrounds.
2. Apply professional-looking photographic treatments to the composite.
3. Fine-tune each treatment with simple controls.
4. Compare the edited result with the unedited scene.
5. Reset or disable effects without losing the selected scene or product placement.
6. Export the final image at the existing output resolutions and formats.

The result should feel like a compact product-photography studio, not a social-media filter gallery.

### Non-negotiable product rules

- Do **not** run background-removal inference again when the user changes a scene or an effect.
- Do **not** upload user images or call a remote image-generation/API service.
- Do **not** mutate the original cut-out canvas or its alpha mask.
- Keep edits non-destructive and reversible until export.
- Keep the current scene library, product placement, shadow, background-fit, format, size, and download behaviours working.
- The same rendering logic must power preview and full-resolution export.
- Preserve offline/browser-local operation once app assets are cached.
- Do not introduce a second Scene editor or duplicate the existing scene state/render pipeline.

---

## 2. Inspect the repository before editing

Read these files and their tests before making changes:

| File | Why it matters |
|---|---|
| `docs/smart-scenes.md` | Existing architecture, data flow, performance constraints |
| `src/features/scenes/catalog.ts` | Scene metadata, categories, placements, shadow defaults |
| `src/features/scenes/placement.ts` | Pure geometry, clamping, shadow plan, output sizes |
| `src/features/scenes/scene-editor.ts` | Pure editor state, updates, reset, render key, export formats |
| `src/features/scenes/scene-render.ts` | Shared Canvas 2D rendering order |
| `src/features/scenes/scene-compositor-worker.ts` | OffscreenCanvas worker entry point |
| `src/features/scenes/compositor.ts` | Worker client and main-thread fallback |
| `src/features/scenes/assets.ts` | Background decode and bounded asset cache |
| `src/features/scenes/scene-panel.ts` | Existing Scene UI, controls, preview scheduling, export |
| `src/features/scenes/scene-export.ts` | Full-resolution export |
| `src/main.ts` and `index.html` | Tab wiring, Photo/Scene transition, stage and menu containers |
| Existing `src/features/scenes/**/*.test.ts` | Current test conventions and invariants |

Also inspect the current stylesheets and browser tests to find the actual Scene layout and responsive breakpoints. Do not guess class names or add a parallel layout.

### Existing architecture to preserve

The repository already has:

- `#tabScene` / `#panelScene`.
- A scene catalog containing free scenes and locked collection placeholders.
- A transparent product cut-out supplied to the Scene panel through `getProduct: () => lastResultCanvas`.
- A Canvas 2D compositor with the rendering order: backdrop → background → ambient shadow → contact shadow → product.
- A module worker using `OffscreenCanvas`, with the same renderer available as a main-thread fallback.
- A preview capped at 960 px on its long side.
- A downscaled reusable product `ImageBitmap`.
- A bounded background asset cache.
- `requestAnimationFrame` render coalescing and `sceneRenderKey` redraw skipping.
- Existing export formats and size presets.

**Extend these systems. Do not replace them.**

---

## 3. User experience and information architecture

### 3.1 Scene workspace

Keep the existing Scene stage and background gallery. Add an **Effects** control to the existing Scene controls area.

Recommended hierarchy:

1. **Scenes** — existing scene gallery and category filters.
2. **Placement** — existing product position and scale.
3. **Shadow** — existing shadow controls; retain them.
4. **Effects** — new photography effects panel.
5. **Background** — existing fit and backdrop colour controls.
6. **Export** — existing format, size, and download controls.

Do not move or remove existing controls unless the current layout requires a small responsive adjustment.

### 3.2 Effects panel layout

Use a compact panel that fits the current design system.

**Panel header**
- Title: `Photography effects`
- Short helper text: `Refine lighting, tone and lens character`
- Master switch: `Effects on / off`
- `Reset` action, scoped to effects only.
- Optional `Before / After` press-and-hold or toggle control.

**Effect groups**
- `Looks` — one-click professional presets.
- `Lighting` — studio and ambient light treatments.
- `Tone` — exposure, contrast, colour and tonal controls.
- `Lens` — depth/finish effects.
- Existing `Shadow` controls remain in their existing location; do not duplicate them.

Use collapsible groups or compact category tabs if space is constrained. On mobile, use a vertically scrollable panel with touch-friendly controls and no horizontal overflow.

### 3.3 Effect selection interaction

Each effect row/card should show:

- Effect name.
- One short explanation.
- Toggle or selected state.
- Intensity slider when applicable.
- A numeric percentage/value where useful.
- Reset-to-default for that effect, where practical.

Rules:

- A preset is a starting point, not a permanent lock. Users can adjust individual controls after selecting it.
- Selecting a new look replaces the previous look preset rather than stacking multiple global presets.
- Individual effects can then be enabled/disabled or fine-tuned.
- Turning the master switch off temporarily bypasses all effects but preserves their values.
- `Reset effects` restores the default effect state only. It must not reset the scene, placement, shadow, background, output size, or format.
- Selecting another scene should preserve the user's effects settings unless the product team has an explicit reason to reset them. Prefer preserving them.
- Switching between Photo and Scene must not destroy the current cut-out or effect settings during the same editing session.

### 3.4 Visual direction

Use the existing SmartCutAI visual language and existing component styles.

- Clean, restrained, professional photo-editor UI.
- Neutral surfaces, clear labels, quiet dividers and consistent spacing.
- Small effect thumbnails or illustrative swatches are optional; do not add large stock-photo tiles.
- Use clear selected, enabled, disabled, hover, focus and loading states.
- Avoid decorative gradients, excessive badges, and oversized cards.
- Keep the preview stage visually dominant.
- Do not add external fonts, icon libraries, image services, or runtime dependencies for this feature.

---

## 4. Effect catalogue

Implement a focused first release. Do not attempt every possible Photoshop/Lightroom feature at once.

### 4.1 Professional looks (mutually exclusive presets)

These presets initialise effect values. They must not destructively alter source pixels.

| ID | UI label | Intended photographic character |
|---|---|---|
| `clean-studio` | Clean Studio | Neutral white balance, clean exposure, restrained contrast and saturation |
| `soft-editorial` | Soft Editorial | Gentle contrast, lifted shadows, subtle warmth and a soft highlight roll-off |
| `warm-golden` | Golden Hour | Warm highlights and slightly warm overall balance; avoid orange skin/product casts |
| `cinematic` | Cinematic | Cooler shadows, warmer highlights, moderate contrast; keep the effect restrained |
| `matte-film` | Matte Film | Lifted blacks, softer contrast, subtle saturation reduction and fine grain |
| `high-key` | High Key | Bright, clean, low-drama studio appearance with controlled highlights |
| `low-key` | Low Key | Darker tonal presentation with preserved product detail |
| `monochrome` | Black & White | Monochrome conversion with adjustable contrast |

Preset values should be centralised in a typed, testable preset catalogue. Do not scatter hard-coded slider values across DOM handlers.

### 4.2 Lighting

MVP lighting effects:

| ID | UI label | Behaviour |
|---|---|---|
| `soft-light` | Soft Studio Light | Subtle broad illumination on the subject; preserve detail and avoid flattening texture |
| `warm-light` | Warm Light | Adds restrained warm colour to highlights |
| `cool-light` | Cool Light | Adds restrained cool colour to highlights/shadows |
| `rim-light` | Rim Light | Adds a subtle edge highlight derived from the cut-out alpha boundary |

Important limitations:

- These are 2D compositing approximations, not physically based relighting.
- Do not claim to infer the true 3D lighting direction or geometry.
- The rim effect must be derived from the product alpha mask and clipped to a narrow boundary region. It must not create a thick glowing outline.
- Lighting overlays must not paint outside the product silhouette, except where a deliberately designed subtle rim treatment is explicitly constrained to the immediate edge.
- Default intensity should be conservative.

### 4.3 Tone and colour adjustments

Provide individual sliders:

| Control | Suggested range | Neutral/default |
|---|---:|---:|
| Exposure | -100 to +100 | 0 |
| Contrast | -100 to +100 | 0 |
| Highlights | -100 to +100 | 0 |
| Shadows | -100 to +100 | 0 |
| Temperature | -100 to +100 | 0 |
| Tint | -100 to +100 | 0 |
| Saturation | -100 to +100 | 0 |
| Vibrance | -100 to +100 | 0 |

The UI can display friendly units such as `-100 … 0 … +100`. Map these to stable internal values in one pure function.

Avoid clipping whites, crushing blacks, or shifting neutral product colours aggressively. A slider at zero must be a true no-op.

### 4.4 Lens and finishing effects

MVP:

| ID | UI label | Behaviour |
|---|---|---|
| `vignette` | Vignette | Subtle edge darkening, centred by default |
| `grain` | Film Grain | Fine, restrained grain with deterministic output |
| `bloom` | Bloom | Optional restrained highlight glow; only implement if it can be done without excessive memory or preview cost |

Defer until a later phase:

- Realistic optical bokeh / depth-of-field simulation.
- Chromatic aberration.
- Lens distortion.
- AI depth-map generation.
- Generative relighting.
- Skin retouching or face-specific processing.

**Do not implement fake depth blur by blurring the whole composite.** If background blur is offered later, blur only the background layer and preserve the subject edges. True depth-aware blur requires a depth map; do not pretend a simple blur is depth-aware.

---

## 5. Rendering and image-processing logic

### 5.1 Non-destructive layer model

The render must treat these as independent inputs:

1. Existing scene background.
2. Existing transparent foreground/product cut-out.
3. Existing generated ambient/contact shadow.
4. New background-only adjustments, if enabled.
5. New foreground-only photographic adjustments.
6. New global finishing effects.

The source product canvas and alpha mask are immutable inputs. Create temporary render surfaces/bitmaps for effects. Never write processed pixels back into `lastResultCanvas`.

### 5.2 Recommended render order

Keep the current scene geometry and shadow algorithms. Extend the pipeline in a deliberate order:

1. Clear output surface.
2. Paint backdrop colour when scene transparency is off.
3. Decode/prepare and draw the selected background using existing `cover` / `contain` geometry.
4. Apply background-only treatment, if any, without touching the foreground.
5. Draw existing ambient and contact shadows using the existing alpha-mask shadow logic.
6. Prepare a temporary foreground surface from the original transparent product.
7. Apply foreground tone/colour adjustments to the temporary surface while preserving alpha.
8. Apply optional subject lighting effects to the temporary surface, clipped to the alpha mask.
9. Draw the processed foreground in the existing product rectangle.
10. Apply global finishing effects only where their semantics require the entire composite (e.g. subtle vignette or grain).
11. Encode export using the existing format and size logic.

If the existing renderer architecture requires a different internal order, preserve the same visual separation and document the reason. Avoid changing the existing shadow geometry.

### 5.3 Pixel processing

Create pure processing functions that accept explicit inputs and return new pixel data or draw into a supplied surface.

Requirements:

- Preserve alpha exactly for ordinary colour/tone adjustments.
- Clamp channel values safely to valid ranges.
- Keep neutral values as no-ops.
- Avoid mutating the input `ImageData`.
- Use typed arrays and avoid unnecessary per-pixel allocations.
- Keep the transform deterministic.
- Do not process the full-resolution image on every slider pointer event.
- Use the existing preview-size product bitmap for interactive preview.
- Run full-resolution processing only when producing the final export.

Prefer a small, well-tested set of functions over a general-purpose image-processing framework.

Potential module boundaries (adapt to the existing repo conventions):

```text
src/features/scenes/
  effects/
    effect-types.ts       # typed state and IDs
    effect-presets.ts     # look preset definitions
    effect-state.ts       # pure reducers, clamping, reset, preset application
    tone.ts               # pure tone/colour transforms
    lighting.ts           # alpha-aware lighting and rim calculations
    finishing.ts          # vignette and deterministic grain
    effects.test.ts       # pure function tests
```

These are suggested boundaries, not a mandate to create every file. Keep the implementation cohesive and avoid tiny modules with no value.

### 5.4 Lighting implementation guidance

**Soft/warm/cool light**
- Use a subtle gradient or colour overlay on a temporary foreground surface.
- Clip the overlay to the foreground alpha.
- Preserve the original alpha.
- Use restrained opacity and blend behaviour.
- Do not introduce a fake directional shadow or modify the existing shadow controls.

**Rim light**
- Derive an edge band from the alpha mask.
- Use a bounded neighbourhood/edge operation at preview resolution.
- Keep the band narrow and intensity low.
- Do not generate a full opaque outline around semi-transparent hair/fur edges.
- Avoid bright halos caused by applying a glow to the entire alpha mask.

**Vignette**
- Apply to the final composite after the foreground/background have been combined.
- Use normalized coordinates so it behaves consistently at preview and export sizes.
- Keep the centre and strength explicit in state; centre defaults to 50% / 50%.
- Ensure intensity zero is a no-op.

**Film grain**
- Use deterministic pseudo-random noise seeded from stable render state or a fixed seed.
- Preview and export must not flicker or produce visibly unrelated grain patterns.
- Grain should be subtle and scale-aware.
- Do not use `Math.random()` without a deterministic seed.

### 5.5 Preview/export parity

The existing `drawScene` is shared by worker and main-thread fallback. Extend that shared path so the same effect configuration is used in both.

- Do not implement a separate preview-only effect algorithm.
- Preview may use lower-resolution source surfaces, but the algorithm and parameters must match export.
- Export must render at the selected existing `SCENE_SIZE_PRESETS` resolution.
- Worker and fallback must return visually equivalent results.
- Add a parity test where feasible; otherwise add a browser test that compares key pixel samples within a small tolerance.

---

## 6. State model and reducer requirements

Extend the existing `SceneEditorState` rather than creating an unrelated state store.

Suggested conceptual shape (adapt names/types to project conventions):

```ts
interface SceneEffectsState {
  enabled: boolean;
  activeLookId: string | null;
  tone: {
    exposure: number;
    contrast: number;
    highlights: number;
    shadows: number;
    temperature: number;
    tint: number;
    saturation: number;
    vibrance: number;
  };
  lighting: {
    softLight: number;
    warmLight: number;
    coolLight: number;
    rimLight: number;
  };
  finishing: {
    vignette: number;
    grain: number;
    bloom: number;
  };
}
```

Rules:

- Define one canonical default state.
- Validate/clamp every user-provided value in pure functions.
- Define pure actions/functions for: enable/disable all effects, set one value, apply look preset, reset one effect, reset all effects.
- Applying a look preset should set a complete known baseline for the effect values and set `activeLookId`.
- When a user manually changes a preset-controlled value, either clear `activeLookId` or label the preset as `Custom`. Do not keep showing a preset as active when the state no longer matches it.
- Master disable preserves settings.
- Reset effects must not touch other scene editor state.
- Unknown preset IDs must be ignored safely.
- Do not persist image pixels or user image data to localStorage. Persisting effect preferences is optional; if added, store only small versioned settings and handle invalid/stale values safely.

### Render key

Extend `sceneRenderKey` to include every effect value that can alter pixels, including:

- Master enabled state.
- Active look if it affects rendering.
- Every tone control.
- Every lighting control.
- Every finishing control.
- Any deterministic grain seed.

Do not include purely presentational UI state such as an open accordion. Identical visual state must produce an identical key. Changing an effect value must invalidate the preview; changing a UI-only panel state must not.

---

## 7. UI control behaviour

### Master switch
- Off: render the scene exactly as it does today, with no new effects.
- On: apply configured effects.
- Toggling off and on must preserve slider values.

### Preset selector
- Single selection.
- Clicking a preset applies its baseline immediately.
- Show a selected state and a `Custom` state after manual divergence.
- Applying a preset must not change scene, placement, shadow, backdrop, output format, or output size.

### Sliders
- Update the preview responsively.
- Coalesce render requests through the existing `requestAnimationFrame` scheduling.
- Do not start multiple concurrent full-resolution exports.
- Display the current value accessibly.
- Support keyboard adjustment.
- On mobile, controls must be easy to drag without interfering with scene/product drag gestures.

### Reset
- Reset one control to its neutral value.
- `Reset effects` resets all effect values and master switch to the documented default.
- Do not reuse the existing `resetAdjustments` if it resets placement/shadow too.

### Before / After
- Compare the current rendered scene against the same scene with effects bypassed.
- Do not compare against the original uploaded photo unless the existing product has a separate explicit compare feature for that purpose.
- Do not mutate the active effect state while comparison is held/toggled.
- Release/disable comparison returns to the edited preview.

### Error handling
- If an optional effect cannot be rendered, fail gracefully: preserve the last valid preview or fall back to effects-off rendering with a clear status message.
- Never silently export a partially rendered/corrupted frame.
- Always release temporary `ImageBitmap`, canvas and worker resources when no longer needed.

---

## 8. Performance, memory and mobile constraints

This is a browser-first product editor. Keep it lightweight.

- No new runtime dependencies unless a clear technical need is demonstrated and approved.
- No server-side processing or remote API.
- Use the existing worker/OffscreenCanvas architecture where supported.
- Preserve the main-thread fallback.
- Do not move large `ImageData` buffers between threads unnecessarily.
- Reuse scratch canvases/surfaces where safe.
- Avoid creating a new full-resolution canvas for every slider movement.
- Preview max side must remain at or below the existing 960 px limit unless profiling proves a safe reason to change it.
- Keep grain deterministic and cheap.
- Avoid multiple simultaneous copies of full-resolution RGBA images.
- Release temporary resources on scene close, product refresh, new inference result, and panel disposal.
- Test on a narrow mobile viewport and a lower-memory device profile.
- Ensure the UI remains responsive while sliders are dragged.

If the worker protocol changes, version/update both request and response handling and add tests for timeout, error, stale job and fallback behaviour.

---

## 9. Accessibility and responsive design

- Use semantic buttons, labels, fieldsets/group labels where appropriate.
- Every slider must have a visible label and accessible name.
- Provide keyboard support and visible focus.
- Do not rely on colour alone to communicate selected state.
- Use `aria-pressed`, `aria-expanded`, or native form semantics appropriately.
- Respect reduced-motion preferences.
- Keep controls usable at mobile widths; avoid clipped popovers and controls hidden below the viewport.
- Prevent pointer events on the effects panel from accidentally dragging the product on the stage.
- Preserve the app's existing focus/overlay conventions and Escape behaviour.

---

## 10. Testing plan

Add tests using the repository's current Vitest and browser-test conventions.

### Pure unit tests

**Effect state**
- Defaults are neutral and valid.
- Values are clamped.
- Unknown look IDs are rejected safely.
- Applying each look yields expected values.
- Manual edit marks the look custom/inactive.
- Master disable preserves values.
- Reset effects does not modify placement, shadow, scene ID, backdrop, size or format.
- Reset one effect changes only that effect.

**Tone transforms**
- Neutral transform returns identical pixels.
- Alpha is unchanged.
- Input pixel data is not mutated.
- Extreme values clamp safely.
- Exposure/contrast/temperature/saturation respond in the expected direction.
- Transparent pixels remain transparent.

**Lighting and finishing**
- Zero intensity is a no-op.
- Effects do not create pixels outside the allowed alpha region (except the explicitly bounded rim edge rule).
- Vignette centre is not darker than corners for a positive vignette.
- Grain is deterministic for a given seed.
- Same inputs produce same output.

**Render key**
- Every visual effect parameter changes the key.
- UI-only state does not change the key.
- Identical visual state creates identical keys.

### Scene compositor tests

- Existing rendering with effects disabled is unchanged.
- Background and product remain independent layers.
- Existing shadow behaviour remains unchanged when effects are neutral.
- Export uses the selected output dimensions.
- Transparent export keeps the product alpha and does not paint a background.
- JPEG export is flattened as it is today.
- Worker and fallback paths accept the new state.
- Stale worker responses do not replace a newer preview.

### Browser tests

Test the real Scene UI:

1. Run background removal or load the existing browser test fixture.
2. Open Scene.
3. Select a background.
4. Open Photography effects.
5. Apply `Clean Studio`.
6. Change exposure and temperature.
7. Toggle effects off and on; values remain.
8. Compare before/after.
9. Reset effects; scene placement and shadow remain unchanged.
10. Change scene; effects remain applied.
11. Export PNG and JPEG at a selected size.
12. Verify no new inference run occurs during any of the above.
13. Verify controls work at desktop and mobile viewport widths.
14. Verify browser console has no uncaught errors.

### Required repository verification

Run:

```bash
npm run lint
npm run typecheck
npm run test
npm run build
npm run test:browser
```

At minimum, `npm run verify` must pass. If browser tests require a running server or fixture, follow the repository's existing browser test instructions and report the exact command/results.

---

## 11. Implementation phases

### Phase 0 — Baseline and plan
- Read all files listed in section 2.
- Identify the exact Scene DOM containers and stylesheet entry points.
- Run current tests/build before editing.
- Record current Scene behaviour and baseline screenshot.
- Produce a concise implementation plan with files to change.
- Do not start by rewriting `scene-panel.ts`.

### Phase 1 — Effect state and pure logic
- Add typed effect state and canonical defaults.
- Add preset catalogue and pure state functions.
- Add tests for clamping, presets, reset and render-key changes.
- Keep the renderer unchanged in this phase.

### Phase 2 — Tone and finishing renderer
- Implement neutral-safe tone processing.
- Implement vignette and deterministic grain.
- Add these to the shared scene render pipeline.
- Preserve worker and fallback parity.
- Prove effects-off output matches the existing renderer.

### Phase 3 — Lighting
- Implement restrained soft/warm/cool subject lighting.
- Implement alpha-derived rim lighting only if edge quality is acceptable.
- Add alpha-boundary and pixel tests.
- Do not ship a halo-prone implementation merely to tick the feature box.

### Phase 4 — UI
- Add the Photography effects panel to the existing Scene controls.
- Wire it to pure state functions.
- Add looks, sliders, master switch, per-control reset and effects-only reset.
- Add before/after comparison.
- Match existing design and responsive behaviour.

### Phase 5 — Export and quality
- Confirm export uses the same effects and same effect values as preview.
- Confirm all existing export formats and size presets remain correct.
- Profile a large image and mobile viewport.
- Run all required tests and fix regressions.

### Phase 6 — Documentation
Update `docs/smart-scenes.md` with:
- New effects state and render flow.
- Effect catalogue and limitations.
- Preview/export parity.
- Performance and memory constraints.
- How to add a future effect safely.

---

## 12. Acceptance criteria

The task is complete only when all are true:

- [ ] Existing Scene backgrounds and categories still work.
- [ ] Existing product placement and drag interaction still work.
- [ ] Existing ambient/contact shadows still work.
- [ ] Effects panel is integrated into the current Scene editor.
- [ ] At least the eight professional looks in section 4.1 are available.
- [ ] Tone controls work and neutral values are true no-ops.
- [ ] MVP lighting and finishing effects work without damaging the cut-out alpha.
- [ ] Effects are non-destructive and reversible.
- [ ] Master disable preserves effect values.
- [ ] Effects reset does not reset scene/placement/shadow/export settings.
- [ ] Before/after compares the same scene with effects bypassed.
- [ ] Preview and export use the same rendering logic.
- [ ] Worker and main-thread fallback both work.
- [ ] No inference is re-run when selecting scenes or effects.
- [ ] No user image is uploaded and no remote image API is called.
- [ ] Export dimensions and formats remain correct.
- [ ] Mobile layout is usable without horizontal overflow.
- [ ] Unit, build and browser tests pass.
- [ ] `docs/smart-scenes.md` is updated.

---

## 13. Scope guardrails — do not do these

- Do not rewrite the background-removal pipeline.
- Do not change model files, model configuration, inference worker, or model runtime for this feature.
- Do not alter the alpha mask or source cut-out.
- Do not replace the existing Scene catalog or asset cache.
- Do not remove or regress existing scene packs, category filters, placement, shadow, fit, backdrop, export formats or output sizes.
- Do not add generative AI, remote APIs, account requirements, analytics events, or uploads.
- Do not add a dependency just to implement a simple pixel transform.
- Do not claim physically accurate relighting, depth-aware blur, or real lens simulation when using 2D approximations.
- Do not implement every deferred effect in the first release.
- Do not silently change the product's existing visual defaults.

---

## 14. OpenHands execution instructions

Work directly in the existing repository and follow this sequence:

1. Inspect the current branch, working tree and recent Scene-related changes. Do not overwrite user changes.
2. Read the files in section 2 and inspect existing tests/styles.
3. Run the baseline checks before editing.
4. Write a short plan and list the files that will change.
5. Implement in the phases above, keeping each phase testable.
6. Prefer small, focused changes. Do not replace a whole module when a targeted extension is sufficient.
7. Add tests with each pure function or renderer change.
8. Run `npm run verify` and `npm run test:browser`.
9. Inspect the final diff for unrelated changes, accidental asset additions, debug code and console errors.
10. Update `docs/smart-scenes.md`.

### Final report required from OpenHands

Return:

- Summary of what was implemented.
- Exact files added/changed.
- Effect list shipped versus deferred.
- Description of the state and render pipeline.
- Confirmation that source cut-out pixels/alpha are not mutated.
- Confirmation that no inference or network image processing is triggered by effects.
- Preview/export and worker/fallback parity results.
- Test commands run and pass/fail results.
- Known limitations and any follow-up work.
- Any acceptance criteria not met, explicitly marked as incomplete.

**Do not claim completion if a test was not run or an effect was only stubbed.**
