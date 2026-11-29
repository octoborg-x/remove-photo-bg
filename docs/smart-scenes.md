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
| One frame: background → shadow → product | `src/features/scenes/scene-render.ts` |
| Off-thread entry point | `src/features/scenes/scene-compositor-worker.ts` |
| Worker client with main-thread fallback | `src/features/scenes/compositor.ts` |
| Background decode + bounded cache | `src/features/scenes/assets.ts` |
| Editor state, formats, file names | `src/features/scenes/scene-editor.ts` |
| Encoding + download | `src/features/scenes/scene-export.ts` |
| Panel (DOM) | `src/features/scenes/scene-panel.ts` |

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
   - ambient: wide blur, low opacity, offset down and out;
   - contact: tight blur, higher opacity, squashed to the product's base.
   The mask is downscaled to at most 384 px before blurring, so a 4000 px photo
   costs the same as a small one. Shadows are drawn before the product and never
   touch the source asset.
3. **Product** — aspect-preserving box inside the scene's `maxWidth`/`maxHeight`,
   multiplied by the user's scale, moved by the position sliders, clamped inside
   the frame.
4. **Export** — the same `drawScene` runs at the chosen preset resolution
   (1080 × 1080, 1080 × 1350, 1080 × 1920, 1920 × 1080, 1600 × 1200, 2048 ×
   2048), then encodes PNG / JPEG / WebP. PNG with transparency is a separate,
   explicit option; JPEG is flattened onto the backdrop.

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
- The worker path avoids blocking the UI; if module workers or `OffscreenCanvas`
  are unavailable, the same code runs on the main thread.

## Premium packs

`PREMIUM_PACKS` lists five collections (Luxury, Seasonal, Moroccan,
Professional Studio, Lifestyle) with `PRO`/`SOON` badges and one-line copy. They
are rendered as disabled cards with a lock icon and a gradient placeholder — no
premium assets are shipped, nothing is purchasable, and clicking them cannot
change the editor.
