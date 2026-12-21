/* Smart marketplace search: the search boxes (header, Shop page, search
   page), their suggestions dropdown, and the search results page.
   Everything shown comes from real listings via market.suggest and
   market.search. */

var SS_RECENT_KEY = 'sp_recent_searches';
var SS_COUNTIES = ['Baringo','Bomet','Bungoma','Busia','Elgeyo-Marakwet','Embu','Garissa','Homa Bay','Isiolo','Kajiado','Kakamega','Kericho','Kiambu','Kilifi','Kirinyaga','Kisii','Kisumu','Kitui','Kwale','Laikipia','Lamu','Machakos','Makueni','Mandera','Marsabit','Meru','Migori','Mombasa',"Murang'a",'Nairobi','Nakuru','Nandi','Narok','Nyamira','Nyandarua','Nyeri','Samburu','Siaya','Taita-Taveta','Tana River','Tharaka-Nithi','Trans Nzoia','Turkana','Uasin Gishu','Vihiga','Wajir','West Pokot'];

var SS = {
  input: null,         // the box the dropdown belongs to right now
  pop: null,
  timer: null,
  ctrl: null,          // AbortController of the request in flight
  cache: {},           // q -> suggest response
  cacheKeys: [],
  idle: null,          // focus (empty box) panel data
  idleAt: 0,
  active: -1,
  items: [],
  lastQ: null
};

function ssEsc(s) { return typeof escChat === 'function' ? escChat(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return '&#' + c.charCodeAt(0) + ';'; }); }
function ssCatIcon(c) { return typeof caticon === 'function' ? caticon(c) : ssIcon((c && c.icon) || 'sprout'); }
function ssIcon(name) { return '<svg class=ic aria-hidden=true><use href=#i-' + name + '></use></svg>'; }
function ssMoney(n) { n = Number(n) || 0; return 'KSh ' + (n % 1 ? n.toFixed(2) : n.toLocaleString()); }
function ssUnitLabel(unit, pack) { return typeof priceUnitLabel === 'function' ? priceUnitLabel(unit, pack) : (unit || 'kg'); }
function ssBuyerCounty() {
  if (typeof BUYER_LOCATION !== 'undefined' && BUYER_LOCATION) return BUYER_LOCATION;
  if (typeof CURRENT_USER !== 'undefined' && CURRENT_USER && CURRENT_USER.location) return CURRENT_USER.location;
  return '';
}

function ssGet(path, input, signal) {
  var url = '/api/trpc/' + path + '?input=' + encodeURIComponent(JSON.stringify({ json: input }));
  return fetch(url, { signal: signal, credentials: 'same-origin' })
    .then(function(r) { return r.json(); })
    .then(function(d) {
      if (d && d.error) throw new Error((typeof trpcErrorMessage === 'function' && trpcErrorMessage(d.error)) || 'Search failed');
      return d && d.result && d.result.data ? d.result.data.json : null;
    });
}

/* ── Recent searches (this device; signed-in users also get theirs from the server) ── */
function ssRecent() {
  try { var a = JSON.parse(localStorage.getItem(SS_RECENT_KEY) || '[]'); return Array.isArray(a) ? a.filter(function(x){ return typeof x === 'string'; }) : []; } catch (e) { return []; }
}
function ssSaveRecent(list) { try { localStorage.setItem(SS_RECENT_KEY, JSON.stringify(list.slice(0, 8))); } catch (e) {} }
function ssAddRecent(q) {
  q = String(q || '').trim(); if (q.length < 2) return;
  var low = q.toLowerCase();
  ssSaveRecent([q].concat(ssRecent().filter(function(x){ return x.toLowerCase() !== low; })));
}
function ssRemoveRecent(q) {
  var low = String(q).toLowerCase();
  ssSaveRecent(ssRecent().filter(function(x){ return x.toLowerCase() !== low; }));
  if (SS.idle && SS.idle.recent) SS.idle.recent = SS.idle.recent.filter(function(x){ return x.toLowerCase() !== low; });
  ssRender();
}
function ssClearRecent() {
  ssSaveRecent([]);
  if (SS.idle) SS.idle.recent = [];
  ssRender();
}

/* ── Attaching to a search box ── */
function ssAttach(input) {
  if (!input || input._ss) return;
  input._ss = true;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', 'ssPop');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('spellcheck', 'false');
  var bar = input.closest('.ss-bar');
  input.addEventListener('focus', function() { ssOpen(input); });
  input.addEventListener('click', function() { if (!SS.pop || !SS.pop.classList.contains('open')) ssOpen(input); });
  input.addEventListener('input', function() {
    if (bar) bar.classList.toggle('has-text', !!input.value);
    ssSchedule(input);
  });
  input.addEventListener('keydown', ssKey);
  if (bar) {
    bar.classList.toggle('has-text', !!input.value);
    var clr = bar.querySelector('.ss-clear');
    if (clr) clr.addEventListener('click', function() {
      input.value = ''; bar.classList.remove('has-text'); input.focus(); ssOpen(input);
    });
    bar.addEventListener('submit', function(e) { e.preventDefault(); ssSubmit(input.value); });
  }
}

function ssEnsurePop() {
  if (SS.pop) return SS.pop;
  var el = document.createElement('div');
  el.id = 'ssPop';
  el.className = 'ss-pop';
  el.setAttribute('role', 'listbox');
  el.addEventListener('mousedown', function(e) { e.preventDefault(); }); // keep focus in the box
  document.body.appendChild(el);
  SS.pop = el;
  window.addEventListener('resize', ssPlace);
  window.addEventListener('scroll', ssPlace, true);
  document.addEventListener('mousedown', function(e) {
    if (!SS.pop.classList.contains('open')) return;
    if (SS.pop.contains(e.target) || (SS.input && SS.input.closest('.ss-bar') && SS.input.closest('.ss-bar').contains(e.target))) return;
    ssClose();
  });
  document.addEventListener('focusin', function(e) {
    if (!SS.pop.classList.contains('open')) return;
    if (e.target === SS.input || SS.pop.contains(e.target)) return;
    ssClose();
  });
  return el;
}

function ssPlace() {
  if (!SS.pop || !SS.input || !SS.pop.classList.contains('open')) return;
  var bar = SS.input.closest('.ss-bar') || SS.input;
  var r = bar.getBoundingClientRect();
  if (r.bottom < 0 || r.top > window.innerHeight) { ssClose(); return; }
  var vw = document.documentElement.clientWidth;
  var w = Math.max(r.width, Math.min(560, vw - 16));
  var left = Math.min(Math.max(8, r.left), vw - w - 8);
  SS.pop.style.left = left + 'px';
  SS.pop.style.top = (r.bottom + 8) + 'px';
  SS.pop.style.width = w + 'px';
  // Stop above the phone's bottom navigation bar.
  var limit = window.innerHeight;
  var mn = document.querySelector('.mob-nav');
  if (mn && mn.offsetParent !== null) { var mr = mn.getBoundingClientRect(); if (mr.top > r.bottom) limit = Math.min(limit, mr.top); }
  SS.pop.style.maxHeight = Math.max(180, limit - r.bottom - 16) + 'px';
}

function ssOpen(input) {
  ssEnsurePop();
  if (SS.input && SS.input !== input) SS.input.setAttribute('aria-expanded', 'false');
  SS.input = input;
  input.setAttribute('aria-expanded', 'true');
  SS.pop.classList.add('open');
  ssPlace();
  ssFetch(input.value);
}

function ssClose() {
  if (!SS.pop) return;
  SS.pop.classList.remove('open');
  SS.active = -1;
  if (SS.input) { SS.input.setAttribute('aria-expanded', 'false'); SS.input.removeAttribute('aria-activedescendant'); }
}

function ssSchedule(input) {
  SS.input = input;
  if (!SS.pop || !SS.pop.classList.contains('open')) ssOpen(input);
  clearTimeout(SS.timer);
  var q = input.value.trim();
  // Already have it: show at once, no request.
  if (SS.cache[q.toLowerCase()] || !q) { ssFetch(input.value); return; }
  ssBusy(true);
  SS.timer = setTimeout(function() { ssFetch(input.value); }, 200);
}

function ssBusy(on) {
  document.querySelectorAll('.ss-bar').forEach(function(b) { b.classList.toggle('busy', !!on && SS.input && b.contains(SS.input)); });
}

function ssFetch(raw) {
  var q = String(raw || '').trim();
  var key = q.toLowerCase();
  SS.lastQ = q;
  if (!q) {
    if (SS.idle && Date.now() - SS.idleAt < 5 * 60 * 1000) { ssBusy(false); ssRender(); return; }
    ssRender(); // recent searches show straight away
  } else if (SS.cache[key]) {
    ssBusy(false); ssRender(); return;
  }
  if (SS.ctrl) try { SS.ctrl.abort(); } catch (e) {}
  SS.ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  ssBusy(true);
  ssGet('market.suggest', { q: q, userCounty: ssBuyerCounty() || undefined }, SS.ctrl && SS.ctrl.signal)
    .then(function(d) {
      if (!d) throw new Error('No data');
      if (!q) { SS.idle = d; SS.idleAt = Date.now(); }
      else {
        SS.cache[key] = d; SS.cacheKeys.push(key);
        if (SS.cacheKeys.length > 60) delete SS.cache[SS.cacheKeys.shift()];
      }
      SS.err = null;
      if (SS.lastQ === q) { ssBusy(false); ssRender(); }
    })
    .catch(function(err) {
      if (err && err.name === 'AbortError') return;
      if (SS.lastQ !== q) return;
      SS.err = true;
      ssBusy(false); ssRender();
    });
}

/* ── Dropdown content ── */
function ssHL(label, q) {
  // Bold the parts of the label that match what was typed.
  var words = String(q || '').toLowerCase().split(/[^a-z0-9']+/).filter(function(w){ return w.length > 0; });
  var out = ssEsc(label);
  if (!words.length) return out;
  return String(label).split(/(\s+)/).map(function(part) {
    var low = part.toLowerCase();
    for (var i = 0; i < words.length; i++) {
      if (words[i].length && low.indexOf(words[i]) === 0) return '<b>' + ssEsc(part.slice(0, words[i].length)) + '</b>' + ssEsc(part.slice(words[i].length));
    }
    return ssEsc(part);
  }).join('');
}

function ssItem(attrs, inner, cls) {
  var i = SS.items.length;
  SS.items.push(attrs);
  return '<div class="ss-item ' + (cls || '') + '" role="option" id="ss-opt-' + i + '" data-i="' + i + '" onclick="ssPick(' + i + ')">' + inner + '</div>';
}

function ssThumb(p) {
  var c = p.category && typeof lcat === 'function' ? lcat(p.category) : null;
  return '<span class="ss-thumb">' + (p.image ? '<img src="' + ssEsc(p.image) + '" alt="" loading="lazy" onerror="this.remove()">' : '') + ssCatIcon(c) + '</span>';
}

function ssProductRow(p) {
  return ssItem({ type: 'listing', id: p.id },
    ssThumb(p) +
    '<span class="ss-main"><span class="ss-lbl">' + ssHL(p.name, SS.lastQ) + (p.verified ? ' <span class="ss-ver" title="Verified seller">' + ssIcon('badge-check') + '</span>' : '') + '</span>' +
    '<span class="ss-sub">' + ssEsc(p.farmerName || '') + (p.county ? ' · ' + ssEsc(p.county) : '') + '</span></span>' +
    '<span class="ss-price">' + ssMoney(p.price) + '<small>/' + ssEsc(ssUnitLabel(p.unit, p.packSize)) + '</small></span>', 'ss-prod');
}

function ssRender() {
  if (!SS.pop) return;
  var q = SS.lastQ || '';
  SS.items = []; SS.active = -1;
  var h = '';
  if (!q) {
    var d = SS.idle || {};
    var recent = ssRecent();
    (d.recent || []).forEach(function(x) { if (recent.length < 8 && !recent.some(function(r){ return r.toLowerCase() === x.toLowerCase(); })) recent.push(x); });
    if (recent.length) {
      h += '<div class="ss-sec"><div class="ss-h">Recent searches<button type="button" class="ss-h-btn" onclick="ssClearRecent()">Clear</button></div>' +
        recent.slice(0, 6).map(function(r) {
          return ssItem({ type: 'q', q: r }, '<span class="ss-ico-b">' + ssIcon('history') + '</span><span class="ss-main"><span class="ss-lbl">' + ssEsc(r) + '</span></span>' +
            '<button type="button" class="ss-x" aria-label="Remove ' + ssEsc(r) + '" onclick="event.stopPropagation();ssRemoveRecent(this.getAttribute(\'data-q\'))" data-q="' + ssEsc(r) + '">' + ssIcon('x') + '</button>');
        }).join('') + '</div>';
    }
    if (!SS.idle && !SS.err) h += '<div class="ss-loading"><span class="ss-dot"></span><span class="ss-dot"></span><span class="ss-dot"></span></div>';
    if (d.popular && d.popular.length) {
      h += '<div class="ss-sec"><div class="ss-h">Popular searches</div><div class="ss-chips">' +
        d.popular.map(function(p) { return ssItem({ type: 'q', q: p }, ssIcon('trending-up') + ssEsc(p), 'ss-chip'); }).join('') + '</div></div>';
    } else if (d.popularProducts && d.popularProducts.length) {
      h += '<div class="ss-sec"><div class="ss-h">Popular on Shamba Sokoni</div><div class="ss-chips">' +
        d.popularProducts.map(function(c) { return ssItem({ type: 'completion', c: c }, ssIcon('search') + ssEsc(c.label), 'ss-chip'); }).join('') + '</div></div>';
    }
    if (d.trending && d.trending.length) {
      h += '<div class="ss-sec"><div class="ss-h">' + (d.trendingKind === 'new' ? 'New on the market' : 'Trending products') + '</div>' + d.trending.map(ssProductRow).join('') + '</div>';
    }
    if (d.categories && d.categories.length) {
      h += '<div class="ss-sec"><div class="ss-h">Browse categories</div><div class="ss-chips">' +
        d.categories.map(function(c) { return ssItem({ type: 'cat', cat: c.slug }, ssCatIcon(c) + ssEsc(c.name.replace(/ & .*$/, '')) + ' <small>' + c.count + '</small>', 'ss-chip ss-chip-cat'); }).join('') + '</div></div>';
    }
    if (SS.err && !SS.idle) h += '<div class="ss-msg">' + ssIcon('triangle-alert') + ' Couldn\'t load suggestions. Check your connection and try again.</div>';
    if (!h) h = '<div class="ss-msg">Type what you are looking for: a crop, seedlings, manure, feeds, tools…</div>';
  } else {
    var r = SS.cache[q.toLowerCase()];
    if (r) {
      if (r.completions && r.completions.length) {
        h += '<div class="ss-sec">' + r.completions.map(function(c) {
          var cat = typeof lcat === 'function' ? lcat(c.category) : null;
          return ssItem({ type: 'completion', c: c },
            '<span class="ss-ico-b">' + ssIcon('search') + '</span><span class="ss-main"><span class="ss-lbl">' + ssHL(c.label, q) + '</span>' +
            '<span class="ss-sub">' + (cat ? ssEsc(cat.name) + ' · ' : '') + c.count + ' listing' + (c.count === 1 ? '' : 's') + ' · from ' + ssMoney(c.minPrice) + '/' + ssEsc(c.unit) + '</span></span>' +
            '<span class="ss-go-ico">' + ssIcon('chevron-right') + '</span>');
        }).join('') + '</div>';
      }
      if ((r.categories && r.categories.length) || r.place) {
        h += '<div class="ss-sec"><div class="ss-h">Categories</div>' + (r.categories || []).map(function(c) {
          return ssItem({ type: 'cat', cat: c.slug, sub: c.sub },
            '<span class="ss-ico-b ss-ico-cat">' + ssCatIcon(c) + '</span><span class="ss-main"><span class="ss-lbl">' + ssHL(c.name, q) + '</span>' +
            '<span class="ss-sub">' + (c.parent ? 'in ' + ssEsc(c.parent) + ' · ' : '') + c.count + ' listing' + (c.count === 1 ? '' : 's') + '</span></span>');
        }).join('') +
        (r.place ? ssItem({ type: 'county', county: r.place.county },
          '<span class="ss-ico-b ss-ico-cat">' + ssIcon('map-pin') + '</span><span class="ss-main"><span class="ss-lbl">Everything in <b>' + ssEsc(r.place.county) + '</b></span><span class="ss-sub">' + r.place.count + ' listing' + (r.place.count === 1 ? '' : 's') + '</span></span>') : '') + '</div>';
      }
      if (r.products && r.products.length) {
        h += '<div class="ss-sec"><div class="ss-h">Products</div>' + r.products.map(ssProductRow).join('') + '</div>';
      }
      if (!r.total && !(r.completions || []).length && !(r.categories || []).length && !r.place) {
        h += '<div class="ss-msg">' + ssIcon('search') + ' No listings match “' + ssEsc(q) + '” yet. Try another spelling or a shorter word.</div>';
      }
      h += ssItem({ type: 'q', q: q }, '<span class="ss-ico-b">' + ssIcon('search') + '</span><span class="ss-main"><span class="ss-lbl">See all results for “<b>' + ssEsc(q) + '</b>”</span>' +
        (r.total ? '<span class="ss-sub">' + r.total + ' listing' + (r.total === 1 ? '' : 's') + '</span>' : '') + '</span><kbd class="ss-kbd">Enter</kbd>', 'ss-all');
    } else if (SS.err) {
      h = '<div class="ss-msg">' + ssIcon('triangle-alert') + ' Couldn\'t load suggestions. Press Enter to search anyway.</div>';
    } else {
      h = '<div class="ss-loading"><span class="ss-dot"></span><span class="ss-dot"></span><span class="ss-dot"></span></div>';
    }
  }
  SS.pop.innerHTML = h;
  ssPlace();
}

function ssSetActive(i, fromMouse) {
  var els = SS.pop ? SS.pop.querySelectorAll('.ss-item') : [];
  if (!els.length) return;
  if (i < 0) i = els.length - 1;
  if (i >= els.length) i = 0;
  SS.active = i;
  els.forEach(function(el) { el.classList.toggle('on', Number(el.getAttribute('data-i')) === i); });
  var cur = SS.pop.querySelector('#ss-opt-' + i);
  if (cur) {
    if (!fromMouse && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
    if (SS.input) SS.input.setAttribute('aria-activedescendant', cur.id);
  }
}

function ssKey(e) {
  var open = SS.pop && SS.pop.classList.contains('open');
  if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) ssOpen(e.target); else ssSetActive(SS.active + 1); }
  else if (e.key === 'ArrowUp') { if (open) { e.preventDefault(); ssSetActive(SS.active - 1); } }
  else if (e.key === 'Escape') { if (open) { e.preventDefault(); ssClose(); } }
  else if (e.key === 'Enter') {
    e.preventDefault();
    if (open && SS.active >= 0) ssPick(SS.active);
    else ssSubmit(e.target.value);
  }
}

function ssPick(i) {
  var it = SS.items[i]; if (!it) return;
  ssClose();
  if (SS.input) SS.input.blur();
  if (it.type === 'listing') {
    srOpenListing(it.id);
  } else if (it.type === 'completion') {
    ssAddRecent(it.c.label);
    srGo({ q: it.c.q, category: it.c.category, sub: it.c.sub || '' }, it.c.label);
  } else if (it.type === 'cat') {
    srGo({ q: '', category: it.cat, sub: it.sub || '' });
  } else if (it.type === 'county') {
    srGo({ q: '', county: it.county });
  } else {
    ssSubmit(it.q);
  }
}

function ssSubmit(raw) {
  var q = String(raw || '').trim();
  ssClose();
  if (SS.input) SS.input.blur();
  if (!q) { srGo({ q: '' }); return; }
  ssAddRecent(q);
  if (typeof recordSearchNow === 'function') recordSearchNow(q);
  srGo({ q: q }, null, true);
}

// Old entry points used elsewhere on the site.
function handleSearch() { var el = document.getElementById('globalSearch'); ssSubmit(el ? el.value : ''); }
function filterProds() { var el = document.getElementById('shopSearch'); ssSubmit(el ? el.value : ''); }

function ssOpenSearchPage() {
  srGo(SR.state && SR.state.q != null ? SR.state : { q: '' });
  setTimeout(function() { var i = document.getElementById('srInput'); if (i) i.focus(); }, 80);
}

/* ═══════════════ Search results page ═══════════════ */
var SR = {
  state: { q: '' },     // q, county, category, sub, minPrice, maxPrice, unit, availability, sort, ignore[]
  label: null,          // nicer heading, e.g. "Tomato seedlings"
  data: null,
  items: [],
  loading: false,
  ctrl: null,
  record: false,
  filtersOpen: false
};

function srStateFromHash() {
  var h = location.hash || '';
  var i = h.indexOf('?');
  var st = { q: '' };
  if (i < 0) return st;
  var p = new URLSearchParams(h.slice(i + 1));
  ['q', 'county', 'category', 'sub', 'unit', 'availability', 'sort'].forEach(function(k) { if (p.get(k)) st[k] = p.get(k); });
  if (p.get('min')) st.minPrice = Number(p.get('min'));
  if (p.get('max')) st.maxPrice = Number(p.get('max'));
  if (p.get('ignore')) st.ignore = p.get('ignore').split(',').filter(Boolean);
  SR.label = p.get('label') || null;
  return st;
}

function srHash(st) {
  var p = new URLSearchParams();
  if (st.q) p.set('q', st.q);
  ['county', 'category', 'sub', 'unit', 'availability', 'sort'].forEach(function(k) { if (st[k] && !(k === 'availability' && st[k] === 'any') && !(k === 'sort' && st[k] === 'relevance')) p.set(k, st[k]); });
  if (st.minPrice != null && st.minPrice !== '') p.set('min', st.minPrice);
  if (st.maxPrice != null && st.maxPrice !== '') p.set('max', st.maxPrice);
  if (st.ignore && st.ignore.length) p.set('ignore', st.ignore.join(','));
  if (SR.label) p.set('label', SR.label);
  var s = p.toString();
  return '#search' + (s ? '?' + s : '');
}

// Open the results page for a new search.
function srGo(st, label, record) {
  SR.state = { q: st.q || '' };
  ['county', 'category', 'sub', 'unit', 'availability', 'sort', 'minPrice', 'maxPrice'].forEach(function(k) { if (st[k] != null && st[k] !== '') SR.state[k] = st[k]; });
  SR.label = label || null;
  SR.record = !!record;
  SR.data = null; // a new search: never show the previous results
  var hash = srHash(SR.state);
  var onPage = document.getElementById('page-search') && document.getElementById('page-search').classList.contains('active');
  if (hash !== location.hash) {
    try { history.pushState(null, '', hash); } catch (e) {}
  }
  if (!onPage && typeof showPage === 'function') showPage('search');
  else srRun(true);
}

// Called by showPage('search') (also on back/forward).
function srOnShow() {
  var st = srStateFromHash();
  var same = JSON.stringify(st) === JSON.stringify(SR.state) && SR.data;
  SR.state = st;
  srSyncInputs();
  if (!same) srRun(true);
  else srRender();
}

function srSyncInputs() {
  var q = SR.state.q || '';
  ['srInput', 'globalSearch', 'shopSearch'].forEach(function(id) {
    var el = document.getElementById(id);
    if (el && document.activeElement !== el) {
      el.value = q;
      var bar = el.closest('.ss-bar'); if (bar) bar.classList.toggle('has-text', !!q);
    }
  });
}

// Change one or more filters on the current search.
function srSet(changes) {
  Object.keys(changes).forEach(function(k) {
    var v = changes[k];
    if (v == null || v === '' || (typeof v === 'number' && isNaN(v))) delete SR.state[k]; else SR.state[k] = v;
  });
  if ('category' in changes && !('sub' in changes)) delete SR.state.sub;
  if ('category' in changes || 'sub' in changes) SR.label = null;
  SR.record = false;
  try { history.replaceState(null, '', srHash(SR.state)); } catch (e) {}
  srRun(true);
}

// Remove a filter. Ones the search understood from the words are
// switched off with "ignore" so the words themselves can stay.
function srRemove(key) {
  var interp = (SR.data && SR.data.interpreted) || {};
  var changes = {};
  var ign = (SR.state.ignore || []).slice();
  var keys = key === 'price' ? ['minPrice', 'maxPrice'] : [key];
  keys.forEach(function(k) {
    changes[k] = null;
    if (interp[k] != null && interp[k] !== false && ign.indexOf(k) < 0) ign.push(k);
    if (k === 'category') { changes.sub = null; if (interp.sub && ign.indexOf('sub') < 0) ign.push('sub'); }
  });
  if (key === 'county' && interp.nearMe && ign.indexOf('county') < 0) ign.push('county');
  changes.ignore = ign.length ? ign : null;
  srSet(changes);
}

function srClearFilters() {
  var q = SR.state.q;
  SR.state = { q: q, ignore: ['county', 'category', 'sub', 'minPrice', 'maxPrice', 'unit', 'sort'] };
  SR.label = null;
  srSet({});
}

function srRun(reset) {
  var grid = document.getElementById('srGrid'); if (!grid) return;
  if (SR.ctrl) try { SR.ctrl.abort(); } catch (e) {}
  SR.ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  var offset = reset ? 0 : SR.items.length;
  SR.loading = true;
  if (reset) srSyncInputs();
  if (reset) { SR.items = []; srRenderLoading(); }
  else srRenderMore();
  var st = SR.state;
  var input = {
    q: st.q || undefined, county: st.county || undefined, category: st.category || undefined, sub: st.sub || undefined,
    minPrice: st.minPrice != null ? Number(st.minPrice) : undefined, maxPrice: st.maxPrice != null ? Number(st.maxPrice) : undefined,
    unit: st.unit || undefined, availability: st.availability || undefined, sort: st.sort || undefined,
    ignore: st.ignore && st.ignore.length ? st.ignore : undefined,
    userCounty: ssBuyerCounty() || undefined, offset: offset, limit: 24, record: reset && SR.record ? true : undefined
  };
  ssGet('market.search', input, SR.ctrl && SR.ctrl.signal)
    .then(function(d) {
      if (!d) throw new Error('No data');
      SR.loading = false;
      SR.data = d;
      SR.items = reset ? d.items : SR.items.concat(d.items);
      srMerge(d.items);
      srRender();
    })
    .catch(function(err) {
      if (err && err.name === 'AbortError') return;
      SR.loading = false;
      srRenderError(err && err.message);
    });
}

// Results join PRODUCTS so the product sheet, cart and favourites work.
function srMerge(items) {
  if (typeof PRODUCTS === 'undefined' || typeof mapListing !== 'function') return;
  items.forEach(function(l) {
    if (!PRODUCTS.some(function(p) { return p.id === l.id; })) PRODUCTS.push(mapListing(l));
  });
}

function srOpenListing(id) {
  if (typeof PRODUCTS !== 'undefined' && PRODUCTS.some(function(p) { return p.id === id; })) { openListingSheet(id); return; }
  ssGet('market.getById', { id: id }).then(function(l) {
    if (!l) { if (typeof showToast === 'function') showToast('This listing is no longer available', 'info'); return; }
    srMerge([l]);
    openListingSheet(id);
  }).catch(function() { if (typeof showToast === 'function') showToast('Could not open this listing. Please try again.', 'error'); });
}

function srCatName(slug) { var c = typeof lcat === 'function' ? lcat(slug) : null; return c ? c.name : slug; }
function srSubName(cat, sub) { var c = typeof lcat === 'function' ? lcat(cat) : null; var s = c && typeof lsub === 'function' ? lsub(c, sub) : null; return s ? s.name : sub; }

function srAvailability(l) {
  var now = Date.now();
  var h = l.harvestDate ? new Date(l.harvestDate).getTime() : null;
  if (h && h > now + 86400000) {
    return { cls: 'soon', text: 'Ready from ' + new Date(h).toLocaleDateString('en-KE', { day: 'numeric', month: 'short' }) };
  }
  if (l.categorySlug === 'services') return { cls: 'now', text: 'Available to book' };
  if (!(l.quantity > 0)) return { cls: 'out', text: 'Out of stock' };
  var u = typeof unitName === 'function' ? unitName(l.quantityUnit, l.quantity) : l.quantityUnit;
  return { cls: 'now', text: 'In stock · ' + Number(l.quantity).toLocaleString() + ' ' + u };
}

function srCardHTML(l) {
  var p = (typeof PRODUCTS !== 'undefined' ? PRODUCTS : []).find(function(x) { return x.id === l.id; }) || (typeof mapListing === 'function' ? mapListing(l) : {});
  var av = srAvailability(l);
  var inCart = typeof cart !== 'undefined' && cart.some(function(c) { return c.id === l.id; });
  var place = [l.ward, l.subCounty, l.location].filter(Boolean).slice(-2).join(', ');
  var type = l.subcategoryName || l.categoryName || '';
  var seller = l.farmerName || 'Farmer';
  return '<article class="sr-card">' +
    '<button type="button" class="sr-img" onclick="srOpenListing(' + l.id + ')" aria-label="View ' + ssEsc(p.name) + '">' +
      '<span class="sr-img-fallback">' + (p.emoji || ssIcon('sprout')) + '</span>' +
      (p.img ? '<img src="' + ssEsc(p.img) + '" alt="" loading="lazy" onerror="this.remove()">' : '') +
      (l.farmerVerified ? '<span class="sr-seal" title="Verified seller">' + ssIcon('badge-check') + '</span>' : '') +
      '<span class="sr-avail sr-avail-' + av.cls + '">' + ssEsc(av.text) + '</span>' +
    '</button>' +
    '<div class="sr-body">' +
      (type ? '<div class="sr-type">' + ssEsc(type) + '</div>' : '') +
      '<button type="button" class="sr-name" onclick="srOpenListing(' + l.id + ')">' + ssHL(p.name || l.cropName, SR.state.q) + '</button>' +
      '<div class="sr-price"><b>' + ssMoney(l.expectedPrice) + '</b><span>/ ' + ssEsc(ssUnitLabel(l.quantityUnit, l.packSize)) + '</span></div>' +
      '<button type="button" class="sr-seller" onclick="event.stopPropagation();showFarmerShop(' + l.farmerId + ')">' +
        '<span class="sr-avatar">' + ssEsc(seller.charAt(0).toUpperCase()) + '</span>' +
        '<span class="sr-seller-name">' + ssEsc(seller) + '</span>' +
        (l.farmerVerified ? '<span class="sr-ver" title="Verified seller">' + ssIcon('badge-check') + '</span>' : '') +
        (l.farmerRating ? '<span class="sr-rating">★ ' + Number(l.farmerRating).toFixed(1) + '</span>' : '') +
      '</button>' +
      '<div class="sr-loc">' + ssIcon('map-pin') + ' ' + ssEsc(place || l.location || '') +
        (ssBuyerCounty() && (l.location || '').toLowerCase() === ssBuyerCounty().toLowerCase() ? ' <span class="near-me-tag">Near you</span>' : '') + '</div>' +
      '<div class="sr-actions">' +
        '<button type="button" class="sr-view" onclick="srOpenListing(' + l.id + ')">View</button>' +
        '<button type="button" class="sr-add' + (inCart ? ' added' : '') + '" onclick="srAdd(event,' + l.id + ')">' + (inCart ? '✓ In cart' : ssIcon('shopping-cart') + ' Add') + '</button>' +
      '</div>' +
    '</div>' +
  '</article>';
}

function srAdd(e, id) {
  if (typeof addToCart !== 'function') return;
  addToCart(e, id);
  var btn = e.currentTarget || e.target;
  if (btn && btn.classList) { btn.classList.add('added'); btn.innerHTML = '✓ In cart'; }
}

function srRenderLoading() {
  var grid = document.getElementById('srGrid');
  var sk = '';
  for (var i = 0; i < 8; i++) sk += '<div class="sr-card sr-skel"><div class="sr-img"></div><div class="sr-body"><i></i><i></i><i class="s"></i><i class="s"></i></div></div>';
  grid.innerHTML = sk;
  grid.setAttribute('aria-busy', 'true');
  document.getElementById('srMore').innerHTML = '';
  var c = document.getElementById('srCount'); if (c) c.innerHTML = '<span class="sr-searching">Searching…</span>';
}

function srRenderMore() {
  var m = document.getElementById('srMore');
  if (m) m.innerHTML = '<button class="sr-more-btn" disabled><span class="ss-spin-i"></span> Loading more…</button>';
}

function srRenderError(msg) {
  var grid = document.getElementById('srGrid');
  grid.removeAttribute('aria-busy');
  grid.innerHTML = '<div class="sr-empty">' +
    '<div class="sr-empty-ico">' + ssIcon('triangle-alert') + '</div>' +
    '<h3>We couldn\'t search right now</h3>' +
    '<p>' + ssEsc(msg && !/fetch|network/i.test(msg) ? msg : 'Please check your internet connection and try again.') + '</p>' +
    '<button class="btn-primary" onclick="srRun(true)">' + ssIcon('refresh-cw') + ' Try again</button></div>';
  document.getElementById('srMore').innerHTML = '';
  var c = document.getElementById('srCount'); if (c) c.textContent = '';
}

function srOptions(list, cur, allLabel) {
  return '<option value="">' + ssEsc(allLabel) + '</option>' + list.map(function(o) {
    return '<option value="' + ssEsc(o.v) + '"' + (String(cur || '') === String(o.v) ? ' selected' : '') + (o.dis ? ' disabled' : '') + '>' + ssEsc(o.t) + '</option>';
  }).join('');
}

function srRenderFilters() {
  var d = SR.data; if (!d) return;
  var a = d.applied, f = d.facets;
  var cc = {}; f.counties.forEach(function(x) { cc[x.name.toLowerCase()] = x.count; });
  var counties = SS_COUNTIES.slice();
  if (a.county && counties.indexOf(a.county) < 0) counties.push(a.county);
  // Counties with results first.
  counties.sort(function(x, y) { return (cc[y.toLowerCase()] ? 1 : 0) - (cc[x.toLowerCase()] ? 1 : 0) || x.localeCompare(y); });
  document.getElementById('srCounty').innerHTML = srOptions(counties.map(function(c) {
    var n = cc[c.toLowerCase()] || 0;
    return { v: c, t: c + (n ? ' (' + n + ')' : '') };
  }), a.county, 'All counties');
  var catCount = {}; f.categories.forEach(function(x) { catCount[x.slug] = x.count; });
  var cats = (typeof LCATS !== 'undefined' && LCATS.length ? LCATS.map(function(c) { return { slug: c.slug, name: c.name }; }) : f.categories);
  document.getElementById('srCat').innerHTML = srOptions(cats.map(function(c) {
    var n = catCount[c.slug] || 0;
    return { v: c.slug, t: c.name + (n ? ' (' + n + ')' : '') };
  }), a.category, 'All categories');
  var subWrap = document.getElementById('srSubWrap');
  var catDef = a.category && typeof lcat === 'function' ? lcat(a.category) : null;
  if (catDef) {
    subWrap.style.display = '';
    var sc = {}; f.subs.forEach(function(x) { sc[x.slug] = x.count; });
    document.getElementById('srSub').innerHTML = srOptions(catDef.subcategories.map(function(s) {
      var n = sc[s.slug] || 0;
      return { v: s.slug, t: s.name + (n ? ' (' + n + ')' : '') };
    }), a.sub, 'All types');
  } else subWrap.style.display = 'none';
  var units = f.units.map(function(u) { return { v: u.unit, t: u.unit + ' (' + u.count + ')' }; });
  if (a.unit && !f.units.some(function(u) { return u.unit === a.unit; })) units.unshift({ v: a.unit, t: a.unit });
  document.getElementById('srUnit').innerHTML = srOptions(units, a.unit, 'Any unit');
  var mn = document.getElementById('srMin'), mx = document.getElementById('srMax');
  if (document.activeElement !== mn) mn.value = a.minPrice != null ? a.minPrice : '';
  if (document.activeElement !== mx) mx.value = a.maxPrice != null ? a.maxPrice : '';
  var pr = f.price;
  mn.placeholder = pr ? 'Min ' + Math.floor(pr.min) : 'Min';
  mx.placeholder = pr ? 'Max ' + Math.ceil(pr.max) : 'Max';
  document.querySelectorAll('#srAvail button').forEach(function(b) { b.classList.toggle('on', b.getAttribute('data-v') === (a.availability || 'any')); });
  document.getElementById('srSort').value = a.sort || 'relevance';
  var n = ['county', 'category', 'unit'].filter(function(k) { return a[k]; }).length + (a.minPrice != null || a.maxPrice != null ? 1 : 0) + (a.availability && a.availability !== 'any' ? 1 : 0);
  var fc = document.getElementById('srFCount'); if (fc) fc.textContent = n ? n : '';
  var ap = document.getElementById('srApply'); if (ap) ap.textContent = 'Show ' + d.total + ' result' + (d.total === 1 ? '' : 's');
}

function srChip(key, text, auto) {
  return '<span class="sr-chip' + (auto ? ' auto' : '') + '"' + (auto ? ' title="Understood from your search"' : '') + '>' + (auto ? ssIcon('sparkles') : '') + ssEsc(text) +
    '<button type="button" aria-label="Remove ' + ssEsc(text) + '" onclick="srRemove(\'' + key + '\')">' + ssIcon('x') + '</button></span>';
}

function srRender() {
  var d = SR.data; if (!d) return;
  var a = d.applied, it = d.interpreted || {};
  var grid = document.getElementById('srGrid');
  grid.removeAttribute('aria-busy');
  srRenderFilters();
  var auto = function(k, v) { return it[k] != null && String(it[k]) === String(v) && String(SR.state[k] || '') !== String(v); };
  // Heading and count.
  var title = SR.label || (SR.state.q ? '“' + SR.state.q + '”' : a.category ? srCatName(a.category) : a.county ? 'Everything in ' + a.county : 'All listings');
  document.getElementById('srTitle').textContent = title;
  var c = document.getElementById('srCount');
  c.textContent = d.total ? d.total.toLocaleString() + ' listing' + (d.total === 1 ? '' : 's') + ' found' : '';
  // Filter chips.
  var chips = '';
  if (a.category) chips += srChip('category', srCatName(a.category), auto('category', a.category));
  if (a.sub) chips += srChip('sub', srSubName(a.category, a.sub), auto('sub', a.sub));
  if (a.county) chips += srChip('county', (it.nearMe && auto('county', a.county) ? 'Near you: ' : '') + a.county, auto('county', a.county));
  if (a.minPrice != null && a.maxPrice != null) chips += srChip('price', ssMoney(a.minPrice) + ' – ' + ssMoney(a.maxPrice), auto('maxPrice', a.maxPrice) || auto('minPrice', a.minPrice));
  else if (a.maxPrice != null) chips += srChip('price', 'Under ' + ssMoney(a.maxPrice), auto('maxPrice', a.maxPrice));
  else if (a.minPrice != null) chips += srChip('price', 'From ' + ssMoney(a.minPrice), auto('minPrice', a.minPrice));
  if (a.unit) chips += srChip('unit', 'Per ' + a.unit, auto('unit', a.unit));
  if (a.availability && a.availability !== 'any') chips += srChip('availability', a.availability === 'now' ? 'Ready now' : 'Coming soon', false);
  if (a.sort && a.sort !== 'relevance' && auto('sort', a.sort)) chips += srChip('sort', a.sort === 'price-asc' ? 'Cheapest first' : 'Newest first', true);
  if (chips) chips += '<button type="button" class="sr-chip-clear" onclick="srClearFilters()">Clear all</button>';
  document.getElementById('srChips').innerHTML = chips;
  // Notes: spelling and close matches.
  var note = '';
  if (d.corrected && d.corrected.length && d.total) {
    note += '<div class="sr-note-i">' + ssIcon('sparkles') + ' Including results for ' + d.corrected.map(function(x) { return '<b>' + ssEsc(x.to) + '</b>'; }).join(', ') + '</div>';
  }
  if (d.loose && d.total) note += '<div class="sr-note-i">' + ssIcon('info') + ' No listing matches every word, so these are the closest matches.</div>';
  document.getElementById('srNote').innerHTML = note;
  // Results, or the empty state.
  if (!SR.items.length) {
    var hasFilters = !!chips;
    var popular = (SS.idle && SS.idle.popular && SS.idle.popular.length ? SS.idle.popular : (SS.idle && SS.idle.popularProducts || []).map(function(x) { return x.label; })).slice(0, 6);
    grid.innerHTML = '<div class="sr-empty">' +
      '<div class="sr-empty-ico">' + ssIcon('search') + '</div>' +
      '<h3>' + (SR.state.q ? 'No listings match “' + ssEsc(SR.state.q) + '”' : 'No listings match these filters') + '</h3>' +
      '<p>' + (hasFilters ? 'Try removing a filter, or ' : 'Try ') + 'a shorter word or a different spelling. New listings are added every day.</p>' +
      '<div class="sr-empty-btns">' + (hasFilters ? '<button class="btn-primary" onclick="srClearFilters()">Clear all filters</button>' : '') +
      '<button class="sr-btn-ghost" onclick="showPage(\'shop\')">Browse the marketplace</button></div>' +
      (popular.length ? '<div class="sr-empty-pop"><span>Popular searches:</span>' + popular.map(function(p) {
        return '<button type="button" class="ss-chip" data-q="' + ssEsc(p) + '" onclick="ssSubmit(this.getAttribute(\'data-q\'))">' + ssEsc(p) + '</button>';
      }).join('') + '</div>' : '') + '</div>';
    if (!SS.idle) ssGet('market.suggest', { q: '' }).then(function(x) { if (x) { SS.idle = x; SS.idleAt = Date.now(); if (!SR.items.length && SR.data === d) srRender(); } }).catch(function(){});
  } else {
    grid.innerHTML = SR.items.map(srCardHTML).join('');
  }
  var more = document.getElementById('srMore');
  more.innerHTML = SR.items.length < d.total ? '<button class="sr-more-btn" onclick="srRun(false)">Show more (' + (d.total - SR.items.length) + ' more)</button>' : '';
}

function srToggleFilters(open) {
  SR.filtersOpen = open;
  document.getElementById('page-search').classList.toggle('sr-filters-open', !!open);
  document.body.classList.toggle('sr-lock', !!open && window.matchMedia('(max-width: 860px)').matches);
}

var _srPriceTimer = null;
function srPriceChanged() {
  clearTimeout(_srPriceTimer);
  _srPriceTimer = setTimeout(function() {
    var mn = document.getElementById('srMin').value, mx = document.getElementById('srMax').value;
    var a = mn === '' ? null : Math.max(0, Number(mn)), b = mx === '' ? null : Math.max(0, Number(mx));
    if (a != null && b != null && a > b) { var t = a; a = b; b = t; }
    var ign = (SR.state.ignore || []).filter(function(k) { return k !== 'minPrice' && k !== 'maxPrice'; });
    var it = (SR.data && SR.data.interpreted) || {};
    if (a == null && it.minPrice != null) ign.push('minPrice');
    if (b == null && it.maxPrice != null) ign.push('maxPrice');
    srSet({ minPrice: a, maxPrice: b, ignore: ign.length ? ign : null });
  }, 600);
}

function srSelect(key, val) {
  var ch = {}; ch[key] = val || null;
  var it = (SR.data && SR.data.interpreted) || {};
  if (!val && it[key] != null) {
    var ign = (SR.state.ignore || []).slice(); if (ign.indexOf(key) < 0) ign.push(key);
    ch.ignore = ign;
  }
  srSet(ch);
}

/* ── Start-up ── */
function ssInit() {
  ['globalSearch', 'shopSearch', 'srInput'].forEach(function(id) { ssAttach(document.getElementById(id)); });
  // Warm up the focus panel in the background (cached on the server).
  setTimeout(function() {
    if (SS.idle) return;
    ssGet('market.suggest', { q: '' }).then(function(d) { if (d && !SS.idle) { SS.idle = d; SS.idleAt = Date.now(); } }).catch(function(){});
  }, 2500);
  if (/^#search\b/.test(location.hash || '') && document.getElementById('page-search') && document.getElementById('page-search').classList.contains('active')) srOnShow();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ssInit); else ssInit();
