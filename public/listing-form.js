// @ts-nocheck — browser glue, like site.js.
/* ════════════════════════════════════════════════════════════════
   Listing categories on the website: the dynamic Sell form, the Shop
   category filters, and the product details sheet.

   Everything category-specific (subcategories, products, units, extra
   fields) comes from market.categories, which reads the database. This
   file only knows how to draw and read a field of each type, so a new
   category or field added in Admin → Categories works without code changes.
   ════════════════════════════════════════════════════════════════ */

var LCATS = [], LUNITS = {}, LSEEDVAR = {}, LCATS_READY = false, _lcatsPromise = null;

function loadListingCategories() {
  if (_lcatsPromise) return _lcatsPromise;
  _lcatsPromise = fetch('/api/trpc/market.categories')
    .then(function(r){ return r.json(); })
    .then(function(d){
      var j = (d && d.result && d.result.data && d.result.data.json) || {};
      LCATS = j.categories || [];
      LUNITS = j.units || {};
      LSEEDVAR = j.seedlingVarieties || {};
      LCATS_READY = true;
      renderSellCategoryTiles();
      renderShopCategoryRow();
      renderHomeCategoryRow();
      if (typeof productsLoaded !== 'undefined' && productsLoaded) { renderHomeGrid(); renderShopGrid(); }
    })
    .catch(function(){ _lcatsPromise = null; });
  return _lcatsPromise;
}

function lcat(slug) { for (var i = 0; i < LCATS.length; i++) if (LCATS[i].slug === slug) return LCATS[i]; return null; }
function lsub(cat, slug) { if (!cat) return null; for (var i = 0; i < cat.subcategories.length; i++) if (cat.subcategories[i].slug === slug) return cat.subcategories[i]; return null; }
function lunitsFor(cat, subSlug) { var s = lsub(cat, subSlug); return (s && s.units && s.units.length) ? s.units : cat.units; }
function lunitPlural(u, n) {
  if (n === 1) return u;
  if (LUNITS[u]) return LUNITS[u].plural;
  return typeof unitName === 'function' ? unitName(u, n || 2) : u + 's';
}
function lunitLabel(u) { return LUNITS[u] ? LUNITS[u].label : u; }
function lfieldApplies(f, subSlug) {
  if (f.onlyFor && f.onlyFor.indexOf(subSlug) < 0) return false;
  if (f.notFor && f.notFor.indexOf(subSlug) >= 0) return false;
  return true;
}
function lfieldsFor(cat, subSlug) { return (cat ? cat.fields : []).filter(function(f){ return lfieldApplies(f, subSlug); }); }
function lfieldShown(f, values) { return !f.showIf || f.showIf.values.indexOf(String(values[f.showIf.key] || '')) >= 0; }
function licon(name) {
  // An admin may type an icon name the page has no drawing for: fall back to a leaf.
  if (!name || !document.getElementById('i-' + name)) name = 'sprout';
  return '<svg class=ic aria-hidden=true><use href=#i-' + name + '></use></svg>';
}
function lfill(tpl, map) { return String(tpl || '').replace(/\{(\w+)\}/g, function(_, k){ return map[k] != null ? map[k] : ''; }); }

// How a spec value reads to a buyer: "Grafted", "8 months", "45 kg".
function specValueText(f, v) {
  if (v == null || v === '') return '';
  if (f.type === 'yesno') return v === 'yes' ? 'Yes' : 'No';
  if (f.type === 'number') return Number(v).toLocaleString() + (f.suffix && f.suffix !== 'KSh' ? ' ' + f.suffix : '');
  if (f.type === 'date') { var d = new Date(v); return isNaN(d) ? v : d.toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }); }
  return String(v);
}
// The short line under a product card's name: "Grafted · 8 months".
function cardSpecsText(catSlug, subSlug, specs) {
  var cat = lcat(catSlug); if (!cat || !specs) return '';
  var bits = [];
  lfieldsFor(cat, subSlug).forEach(function(f){
    if (!f.card || bits.length >= 3) return;
    var v = specs[f.key];
    if (v == null || v === '') return;
    if (f.type === 'yesno') { if (v === 'yes') bits.push(f.yesLabel || f.label.replace(/\?$/, '')); return; }
    if (f.key === 'trayPrice') return;
    bits.push(specValueText(f, v));
  });
  return bits.join(' · ');
}

/* ── Reusable dynamic fields ─────────────────────────────────
   dynFieldsHTML(fields, values, prefix) draws a list of field definitions;
   dynFieldsRead(container, fields) reads them back and finds the first
   missing required one; dynFieldsBind(container, fields, onChange) wires the
   tap-to-choose buttons and the show-if rules. Used by the Sell form and
   reusable anywhere else a category's details are needed. */
function dynFieldHTML(f, val, pfx) {
  var id = pfx + f.key;
  var v = val == null ? '' : String(val);
  var label = '<label for="' + id + '">' + escChat(f.label) + (f.required ? ' *' : ' <span class="opt">(optional)</span>') + '</label>';
  var input;
  var segOpts = f.type === 'yesno' ? [['yes','Yes'],['no','No']]
    : (f.type === 'select' && f.options.length <= 4 ? f.options.map(function(o){ return [o, o]; }) : null);
  if (segOpts) {
    input = '<input type="hidden" id="' + id + '" value="' + escChat(v) + '">' +
      '<div class="seg" role="radiogroup" aria-label="' + escChat(f.label) + '">' +
      segOpts.map(function(o){
        var on = o[0] === v;
        return '<button type="button" class="seg-btn' + (on ? ' on' : '') + '" role="radio" aria-checked="' + on + '" data-for="' + id + '" data-val="' + escChat(o[0]) + '">' + escChat(o[1]) + '</button>';
      }).join('') + '</div>';
  } else if (f.type === 'select') {
    input = '<select id="' + id + '"><option value="">Choose…</option>' +
      f.options.map(function(o){ return '<option' + (o === v ? ' selected' : '') + '>' + escChat(o) + '</option>'; }).join('') + '</select>';
  } else if (f.type === 'number') {
    input = '<div class="dyn-num"><input type="number" id="' + id + '" inputmode="decimal" step="any"' +
      (f.min != null ? ' min="' + f.min + '"' : '') + (f.max != null ? ' max="' + f.max + '"' : '') +
      ' value="' + escChat(v) + '" placeholder="' + escChat(f.placeholder || '') + '">' +
      (f.suffix ? '<span class="dyn-suffix">' + escChat(f.suffix) + '</span>' : '') + '</div>';
  } else if (f.type === 'textarea') {
    input = '<textarea id="' + id + '" maxlength="500" rows="2" placeholder="' + escChat(f.placeholder || '') + '">' + escChat(v) + '</textarea>';
  } else if (f.type === 'date') {
    input = '<input type="date" id="' + id + '" value="' + escChat(v) + '">';
  } else {
    input = '<input type="text" id="' + id + '" maxlength="80" value="' + escChat(v) + '" placeholder="' + escChat(f.placeholder || '') + '">';
  }
  return '<div class="form-group dyn-field" data-key="' + escChat(f.key) + '">' + label + input +
    (f.hint ? '<div class="farm-field-hint">' + escChat(f.hint) + '</div>' : '') + '</div>';
}
function dynFieldsHTML(fields, values, pfx) {
  return fields.map(function(f){ return dynFieldHTML(f, values[f.key], pfx); }).join('');
}
function dynFieldsRead(root, fields, pfx) {
  var values = {}, missing = null;
  fields.forEach(function(f){
    var el = document.getElementById(pfx + f.key);
    if (el) values[f.key] = String(el.value || '').trim();
  });
  fields.forEach(function(f){
    if (!lfieldShown(f, values)) { delete values[f.key]; return; }
    var v = values[f.key];
    if (v === '' || v == null) { delete values[f.key]; if (f.required && !missing) missing = f; return; }
    if (f.type === 'number') values[f.key] = Number(v);
  });
  return { values: values, missing: missing };
}
function dynFieldsApplyShowIf(root, fields, pfx) {
  var vals = {};
  fields.forEach(function(f){ var el = document.getElementById(pfx + f.key); if (el) vals[f.key] = el.value; });
  fields.forEach(function(f){
    var g = root.querySelector('.dyn-field[data-key="' + f.key + '"]');
    if (g) g.style.display = lfieldShown(f, vals) ? '' : 'none';
  });
}
function dynFieldsBind(root, fields, pfx, onChange) {
  if (root._dynBound) { root._dynFields = fields; root._dynOnChange = onChange; return; }
  root._dynBound = true; root._dynFields = fields; root._dynOnChange = onChange;
  root.addEventListener('click', function(e){
    var b = e.target.closest('.seg-btn'); if (!b || !root.contains(b)) return;
    var hidden = document.getElementById(b.getAttribute('data-for')); if (!hidden) return;
    var val = b.getAttribute('data-val');
    hidden.value = hidden.value === val && !b.closest('.dyn-field').querySelector('label').textContent.match(/\*/) ? '' : val;
    b.parentNode.querySelectorAll('.seg-btn').forEach(function(x){
      var on = x.getAttribute('data-val') === hidden.value;
      x.classList.toggle('on', on); x.setAttribute('aria-checked', on);
    });
    dynFieldsApplyShowIf(root, root._dynFields, pfx);
    if (root._dynOnChange) root._dynOnChange();
  });
  root.addEventListener('input', function(){ dynFieldsApplyShowIf(root, root._dynFields, pfx); if (root._dynOnChange) root._dynOnChange(); });
  root.addEventListener('change', function(){ dynFieldsApplyShowIf(root, root._dynFields, pfx); if (root._dynOnChange) root._dynOnChange(); });
}

/* ── The Sell form ──────────────────────────────────────────── */
var SELL = { cat: null, sub: null, editId: null, photos: [] };
var SELL_PFX = 'fs_';
var SELL_MAX_PHOTOS = 4;

function renderSellCategoryTiles() {
  var g = document.getElementById('sellCatGrid'); if (!g) return;
  if (!LCATS_READY) { g.innerHTML = '<p class="muted" style="grid-column:1/-1;text-align:center;padding:12px">Loading…</p>'; loadListingCategories(); return; }
  g.innerHTML = LCATS.map(function(c){
    return '<button type="button" class="sell-cat-tile' + (SELL.cat && SELL.cat.slug === c.slug ? ' on' : '') + '" data-cat="' + escChat(c.slug) + '" onclick="selectSellCategory(this.getAttribute(\'data-cat\'))">' +
      '<span class="sct-ic">' + caticon(c) + '</span><span class="sct-name">' + escChat(c.name) + '</span>' +
      (c.short ? '<span class="sct-short">' + escChat(c.short) + '</span>' : '') + '</button>';
  }).join('');
}

function revealSection(id, show) {
  var el = document.getElementById(id); if (!el) return;
  if (show && el.classList.contains('is-off')) { el.classList.remove('is-off'); el.classList.add('sell-reveal'); setTimeout(function(){ el.classList.remove('sell-reveal'); }, 400); }
  if (!show) el.classList.add('is-off');
}

// Remembers what the seller typed in the details so switching subcategory
// (or category and back) doesn't throw it away.
var SELL_KEPT = {};
function keepSellValues() {
  if (!SELL.cat) return;
  var r = dynFieldsRead(document, lfieldsFor(SELL.cat, SELL.sub), SELL_PFX).values;
  Object.keys(r).forEach(function(k){ SELL_KEPT[SELL.cat.slug + ':' + k] = r[k]; });
}

function selectSellCategory(slug, opts) {
  var cat = lcat(slug); if (!cat) return;
  if (SELL.cat && SELL.cat.slug !== slug) keepSellValues();
  var changed = !SELL.cat || SELL.cat.slug !== slug;
  SELL.cat = cat;
  if (changed) SELL.sub = null;
  document.querySelectorAll('.sell-cat-tile').forEach(function(t){ t.classList.toggle('on', t.getAttribute('data-cat') === slug); });
  var title = document.getElementById('ssProductTitle');
  if (title) title.textContent = 'What kind of ' + cat.name.replace(/ &.*$/, '').toLowerCase() + '?';
  var chips = document.getElementById('sellSubChips');
  if (chips) chips.innerHTML = cat.subcategories.map(function(s){
    return '<button type="button" class="sub-chip' + (SELL.sub === s.slug ? ' on' : '') + '" data-sub="' + escChat(s.slug) + '" onclick="selectSellSub(this.getAttribute(\'data-sub\'))">' + escChat(s.name) + '</button>';
  }).join('');
  revealSection('ssProduct', true);
  if (changed && !(opts && opts.keepInputs)) {
    // A different kind of product: amounts, units and names from the old
    // one don't apply any more.
    ['fProductOther','fVariety','fQty','fPrice','fMinOrder','fUnitCustom'].forEach(function(id){ var el = document.getElementById(id); if (el) el.value = ''; });
    var fp = document.getElementById('fPack'); if (fp) fp.value = '1';
    var ps = document.getElementById('fProductSel'); if (ps) ps.value = '';
    var fu = document.getElementById('fUnit'); if (fu) fu.innerHTML = '';
  }
  if (changed) {
    revealSection('sellProductWrap', false);
    revealSection('ssDetails', false);
    revealSection('ssPublish', false);
    if (!(opts && opts.noScroll)) setTimeout(function(){ var el = document.getElementById('ssProduct'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60);
  }
  updateSellProgress();
}

function selectSellSub(slug, opts) {
  var cat = SELL.cat; var sub = lsub(cat, slug); if (!sub) return;
  if (SELL.sub && SELL.sub !== slug) keepSellValues();
  var first = !SELL.sub;
  SELL.sub = slug;
  document.querySelectorAll('#sellSubChips .sub-chip').forEach(function(c){ c.classList.toggle('on', c.getAttribute('data-sub') === slug); });

  // Product name: suggestions for this subcategory, or type your own.
  var sel = document.getElementById('fProductSel'), other = document.getElementById('fProductOther');
  var prevName = (opts && opts.product) || currentSellProduct();
  var products = sub.products || [];
  sel.innerHTML = '<option value="">Choose…</option>' + products.map(function(p){ return '<option>' + escChat(p) + '</option>'; }).join('') + '<option value="__other">Other (type it)</option>';
  if (prevName && products.indexOf(prevName) >= 0) { sel.value = prevName; other.value = ''; }
  else if (prevName) { sel.value = '__other'; other.value = prevName; }
  else if (products.length === 1) sel.value = products[0];
  else sel.value = products.length ? '' : '__other';
  other.style.display = sel.value === '__other' ? '' : 'none';
  document.getElementById('fProductLabel').textContent = (cat.productLabel || 'Product name') + ' *';
  other.placeholder = cat.productPlaceholder || 'Type the product name';

  var vg = document.getElementById('fVarietyGroup');
  if (cat.variety) {
    vg.style.display = '';
    document.getElementById('fVarietyLabel').innerHTML = escChat(cat.variety.label) + ' <span class="opt">(optional)</span>';
    document.getElementById('fVariety').placeholder = cat.variety.placeholder || '';
  } else {
    vg.style.display = 'none';
    document.getElementById('fVariety').value = '';
  }
  updateSellVarietySuggestions();

  // Details: required ones first, the rest folded under "More details".
  var fields = lfieldsFor(cat, slug);
  var values = {};
  fields.forEach(function(f){
    var k = cat.slug + ':' + f.key;
    if (opts && opts.specs && opts.specs[f.key] != null) values[f.key] = opts.specs[f.key];
    else if (SELL_KEPT[k] != null) values[f.key] = SELL_KEPT[k];
    else if (sub.defaults && sub.defaults[f.key] != null) values[f.key] = sub.defaults[f.key];
  });
  var main = fields.filter(function(f){ return !f.optional; });
  var extra = fields.filter(function(f){ return f.optional; });
  var box = document.getElementById('sellDynFields');
  box.innerHTML = dynFieldsHTML(main, values, SELL_PFX);
  var more = document.getElementById('sellMoreWrap');
  document.getElementById('sellDynOptional').innerHTML = dynFieldsHTML(extra, values, SELL_PFX);
  more.style.display = extra.length ? '' : 'none';
  if (extra.some(function(f){ return values[f.key] != null && values[f.key] !== ''; })) more.open = true;
  var detailsRoot = document.getElementById('ssDetails');
  dynFieldsBind(detailsRoot, fields, SELL_PFX, function(){ updateSellPriceLabels(); updateSellProgress(); });
  dynFieldsApplyShowIf(detailsRoot, fields, SELL_PFX);

  // Units for this subcategory.
  var units = lunitsFor(cat, slug);
  var unitSel = document.getElementById('fUnit');
  var keepUnit = (opts && opts.unit) || unitSel.value;
  unitSel.innerHTML = units.map(function(u){ return '<option value="' + escChat(u) + '">' + escChat(lunitLabel(u)) + '</option>'; }).join('') +
    (cat.customUnit ? '<option value="__other">Other unit…</option>' : '');
  var custom = document.getElementById('fUnitCustom');
  if (keepUnit && units.indexOf(keepUnit) >= 0) { unitSel.value = keepUnit; custom.value = ''; }
  else if (keepUnit && keepUnit !== '__other' && opts && opts.unit && cat.customUnit) { unitSel.value = '__other'; custom.value = keepUnit; }
  else { unitSel.value = units[0]; custom.value = ''; }
  document.getElementById('fUnitLabel').textContent = (cat.unitLabel || 'Selling unit') + ' *';
  document.getElementById('fPackWrap').style.display = cat.packPricing ? '' : 'none';
  if (!cat.packPricing) document.getElementById('fPack').value = '1';
  document.getElementById('fMinOrderGroup').style.display = cat.minOrder ? '' : 'none';
  document.getElementById('fDesc').placeholder = cat.descriptionPlaceholder || 'Describe what you\'re selling…';
  onSellUnitChange();

  revealSection('sellProductWrap', true);
  revealSection('ssDetails', true);
  revealSection('ssPublish', true);
  renderSellPhotos();
  updateSellProgress();
  if (first && !(opts && opts.noScroll)) setTimeout(function(){ var el = document.getElementById('sellProductWrap'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 60);
}

function currentSellProduct() {
  var sel = document.getElementById('fProductSel'); if (!sel) return '';
  return sel.value === '__other' ? document.getElementById('fProductOther').value.trim() : sel.value;
}
function onSellProductChange() {
  var sel = document.getElementById('fProductSel');
  var other = document.getElementById('fProductOther');
  other.style.display = sel.value === '__other' ? '' : 'none';
  if (sel.value === '__other') setTimeout(function(){ other.focus(); }, 30);
  updateSellVarietySuggestions();
  updateSellPriceLabels();
  updateSellProgress();
}
// Known varieties for the chosen plant: nursery varieties for seedlings,
// common produce varieties otherwise. Shown as one-tap buttons as well as
// typing suggestions; any other variety can still be typed.
function sellVarietiesFor(product) {
  var p = String(product || '').trim();
  if (!p) return [];
  if (SELL.cat && SELL.cat.slug === 'seedlings' && SELL.sub !== 'seeds' && SELL.sub !== 'cuttings') {
    var key = p.toLowerCase().replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
    var v = LSEEDVAR[key] || LSEEDVAR[key.replace(/s$/, '')];
    if (v) return v;
  }
  return (typeof VARIETY_SUGGESTIONS !== 'undefined' && VARIETY_SUGGESTIONS[p]) || [];
}
function updateSellVarietySuggestions() {
  var list = document.getElementById('fVarietyList'); if (!list) return;
  var sugg = sellVarietiesFor(currentSellProduct());
  list.innerHTML = sugg.map(function(v){ return '<option value="' + escChat(v) + '">'; }).join('');
  renderSellVarietyChips(sugg);
}
function renderSellVarietyChips(sugg) {
  var box = document.getElementById('fVarietyChips'); if (!box) return;
  var cur = (document.getElementById('fVariety').value || '').trim().toLowerCase();
  if (!sugg || !sugg.length) { box.innerHTML = ''; box.style.display = 'none'; return; }
  box.style.display = '';
  box.innerHTML = '<span class="var-chips-h">Popular varieties, tap one:</span>' + sugg.map(function(v){
    var on = v.toLowerCase() === cur;
    return '<button type="button" class="var-chip' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-v="' + escChat(v) + '" onclick="pickSellVariety(this.getAttribute(\'data-v\'))">' + (on ? '✓ ' : '') + escChat(v) + '</button>';
  }).join('');
}
function pickSellVariety(v) {
  var input = document.getElementById('fVariety');
  input.value = input.value.trim().toLowerCase() === String(v).toLowerCase() ? '' : v;
  renderSellVarietyChips(sellVarietiesFor(currentSellProduct()));
  updateSellProgress();
}

function currentSellUnit() {
  var sel = document.getElementById('fUnit'); if (!sel) return '';
  return sel.value === '__other' ? document.getElementById('fUnitCustom').value.trim().toLowerCase() : sel.value;
}
function onSellUnitChange() {
  var sel = document.getElementById('fUnit');
  var custom = document.getElementById('fUnitCustom');
  custom.style.display = sel.value === '__other' ? '' : 'none';
  if (sel.value === '__other' && !custom.value) setTimeout(function(){ custom.focus(); }, 30);
  updateSellPriceLabels();
}
// Keeps every label about amounts and price in step with the unit:
// "How many seedlings do you have?", "KSh … per seedling", the minimum
// order, and the "buyers will see" line.
function updateSellPriceLabels() {
  var cat = SELL.cat; if (!cat) return;
  var unit = currentSellUnit() || 'unit';
  var pack = Math.max(1, Math.round(Number(document.getElementById('fPack').value) || 1));
  var plural = lunitPlural(unit, 2);
  document.getElementById('fQtyLabel').textContent = lfill(cat.quantityLabel || 'How many {units} do you have?', { units: plural, unit: unit }) + ' *';
  document.getElementById('fPriceLabel').textContent = lfill(cat.priceLabel || 'Price', { unit: unit, units: plural }) + ' *';
  document.getElementById('fPackUnit').textContent = lunitPlural(unit, pack);
  document.getElementById('fPerUnit').textContent = cat.packPricing ? '' : 'per ' + unit;
  document.getElementById('fPerUnit').style.display = cat.packPricing ? 'none' : '';
  var minUnit = pack > 1 ? 'packs of ' + pack + ' ' + lunitPlural(unit, pack) : plural;
  document.getElementById('fMinOrderUnit').textContent = minUnit;

  var price = Number(document.getElementById('fPrice').value);
  var qty = Number(document.getElementById('fQty').value);
  var minO = Number(document.getElementById('fMinOrder').value);
  var prev = document.getElementById('fPricePreview');
  if (price > 0) {
    var specs = dynFieldsRead(document, lfieldsFor(cat, SELL.sub), SELL_PFX).values;
    var line = 'KSh ' + price.toLocaleString() + ' ' + (pack > 1 ? 'for ' + pack + ' ' + lunitPlural(unit, pack) : 'per ' + unit);
    if (specs.negotiable === 'yes') line += ' (negotiable)';
    if (specs.trayPrice) line += ' · KSh ' + Number(specs.trayPrice).toLocaleString() + ' per tray' + (specs.traySize ? ' of ' + specs.traySize : '');
    if (qty > 0) line += ' · ' + qty.toLocaleString() + ' ' + lunitPlural(unit, qty) + ' available';
    if (cat.minOrder && minO > 1) line += ' · minimum order ' + minO.toLocaleString() + ' ' + minUnit;
    prev.innerHTML = '<svg class=ic aria-hidden=true><use href=#i-eye></use></svg> Buyers will see: <b>' + escChat(line) + '</b>';
    prev.style.display = '';
  } else prev.style.display = 'none';
}
document.addEventListener('input', function(e){
  var id = e.target && e.target.id;
  if (id === 'fPack' || id === 'fPrice' || id === 'fQty' || id === 'fMinOrder' || id === 'fUnitCustom') { updateSellPriceLabels(); updateSellProgress(); }
  if (id === 'fProductOther') { updateSellVarietySuggestions(); updateSellProgress(); }
  if (id === 'fVariety') renderSellVarietyChips(sellVarietiesFor(currentSellProduct()));
});

function updateSellProgress() {
  var steps = document.querySelectorAll('#page-sell .sell-step'); if (!steps.length) return;
  var s1 = !!SELL.cat, s2 = s1 && !!SELL.sub && !!currentSellProduct();
  var s3 = false;
  if (s2) {
    var r = dynFieldsRead(document, lfieldsFor(SELL.cat, SELL.sub), SELL_PFX);
    s3 = !r.missing && Number(document.getElementById('fQty').value) > 0 && Number(document.getElementById('fPrice').value) > 0 && !!currentSellUnit();
  }
  var done = [s1, s2, s3, false];
  var active = done.indexOf(false);
  steps.forEach(function(el, i){ el.classList.toggle('done', !!done[i]); el.classList.toggle('active', i === active); });
}

/* Photos: up to 6, the first is the cover. */
function renderSellPhotos() {
  var g = document.getElementById('sellPhotoGrid'); if (!g) return;
  importPendingScanPhoto();
  var html = SELL.photos.map(function(src, i){
    return '<div class="sp-thumb' + (i === 0 ? ' cover' : '') + '">' +
      '<img src="' + src + '" alt="Photo ' + (i + 1) + '">' +
      (i === 0 ? '<span class="sp-cover">Cover</span>' : '<button type="button" class="sp-act sp-star" title="Make this the cover photo" aria-label="Make this the cover photo" onclick="makeSellCover(' + i + ')">' + licon('star') + '</button>') +
      '<button type="button" class="sp-act sp-del" title="Remove photo" aria-label="Remove photo" onclick="removeSellPhoto(' + i + ')">' + licon('x') + '</button>' +
    '</div>';
  }).join('');
  if (SELL.photos.length < SELL_MAX_PHOTOS) {
    html += '<button type="button" class="sp-add" onclick="document.getElementById(\'fPhotoInput\').click()">' + licon('camera') +
      '<span>' + (SELL.photos.length ? 'Add more' : 'Add photos') + '</span></button>';
  }
  g.innerHTML = html;
  var hint = document.getElementById('sellPhotoHint');
  if (hint) hint.textContent = SELL.photos.length
    ? SELL.photos.length + ' of ' + SELL_MAX_PHOTOS + ' photos. Tap ★ to choose the cover photo buyers see first.'
    : 'Required. Add up to ' + SELL_MAX_PHOTOS + ' real photos; the first one is the cover.';
}
// A photo taken on the Scan page ("Zao, check my crop") becomes the cover.
function importPendingScanPhoto() {
  var p = typeof getPendingPhoto === 'function' ? getPendingPhoto() : null;
  if (!p || !p.photo) return;
  if (SELL.photos.indexOf(p.photo) < 0 && SELL.photos.length < SELL_MAX_PHOTOS) SELL.photos.unshift(p.photo);
  try { sessionStorage.removeItem(PENDING_PHOTO_KEY); } catch (e) {}
}
function renderScanAttach() { renderSellPhotos(); if (!LCATS_READY) loadListingCategories(); }
function handleSellPhoto(input) {
  var files = [].slice.call(input.files || []);
  input.value = '';
  var room = SELL_MAX_PHOTOS - SELL.photos.length;
  if (!files.length) return;
  if (files.length > room) showToast('You can add ' + room + ' more photo' + (room === 1 ? '' : 's') + '. Extra ones were skipped.', 'warn');
  files = files.slice(0, Math.max(0, room)).filter(function(f){ return /^image\//.test(f.type); });
  if (!files.length) return;
  showToast('Adding photo' + (files.length > 1 ? 's' : '') + '…', 'loading');
  var chain = Promise.resolve();
  files.forEach(function(file){
    chain = chain.then(function(){
      return new Promise(function(resolve){
        var reader = new FileReader();
        reader.onload = function(ev){
          compressImage(ev.target.result, 900, 0.7)
            .then(function(img){ return img.length > 390000 ? compressImage(img, 700, 0.55) : img; })
            .then(function(img){ return img.length > 390000 ? compressImage(img, 560, 0.5) : img; })
            .then(function(img){ if (SELL.photos.length < SELL_MAX_PHOTOS) SELL.photos.push(img); resolve(); });
        };
        reader.onerror = function(){ resolve(); };
        reader.readAsDataURL(file);
      });
    });
  });
  chain.then(function(){ renderSellPhotos(); showToast('Photo' + (files.length > 1 ? 's' : '') + ' added', 'success'); });
}
function makeSellCover(i) { var p = SELL.photos.splice(i, 1)[0]; SELL.photos.unshift(p); renderSellPhotos(); }
function removeSellPhoto(i) { SELL.photos.splice(i, 1); renderSellPhotos(); }

function sellFieldError(el, msg) {
  showToast(msg, 'warn');
  if (!el) return;
  var g = el.closest ? (el.closest('.form-group') || el) : el;
  g.scrollIntoView({ behavior: 'smooth', block: 'center' });
  g.classList.add('field-error');
  setTimeout(function(){ g.classList.remove('field-error'); }, 2600);
  if (el.focus && el.type !== 'hidden') setTimeout(function(){ try { el.focus({ preventScroll: true }); } catch (e) {} }, 350);
}

function submitListing() {
  var $ = function(id){ return document.getElementById(id); };
  var cat = SELL.cat;
  if (!cat) return sellFieldError($('sellCatGrid'), 'Please choose what you\'re selling');
  if (!SELL.sub) return sellFieldError($('sellSubChips'), 'Please choose the type of ' + cat.name.toLowerCase());
  var product = currentSellProduct();
  if (!product) return sellFieldError($('fProductSel').value === '__other' ? $('fProductOther') : $('fProductSel'), 'Please enter the ' + (cat.productLabel || 'product name').toLowerCase());
  var fields = lfieldsFor(cat, SELL.sub);
  var r = dynFieldsRead(document, fields, SELL_PFX);
  if (r.missing) {
    if (r.missing.optional) $('sellMoreWrap').open = true;
    return sellFieldError($(SELL_PFX + r.missing.key), 'Please fill in "' + r.missing.label + '"');
  }
  var unit = currentSellUnit();
  if (!unit) return sellFieldError($('fUnitCustom'), 'Please type your selling unit, e.g. sack');
  if (!/^[a-z0-9][a-z0-9 .\-\/()]{0,19}$/.test(unit)) return sellFieldError($('fUnitCustom'), 'Keep the unit short, e.g. "sack" or "20 litre jerrican"');
  var qty = Number($('fQty').value);
  if (!(qty > 0)) return sellFieldError($('fQty'), 'Please enter how many you have');
  var price = Number($('fPrice').value);
  if (!(price > 0)) return sellFieldError($('fPrice'), 'Please enter a price');
  var pack = cat.packPricing ? Math.max(1, Math.round(Number($('fPack').value) || 1)) : 1;
  var minOrder = cat.minOrder ? Math.round(Number($('fMinOrder').value) || 0) : 0;
  if (minOrder > 1 && minOrder * pack > qty) return sellFieldError($('fMinOrder'), 'The minimum order is more than you have available');
  if (!SELL.photos.length && !SELL.editId) return sellFieldError($('sellPhotoGroup'), 'Please add at least one photo');
  var loc = $('fLocation').value;
  if (!loc) return sellFieldError($('fLocation'), 'Please choose your county');
  var name = $('fName').value.trim(), phone = $('fPhone').value.trim();
  if (!name) return sellFieldError($('fName'), 'Please enter your name');
  if (!SELL.editId && phone.replace(/\D/g, '').length < 9) return sellFieldError($('fPhone'), 'Please enter your phone number');
  if (!CURRENT_USER) { showToast('Please sign in with Google to publish your listing', 'info'); enterApp(); return; }
  var needTerms = !CURRENT_USER.sellerTermsAccepted;
  if (needTerms && !$('fAgreeTerms').checked) return sellFieldError($('fAgreeTerms'), 'Please tick the box to agree to the Seller Terms');

  var payload = {
    cropName: product,
    variety: cat.variety ? ($('fVariety').value.trim() || undefined) : undefined,
    quantity: qty,
    quantityUnit: unit,
    packSize: pack,
    expectedPrice: price,
    minOrder: minOrder > 1 ? minOrder : null,
    categorySlug: cat.slug,
    subcategorySlug: SELL.sub,
    specs: r.values,
    title: $('fTitle').value.trim() || undefined,
    location: loc,
    subCounty: $('fSubCounty').value.trim() || undefined,
    ward: $('fWard').value.trim() || undefined,
    exactLocation: $('fExactLoc').value.trim() || undefined,
    description: $('fDesc').value.trim() || undefined,
    images: SELL.photos.length ? SELL.photos.slice(0, SELL_MAX_PHOTOS) : undefined
  };
  var editing = SELL.editId;
  if (editing) { payload.id = editing; if (!payload.variety) payload.variety = null; if (!payload.description) payload.description = null; }
  else {
    payload.farmerName = name;
    payload.farmerPhone = phone;
    payload.acceptSellerTerms = needTerms ? true : undefined;
    // Posting for a business (business.js): which one, and which branch.
    if (typeof sellBusinessPayload === 'function') {
      var biz = sellBusinessPayload();
      if (biz.businessId) payload.businessId = biz.businessId;
      if (biz.branchId) payload.branchId = biz.branchId;
    }
  }
  var btn = $('sellSubmitBtn');
  var idleText = btn.innerHTML;
  btn.disabled = true; btn.textContent = editing ? 'Saving…' : 'Publishing…';
  fetch('/api/trpc/market.' + (editing ? 'updateMyListing' : 'createPublic'), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: payload })
  })
  .then(function(r){ return r.json(); })
  .then(function(data){
    if (data.error) throw new Error(trpcErrorMessage(data.error) || 'Could not save your listing');
    btn.disabled = false; btn.innerHTML = idleText;
    if (CURRENT_USER) CURRENT_USER.sellerTermsAccepted = true;
    if (typeof loadProducts === 'function') loadProducts();
    if (editing) {
      showToast('Listing updated', 'success');
      resetForm(true);
      if (typeof loadMyListingsCard === 'function') loadMyListingsCard();
      openMyListings();
      return;
    }
    var res = (data.result && data.result.data && data.result.data.json) || {};
    if (res.duplicate) {
      showToast('You already posted this listing, so it wasn\'t added twice. Manage it in My Account.', 'info');
      openMyListings();
      return;
    }
    var pendingReview = res.status === 'pending';
    $('successTitle').textContent = pendingReview ? 'Listing received!' : 'Listing Published!';
    $('successText').textContent = pendingReview
      ? 'Thanks! Our team checks new sellers before their listings go live, to keep buyers safe. We\'ll publish yours as soon as it\'s reviewed. After you\'re verified, new listings go live straight away.'
      : 'Your listing is now live on Shamba Sokoni. Buyers across Kenya can see and order it.';
    $('successViewBtn').style.display = pendingReview ? 'none' : '';
    $('successOverlay').classList.add('show');
  })
  .catch(function(err){
    btn.disabled = false; btn.innerHTML = idleText;
    showToast(err.message || 'Could not save your listing. Please try again.', 'error');
  });
}

function resetForm(quiet) {
  var ov = document.getElementById('successOverlay'); if (ov) ov.classList.remove('show');
  SELL = { cat: null, sub: null, editId: null, photos: [] };
  SELL_KEPT = {};
  ['fProductOther','fVariety','fQty','fPrice','fMinOrder','fUnitCustom','fTitle','fSubCounty','fWard','fExactLoc','fDesc','fName','fPhone','fLocation'].forEach(function(id){
    var el = document.getElementById(id); if (el) el.value = '';
  });
  var fp = document.getElementById('fPack'); if (fp) fp.value = '1';
  ['ssProduct','sellProductWrap','ssDetails','ssPublish'].forEach(function(id){ revealSection(id, false); });
  setSellEditMode(false);
  renderSellCategoryTiles();
  renderSellPhotos();
  updateSellProgress();
  if (typeof prefillSellForm === 'function') prefillSellForm();
  if (!quiet) window.scrollTo({ top: 0, behavior: 'smooth' });
}

function setSellEditMode(on, l) {
  var banner = document.getElementById('sellEditBanner');
  var btn = document.getElementById('sellSubmitBtn');
  if (banner) {
    banner.style.display = on ? '' : 'none';
    if (on) banner.querySelector('b').textContent = 'Editing listing #' + l.id;
  }
  if (btn) btn.innerHTML = on ? licon('save') + ' Save changes' : licon('send') + ' Publish Listing — It\'s Free!';
  var contact = document.getElementById('sellContactRow');
  if (contact) contact.style.display = on ? 'none' : '';
  var terms = document.getElementById('sellTermsRow');
  if (terms && on) terms.style.display = 'none';
}

// Opens one of the seller's listings in the full Sell form to change
// anything about it (replaces the old quick-edit popup).
function openSellForEdit(l) {
  if (!LCATS_READY) { loadListingCategories().then(function(){ if (LCATS_READY) openSellForEdit(l); }); return; }
  if (l.status === 'rejected') { showToast('This listing was turned down by our team, so it can\'t be edited. Post a new one instead.', 'warn'); return; }
  resetForm(true);
  showPage('sell');
  var cat = lcat(l.categorySlug || 'produce') || lcat('produce');
  if (!cat) return;
  SELL.editId = l.id;
  SELL.photos = (l.images || []).slice(0, SELL_MAX_PHOTOS);
  selectSellCategory(cat.slug, { noScroll: true, keepInputs: true });
  var subSlug = (l.subcategorySlug && lsub(cat, l.subcategorySlug)) ? l.subcategorySlug : cat.subcategories[cat.subcategories.length - 1].slug;
  document.getElementById('fQty').value = l.quantity;
  document.getElementById('fPrice').value = l.expectedPrice;
  document.getElementById('fPack').value = l.packSize || 1;
  document.getElementById('fMinOrder').value = l.minOrder || '';
  selectSellSub(subSlug, { noScroll: true, product: l.cropName, specs: l.specs || {}, unit: l.quantityUnit || 'kg' });
  document.getElementById('fVariety').value = l.variety || '';
  updateSellVarietySuggestions();
  document.getElementById('fTitle').value = l.title || '';
  document.getElementById('fDesc').value = l.description || '';
  var locSel = document.getElementById('fLocation');
  if (![].some.call(locSel.options, function(o){ return o.value === l.location; })) locSel.insertAdjacentHTML('beforeend', '<option>' + escChat(l.location) + '</option>');
  locSel.value = l.location;
  document.getElementById('fSubCounty').value = l.subCounty || '';
  document.getElementById('fWard').value = l.ward || '';
  document.getElementById('fExactLoc').value = l.exactLocation || '';
  setSellEditMode(true, l);
  renderSellPhotos();
  updateSellPriceLabels();
  updateSellProgress();
  setTimeout(function(){ window.scrollTo({ top: 0, behavior: 'smooth' }); }, 50);
}
function openEditListing(id) {
  var l = (typeof MY_LISTINGS !== 'undefined' ? MY_LISTINGS : []).find(function(x){ return x.id === id; });
  if (l) openSellForEdit(l);
}
function cancelSellEdit() { resetForm(); openMyListings(); }

/* ── Shop: category, type and detail filters ───────────────── */
var activeSub = '', activeSpecs = {};
// Old links (#shop with "vegetables", "grains"…) point at produce types.
var LEGACY_CAT = { vegetables: 'vegetables', grains: 'cereals', fruits: 'fruits', cash_crops: 'other-produce', legumes: 'legumes' };

function renderShopCategoryRow() {
  var row = document.getElementById('shopCatRow'); if (!row || !LCATS_READY) return;
  row.innerHTML = '<button class="cat-card' + (activeCat === 'all' ? ' active' : '') + '" onclick="setShopCategory(\'all\')"><div class="cat-icon-circle">' + (typeof aicon === 'function' ? aicon('buy') : licon('layers-3')) + '</div><span>All</span></button>' +
    LCATS.map(function(c){
      return '<button class="cat-card' + (activeCat === c.slug ? ' active' : '') + '" data-cat="' + escChat(c.slug) + '" onclick="setShopCategory(this.getAttribute(\'data-cat\'))"><div class="cat-icon-circle">' + caticon(c) + '</div><span>' + escChat(c.name.replace(/ & .*$/, '')) + '</span></button>';
    }).join('');
  renderShopSubRow();
}
function renderShopSubRow() {
  var sr = document.getElementById('shopSubRow'), fr = document.getElementById('shopSpecFilters');
  if (!sr || !fr) return;
  var cat = lcat(activeCat);
  if (!cat) { sr.innerHTML = ''; sr.style.display = 'none'; fr.innerHTML = ''; fr.style.display = 'none'; return; }
  sr.style.display = '';
  sr.innerHTML = '<button class="sub-chip' + (!activeSub ? ' on' : '') + '" onclick="setShopSub(\'\')">All ' + escChat(cat.name.replace(/ & .*$/, '').toLowerCase()) + '</button>' +
    cat.subcategories.map(function(s){
      return '<button class="sub-chip' + (activeSub === s.slug ? ' on' : '') + '" data-sub="' + escChat(s.slug) + '" onclick="setShopSub(this.getAttribute(\'data-sub\'))">' + escChat(s.name) + '</button>';
    }).join('');
  var filters = cat.fields.filter(function(f){ return f.filter && (!activeSub || lfieldApplies(f, activeSub)) && (f.type === 'select' || f.type === 'yesno'); });
  if (!filters.length) { fr.innerHTML = ''; fr.style.display = 'none'; return; }
  fr.style.display = '';
  fr.innerHTML = filters.map(function(f){
    var cur = activeSpecs[f.key] || '';
    var opts = f.type === 'yesno' ? [['yes', f.yesLabel || 'Yes'], ['no', 'Not ' + (f.yesLabel || 'yes').toLowerCase()]] : f.options.map(function(o){ return [o, o]; });
    return '<select class="sort-sel spec-filter" data-key="' + escChat(f.key) + '" onchange="setShopSpec(this.getAttribute(\'data-key\'), this.value)" aria-label="' + escChat(f.label) + '">' +
      '<option value="">' + escChat(f.label.replace(/\?$/, '')) + ': any</option>' +
      opts.map(function(o){ return '<option value="' + escChat(o[0]) + '"' + (cur === o[0] ? ' selected' : '') + '>' + escChat(o[1]) + '</option>'; }).join('') + '</select>';
  }).join('');
}
function setShopCategory(slug, sub) {
  activeCat = slug || 'all'; activeSub = sub || ''; activeSpecs = {};
  renderShopCategoryRow();
  renderShopGrid();
}
function setShopSub(slug) { activeSub = slug || ''; activeSpecs = {}; renderShopSubRow(); renderShopGrid(); }
function setShopSpec(key, val) { if (val) activeSpecs[key] = val; else delete activeSpecs[key]; renderShopGrid(); }
// Kept for the old category buttons and links.
function setCat(cat) {
  if (LEGACY_CAT[cat]) return setShopCategory('produce', LEGACY_CAT[cat]);
  setShopCategory(cat);
}
function shopCat(cat) { showPage('shop'); setTimeout(function(){ setCat(cat); }, 50); }

// One listing matches the Shop's current category, type, filters and search.
function listingMatchesShop(p) {
  if (activeCat !== 'all' && p.cat !== activeCat) return false;
  if (activeSub && p.sub !== activeSub) return false;
  for (var k in activeSpecs) if (String((p.specs || {})[k] || '') !== activeSpecs[k]) return false;
  if (searchQ) {
    var q = searchQ.toLowerCase();
    var cat = lcat(p.cat), sub = lsub(cat, p.sub);
    var specs = p.specs || {};
    var hay = [p.name, p.crop, p.variety, p.title, p.county, p.ward, p.subCounty, p.desc, cat && cat.name, sub && sub.name]
      .concat(Object.keys(specs).map(function(k){ return specs[k]; })).join(' ').toLowerCase();
    if (q.split(/\s+/).some(function(w){ return w && hay.indexOf(w) < 0; })) return false;
  }
  return true;
}

function renderHomeCategoryRow() {
  var row = document.getElementById('homeCatRow'); if (!row || !LCATS_READY) return;
  row.innerHTML = '<button class="cat-card" onclick="showPage(\'shop\');setShopCategory(\'all\')"><div class="cat-icon-circle cat-photo"><img src="/images/hero-farm-1.jpg" alt="" loading="lazy" /></div><span>Everything</span></button>' +
    LCATS.map(function(c){
      return '<button class="cat-card" data-cat="' + escChat(c.slug) + '" onclick="showPage(\'shop\');setShopCategory(this.getAttribute(\'data-cat\'))"><div class="cat-icon-circle">' + caticon(c) + '</div><span>' + escChat(c.name.replace(/ & .*$/, '')) + '</span></button>';
    }).join('');
}

/* ── Product details sheet ─────────────────────────────────── */
function openListingSheet(id) {
  var p = (typeof PRODUCTS !== 'undefined' ? PRODUCTS : []).find(function(x){ return x.id === id; });
  if (!p) return;
  var m = document.getElementById('listingSheet');
  if (!m) {
    m = document.createElement('div');
    m.id = 'listingSheet';
    m.innerHTML = '<div class="auth-overlay" onclick="closeListingSheet()"></div><div class="auth-sheet ls-sheet" role="dialog" aria-modal="true" aria-labelledby="lsTitle"><button class="auth-close" onclick="closeListingSheet()" aria-label="Close">✕</button><div id="lsBody"></div></div>';
    document.body.appendChild(m);
  }
  var cat = lcat(p.cat), sub = lsub(cat, p.sub);
  var photos = (p.images && p.images.length) ? p.images : (p.img ? [p.img] : []);
  var gallery = photos.length
    ? '<div class="ls-gallery">' + photos.map(function(src, i){ return '<img src="' + escChat(src) + '" alt="' + escChat(p.name) + ' photo ' + (i + 1) + '" loading="lazy">'; }).join('') + '</div>' +
      (photos.length > 1 ? '<div class="ls-count">' + licon('images') + ' ' + photos.length + ' photos · swipe</div>' : '')
    : '<div class="ls-noimg">' + (p.emoji || caticon(cat)) + '</div>';
  var rows = [];
  if (cat) {
    lfieldsFor(cat, p.sub).forEach(function(f){
      var v = (p.specs || {})[f.key];
      if (v == null || v === '' || !lfieldShown(f, p.specs || {})) return;
      var txt = f.key === 'trayPrice' ? 'KSh ' + Number(v).toLocaleString() : specValueText(f, v);
      rows.push('<tr><th>' + escChat(f.label.replace(/\?$/, '').replace(/ \(if you sell trays\)/, '')) + '</th><td>' + escChat(txt) + '</td></tr>');
    });
  }
  if (p.variety) rows.unshift('<tr><th>' + escChat(cat && cat.variety ? cat.variety.label : 'Variety') + '</th><td>' + escChat(p.variety) + '</td></tr>');
  var avail = p.qty ? Number(p.qty).toLocaleString() + ' ' + lunitPlural(p.unitRaw, p.qty) + ' available' : '';
  var place = [p.exactLocation, p.ward, p.subCounty, p.county].filter(Boolean).join(', ');
  document.getElementById('lsBody').innerHTML =
    gallery +
    '<div class="ls-crumbs">' + escChat(cat ? cat.name : 'Farm Produce') + (sub ? ' › ' + escChat(sub.name) : '') + '</div>' +
    '<h2 class="auth-title" id="lsTitle" style="text-align:left">' + escChat(p.name) + '</h2>' +
    '<div class="ls-price">KSh ' + Number(p.price).toLocaleString() + ' <span>/' + escChat(p.unit) + '</span></div>' +
    '<div class="ls-meta">' + [avail, p.minOrder > 1 ? 'Minimum order: ' + p.minOrder + ' ' + (p.packSize > 1 ? 'packs' : lunitPlural(p.unitRaw, p.minOrder)) : ''].filter(Boolean).map(escChat).join(' · ') + '</div>' +
    (rows.length ? '<table class="ls-specs">' + rows.join('') + '</table>' : '') +
    (p.desc ? '<p class="ls-desc">' + escChat(p.desc).replace(/\n/g, '<br>') + '</p>' : '') +
    '<div class="ls-seller">' + licon('map-pin') + ' ' + escChat(place) + '<br>' + licon('user-round') + ' ' + escChat(p.farmer) + (p.ok ? ' · <span class="seller-ok-inline">Verified seller</span>' : '') + '</div>' +
    '<div class="ls-actions">' +
      '<button class="prod-add" onclick="addToCart(event,' + p.id + ');closeListingSheet()">' + licon('shopping-cart') + ' Add to cart</button>' +
      '<button class="prod-wa" title="Chat with the seller on WhatsApp" aria-label="Chat with the seller on WhatsApp" data-crop-name="' + escChat(p.name) + '" data-farmer-phone="' + escChat(p.farmerPhone || '') + '" data-farmer-name="' + escChat(p.farmer) + '" onclick="openWA(this.dataset.cropName,this.dataset.farmerPhone,this.dataset.farmerName)">' + licon('message-circle') + '</button>' +
    '</div>';
  requestAnimationFrame(function(){ m.classList.add('open'); });
}
function closeListingSheet() { var m = document.getElementById('listingSheet'); if (m) m.classList.remove('open'); }
document.addEventListener('keydown', function(e){ if (e.key === 'Escape') closeListingSheet(); });

loadListingCategories();


/* ── My Listings: change a listing's photos (up to 4) without opening the
   whole Sell form. The first photo is the cover buyers see. ── */
var MLP = { id: null, photos: [], busy: false };
function openListingPhotos(id) {
  var l = (typeof MY_LISTINGS !== 'undefined' ? MY_LISTINGS : []).filter(function(x) { return x.id === id; })[0];
  if (!l) return;
  MLP = { id: id, photos: (l.images || []).slice(0, SELL_MAX_PHOTOS), busy: false, name: listingDisplayName(l.cropName, l.variety) };
  var old = document.getElementById('mlPhotoModal');
  if (old) old.remove();
  var m = document.createElement('div');
  m.id = 'mlPhotoModal';
  m.innerHTML = '<div class="mpesa-overlay" onclick="closeListingPhotos()"></div>' +
    '<div class="mpesa-sheet" role="dialog" aria-labelledby="mlpTitle">' +
      '<button class="auth-close" onclick="closeListingPhotos()" aria-label="Close">✕</button>' +
      '<h2 class="auth-title" id="mlpTitle">' + licon('camera') + ' Photos</h2>' +
      '<p class="auth-sub">' + escChat(MLP.name) + ' · up to ' + SELL_MAX_PHOTOS + ' photos. The first one is the cover buyers see.</p>' +
      '<input type="file" accept="image/*" multiple id="mlpInput" hidden onchange="addListingPhotos(this)">' +
      '<div class="mlp-grid" id="mlpGrid"></div>' +
      '<button class="auth-submit" id="mlpSave" onclick="saveListingPhotos()">' + licon('save') + ' Save photos</button>' +
    '</div>';
  document.body.appendChild(m);
  renderListingPhotos();
}
function closeListingPhotos() { var m = document.getElementById('mlPhotoModal'); if (m) m.remove(); }
function renderListingPhotos() {
  var g = document.getElementById('mlpGrid');
  if (!g) return;
  var html = MLP.photos.map(function(src, i) {
    return '<div class="mlp-cell"><img src="' + escChat(src) + '" alt="Photo ' + (i + 1) + '">' +
      '<button type="button" class="pc-x" aria-label="Remove photo ' + (i + 1) + '" onclick="MLP.photos.splice(' + i + ',1);renderListingPhotos()">' + licon('x') + '</button>' +
      (i === 0 ? '<span class="mlp-cover">Cover</span>' : '<button type="button" class="mlp-star" onclick="var p=MLP.photos.splice(' + i + ',1)[0];MLP.photos.unshift(p);renderListingPhotos()">★ Make cover</button>') +
    '</div>';
  }).join('');
  if (MLP.photos.length < SELL_MAX_PHOTOS) {
    html += '<button type="button" class="mlp-cell mlp-add" onclick="document.getElementById(\'mlpInput\').click()">' + licon('plus') + '<span>Add photo</span></button>';
  }
  g.innerHTML = html;
  var save = document.getElementById('mlpSave');
  if (save) save.disabled = MLP.busy || !MLP.photos.length;
}
function addListingPhotos(input) {
  var files = [].slice.call(input.files || [], 0, SELL_MAX_PHOTOS - MLP.photos.length);
  input.value = '';
  if (!files.length) return;
  MLP.busy = true; renderListingPhotos();
  Promise.all(files.map(function(file) {
    return new Promise(function(resolve) {
      if (!/^image\//.test(file.type)) return resolve(null);
      var r = new FileReader();
      r.onload = function(ev) {
        compressImage(ev.target.result, 900, 0.7)
          .then(function(img) { return img.length > 390000 ? compressImage(img, 700, 0.55) : img; })
          .then(function(img) { return img.length > 390000 ? compressImage(img, 560, 0.5) : img; })
          .then(resolve, function() { resolve(null); });
      };
      r.onerror = function() { resolve(null); };
      r.readAsDataURL(file);
    });
  })).then(function(imgs) {
    imgs.forEach(function(img) { if (img && MLP.photos.length < SELL_MAX_PHOTOS) MLP.photos.push(img); });
    MLP.busy = false; renderListingPhotos();
  });
}
function saveListingPhotos() {
  if (!MLP.photos.length) { showToast('Keep at least one photo so buyers can see what you sell', 'warn'); return; }
  MLP.busy = true; renderListingPhotos();
  trpcMutation('market.updateMyListing', { id: MLP.id, images: MLP.photos.slice(0, SELL_MAX_PHOTOS) })
    .then(function() {
      closeListingPhotos();
      if (typeof afterListingChange === 'function') afterListingChange('Photos saved');
    })
    .catch(function(e) { MLP.busy = false; renderListingPhotos(); showToast(e.message, 'error'); });
}
