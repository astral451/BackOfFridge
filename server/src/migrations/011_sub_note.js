// Migration 011: recipe_ingredients.sub_note. What the cook actually used
// instead of this ingredient ("white wine"), added while cooking. Free text
// and optional; the recipe form no longer asks for substitutions up front.
module.exports = function subNote(db) {
  db.exec('ALTER TABLE recipe_ingredients ADD COLUMN sub_note TEXT;');
};
