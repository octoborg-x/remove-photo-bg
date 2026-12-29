# SmartCutAI — Complete Brand Icon System Brief

> A copy-ready design, production and metadata brief for rebuilding every SmartCutAI icon and brand asset.
>
> Version 1.0.0 · Prepared for the SmartCutAI product-photo editor.

---

## About this brief

This document combines the full icon audit, the complete icon inventory, the brand direction, the production rules and the accessibility/metadata contract into one file.

Use it as:

- a brief for a human icon designer;
- a system prompt for a vector-capable AI design assistant;
- an acceptance checklist for reviewing the delivered icon family.

The product already defines every icon slot, size, state and accessibility label. The job is to replace the visual language, not the product structure. Do not rename DOM IDs, remove controls, or change behaviour.

---

## Audit snapshot

The current app contains:

- **96 inline SVG instances** across the landing page, Studio and dynamic templates.
- **Roughly 50 unique glyphs** after duplicate shapes are grouped.
- A dominant **24×24 viewBox** with `fill="none"`, `stroke="currentColor"`, round caps and joins.
- Mixed stroke widths: **1.3, 1.7, 1.75, 1.8 and 2.0**.
- Rendered sizes mostly **14–18px**, with some 24px feature icons and 16px utility glyphs.
- A brand gradient of **cyan `#50D0E0` → blue `#5090F0` → purple `#A070F0`**.
- PNG-only brand assets and no SVG masters.
- No `favicon.ico`, Apple touch icon or PWA icon set.
- No explicit `eye-off` or `stop` icon; both states are currently implied by CSS or button text.
- Several icon-like controls still use text glyphs: `×`, `✓`, `♛`, `↔`, `−`, `+`.

The new system should fix those inconsistencies without changing the interface structure.

---

## Contents

1. [Your role](#0-your-role)
2. [Product and brand context](#1-product-and-brand-context)
3. [Deliverables](#2-deliverables)
4. [Global icon rules](#3-global-icon-rules)
5. [Complete icon inventory](#4-complete-icon-inventory)
6. [Format and metadata requirements](#5-format-and-metadata-requirements)
7. [Accessibility metadata](#55-accessibility-metadata)
8. [Brand-asset metadata](#56-brand-asset-metadata)
9. [Design tokens](#57-design-tokens-for-the-icon-family)
10. [Current-asset migration](#58-current-asset-migration)
11. [Quality checklist](#6-quality-checklist)
12. [Delivery order](#7-delivery-order)
13. [Per-icon generation template](#8-per-icon-generation-template)
14. [Tooling notes](#9-tooling-notes)
15. [Final acceptance](#10-final-acceptance)

---

## 0. Your role

You are a senior brand identity designer and SVG systems engineer. Redesign the complete icon set for **SmartCutAI**, a browser-first product-photo background remover and editor. Produce original, production-ready vector icons that feel like one coherent brand family — not a collection of unrelated stock icons.

The existing app already defines every icon slot, size, state and accessibility label. Your job is to replace the visual language, not the product structure. Do not rename DOM IDs, remove controls, or change behaviour.

---

## 1. Product and brand context

**Product name:** SmartCutAI  
**Category:** In-browser AI background removal and product-photo editor for marketplace sellers, small shops and creators.  
**Promise:** “Make every product photo ready to sell.”  
**Key qualities:** private, fast, precise, calm, professional, slightly premium.  
**Not:** playful, cartoonish, neon cyberpunk, generic “AI robot”, or stock SaaS.

**Brand colours**

- Cyan: `#50D0E0`
- Blue: `#5090F0`
- Purple: `#A070F0`
- Brand gradient: cyan left → blue centre → purple right
- Primary dark: `#0F172A`
- Surface: white / near-white
- Primary action blue: `#2563EB`

**Brand mark**

The current mark is a circular aperture/ring with a diagonal cut, rendered in the cyan→blue→purple gradient. It suggests a cut-out, a lens/aperture and a precise edit. Keep that idea. The mark may use the gradient; small UI icons must not.

**Wordmark**

`SmartCutAI` — capital S, capital C, capital AI, no space. Do not redraw it inside UI icons. Use it only in the lockups.

---

## 2. Deliverables

Produce:

1. **One SVG master per icon** (24×24 viewBox unless noted).
2. **Optical 16px variants** for icons that must read in dense UI.
3. **PNG exports** at 16, 20, 24, 32, 48, 64, 128, 256, 512 and 1024px where relevant.
4. **Favicon set:** SVG + multi-size ICO (16/32/48).
5. **Apple touch icon:** 180×180 PNG, opaque.
6. **PWA icons:** 192×192 and 512×512 PNG, plus a 512×512 maskable icon with an 80% safe zone.
7. **Open Graph / social card:** 1200×630 PNG, sRGB, opaque, under 300 KB.
8. **Brand lockups:** horizontal, vertical, wordmark-only, mark-only, light and dark versions, as SVG masters plus PNG fallbacks.
9. **`icon-manifest.json`** describing every icon and asset.
10. **Contact sheet** showing every icon at 16/24/32/48px on light and dark backgrounds.
11. **Migration map** from the current icon name/context to the new file name.
12. **Editable source file** (Figma, Illustrator or equivalent) and final SVG/PNG exports.

---

## 3. Global icon rules

### 3.1 Grid and geometry

- Master grid: **24×24**.
- Live area: **20×20**, with **2px padding** on all sides.
- Align key points to the **0.5px** grid; prefer 45° and 90° geometry.
- Corner radii: 2–3px on the 24px grid.
- No detail outside the 20×20 live area.
- One idea per icon. If it needs a caption to be understood, simplify it.

### 3.2 Stroke

- Outline icons: `fill="none"`, `stroke="currentColor"`.
- Standard stroke at 24px: **1.75px**.
- 16px optical variant: **1.5px** on a 16×16 grid, or a redrawn simplified 24px master.
- 32px and larger: **2px** maximum.
- `stroke-linecap="round"` and `stroke-linejoin="round"` everywhere.
- Do not use hairline 1.0–1.3px strokes; the current set mixes 1.3, 1.7, 1.75, 1.8 and 2.0 and looks inconsistent.
- No square caps, no sharp mitred joins.

### 3.3 Fill

- Default: outline.
- Filled icons are allowed only for:
  - Play triangle
  - Stop square
  - Crown
  - Kebab dots
  - Checkbox tick
- Do not mix fill and stroke inside one icon unless the filled part is a deliberate accent (for example, a filled dot on an outline chip).

### 3.4 Colour

- UI icons: `currentColor` only. No hardcoded hex, no gradients, no CSS variables inside the SVG.
- Active/selected: inherit the tab accent or primary blue from CSS.
- Disabled: geometry unchanged; CSS reduces opacity.
- Alert/warning: geometry unchanged; CSS applies amber/red.
- Brand mark, favicon and app icon are the only assets allowed to use the brand gradient.
- Test every icon on white `#FFFFFF`, near-white `#F8FAFC`, and dark `#0F172A`.

### 3.5 Sizes and optical correction

- Dense studio chrome: 15–18px rendered.
- Standard buttons: 16px.
- Feature cards and empty states: 20–24px.
- Hero/support illustrations: 24–32px.
- Provide separate 16px optical masters where a 24px icon becomes muddy.
- Minimum visible stroke at 16px: 1.5px.
- Do not rely on scaling a 24px icon down to 12px.

### 3.6 State and accessibility

- Provide geometry for: default, selected/pressed, disabled, alert.
- Provide explicit pairs where state matters:
  - `eye` / `eye-off`
  - `play` / `stop`
  - `plus` / `minus`
  - `chevron-left` / `chevron-right`
- Do not encode state with colour alone.
- Decorative icons inside labelled buttons: `aria-hidden="true"`.
- Standalone icons: `role="img"` plus `<title>` and `<desc>`.
- Every icon button must keep its existing `aria-label`.
- Contrast: at least 3:1 for graphical objects; 4.5:1 for icon-plus-text.
- Test focus rings externally; do not draw focus rings into the icon.

### 3.7 Directionality

- Mirror directional icons in RTL: arrows, chevrons, undo/redo, exit, compare split.
- Do not mirror: photo, camera, crop, text, shadow, effects, chip, crown, eye.
- Do not mirror the letters `T`, `AI` or the wordmark.

### 3.8 Brand personality

- Precision-tool feel: aperture, crop marks, alignment, clean geometry.
- Rounded, friendly terminals, but not toy-like.
- Avoid literal robot brains, humanoid AI, circuit-board clutter, glowing neon, 3D bevels, drop shadows and skeuomorphism.
- The Automation tab is the only place where a chip/circuit metaphor is appropriate.
- Use sparkles sparingly; they mean “AI enhance/cleanup”, not decoration.

---

## 4. Complete icon inventory

The list below is the full current set. Keep every item. If one master serves several contexts, deliver one icon and list the aliases rather than redrawing it.

### 4.1 Brand and app identity

1. **Brand mark** — circular aperture/ring with a diagonal cut; cyan→blue→purple gradient. Used in the header, footer, studio top bar and app icon. Must remain recognisable at 16px. Provide a simplified 16px favicon variant.
2. **Horizontal lockup** — mark + `SmartCutAI`; header desktop. Light and dark versions.
3. **Vertical lockup** — mark above `SmartCutAI`; footer. Light and dark versions.
4. **Wordmark only** — `SmartCutAI`; contexts where the mark is already present.
5. **Favicon / app icon** — currently a blue rounded square with a checkerboard cut-out and the aria-label “Remove Photo BG”. Replace with a simplified brand mark. Provide SVG, 16/32/48 ICO, 180 Apple touch, 192/512 PWA and 512 maskable.
6. **Open Graph / social card** — 1200×630, light background, lockup, headline “Make every product photo ready to sell”, optional product cut-out visual. This is a brand asset, not a UI icon.

### 4.2 Studio tabs and primary actions

7. **Photo tab icon** — framed picture with a small sun/mountain, a diagonal magic wand and two sparkles. Purpose: the Photo editor and background removal. This is a composite icon; do not reuse the plain photo icon for the tab.
8. **Library tab icon** — folder. Purpose: saved photos and batch queue.
9. **Automation tab icon** — gear/sun + AI chip with pins and the letters “AI”. Purpose: batch automation. The same icon is reused by the Library’s “Send selected to Automation” action, so it must read at small size.
10. **VIP crown badge** — small filled five-point crown. Purpose: VIP model packs and the Automation tab’s VIP marker. Must read at 11–12px.
11. **Play / Process** — filled triangle. Purpose: process the current photo, run a sample, start an Automation batch. Used in the tab strip and Automation header.
12. **Stop** — filled square. Purpose: stop a running Automation batch. Currently the button only changes text; add a real stop icon.
13. **Photo options kebab** — three vertical filled dots. Purpose: Photo tab menu.
14. **Library options kebab** — same three-dot symbol. Purpose: Library menu.
15. **New image** — plus. Purpose: open a new photo in the Photo tab.
16. **Download** — tray with a down arrow. Purpose: download the current result, export selected Library items as ZIP, and the Export accordion.
17. **Editor mode** — rectangle with a vertical divider. Purpose: show/hide the Photo editing chrome. Can share geometry with the sidebar toggle.
18. **Rulers** — rectangle with tick marks. Purpose: toggle the photo rulers.
19. **Engine settings** — three vertical slider tracks with knobs. Purpose: open the engine-controls sidebar.
20. **Sidebar toggle** — rectangle with a vertical divider. Purpose: show/hide the settings or photo-tools sidebar. If you want distinct meanings, use `panel-left` for the engine sidebar and `panel-right` for the photo tools.
21. **Console** — terminal prompt chevron plus a baseline. Purpose: show/hide the console. Reused as the console header icon. Must read at 18px.
22. **Local session / profile** — head-and-shoulders avatar. Purpose: open the local session menu.
23. **Exit studio** — door/arrow pointing out. Purpose: close the studio and return to the landing page.
24. **Privacy shield-check** — shield with a tick. Purpose: zero-upload privacy statement. Used in the console header and the on-device section.
25. **Report problem** — warning triangle with an exclamation. Purpose: open the quality-problem report dialog.
26. **Console close** — X. Purpose: hide the console.

### 4.3 Landing page, navigation and global UI

27. **Search** — magnifier. Purpose: open the command palette and filter the Library by name. Reused in the header and Library toolbar.
28. **Photo / image** — framed picture with sun and mountain. Purpose: “Open Studio”, the drop zone, the photo-to-cut-out flow, the support “photo” slide and the Scene section. This is the plain base icon; the Photo tab adds the wand and sparkles.
29. **Arrow right** — horizontal line with a right chevron. Purpose: primary CTAs, “Open Studio”, “Run in Studio”, “Run sample”.
30. **Hamburger menu** — three horizontal lines. Purpose: open the mobile site menu.
31. **Close / dismiss** — X. Purpose: close the site menu, console, sidebar, text tool, image editor, retouch cancel, and similar dismiss actions.
32. **Chevron left / right** — thin chevrons. Purpose: previous/next in the support carousel.
33. **Sun** — light theme. Purpose: Appearance → Light.
34. **Moon** — dark theme. Purpose: Appearance → Dark.
35. **Monitor** — system theme. Purpose: Appearance → System default. Also usable for “browser”.
36. **Check** — single tick. Purpose: Save, selected state, checkbox. Used in retouch Save, scene selection and native checkboxes.
37. **Sparkles** — two or three four-point stars. Purpose: automatic contour cleanup, “AI enhance” and the support “magic” slide. Keep distinct from the effects sunburst and the dirty asterisk.
38. **Bolt** — lightning. Purpose: speed/performance support slide.
39. **Upload** — tray with an up arrow. Purpose: upload a photo and upload a custom Scene background.
40. **Download / export** — tray with a down arrow. Purpose: download, ZIP export, Export accordion, support “export” slide.
41. **Browser monitor** — desktop monitor. Purpose: browser-only compute mode and the “runs in your browser” support slide.
42. **Server rack** — two stacked server units. Purpose: disabled server-side compute mode. Must look clearly unavailable when disabled.
43. **Chip / AI model** — square chip with pins. Purpose: AI model, on-device inference, browser processing. Do not use it for general settings.
44. **Grid with plus** — four tiles with a plus. Purpose: add images to the Library or an empty queue.
45. **Trash** — bin with lid. Purpose: delete selected Library items and delete a text layer.
46. **Layers** — three stacked planes/diamonds. Purpose: open the Photo layers accordion.
47. **Chevron down** — accordion indicator. Purpose: expand/collapse Layers, Scene, Shadow, Effects and Export.
48. **Eye / eye-off** — open eye, and eye with a slash. Purpose: show/hide a layer. The current code draws one eye and adds a CSS slash when disabled; deliver an explicit eye-off master.
49. **Pencil / edit** — pencil. Purpose: edit the text layer, edit the scene layer, and open a Library card in Photo.
50. **Undo** — curved arrow left. Purpose: Photo history and retouch history.
51. **Redo** — curved arrow right. Purpose: Photo history and retouch history.
52. **Crop** — overlapping crop marks. Purpose: crop the cut-out.
53. **Resize** — diagonal corner arrows. Purpose: resize the cut-out.
54. **Text** — capital T with serif-like crossbar. Purpose: open the text tool. Keep the letterform simple and legible at 16px.
55. **Compare split** — rectangle split vertically with left/right arrows. Purpose: compare the edited result with the original photo.
56. **Retouch wand** — diagonal magic wand. Purpose: open the retouch brush. Distinct from sparkles and the Photo tab composite.
57. **Brush settings** — horizontal sliders with knobs. Purpose: open brush size/hardness settings. Distinct from the vertical engine-settings sliders.
58. **Hand / pan** — open hand. Purpose: hint that the original photo can be dragged in compare mode.
59. **Plus** — simple plus. Purpose: add a text layer or a new item.
60. **Align left / centre / right** — three horizontal lines of different lengths. Purpose: text alignment. Keep the three variants visually related.
61. **Sync** — two curved arrows forming a loop. Purpose: Automation Model/Editor “Sync” switches. Distinct from reset/reload.
62. **Dirty / unsaved asterisk** — eight straight spokes. Purpose: Automation preview has changes not yet visualised. This is not a sparkle and not a sun; keep it sharp and technical.
63. **Shadow** — circle above a horizon line. Purpose: Shadow accordion and shadow layer row.
64. **Photography effects** — radial sunburst around a circle. Purpose: Photography Effects accordion and layer row. Distinct from sparkles and the dirty asterisk.
65. **Scene** — plain framed picture. Purpose: Scene accordion and scene layer row. Distinct from the Photo tab icon.
66. **Reset / reload** — single circular arrow. Purpose: reload scene images, reset engine options, reset individual sliders, re-process. If you need two meanings, use `rotate-ccw` for reset and `refresh` for reload.
67. **Crown** — filled five-point crown. Purpose: VIP badge and VIP model packs. Also replace the current text glyph `♛` in the model summary with this icon, or keep `♛` only as a typographic fallback.
68. **Remove / dismiss small** — X or minus. Purpose: remove an item from the Automation queue or a Library card. Distinct from the large close icon only by size, not by metaphor.
69. **Checkbox tick** — tick. Purpose: select-all and selected cards. Currently a CSS `✓`; use the same check geometry as the Save icon.
70. **Compare grip / horizontal drag** — horizontal double arrow. Purpose: drag the compare split and cycle zoom. Currently a text `↔`; replace with a proper icon or a deliberate typographic glyph.
71. **Zoom out / in** — minus and plus. Purpose: compare zoom buttons. Currently text `−` and `+`; either make them icons or document them as typography.

### 4.4 Photo workspace tools

72. **Retouch restore** — circle with a plus. Purpose: restore pixels with the brush.
73. **Retouch erase** — eraser. Purpose: erase pixels with the brush.
74. **Auto cleanup** — sparkle/star. Purpose: automatic colour-contour cleanup.
75. **Retouch cancel** — X. Purpose: discard the retouch session.
76. **Retouch save** — tick. Purpose: commit the retouch session.
77. **Reload scene images** — circular arrow. Purpose: clear the scene cache and retry failed thumbnails.
78. **Close photo tools** — X. Purpose: close the Photo sidebar.
79. **Scene custom upload** — up arrow. Purpose: upload a custom scene background.
80. **Reset scene slider** — circular arrow. Purpose: restore one scene control to its default.
81. **Text tool close** — X.
82. **Text tool add layer** — plus.
83. **Text tool delete layer** — trash.
84. **Text align left / centre / right** — three line-length variants.
85. **Image editor close** — X. Purpose: close crop/resize inline editor.

### 4.5 Library

86. **Library filter** — magnifier. Same master as Search.
87. **Add images** — grid with plus. Same master as the empty-state add.
88. **Send selected to Automation** — Automation gear + chip. Same master as the Automation tab.
89. **Export selected as ZIP** — download tray. Same master as Download.
90. **Delete selected** — trash.
91. **Empty-state add images** — grid with plus.
92. **Library card edit** — pencil. Same master as Edit.
93. **Library card remove** — small X or minus.
94. **Select all** — native checkbox; the tick is the shared Check icon.

### 4.6 Automation

95. **Preview dirty star** — eight-spoke asterisk. Purpose: settings changed but preview not yet updated. 16×16 optical variant.
96. **Sync** — two curved arrows. Purpose: Model step and Editor step follow the Studio.
97. **Start batch** — filled play triangle.
98. **Stop batch** — filled square. New icon required.
99. **Queue remove** — small X.
100. **VIP crown** — filled crown.
101. **Model crown in summary** — currently text `♛`; use the crown icon if possible.
102. **Automation step numbers** — numbered circles; these are typography/CSS, not icons. Do not redraw them as illustrations.

### 4.7 Glyphs and native controls that are not icons

Do not turn these into decorative illustrations. Either replace them with the matching SVG icon or document them as intentional typography:

- `×` — card remove, queue remove, small close.
- `✓` — checkbox and selected scene card.
- `♛` — model summary crown.
- `↔` — compare grip.
- `−` / `+` — compare zoom.
- Native `<select>` caret, range-slider thumb, colour input swatch and checkbox box.
- CSS spinner and busy indicators.
- Ruler tick labels and numeric values.
- “Copy report” and “Engine pill” are text-only controls; add icons only if the product explicitly wants them.

---

## 5. Format and metadata requirements

### 5.1 SVG master rules

- SVG 1.1, `viewBox="0 0 24 24"` for UI icons; 16×16 for optical variants; 32×32 for favicon.
- No `width`/`height` on the master unless required; if present, set them to the viewBox size.
- `fill="none"` and `stroke="currentColor"` for outline icons.
- `stroke-width="1.75"`, `stroke-linecap="round"`, `stroke-linejoin="round"`.
- No `<style>`, no CSS classes, no external references, no embedded raster images, no filters, no masks unless unavoidable.
- No editor metadata, comments, hidden layers or unused defs.
- No `id` attributes except sprite `<symbol id="icon-...">` names.
- Use `<title>` and `<desc>` in standalone SVG files; omit them in inline app icons that are `aria-hidden`.
- Optimise with SVGO; 2 decimal places; keep path direction clean.
- Target under 2 KB per 24px icon; under 10 KB for the brand mark.

### 5.2 Export matrix

| Asset | Sizes / format | Notes |
|---|---|---|
| UI icon master | SVG 24×24 | `currentColor`, 1.75 stroke |
| UI icon optical | SVG 16×16 | 1.5 stroke, simplified |
| UI PNG | 16, 20, 24, 32, 48, 64, 128, 256, 512, 1024 | Transparent PNG-24 |
| Favicon | SVG 32×32 + ICO 16/32/48 | Must read at 16px |
| Apple touch | 180×180 PNG | Opaque, no transparency |
| PWA any | 192×192, 512×512 PNG | Opaque or transparent as specified |
| PWA maskable | 512×512 PNG | 80% safe zone, 20% padding |
| Open Graph | 1200×630 PNG | Opaque, sRGB, under 300 KB |
| Brand lockups | SVG + PNG 1x/2x/3x | Light and dark |
| Contact sheet | PNG or PDF | 16/24/32/48 on light/dark |

### 5.3 File naming

Use lowercase kebab-case:

```text
icon-search-24.svg
icon-search-16.svg
icon-search-24.png
icon-photo-tab-24.svg
icon-automation-tab-24.svg
icon-eye-24.svg
icon-eye-off-24.svg
icon-play-24.svg
icon-stop-24.svg
brand-mark.svg
brand-lockup-horizontal-light.svg
brand-lockup-horizontal-dark.svg
brand-lockup-vertical-light.svg
brand-lockup-vertical-dark.svg
brand-wordmark-light.svg
brand-wordmark-dark.svg
favicon.svg
favicon.ico
apple-touch-icon-180.png
pwa-192.png
pwa-512.png
pwa-maskable-512.png
og-smartcutai-1200x630.png
```

Do not use spaces, camelCase, dates in filenames, or “final”, “new”, “v2” suffixes.

### 5.4 `icon-manifest.json`

Deliver one manifest with an entry per icon. Minimum fields:

```json
{
  "name": "search",
  "slug": "icon-search",
  "category": "navigation",
  "purpose": "Open the command palette and filter the Library by name.",
  "metaphor": "magnifier",
  "contexts": ["command palette", "library filter"],
  "aliases": ["find", "filter"],
  "viewBox": "0 0 24 24",
  "strokeWidth": 1.75,
  "fill": "none",
  "sizes": [16, 20, 24, 32, 48],
  "colors": ["currentColor"],
  "states": ["default", "hover", "focus", "disabled"],
  "a11yLabel": "Search",
  "related": ["icon-library-filter"],
  "version": "1.0.0",
  "author": "SmartCutAI",
  "license": "Proprietary work for hire",
  "files": {
    "svg24": "icon-search-24.svg",
    "svg16": "icon-search-16.svg",
    "png24": "icon-search-24.png"
  }
}
```

Also include a top-level section for brand assets, favicon, PWA, Apple touch and OG image with their dimensions, colour space and safe zones.

### 5.5 Accessibility metadata

Every icon entry must declare how it is exposed to assistive technology.

Add these fields to each `icon-manifest.json` entry:

```json
"a11y": {
  "decorativeInApp": true,
  "role": "img",
  "label": "Search",
  "title": "Search",
  "desc": "Magnifying glass",
  "mirrorInRtl": false,
  "minTouchTarget": "44x44",
  "contrast": "3:1",
  "forcedColors": "currentColor",
  "reducedMotion": "static"
}
```

Rules:

- **Inline icons inside labelled buttons** are decorative:

  ```html
  <button type="button" aria-label="Search">
    <svg aria-hidden="true" focusable="false">...</svg>
  </button>
  ```

  Set `decorativeInApp: true`. Do not add `<title>` or `<desc>` here; the button label is the accessible name.

- **Standalone SVG files** use:

  ```html
  <svg role="img" aria-labelledby="icon-title icon-desc" viewBox="0 0 24 24">
    <title id="icon-title">Search</title>
    <desc id="icon-desc">Magnifying glass</desc>
    ...
  </svg>
  ```

  Set `decorativeInApp: false`.

- **Toggle buttons** keep their existing `aria-pressed` or `aria-expanded`. The icon changes geometry (`eye` ↔ `eye-off`, `play` ↔ `stop`), not just colour.

- **Do not put `title` attributes on inline icons** that already sit inside a labelled button; that creates duplicate tooltips and noisy announcements.

- **Touch targets:** the visible icon may be 16–18px, but the clickable button must remain at least **44×44 CSS px** on touch layouts. Record this in `minTouchTarget`.

- **Contrast:** graphical objects at least **3:1** against their background; icon-plus-text at least **4.5:1**. Disabled states may be lower but must remain distinguishable by shape.

- **Forced colours / high contrast:** icons must use `currentColor` and contain no background-dependent detail. Test in Windows High Contrast / forced-colors mode.

- **Reduced motion:** icons are static. Any rotation or pulse is CSS animation outside the SVG and must respect `prefers-reduced-motion`.

- **RTL:** set `mirrorInRtl: true` for arrows, chevrons, undo/redo, exit, compare split and other directional glyphs. Set `false` for photo, crop, text, shadow, effects, chip, crown, eye, `T` and `AI`.

- **Labels are product copy, not icon copy.** Keep the existing button labels. If a label changes, update the manifest, not the SVG.

- **State announcements** belong to the existing live regions and button labels. Do not encode “selected”, “disabled” or “error” only in the icon.

---

### 5.6 Brand-asset metadata

Brand assets need richer metadata than UI icons.

Add a top-level `brand` object to `icon-manifest.json`:

```json
"brand": {
  "productName": "SmartCutAI",
  "tagline": "Make every product photo ready to sell",
  "mark": {
    "concept": "circular aperture with a diagonal cut-out",
    "gradient": ["#50D0E0", "#5090F0", "#A070F0"],
    "minSizePx": 16,
    "clearSpace": "25% of mark width",
    "variants": ["gradient", "mono-dark", "mono-light", "reversed"]
  },
  "horizontalLockup": {
    "minWidthPx": 96,
    "clearSpace": "mark height",
    "variants": ["light", "dark"]
  },
  "verticalLockup": {
    "minWidthPx": 64,
    "clearSpace": "mark height",
    "variants": ["light", "dark"]
  },
  "wordmark": {
    "minWidthPx": 72,
    "variants": ["light", "dark"]
  },
  "favicon": {
    "sizes": [16, 32, 48],
    "format": ["svg", "ico"],
    "noText": true
  },
  "appleTouch": {
    "size": 180,
    "opaque": true,
    "preRounded": false
  },
  "pwa": {
    "any": [192, 512],
    "maskable": [512],
    "safeZone": "80%"
  },
  "openGraph": {
    "size": "1200x630",
    "colorSpace": "sRGB",
    "opaque": true,
    "maxBytes": 307200
  }
}
```

Brand rules:

- **Clear space:** at least 25% of the mark width on all sides. For lockups, use the mark height as clear space.
- **Minimum sizes:** mark 16px; horizontal lockup 96px wide; vertical lockup 64px wide; wordmark 72px wide.
- **Do not pre-round app icons.** Deliver square artwork; iOS and Android apply their own masks.
- **Apple touch icon:** 180×180, opaque, no transparency, no baked-in rounded corners.
- **Maskable icon:** 512×512, keep all critical detail inside the central 80% safe zone.
- **Favicon:** simplify the mark for 16px. Remove inner detail, keep the diagonal cut and ring silhouette. No text.
- **Open Graph:** 1200×630, sRGB, opaque, under 300 KB. Keep 64px safe margins. Logo top-left, headline no more than two lines.
- **Monochrome variants:** provide one-colour dark and one-colour light/reversed versions of the mark and lockups.
- **No gradients in UI icons.** Gradient is reserved for the brand mark, favicon/app icon and OG artwork.

Recommended head metadata once assets exist:

```html
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="apple-touch-icon" href="/apple-touch-icon-180.png">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#0F172A">
```

Recommended PWA manifest:

```json
{
  "name": "SmartCutAI",
  "short_name": "SmartCutAI",
  "start_url": "/",
  "display": "standalone",
  "background_color": "#FFFFFF",
  "theme_color": "#0F172A",
  "icons": [
    { "src": "/pwa-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/pwa-512.png", "sizes": "512x512", "type": "image/png" },
    {
      "src": "/pwa-maskable-512.png",
      "sizes": "512x512",
      "type": "image/png",
      "purpose": "maskable"
    }
  ]
}
```

Do not add a PWA manifest unless the product actually adopts installability. Deliver the assets and the recommended manifest either way.

---

### 5.7 Design tokens for the icon family

These are design-file and CSS tokens, **not** values to embed inside SVG files:

```css
--icon-stroke-24: 1.75px;
--icon-stroke-16: 1.5px;
--icon-size-xs: 14px;
--icon-size-sm: 16px;
--icon-size-md: 20px;
--icon-size-lg: 24px;
--icon-size-xl: 32px;
--icon-radius: 2.5px;

--brand-cyan: #50D0E0;
--brand-blue: #5090F0;
--brand-purple: #A070F0;
--brand-gradient: linear-gradient(90deg, #50D0E0 0%, #5090F0 52%, #A070F0 100%);
--brand-ink: #0F172A;
--action-blue: #2563EB;

--icon-default: #475569;
--icon-muted: #64748B;
--icon-strong: #0F172A;
--icon-disabled: #94A3B8;
--icon-alert: #D97706;
--icon-error: #DC2626;
```

Rules:

- At 24px use `1.75` stroke.
- At 16px use the optical 16px master with `1.5` stroke.
- At 32px and above use `1.75–2.0`.
- Do not use `vector-effect="non-scaling-stroke"`; optical variants should be redrawn, not forced.
- Do not put these variables inside the SVG. Use `currentColor` in the SVG and let CSS supply the colour.

---

### 5.8 Current-asset migration

> Status note (2026-12-27): the owner chose to keep the existing C-and-diamond
> figure. The app now uses the retained PNG lockups for the header, footer and
> Studio mark, and the favicon/Apple/PWA set is generated from that same C mark.
> The package SVG brand masters are not installed; do not add a second brand
> mark without an owner decision.

The current repo has these brand assets:

```text
public/assets/brand/smartcutai-mark.png            320×339
public/assets/brand/smartcutai-lockup.png          800×325
public/assets/brand/smartcutai-lockup-light.png    800×325
public/assets/brand/smartcutai-vertical.png        770×480
public/assets/brand/smartcutai-vertical-light.png  770×480
public/assets/brand/smartcutai-wordmark.png        760×131
public/assets/brand/smartcutai-wordmark-light.png  760×131
public/assets/brand/smartcutai-og.png              1200×630
public/favicon.svg                                 32×32
```

There are no SVG masters, no `favicon.ico`, no Apple touch icon and no PWA icon set.

Migration requirements:

1. Add SVG masters beside the PNGs:
   ```text
   public/assets/brand/smartcutai-mark.svg
   public/assets/brand/smartcutai-lockup.svg
   public/assets/brand/smartcutai-lockup-light.svg
   public/assets/brand/smartcutai-vertical.svg
   public/assets/brand/smartcutai-vertical-light.svg
   public/assets/brand/smartcutai-wordmark.svg
   public/assets/brand/smartcutai-wordmark-light.svg
   ```
2. Keep the existing PNG paths working until every reference is updated.
3. Replace `public/favicon.svg` with the new simplified mark.
4. Add:
   ```text
   public/favicon.ico
   public/apple-touch-icon-180.png
   public/pwa-192.png
   public/pwa-512.png
   public/pwa-maskable-512.png
   ```
5. If a PWA manifest is adopted, add `public/manifest.webmanifest` and link it from `index.html`.
6. Update the favicon `aria-label` from “Remove Photo BG” to “SmartCutAI”.
7. Keep the existing symbol IDs `#icon-photo` and `#icon-automation` or provide aliases, so current markup does not break.
8. Keep existing DOM IDs and class names. The icon replacement must be visually scoped, not structural.
9. Update `src/features/background-removal/self-hosted-assets.test.ts` and `src/features/seo-assets.test.ts` only after the new files exist.
10. Do not delete the old PNGs until the migration map and visual review are complete.

---

## 6. Quality checklist

Do not call the set complete until every item passes.

### Geometry

- [ ] Every icon in Section 4 has a matching file in the manifest.
- [ ] All UI icons use a 24×24 viewBox with a 20×20 live area and 2px padding.
- [ ] 16px optical variants exist for dense controls.
- [ ] Stroke is 1.75 at 24px and 1.5 at 16px.
- [ ] All caps and joins are round.
- [ ] No hairline strokes below 1.3px at any size.
- [ ] No shape touches the outer 1px of the viewBox.
- [ ] No icon has unnecessary detail that disappears at 16px.

### Consistency

- [ ] The family looks like one designer made it.
- [ ] The visual weight of `search`, `photo`, `folder`, `chip`, `crop` and `trash` matches at 24px.
- [ ] Outline icons do not mix with filled icons accidentally.
- [ ] `play`, `stop`, `crown`, `kebab` and `check` are the only filled glyphs.
- [ ] Sparkles, effects sunburst, dirty asterisk and crown are four clearly different shapes.
- [ ] Reset, reload and sync are three clearly different arrows.
- [ ] Engine sliders and brush sliders are distinguishable.
- [ ] Photo tab, plain photo and Scene icons are distinguishable.

### State and accessibility

- [ ] `eye` and `eye-off` are both real icons.
- [ ] `play` and `stop` are both real icons.
- [ ] Every toggle has a clear pressed/unpressed geometry.
- [ ] Every icon button retains its existing `aria-label`.
- [ ] Decorative inline icons use `aria-hidden="true"` and `focusable="false"`.
- [ ] Standalone SVGs use `role="img"` with `<title>` and `<desc>`.
- [ ] Touch targets remain at least 44×44 CSS px.
- [ ] Contrast is at least 3:1 for icons and 4.5:1 for icon-plus-text.
- [ ] Icons work in forced-colours mode.
- [ ] Icons work in light and dark themes.
- [ ] RTL mirroring is declared per icon.

### Production

- [ ] Every SVG is optimised with SVGO and contains no editor metadata.
- [ ] No `<style>`, external references, embedded rasters, filters or unnecessary masks.
- [ ] UI icons use `currentColor` only.
- [ ] The brand mark is the only gradient asset in the icon family.
- [ ] File names follow the naming convention.
- [ ] The manifest validates as JSON and includes every file.
- [ ] The contact sheet shows 16/24/32/48 on light and dark.
- [ ] The migration map covers every old icon and brand path.
- [ ] Existing DOM IDs, classes and layout are unchanged.
- [ ] The app is visually checked at desktop and phone widths.
- [ ] The icons are checked in Chromium, Safari and Firefox.
- [ ] The work is original and does not trace a third-party icon library.

---

## 7. Delivery order

Work in this order so the family stays coherent:

1. **Brand mark exploration** — present three original directions based on the aperture/cut-out idea.
2. **Choose one mark** — test at 16, 24, 48 and 512px; test light, dark and monochrome.
3. **Core 12 icons** — search, photo, folder, automation chip, play, download, upload, close, chevron, eye, eye-off, check.
4. **Review the core 12** at 16/24/48 before drawing the rest.
5. **Editing tools** — crop, resize, text, compare, retouch, brush, hand, layers, shadow, effects, scene.
6. **Library and Automation** — add, trash, filter, send, ZIP, dirty star, sync, crown, stop, queue remove.
7. **Navigation and theme** — menu, close, arrows, sun, moon, monitor, profile, exit, privacy, warning.
8. **Text tool and utility glyphs** — align, add, delete, reset, reload.
9. **Brand exports** — lockups, favicon, Apple touch, PWA, maskable, OG.
10. **Manifest, contact sheet and migration map.**
11. **Final visual QA** in the running app.

---

## 8. Per-icon generation template

Use this when generating or briefing one icon at a time:

```text
Design one original icon for SmartCutAI.

Icon name:
Purpose:
Primary metaphor:
Where it appears:
Adjacent label:
States needed:
Rendered sizes:
Optical variant needed:
Directional / RTL:
Filled or outline:
Brand colour behaviour:
Must not look like:
Output:
- SVG 24×24 master
- SVG 16×16 optical variant if needed
- PNG 16/24/32/48
- one-sentence rationale
- manifest entry
```

Example:

```text
Design one original icon for SmartCutAI.

Icon name: Eye off
Purpose: Hide a photo layer without deleting it.
Primary metaphor: Open eye with a diagonal slash.
Where it appears: Photo sidebar layer rows.
Adjacent label: Hide text layer / Hide product / Hide background.
States needed: default, hover, disabled.
Rendered sizes: 14–16px.
Optical variant needed: yes, 16px.
Directional / RTL: no.
Filled or outline: outline.
Brand colour behaviour: currentColor only.
Must not look like: the dirty asterisk, the sparkle, or the effects sunburst.
Output: SVG master, 16px optical SVG, PNG 16/24/32/48, rationale, manifest entry.
```

---

## 9. Tooling notes

- Use a **vector tool** for final SVGs. Do not ship raster AI output as an icon.
- Image generators are acceptable for moodboards and shape exploration only. Redraw the chosen shapes as clean vector paths.
- Compare against Lucide, Feather, Tabler and Material Symbols for accidental similarity. Do not copy their path data.
- Run SVGO with:
  - `removeViewBox: false`
  - `removeTitle: false` for standalone files
  - `cleanupIds: true`
  - precision 2
- Test SVG rendering in Chromium, Safari and Firefox.
- Test at device pixel ratios 1, 2 and 3.
- Check that `currentColor` works when the parent button changes colour on hover, pressed and disabled.
- Check that no icon depends on a white or dark background to be readable.
- Check that the 16px favicon is still identifiable as the SmartCutAI mark.

---

## 10. Final acceptance

The delivery is accepted when:

- every item in Section 4 has a file and a manifest entry;
- the brand mark, lockups, favicon, Apple touch, PWA and OG assets are included;
- the icon family reads as one coherent brand system at 16, 24 and 48px;
- light, dark, disabled, selected and alert states are all covered;
- the accessible names and metadata are complete;
- the migration map is complete;
- the running app has been visually checked on desktop and phone;
- the final package is delivered as:

```text
smartcutai-icons-v1.0.0/
  icons/
  brand/
  favicon/
  pwa/
  social/
  manifest/
  contact-sheet/
  migration-map.md
  README.md
  LICENSE.txt
```

The `README.md` must state the version, date, designer, source-file location, export commands and the fact that all icons are original work created for SmartCutAI.

---

*End of brief.*
