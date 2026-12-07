# Agent Handoff 05

Written 2026-11-29, at the end of session 05 (lists/trips merged, then the whole
recipe feature built and merged). A one-time snapshot, like the earlier
handoffs; `features.md` and `docs/recipes-design.md` stay the living sources.
If you leave a note for the next session, make it `agent_handoff_06.md`.

## Your job: the recipe **prep page**

The user wants a separate page for cooking, distinct from the entry page. Today
`recipe.html` is half of each: it shows the recipe, scales it, runs the
inventory check and prints. Entry is `recipe-edit.html`. The prep page is the
screen you use at the counter. Agreed so far (from the user's words and mine,
not yet confirmed as a spec, so confirm before building):

- Large type, phone-first, usable with messy hands. Ingredients and steps each
  tick off.
- Scaling and the inventory check carried in (same `?scale=` as `recipe.html`).
- A **"Cooked it"** button that deducts what was used from inventory, through
  the existing consume path so `item_events` stays the one history.
- It should use the sources the user ticked under "Use this" (see below) to
  decide *which* item to take from, and how much from each.

Not yet asked for, but likely: keep the screen awake while cooking
(Wake Lock API, iOS 16.4+), a step timer, "undo cooked it".

### The hard part: turning recipe amounts into a deduction

`POST /api/items/:id/consume` takes `{ quantity }` in the item's own units
(`reduceQuantity` in `server/src/routes/items.js`): **packages**, not ounces.
A recipe uses "2 tbsp" out of a 12 oz bag. Work needed, and decide with the user:

- **Count items** (`tracking_mode: count`): quantity is a count of packages.
  2 tbsp of a 12 oz bag is about 0.1 of a bag. Does `quantity` accept
  fractions cleanly everywhere (display, the +/- stepper, low-stock)? Check;
  it is `REAL` in SQLite but the UI was built around whole numbers.
- **Fill-level items** (milk jug, dog food): the right tool is `fill_percent`
  of the one open unit (`quantity` counts units, `fill_percent` the open one).
  Deduct by lowering the percentage, rolling to the next unit at 100% when the
  open one runs out. `units.usage()` already returns `percent_of_package`,
  which is what you need.
- **Counted items** (3 lemons, 2 onions): deduct whole units, rounding up, with
  the recipe's conversion ("3 tbsp = 1 lemon") deciding how many.
- **Partial use of the next source:** the user chose "use the first source
  up, then part of the next". `allocate()` in `public/recipe.js` already does
  that arithmetic on the client; the deduction should reuse the same numbers
  (consider moving `allocate` to the server so both agree and it's tested).
- **Ticks are not saved** today (`using` in `recipe.js`, in memory, reset on
  scaling). The prep page needs them, so persist them (query string, or
  sessionStorage per recipe+scale, or a server table if "cooked it" should
  record them).
- A new event type (`cooked`) with detail `{ recipe_id, title, scale }` next
  to each item's `consumed` event would let history say what a recipe used.
  Undo exists per item (`/undo`, a single slot); a cooked-it undo means
  several undos, so think about it before promising one.
- Rounding policy for tiny amounts (1 tsp of salt is 1.7% of a bag): do not
  lose them silently, and do not leave 0.017 of a bag around either. Ask.

## What exists (all on `main`, merge `545880a`)

Schema is at **version 10**. The user's server has **not** run 007-010 yet; they
deploy with `git checkout main && ./restart.sh`. 108 tests pass at the time of
writing; 112 with the latest (`cd server && node --test`).

### Server

- `server/src/units.js` - unit words, conversions inside volume/weight,
  volume <-> weight via a density table (g/ml) or the household's own
  per-package equivalency, `parseSize("12 oz")`, `stockAmount(item)` (what an
  item holds, fill-level aware), `usage(need, item, density)`, `formatQty`,
  `tidy`. Pure functions, tested in `units.test.js`.
- `server/src/recipes.js` - storage, validation (`clean`), scaling (`scaled`),
  and the inventory check (`check`). Read the comments on `matchItems`,
  `candidates`, `supplyAmount`, `checkIngredient` before touching them.
- `server/src/routes/recipes.js` - `/api/recipes`: CRUD, `GET /:id?scale=` or
  `?servings=`, `GET /:id/check?scale=`, `POST /:id/ingredients/:ingId/link`
  and `/accept`, `POST /:id/missing-to-list`.
- Migrations: 007 recipes + ingredients; 008 `items.equiv_qty/equiv_unit`
  (per package); 009 `products.equiv_*` and `recipe_ingredients.sources`;
  010 `recipe_ingredients.brand_only`.

### Pages (`public/`)

`recipes.html/js` (list), `recipe-edit.html/js` (entry), `recipe.html/js`
(view + check), `rcommon.js` (shared fetch/login/amount parsing). Styles are at
the end of `styles.css`. Print styles are in `@media print` there.

### Behaviors that are easy to break

- **Check statuses:** have, short, missing, cant_compare, always, to_taste.
  `short_by` is in the recipe's unit (for the shopping list);
  `short_by_display` is in the item's measure (for the page).
- **Any brand vs this brand only:** `brand_only` + `item_key` pins one product
  and nothing else counts. Otherwise exact names count, other candidates are
  only questions ("Counts as 'butter': Prairie Farms Butter?"), and accepting
  adds to `sources`. "Contains the word butter" is deliberately not automatic
  (peanut butter). The user confirmed this is what they meant.
- **Sources:** `sources` is `[{ item_key, from_qty, from_unit, to_qty,
  to_unit }]`, "from of the ingredient = to of this item". `1 clove = 1 tsp`
  (jarred garlic), `3 tbsp = 1 lemon`, and a new source starts as
  `3 clove = 3 clove` (the ingredient's own amount/unit copied to both sides).
  The check returns `supply` (soonest-to-expire first); the page shows each
  with a bar of how much of what you have would be used and a **Use this** the
  user can tick on several.
- **Per-package equivalency** is per package, never for the whole quantity (two
  bags of "2 cups" are 4 cups). Barcodes remember it (`products`).
- **Expiry** is flagged in days, never blocks: expired items still count.
- **Always on hand** is a per-ingredient checkbox (tap water), nothing more.
- **Searches** list in-stock items first, then used-up ones, everywhere
  (`suggest.js`, the recipe name box, the source search).
- At 1x amounts display as written; units only step up (4 tbsp -> 1/4 cup)
  when scaled.
- The "or: white wine" alternatives field was removed from the form; existing
  `alternatives` are kept and still counted by the check.

### Tests

`units.test.js`, `recipes.test.js`, `trips.test.js`, `barcodes.test.js`,
`isolation.test.js` (add every new household route to `HOUSEHOLD_ENDPOINTS`;
its client has `get/post/patch/put/del`). Route tests mount the real router
behind a stub login (see `recipes.test.js`).

## Not built (other open recipe work)

- **Paste-in import** with an editable review screen: deterministic parser per
  `docs/recipes-and-prices.md` ("no-agent" notes; the turkey fixture is
  `docs/recipes/roasted-turkey-breast.json`).
- **Photo of the finished dish** on the recipe page (the user asked for it as
  a later nicety). Reuse the scan upload plumbing.
- **Ingredient density UI** (`recipe_ingredients.density` exists, no form).
- **Non-linear scaling rules** (`scales_with`, `timing.minutes_per_pound`).
- **Several sources on the shopping list:** `missing-to-list` uses the total
  shortfall, not the user's ticks.
- Bigger roadmap items after recipes: price comparison by ZIP, receipt scanning
  (`docs/recipes-and-prices.md`).

## User preferences learned this session

- Short answers; show a mockup before building anything with a tricky display
  (`docs/mockups/on-hand-sources.html` was approved, layout A).
- iPhone first. Native `<select>` shows as the iOS wheel; prefer it to custom
  pickers. Pick-lists with "Other..." beat free text for amounts and units.
- Common measures only (no 3/8 or 7/8 teaspoons).
- "Any brand" must stay the default for an ingredient; a specific brand is an
  explicit choice.
- Search boxes, not long drop-downs, for anything that lists the inventory.
- Don't merge or deploy unprompted; they say when. They test on their server.

## Working conventions (unchanged, plus)

- Ideas start on `main` (a roadmap entry, a file under `docs/`); a feature
  branch is cut when work starts, merged `--no-ff` when the user says. The
  cloud session may name its own branch; use what the session says.
- **Force-push and remote branch deletion are blocked** (HTTP 403 from the
  proxy). The user deletes merged branches themselves; the merged ones are
  `claude/barcode-scanning`, `update-safety`, `integrate-entry-card-and-update-safety`,
  `fill-level-per-unit`, `lucid-ride-3j61qu`, `bold-cori-bmvmrs`, `recipe-storage`.
- `features.md`: a Shipped entry for feature-sized changes; update
  `docs/recipes-design.md` as you go.
- **Schema changes** are numbered migrations; never edit a shipped one (007-010
  are shipped to `main`). Next is **011**. SQLite can't alter a CHECK, so a new
  `trip_entries.source` value needs a table rebuild (why recipe rows go on the
  shopping list as `manual`).
- Keep it small: no bundler, minimal dependencies, plain ES5-style JS in
  `public/` (it runs in Safari and the Supernote's browser).
- UI testing: Playwright at 390px against a scratch database:
  `DB_PATH=... LOG_PATH=... PORT=... node src/index.js` from `server/`;
  `node scripts/admin.js create root` (prints the password once); sign in as
  root, `POST /api/admin/codes`, `POST /api/auth/signup` with the code and
  `householdName`; run with `NODE_PATH=$(npm root -g)`. The login form ids are
  `#login-username`, `#login-password`, `#loginBtn`. Kill the test server
  when done (`pkill -f src/index.js`) or the next run talks to the old one.
- Deploy on the user's server: `git checkout main && ./restart.sh` (it pulls,
  builds, backs up `data/`, restarts; migrations run on start).

## Mistakes to avoid (made this session)

- **Never write a file with `open(p, 'w').write(open(p).read())`.** It
  truncates before reading and empties the file. That wiped
  `isolation.test.js` once; `git checkout` fixed it. Read, then write.
- A pasted test expectation can encode your own arithmetic mistake (4.5 oz of
  minced garlic is about 43 tsp, not 21). Check the math before blaming code.
- Test databases accumulate: re-running a UI script duplicates seeded items
  and shows doubled rows. Clear the tables between runs.
- Do not invent the user's meaning from a terse message. When a two-line
  message arrived (a bare list of fractions), asking once with concrete options
  was right.
