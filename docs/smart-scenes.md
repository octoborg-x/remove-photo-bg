# Smart Scenes

Smart Scenes places an existing transparent cut-out onto a static, professionally
designed background. It is deliberately **not** generative: no inference, no
external API, no GPU work. Compositing is Canvas 2D in the browser, so the
feature works offline once the page and the scene files are cached.

## Where it lives

| Concern | Module |
| --- | --- |
| Typed scene metadata, packs, categories | `src/features/scenes/catalog.ts` |
| Product placement, background fit, shadow plan | `src/features/scenes/placement.ts` |
| Alpha-mask shadows (ambient + contact) | `src/features/scenes/shadow.ts` |
| One frame: background → shadow → product → finish | `src/features/scenes/scene-render.ts` |
| Off-thread entry point | `src/features/scenes/scene-compositor-worker.ts` |
| Worker client with main-thread fallback | `src/features/scenes/compositor.ts` |
| Background decode + bounded cache | `src/features/scenes/assets.ts` |
| Editor state, formats, file names | `src/features/scenes/scene-editor.ts` |
| Encoding + download | `src/features/scenes/scene-export.ts` |
| Panel (DOM) | `src/features/scenes/scene-panel.ts` |
| Effect state, presets, clamping | `src/features/scenes/effects/effect-{types,presets,state}.ts` |
| Tone, lighting and finishing transforms | `src/features/scenes/effects/{tone,lighting,finishing}.ts` |

The tab itself is `#tabScene` / `#panelScene`; `src/main.ts` creates the panel
with `getProduct: () => lastResultCanvas`, so the compositor consumes exactly the
canvas the background remover produced. Nothing in `features/scenes` imports the
segmentation code, which is why any model's cut-out works.

## Data flow

```
background removal ──► lastResultCanvas ──┐
                                          ├─► composeScene(canvas, request)
scene catalog ──► background WebP ────────┘        │
  (id → /scenes/free/<id>.webp)                   ├─ worker (module, OffscreenCanvas)
                                                  └─ main-thread fallback
                                                       │
                                       preview <canvas>  |  encoded download
```

`composeScene` never mutates the product: it draws it with `source-over`, so the
source alpha is preserved and the same canvas can be reused for every scene.

## Scene schema

```ts
interface Scene {
  id: string;                 // also the asset file name
  name: string;
  category: 'cosmetics' | 'electronics' | 'fashion' | 'food';
  pack: ScenePackId;          // 'free' | 'luxury' | 'seasonal' | …
  thumbnail: string;          // 4:3 card image
  background: string;         // full-resolution scene
  placement: { x; y; maxWidth; maxHeight };  // fractions of the frame
  shadow: { enabled; blur; offsetX; offsetY; opacity };
}
```

Positioning lives entirely in the catalog. The panel only renders metadata, so a
new pack needs no editor changes.

## Rendering

1. **Background** — `cover` fills the frame and crops; `contain` shows the whole
   image and paints the chosen backdrop colour behind it.
2. **Shadows** — two layers derived from the product's alpha mask:
   - ambient: wide blur, low opacity, cast along `angle` at `distance`;
   - contact: tight blur, higher opacity, squashed to the product's base.
   The mask is downscaled to at most 384 px before blurring, so a 4000 px photo
   costs the same as a small one. Both layers are anchored to the opaque
   silhouette's own bottom edge (not the product rectangle), so transparent
   padding cannot open a gap between the product and its shadow. `base` flattens
   the ambient layer onto that edge. Shadows are drawn before the product and
   never touch the source asset.
3. **Product** — aspect-preserving box inside the scene's `maxWidth`/`maxHeight`,
   multiplied by the user's scale, moved by the position sliders, clamped inside
   the frame.
4. **Photography effects** — optional, applied on a temporary surface and then
   composited; see below.
5. **Export** — the same `drawScene` runs at the chosen preset resolution
   (1080 × 1080, 1080 × 1350, 1080 × 1920, 1920 × 1080, 1600 × 1200, 2048 ×
   2048), then encodes PNG / JPEG / WebP. PNG with transparency is a separate,
   explicit option; JPEG is flattened onto the backdrop.

## Photography effects

The `Effects` control in the Scene tools opens a compact menu with a master
switch, eight look presets, subject lighting, tone/colour sliders, vignette and
film grain. Everything is non-destructive: the cut-out canvas and its alpha are
read-only, and effects are recomputed on every frame from the stored values.

### State

`SceneEditorState.effects` is a `SceneEffectsState` (see
`effects/effect-types.ts`):

```ts
interface SceneEffectsState {
  enabled: boolean;               // master switch; off bypasses all effects
  activeLookId: string | null;    // preset label, or null for a custom edit
  tone: { exposure; contrast; highlights; shadows;
          temperature; tint; saturation; vibrance };   // -100…100, 0 = no-op
  lighting: { softLight; warmLight; coolLight; rimLight }; // 0…100
  finishing: { vignette; grain; vignetteCenterX; vignetteCenterY };
}
```

All defaults are neutral (`enabled: true`, every value 0), so a fresh scene
renders exactly as it did before the feature existed. Every user value is
clamped in `effects/effect-state.ts`; unknown look ids are dropped, and a manual
slider edit clears `activeLookId` so the UI shows `Custom` instead of a preset
the values no longer match.

Pure actions live in `effects/effect-state.ts` and are re-exported as scene
editor wrappers (`applyEffectsLook`, `updateEffectsTone`, `resetSceneEffect`,
`resetSceneEffects`, …). `resetSceneEffects` touches only `effects`: scene,
placement, shadow, backdrop, output size and format are untouched. Selecting a
different scene keeps the current effects.

### Looks

| id | Label |
| --- | --- |
| `clean-studio` | Clean Studio |
| `soft-editorial` | Soft Editorial |
| `warm-golden` | Golden Hour |
| `cinematic` | Cinematic |
| `matte-film` | Matte Film |
| `high-key` | High Key |
| `low-key` | Low Key |
| `monochrome` | Black & White |

A preset writes a complete baseline for tone, lighting and finishing. Presets
never stack: applying another look replaces the previous values.

### Render flow

`drawScene` stays the single shared renderer for the worker and the main-thread
fallback:

1. Clear; paint the backdrop colour when the scene is not transparent.
2. Draw the background with the existing `cover` / `contain` geometry.
3. Draw the existing ambient and contact shadows from the product alpha.
4. Draw the product. When tone or lighting is non-neutral, the product is first
   drawn into a temporary surface at the product rect, its RGBA is processed
   (`applyTone` → `applyLighting`), and the processed surface is composited.
5. Apply global finishing (`applyVignette` → `applyGrain`) to the finished frame.
6. Encode with the existing format/size logic.

The temporary surface is the only thing that changes: `lastResultCanvas` is
never written to, alpha is copied through every transform, and transparent
pixels are left byte-for-byte alone. Neutral or disabled effects take the
fast path and draw the product directly, which is why effects-off output is
pixel-identical to the pre-effects renderer.

### Effect limitations

- Lighting is 2D compositing, not physically based relighting. Soft light is a
  broad radial lift; warm/cool light weight highlights and shadows
  respectively. The rim light is derived from the alpha boundary
  (`alpha − blurred alpha`, radius scaled with the surface) and is clipped to
  the subject, so it never paints outside the silhouette or draws a full outline.
- The vignette is normalised by frame size, so preview and export agree. Grain
  is deterministic (fixed seed, cell size scaled with the long side) and
  multiplied by alpha, so it never creates pixels on transparency.
- Bloom, depth-aware blur, chromatic aberration, lens distortion, depth maps and
  generative relighting are intentionally deferred. A plain blur is never
  presented as depth-aware.

### Preview/export parity

`drawScene` receives the same `SceneEffectsState` in both paths. Preview renders
at ≤ 960 px on the long side with the downscaled product bitmap; export renders
the same algorithm at the chosen `SCENE_SIZE_PRESETS` resolution. The worker
request carries `effects` as plain data, so structured cloning needs no special
handling. `sceneRenderKey` includes every value that can change a pixel
(`effectsRenderKey`) but not `activeLookId`, so identical visual state skips the
redraw.

### Adding a future effect

1. Add the value to `effect-types.ts` (with a neutral default) and to the
   relevant preset values if it should be part of looks.
2. Clamp it in `effect-state.ts` and add it to `effectsRenderKey`.
3. Implement a pure transform (new file or an existing one) that takes RGBA and
   returns a new buffer, preserving alpha.
4. Call it from `scene-render.ts` in the documented order, then add unit tests
   for the neutral no-op, alpha preservation and the expected direction.
5. Add the slider to `scene-panel.ts` (`TONE_SLIDERS`, `LIGHTING_SLIDERS` or
   `FINISHING_SLIDERS`) and cover it in the browser suite.

## Performance notes

- Thumbnails are `loading="lazy"` `<img>` tags; only the visible cards fetch.
- Full backgrounds are decoded on demand and held in a 4-entry LRU
  (`SceneAssetCache`), so revisiting a scene does not re-download it while the
  twelve 1600 px images never all sit in memory.
- The preview renders at most 960 px on the long side and reuses one
  downscaled `ImageBitmap` of the cut-out per result.
- Rendering is coalesced into one `requestAnimationFrame`, and identical
  `sceneRenderKey`s skip the redraw entirely (dragging a slider that returns to
  the same value does no work).
- Effects process only the product rect (tone/lighting) and the finished frame
  (vignette/grain). Neutral or disabled effects skip both passes, so the
  interactive cost is zero until a slider moves. Full-resolution processing runs
  only for the export.
- The worker path avoids blocking the UI; if module workers or `OffscreenCanvas`
  are unavailable, the same code runs on the main thread.

## Premium packs

`PREMIUM_PACKS` lists five collections (Luxury, Seasonal, Moroccan,
Professional Studio, Lifestyle) with `PRO`/`SOON` badges and one-line copy. They
are rendered as disabled cards with a lock icon and a gradient placeholder, so
clicking them cannot change the editor.

`PREMIUM_SCENES` holds eight concept backgrounds for the same collections,
including Ramadan, Eid and national-celebration artwork grouped under Seasonal.
The individual WebPs live in `public/scenes/premium/` with thumbnails in
`public/scenes/thumbnails/premium-*.webp`. Every entry has
`status: 'coming-soon'`, is kept out of `FREE_SCENES`, and is not wired into
selection. The landing page does not show them; they remain a locked Studio
preview. Nothing is purchasable and there is no checkout flow; the collections
stay Coming Soon until production artwork, placement tuning, entitlement checks
and exports are complete.
