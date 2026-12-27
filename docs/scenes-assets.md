# Scene backgrounds

Static product environments used by the Smart Scenes tab. They are ordinary
image files: no model, no API and no GPU work is involved in using them.

## Layout

```
public/scenes/free/<scene-id>.webp        1600 × 1200, RGB, WebP (quality 86)
public/scenes/thumbnails/<scene-id>.webp   480 × 360, RGB, WebP (quality 80)
```

The file name is the catalog id, so `src/features/scenes/catalog.ts` resolves
both paths from the id alone:

```ts
background: `/scenes/free/${id}.webp`
thumbnail:  `/scenes/thumbnails/${id}.webp`
```

Fifteen scenes ship in the Free Pack: two `cosmetics`, three `electronics`,
three `fashion`, two `food`, one `events` and four `interiors` scene. The whole
set is under ~1.2 MB.

## Provenance

The studio backgrounds were derived from the owner-supplied
`SmartCutAI_ScenePack.zip` (a 4 × 4 contact sheet of 1024 × 1024 panels:
"12 Professional Backgrounds (WebP)"). Each panel was cropped, cleaned of the
contact-sheet label, extended to 1600 × 1200 with mirror/reflect fill so the
placement area stays clear, and encoded to WebP. They are static renders, not
AI generations, and are committed as source assets.

`free-food-premium` ("Premium Dark Restaurant") uses the last panel of the
sheet; `free-food-fresh` ("Fresh Minimal Studio") and `free-fashion-pedestal`
("Luxury Neutral Pedestal") use the repeated studio panels. No external stock
imagery was substituted.

## Event and interior scenes

The `events` and `interiors` backgrounds were rendered from the
owner-supplied `smartcut-premium-scene-concepts.zip` eight-panel visual direction
sheet (Ramadan nights, Eid celebration, national celebration, seasonal botanical,
Moroccan riad, professional studio, lifestyle home, luxury editorial). The Free
Pack keeps the seasonal botanical concept and the four interiors; the Ramadan,
Eid and national-celebration concepts were removed. Each
concept was extended from 512 × 683 to the 1600 × 1200 Free Pack frame with
mirror/feather fill and encoded to WebP, with matching 480 × 360 thumbnails.

They are ordinary Free Pack scenes: `FREE_SCENES` lists them, `sceneById`
resolves them, and every card is selectable. The former `PREMIUM_PACKS` /
`PREMIUM_SCENES` collections and their locked cards were removed; there is no
gated scene tier.

## Adding a scene

1. Drop `<scene-id>.webp` into `free/` and a 4:3 thumbnail into `thumbnails/`.
2. Append an entry to `FREE_SCENES` in `src/features/scenes/catalog.ts` with a
   placement and a shadow default.
3. Run `npm test` — `catalog.test.ts` pins the Free Pack to fifteen scenes and
   checks that every id has both files under the expected paths.

A missing file is handled at runtime: the card is marked "Unavailable" and the
preview asks for another scene instead of drawing a blank surface.
