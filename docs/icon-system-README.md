# SmartCutAI Icon System — v1.0.0

**Date:** 2026-12-29  
**Designer / author:** OpenAI-assisted original vector production for SmartCutAI  
**Source brief:** `smartcutai-icon-system-brief.md`  
**Source application:** `octoborg-x/remove-photo-bg`  
**Source-file location:** `icons/svg/` (editable SVG masters); `brand/` (brand SVG masters)

This package contains original, hand-authored SVG icon geometry, 16px optical files, PNG size exports, a symbol sprite, brand lockups, favicon/app exports, PWA artwork, an Open Graph card, an accessible icon manifest, and a contact sheet. The icon system is intended for SmartCutAI's proprietary application; application behavior and DOM IDs are not changed by this package.

## Contents

- `icons/svg/`: 24px masters and 16px optical variants.
- `icons/png/`: transparent PNGs at 16/20/24/32/48/64/128/256/512/1024.
- `icons/sprite.svg`: reusable symbols, including compatibility IDs `icon-photo` and `icon-automation`.
- `brand/`: original mark, wordmark and horizontal/vertical light/dark lockups, with PNG previews.
- `favicon/`: SVG, ICO and PNG sizes.
- `pwa/`: Apple touch, PWA any-purpose and maskable outputs.
- `social/`: 1200×630 Open Graph image.
- `manifest/icon-manifest.json`: icon and asset metadata including accessibility and RTL declarations.
- `contact-sheet/`: core icon family at 16/24/32/48 on light and dark backgrounds.
- `migration-map.md`: source-app compatibility mapping and rollout sequence.

## Export commands

The delivered binary assets were generated from the SVG masters using CairoSVG and Pillow. Re-run the package generator from the original production workspace (the generator is retained in the build handoff, not included in the public package), or use the following equivalents:

```bash
cairosvg icons/svg/icon-search-24.svg -o icons/png/icon-search-24.png -s 1
# For size-specific raster output, use cairosvg.svg2png(url=..., output_width=N, output_height=N).
```

## Validation

- SVG files parse as XML and use 24×24 master viewBoxes.
- Manifest parses as JSON and lists all delivered icon masters.
- Brand/favicon/PWA/contact-sheet assets are generated and present.
- Existing source app assets are retained in the source repository; this package does not copy proprietary source PNGs.

## Original-work statement

All icon path geometry, brand mark construction, contact-sheet composition and metadata in this package were authored as original work for SmartCutAI. They are not copied from Lucide, Feather, Tabler, Material Symbols or another icon package. Typography in wordmark lockups uses system font stacks for portability; final licensed brand font selection remains an owner/design decision.

## Limitations / acceptance status

The source brief requests an editable Figma/Illustrator document and visual QA in Chromium, Safari and Firefox on real app layouts. Those deliverables are not represented as complete here: this repo currently contains no app source or design-tool project, and those environments were not available in this build session. The SVG/PNG package and a migration handoff are delivered; integration and live cross-browser acceptance remain follow-up work.
