/* ── Home marketplace: categories with live listing counts, popular
   crops, and the newest listings as fuller cards (price, title, a line
   of description, place and distance, seller badges). Everything is
   worked out from the listings already loaded for the Shop (PRODUCTS),
   so it adds no extra requests. ── */
var HM_TAB = 'latest';
var HM_SHOWN = 8;

function hmEsc(s) { return typeof escChat === 'function' ? escChat(s) : String(s == null ? '' : s); }

function hmCountsByCat() {
  var counts = {};
  (PRODUCTS || []).forEach(function(p){ counts[p.cat] = (counts[p.cat] || 0) + 1; });
  return counts;
}

function hmRenderCats() {
  var el = document.getElementById('hmCats'); if (!el) return;
  if (typeof LCATS === 'undefined' || !LCATS.length) { el.innerHTML = '<div class="hm-cat-skel"></div><div class="hm-cat-skel"></div><div class="hm-cat-skel"></div>'; return; }
  var counts = hmCountsByCat();
  var cats = LCATS.slice().sort(function(a, b){ return (counts[b.slug] || 0) - (counts[a.slug] || 0); });
  el.innerHTML = cats.map(function(c){
    var n = counts[c.slug] || 0;
    return '<button class="hm-cat' + (n ? '' : ' empty') + '" data-cat="' + hmEsc(c.slug) + '" onclick="showPage(\'shop\');setShopCategory(this.getAttribute(\'data-cat\'))">' +
      '<span class="hm-cat-ic">' + caticon(c) + '</span>' +
      '<span class="hm-cat-txt"><b>' + hmEsc(c.name) + '</b><small>' + (n ? n.toLocaleString() + ' listing' + (n === 1 ? '' : 's') : 'None yet') + '</small></span>' +
      '<svg class="ic hm-cat-go" aria-hidden=true><use href=#i-chevron-right></use></svg>' +
    '</button>';
  }).join('');
}

function hmRenderPopular() {
  var el = document.getElementById('hmPopular'); if (!el) return;
  var tally = {};
  (PRODUCTS || []).forEach(function(p){
    var k = (p.crop || p.name || '').trim(); if (!k) return;
    var key = k.toLowerCase();
    if (!tally[key]) tally[key] = { name: k, n: 0, art: typeof cropArtName === 'function' && cropArtName(k) ? aicon(cropArtName(k)) : (p.emoji || '') };
    tally[key].n++;
  });
  var top = Object.keys(tally).map(function(k){ return tally[k]; })
    .sort(function(a, b){ return b.n - a.n; }).slice(0, 10);
  if (top.length < 3) { el.style.display = 'none'; return; }
  el.style.display = '';
  el.innerHTML = '<span class="hm-pop-lbl"><svg class=ic aria-hidden=true><use href=#i-trending-up></use></svg> Popular now</span>' +
    top.map(function(t){
      return '<button class="hm-pop" data-q="' + hmEsc(t.name) + '" onclick="ssSubmit(this.getAttribute(\'data-q\'))">' + t.art + hmEsc(t.name) + ' <small>' + t.n + '</small></button>';
    }).join('');
}

function hmTenure(since) {
  if (!since) return '';
  var d = new Date(since); if (isNaN(d)) return '';
  var years = Math.floor((Date.now() - d.getTime()) / (365.25 * 864e5));
  if (years >= 1) return years + '+ yr' + (years === 1 ? '' : 's') + ' on Shamba Sokoni';
  return 'Joined ' + d.toLocaleString('en-GB', { month: 'short', year: 'numeric' });
}

function hmAgo(when) {
  if (!when) return '';
  var mins = Math.floor((Date.now() - new Date(when).getTime()) / 60000);
  if (!isFinite(mins) || mins < 0) return '';
  if (mins < 60) return mins <= 1 ? 'Just now' : mins + ' min ago';
  var h = Math.floor(mins / 60); if (h < 24) return h + ' hr' + (h === 1 ? '' : 's') + ' ago';
  var days = Math.floor(h / 24); if (days < 30) return days + ' day' + (days === 1 ? '' : 's') + ' ago';
  return new Date(when).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

function adCardHTML(p) {
  var cond = (p.specs && (p.specs.condition || p.specs.Condition)) || '';
  var spec = typeof cardSpecsText === 'function' ? cardSpecsText(p.cat, p.sub, p.specs) : '';
  var line = (p.desc || spec || '').replace(/\s+/g, ' ').trim();
  var place = [p.ward, p.county].filter(Boolean).join(', ');
  var info = (typeof buyerOrigin === 'function' && buyerOrigin()) ? nearInfo(p.county) : null;
  var tags = [];
  if (p.fresh) tags.push('<span class="ad-tag fresh">' + hmEsc(p.fresh === 'Today' ? 'Listed today' : p.fresh) + '</span>');
  else if (cond) tags.push('<span class="ad-tag">' + hmEsc(cond) + '</span>');
  if (p.ok) tags.push('<span class="ad-tag ok"><svg class=ic aria-hidden=true><use href=#i-badge-check></use></svg> Verified ID</span>');
  var ten = hmTenure(p.since);
  if (ten) tags.push('<span class="ad-tag ten">' + hmEsc(ten) + '</span>');
  var photos = (p.images || []).length;
  return '<article class="ad-card" onclick="openListingSheet(' + p.id + ')">' +
    '<div class="ad-img">' +
      '<span class="prod-emoji">' + p.emoji + '</span>' +
      (p.img ? '<img src="' + hmEsc(p.img) + '" alt="' + hmEsc(p.name) + '" loading="lazy" onerror="this.remove()">' : '') +
      (p.premium ? '<span class="ad-ribbon">Premium</span>' : '') +
      (photos > 1 ? '<span class="ad-photos"><svg class=ic aria-hidden=true><use href=#i-camera></use></svg> ' + photos + '</span>' : '') +
      '<button class="prod-fav' + (p.fav ? ' favorited' : '') + '" data-listing-id="' + p.id + '" aria-label="Save" onclick="event.stopPropagation();toggleFavoriteBtn(this)">' + (p.fav ? '♥' : '♡') + '</button>' +
    '</div>' +
    '<div class="ad-body">' +
      '<div class="ad-price">KSh ' + Number(p.price).toLocaleString() + ' <span>/' + hmEsc(p.unit) + '</span></div>' +
      '<h3 class="ad-title">' + hmEsc(p.name) + '</h3>' +
      (line ? '<p class="ad-desc">' + hmEsc(line.slice(0, 140)) + '</p>' : '') +
      '<div class="ad-loc"><svg class=ic aria-hidden=true><use href=#i-map-pin></use></svg> <span>' + hmEsc(place || 'Kenya') + '</span>' +
        (info ? ' ' + nearTagHTML(info) : '') + '</div>' +
      (tags.length ? '<div class="ad-tags">' + tags.join('') + '</div>' : '') +
      '<div class="ad-foot"><span class="ad-seller">' + hmEsc(p.farmer) + '</span><span>' + hmEsc(hmAgo(p.created)) + '</span></div>' +
    '</div>' +
  '</article>';
}

function hmList() {
  var list = (PRODUCTS || []).slice();
  if (HM_TAB === 'near' && typeof buyerOrigin === 'function' && buyerOrigin()) {
    return sortByNearness(list, function(p){ return nearInfo(p.county); });
  }
  if (HM_TAB === 'verified') list = list.filter(function(p){ return p.ok; });
  return list.sort(function(a, b){ return new Date(b.created || 0) - new Date(a.created || 0); });
}

function hmRenderTabs() {
  var el = document.getElementById('hmTabs'); if (!el) return;
  var near = typeof buyerOrigin === 'function' && buyerOrigin();
  var verified = (PRODUCTS || []).filter(function(p){ return p.ok; }).length;
  var tabs = [['latest', 'Latest'], ['near', near ? 'Closest to you' : 'Near me'], ['verified', 'Verified sellers' + (verified ? ' · ' + verified : '')]];
  el.innerHTML = tabs.map(function(t){
    return '<button role="tab" aria-selected="' + (HM_TAB === t[0]) + '" class="hm-tab' + (HM_TAB === t[0] ? ' on' : '') + '" onclick="hmSetTab(\'' + t[0] + '\', this)">' + t[1] + '</button>';
  }).join('');
}

function hmSetTab(tab, btn) {
  // "Near me" with no location yet: ask the phone where we are first.
  if (tab === 'near' && !(typeof buyerOrigin === 'function' && buyerOrigin())) {
    HM_TAB = 'near';
    if (typeof findNearMe === 'function') findNearMe(btn);
    return;
  }
  HM_TAB = tab; HM_SHOWN = 8;
  renderHomeMarket();
}

function hmShowMore() { HM_SHOWN += 8; renderHomeMarket(); }

function renderHomeMarket() {
  hmRenderCats();
  var el = document.getElementById('homeGrid'); if (!el) return;
  if (typeof productsLoaded !== 'undefined' && !productsLoaded) {
    el.innerHTML = typeof loadingHTML === 'function' ? loadingHTML() : '';
    return;
  }
  if (HM_TAB === 'near' && !(typeof buyerOrigin === 'function' && buyerOrigin())) HM_TAB = 'latest';
  hmRenderPopular();
  hmRenderTabs();
  var list = hmList();
  var title = document.getElementById('hmTitle');
  if (title) title.textContent = (PRODUCTS || []).length ? (PRODUCTS.length.toLocaleString() + ' listings on the market') : 'Fresh Today';
  el.innerHTML = list.length
    ? list.slice(0, HM_SHOWN).map(adCardHTML).join('')
    : '<p class="hm-empty">' + (HM_TAB === 'verified' ? 'No listings from verified sellers yet.' : 'No listings yet — be the first to sell!') + '</p>';
  var more = document.getElementById('hmMore');
  if (more) {
    more.style.display = list.length > HM_SHOWN ? '' : 'none';
    more.textContent = 'Show more listings (' + (list.length - Math.min(HM_SHOWN, list.length)) + ' more)';
  }
}

if (typeof loadListingCategories === 'function') {
  var _hmCats = loadListingCategories();
  if (_hmCats && _hmCats.then) _hmCats.then(hmRenderCats);
}
hmRenderCats();
