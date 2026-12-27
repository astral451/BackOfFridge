# Recipe storage: design

Status: **steps 1-5 built (manual entry)** on `claude/recipe-storage`, 2026-11-29; paste import (step 6) not yet. Drafted the same day.
Builds on step 1 of `recipes-and-prices.md`. Fixture: `recipes/roasted-turkey-breast.json`.

## Goals

1. Store recipes and reproduce them, including as a printable PDF.
2. Scale a recipe (double, halve, or "for N servings").
3. Check each ingredient against inventory.
4. List what's missing; if it's in the house but never logged, add it to the
   inventory right there, as a step.
5. Put what's still missing on the shopping list (the Lists feature).

## Data model (migration 007)

Household-scoped like everything else (`household_id` on every row; add the
routes to `isolation.test.js`).

- `recipes`: `id`, `household_id`, `title`, `servings`, `servings_basis`,
  `equipment` (JSON array), `steps` (JSON array of strings), `notes` (JSON
  object, footnote mark -> text), `timing` (JSON), `nutrition` (JSON),
  `source` (free text or URL), `created_by`, `created_at`, `updated_at`.
- `recipe_ingredients`: `id`, `recipe_id`, `position`, `raw` (the line as
  written, kept for display and re-parsing), `qty_min`, `qty_max` (equal when
  exact, both null for "to taste"), `unit` (normalized), `name`, `prep`,
  `note_ref`, `alternatives` (JSON), `scales_with` (nullable),
  `item_key` (see "Matching" - the user's confirmed link to an inventory
  product, nullable).

The JSON fixture is already this shape, so it doubles as the first test.

## Reproduction and PDF

Yes, it can be a PDF and printed, with no new dependency:

- A `recipe.html?id=` page with a **print stylesheet** (`@media print`: no
  nav, large type, ingredients above steps, page-break rules). On iPhone use
  Share -> Print -> pinch to PDF; on desktop, Print -> Save as PDF.
- It prints at the current scale ("doubled", "for 4"), so the printout
  matches what was on screen.
- A server-generated PDF (`pdfkit` or similar) is only worth adding if the
  browser route proves clumsy. Not planned.

## Scaling

- A factor chosen as x1/2, x2, x3 or "for N servings" (N / servings).
- Quantities multiply, then display as friendly fractions (1/4, 1/3, 1/2) or
  decimals; ranges scale both ends.
- Unit step-up/down for readability: 3 tsp -> 1 tbsp, 4 tbsp -> 1/4 cup,
  16 oz -> 1 lb. Only within the same dimension (volume or weight).
- Count units (cloves, eggs) round up for what to buy, but stay exact in the
  display ("1 1/2 cloves" -> "2 cloves").
- **Scaling rules that aren't linear** live in data, not prose: `scales_with`
  on an ingredient and `timing.minutes_per_pound` (the turkey: butter by roast
  weight, cook time 25 min/lb). v1 scales linearly and shows non-linear
  items flagged "check the notes"; the rule-driven ones come after.

## Units

One shared module (`server/src/units.js`, also used later by price comparison):
parse and normalize unit words, dimension (volume / weight / count), and
conversion within a dimension. Volume <-> weight is **not** converted (a cup
of flour vs. butter differ); those compare as "unknown" rather than guess.

## Matching ingredients to inventory

The open question from `recipes-and-prices.md`. Proposal, in order:

1. **Confirmed link first.** `recipe_ingredients.item_key` is the product
   identity the app already uses (barcode, else normalized name). Once the
   user confirms "garlic = Garlic cloves", it's remembered for every recipe.
2. **Exact name** (normalized, plural-trimmed) against active items.
3. **Fuzzy suggestion** with `namematch.js`, shown as "Same as your
   'X'?" for the user to confirm, never auto-applied (the pie-crust fix
   showed how loose matches go, but here a wrong match could say "you have
   it" when you don't, so confirm).
4. **Alternatives** ("chicken broth or white wine"): any alternative in
   stock counts as satisfied; the check shows which one.

## Inventory check

For each ingredient, status:

| Status | Meaning |
|---|---|
| Have | A matching active item with enough, in a compatible unit |
| Not enough | Have some; shows how much is short |
| Don't have | No active match |
| Can't compare | Match found but units differ in dimension (cup vs. each); user decides |
| Pantry staple | User-marked (salt, water): shown but not counted as missing |

Reads existing `items` only; nothing is changed by checking.

## Missing list and "found it, not logged"

The result page groups: Missing, Short, Can't compare, Have. Each missing row
has:

- **Found it** - opens the existing quick-entry card pre-filled (name, quantity,
  unit from the recipe, location chosen by the user), so the item lands in
  inventory through the normal purchase path (history in `item_events`),
  and the row flips to Have. This reuses `fillFormFromItem`/the entry card.
- **Not needed** - skip for this cooking (doesn't change the recipe).

## Shopping list from missing

One button: **Put missing on the shopping list.** Calls the existing
`addToList` per row (name, quantity, unit; `source: 'recipe'` - add to the
allowed `SOURCES` in `trips.js`, and a label in `list.js`). Rows already on
the list aren't duplicated (existing behavior). Short items add only the
shortfall.

## Cooking (later)

"Cooked it" deducts the ingredients through the existing consume path, so
`item_events` stays the one history. Not in v1; it needs the matching to be
trusted first.

## Import

Per the 2026-11-27 notes: paste text -> deterministic parser (section
splitter, ingredient tokenizer with ranges, fractions, parenthetical sizes,
"or" alternatives, footnote marks). Always land on an **editable review
screen** before saving, like scanning. Manual entry (one field per line,
dictation-friendly) comes first; paste import second.

## Build order (each step testable on the phone)

1. Migration 007, `units.js` with tests, recipe CRUD routes, isolation tests.
2. Recipe list + view page, manual entry form, turkey fixture as seed/test.
3. Scaling on the view page, print stylesheet (PDF via browser).
4. Matching + inventory check page.
5. Found-it flow and Put-missing-on-the-shopping-list.
6. Paste import with review screen.
7. Later: rule-driven scaling, cooking deducts inventory, price tie-in.

## Open questions for the user

- Manual entry or paste import first?
- Pantry staples: one household-wide list, or per recipe?
- Should "have enough" count items near expiry, or ignore expired ones?
- Recipe photos (reuse the photo-upload plumbing) or text only?
- Sharing: household-only (as proposed), or also exportable as JSON/PDF to send?

## Decisions (2026-11-29, from the user)

- **Manual entry first.** First test recipe: cabbage and polska sausage.
- **Always on hand** is a per-ingredient checkbox (tap water). Salt and other
  bought things are logged and tracked like any item, so they're checked
  against inventory. (Replaces the "pantry staples list" question.)
- **Expiry is flagged, not blocked:** the check says "expires in N days" or
  "expired N days ago" and the user decides whether to use it or replace it.
  Expired items still count as in stock.
- **Text only for now; a photo of the finished dish** on the recipe page is a
  wanted follow-up.
- **Weight and volume conversion is first-class.** Barcodes often give grams
  or ml, recipes use tbsp and cups. `units.js` converts g/oz/lb/kg and
  ml/fl oz/cup/tbsp/tsp, and bridges volume to weight with a density table
  (salt, flour, sugar, butter, milk, oil...). For a sized item ("12 oz") the
  check shows how much the recipe takes in the item's own measure and the
  percent of the package ("2 tbsp = 1.2 oz, 10% of a 12 oz"). No density
  known: no guess ("check by eye"). A per-ingredient `density` override
  column exists; there is no UI for it yet.
- The standalone converter was removed from the Recipes page (2026-11-29, user's call); conversion happens inside the inventory check.
- **Equivalency per package** (migration 008, `items.equiv_qty`/`equiv_unit`): a 12 oz bag of cheese labelled "2 cups" is stored per package, not for the whole quantity. Set under More details on the item form (Edit and Buy again carry it). Recipes derive that item's own density from it, ahead of the built-in table.
- **Several things that could supply one ingredient** (bottled lemon juice or squeezed lemons): user's judgement; the display is tricky, so three mockups are in `docs/mockups/on-hand-sources.html`. Layout A chosen and built (below).

## What shipped

Migration 007 (`recipes`, `recipe_ingredients`), `src/units.js`,
`src/recipes.js`, `routes/recipes.js`; pages `recipes.html` (list +
converter), `recipe-edit.html` (manual entry), `recipe.html` (view, scale
x1/2, x2, x3 or for N servings, inventory check, Found it, Not needed,
"Put what's missing on the shopping list", Print / PDF via the browser).
"Found it" opens the purchase form with the name filled (`index.html#add=`).
Missing rows go on the shopping list as source `manual` (the `trip_entries`
CHECK allows only four sources; a `recipe` source would need a table
rebuild). Tests: `units.test.js`, `recipes.test.js`, isolation endpoints.

Not done: paste import, ingredient density UI, non-linear scaling rules,
"cooked it" deducting inventory, photos.

## Several sources for one ingredient (built 2026-11-29, layout A)

- Migration 009: `recipe_ingredients.sources` (JSON `[{ item_key, per_qty,
  per_unit }]`) and `products.equiv_qty/equiv_unit`.
- On the entry page each ingredient can list other inventory items that can
  supply it. (Revised later the same day, see "Conversion between the recipe's
  terms and the item's" below; the first version had a per-item yield.)
- The check returns `supply`: one row per inventory item, soonest to expire
  first, each with how much of the recipe's unit it could supply (`have`).
  Status counts them together.
- The recipe page shows each source with a bar (how much of what you have
  would be used), its expiry, and a **Use this** you can tick on several.
  The ticked ones fill the need in order: the first is used up, then the
  next is used in part. Default ticks: soonest-to-expire until covered.
  Ticks are not saved; they reset on scaling.
- The barcode now remembers the per-package equivalency like unit/location:
  scanning it again fills it in; changing it on an item with a barcode
  updates the product.
- Not done: ticks feeding the shopping list and the future "cooked it"
  deduction (the shopping list still uses what's short in total).

## Brand: any brand vs this brand only (built 2026-11-29)

- Migration 010: `recipe_ingredients.brand_only`.
- **Type-ahead** on the ingredient name: matches everything the household has
  bought (all statuses, so used-up things still appear, marked "not in
  stock"). The first row is always the typed text as **any brand**; the
  others pin the ingredient to **this brand only** (`item_key` +
  `brand_only`; the name becomes the product's name). A chip shows the pin,
  with "any brand" to undo it.
- **This brand only:** only that product counts. Not in stock means missing,
  with no suggestions, and the shopping list gets it by that name.
- **Any brand:** an exact name counts. Anything else is only a question:
  items containing every word of the ingredient ("Kerrygold Irish Butter",
  also "Peanut butter") and close names appear as "Counts as 'butter':
  Prairie Farms Butter?". Accepting adds it to `sources` for that
  ingredient; several can be accepted and then show in the Use this layout.
  Containing the word is deliberately not automatic: peanut butter is not butter.

## Conversion between the recipe's terms and the item's (2026-11-29)

- A source's conversion reads "<from_qty> <from_unit> in the recipe = <to_qty>
  <to_unit> of this item": `1 clove = 1 tsp` (minced garlic in a jar),
  `3 tbsp = 1 lemon` (leave the unit empty for a counted item), `3 clove = 3
  clove` (real garlic). `to_unit` is a measure (tsp, oz...) or a count.
- **New sources start the same on both sides:** the ingredient's own amount
  and unit are carried to both ("3 clove = 3 clove"). Measured items (a pound
  of butter for 4 tbsp) need no edit because units convert by density;
  anything different (lemons, jarred garlic) is edited by the user.
- The item picker is a **search box** ("prair" finds Prairie Farms Butter),
  limited to items in stock, instead of a long list.
- `sources` JSON is now `[{ item_key, from_qty, from_unit, to_qty, to_unit }]`
  (migration 009's column, new shape; nothing had shipped with the old one).


## Prep mode and "Cooked it" (added 2026-12)

- **Prep mode** (`public/prep.js`, "Start prep" on the recipe page): one ingredient
  at a time. The in-stock items that match are ticked for you, soonest to expire
  first; "Something else" searches your items. Nothing in stock: look through your
  items, then "is it in the cabinet and just got missed?" (quick add: name, how
  many, size, location), then the shopping list (names bought before are suggested
  by `suggest.js`), skip, or note what you used instead. The plan is kept in
  localStorage per recipe and scale.
- **Cooked it** (`server/src/cooked.js`, `POST /api/recipes/:id/cooked`, `?dry=1`
  previews): the client sends `{ ingredient_id, item_id, amount }` (amount in the
  recipe's unit). Sized items lose a fraction of a package; fill-level items lower
  the open one's percent and roll over; counted things lose whole units.
  A use under 3% of a package is `tiny`: reported and only taken if the cook ticks
  it. Units that can't be bridged are `cant_compare` and change nothing. Each cook
  is a `recipe_cooked` row (migration 013) and `POST /api/recipes/cooked/:id/undo`
  puts it back, leaving any item changed since alone.
- **After cooking** the review screen asks "What's actually left?": each changed item
  has an Adjust button (`POST /api/recipes/cooked/:id/adjust`) that sets the real
  quantity (and the open one's percent for fill-level items). The adjustment stays
  part of the same cook, so undo still restores the original; it is refused once the
  item has been changed elsewhere.
- **Track by percent:** a measured item that is only counted in packages gets a
  checkbox on the preview. Ticked, it becomes a fill-level item first (1.5 bags ->
  2 units, the open one at 50%) and the amount comes off that; undo converts it back.
