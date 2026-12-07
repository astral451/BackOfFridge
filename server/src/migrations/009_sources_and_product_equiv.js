// Migration 009.
// - products.equiv_qty / equiv_unit: the per-package equivalency (migration
//   008, on items) remembered with the barcode, so scanning a barcode that
//   was bought before brings it back like the unit and location.
// - recipe_ingredients.sources: other inventory items that can supply an
//   ingredient (lemons for lemon juice), JSON: [{ item_key, per_qty,
//   per_unit }]. per_qty/per_unit is the user's own yield for ONE of that
//   item ("1 lemon = 3 tbsp"), left out when the item is measured (a bottle).
module.exports = function sourcesAndProductEquiv(db) {
  db.exec(`
    ALTER TABLE products ADD COLUMN equiv_qty REAL;
    ALTER TABLE products ADD COLUMN equiv_unit TEXT;
    ALTER TABLE recipe_ingredients ADD COLUMN sources TEXT;
  `);
};
