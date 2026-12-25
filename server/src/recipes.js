// Recipes for a household (migration 007; design in docs/recipes-design.md):
// storage, scaling, and the inventory check. Every function takes the
// household id and only touches that household's rows.

const db = require('./db');
const units = require('./units');
const namematch = require('./namematch');

function requireHousehold(householdId) {
  if (!Number.isInteger(householdId)) throw new Error('household id required');
  return householdId;
}

const json = (v) => (v == null ? null : JSON.stringify(v));
const unjson = (s, fallback) => {
  if (s == null || s === '') return fallback;
  try { return JSON.parse(s); } catch (e) { return fallback; }
};

function productKey(barcode, name) {
  return barcode ? barcode : 'name:' + String(name || '').trim().toLowerCase();
}

// --- Validation ------------------------------------------------------------

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

// Cleans a recipe body from the client. Returns { error } or { value }.
function clean(body) {
  const title = String(body.title || '').trim();
  if (!title) return { error: 'A recipe needs a title.' };
  const servings = num(body.servings);
  if (servings != null && !(servings > 0)) return { error: 'Servings must be more than 0.' };
  const list = (v) => (Array.isArray(v) ? v.map((s) => String(s).trim()).filter(Boolean) : []);
  const ingredients = [];
  for (const raw of Array.isArray(body.ingredients) ? body.ingredients : []) {
    const name = String(raw.name || '').trim();
    if (!name) continue; // blank rows in the form are dropped
    let min = num(raw.qty_min != null ? raw.qty_min : raw.qty);
    let max = num(raw.qty_max != null ? raw.qty_max : raw.qty);
    if (min == null && max != null) min = max;
    if (max == null && min != null) max = min;
    if ((min != null && !(min >= 0)) || (max != null && !(max >= 0)) || (min != null && max < min)) {
      return { error: `Check the amount for "${name}".` };
    }
    const sources = [];
    for (const src of Array.isArray(raw.sources) ? raw.sources : []) {
      const key = src && src.item_key ? String(src.item_key).trim() : '';
      if (!key) continue;
      // "from_qty from_unit of the ingredient = to_qty to_unit of this item":
      // 1 clove = 1 tsp (a jar of minced garlic), 3 tbsp = 1 lemon. to_unit
      // is a measure (tsp, oz...) or '' / a count word for counted items.
      const fq = num(src.from_qty);
      const tq = num(src.to_qty);
      if (fq == null && tq == null) { sources.push({ item_key: key, from_qty: null, from_unit: '', to_qty: null, to_unit: '' }); continue; }
      if (!(fq > 0) || !(tq > 0)) return { error: `Check the conversion for "${name}": both amounts must be more than 0.` };
      sources.push({ item_key: key, from_qty: fq, from_unit: units.normalizeUnit(src.from_unit), to_qty: tq, to_unit: units.normalizeUnit(src.to_unit) });
    }
    ingredients.push({
      raw: raw.raw ? String(raw.raw).trim() : null,
      name,
      qty_min: min,
      qty_max: max,
      unit: units.normalizeUnit(raw.unit),
      prep: raw.prep ? String(raw.prep).trim() : null,
      note_ref: raw.note_ref ? String(raw.note_ref).trim() : null,
      alternatives: list(raw.alternatives),
      scales_with: raw.scales_with ? String(raw.scales_with).trim() : null,
      sources,
      always_have: raw.always_have ? 1 : 0,
      item_key: raw.item_key ? String(raw.item_key).trim() : null,
      brand_only: raw.brand_only && raw.item_key ? 1 : 0,
      density: num(raw.density) > 0 ? num(raw.density) : null,
      sub_note: raw.sub_note ? String(raw.sub_note).trim() : null,
    });
  }
  return {
    value: {
      title,
      servings,
      servings_basis: body.servings_basis ? String(body.servings_basis).trim() : null,
      equipment: list(body.equipment),
      steps: list(body.steps),
      notes: body.notes && typeof body.notes === 'object' ? body.notes : {},
      timing: body.timing && typeof body.timing === 'object' ? body.timing : null,
      nutrition: body.nutrition && typeof body.nutrition === 'object' ? body.nutrition : null,
      source: body.source ? String(body.source).trim() : null,
      ingredients,
    },
  };
}

// --- Storage -----------------------------------------------------------------

function writeIngredients(householdId, recipeId, ingredients) {
  const ins = db.prepare(`
    INSERT INTO recipe_ingredients (recipe_id, household_id, position, raw, name, qty_min, qty_max, unit,
      prep, note_ref, alternatives, scales_with, always_have, item_key, density, sources, brand_only, sub_note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  ingredients.forEach((g, i) => {
    ins.run(recipeId, householdId, i, g.raw, g.name, g.qty_min, g.qty_max, g.unit, g.prep, g.note_ref,
      json(g.alternatives), g.scales_with, g.always_have, g.item_key, g.density, json(g.sources || []), g.brand_only ? 1 : 0, g.sub_note || null);
  });
}

const createRecipe = db.transaction((householdId, value, username) => {
  requireHousehold(householdId);
  const r = db.prepare(`
    INSERT INTO recipes (household_id, title, servings, servings_basis, equipment, steps, notes, timing, nutrition, source, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(householdId, value.title, value.servings, value.servings_basis, json(value.equipment), json(value.steps),
    json(value.notes), json(value.timing), json(value.nutrition), value.source, username || null);
  writeIngredients(householdId, r.lastInsertRowid, value.ingredients);
  return getRecipe(householdId, r.lastInsertRowid);
});

const replaceRecipe = db.transaction((householdId, id, value) => {
  requireHousehold(householdId);
  const r = db.prepare(`
    UPDATE recipes SET title = ?, servings = ?, servings_basis = ?, equipment = ?, steps = ?, notes = ?,
      timing = ?, nutrition = ?, source = ?, updated_at = datetime('now')
    WHERE id = ? AND household_id = ?
  `).run(value.title, value.servings, value.servings_basis, json(value.equipment), json(value.steps),
    json(value.notes), json(value.timing), json(value.nutrition), value.source, id, householdId);
  if (!r.changes) return null;
  // Keep a confirmed link or density when the same ingredient is still there.
  const old = db.prepare('SELECT name, item_key, density, sub_note FROM recipe_ingredients WHERE recipe_id = ?').all(id);
  db.prepare('DELETE FROM recipe_ingredients WHERE recipe_id = ?').run(id);
  for (const g of value.ingredients) {
    const was = old.find((o) => o.name.toLowerCase() === g.name.toLowerCase());
    if (was) {
      if (!g.item_key && !g.brand_only) g.item_key = was.item_key;
      if (!g.density) g.density = was.density;
      if (!g.sub_note) g.sub_note = was.sub_note;
    }
  }
  writeIngredients(householdId, id, value.ingredients);
  return getRecipe(householdId, id);
});

function deleteRecipe(householdId, id) {
  requireHousehold(householdId);
  const tx = db.transaction(() => {
    const r = db.prepare('DELETE FROM recipes WHERE id = ? AND household_id = ?').run(id, householdId);
    if (r.changes) {
      db.prepare('DELETE FROM recipe_ingredients WHERE recipe_id = ?').run(id);
      db.prepare('DELETE FROM recipe_images WHERE recipe_id = ?').run(id);
    }
    return r.changes > 0;
  });
  return tx();
}

function listRecipes(householdId) {
  return db.prepare(`
    SELECT r.id, r.title, r.servings, r.source, r.updated_at,
      (SELECT COUNT(*) FROM recipe_ingredients g WHERE g.recipe_id = r.id) AS ingredient_count
    FROM recipes r WHERE r.household_id = ? ORDER BY LOWER(r.title)
  `).all(requireHousehold(householdId));
}

function getRecipe(householdId, id) {
  const r = db.prepare('SELECT * FROM recipes WHERE id = ? AND household_id = ?').get(id, requireHousehold(householdId));
  if (!r) return null;
  const ingredients = db.prepare('SELECT * FROM recipe_ingredients WHERE recipe_id = ? ORDER BY position').all(id)
    .map((g) => ({ ...g, always_have: !!g.always_have, brand_only: !!g.brand_only, alternatives: unjson(g.alternatives, []), sources: unjson(g.sources, []) }));
  const img = db.prepare('SELECT updated_at FROM recipe_images WHERE recipe_id = ?').get(id);
  return {
    has_image: !!img, image_version: img ? img.updated_at : null,
    id: r.id, title: r.title, servings: r.servings, servings_basis: r.servings_basis,
    equipment: unjson(r.equipment, []), steps: unjson(r.steps, []), notes: unjson(r.notes, {}),
    timing: unjson(r.timing, null), nutrition: unjson(r.nutrition, null),
    source: r.source, created_by: r.created_by, created_at: r.created_at, updated_at: r.updated_at,
    ingredients,
  };
}

// "Counts as ...": an any-brand ingredient also accepts this product
// (no conversion: a measured item). Returns false if the ingredient isn't there.
function acceptProduct(householdId, recipeId, ingredientId, itemKey) {
  const g = db.prepare('SELECT id, sources FROM recipe_ingredients WHERE id = ? AND recipe_id = ? AND household_id = ?')
    .get(ingredientId, recipeId, requireHousehold(householdId));
  if (!g) return false;
  const sources = unjson(g.sources, []);
  if (!sources.some((x) => x.item_key === itemKey)) sources.push({ item_key: itemKey, from_qty: null, from_unit: '', to_qty: null, to_unit: '' });
  db.prepare('UPDATE recipe_ingredients SET sources = ? WHERE id = ?').run(json(sources), g.id);
  return true;
}

// The cook's "I used this instead" note on one ingredient; '' clears it.
function setSubNote(householdId, recipeId, ingredientId, note) {
  const text = String(note || '').trim().slice(0, 200) || null;
  const r = db.prepare('UPDATE recipe_ingredients SET sub_note = ? WHERE id = ? AND recipe_id = ? AND household_id = ?')
    .run(text, ingredientId, recipeId, requireHousehold(householdId));
  return r.changes > 0;
}

// The recipe's photo: { mime, data } or null. One per recipe.
const IMAGE_TYPES = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
// What the bytes really are, from their first few: a client's word isn't enough.
function sniffImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return IMAGE_TYPES.jpeg;
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return IMAGE_TYPES.png;
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return IMAGE_TYPES.webp;
  return null;
}
function setImage(householdId, recipeId, mime, data) {
  const own = db.prepare('SELECT id FROM recipes WHERE id = ? AND household_id = ?').get(recipeId, requireHousehold(householdId));
  if (!own) return false;
  db.prepare(`INSERT INTO recipe_images (recipe_id, household_id, mime, data) VALUES (?, ?, ?, ?)
    ON CONFLICT(recipe_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, updated_at = datetime('now')`)
    .run(recipeId, householdId, mime, data);
  return true;
}
function getImage(householdId, recipeId) {
  return db.prepare('SELECT mime, data, updated_at FROM recipe_images WHERE recipe_id = ? AND household_id = ?')
    .get(recipeId, requireHousehold(householdId)) || null;
}
function deleteImage(householdId, recipeId) {
  return db.prepare('DELETE FROM recipe_images WHERE recipe_id = ? AND household_id = ?')
    .run(recipeId, requireHousehold(householdId)).changes > 0;
}

function linkIngredient(householdId, recipeId, ingredientId, itemKey) {
  const r = db.prepare(`
    UPDATE recipe_ingredients SET item_key = ? WHERE id = ? AND recipe_id = ? AND household_id = ?
  `).run(itemKey || null, ingredientId, recipeId, requireHousehold(householdId));
  return r.changes > 0;
}

// --- Scaling -------------------------------------------------------------------

// factor from ?scale=2 or ?servings=4. Returns { factor } or { error }.
function scaleFactor(recipe, { scale, servings }) {
  if (servings != null && servings !== '') {
    const n = Number(servings);
    if (!(n > 0)) return { error: 'Servings must be more than 0.' };
    if (!recipe.servings) return { error: 'This recipe has no servings to scale from.' };
    return { factor: n / recipe.servings };
  }
  if (scale != null && scale !== '') {
    const f = Number(scale);
    if (!(f > 0) || f > 100) return { error: 'Scale must be more than 0.' };
    return { factor: f };
  }
  return { factor: 1 };
}

function rangeText(min, max, unit, tidy = true) {
  if (min == null) return '';
  const t = tidy ? units.tidy(min, unit) : { qty: min, unit: units.normalizeUnit(unit) };
  // Scale max the same step, so "4 to 6 tbsp" stays one unit.
  const hi = max != null && max !== min ? units.convert(max, unit, t.unit) : null;
  const hiQty = hi != null ? hi : max != null && max !== min ? max * (t.qty / min) : null;
  const q = hiQty != null ? `${units.formatQty(t.qty)} to ${units.formatQty(hiQty)}` : units.formatQty(t.qty);
  return t.unit ? `${q} ${t.unit}` : q;
}

// The recipe with every amount multiplied by `factor`, each ingredient with
// a ready `display` ("2 tbsp") and `scaled` { qty_min, qty_max, unit }.
// Ingredients with a scaling rule that isn't linear carry `check_notes`.
function scaled(recipe, factor) {
  return {
    ...recipe,
    factor,
    servings: recipe.servings ? recipe.servings * factor : null,
    ingredients: recipe.ingredients.map((g) => {
      const min = g.qty_min == null ? null : g.qty_min * factor;
      const max = g.qty_max == null ? null : g.qty_max * factor;
      return {
        ...g,
        scaled: { qty_min: min, qty_max: max, unit: g.unit },
        display: min == null ? 'to taste' : rangeText(min, max, g.unit, factor !== 1), // as written at 1x
        check_notes: factor !== 1 && !!g.scales_with,
      };
    }),
  };
}

// --- Inventory check -------------------------------------------------------------

const EXPIRING_DAYS = 3;

// Whole days from today until an expiration date (negative: expired
// that many days ago). null with no date.
function daysUntil(dateStr, now = new Date()) {
  if (!dateStr) return null;
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  if (!y) return null;
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((Date.UTC(y, m - 1, d) - today) / 86400000);
}

const singular = (w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const normName = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean).map(singular).join(' ');

function activeItems(householdId) {
  return db.prepare(`
    SELECT id, name, barcode, unit, quantity, purchased_quantity, tracking_mode, fill_percent, expiration_date, location, equiv_qty, equiv_unit
    FROM items WHERE household_id = ? AND status = 'active'
  `).all(requireHousehold(householdId));
}

// All active items that are this ingredient name, best first:
// the confirmed link, then exact (plural-trimmed) names. `suggested` are
// close-but-not-exact names, for the user to confirm; never counted as had.
function matchItems(g, items) {
  // One specific product: only it counts, no matter what else is named alike.
  if (g.brand_only && g.item_key) {
    return { items: items.filter((i) => productKey(i.barcode, i.name) === g.item_key), suggested: [] };
  }
  const confirmed = g.item_key ? items.filter((i) => productKey(i.barcode, i.name) === g.item_key) : [];
  if (confirmed.length) return { items: confirmed, suggested: [] };
  const want = normName(g.name);
  const exact = items.filter((i) => normName(i.name) === want);
  if (exact.length) return { items: exact, suggested: candidates(g, items, []) };
  return { items: [], suggested: candidates(g, items, []) };
}

// Things that could be this ingredient but aren't counted until the user
// accepts them: every word of the ingredient appears in the item's name
// ("butter" in "Kerrygold Irish Butter", and also in "Peanut butter", which
// is why it's a question and not automatic), then close names by score.
function candidates(g, items, excludeIds) {
  const want = normName(g.name).split(' ').filter(Boolean);
  if (!want.length) return [];
  const skip = new Set(excludeIds);
  const out = [];
  const seen = new Set();
  const add = (it, score) => {
    if (skip.has(it.id) || seen.has(it.id)) return;
    if (normName(it.name) === want.join(' ')) return; // exact: counted already
    if (g.item_key && productKey(it.barcode, it.name) === g.item_key) return;
    if ((g.sources || []).some((src) => src.item_key === productKey(it.barcode, it.name))) return;
    seen.add(it.id);
    out.push({ id: it.id, name: it.name, score });
  };
  for (const it of items) {
    const have = new Set(normName(it.name).split(' '));
    if (want.every((w) => have.has(w))) add(it, 0.9);
  }
  for (const c of namematch.bestMatches(g.name, null, items.map((i) => ({ name: i.name, id: i.id })))) add(c, c.score);
  return out.slice(0, 4);
}

// Checks one ingredient (scaled `need`: { qty, unit, name }) against items.
// status: have | short | missing | cant_compare | always | to_taste
function checkIngredientBase(g, factor, items, now) {
  const base = { id: g.id, name: g.name, unit: g.unit };
  if (g.always_have) return { ...base, status: 'always' };
  const min = g.qty_min == null ? null : g.qty_min * factor;
  const max = g.qty_max == null ? null : g.qty_max * factor;
  const need = max == null ? null : max; // plan for the top of a range
  const tries = [{ name: g.name, alt: false }].concat((g.alternatives || []).map((a) => ({ name: a, alt: true })));
  let best = null;
  const suggested = [];
  for (const t of tries) {
    const m = matchItems(t.alt ? { name: t.name } : g, items);
    if (!t.alt) suggested.push(...m.suggested);
    if (!m.items.length) continue;
    const per = m.items.map((it) => {
      const stock = units.stockAmount(it);
      const use = need == null ? null : units.usage({ qty: need, unit: g.unit, name: g.name }, it, g.density);
      const days = daysUntil(it.expiration_date, now);
      return { item: it, stock, use, days };
    });
    best = { via: t, per };
    break;
  }
  if (!best) {
    return { ...base, need_qty: need, status: 'missing', suggested: dedupe(suggested), short_by: need };
  }
  const first = best.per[0];
  const it = first.item;
  const expiry = best.per.map((p) => p.days).filter((d) => d != null).sort((a, b) => a - b)[0];
  const out = {
    ...base, need_qty: need, need_min: min, matched: { id: it.id, name: it.name, unit: it.unit, quantity: it.quantity, location: it.location },
    via_alternative: best.via.alt ? best.via.name : null,
    expires_in_days: expiry == null ? null : expiry,
    expiry: expiry == null ? null : expiry < 0 ? 'expired' : expiry <= EXPIRING_DAYS ? 'soon' : 'ok',
  };
  if (need == null) return { ...out, status: 'to_taste' };
  // Sum the measurable stock across all matching items, in the first one's measure.
  if (first.use) {
    const total = best.per.reduce((s, p) => s + (p.stock ? (units.convert(p.stock.amount, p.stock.unit, first.use.unit) ?? 0) : 0), 0);
    out.usage = { ...first.use, have: total, percent_of_stock: total ? (first.use.used / total) * 100 : null };
    out.status = first.use.used <= total + 1e-9 ? 'have' : 'short';
    if (out.status === 'short') {
      out.short_by = need * (1 - total / first.use.used); // in the recipe's unit, for the shopping list
      out.short_by_display = first.use.used - total; // in the item's measure, for the page
    }
    return out;
  }
  // Counts ("3 cloves", "2 eggs"): compare when the item is counted in the same word, else just "have some".
  const itemUnit = units.normalizeUnit(it.unit);
  const gUnit = units.normalizeUnit(g.unit);
  const sameCount = gUnit === itemUnit || (!gUnit && !units.parseSize(it.unit));
  if (sameCount) {
    const total = best.per.reduce((s, p) => s + (Number(p.item.quantity) || 0), 0);
    out.status = total >= need ? 'have' : 'short';
    out.usage = { used: need, have: total, unit: g.unit };
    if (out.status === 'short') out.short_by = need - total;
    return out;
  }
  out.status = 'cant_compare';
  return out;
}

// How much of the recipe's unit one inventory row can supply, or null when
// it can't be worked out. With a conversion ("3 tbsp = 1 lemon") the item's count or
// measure runs through it; without, the row's measured amount (12 oz, 750 ml) converted,
// using the row's own equivalency before the density table.
function supplyAmount(g, row, density) {
  const it = row.item;
  const d = units.equivalencyDensity(it) || density || units.densityFor(it.name) || units.densityFor(g.name);
  const m = row.map;
  if (m) {
    // How much the item holds in the conversion's "to" terms...
    let held;
    if (units.UNITS[m.to_unit]) {
      const stock = units.stockAmount(it);
      held = stock ? units.convertWithDensity(stock.amount, stock.unit, m.to_unit, d) : null;
    } else {
      held = Number(it.quantity) || 0; // counted: lemons, cloves
    }
    if (held == null) return null;
    // ...then through the ratio into the ingredient's own terms.
    const inFrom = held * (m.from_qty / m.to_qty);
    return units.normalizeUnit(m.from_unit) === units.normalizeUnit(g.unit)
      ? inFrom : units.convertWithDensity(inFrom, m.from_unit, g.unit, d);
  }
  const stock = units.stockAmount(it);
  if (stock) return units.convertWithDensity(stock.amount, stock.unit, g.unit, d);
  const gUnit = units.normalizeUnit(g.unit);
  if (units.dimension(gUnit) === 'count' && (units.normalizeUnit(it.unit) === gUnit || (!gUnit && !it.unit))) return Number(it.quantity) || 0;
  return null;
}

// An ingredient that several things can supply (a bottle and lemons for
// lemon juice) gets `supply`: one entry per inventory row with how much
// of the need it could cover. The page lets the user tick which to use and
// shows each one's share. Single plain matches are left as they were.
function checkIngredient(g, factor, items, now) {
  const out = checkIngredientWithSupply(g, factor, items, now);
  if (!g.always_have) out.matches = matchRows(g, items, now);
  return out;
}

// Every in-stock item that is this ingredient (by name or a confirmed link),
// with how much of the recipe's unit it holds when that can be worked out.
// The prep walk-through offers these as the things to use.
function matchRows(g, items, now) {
  return matchItems(g, items).items.map((it) => {
    const days = daysUntil(it.expiration_date, now);
    return {
      item_id: it.id, name: it.name, unit: it.unit, quantity: it.quantity, location: it.location,
      have: supplyAmount(g, { item: it, map: null }, g.density), have_unit: g.unit,
      expires_in_days: days, expiry: days == null ? null : days < 0 ? 'expired' : days <= EXPIRING_DAYS ? 'soon' : 'ok',
    };
  }).sort((a, b) => (a.expires_in_days == null) - (b.expires_in_days == null) || a.expires_in_days - b.expires_in_days);
}

function checkIngredientWithSupply(g, factor, items, now) {
  const base = checkIngredientBase(g, factor, items, now);
  if (g.always_have) return base;
  const explicit = [];
  for (const src of g.sources || []) {
    for (const it of items.filter((i) => productKey(i.barcode, i.name) === src.item_key)) {
      explicit.push({ item: it, map: src.from_qty ? src : null });
    }
  }
  if (!explicit.length) return base;
  const rows = matchItems(g, items).items.map((it) => ({ item: it, map: null }));
  for (const e of explicit) {
    const at = rows.findIndex((r) => r.item.id === e.item.id);
    if (at === -1) rows.push(e); else rows[at] = e;
  }
  const need = base.need_qty != null ? base.need_qty : (g.qty_max == null ? null : g.qty_max * factor);
  const supply = rows.map((r) => {
    const days = daysUntil(r.item.expiration_date, now);
    return {
      item_id: r.item.id, name: r.item.name, unit: r.item.unit, quantity: r.item.quantity, location: r.item.location,
      map: r.map, have: supplyAmount(g, r, g.density), have_unit: g.unit,
      expires_in_days: days, expiry: days == null ? null : days < 0 ? 'expired' : days <= EXPIRING_DAYS ? 'soon' : 'ok',
    };
  }).sort((a, b) => (a.expires_in_days == null) - (b.expires_in_days == null) || a.expires_in_days - b.expires_in_days);
  const out = { ...base, supply, need_qty: need };
  const known = supply.filter((s) => s.have != null);
  if (!known.length || need == null) {
    if (base.status === 'missing') out.status = 'cant_compare';
    return out;
  }
  const total = known.reduce((s, r) => s + r.have, 0);
  out.usage = { used: need, have: total, unit: g.unit, percent_of_package: null, percent_of_stock: total ? (need / total) * 100 : null };
  out.status = need <= total + 1e-9 ? 'have' : 'short';
  if (out.status === 'short') { out.short_by = need - total; out.short_by_display = need - total; } else { delete out.short_by; delete out.short_by_display; }
  out.suggested = g.brand_only ? [] : candidates(g, items, supply.map((x) => x.item_id));
  const soonest = supply.map((s) => s.expires_in_days).filter((d) => d != null).sort((a, b) => a - b)[0];
  out.expires_in_days = soonest == null ? null : soonest;
  out.expiry = soonest == null ? null : soonest < 0 ? 'expired' : soonest <= EXPIRING_DAYS ? 'soon' : 'ok';
  if (!out.matched) out.matched = { id: supply[0].item_id, name: supply[0].name, unit: supply[0].unit, quantity: supply[0].quantity, location: supply[0].location };
  return out;
}

function dedupe(list) {
  const seen = new Set();
  return list.filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true))).slice(0, 3);
}

function check(householdId, recipe, factor = 1, now = new Date()) {
  const items = activeItems(householdId);
  const rows = recipe.ingredients.map((g) => checkIngredient(g, factor, items, now));
  const count = (s) => rows.filter((r) => r.status === s).length;
  return {
    factor,
    rows,
    summary: {
      have: count('have') + count('always') + count('to_taste'),
      short: count('short'),
      missing: count('missing'),
      cant_compare: count('cant_compare'),
      expired: rows.filter((r) => r.expiry === 'expired').length,
      expiring: rows.filter((r) => r.expiry === 'soon').length,
    },
  };
}

module.exports = {
  setSubNote, sniffImage, setImage, getImage, deleteImage,
  clean, createRecipe, replaceRecipe, deleteRecipe, listRecipes, getRecipe, linkIngredient, acceptProduct,
  scaleFactor, scaled, check, daysUntil, productKey, activeItems, normName,
};
