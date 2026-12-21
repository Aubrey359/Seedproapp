/* Shared crop picker — the full crop list from the marketplace catalogue
   (the same one the Sell form uses), grouped, with "Other (type it)" and
   one-tap variety buttons. Used by My Farm and Plant Health Check, which
   used to offer a short fixed list.
   Usage: <select data-crop-picker="farm|check" ...> + optional
   data-other="inputId" data-variety="inputId" data-chips="divId". */
/* global LCATS, LSEEDVAR, VARIETY_SUGGESTIONS, loadListingCategories, escChat */

var CP_FALLBACK = [
  ['Vegetables', ['Tomato', 'Onion', 'Cabbage', 'Sukuma Wiki', 'Spinach', 'Kale', 'Carrot', 'Capsicum', 'French Beans']],
  ['Cereals and grains', ['Maize', 'Rice', 'Wheat', 'Sorghum', 'Millet']],
  ['Fruits', ['Avocado', 'Mango', 'Banana', 'Pineapple', 'Passion fruit', 'Watermelon', 'Pawpaw']],
  ['Legumes and pulses', ['Beans', 'Green grams (ndengu)', 'Cowpeas', 'Peas']],
  ['Tubers and roots', ['Potato', 'Sweet Potato', 'Cassava']],
  ['Other produce', ['Coffee', 'Tea', 'Sugarcane']]
];

function cpKey(name) { return String(name || '').toLowerCase().replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+/g, ' ').trim(); }

// Crop groups: every produce type, plus plants that are only sold as
// seedlings (strawberry, dragon fruit, trees, flowers…).
function cpGroups() {
  var cats = (typeof LCATS !== 'undefined' && LCATS) || [];
  var find = function (slug) { for (var i = 0; i < cats.length; i++) if (cats[i].slug === slug) return cats[i]; return null; };
  var produce = find('produce'), seedlings = find('seedlings');
  if (!produce) return CP_FALLBACK;
  var groups = [], seen = {}, bySlug = {};
  produce.subcategories.forEach(function (s) {
    var g = [s.name, []]; bySlug[s.slug] = g; groups.push(g);
    (s.products || []).forEach(function (p) { var k = cpKey(p); if (!seen[k]) { seen[k] = 1; g[1].push(p); } });
  });
  if (seedlings) {
    var into = { 'fruit-seedlings': 'fruits', 'vegetable-seedlings': 'vegetables' };
    var extra = {};
    seedlings.subcategories.forEach(function (s) {
      if (/seeds|cuttings|grafted|coffee|tea/.test(s.slug)) return;
      var target = into[s.slug] && bySlug[into[s.slug]];
      var label = /tree|forestry/.test(s.slug) ? 'Trees' : (/flower/.test(s.slug) ? 'Flowers' : null);
      if (!target && label) { if (!extra[label]) { extra[label] = [label, []]; } target = extra[label]; }
      if (!target) return;
      (s.products || []).forEach(function (p) {
        var k = cpKey(p).replace(/ tissue culture$/, '');
        if (!seen[k]) { seen[k] = 1; target[1].push(p.replace(/\s*\(tissue culture\)/i, '')); }
      });
    });
    Object.keys(extra).forEach(function (k) { groups.push(extra[k]); });
  }
  groups.forEach(function (g) { g[1].sort(function (a, b) { return a.localeCompare(b); }); });
  return groups.filter(function (g) { return g[1].length; });
}

// Known varieties: nursery varieties, then common produce varieties.
function cpVarieties(crop) {
  var k = cpKey(crop); if (!k) return [];
  var out = [], seen = {};
  var add = function (list) { (list || []).forEach(function (v) { var lk = v.toLowerCase(); if (!seen[lk]) { seen[lk] = 1; out.push(v); } }); };
  var sv = (typeof LSEEDVAR !== 'undefined' && LSEEDVAR) || {};
  add(sv[k] || sv[k.replace(/s$/, '')]);
  if (typeof VARIETY_SUGGESTIONS !== 'undefined') {
    for (var name in VARIETY_SUGGESTIONS) if (cpKey(name) === k) add(VARIETY_SUGGESTIONS[name]);
  }
  return out;
}

function cpFill(sel) {
  var cur = sel.value, ph = sel.getAttribute('data-placeholder') || 'Choose crop…';
  var h = '<option value="">' + escChat(ph) + '</option>';
  cpGroups().forEach(function (g) {
    h += '<optgroup label="' + escChat(g[0]) + '">' + g[1].map(function (p) { return '<option>' + escChat(p) + '</option>'; }).join('') + '</optgroup>';
  });
  h += '<option value="__other">Other (type it)…</option>';
  sel.innerHTML = h;
  if (cur) {
    if ([].some.call(sel.options, function (o) { return o.value === cur; })) sel.value = cur;
  }
}

// The crop the person chose or typed.
function cpValue(sel) {
  if (typeof sel === 'string') sel = document.getElementById(sel);
  if (!sel) return '';
  if (sel.value !== '__other') return sel.value;
  var o = document.getElementById(sel.getAttribute('data-other'));
  return o ? o.value.trim() : '';
}
// The variety typed or tapped (empty if none).
function cpVariety(sel) {
  if (typeof sel === 'string') sel = document.getElementById(sel);
  var v = sel && document.getElementById(sel.getAttribute('data-variety'));
  return v ? v.value.trim() : '';
}
function cpReset(sel) {
  if (typeof sel === 'string') sel = document.getElementById(sel);
  if (!sel) return;
  sel.value = '';
  ['data-other', 'data-variety'].forEach(function (a) { var e = document.getElementById(sel.getAttribute(a)); if (e) e.value = ''; });
  cpChanged(sel);
}

function cpChanged(sel) {
  var other = document.getElementById(sel.getAttribute('data-other'));
  var isOther = sel.value === '__other';
  if (other) { other.style.display = isOther ? '' : 'none'; if (isOther && document.activeElement === sel) other.focus(); }
  cpRenderChips(sel);
}

function cpRenderChips(sel) {
  var box = document.getElementById(sel.getAttribute('data-chips'));
  var input = document.getElementById(sel.getAttribute('data-variety'));
  var wrap = input && input.closest('[data-variety-wrap]');
  var crop = cpValue(sel);
  if (wrap) wrap.style.display = crop ? '' : 'none';
  if (!box) return;
  var list = cpVarieties(crop);
  if (!list.length) { box.innerHTML = ''; box.style.display = 'none'; return; }
  var cur = input ? input.value.trim().toLowerCase() : '';
  box.style.display = '';
  box.innerHTML = '<div class="var-chips-h">Popular varieties, tap one:</div>' + list.map(function (v) {
    return '<button type="button" class="var-chip' + (v.toLowerCase() === cur ? ' on' : '') + '" data-v="' + escChat(v) + '">' + escChat(v) + '</button>';
  }).join('');
  [].forEach.call(box.querySelectorAll('.var-chip'), function (b) {
    b.onclick = function () {
      if (!input) return;
      input.value = input.value.trim().toLowerCase() === b.dataset.v.toLowerCase() ? '' : b.dataset.v;
      cpRenderChips(sel);
    };
  });
}

function cpInit() {
  var sels = document.querySelectorAll('select[data-crop-picker]');
  [].forEach.call(sels, function (sel) {
    cpFill(sel);
    if (!sel._cp) {
      sel._cp = true;
      sel.addEventListener('change', function () { cpChanged(sel); });
      var other = document.getElementById(sel.getAttribute('data-other'));
      if (other) other.addEventListener('input', function () { cpRenderChips(sel); });
      var v = document.getElementById(sel.getAttribute('data-variety'));
      if (v) v.addEventListener('input', function () { cpRenderChips(sel); });
    }
    cpChanged(sel);
  });
}

(function () {
  var start = function () {
    cpInit();
    // Re-fill with the full catalogue once it has loaded.
    if (typeof loadListingCategories === 'function') {
      var p = loadListingCategories();
      if (p && p.then) p.then(cpInit);
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
