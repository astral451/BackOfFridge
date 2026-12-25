// Every schema migration, in order. To change the schema, add a new file
// (next number) and append it here - never edit one that has shipped, since
// databases that already ran it won't run it again.
module.exports = [
  { version: 1, name: 'baseline', up: require('./001_baseline') },
  { version: 2, name: 'households', up: require('./002_households') },
  { version: 3, name: 'purchased_quantity', up: require('./003_purchased_quantity') },
  { version: 4, name: 'prev_fill_percent', up: require('./004_prev_fill_percent') },
  { version: 5, name: 'barcodes', up: require('./005_barcodes') },
  { version: 6, name: 'trips', up: require('./006_trips') },
  { version: 7, name: 'recipes', up: require('./007_recipes') },
  { version: 8, name: 'equivalency', up: require('./008_equivalency') },
  { version: 9, name: 'sources_and_product_equiv', up: require('./009_sources_and_product_equiv') },
  { version: 10, name: 'brand_only', up: require('./010_brand_only') },
  { version: 11, name: 'sub_note', up: require('./011_sub_note') },
  { version: 12, name: 'recipe_images', up: require('./012_recipe_images') },
  { version: 13, name: 'recipe_cooked', up: require('./013_recipe_cooked') },
  { version: 14, name: 'row_actions', up: require('./014_row_actions') },
];
