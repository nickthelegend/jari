# Pumasi art direction

Pumasi (품앗이) is the Korean village custom of trading labour: you help with my harvest, I help with yours. The art
treats each feature as a crafted object on a scholar's table: glazed Joseon porcelain painted in cobalt, with kaki
(persimmon) glaze only where money or surplus is, and a touch of celadon where something passed.

## Style line (used for every image)
Original premium 3D still-life render, one matching set. Material: glazed Joseon white porcelain (soft milky ivory
glaze, gentle satin sheen) with hand-painted cobalt-blue underglaze brushwork (#2147b0 to #163591), accents only in
glossy kaki persimmon-orange glaze (#e0582a) and a little pale celadon green (#8fbfa8); darkest details deep ink navy
(#0e1f4a). Light: soft diffuse north-window daylight from the upper left, cool gentle bounce, soft contact shading, no
harsh speculars, no glow, no bloom. Angle: three-quarter view from slightly above. Calm, crafted, museum-catalogue
clean. No glass, no chrome, no neon, no clay or cartoon faces, no purple. One complete centred subject with at least
12 percent empty margin. "transparent" files: genuine alpha, no floor or shadow. "on hanji" files: flat warm hanji
mulberry-paper background (#ebe5d6) with faint fibres.

## Where it comes from (takes)
- Material and palette: smarterpatterns (cobalt print patterns on white), the hanji / porcelain direction checked with
  `pick.py check` (no clash), kaki accent from m66-02's single orange money colour.
- One object per cell, centred, alone on a flat field: bee.computer colour blocks, w131-style bento cells.
- Light and angle: soft studio daylight, three-quarter from above, so the set reads as one catalogue.
- Never copied: no reference artwork, logo, render or copy is reproduced.

## Files (sources here, WebP in `webp/`, WebP copied into `packages/web/public/art/`)
| File | Size | Use |
|---|---|---|
| hero-exchange | 1536x1024, alpha | Landing hero: two porcelain hands pass a kaki work token |
| bento-escrow | 1024, alpha | Bento cell + /jobs header: three-tier box = milestone tranches |
| bento-surplus | 1024, alpha | Bento cell + /swap: token split kaki/cobalt = user/solver surplus |
| bento-royalty | 1024, alpha | Bento cell + /plans: dropper pours a kaki drop = royalty on every settle |
| bento-budget | 1024, alpha | Bento cell + /budget: gauge box with a tassel pull = caps + Revoke |
| bento-reputation | 1024, alpha | Bento cell + /market: rising banded cylinders + celadon bead |
| empty-bench | 1536x1024, on hanji | Empty state for /jobs and /proof |
| empty-bowl | 1024, on hanji | Empty state for bid ladder and receipts |
| og-still | 1536x1024, on hanji | OG card base (crop 1200x630, title set in HTML/OG renderer, never baked in) |
| tex-hanji | 1024 (WebP at 512), on hanji | Tileable paper texture at ~8% on the landing background |
| og-card-1200x630 | 1200x630 (.webp + .jpg) | Ready OG base cropped from og-still; left 55% empty for the title |

## Rules
- Kaki appears only on value (tokens, drops, surplus). Celadon only on pass/success. Cobalt is the ink.
- Art never carries text or numbers; every number on screen is live testnet data.
- Under `prefers-reduced-motion` art does not float; otherwise at most a 4px, 6s ease-in-out float on the hero object.
- Each WebP under 400 KB; transparent ones keep alpha (`cwebp -alpha_q 90`).

## Batch record
- 2026-12-17 batch 1 (gpt-6.2-astra via assets-codex.sh): all 10 passed the contact sheet on the first round (transparent files have real alpha 0–255, clean edges on hanji and on black); no regenerations needed. Prompts in prompts.md, log in codex.log.

## Where each file is used in packages/web
| File | Used in |
|---|---|
| hero-exchange.webp | `/` hero (src/routes/Landing.tsx, `.hero-object`), 4px / 6 s float, off under reduced motion |
| bento-escrow.webp | `/` bento cell "Escrow" (links to /jobs) |
| bento-surplus.webp | `/` bento cell "Solver jobs" (links to /swap) |
| bento-royalty.webp | `/` bento cell "Resale" (links to /plans) |
| bento-budget.webp | `/` bento cell "Budget" (links to /budget) |
| bento-reputation.webp | `/` bento cell "Reputation" (links to /market) |
| empty-bowl.webp | EmptyState default (src/ui/States.tsx): bid ladder, receipts, tables with no rows |
| empty-bench.webp | EmptyState on /jobs, /jobs/:id, /market/:address (unknown address), 404 |
| tex-hanji.webp | Paper texture behind the landing hero, the app preview and /app (multiply blend) |
| og-card-1200x630.jpg | `og:image` / `twitter:image` in packages/web/index.html |
| og-card-1200x630.webp | Same crop in WebP, kept for hosts that serve WebP OG images |

All files are under 130 KB. No Dribbble, Lapa or leader screenshot is in this repo; those stay outside it.
