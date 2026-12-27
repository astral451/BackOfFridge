// Units for recipes (docs/recipes-design.md): parsing unit words,
// converting inside one dimension (volume or weight), and the bridge
// between them for a food whose density is known - "2 tbsp of salt out of
// a 12 oz container is how much of the container?". Also meant for price
// comparison later.
//
// Volume and weight are only bridged with a density (grams per ml). The
// built-in table covers common pantry foods; a household can override it per
// ingredient. With no density the answer is null, never a guess.

// Base units: volume in millilitres, weight in grams.
const UNITS = {
  tsp: { dim: 'volume', f: 4.92892 },
  tbsp: { dim: 'volume', f: 14.7868 },
  floz: { dim: 'volume', f: 29.5735 },
  cup: { dim: 'volume', f: 236.588 },
  pt: { dim: 'volume', f: 473.176 },
  qt: { dim: 'volume', f: 946.353 },
  gal: { dim: 'volume', f: 3785.41 },
  ml: { dim: 'volume', f: 1 },
  l: { dim: 'volume', f: 1000 },
  g: { dim: 'weight', f: 1 },
  kg: { dim: 'weight', f: 1000 },
  oz: { dim: 'weight', f: 28.3495 },
  lb: { dim: 'weight', f: 453.592 },
};

const ALIASES = {
  tsp: 'tsp', tsps: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp', t: 'tsp',
  tbsp: 'tbsp', tbsps: 'tbsp', tbs: 'tbsp', tbl: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp', T: 'tbsp',
  cup: 'cup', cups: 'cup', c: 'cup',
  'fl oz': 'floz', floz: 'floz', 'fluid ounce': 'floz', 'fluid ounces': 'floz', 'fl. oz': 'floz', 'fl. oz.': 'floz',
  pt: 'pt', pint: 'pt', pints: 'pt',
  qt: 'qt', quart: 'qt', quarts: 'qt',
  gal: 'gal', gallon: 'gal', gallons: 'gal',
  ml: 'ml', milliliter: 'ml', milliliters: 'ml', millilitre: 'ml', millilitres: 'ml',
  l: 'l', liter: 'l', liters: 'l', litre: 'l', litres: 'l',
  g: 'g', gram: 'g', grams: 'g', gm: 'g',
  kg: 'kg', kilogram: 'kg', kilograms: 'kg', kilo: 'kg',
  oz: 'oz', ounce: 'oz', ounces: 'oz', 'oz.': 'oz',
  lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb', 'lb.': 'lb',
};

// A unit word as the canonical measure (tsp, tbsp, cup, floz, ml, oz...),
// or, for anything else ("clove", "cans"), the word lowercased and
// singularised so "cloves" and "clove" compare equal. '' stays ''.
function normalizeUnit(word) {
  const raw = String(word || '').trim();
  if (!raw) return '';
  if (ALIASES[raw] && raw === 'T') return 'tbsp'; // capital T is tablespoon, t is teaspoon
  const lower = raw.toLowerCase().replace(/\s+/g, ' ');
  if (ALIASES[lower]) return ALIASES[lower];
  return lower.length > 3 && lower.endsWith('s') && !lower.endsWith('ss') ? lower.slice(0, -1) : lower;
}

function dimension(unit) {
  const u = UNITS[normalizeUnit(unit)];
  return u ? u.dim : 'count';
}

// qty in `from` -> qty in `to`, only inside one dimension. null otherwise.
function convert(qty, from, to) {
  const a = UNITS[normalizeUnit(from)];
  const b = UNITS[normalizeUnit(to)];
  if (!a || !b || a.dim !== b.dim) return null;
  return (qty * a.f) / b.f;
}

// Grams per millilitre, for common foods. Matched on whole words in the
// ingredient name; the first (longest-phrase) hit wins. Rough, and meant to
// be: a level tablespoon of table salt is ~18 g, but kosher salt is half
// that, so the household can set its own (density override).
const DENSITY = [
  ['kosher salt', 0.6], ['sea salt', 1.0], ['table salt', 1.2], ['salt', 1.15],
  ['brown sugar', 0.93], ['powdered sugar', 0.56], ['sugar', 0.85],
  ['flour', 0.53], ['cornstarch', 0.54], ['baking powder', 0.9], ['baking soda', 1.1],
  ['cocoa', 0.45], ['oats', 0.34], ['rice', 0.85], ['breadcrumbs', 0.45],
  ['butter', 0.96], ['shortening', 0.88], ['olive oil', 0.91], ['oil', 0.92],
  ['honey', 1.42], ['juice', 1.04], ['maple syrup', 1.33], ['syrup', 1.33], ['molasses', 1.4],
  ['milk', 1.03], ['cream', 1.0], ['yogurt', 1.03], ['sour cream', 1.0],
  ['broth', 1.0], ['stock', 1.0], ['water', 1.0], ['wine', 0.99], ['vinegar', 1.01],
  ['soy sauce', 1.15], ['ketchup', 1.15], ['mustard', 1.05], ['mayonnaise', 0.95],
  ['peanut butter', 1.08], ['paprika', 0.45], ['cinnamon', 0.56], ['onion powder', 0.4],
  ['chocolate chips', 0.72], ['chocolate chip', 0.72], ['vanilla', 0.88], ['nutmeg', 0.5], ['ginger', 0.4], ['cloves', 0.45], ['garlic powder', 0.6], ['garlic', 0.6], ['pepper', 0.45], ['cheese', 0.45], ['parmesan', 0.4],
];

function densityFor(name) {
  const text = ' ' + String(name || '').toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ') + ' ';
  let best = null;
  for (const [phrase, d] of DENSITY) {
    if (text.includes(' ' + phrase + ' ') && (!best || phrase.length > best[0].length)) best = [phrase, d];
  }
  return best ? best[1] : null;
}

// qty in `unit` -> grams or millilitres-free "base" in the other
// dimension via density. Returns { grams, ml } (either may be null).
function baseAmounts(qty, unit, density) {
  const u = UNITS[normalizeUnit(unit)];
  if (!u) return { grams: null, ml: null };
  if (u.dim === 'weight') {
    const grams = qty * u.f;
    return { grams, ml: density ? grams / density : null };
  }
  const ml = qty * u.f;
  return { grams: density ? ml * density : null, ml };
}

// Converts across dimensions when a density is known: 2 tbsp of salt in oz.
// Falls back to plain convert() inside a dimension. null when it can't.
function convertWithDensity(qty, from, to, density) {
  const inside = convert(qty, from, to);
  if (inside != null) return inside;
  const target = UNITS[normalizeUnit(to)];
  if (!target || !density) return null;
  const { grams, ml } = baseAmounts(qty, from, density);
  if (target.dim === 'weight') return grams == null ? null : grams / target.f;
  return ml == null ? null : ml / target.f;
}

// "12 oz", "40 oz", "237 ml", "12 x 12 fl oz", "1.5 lb" -> { count, amount, unit }
// (count is the pack multiplier; 1 when none). null when the text is not a
// size - "can", "bag", "".
function parseSize(text) {
  const t = String(text || '').trim().toLowerCase();
  let m = t.match(/^(\d+)\s*x\s*(\d+(?:\.\d+)?)\s*([a-z. ]+)$/);
  let count = 1;
  if (m) count = parseInt(m[1], 10);
  else m = t.match(/^(\d+(?:\.\d+)?|\d*\.\d+)\s*([a-z. ]+)$/);
  if (!m) return null;
  const amount = parseFloat(m.length === 4 ? m[2] : m[1]);
  const unit = normalizeUnit(m.length === 4 ? m[3] : m[2]);
  return UNITS[unit] ? { count, amount, unit } : null;
}

// How much of a measured thing an inventory item holds, in its own
// measure: { amount, unit, per_package, packages } or null when the item
// has no measurable size ("2 cans" with no size).
//   unit "12 oz", quantity 2        -> 24 oz, in packages of 12
//   unit "oz",    quantity 12       -> 12 oz (the amount is the quantity)
//   fill-level, 2 jugs, open one 40% -> counts one full + 40% of the open one
function stockAmount(item) {
  const size = parseSize(item.unit);
  if (size) {
    const per = size.amount * size.count;
    const q = Number(item.quantity) || 0;
    let packages = q;
    if (item.tracking_mode === 'fill_level' && item.fill_percent != null && q >= 1) {
      packages = (q - 1) + item.fill_percent / 100;
    }
    return { amount: per * packages, unit: size.unit, per_package: per, packages };
  }
  const bare = normalizeUnit(item.unit);
  if (UNITS[bare]) {
    const q = Number(item.quantity) || 0;
    return { amount: q, unit: bare, per_package: Number(item.purchased_quantity) || q, packages: 1 };
  }
  return null;
}

// g/ml worked out from the household's own figure for one package: a 12 oz
// bag that holds "2 cup" is 340 g / 473 ml = 0.72 g/ml. null when the item
// has no equivalency, no sized package, or both are the same kind of measure.
function equivalencyDensity(item) {
  if (!(item.equiv_qty > 0) || !item.equiv_unit) return null;
  const size = parseSize(item.unit);
  if (!size) return null;
  const a = baseAmounts(size.amount, size.unit, null);
  const b = baseAmounts(item.equiv_qty, item.equiv_unit, null);
  if (a.grams != null && b.ml != null) return a.grams / b.ml;
  if (a.ml != null && b.grams != null) return b.grams / a.ml;
  return null;
}

// What a recipe ingredient takes out of an item: how much in the item's
// own measure, the share of one package, and of what's on hand. Null when
// units can't be bridged (volume vs weight with no density, or a count
// like "3 cloves" against a measured item).
// `density` (g/ml) overrides the table.
function usage(need, item, density) {
  const stock = stockAmount(item);
  if (!stock) return null;
  const d = equivalencyDensity(item) || density || densityFor(item.name) || densityFor(need.name);
  const used = convertWithDensity(need.qty, need.unit, stock.unit, d);
  if (used == null) return null;
  return {
    used, unit: stock.unit, have: stock.amount,
    percent_of_package: stock.per_package ? (used / stock.per_package) * 100 : null,
    percent_of_stock: stock.amount ? (used / stock.amount) * 100 : null,
    enough: used <= stock.amount + 1e-9,
    density: d || null,
  };
}

// Friendly amounts: 0.5 -> "1/2", 1.333 -> "1 1/3", 2 -> "2". Falls back to
// up to 2 decimals when no common fraction is close.
const FRACTIONS = [[1 / 8, '1/8'], [1 / 4, '1/4'], [1 / 3, '1/3'], [3 / 8, '3/8'], [1 / 2, '1/2'],
  [5 / 8, '5/8'], [2 / 3, '2/3'], [3 / 4, '3/4'], [7 / 8, '7/8']];
function formatQty(n) {
  if (n == null || !Number.isFinite(n)) return '';
  const whole = Math.floor(n + 1e-9);
  const frac = n - whole;
  if (frac < 0.02) return String(whole);
  if (frac > 0.98) return String(whole + 1);
  for (const [v, s] of FRACTIONS) {
    if (Math.abs(frac - v) < 0.02) return whole ? `${whole} ${s}` : s;
  }
  return String(Math.round(n * 100) / 100);
}

// Steps a scaled amount up/down to a readable unit inside its dimension:
// 3 tsp -> 1 tbsp, 4 tbsp -> 1/4 cup, 48 tsp -> 1 cup. Only the kitchen
// volume ladder tsp < tbsp < cup, and oz < lb. Everything else is left.
function tidy(qty, unit) {
  const u = normalizeUnit(unit);
  let q = qty;
  let un = u;
  if (un === 'tsp' && q >= 3) { q /= 3; un = 'tbsp'; }
  if (un === 'tbsp' && q >= 4) { q /= 16; un = 'cup'; }
  if (un === 'tbsp' && q < 1 && q > 0) { q *= 3; un = 'tsp'; }
  if (un === 'cup' && q < 0.25 && q > 0) { q *= 16; un = 'tbsp'; }
  if (un === 'oz' && q >= 16) { q /= 16; un = 'lb'; }
  return { qty: q, unit: un };
}

module.exports = {
  UNITS, normalizeUnit, dimension, convert, convertWithDensity, densityFor, baseAmounts,
  parseSize, stockAmount, usage, equivalencyDensity, formatQty, tidy,
};
