# Migration map — SmartCutAI icon system v1.0.0

## Compatibility guarantees

The source application `octoborg-x/remove-photo-bg` currently defines `#icon-photo` and `#icon-automation` inside the zero-size inline sprite in `index.html`. This package's `icons/sprite.svg` retains both exact symbol IDs and provides their revised symbol geometry. Consumers can inline the sprite or copy the `<symbol>` elements into the existing sprite without changing `#tabStep`, `#tabAutomation`, DOM IDs, classes, or button behavior.

## Existing references and package replacements

| Existing app context / source | New master | Notes |
|---|---|---|
| `#icon-photo` (Photo/Editor tab) | `icons/svg/icon-photo-tab-24.svg` / `#icon-photo` | Composite photo + wand + sparkles; alias preserved |
| `#icon-automation` (Automation tab and Library send action) | `icons/svg/icon-automation-tab-24.svg` / `#icon-automation` | Gear + AI-chip metaphor; alias preserved |
| Folder/Library tab | `icons/svg/icon-folder-24.svg` | Same tab DOM retained |
| Current favicon checkerboard (`public/favicon.svg`) | `favicon/favicon.svg` | New aperture-cut mark; accessible name becomes SmartCutAI |
| `public/assets/brand/smartcutai-mark.png` | `brand/brand-mark.svg` | Existing raster path should remain until references are individually migrated |
| `smartcutai-lockup*.png` | `brand/brand-lockup-horizontal-*.svg` | Keep PNG fallback during rollout |
| `smartcutai-vertical*.png` | `brand/brand-lockup-vertical-*.svg` | Keep PNG fallback during rollout |
| `smartcutai-wordmark*.png` | `brand/brand-wordmark-*.svg` | Keep PNG fallback during rollout |
| `smartcutai-og.png` | `social/og-smartcutai-1200x630.png` | Replace only after visual approval |
| Text glyph `×` / `✓` / `♛` / `↔` / `−` / `+` | `remove`, `check`, `crown`, `compare-grip`, `minus`, `plus` | Replace only where glyph currently functions as an icon; preserve numeric/text semantics |
| Eye with CSS slash | `eye` / `eye-off` | Use geometry pair for visible/hidden states |
| Start/stop text-only state | `play` / `stop` | Keep existing state logic; switch symbol only |

## Integration sequence

1. Review the brand-mark direction and contact sheet.
2. Copy `icons/sprite.svg` symbols into the existing inline sprite in `remove-photo-bg/index.html`; retain the two compatibility IDs.
3. Replace `public/favicon.svg` and update its accessible label to `SmartCutAI` where applicable.
4. Add brand SVGs beside existing PNGs, then update references one at a time; do not delete legacy PNGs until a complete reference search confirms they are unused.
5. Add Apple/PWA exports and `manifest.webmanifest` only if installability is deliberately enabled. The package includes assets but does not assume the product has adopted PWA installation.
6. Update `src/features/background-removal/self-hosted-assets.test.ts` and `src/features/seo-assets.test.ts` only after corresponding app files have been copied into the app repository.

## Source constraints

The application repository's `LICENSE` is proprietary. Existing PNGs are referenced as compatibility/source references and are not redistributed here. The new vector paths, contact sheet, metadata and exports in this package are authored for SmartCutAI. No app DOM or runtime code is changed by this package.
