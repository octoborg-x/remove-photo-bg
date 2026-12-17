# SmartCutAI — Landing Page & Free/VIP Offer Brief

> **Owner update (2026-12-16):** the Automation tab is presented as available
> **and working for free users** — the runner, presets and ZIP export ship, and the
> tab title carries a VIP marker because the premium model packs are what VIP adds.
> The VIP card shows a **$5 minimum per order** instead of a per-image headline
> price. The premium scene preview is gone. The current copy in `index.html` and
> `LANDING_PAGE_FACTS.md` is authoritative; the sections below record the original
> brief.

**Prepared:** 2026-12-02  
**Repository:** https://github.com/octoborg-x/remove-photo-bg  
**Audience:** OpenHands coding agent  
**Scope:** Landing-page copy, feature presentation, Free/VIP positioning and premium-scene preview. This is a content brief, not permission to invent unimplemented functionality.

## 1. Product positioning

Position SmartCutAI as a **free product-photo editor with a VIP upgrade for high-volume workflows** (unlimited batches, priced per image; every scene is free).

Core message:
> Create professional-looking product photos in your browser. Customize the background, prepare social-ready exports and keep your workflow simple.

Keep privacy/on-device processing as an important trust benefit, but lead with the creative and commercial result rather than model architecture.

## 2. Exact Free Pack benefits

Use these benefit labels and descriptions as the source of truth. Do not restore the old separate export/background bullets or the old Scenes bullets.

### FREE — Product Photo Editor

1. **Customize your background**  
   Remove the original background, refine the cut-out and customize the background for the product. Explain the actual background controls without claiming unsupported AI generation.

2. **Professional background ready for your product**  
   Choose from the existing free product scenes and create a polished product-photo composition. The current free scene catalogue contains 12 scenes. Keep the statement outcome-led; do not split it into separate “12 scenes” and “basic placement/export” bullets.

3. **Social formats export**  
   Use the existing Social tab to prepare and export images in the social formats currently implemented. Inspect the live controls and list only the exact available aspect ratios, dimensions and formats. Do not invent platform integrations or imply auto-publishing.

4. **Free batch workflow**  
   Retain the current small free batch allowance (currently up to five images per batch, subject to verifying current code/tests). Do not remove the existing free batch workflow to manufacture a paywall.

5. **Private, on-device editing**  
   Keep the truthful local-processing/privacy explanation. Do not say images never leave the device if a future feature introduces a remote upload; verify current network behaviour.

### Required wording changes

Replace the old Free bullets:
- “Transparent PNG export.”
- “White and colour backgrounds.”

with the single benefit:
- “Customize your background”

Replace the old Free bullets:
- “Existing 12 free scenes.”
- “Basic scene placement and export.”

with the single benefit:
- “Professional background ready for your product.”

Add:
- “Social formats export”

Do not list transparent PNG export or white/colour backgrounds as separate Free Pack marketing bullets. They may still appear as technical format details elsewhere where useful and accurate.

## 3. VIP Pack

### VIP — Everything in Free, plus:

1. **Event and interior scenes**  
   The former premium concepts (Ramadan, Eid, national celebration, seasonal, Moroccan riad, professional studio, lifestyle home, luxury editorial) now ship as free scenes. There is no locked collection and no upgrade path to build.

2. **Unlimited VIP batches**  
   VIP has no image-count cap: the queue accepts the whole catalogue and the runner processes one image at a time. Free remains at the current small allowance (target: 5 images per batch).

3. **Bulk Social formats export**  
   Apply supported Social export presets to multiple processed images and download the results together. Do not claim this is ready until Bulk and Social are integrated and tested.

4. **Automation — live, with a VIP marker**  
   “Automate your product-photo workflow with reusable Editor Presets. Apply Photo settings, photography-effect retouches, Scene presets and Social export formats across a batch.”

   The runner is live for every plan: queue a catalogue, apply the Photo, Scene and Social preselections and download a ZIP. The tab title carries a VIP badge because the higher-resolution model packs (browser-only WASM) are the VIP addition. The separate implementation specification is in `AUTOMATION_TAB_BRIEF.md`.

### Important status distinction

| Feature | Status to communicate |
|---|---|
| Free Photo editor | Existing; verify against current tests |
| Free Scenes | Existing: 12 scenes |
| Social tab / social-format export | Existing tab; verify the exact supported output presets |
| Free Bulk | Existing; currently small batch allowance, verify exact cap |
| VIP unlimited batch | Planned entitlement; implement before marketing as available |
| Event and interior scenes | Free: the former premium concepts shipped as free scenes |
| Bulk Social export | Planned VIP workflow; not to be described as shipped until implemented |
| Automation tab | Live for every plan; Free batches cap at 5 images, VIP is uncapped |
| VIP model packs | Planned; listed disabled in the engine sidebar with estimated size and memory |

## 4. Premium background collections and artwork

The current Scene catalogue defines five premium collections: Luxury, Seasonal, Moroccan, Professional Studio and Lifestyle. Add special-occasion artwork for Ramadan, Eid and national celebrations. These may be grouped under Seasonal or exposed as sub-collections; do not create duplicate top-level packs without checking the current catalogue and UX.

### Generated artwork to prepare

A first visual direction set has been generated. Store the individual, production-ready background files under:

`public/scenes/premium/`

Recommended filenames and mapping:

| Collection / occasion | File |
|---|---|
| Luxury | `luxury-editorial.webp` |
| Seasonal | `seasonal-botanical.webp` |
| Moroccan | `moroccan-riad.webp` |
| Professional Studio | `professional-studio.webp` |
| Lifestyle | `lifestyle-home.webp` |
| Ramadan | `ramadan-nights.webp` |
| Eid | `eid-celebration.webp` |
| National celebrations | `national-celebration.webp` |

**Asset implementation requirements**
- Commit each actual image file to `public/scenes/premium/`; do not commit a contact sheet as though it were eight independent scene files.
- The files must be individual, clean backgrounds suitable for compositing product cut-outs, with no text, logos, watermarks or people. Eight individual WebP concept files have been generated and packaged as `smartcut-premium-scene-concepts.zip` for manual handoff; that archive is not committed to this repository. Add the extracted files to this directory before wiring the catalogue.
- The generated scenes were cropped from an eight-panel concept sheet into eight individual WebP concept backgrounds. They are early visual concepts, not final production artwork. Review composition and resolution, then re-render each scene individually at production resolution before enabling VIP access.
- Generate matching thumbnails in `public/scenes/thumbnails/` or the existing premium thumbnail convention.
- Add explicit licence/provenance metadata. AI-generated artwork still needs a documented internal provenance record; do not claim third-party commercial rights without review.
- Tune placement, crop, shadow and backdrop settings for each scene. A generic placement may not suit every background.
- Keep every collection visibly labelled **Coming Soon** until assets, catalogue entries, selection, VIP entitlement checks and exports work end-to-end.
- Existing locked collection cards must remain non-selectable until the complete flow is ready. Never show a fake checkout or a purchase CTA that cannot complete.

If the coding agent cannot access the generated source files in its working environment, it must not create blank/fake files or silently substitute gradients. Report the missing assets and keep the cards in Coming Soon state.

## 5. Landing page copy direction

### Hero

**Eyebrow:** PRODUCT PHOTO STUDIO  
**H1:** Make every product photo ready to sell.  
**Subheading:** Customize the background, create polished product visuals and prepare social-ready exports — right in your browser.  
**Primary CTA:** Open the free editor  
**Secondary CTA:** Explore the Studio

Retain a concise privacy proof point below the hero if verified: “Your photos are processed on your device.”

### Free card

**Title:** Free Editor  
**Description:** Everything you need to prepare a polished product photo.  
**Benefits:**
- Customize your background
- Professional background ready for your product
- Social formats export
- Free batch workflow (up to 5 images per batch, only after verifying)
- Private, on-device editing

### VIP card

**Title:** VIP Pack  
**Description:** More creative options and a faster workflow for product catalogues.  
**Benefits:**
- Everything in Free
- Event and interior scenes
- Unlimited batches, priced per image with a **$5 minimum per order**
- Bulk Social formats export
- Higher-resolution model packs (browser-only WASM), planned
- Automation with reusable Editor Presets

The card's top-right price is **$5 minimum**; the per-image tiers (Lowest $0.02,
Performance $0.05, Ultra $0.10) stay in the detail copy. Do not publish a monthly
subscription: there is no billing or entitlement restoration in this build.

### Automation teaser

**Headline:** One setup. A whole product batch.  
**Body:** Create reusable Photo and Scene presets, then apply your preferred retouching, product scenes and social export formats to a batch — all in one automated workflow.  
**Status:** Live (free runner, VIP badge)  
**CTA:** Explore VIP (only if this action leads to a real informational/upgrade destination; otherwise use a non-interactive label).

## 6. Page structure and copy audit

Recommended order:
1. Hero + clear Open Free Editor CTA.
2. Before/after product-photo showcase.
3. “Customize your background” and “Professional background ready for your product”.
4. Studio overview: Photo, Scene, Bulk, Social and Library — accurately describe existing functionality.
5. Free vs VIP comparison with the exact benefits above.
6. Premium collection preview with Coming Soon labels.
7. Automation teaser with Coming Soon label.
8. Privacy and compatibility.
9. Short FAQ.
10. Technical details and benchmark methodology lower on the page.

Move model names, ONNX Runtime, WebGPU/WASM, tiled inference and benchmark methodology below the main customer-value sections. Do not remove useful trust information.

## 7. Accuracy and implementation constraints

- Read `AGENTS.md`, `LANDING_PAGE_FACTS.md`, `README.md`, `docs/smart-scenes.md`, `AUTOMATION_TAB_BRIEF.md`, relevant tests and the current landing page before editing.
- Preserve existing DOM IDs, data attributes, ARIA relationships, selectors, event hooks, tab selectors and working Studio behaviour.
- Keep the existing Photo, Scene, Bulk, Library and Social tabs intact.
- Do not create the Automation tab in this landing-copy task. It is a separate future feature and is specified in `AUTOMATION_TAB_BRIEF.md`.
- Do not imply Bulk Social export is already live until implemented and verified.
- Every scene is free and selectable; there is no premium tier to advertise.
- Do not claim auto-publishing to Instagram, TikTok, Facebook, Pinterest or other services; export is not publishing.
- Do not claim unlimited processing.
- Keep existing free features free; do not move existing editing functionality behind VIP.
- Keep current privacy claims consistent with actual network behaviour.
- Update title, meta description, Open Graph, Twitter and structured metadata to match the visible copy.
- Check mobile layout, keyboard access, focus states, reduced motion, contrast and heading hierarchy.
- Run `npm run verify` and relevant browser tests; report actual results, not assumed success.

## 8. Acceptance criteria

- Free benefits match the requested wording and consolidation exactly.
- Social formats export is represented in the Free offer and matches implemented Social outputs.
- VIP includes unlimited batches, Bulk Social export and the Automation teaser.
- Automation and unshipped VIP entitlements are visibly marked Coming Soon.
- Premium scene previews have truthful status and no fake purchase flow.
- The landing page describes outcomes before technical architecture.
- Existing Studio controls and accessibility hooks remain functional.
- Tests and verification results are reported accurately.
