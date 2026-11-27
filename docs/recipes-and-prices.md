# Recipes, price comparison and receipt scanning

Status: **planned, not built.** Captured 2026-11-20. Roadmap pointer lives in
`features.md`; this file holds the detail.

## The three features, in priority order

The order is relative to each other, not to the rest of the roadmap.

1. **Recipe storage and calculation from inventory**
2. **Price comparison of local stores**
3. **Receipt scanning**

They build on each other: recipes give ingredients a shape, prices give those
ingredients a cost, and receipts are the lowest-effort way to fill the price
log.

## Platform decision

- **Stay web-based.** Extend the existing app on the home server.
- Keep it usable as a home-screen web app (PWA) on iPhone. Dictation, camera
  barcode scanning and (iOS 16.4+, installed to the Home Screen) notifications
  work there.
- Native Swift/SwiftUI is possible, but needs a Mac with Xcode plus a free
  7-day sideload or the $99/yr developer account for TestFlight/App Store.
  Go native only if widgets or reliable background alerts become necessary.

## 1. Recipe storage and calculation from inventory

Not yet designed beyond the goal; the open design question is the ingredient
mapping below.

- Store recipes with a list of ingredients (name, quantity, unit).
- Calculate from inventory: what can be made now, what is missing, and what
  would be used up (feeding the existing expiring-soon view).
- Cooking a recipe could deduct ingredients through the existing consume path,
  so `item_events` stays the single history.
- **Open question: how ingredients map to inventory items.** Options: exact
  name match, tags, or free text. The barcode work already gives a product
  identity (`COALESCE(barcode, 'name:' || LOWER(TRIM(name)))`) and the
  `namematch.js` word matcher could suggest links, with the user confirming
  as in "Same as your ...?".
- Units need normalizing (oz/lb/each/ml) for both this and price comparison,
  so the unit work should be shared.

## 2. Price comparison of local stores

Goal: recipe storage that helps find the best price for raw ingredients, at
the stores actually used in Champaign, IL.

### Local chains and price data access

| Chain | Official API | Realistic approach |
|---|---|---|
| Kroger | Yes, free public API (per-store prices, ~10,000 calls/day) | Use only if a Kroger-family store is close enough. Nearest full Kroger stores found were Decatur and Normal; the Champaign Ruler Foods was reported closing. Verify with the Locations API (ZIP search). |
| Harvest Market (Niemann) | No | Champaign store sells via Instacart. Scraping Instacart is possible but fragile, and online prices can differ from shelf prices. Manual entry first. |
| Niemann's | No | Treat as Harvest Market unless another local store is meant. |
| IGA (Mahomet) | No | Independently owned and priced per store. Manual entry. |

Earlier-considered chains (Walmart, Meijer, Sprouts, Ralphs, Winn-Dixie,
Piggly Wiggly): no free official price API except Ralphs (a Kroger banner, but
not local). Walmart's official APIs are limited to approved partners. Meijer
and Walmart have paid third-party scrapers. Winn-Dixie is Southeast-only. Not
a priority.

### Prices are stored by ZIP code / region (decided 2026-11-20)

Prices are keyed by ZIP code (or a small region of nearby ZIPs), not by
household. Households in or near the same ZIP share one pool of prices, so a
lookup (Kroger API call, scrape, or manual entry) made for one household
serves the others nearby and saves queries.

- Each price row records: product identity (barcode, else normalized name),
  store, ZIP/region, price, unit/size, normalized unit price, date observed,
  and source (manual, receipt, Kroger API, scrape).
- A household has a home ZIP. Its comparisons use prices for that ZIP/region.
  A cached price can be reused until it's older than a chosen age, so repeat
  queries for the same area are skipped.
- Store-level prices can vary within a region (independent stores like IGA,
  or two Kroger stores in different ZIPs), so rows keep the specific store,
  and the ZIP/region is how rows are found and shared, not a substitute for
  the store.
- Edge case: shopping outside the home town. Judged unlikely. When it happens,
  a price can be logged against the store's own ZIP rather than the
  household's, so it lands in the right pool. Nothing more is planned for it.
- Privacy: shared pools hold public shelf prices tied to a store and ZIP.
  Don't expose which household contributed a price or what they bought.
  Receipt-derived prices should be stored without household or purchase
  history attached.
- This breaks the app's "everything is scoped by `household_id`" pattern on
  purpose, like the cached Open Food Facts data. It needs its own table
  (no `household_id`), plus a ZIP on the household.

### Recommended approach

1. **Price log (baseline).** Add a "price paid" entry (price, unit/size,
   store, date) to the shopping view. Dictation-friendly, with one field per
   line to avoid the comma-parsing problem.
2. **Price per normalized unit.** Store price per oz/lb/each so different
   package sizes compare fairly.
3. **Recipe cost view.** Recipes list ingredients. Each ingredient maps to an
   inventory/price item. Show the cheapest known store per ingredient and a
   total per store.
4. **Optional later:** Kroger API lookup (if a nearby store exists), then
   Instacart-based scraping for Harvest Market only if manual logging proves
   too tedious.

## 3. Receipt scanning

Not researched yet. Purpose: fill the price log (item, price, store, date) and
possibly the purchase list from a photo, instead of typing.

Starting points to evaluate when it's picked up:
- Reuse the photo-upload plumbing from barcode scanning (`POST /api/scan`,
  raw image bytes, HEIC handling).
- Text extraction options: a vision model (needs an API key, per-call cost) or
  OCR. Receipt abbreviations ("ORG BNLS CHKN BRST") will need mapping to
  products; matching against previously linked names/barcodes helps.
- Always show an editable review screen before saving, as with scans.
- Per-store receipt layouts differ; start with the stores actually used.

## Open questions

- Is a Kroger-family store close enough to be worth the API integration?
- Is "Niemann's" just Harvest Market, or another store?
- Is live price lookup a must-have, or is a personal price history enough?
- How should ingredients map to inventory items (exact match, tags, or free
  text)?

## Risks

- Scrapers break when sites change and may violate store terms.
- Online and in-store prices can differ.
- Independent stores (IGA) have no central price data.

### Sample recipe and "no-agent" processing (added 2026-11-27)

`docs/recipes/roasted-turkey-breast.json` is a real recipe (pasted from a
recipe site) hand-structured into the shape the recipe feature could store.
Use it as the first test fixture.

Recipes will arrive as pasted web text, so the import path should be plain
deterministic code, with an agent only as an optional fallback:

- **Section split**: headings (Equipment / Ingredients / Instructions / Notes /
  Nutrition) are stable, so a regex splitter handles the layout.
- **Ingredient lines**: parse `qty [unit] name, prep` with a small tokenizer.
  Things this sample requires: ranges ("4 to 6"), parenthetical sizes
  ("(2 to 3-pound)"), fractions, "or" alternatives ("chicken broth or white
  wine"), and trailing footnote marks (`*`, `**`) linked to the Notes block.
- **Unit normalization**: shared with price comparison (tbsp/tsp/cup/lb/oz/clove).
- **Scaling rules are in notes, not data**: the butter amount depends on roast
  weight (4 Tbsp at 2 lb, 6 Tbsp at 3 lb) and cook time is 25 min/lb. The
  fixture records `scales_with` and `timing.minutes_per_pound` so these can be
  computed without an agent.
- **Nutrition** is per serving for a stated basis; store it with that basis.
- The ingredient-to-inventory mapping question above still applies
  (e.g. "boneless turkey breast" vs. an inventory item named "turkey").
