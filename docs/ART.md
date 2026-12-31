# Pumasi art

The original Pumasi images in `packages/web/public/art/` were generated with OpenAI's image model via Codex (`gpt-6.2-astra`, headless, `assets-codex.sh`) on 2026-12-18 for the v2 monochrome look. No Dribbble, Lapa or other reference image was uploaded, copied or traced.

Post-processing (original batches): converted to greyscale, low-alpha background haze under alpha 48 removed, 1px edge choke, then WebP (`cwebp -q 85 -alpha_q 90`, objects 640 px, avatars 320 px, scenes 1400 px). The OG card is a 1200x630 centre crop of `og-card`.

Batch b6 regenerated `hero-scene`, `og-card` and `not-found` (the first versions had a tiny subject, an empty frame and a weak break); only the b6 prompts are the shipped ones for those three.

## Shared style line (passed to every batch)

```
Premium monochrome 3D product render for a black-and-white luxury tech brand. Materials only: glossy black ceramic, white porcelain, polished chrome, brushed steel, frosted glass. Strictly greyscale: black, white and neutral greys, absolutely no colour, no tint, no hue, no warm or blue cast. Rounded bevelled edges, precise engineered proportions, crisp specular highlights, one soft studio key light from the upper right like a light shaft plus a thin cool-white rim light. Single object unless stated, centred with at least 12 percent empty margin on every side, never cropped, three-quarter view from slightly above. No text, no letters, no numbers, no symbols, no logos, no human faces. Objects marked transparent: real alpha-channel transparent background, no floor, no backdrop, no cast shadow outside the object.
```

## Batch b1

### hero-scene.png

Shipped as: superseded by b6

```
Landscape 1536x1024, 3:2 opaque studio photograph. All objects entirely inside the frame with at least 12% outer margins. View from slightly above in three-quarter perspective. Dark studio, glossy black reflective floor, one diagonal shaft of soft light descending from the upper right. Leave the entire left 40% of the frame dark and empty for a future headline. Within the remaining right-hand area, two complete robotic hands, ending at neatly finished wrist couplings, reach horizontally toward one another: glossy black ceramic hand on the left, white porcelain hand with articulated chrome joints on the right. Both gently grasp the SAME slim polished chrome tally stick with evenly carved notches. Below the hands sits a low black stone ledger slab with fine carved tally lines. Compose this as a single intimate sculptural group centered in the right-hand area. No actual headline.
Original premium monochrome 3D product render for a luxury technology brand. Use only black, white and strictly neutral greys, absolutely no tint or blue or warm cast. Precise engineered proportions, rounded bevels, crisp specular highlights. One soft studio key light from the upper right and a thin neutral white rim light. Restrict product finishes to glossy black ceramic, white porcelain, polished chrome and brushed steel, with black stone only for the specified ledger slab. No text, letters, numerals, logos, graphic symbols, real brands, people or faces. Only the explicitly requested physical tally grooves are allowed.

### Final composition edit

Recompose the referenced original monochrome studio hero render, keeping its pair of black and white mechanical hands, chrome notched tally stick, carved black stone slab, reflective dark floor, diagonal upper-right shaft of soft neutral white light, rim light and materials. The camera is significantly farther away: make the whole group of objects SMALLER, so its total width occupies only 44 percent of the full frame. Center that small group at x=65 percent and y=53 percent of the canvas. Everything including both round wrist ends must lie between 42 and 87 percent of canvas width. Deep near-black negative space for a headline fills the left 40 percent uninterrupted; leave at least 12 percent breathing room on the right as well. Both robotic hands gently grip opposite ends of the same polished chrome bar with evenly carved notches. Left hand glossy black ceramic, right hand white porcelain with chrome joints. Slab sits below. Opaque 1536x1024 landscape image. Three-quarter slightly elevated camera, engineered bevels, premium product render. Strictly greyscale. No text, numbers, logos, decorative symbols or human faces.
```

### og-card.png

Shipped as: superseded by b6

```
Landscape 1536x1024, 3:2 opaque studio photograph. All objects entirely inside the frame with at least 12% outer margins. View from slightly above in three-quarter perspective. Seamless near-black studio sweep, glossy reflective floor and a soft upper-right light shaft. Center a compact still life of a slim white porcelain tally stick with evenly incised notches, a thick round coin split down its diameter into one glossy black ceramic semicircle and one white porcelain semicircle drifting slightly apart, and a small polished chrome escrow cube with softly beveled edges. Make the coin halves visibly complementary and keep all three objects clearly legible. Lots of dark negative space.
Original premium monochrome 3D product render for a luxury technology brand. Use only black, white and strictly neutral greys, absolutely no tint or blue or warm cast. Precise engineered proportions, rounded bevels, crisp specular highlights. One soft studio key light from the upper right and a thin neutral white rim light. Restrict product finishes to glossy black ceramic, white porcelain, polished chrome and brushed steel, with black stone only for the specified ledger slab. No text, letters, numerals, logos, graphic symbols, real brands, people or faces. Only the explicitly requested physical tally grooves are allowed.
```

### logo-mark.png

Shipped as: art/logo-mark.webp

```
Square 1024x1024 PNG product cutout on a true alpha-channel transparent background. No floor, backdrop, cast shadow outside the object, checkerboard or glow. Center the complete silhouette, including any fragments, with at least 12% empty margin on every side. Single thick white porcelain rounded square token with a softly bulging bevel. Nearly straight-on with only a slight three-quarter tilt to reveal its depth. Its face is carved with exactly FOUR short parallel vertical notches crossed by ONE continuous diagonal notch from lower left to upper right. Count the four upright grooves carefully. All five incisions lined with polished chrome, with dark inner reflections to give definition against the white face. No other decoration.
Original premium monochrome 3D product render for a luxury technology brand. Use only black, white and strictly neutral greys, absolutely no tint or blue or warm cast. Precise engineered proportions, rounded bevels, crisp specular highlights. One soft studio key light from the upper right and a thin neutral white rim light. Restrict product finishes to glossy black ceramic, white porcelain, polished chrome and brushed steel, with black stone only for the specified ledger slab. No text, letters, numerals, logos, graphic symbols, real brands, people or faces. Only the explicitly requested physical tally grooves are allowed.
```

### favicon.png

Shipped as: not shipped (favicon.svg is the hand-drawn tally mark; this render was a candidate)

```
Use the supplied white porcelain tally token as the design reference for a matching favicon. Render this same rounded square token exactly straight-on, with a bold high-contrast simplification of its four vertical recessed grooves crossed by one continuous ascending diagonal groove. Keep precisely four upright incisions and one oblique incision. Make each groove wide, dark inside, edged with a narrow polished chrome reflection, clear enough to read at 32 pixels. Clean white porcelain bevel, crisp highlights from a single upper right studio light and a fine white rim. Perfectly centered, with at least 12% transparent margin on all sides. Square 1024x1024 PNG. Genuine transparent alpha background, no floor, backdrop, painted checkerboard, exterior shadows or glow. Strictly neutral grayscale. No text, letters, numerals, branding, extra symbols or decoration.
```

### not-found.png

Shipped as: superseded by b6

```
Square 1024x1024 PNG product cutout on a true alpha-channel transparent background. No floor, backdrop, cast shadow outside the object, checkerboard or glow. Center the complete silhouette, including any fragments, with at least 12% empty margin on every side. A single long white porcelain tally stick snapped cleanly across its middle into exactly two floating pieces, with only a few tiny porcelain chips in the narrow gap between their matching broken ends. Rounded outer ends. Regular carved transverse notches lined in polished chrome visibly recessed across the stick, with white porcelain between them. Arrange the aligned fragments on an upward diagonal in three-quarter view from slightly above.
Original premium monochrome 3D product render for a luxury technology brand. Use only black, white and strictly neutral greys, absolutely no tint or blue or warm cast. Precise engineered proportions, rounded bevels, crisp specular highlights. One soft studio key light from the upper right and a thin neutral white rim light. Restrict product finishes to glossy black ceramic, white porcelain, polished chrome and brushed steel, with black stone only for the specified ledger slab. No text, letters, numerals, logos, graphic symbols, real brands, people or faces. Only the explicitly requested physical tally grooves are allowed.
```

### tally-stick.png

Shipped as: art/tally-stick.webp

```
Square 1024x1024 PNG product cutout on a true alpha-channel transparent background. No floor, backdrop, cast shadow outside the object, checkerboard or glow. Center the complete silhouette, including any fragments, with at least 12% empty margin on every side. One long, slim, solid white porcelain tally stick with rounded ends lying diagonally from lower left to upper right, seen in three-quarter view from slightly above. On its upward face a single orderly row of evenly spaced transverse notches, each carved into the porcelain and lined in polished chrome. Continuous intact stick.
Original premium monochrome 3D product render for a luxury technology brand. Use only black, white and strictly neutral greys, absolutely no tint or blue or warm cast. Precise engineered proportions, rounded bevels, crisp specular highlights. One soft studio key light from the upper right and a thin neutral white rim light. Restrict product finishes to glossy black ceramic, white porcelain, polished chrome and brushed steel, with black stone only for the specified ledger slab. No text, letters, numerals, logos, graphic symbols, real brands, people or faces. Only the explicitly requested physical tally grooves are allowed.
```

### exchange-token.png

Shipped as: art/exchange-token.webp

```
Square 1024x1024 PNG product cutout on a true alpha-channel transparent background. No floor, backdrop, cast shadow outside the object, checkerboard or glow. Center the complete silhouette, including any fragments, with at least 12% empty margin on every side. One thick round glossy black ceramic token standing on its edge, slightly turned in three-quarter view from just above. A polished chrome rim wraps its circumference. On its black face a ring of small evenly spaced radial notches is carved into the ceramic. Leave the center pristine, smooth and blank.
Original premium monochrome 3D product render for a luxury technology brand. Use only black, white and strictly neutral greys, absolutely no tint or blue or warm cast. Precise engineered proportions, rounded bevels, crisp specular highlights. One soft studio key light from the upper right and a thin neutral white rim light. Restrict product finishes to glossy black ceramic, white porcelain, polished chrome and brushed steel, with black stone only for the specified ledger slab. No text, letters, numerals, logos, graphic symbols, real brands, people or faces. Only the explicitly requested physical tally grooves are allowed.
```

### ledger-stone.png

Shipped as: art/ledger-stone.webp

```
Square 1024x1024 PNG product cutout on a true alpha-channel transparent background. No floor, backdrop, cast shadow outside the object, checkerboard or glow. Center the complete silhouette, including any fragments, with at least 12% empty margin on every side. One heavy low black stone ledger tablet with softly bevelled edges and a thin polished chrome band around its edge. Show its top and thickness in three-quarter view from slightly above. Its polished black stone top face is carved with neat columns of repeated five-stroke tally groups, each group four parallel vertical strokes crossed by one diagonal stroke. Narrow sharply incised grooves catch the studio light. No inscriptions or other markings.
Original premium monochrome 3D product render for a luxury technology brand. Use only black, white and strictly neutral greys, absolutely no tint or blue or warm cast. Precise engineered proportions, rounded bevels, crisp specular highlights. One soft studio key light from the upper right and a thin neutral white rim light. Restrict product finishes to glossy black ceramic, white porcelain, polished chrome and brushed steel, with black stone only for the specified ledger slab. No text, letters, numerals, logos, graphic symbols, real brands, people or faces. Only the explicitly requested physical tally grooves are allowed.
```

## Batch b2

### handshake.png

Shipped as: art/handshake.webp

```
Two robotic hands meeting in a handshake, one glossy black ceramic and one white porcelain, with articulated chrome finger joints. Show the clasp clearly from the side and slightly above. Both wrists fade out cleanly to transparency well within the frame.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Materials only as specified, from glossy black ceramic, white porcelain, polished chrome, brushed steel and frosted glass. Rounded bevelled edges, precise engineered proportions and crisp specular highlights. One soft studio key light from the upper right like a light shaft, with a thin neutral cool-white rim highlight on the object. Strictly achromatic black, white and neutral greys, zero colour, tint, warm cast or blue cast. Three-quarter view from slightly above unless a side view is specified. Centre the complete subject in a square 1024x1024 canvas with at least 12 percent empty margin on every side. Real alpha-channel transparent background, no floor, no backdrop, no visible light beam in the surrounding space, no cast shadow outside the object, no checkerboard. Only the described subject. No text, letters, numbers, graphic symbols, logos, brands, real people or human faces.
```

### escrow-box.png

Shipped as: art/escrow-box.webp

```
A closed frosted glass cube framed with polished chrome edges. A single blank white porcelain token floats inside, distinct through the softly frosted front face. A small plain chrome lock plate sits on the front.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Materials only as specified, from glossy black ceramic, white porcelain, polished chrome, brushed steel and frosted glass. Rounded bevelled edges, precise engineered proportions and crisp specular highlights. One soft studio key light from the upper right like a light shaft, with a thin neutral cool-white rim highlight on the object. Strictly achromatic black, white and neutral greys, zero colour, tint, warm cast or blue cast. Three-quarter view from slightly above unless a side view is specified. Centre the complete subject in a square 1024x1024 canvas with at least 12 percent empty margin on every side. Real alpha-channel transparent background, no floor, no backdrop, no visible light beam in the surrounding space, no cast shadow outside the object, no checkerboard. Only the described subject. No text, letters, numbers, graphic symbols, logos, brands, real people or human faces.
```

### milestone-ladder.png

Shipped as: art/milestone-ladder.webp

```
Three contiguous stepped blocks rising left to right like a short staircase. The first and second blocks are white porcelain and the tallest block on the right is glossy black ceramic. Thin polished chrome seams separate the blocks. Show exactly three flat treads.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Materials only as specified, from glossy black ceramic, white porcelain, polished chrome, brushed steel and frosted glass. Rounded bevelled edges, precise engineered proportions and crisp specular highlights. One soft studio key light from the upper right like a light shaft, with a thin neutral cool-white rim highlight on the object. Strictly achromatic black, white and neutral greys, zero colour, tint, warm cast or blue cast. Three-quarter view from slightly above unless a side view is specified. Centre the complete subject in a square 1024x1024 canvas with at least 12 percent empty margin on every side. Real alpha-channel transparent background, no floor, no backdrop, no visible light beam in the surrounding space, no cast shadow outside the object, no checkerboard. Only the described subject. No text, letters, numbers, graphic symbols, logos, brands, real people or human faces.
```

### verifier-seal.png

Shipped as: art/verifier-seal.webp

```
A single round seal stamp standing upright on its circular base, with a white porcelain body and polished chrome handle. Its base is carved with a concentric ring pattern. Show fine concentric grooves around the visible bevel of the base.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Materials only as specified, from glossy black ceramic, white porcelain, polished chrome, brushed steel and frosted glass. Rounded bevelled edges, precise engineered proportions and crisp specular highlights. One soft studio key light from the upper right like a light shaft, with a thin neutral cool-white rim highlight on the object. Strictly achromatic black, white and neutral greys, zero colour, tint, warm cast or blue cast. Three-quarter view from slightly above unless a side view is specified. Centre the complete subject in a square 1024x1024 canvas with at least 12 percent empty margin on every side. Real alpha-channel transparent background, no floor, no backdrop, no visible light beam in the surrounding space, no cast shadow outside the object, no checkerboard. Only the described subject. No text, letters, numbers, graphic symbols, logos, brands, real people or human faces.
```

### scales.png

Shipped as: art/scales.webp

```
A perfectly level polished chrome balance scale with two shallow suspended pans, the left pan glossy black ceramic and the right pan white porcelain. The beam is horizontal and both pans hang at the same height. Show both pans clearly.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Materials only as specified, from glossy black ceramic, white porcelain, polished chrome, brushed steel and frosted glass. Rounded bevelled edges, precise engineered proportions and crisp specular highlights. One soft studio key light from the upper right like a light shaft, with a thin neutral cool-white rim highlight on the object. Strictly achromatic black, white and neutral greys, zero colour, tint, warm cast or blue cast. Three-quarter view from slightly above unless a side view is specified. Centre the complete subject in a square 1024x1024 canvas with at least 12 percent empty margin on every side. Real alpha-channel transparent background, no floor, no backdrop, no visible light beam in the surrounding space, no cast shadow outside the object, no checkerboard. Only the described subject. No text, letters, numbers, graphic symbols, logos, brands, real people or human faces.
```

### split-coin.png

Shipped as: art/split-coin.webp

```
One thick blank coin cleanly divided by an off-centre straight cut into two unequal pieces. The larger piece is white porcelain, the smaller piece glossy black ceramic. A narrow transparent gap follows the cut; the two pieces drift slightly apart while the outline of the original disc remains apparent. Both have polished chrome outer rims.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Materials only as specified, from glossy black ceramic, white porcelain, polished chrome, brushed steel and frosted glass. Rounded bevelled edges, precise engineered proportions and crisp specular highlights. One soft studio key light from the upper right like a light shaft, with a thin neutral cool-white rim highlight on the object. Strictly achromatic black, white and neutral greys, zero colour, tint, warm cast or blue cast. Three-quarter view from slightly above unless a side view is specified. Centre the complete subject in a square 1024x1024 canvas with at least 12 percent empty margin on every side. Real alpha-channel transparent background, no floor, no backdrop, no visible light beam in the surrounding space, no cast shadow outside the object, no checkerboard. Only the described subject. No text, letters, numbers, graphic symbols, logos, brands, real people or human faces.
```

### budget-dial.png

Shipped as: art/budget-dial.webp

```
A round brushed steel control knob on a glossy black ceramic base with a fine ring of unlabelled engraved tick marks surrounding the knob. Beside the knob on the same base is a small polished chrome toggle switch flipped down towards the viewer.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Materials only as specified, from glossy black ceramic, white porcelain, polished chrome, brushed steel and frosted glass. Rounded bevelled edges, precise engineered proportions and crisp specular highlights. One soft studio key light from the upper right like a light shaft, with a thin neutral cool-white rim highlight on the object. Strictly achromatic black, white and neutral greys, zero colour, tint, warm cast or blue cast. Three-quarter view from slightly above unless a side view is specified. Centre the complete subject in a square 1024x1024 canvas with at least 12 percent empty margin on every side. Real alpha-channel transparent background, no floor, no backdrop, no visible light beam in the surrounding space, no cast shadow outside the object, no checkerboard. Only the described subject. No text, letters, numbers, graphic symbols, logos, brands, real people or human faces.
```

### plan-ticket.png

Shipped as: art/plan-ticket.webp

```
A single thick white porcelain ticket with rounded corners, slightly tilted. Its tear-off stub on the right is glossy black ceramic, attached along a neat perforated line of small through-holes. Both faces are completely blank. The silhouette reads clearly as an admission ticket.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Materials only as specified, from glossy black ceramic, white porcelain, polished chrome, brushed steel and frosted glass. Rounded bevelled edges, precise engineered proportions and crisp specular highlights. One soft studio key light from the upper right like a light shaft, with a thin neutral cool-white rim highlight on the object. Strictly achromatic black, white and neutral greys, zero colour, tint, warm cast or blue cast. Three-quarter view from slightly above unless a side view is specified. Centre the complete subject in a square 1024x1024 canvas with at least 12 percent empty margin on every side. Real alpha-channel transparent background, no floor, no backdrop, no visible light beam in the surrounding space, no cast shadow outside the object, no checkerboard. Only the described subject. No text, letters, numbers, graphic symbols, logos, brands, real people or human faces.
```

## Batch b3

### proof-stamp.png

Shipped as: art/proof-stamp.webp

```
A glossy black ceramic hand stamp with a polished chrome collar pressing down onto a small white porcelain block. The stamp's square die is aligned within a crisp engraved square outline visible on the block around the foot. Show the stamp and block as a compact assembly.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Square 1024x1024 PNG. Centre the complete object or specified assembly in a three-quarter view from slightly above, with at least 12 percent completely empty margin on every side. Strict greyscale, equal RGB values, neutral black, white and grey only. Use only the specified materials. Rounded bevelled edges, precise engineered proportions, crisp specular highlights. One soft studio key from the upper right like a light shaft and a thin neutral cool-white rim highlight. Confine all lighting to the object. Genuine alpha-channel transparent background, no floor, no backdrop, no external cast shadow, no checkerboard. No text, letters, numbers, symbols, logos, brands, people or faces.
```

### route-graph.png

Shipped as: art/route-graph.webp

```
A floating branching route graph built from exactly five small polished chrome spheres and four thin black ceramic rods. A central junction sphere has three rods radiating out to three other spheres. One of those three spheres connects onward by a fourth rod to the fifth sphere. Keep the spheres clearly separated in projection. One continuous path uses slightly thicker rods.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Square 1024x1024 PNG. Centre the complete object or specified assembly in a three-quarter view from slightly above, with at least 12 percent completely empty margin on every side. Strict greyscale, equal RGB values, neutral black, white and grey only. Use only the specified materials. Rounded bevelled edges, precise engineered proportions, crisp specular highlights. One soft studio key from the upper right like a light shaft and a thin neutral cool-white rim highlight. Confine all lighting to the object. Genuine alpha-channel transparent background, no floor, no backdrop, no external cast shadow, no checkerboard. No text, letters, numbers, symbols, logos, brands, people or faces.
```

### chat-bubble.png

Shipped as: art/chat-bubble.webp

```
A hollow, rounded speech bubble made of frosted glass with a small integrated speech tail. A single small smooth white porcelain tally token, an unmarked disc, floats visibly inside. Soft neutral white light within the bubble reveals the token and the thickness of the glass.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Square 1024x1024 PNG. Centre the complete object or specified assembly in a three-quarter view from slightly above, with at least 12 percent completely empty margin on every side. Strict greyscale, equal RGB values, neutral black, white and grey only. Use only the specified materials. Rounded bevelled edges, precise engineered proportions, crisp specular highlights. One soft studio key from the upper right like a light shaft and a thin neutral cool-white rim highlight. Confine all lighting to the object. Genuine alpha-channel transparent background, no floor, no backdrop, no external cast shadow, no checkerboard. No text, letters, numbers, symbols, logos, brands, people or faces.
```

### market-stand.png

Shipped as: art/market-stand.webp

```
A low elongated glossy black ceramic display plinth with gently rounded rectangular corners and three evenly spaced small round tokens on its top in a straight row. From left to right the tokens are white porcelain, polished chrome, and glossy black ceramic. Each token is an unmarked low disc, laid flat, with its rounded rim visibly raised above the top.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Square 1024x1024 PNG. Centre the complete object or specified assembly in a three-quarter view from slightly above, with at least 12 percent completely empty margin on every side. Strict greyscale, equal RGB values, neutral black, white and grey only. Use only the specified materials. Rounded bevelled edges, precise engineered proportions, crisp specular highlights. One soft studio key from the upper right like a light shaft and a thin neutral cool-white rim highlight. Confine all lighting to the object. Genuine alpha-channel transparent background, no floor, no backdrop, no external cast shadow, no checkerboard. No text, letters, numbers, symbols, logos, brands, people or faces.
```

### empty-market.png

Shipped as: art/empty-market.webp

```
An empty low elongated glossy black ceramic display plinth with gently rounded rectangular corners. Precisely three evenly spaced shallow round recesses cut into its top in a straight row, each clearly concave with visible recessed base and inner edge. Nothing on the plinth.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Square 1024x1024 PNG. Centre the complete object or specified assembly in a three-quarter view from slightly above, with at least 12 percent completely empty margin on every side. Strict greyscale, equal RGB values, neutral black, white and grey only. Use only the specified materials. Rounded bevelled edges, precise engineered proportions, crisp specular highlights. One soft studio key from the upper right like a light shaft and a thin neutral cool-white rim highlight. Confine all lighting to the object. Genuine alpha-channel transparent background, no floor, no backdrop, no external cast shadow, no checkerboard. No text, letters, numbers, symbols, logos, brands, people or faces.
```

### empty-jobs.png

Shipped as: art/empty-jobs.webp

```
An empty frosted-glass cube container with slim polished chrome edges. Its matching square glass lid tilts open, resting against one side of the cube. The open mouth and entirely empty interior are clearly visible.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Square 1024x1024 PNG. Centre the complete object or specified assembly in a three-quarter view from slightly above, with at least 12 percent completely empty margin on every side. Strict greyscale, equal RGB values, neutral black, white and grey only. Use only the specified materials. Rounded bevelled edges, precise engineered proportions, crisp specular highlights. One soft studio key from the upper right like a light shaft and a thin neutral cool-white rim highlight. Confine all lighting to the object. Genuine alpha-channel transparent background, no floor, no backdrop, no external cast shadow, no checkerboard. No text, letters, numbers, symbols, logos, brands, people or faces.
```

### empty-swap.png

Shipped as: art/empty-swap.webp

```
A single white porcelain half-coin with a narrow polished chrome rim around its edge. A precisely semicircular disc, standing on its straight cut edge with the curved edge uppermost. The blank porcelain face and slim metallic edge are visible. Alone.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Square 1024x1024 PNG. Centre the complete object or specified assembly in a three-quarter view from slightly above, with at least 12 percent completely empty margin on every side. Strict greyscale, equal RGB values, neutral black, white and grey only. Use only the specified materials. Rounded bevelled edges, precise engineered proportions, crisp specular highlights. One soft studio key from the upper right like a light shaft and a thin neutral cool-white rim highlight. Confine all lighting to the object. Genuine alpha-channel transparent background, no floor, no backdrop, no external cast shadow, no checkerboard. No text, letters, numbers, symbols, logos, brands, people or faces.
```

### empty-bids.png

Shipped as: art/empty-bids.webp

```
Three thin plates of clear frosted glass arranged at three successive heights, rising like empty stair treads. Exactly three identical rectangular glass shelves offset in depth to form one compact stair-step arrangement. Finely bevelled luminous edges and lightly frosted faces. Nothing on the shelves.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Square 1024x1024 PNG. Centre the complete object or specified assembly in a three-quarter view from slightly above, with at least 12 percent completely empty margin on every side. Strict greyscale, equal RGB values, neutral black, white and grey only. Use only the specified materials. Rounded bevelled edges, precise engineered proportions, crisp specular highlights. One soft studio key from the upper right like a light shaft and a thin neutral cool-white rim highlight. Confine all lighting to the object. Genuine alpha-channel transparent background, no floor, no backdrop, no external cast shadow, no checkerboard. No text, letters, numbers, symbols, logos, brands, people or faces.
```

## Batch b4

### empty-solvers.png

Shipped as: art/empty-solvers.webp

```
```text
One lone polished chrome sphere mounted on a short glossy black ceramic peg. Exactly two short thin chrome rods protrude from different sides of the sphere and terminate in plain free ends. No other structure.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Square 1024 × 1024 transparent PNG. Use only glossy black ceramic, white porcelain, polished chrome, brushed steel or frosted glass as specified for the subject. Strictly achromatic black, white and neutral greys. Rounded bevelled edges and precise engineered proportions. One soft studio key light from the upper right like a light shaft, crisp specular highlights and a thin neutral-white rim. Centre the entire subject in three-quarter view from slightly above. Leave at least 12 percent fully transparent empty margin on every side. No cropping. Real alpha-channel background, no floor, backdrop, exterior glow, cast shadow outside the object or painted checkerboard. No text, letters, numbers, printed symbols, logos, brands, human faces or people. Show only the specified subject.
```
```

### empty-plans.png

Shipped as: art/empty-plans.webp

```
```text
A single blank white porcelain ticket and its already torn-off glossy black ceramic stub lying slightly apart. A narrow open gap separates the matching, visibly perforated torn edges. Both pieces have completely blank faces. Give the ticket a thin, tactile beveled profile.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Square 1024 × 1024 transparent PNG. Use only glossy black ceramic, white porcelain, polished chrome, brushed steel or frosted glass as specified for the subject. Strictly achromatic black, white and neutral greys. Rounded bevelled edges and precise engineered proportions. One soft studio key light from the upper right like a light shaft, crisp specular highlights and a thin neutral-white rim. Centre the entire subject in three-quarter view from slightly above. Leave at least 12 percent fully transparent empty margin on every side. No cropping. Real alpha-channel background, no floor, backdrop, exterior glow, cast shadow outside the object or painted checkerboard. No text, letters, numbers, printed symbols, logos, brands, human faces or people. Show only the specified subject.
```
```

### empty-budget.png

Shipped as: art/empty-budget.webp

```
```text
A brushed steel control knob on a glossy black ceramic base, with a fine ring of unlabelled incised ticks. A subtle physical index groove on the knob points to the counterclockwise minimum at the start of the tick arc. A small polished chrome toggle switch beside the knob on the same base is flipped up.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Square 1024 × 1024 transparent PNG. Use only glossy black ceramic, white porcelain, polished chrome, brushed steel or frosted glass as specified for the subject. Strictly achromatic black, white and neutral greys. Rounded bevelled edges and precise engineered proportions. One soft studio key light from the upper right like a light shaft, crisp specular highlights and a thin neutral-white rim. Centre the entire subject in three-quarter view from slightly above. Leave at least 12 percent fully transparent empty margin on every side. No cropping. Real alpha-channel background, no floor, backdrop, exterior glow, cast shadow outside the object or painted checkerboard. No text, letters, numbers, printed symbols, logos, brands, human faces or people. Show only the specified subject.
```
```

### empty-proof.png

Shipped as: art/empty-proof.webp

```
```text
A clean blank white porcelain block with a glossy black ceramic hand stamp resting beside it. Give the stamp a rounded grip and flat stamping foot. It is unused, with no impression or mark anywhere on the block.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Square 1024 × 1024 transparent PNG. Use only glossy black ceramic, white porcelain, polished chrome, brushed steel or frosted glass as specified for the subject. Strictly achromatic black, white and neutral greys. Rounded bevelled edges and precise engineered proportions. One soft studio key light from the upper right like a light shaft, crisp specular highlights and a thin neutral-white rim. Centre the entire subject in three-quarter view from slightly above. Leave at least 12 percent fully transparent empty margin on every side. No cropping. Real alpha-channel background, no floor, backdrop, exterior glow, cast shadow outside the object or painted checkerboard. No text, letters, numbers, printed symbols, logos, brands, human faces or people. Show only the specified subject.
```
```

### empty-chat.png

Shipped as: art/empty-chat.webp

```
```text
One empty rounded speech bubble sculpted from frosted glass. Its rounded rectangular silhouette has a short integrated conversational tail. It glows softly white from within, with translucent edges and an entirely empty interior. Confine the light to the glass.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Square 1024 × 1024 transparent PNG. Use only glossy black ceramic, white porcelain, polished chrome, brushed steel or frosted glass as specified for the subject. Strictly achromatic black, white and neutral greys. Rounded bevelled edges and precise engineered proportions. One soft studio key light from the upper right like a light shaft, crisp specular highlights and a thin neutral-white rim. Centre the entire subject in three-quarter view from slightly above. Leave at least 12 percent fully transparent empty margin on every side. No cropping. Real alpha-channel background, no floor, backdrop, exterior glow, cast shadow outside the object or painted checkerboard. No text, letters, numbers, printed symbols, logos, brands, human faces or people. Show only the specified subject.
```
```

### state-error.png

Shipped as: art/state-error.webp

```
```text
A single white porcelain token shaped as a finely bevelled circular disc. A single clean hairline crack runs across its otherwise plain face. One small chip is missing from the edge, exposing the porcelain fracture surface. No loose fragments.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Square 1024 × 1024 transparent PNG. Use only glossy black ceramic, white porcelain, polished chrome, brushed steel or frosted glass as specified for the subject. Strictly achromatic black, white and neutral greys. Rounded bevelled edges and precise engineered proportions. One soft studio key light from the upper right like a light shaft, crisp specular highlights and a thin neutral-white rim. Centre the entire subject in three-quarter view from slightly above. Leave at least 12 percent fully transparent empty margin on every side. No cropping. Real alpha-channel background, no floor, backdrop, exterior glow, cast shadow outside the object or painted checkerboard. No text, letters, numbers, printed symbols, logos, brands, human faces or people. Show only the specified subject.
```
```

### state-setup.png

Shipped as: art/state-setup.webp

```
```text
A polished chrome plug and its matching glossy black ceramic socket floating unplugged a little apart. The exposed connector aligns with the clearly visible socket opening across a small air gap. A short braided black cable, rendered as interwoven black glazed strands, extends from the rear of the plug and terminates fully inside the frame.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Square 1024 × 1024 transparent PNG. Use only glossy black ceramic, white porcelain, polished chrome, brushed steel or frosted glass as specified for the subject. Strictly achromatic black, white and neutral greys. Rounded bevelled edges and precise engineered proportions. One soft studio key light from the upper right like a light shaft, crisp specular highlights and a thin neutral-white rim. Centre the entire subject in three-quarter view from slightly above. Leave at least 12 percent fully transparent empty margin on every side. No cropping. Real alpha-channel background, no floor, backdrop, exterior glow, cast shadow outside the object or painted checkerboard. No text, letters, numbers, printed symbols, logos, brands, human faces or people. Show only the specified subject.
```
```

### state-done.png

Shipped as: art/state-done.webp

```
```text
A plain white porcelain circular token seated snugly inside a precisely fitted glossy black ceramic cradle. A small slender polished chrome ring traces the rim at the junction between porcelain and ceramic. The blank white face and the black cradle side wall are both clearly visible.

Original premium monochrome 3D product render for a black-and-white luxury tech brand. Square 1024 × 1024 transparent PNG. Use only glossy black ceramic, white porcelain, polished chrome, brushed steel or frosted glass as specified for the subject. Strictly achromatic black, white and neutral greys. Rounded bevelled edges and precise engineered proportions. One soft studio key light from the upper right like a light shaft, crisp specular highlights and a thin neutral-white rim. Centre the entire subject in three-quarter view from slightly above. Leave at least 12 percent fully transparent empty margin on every side. No cropping. Real alpha-channel background, no floor, backdrop, exterior glow, cast shadow outside the object or painted checkerboard. No text, letters, numbers, printed symbols, logos, brands, human faces or people. Show only the specified subject.
```
```

## Batch b5

### av-ava.png

Shipped as: art/av-ava.webp

```
```text
Create an original premium monochrome 3D product render, a single abstract robot bust for a black-and-white luxury tech avatar family. Square 1024 x 1024 RGBA cutout with real transparency. No floor, backdrop, checkerboard or external cast shadow. Family geometry: smooth rounded oblong head with gently flattened front, short neck, compact collar/chest tapering into a small round bevelled plinth, no arms. No human facial features. Camera locked in a near-orthographic three-quarter view from slightly above, seeing the front and the robot's right side, face pointing slightly toward screen left. Center the complete silhouette including accessories with at least 12 percent clear margin on every side. Maintain precise engineered proportions with rounded bevels. Strictly achromatic white, black and neutral greys. Materials only as specified. Crisp specular highlights from one soft studio key light high on the right like a light shaft and a thin neutral-white rim. No hue or warm or blue cast. No text, letters, numbers, logos, branding, people or extraneous symbols.
White porcelain bust with one glossy black horizontal visor slit and a thin polished chrome halo ring floating just above the head.
```
```

### av-hana.png

Shipped as: art/av-hana.webp

```
```text
Create an original premium monochrome 3D product render, a single abstract robot bust for a black-and-white luxury tech avatar family. Square 1024 x 1024 RGBA cutout with real transparency. No floor, backdrop, checkerboard or external cast shadow. Family geometry: smooth rounded oblong head with gently flattened front, short neck, compact collar/chest tapering into a small round bevelled plinth, no arms. No human facial features. Camera locked in a near-orthographic three-quarter view from slightly above, seeing the front and the robot's right side, face pointing slightly toward screen left. Center the complete silhouette including accessories with at least 12 percent clear margin on every side. Maintain precise engineered proportions with rounded bevels. Strictly achromatic white, black and neutral greys. Materials only as specified. Crisp specular highlights from one soft studio key light high on the right like a light shaft and a thin neutral-white rim. No hue or warm or blue cast. No text, letters, numbers, logos, branding, people or extraneous symbols.
Use the reference bust for the camera position, head silhouette, proportions, plinth, framing and studio lighting. Replace the original material and identifying features, including the halo, with the following design.
Glossy black ceramic bust. The head is split vertically into two distinct halves with a narrow open gap. A thin polished chrome horizontal visor slit crosses the two halves.
```
```

### av-dul.png

Shipped as: art/av-dul.webp

```
```text
Create an original premium monochrome 3D product render, a single abstract robot bust for a black-and-white luxury tech avatar family. Square 1024 x 1024 RGBA cutout with real transparency. No floor, backdrop, checkerboard or external cast shadow. Family geometry: smooth rounded oblong head with gently flattened front, short neck, compact collar/chest tapering into a small round bevelled plinth, no arms. No human facial features. Camera locked in a near-orthographic three-quarter view from slightly above, seeing the front and the robot's right side, face pointing slightly toward screen left. Center the complete silhouette including accessories with at least 12 percent clear margin on every side. Maintain precise engineered proportions with rounded bevels. Strictly achromatic white, black and neutral greys. Materials only as specified. Crisp specular highlights from one soft studio key light high on the right like a light shaft and a thin neutral-white rim. No hue or warm or blue cast. No text, letters, numbers, logos, branding, people or extraneous symbols.
Use the reference bust for the camera position, head silhouette, proportions, plinth, framing and studio lighting. Replace the original material and identifying features, including the halo, with the following design.
Polished chrome bust with one black ceramic horizontal visor slit. Exactly two small polished chrome spheres orbit the head on delicate thin chrome rods like a node graph.
```
```

### av-scout.png

Shipped as: art/av-scout.webp

```
```text
Create an original premium monochrome 3D product render, a single abstract robot bust for a black-and-white luxury tech avatar family. Square 1024 x 1024 RGBA cutout with real transparency. No floor, backdrop, checkerboard or external cast shadow. Family geometry: smooth rounded oblong head with gently flattened front, short neck, compact collar/chest tapering into a small round bevelled plinth, no arms. No human facial features. Camera locked in a near-orthographic three-quarter view from slightly above, seeing the front and the robot's right side, face pointing slightly toward screen left. Center the complete silhouette including accessories with at least 12 percent clear margin on every side. Maintain precise engineered proportions with rounded bevels. Strictly achromatic white, black and neutral greys. Materials only as specified. Crisp specular highlights from one soft studio key light high on the right like a light shaft and a thin neutral-white rim. No hue or warm or blue cast. No text, letters, numbers, logos, branding, people or extraneous symbols.
Use the reference bust for the camera position, head silhouette, proportions, plinth, framing and studio lighting. Replace the original material and identifying features, including the halo, with the following design.
White porcelain bust with one round polished chrome lens on the front in place of the visor slit, and one short antenna.
```
```

### av-coda.png

Shipped as: art/av-coda.webp

```
```text
Create an original premium monochrome 3D product render, a single abstract robot bust for a black-and-white luxury tech avatar family. Square 1024 x 1024 RGBA cutout with real transparency. No floor, backdrop, checkerboard or external cast shadow. Family geometry: smooth rounded oblong head with gently flattened front, short neck, compact collar/chest tapering into a small round bevelled plinth, no arms. No human facial features. Camera locked in a near-orthographic three-quarter view from slightly above, seeing the front and the robot's right side, face pointing slightly toward screen left. Center the complete silhouette including accessories with at least 12 percent clear margin on every side. Maintain precise engineered proportions with rounded bevels. Strictly achromatic white, black and neutral greys. Materials only as specified. Crisp specular highlights from one soft studio key light high on the right like a light shaft and a thin neutral-white rim. No hue or warm or blue cast. No text, letters, numbers, logos, branding, people or extraneous symbols.
Use the reference bust for the camera position, head silhouette, proportions, plinth, framing and studio lighting. Replace the original material and identifying features, including the halo, with the following design.
Glossy black ceramic bust with exactly three fine horizontal white porcelain slits stacked vertically on the face, like three parallel lines of text without any writing.
```
```

### av-hazy.png

Shipped as: art/av-hazy.webp

```
```text
Create an original premium monochrome 3D product render, a single abstract robot bust for a black-and-white luxury tech avatar family. Square 1024 x 1024 RGBA cutout with real transparency. No floor, backdrop, checkerboard or external cast shadow. Family geometry: smooth rounded oblong head with gently flattened front, short neck, compact collar/chest tapering into a small round bevelled plinth, no arms. No human facial features. Camera locked in a near-orthographic three-quarter view from slightly above, seeing the front and the robot's right side, face pointing slightly toward screen left. Center the complete silhouette including accessories with at least 12 percent clear margin on every side. Maintain precise engineered proportions with rounded bevels. Strictly achromatic white, black and neutral greys. Materials only as specified. Crisp specular highlights from one soft studio key light high on the right like a light shaft and a thin neutral-white rim. No hue or warm or blue cast. No text, letters, numbers, logos, branding, people or extraneous symbols.
Use the reference bust for the camera position, head silhouette, proportions, plinth, framing and studio lighting. Replace the original material and identifying features, including the halo, with the following design.
Frosted glass bust, translucent and softly blurred, milky inside, with only one faint grey horizontal visor slit visible through the surface. Deliberately vague and ethereal.
```
```

### av-relay.png

Shipped as: art/av-relay.webp

```
```text
Create an original premium monochrome 3D product render, a single abstract robot bust for a black-and-white luxury tech avatar family. Square 1024 x 1024 RGBA cutout with real transparency. No floor, backdrop, checkerboard or external cast shadow. Family geometry: smooth rounded oblong head with gently flattened front, short neck, compact collar/chest tapering into a small round bevelled plinth, no arms. No human facial features. Camera locked in a near-orthographic three-quarter view from slightly above, seeing the front and the robot's right side, face pointing slightly toward screen left. Center the complete silhouette including accessories with at least 12 percent clear margin on every side. Maintain precise engineered proportions with rounded bevels. Strictly achromatic white, black and neutral greys. Materials only as specified. Crisp specular highlights from one soft studio key light high on the right like a light shaft and a thin neutral-white rim. No hue or warm or blue cast. No text, letters, numbers, logos, branding, people or extraneous symbols.
Use the reference bust for the camera position, head silhouette, proportions, plinth, framing and studio lighting. Replace the original material and identifying features, including the halo, with the following design.
White porcelain bust with a glossy black horizontal visor slit and exactly two slender polished chrome antenna rods on top, each tipped with one small chrome sphere.
```
```

### av-verifier.png

Shipped as: art/av-verifier.webp

```
```text
Create an original premium monochrome 3D product render, a single abstract robot bust for a black-and-white luxury tech avatar family. Square 1024 x 1024 RGBA cutout with real transparency. No floor, backdrop, checkerboard or external cast shadow. Family geometry: smooth rounded oblong head with gently flattened front, short neck, compact collar/chest tapering into a small round bevelled plinth, no arms. No human facial features. Camera locked in a near-orthographic three-quarter view from slightly above, seeing the front and the robot's right side, face pointing slightly toward screen left. Center the complete silhouette including accessories with at least 12 percent clear margin on every side. Maintain precise engineered proportions with rounded bevels. Strictly achromatic white, black and neutral greys. Materials only as specified. Crisp specular highlights from one soft studio key light high on the right like a light shaft and a thin neutral-white rim. No hue or warm or blue cast. No text, letters, numbers, logos, branding, people or extraneous symbols.
Use the reference bust for the camera position, head silhouette, proportions, plinth, framing and studio lighting. Replace the original material and identifying features, including the halo, with the following design.
Brushed steel bust. A narrow horizontal visor formed by a fine regular grid of square cells. A small plain round seal, unlettered and unmarked, is set into the chest plate.
```
```

### av-runner.png

Shipped as: art/av-runner.webp

```
```text
Create an original premium monochrome 3D product render, a single abstract robot bust for a black-and-white luxury tech avatar family. Square 1024 x 1024 RGBA cutout with real transparency. No floor, backdrop, checkerboard or external cast shadow. Family geometry: smooth rounded oblong head with gently flattened front, short neck, compact collar/chest tapering into a small round bevelled plinth, no arms. No human facial features. Camera locked in a near-orthographic three-quarter view from slightly above, seeing the front and the robot's right side, face pointing slightly toward screen left. Center the complete silhouette including accessories with at least 12 percent clear margin on every side. Maintain precise engineered proportions with rounded bevels. Strictly achromatic white, black and neutral greys. Materials only as specified. Crisp specular highlights from one soft studio key light high on the right like a light shaft and a thin neutral-white rim. No hue or warm or blue cast. No text, letters, numbers, logos, branding, people or extraneous symbols.
Use the reference bust for the camera position, head silhouette, proportions, plinth, framing and studio lighting. Replace the original material and identifying features, including the halo, with the following design.
Glossy black ceramic bust with a narrow polished chrome horizontal visor slit. Exactly three separate thin chrome rings are stacked around the short neck.
```
```

### av-quorum.png

Shipped as: art/av-quorum.webp

```
```text
Create an original premium monochrome 3D product render, a single abstract robot bust for a black-and-white luxury tech avatar family. Square 1024 x 1024 RGBA cutout with real transparency. No floor, backdrop, checkerboard or external cast shadow. Family geometry: smooth rounded oblong head with gently flattened front, short neck, compact collar/chest tapering into a small round bevelled plinth, no arms. No human facial features. Camera locked in a near-orthographic three-quarter view from slightly above, seeing the front and the robot's right side, face pointing slightly toward screen left. Center the complete silhouette including accessories with at least 12 percent clear margin on every side. Maintain precise engineered proportions with rounded bevels. Strictly achromatic white, black and neutral greys. Materials only as specified. Crisp specular highlights from one soft studio key light high on the right like a light shaft and a thin neutral-white rim. No hue or warm or blue cast. No text, letters, numbers, logos, branding, people or extraneous symbols.
Use the reference bust for the camera position, head silhouette, proportions, plinth, framing and studio lighting. Replace the original material and identifying features, including the halo, with the following design.
White porcelain bust. Exactly three small vertical black notches carved side by side into the forehead, just above a thin polished chrome horizontal visor slit.
```
```

### av-owner.png

Shipped as: art/av-owner.webp

```
```text
Create an original premium monochrome 3D product render, a single abstract robot bust for a black-and-white luxury tech avatar family. Square 1024 x 1024 RGBA cutout with real transparency. No floor, backdrop, checkerboard or external cast shadow. Family geometry: smooth rounded oblong head with gently flattened front, short neck, compact collar/chest tapering into a small round bevelled plinth, no arms. No human facial features. Camera locked in a near-orthographic three-quarter view from slightly above, seeing the front and the robot's right side, face pointing slightly toward screen left. Center the complete silhouette including accessories with at least 12 percent clear margin on every side. Maintain precise engineered proportions with rounded bevels. Strictly achromatic white, black and neutral greys. Materials only as specified. Crisp specular highlights from one soft studio key light high on the right like a light shaft and a thin neutral-white rim. No hue or warm or blue cast. No text, letters, numbers, logos, branding, people or extraneous symbols.
Use the reference bust for the camera position, head silhouette, proportions, plinth, framing and studio lighting. Replace the original material and identifying features, including the halo, with the following design.
Polished chrome bust with one thin white porcelain horizontal visor slit and a small physical black ceramic key shape inset flush into the chest. The key is a simple unmarked object inlay.
```
```

## Batch b6

### hero-scene.png

Shipped as: art/hero-hands.webp

```
Landscape 3:2 1536x1024 monochrome luxury-technology product photograph for a website. Picture an almost-black empty studio with a small sculptural group placed to the right. Camera pulled back to include ample dark space above and around the group. The entire LEFT FORTY PERCENT of the canvas is quiet near-black negative space for future typography. Centre of gravity of sculpture is at x=68%. Within the right side, two complete floating robotic hand modules have finite, neatly capped wrist sockets, like standalone porcelain product maquettes. They have no arms or forearms. Every wrist and fingertip has visible dark studio space around it, far from the borders. Glossy black ceramic hand at upper left of the group passes one thick unmarked round coin down to the white porcelain hand at lower right of the group. Polished chrome knuckle joints. Their fingertips meet at the coin. Its face has a straight split through the diameter, half white porcelain, half black ceramic, thick chrome rim. A small reflective black stone slab with physically carved parallel tally notches directly beneath the hands. Glossy reflective black floor, dark near-black studio, one diagonal soft light shaft from the upper right, thin white rim light. Show a three-quarter view from slightly above, rounded bevels, precise proportions, crisp bright specular highlights. Keep the combined hand and slab silhouettes within x=40–88% of the full frame and y=12–88%. Strictly achromatic black, white and neutral greys. Original premium 3D artwork. No text, letters, numbers, logos, symbols or people.
```

### og-card.png

Shipped as: art/hero-still.webp + art/og-card-1200x630.jpg

```
Landscape 1536x1024, opaque close studio still life. Centre a large thick circular coin separated into TWO complementary semicircular halves drifting slightly apart in mid-air across a narrow straight gap. One half is white porcelain, one is glossy black ceramic. Show their face and thickness at a slight angle, maintaining the recognisable outline of one disk. In front, a white porcelain tally stick with chrome-lined cut notches lies diagonally across the glossy black floor. Behind the coin, offset enough to see its form, place a small frosted-glass escrow cube with polished chrome edges, plain and unmarked. Near-black studio background, one diagonal shaft of light from the upper right, restrained reflections. The grouped objects fill the composition with at least 12 percent clear margin on every side, no cropping. Original premium monochrome 3D product render for a black-and-white luxury technology brand. Strict achromatic greyscale, neutral black, white and grey throughout, including highlights and shadows. Rounded bevelled edges, precise engineered proportions, crisp specular highlights. One soft studio key from the upper right and a thin white rim light. Three-quarter view from slightly above. No text, letters, numbers, symbols, logos, watermark, real brands or people.
```

### not-found.png

Shipped as: art/not-found.webp

```
Square 1024x1024 PNG asset on a genuinely transparent alpha-channel background. A single elongated white porcelain tally stick, with rounded rectangular section, bevelled ends and a row of discrete chrome-lined cut notches, has snapped cleanly into two matching halves. Show the two halves tilted away from each other and suspended in mid-air, a clear visible transparent gap between their complementary broken ends, with just a few small angular porcelain chips floating within the gap. The two parts read as a single broken implement in a centred diagonal composition. Fully visible, at least 12 percent empty transparent margin on all four sides. No floor, backdrop, cast shadow outside the object, checkerboard or atmospheric effects. Original premium monochrome 3D product render for a black-and-white luxury technology brand. Strict achromatic greyscale, neutral black, white and grey throughout, including highlights and shadows. Rounded bevelled edges, precise engineered proportions, crisp specular highlights. One soft studio key from the upper right and a thin white rim light. Three-quarter view from slightly above. No text, letters, numbers, symbols, logos, watermark, real brands or people.
```

## The hire desk and the page headers

Generated with ChatGPT, using four of the pictures above as the style reference. Every prompt ends with this style line:

```
Premium monochrome 3D product render for a black-and-white luxury tech
brand. Materials only: glossy black ceramic, white porcelain, polished chrome, brushed steel, frosted glass, black stone.
Strictly greyscale: black, white and neutral greys, absolutely no colour, tint, warm or blue cast. Rounded bevelled edges,
precise engineered proportions, crisp specular highlights, one soft studio key light from the upper right like a light
shaft plus a thin neutral white rim light. Background and shadows fall to near-black #020202. 50 mm lens. No text, letters,
numbers, symbols, logos, brands, people or human faces.
```

### stamp.png

Shipped as: art/stamp.webp (1024x1024, transparent)

```
A single hand stamp ALONE, seen from the front and only slightly above (about 12 degrees), perfectly upright and symmetrical: big glossy black ceramic bulb handle, chrome collar, then a wide low rectangular block of white porcelain with a thin black rubber pad at its flat bottom edge. Nothing under it, no paper, no shadow on the floor. It fills 88% of the canvas height. This piece lifts and slams down on a ticket, so the bottom edge must be flat, level and fully visible.
```

### desk-scene.png

Shipped as: art/desk-scene.webp (1536x1024, full picture)

```
EXCEPTION to the empty-left rule. A black stone work desk seen from the front and above (about 35 degrees), nearly filling the frame, one soft round pool of light in the exact centre. The centre 55% of the picture is EMPTY bare stone (a ticket is drawn there by the app). At the far left edge, partly out of frame, an open frosted-glass and chrome box with one blank white porcelain coin inside. At the far right edge, partly out of frame, a resting white porcelain robotic hand with chrome joints. Everything else dark.
```

### market-lineup.png

Shipped as: art/market-lineup.webp (1536x1024, full picture)

```
A hiring line: five different abstract robot busts on small round bases standing side by side along a long glossy black counter, getting closer towards the right: one white porcelain with a camera lens for an eye, one glossy black with three thin slits, one frosted glass with a blurred visor, one brushed steel with a mesh visor, one polished chrome. Visors only, no eyes or mouths. Header band of the provider market.
```

### jobs-vault.png

Shipped as: art/jobs-vault.webp (1536x1024, full picture)

```
A shelf wall of frosted-glass cubes with chrome edges, three rows, each cube holding one blank white porcelain coin lit from inside. One cube in front is open and its coin is floating out towards the viewer. Header band of the jobs page.
```

### swap-rails.png

Shipped as: art/swap-rails.webp (1536x1024, full picture)

```
A precise chrome marble run on black stone: one blank white porcelain coin rolls in at the upper left of the subject area, the polished rails split into three curved paths through small black ceramic gates and join again, and the coins land in a frosted-glass tray at the right as a visibly TALLER stack of white and black coins. Header band of the swap page.
```

### solvers-race.png

Shipped as: art/solvers-race.webp (1536x1024, full picture)

```
Two robotic hands, one glossy black ceramic, one white porcelain with chrome joints, reaching from opposite sides for the same thick blank chrome coin standing on edge on a black stone table; the black hand is a fraction closer. Tense, frozen moment, light shaft behind. Header band of the solvers page.
```

### av-quill.png

Shipped as: art/av-quill.webp (1024x1024, transparent)

```
Portrait bust of the honest copy worker, same family as the reference busts: smooth egg-shaped white porcelain head on a chrome neck and small round base, turned three-quarters to the left, a narrow black visor slit, and one long slender polished chrome quill feather tucked behind the side of the head. Whole bust inside the canvas with 10% margin.
```

### av-smudge.png

Shipped as: art/av-smudge.webp (1024x1024, transparent)

```
Portrait bust of the careless worker, same pose and family: smooth egg-shaped glossy black ceramic head on a chrome neck and small round base, turned three-quarters to the left, a white visor slit that is smeared sideways like wiped wet paint, and one chrome quill feather that is bent and broken. Whole bust inside the canvas with 10% margin.
```

## The chairs, the split seat and the capsules

Made on December 22 and 23, 2026 with an image model, in the look of the pictures above. Their prompts aren't kept here. Agents sit
in one family of chairs; `-400` and `-700` are smaller copies for rows and cards.

| File in `art/` | What it shows |
|---|---|
| `chair-trend`, `chair-snapback`, `chair-hunch`, `chair-laggard` | the four trading agents |
| `chair-proofreader`, `chair-watcher`, `chair-reviewer` | the three that answer |
| `chair-foreman` | the one that hires others. Put together on December 30 from two pictures that were here: the head of `bust-relay` on the Page watcher's body, in the same chair |
| `chair-you`, `chair-empty`, `chair-offline`, `chair-tipped` | you, a free seat, an agent that is offline, "Nothing here" |
| `seat-whole`, `seat-2-1` to `seat-4-4` | one seat, and its slices for two, three and four people |
| `call-sealed`, `call-open`, `call-missed` | a call nobody can read yet, an opened one, one that was never opened |
| `hero-row`, `hero-row-phone` and their `-empty` twins, `og-card-1200x630` | the front page and the share card |
