# SmartCutAI — Landing Page & Monetization Brief for OpenHands

**Prepared:** 2026-12-02  
**Repository:** https://github.com/octoborg-x/remove-photo-bg  
**Live site:** https://remove-photo-bg.vercel.app/  
**Target:** Improve landing-page commercial clarity and conversion without changing product behaviour or making unsupported claims.

## 1. Mission

Reposition SmartCutAI from a technical demonstration of an in-browser segmentation model into a practical **product-photo studio for online sellers, makers, resellers and small brands**.

The landing page should answer, in this order:

1. What outcome can I create?
2. Who is this for?
3. Can I see the quality before I try it?
4. What can I do in the Studio after removing a background?
5. What is free, what is paid, and why would I upgrade?
6. Can I trust the privacy, output quality and limitations?

Keep the differentiator — private, on-device processing — prominent, but explain it in customer language. Technical details should support trust, not dominate the first screen.

**Do not implement billing, account requirements, feature gates, usage limits, analytics, cloud processing or new AI services as part of this landing-copy task.** This is a content and positioning pass. Pricing below is a product recommendation, not a statement that paid plans are currently available.

## 2. Repository findings — verified current product

The following are present in the repository and may be described, subject to checking current implementation/tests before publication:

### Background removal / Photo workspace
- Browser-side BiRefNet Lite inference using ONNX Runtime Web.
- WebGPU where supported and a WASM/SIMD CPU fallback.
- Image pixels are processed locally; no remote image-upload path is intended.
- JPEG, PNG and WebP input; documented 20 MB and 4096 px longest-side limits, with adaptive mobile caps.
- Transparent PNG, white/colour-background JPG and WebP exports.
- Threshold and feather controls, plus erase/restore retouch brush.
- Before/after comparison.
- First-visit model download of approximately 58 MB; cached locally for later visits.
- The landing page currently advertises a batch queue of up to five images with ZIP download. Verify the exact current flow and limits before repeating this claim.

### Studio
- **Photo:** background removal, preview, mask refinement, retouch and export.
- **Scene:** 12 existing free static product environments across cosmetics, electronics, fashion and food; product placement, scale, position, shadows, backdrop fit/colour and export sizes/formats.
- **Photography effects:** look presets plus tone, lighting and finishing controls (exposure, contrast, highlights, shadows, temperature, tint, saturation, vibrance, soft/warm/cool/rim light, vignette and grain).
- **Bulk:** batch queue (up to five photos) and ZIP download workflow.
- **Library:** a session/project library exists; inspect exact user-visible persistence and limits before making a public promise.
- **Social:** a dedicated tab exists and uses the scene renderer for platform-oriented output. Inspect actual controls and supported formats/sizes before listing specifics.

### Important commercial reality
- Five premium scene collections are currently metadata/placeholders only: Luxury, Seasonal, Moroccan, Professional Studio and Lifestyle.
- Those collections have no shipped premium artwork and cannot currently be selected or purchased.
- No checkout, subscription, account system or entitlement enforcement is documented as implemented.
- Do not label a placeholder pack as available, imply a user can pay, or create fake pricing/checkout buttons.
- The current landing page is unusually technical: it foregrounds model names, inference architecture, parity scores, benchmark methodology and low-level processing terms. Keep a concise technical/trust section, but move most of this below user outcomes.

## 3. Positioning and message hierarchy

### Recommended positioning

**SmartCutAI — the private product-photo studio.**

Primary promise: create clean product cut-outs and polished listing visuals in your browser, without uploading your photos.

Supporting benefits:
- Keep product photos on your device.
- Remove backgrounds, refine edges and prepare transparent exports.
- Place products into ready-made scenes and adjust the finish.
- Prepare several product photos in one workflow.
- Start without an account, subscription or per-image credits.

Avoid claiming that SmartCutAI is the most accurate, fastest, best, professional-grade or universally perfect unless independently substantiated. The internal evaluation is useful evidence, but it is not a broad third-party benchmark.

### Hero copy — recommended replacement

**Eyebrow:** PRIVATE PRODUCT PHOTO STUDIO

**H1:** Make every product photo ready to sell.

**Subheading:** Remove the background, refine the cut-out and create polished product visuals — right in your browser. Your photos stay on your device.

**Primary CTA:** Open the free studio

**Secondary CTA:** Explore what you can create

**Proof strip:** No image uploads · No watermark · Transparent PNG, JPG & WebP · No account to get started

Use a visual that shows a real before/after product transformation and, if the layout permits, a finished product placed into a Scene. The image should communicate the workflow outcome faster than a model/engine label.

### Suggested section order

1. Hero + working product preview + CTA.
2. Use-case showcase: marketplace listing, cosmetics, fashion, electronics, food/craft products.
3. Three-step workflow: Remove → Refine → Create.
4. Studio capabilities: Photo, Scenes, Bulk, Library and Social — describe only verified functionality.
5. Scene gallery: show the actual 12 free scenes; introduce premium collections as upcoming only if clearly labelled.
6. Privacy and compatibility trust strip.
7. Pricing / free-vs-paid explanation (see §5; do not publish paid checkout language until monetization exists).
8. Short FAQ.
9. Compact technical details / benchmark methodology, lower on the page.

## 4. Content audit — what to keep, rewrite, move or remove

| Existing content | Recommendation | Reason |
|---|---|---|
| Hero promise about never uploading a photo | **Keep, rewrite** around the commercial result first; privacy is the supporting differentiator | Credible, but does not immediately communicate the broader Studio value |
| “Free, no account, no credit packs, no watermark” | **Keep** for the current free product; avoid positioning the entire product as permanently free | Establishes trust and reduces trial friction |
| Model name, INT8/FP16, ONNX, WebGPU/WASM in the hero | **Move below the fold** | Implementation detail is not the user's desired outcome |
| Architecture grid / tiled inference / guided-filter terminology | **Compress and move** into “How it works” or technical FAQ | Too much engineering vocabulary for the primary conversion path |
| Benchmark section and parity score | **Move lower and simplify**; retain a link to methodology | A model parity metric is not the same as a customer-facing accuracy guarantee |
| 59/64 usable first-pass result | **Do not make this a headline claim**. If retained, state test-set size, date, definition of “usable” and limitations | Transparent, but may undermine the first impression when isolated from context |
| 8 real before/after examples | **Keep and promote** | Real outputs are stronger proof than technical claims |
| Capabilities carousel | **Rewrite** as customer outcomes and concrete Studio workflows | Avoid repeating file limits, runtime internals and model download details |
| Detailed privacy explanation | **Keep**, but use concise benefit-led copy with a link to Privacy | Privacy is a genuine differentiator |
| FAQ | **Keep, shorten and make commercial**: privacy, first download, formats, limits, free plan, premium packs, supported devices | Answer purchase/trial objections |
| Locked Premium Collection placeholders | **Keep only as a clearly labelled “Coming next” preview** until actual assets and entitlement logic exist | Never imply purchasable access to a disabled feature |
| Architecture/benchmark nav items | **Replace with** “What you can make”, “Studio”, “How it works”, “Pricing” | Navigation should map to user intent, not internal implementation |

### Copy rules
- Lead with “product photos”, “marketplace listings”, “catalogue images” and “ready-to-publish visuals”.
- Prefer “remove”, “refine”, “place”, “export” over “inference”, “matting”, “tensor”, “provider”, “quantized” and “parity”.
- Use “on your device” rather than “zero-upload browser runtime”.
- Never promise perfect hair, glass or transparent-object results. Say “refine tricky edges” and show real examples.
- Do not say “offline from the first visit”: the model must be downloaded once and cached before repeat/offline use.
- Keep model download size and supported input limits visible before users start, but not as the hero's central message.
- Do not promise unlimited batch processing; current advertised queue is five images.
- Do not promise commercial-use rights for stock scene assets unless each asset's licence and attribution requirements have been audited.

## 5. Monetization advice — free vs VIP vs one-time packs

### Core recommendation

**Keep background removal genuinely useful and free. Monetize the creative assets and repeat-business workflow, not the basic cut-out.**

SmartCutAI runs inference on the customer's own device. Unlike a cloud API, each extra image does not automatically create a per-image inference bill for the operator. A restrictive credit wall around basic removal would weaken the strongest acquisition advantage and make the offer look like a worse version of credit-based competitors.

Do not copy remove.bg's low-resolution free preview model: SmartCutAI's differentiation is a useful local workflow, not a teaser export.

### Proposed tier structure

| Capability | Free | SmartCutAI VIP |
|---|---|---|
| Background removal | Keep available | Included |
| Transparent PNG / JPG / WebP | Keep available | Included |
| Basic threshold, feather and erase/restore retouch | Keep available | Included |
| Privacy-first local processing | Included | Included |
| Current 12 free Scenes | Included | Included |
| Basic placement, shadows and export | Keep available | Included |
| Current basic effects | Keep useful baseline available; avoid removing existing functionality just to manufacture a paywall | Full premium looks/effects only if a meaningful extra is shipped |
| Current five-image batch queue | Keep available as a strong free hook | Included |
| Premium Scene collections | Preview only until assets ship; then offer a limited free sampler | All VIP collections |
| New seasonal / Moroccan / luxury scene drops | A small free sampler where useful | Full collection access |
| Larger batch queues (e.g. 25–50) | Not included initially | Potential VIP upgrade after tested and implemented |
| Saved brand presets / reusable catalogue styles | Not promised until implemented | Candidate VIP feature |
| Team seats, shared workspaces, API | Not in current product | Future business/enterprise roadmap only |

**Do not put these behind VIP:** basic background removal, transparent export, no-watermark output, local privacy, and a usable amount of retouching. They are the trust and acquisition loop.

Do not retroactively take away tools that are already free without user research and a clear migration plan. A first monetization release can simply add paid scene packs while the existing editor remains free.

### Price hypotheses to test (USD)

These are starting experiments, not researched willingness-to-pay conclusions. Localize taxes and currency at checkout.

| Offer | Initial test price | What the customer gets |
|---|---:|---|
| Free | $0 | Core local editor, current free Scenes, current batch workflow |
| VIP monthly | $5.99/month | All premium scene collections, new drops while subscribed, premium creative presets and any shipped VIP workflow tools |
| VIP annual | $39.99–$49.99/year | Same as VIP monthly; annual value clearly shown |
| Single Scene Pack | $7.99–$12.99 one-time | Permanent access to one named collection, subject to the pack's asset licence |
| All Scene Packs bundle | $19.99–$29.99 one-time | Permanent access to the included collections available at purchase |
| Future Business plan | Validate later | Larger batch throughput, reusable brand presets, team workflows, integrations/API only if built |

Suggested launch offer: start with **one-time packs first**, then add VIP when there are enough regularly updated collections and recurring benefits to justify a subscription. A subscription that only unlocks five static collections is weak recurring value.

### Which packs to build first

1. **Professional Studio Pack** — neutral seamless studios, soft shadows, white/grey/beige, marketplace-friendly angles. Highest practical value for repeat product listing work.
2. **Moroccan Pack** — zellige, tadelakt, warm plaster, brass, riad-inspired textures and locally distinctive styling. Strong brand differentiation; commission/design original assets and verify rights.
3. **Luxury Pack** — premium stone, dark editorial, jewellery/watch/cosmetics scenes.
4. **Seasonal Pack** — Ramadan/Eid, summer, autumn, winter/holiday and campaign refreshes. Natural fit for repeat drops and VIP.
5. **Lifestyle Pack** — home, desk, kitchen, outdoor and contextual product scenes.

Every paid pack should contain enough genuinely distinct, high-quality backgrounds to feel like a collection (suggest 12–20 scenes at launch), preview thumbnails, clear category tags and commercial-use/licence terms. Do not charge for a pack of placeholder gradients or a tiny number of near-duplicates.

### Why this split is commercially sensible

- Competitors commonly reserve advanced workflows, AI generation, high-volume batch and larger allowances for paid tiers.
- Photoroom's published plan structure keeps core editing tools in paid subscriptions while allocating exports and AI credits by tier; its current pricing page lists Pro, Max and Ultra tiers and separate export/AI allowances.
- remove.bg distinguishes free low-resolution previews from high-resolution credits, subscriptions and pay-as-you-go.
- Canva includes Background Remover in paid plans, positioning it as part of a broader design subscription.

SmartCutAI should not mimic their exact gating: it has a different cost structure and a valuable privacy/local-processing proposition. Use these products as evidence that customers pay for complete workflows, premium creative capabilities and scale — not as proof that any specific SmartCutAI price will convert.

## 6. Landing page copy blocks to introduce

### “From cut-out to catalogue-ready”

**Headline:** More than a background remover.

**Body:** Turn one product photo into a clean cut-out, place it in a scene that fits your brand, refine the finish and export the image you need. No complicated design workflow required.

Use four compact cards:
- **Clean cut-outs** — Remove distracting backgrounds and refine edges.
- **Product scenes** — Place products into ready-made studio environments.
- **Batch workflow** — Process a small set of product photos and download them together.
- **Ready-to-use exports** — Save transparent PNGs or finished JPG/WebP visuals.

Only describe current, tested behaviour. If the Social or Library tab has limitations, say so or omit it until verified.

### “Made for the way you sell”

Use cases:
- Marketplace sellers — consistent, clean listing images.
- Small brands — product visuals that feel cohesive.
- Resellers — faster preparation of catalogue photos.
- Makers and creators — transparent assets for shops, posts and design tools.

Avoid claiming official integration with Amazon, Etsy, Shopify or any marketplace unless an integration actually exists. “For marketplace listings” is fine; “integrates with Shopify” is not.

### Privacy block

**Headline:** Your product photos stay yours.

**Body:** SmartCutAI processes image pixels in your browser. The model is downloaded and cached on your device; your photo is not sent to a background-removal server.

Link to the Privacy page. Verify this statement against the deployed build and network smoke tests whenever processing architecture changes.

### Free vs VIP block

Until payment and entitlements are implemented, publish a transparent **“Free today / Premium collections coming next”** panel rather than a fake pricing table.

Suggested interim copy:
- **Free Studio** — Background removal, refinement, exports and the current free Scene collection.
- **Premium collections — Coming next** — Curated scene packs for studio, luxury, Moroccan and seasonal product photography.

When checkout is real, replace this with the tier matrix in §5 and working purchase/restore flows.

## 7. Implementation instructions for OpenHands

1. Read AGENTS.md, LANDING_PAGE_FACTS.md, README.md, docs/smart-scenes.md, relevant tests and current index.html before editing.
2. Inspect the live/current DOM and identify the actual landing-page sections. The page is largely authored in index.html; supporting behaviour is in src/features/landing/ and src/features/*.
3. Treat this file as the content/positioning brief, not permission to rewrite application logic.
4. Edit landing-page copy and section ordering only. Keep IDs, data attributes, ARIA relationships, event hooks, CTA selectors, tab selectors and all JS integration points intact.
5. Do not delete the Studio, Showcase, FAQ, Privacy, Legal Notices, accessibility or consent functionality.
6. Keep a concise “How it works” technical explanation and link to deeper model/benchmark documentation. Do not remove evidence that supports trust.
7. Update SEO metadata consistently: title, meta description, Open Graph, Twitter, JSON-LD description and feature list. Do not claim paid pricing, subscription, commercial licence, unlimited exports or unsupported features.
8. Ensure CTA labels accurately describe the action. “Open the free studio” must still launch the existing Studio.
9. Preserve all real demo images and before/after interactions. Prefer a new use-case narrative around existing assets over fabricated testimonials or invented customer logos.
10. If adding a pricing section, show only the free offer and clearly labelled upcoming premium collections until checkout and access control exist.
11. Check mobile layout, keyboard navigation, focus states, reduced motion, heading hierarchy and contrast.
12. Run npm run verify and the relevant browser tests. Do not report success unless commands actually pass.
13. Summarize changed sections, any factual claims re-verified, tests run and any content deliberately deferred.

### Acceptance criteria
- A first-time visitor understands the product and target audience in five seconds.
- The hero communicates product-photo value, privacy and a clear free CTA.
- Real outputs and real Studio capabilities are more prominent than architecture details.
- The page explains the free offer without implying that paid features are already purchasable.
- No current feature is described inaccurately; no new unsupported claim is introduced.
- Existing Studio interactions and accessibility hooks still work.
- SEO metadata matches the visible page.
- Verification is completed and reported honestly.

## 8. Market references (checked 2026-12-02)

Use these as directional references; competitor pricing/features can vary by country, platform, billing period and promotion.

- Photoroom plans and pricing: https://www.photoroom.com/pricing
  - Published tiers include Pro, Max and Ultra, with export allowances and AI-credit allowances separated from core editing tools.
- Photoroom plan explanations: https://help.photoroom.com/en/articles/6976012-what-are-photoroom-s-plans
  - Free is limited; Pro targets resellers/solopreneurs; higher tiers target more volume and advanced workflows.
- Photoroom export limits: https://help.photoroom.com/en/articles/15284788-export-limit
  - Exports are quota-based and batch exports count per image.
- remove.bg pricing: https://www.remove.bg/pricing/
  - Offers subscriptions and pay-as-you-go credit purchases.
- remove.bg free vs subscription vs pay-as-you-go: https://www.remove.bg/help/a/what-is-the-difference-between-the-free-plan-subscription-and-pay-as-you-go
  - Free web previews are low resolution; subscriptions and one-off credits serve different usage patterns.
- Canva pricing: https://www.canva.com/pricing/
  - Background removal is part of the broader paid creative toolset.
- Canva Background Remover help: https://www.canva.com/help/background-remover/
  - Background Remover is included with paid plans.

---

**Strategic decision:** SmartCutAI should win on a generous private free editor, then earn revenue from distinctive premium product-scene collections and recurring professional workflow improvements. Do not turn the basic cut-out into a credit meter.
