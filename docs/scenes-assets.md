# Scene backgrounds

Static product environments used by the Smart Scenes tab. They are ordinary
image files: no model, no API and no GPU work is involved in using them.

## Layout

```
public/scenes/free/<scene-id>.webp        1600 × 1200, RGB, WebP (quality 86)
public/scenes/thumbnails/<scene-id>.webp   480 × 360, RGB, WebP (quality 80)
public/scenes/premium/<name>.webp           512 × 683, RGB, WebP concept
public/scenes/thumbnails/premium-<name>.webp 360 × 480, RGB, WebP concept
```

The file name is the catalog id, so `src/features/scenes/catalog.ts` resolves
both paths from the id alone:

```ts
background: `/scenes/free/${id}.webp`
thumbnail:  `/scenes/thumbnails/${id}.webp`
```

Twelve scenes ship in the Free Pack (three per category: cosmetics,
electronics, fashion, food). The whole set is ~440 KB.

## Provenance

The twelve backgrounds were derived from the owner-supplied
`SmartCutAI_ScenePack.zip` (a 4 × 4 contact sheet of 1024 × 1024 panels:
"12 Professional Backgrounds (WebP)"). Each panel was cropped, cleaned of the
contact-sheet label, extended to 1600 × 1200 with mirror/reflect fill so the
placement area stays clear, and encoded to WebP. They are static renders, not
AI generations, and are committed as source assets.

`free-food-premium` ("Premium Dark Restaurant") uses the last panel of the
sheet; `free-food-fresh` ("Fresh Minimal Studio") and `free-fashion-pedestal`
("Luxury Neutral Pedestal") use the repeated studio panels. No external stock
imagery was substituted.

## Premium concept artwork

The eight files in `public/scenes/premium/` were cropped from the owner-supplied
`smartcut-premium-scene-concepts.zip` eight-panel visual direction sheet. They
are AI-generated early concepts, not final production artwork, and are 512 × 683
rather than the 1600 × 1200 used by the Free Pack. Matching 360 × 480 thumbnails
are `public/scenes/thumbnails/premium-*.webp`.

`PREMIUM_SCENES` in the catalog records the metadata with
`status: 'coming-soon'`. These scenes are not in `FREE_SCENES`, cannot be
selected in the editor, and are shown only as a landing-page preview. Keep the
collections Coming Soon until each scene is re-rendered at production
resolution, placement is tuned, provenance/licence review is recorded, and the
VIP entitlement and export path is tested. See `public/scenes/premium/README.md`.

## Adding a scene

1. Drop `<scene-id>.webp` into `free/` and a 4:3 thumbnail into `thumbnails/`.
2. Append an entry to `FREE_SCENES` in `src/features/scenes/catalog.ts` with a
   placement and a shadow default.
3. Run `npm test` — `catalog.test.ts` pins the Free Pack to twelve scenes and
   checks that every id has both files under the expected paths.

A missing file is handled at runtime: the card is marked "Unavailable" and the
preview asks for another scene instead of drawing a blank surface.
