// Migration 008: equivalency per package (docs/recipes-design.md).
// A 12 oz bag of shredded cheese that says "about 2 cups" on the label:
// equiv_qty = 2, equiv_unit = 'cup'. It is per individual package, not for
// the whole quantity: two bags still mean 2 cups each. NULL when not set
// (the common case). Lets recipes use the household's own weight <-> volume
// figure instead of the built-in density table.
module.exports = function equivalency(db) {
  db.exec(`
    ALTER TABLE items ADD COLUMN equiv_qty REAL;
    ALTER TABLE items ADD COLUMN equiv_unit TEXT;
  `);
};
