// Migration 010: recipe_ingredients.brand_only. 1 means the ingredient is
// one specific product (item_key): "Kerrygold butter", and only that counts.
// 0 (the default) is "any brand will do": exact name matches, plus the
// products the household has accepted for it (recipe_ingredients.sources).
module.exports = function brandOnly(db) {
  db.exec('ALTER TABLE recipe_ingredients ADD COLUMN brand_only INTEGER NOT NULL DEFAULT 0;');
};
