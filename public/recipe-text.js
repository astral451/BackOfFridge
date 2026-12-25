// Turns recipe text pasted from a website, message or card into the pieces
// of the recipe form: { title, servings, source, notes, ingredients, steps }.
// A best guess the person checks before saving, so it never throws away a
// line it can't read: an ingredient it can't split keeps its whole text as
// the name. Works in the browser (window.recipeText) and in node (tests).
(function (root) {
  var UNIT_WORDS = {
    teaspoon: 'tsp', teaspoons: 'tsp', tsp: 'tsp', tsps: 'tsp', tablespoon: 'tbsp', tablespoons: 'tbsp', tbsp: 'tbsp', tbsps: 'tbsp', tbs: 'tbsp', tbl: 'tbsp',
    cup: 'cup', cups: 'cup', c: 'cup', pint: 'pt', pints: 'pt', pt: 'pt', quart: 'qt', quarts: 'qt', qt: 'qt', gallon: 'gal', gallons: 'gal', gal: 'gal',
    ounce: 'oz', ounces: 'oz', oz: 'oz', pound: 'lb', pounds: 'lb', lb: 'lb', lbs: 'lb', gram: 'g', grams: 'g', g: 'g', kilogram: 'kg', kilograms: 'kg', kg: 'kg',
    milliliter: 'ml', milliliters: 'ml', ml: 'ml', liter: 'l', liters: 'l', l: 'l',
    clove: 'clove', cloves: 'clove', can: 'can', cans: 'can', slice: 'slice', slices: 'slice', stick: 'stick', sticks: 'stick', head: 'head', heads: 'head',
    bunch: 'bunch', bunches: 'bunch', pinch: 'pinch', dash: 'dash', piece: 'piece', pieces: 'piece', package: 'package', packages: 'package', bag: 'bag', bags: 'bag'
  };
  var WORD_NUMS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, half: 0.5 };
  var VULGAR = { '\u00bd': 0.5, '\u2153': 1 / 3, '\u2154': 2 / 3, '\u00bc': 0.25, '\u00be': 0.75, '\u215b': 0.125, '\u215c': 0.375 };
  var JUNK = /^(\d(\.\d)?\s*stars?|\d(\.\d)?\s+from\s+[\d,]+\s+(reviews?|ratings?)|[\d,]+\s+(reviews?|ratings?)|print( recipe)?|save( recipe)?|jump to recipe|pin( it)?|rate( this)?( recipe)?|share|advertisement)$/i;
  var ING_HEAD = /^(ingredients?|what you.?ll need|you.?ll need)\s*:?$/i;
  var STEP_HEAD = /^(instructions?|directions?|steps?|method|preparation|procedure)\s*:?$/i;
  var EQUIP_HEAD = /^(equipment|tools|you.?ll need these)\s*:?$/i;
  var TIME_BIT = /^(prep time|cook time|total time|(\d+\s*)?(minutes?|mins?|hours?|hrs?)(\s*\d+)?|\d+)$/i;
  var PREP_WORDS = /^(softened|minced|chopped|diced|sliced|melted|grated|crushed|peeled|divided|beaten|shredded|cubed|drained|rinsed|toasted|sifted|room temperature)$/i;
  var SIZES = /^(large|medium|small|big)$/i;
  var NOTE_HEAD = /^(notes?|recipe notes?|tips?|cook'?s notes?)\s*:?$/i;
  var BULLET = /^[\s\u2022\u00b7\u25aa\u25cf*\-\u2013\u2014]+/;

  function num(t) {
    t = String(t).trim();
    var m = t.match(/^(\d+)\s*(?:and|\s)\s*(\d+)\s*\/\s*(\d+)$/i);
    if (m) return +m[1] + m[2] / m[3];
    m = t.match(/^(\d+)\s*\/\s*(\d+)$/);
    if (m) return m[1] / m[2];
    m = t.match(/^(\d+)\s*([\u00bd\u2153\u2154\u00bc\u00be\u215b\u215c])$/);
    if (m) return +m[1] + VULGAR[m[2]];
    if (VULGAR[t]) return VULGAR[t];
    if (/^(\d+\.?\d*|\.\d+)$/.test(t)) return parseFloat(t);
    return NaN;
  }
  var NUM = '(?:\\d+\\s*(?:and\\s+|\\s)\\s*\\d+\\s*/\\s*\\d+|\\d+\\s*/\\s*\\d+|\\d+\\s*[\\u00bd\\u2153\\u2154\\u00bc\\u00be\\u215b\\u215c]|[\\u00bd\\u2153\\u2154\\u00bc\\u00be\\u215b\\u215c]|\\d+\\.\\d+|\\.\\d+|\\d+)';
  var AMOUNT_RE = new RegExp('^(' + NUM + ')(?:\\s*(?:-|\\u2013|to)\\s*(' + NUM + '))?(?![\\d/])\\s*', 'i');

  // "1 and 1/4 cups (250g) packed brown sugar, sifted" -> pieces.
  function parseIngredient(line) {
    var text = line.replace(BULLET, '').replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
    var out = { name: text, qty_min: null, qty_max: null, unit: '', prep: '' };
    var rest = text;
    var m = rest.match(AMOUNT_RE);
    if (m) {
      var lo = num(m[1]);
      var hi = m[2] ? num(m[2]) : lo;
      if (!isNaN(lo) && !isNaN(hi) && hi >= lo) { out.qty_min = lo; out.qty_max = hi; rest = rest.slice(m[0].length); }
    } else {
      m = rest.match(/^(a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half)\b\s*(?:of\s+)?/i);
      if (m && (WORD_NUMS[m[1].toLowerCase()] != null)) { out.qty_min = out.qty_max = WORD_NUMS[m[1].toLowerCase()]; rest = rest.slice(m[0].length); }
    }
    var prep = [];
    if (out.qty_min != null) {
      // "(250g)" straight after the amount or unit is a metric equivalent: kept as a note.
      var size = rest.match(/^(large|medium|small|big)\s+([A-Za-z]+)\b/i);
      if (size && UNIT_WORDS[size[2].toLowerCase()] && size[2].toLowerCase() !== 'c') { prep.push(size[1].toLowerCase()); rest = rest.slice(size[1].length).replace(/^\s+/, ''); }
      var u = rest.match(/^([A-Za-z]+)\.?\s*/);
      if (u && UNIT_WORDS[u[1].toLowerCase()]) {
        out.unit = UNIT_WORDS[u[1].toLowerCase()];
        rest = rest.slice(u[0].length).replace(/^of\s+/i, '');
      }
      // "1 (2 to 3-pound) turkey breast": the size in brackets is the real amount.
      var sz = out.qty_min === 1 && !out.unit && rest.match(new RegExp('^\\(\\s*(' + NUM + ')(?:\\s*(?:-|\\u2013|to)\\s*(' + NUM + '))?[\\s-]*([A-Za-z]+)\\s*\\)\\s*', 'i'));
      if (sz && UNIT_WORDS[sz[3].toLowerCase()]) {
        out.qty_min = num(sz[1]); out.qty_max = sz[2] ? num(sz[2]) : out.qty_min; out.unit = UNIT_WORDS[sz[3].toLowerCase()];
        rest = rest.slice(sz[0].length);
      }
      var p = rest.match(/^\(([^)]*\d[^)]*)\)\s*/);
      if (p) { prep.push(p[1].trim()); rest = rest.slice(p[0].length); }
    }
    var tail = rest.match(/\s*\(([^)]*)\)\s*$/); // "(do not use frozen)" at the end
    if (tail) { prep.push(tail[1].trim()); rest = rest.slice(0, tail.index); }
    var comma = rest.indexOf(',');
    if (comma > 0) { prep.push(rest.slice(comma + 1).trim()); rest = rest.slice(0, comma); }
    var last = rest.match(/^(.+\S)\s+(\S+)$/); // "garlic minced": a trailing prep word
    if (last && PREP_WORDS.test(last[2])) { prep.push(last[2]); rest = last[1]; }
    rest = rest.replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '');
    if (rest) out.name = rest;
    else if (out.qty_min == null) out.name = text;
    out.prep = prep.filter(Boolean).join('; ');
    return out;
  }

  function parse(raw) {
    var lines = String(raw || '').replace(/\r/g, '').split('\n').map(function (l) { return l.replace(/\u00a0/g, ' '); });
    var trimmed = lines.map(function (l) { return l.trim(); });
    var out = { title: '', servings: null, source: '', notes: '', equipment: [], ingredients: [], steps: [] };
    var i = 0;
    while (i < trimmed.length && !trimmed[i]) i++;
    if (i < trimmed.length) out.title = trimmed[i++].replace(BULLET, '');
    var mode = 'head';
    var intro = [];
    var noteLines = [];
    var stepBuf = null;
    function flushStep() { if (stepBuf && stepBuf.trim()) out.steps.push(stepBuf.trim()); stepBuf = null; }
    for (; i < trimmed.length; i++) {
      var t = trimmed[i];
      if (ING_HEAD.test(t)) { flushStep(); mode = 'ing'; continue; }
      if (STEP_HEAD.test(t)) { flushStep(); mode = 'step'; continue; }
      if (EQUIP_HEAD.test(t)) { flushStep(); mode = 'equip'; continue; }
      if (NOTE_HEAD.test(t)) { flushStep(); mode = 'note'; continue; }
      if (!t || JUNK.test(t.replace(BULLET, ''))) continue;
      if (mode === 'head') {
        var body = t.replace(BULLET, '');
        var sv = body.match(/(?:yield|serves|servings|makes)\s*:?\s*(?:serves|makes|about)?\s*(\d+(?:\.\d+)?)/i);
        if (sv && !out.servings) out.servings = parseFloat(sv[1]);
        var au = body.match(/Author:\s*(.+?)(?=Prep Time|Cook Time|Total Time|Yield|Serves|Servings|Calories|Keyword|Course|Cuisine|$)/i);
        if (au && !out.source) out.source = au[1].trim();
        // Time bits ("10", "minutes"), and the run-on "Course: ... Author: ..." line, are details we don't keep.
        if (TIME_BIT.test(body) || /^(author|prep time|cook time|total time|yield|serves|servings|makes|course|cuisine|keyword|calories)\b/i.test(body)) continue;
        intro.push(body);
      } else if (mode === 'ing') {
        var item = t.replace(BULLET, '');
        // A line with no bullet, no amount and no list punctuation is a group heading ("Pumpkin Pie").
        var bulleted = BULLET.test(t) && t !== item;
        var amount = AMOUNT_RE.test(item) || /^(a|an|one|two|three|four|five|six|seven|eight|nine|ten|half)\b/i.test(item);
        var anyBullets = trimmed.some(function (x, j) { return j > i && /^[\u2022\u00b7*\-]/.test(x); });
        if (!bulleted && !amount && anyBullets) continue;
        out.ingredients.push(parseIngredient(item));
      } else if (mode === 'step') {
        var sm = t.match(/^(?:step\s*)?(\d+)\s*[.):]\s*(.*)$/i) || t.match(/^[\u2022\u00b7*\-]\s*(.*)$/);
        if (sm) { flushStep(); stepBuf = sm[sm.length - 1]; } else stepBuf = stepBuf ? stepBuf + ' ' + t : t;
      } else if (mode === 'equip') {
        out.equipment.push(t.replace(BULLET, ''));
      } else if (mode === 'note') {
        noteLines.push(t.replace(BULLET, ''));
      }
    }
    flushStep();
    out.notes = intro.concat(noteLines).join('\n');
    return out;
  }

  var api = { parse: parse, parseIngredient: parseIngredient };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.recipeText = api;
})(typeof window !== 'undefined' ? window : this);
