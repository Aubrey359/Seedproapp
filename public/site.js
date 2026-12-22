// HTML-escape text before putting it into markup (used site-wide).
function escChat(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

/* ── SITE SETTINGS: admin-editable hero copy, social links, footer text ── */
function applySiteSettings(s) {
  if (!s) return;
  if (s.heroHeadline) { var hh = document.getElementById('heroHeadline'); if (hh) hh.textContent = s.heroHeadline; }
  if (s.heroSubtext)  { var hs = document.getElementById('heroSubtext');  if (hs) hs.textContent = s.heroSubtext; }
  if (s.whatsappNumber) {
    var waHref = 'https://wa.me/' + s.whatsappNumber.replace(/[^\d]/g, '');
    document.querySelectorAll('.social-btn.wa').forEach(function(a) {
      a.href = waHref;
      a.title = 'WhatsApp ' + s.whatsappNumber;
      a.setAttribute('aria-label', 'WhatsApp ' + s.whatsappNumber);
    });
  }
  if (s.instagramUrl) document.querySelectorAll('.social-btn.ig').forEach(function(a){ a.href = s.instagramUrl; });
  if (s.xUrl)         document.querySelectorAll('.social-btn.x').forEach(function(a){ a.href = s.xUrl; });
  if (s.facebookUrl)  document.querySelectorAll('.social-btn.fb').forEach(function(a){ a.href = s.facebookUrl; });
  if (s.footerTagline) document.querySelectorAll('.footer-tagline').forEach(function(el){ el.textContent = s.footerTagline; });
  if (s.footerAddress) document.querySelectorAll('.footer-address-text').forEach(function(el){ el.textContent = s.footerAddress; });
}

function loadSiteSettings() {
  return fetch('/api/trpc/settings.get')
    .then(function(r){ return r.json(); })
    .then(function(d){ applySiteSettings((d && d.result && d.result.data && d.result.data.json) || null); })
    .catch(function(){});
}

/* ── PRODUCTS: live listings from MongoDB via tRPC market.list ── */
var PRODUCTS = [];
var productsLoaded = false;

/* Crop look (emoji + photo + category) isn't on a listing row, so it's
   keyed by crop name here — mirrors the crop photos already shipped. */
var CROP_META = {
  'tomato':       { emoji:'<svg class=ic aria-hidden=true><use href=#i-leafy-green></use></svg>', img:'/images/crop-tomato.jpg',      cat:'vegetables' },
  'onion':        { emoji:'<svg class=ic aria-hidden=true><use href=#i-leafy-green></use></svg>', img:'/images/crop-onion.jpg',       cat:'vegetables' },
  'maize':        { emoji:'<svg class=ic aria-hidden=true><use href=#i-wheat></use></svg>', img:'/images/crop-maize.jpg',       cat:'grains' },
  'coffee':       { emoji:'<svg class=ic aria-hidden=true><use href=#i-coffee></use></svg>', img:'/images/crop-coffee.jpg',      cat:'cash' },
  'potato':       { emoji:'<svg class=ic aria-hidden=true><use href=#i-leafy-green></use></svg>', img:'/images/crop-potato.jpg',      cat:'vegetables' },
  'cabbage':      { emoji:'<svg class=ic aria-hidden=true><use href=#i-leafy-green></use></svg>', img:'/images/crop-cabbage.jpg',     cat:'vegetables' },
  'beans':        { emoji:'<svg class=ic aria-hidden=true><use href=#i-bean></use></svg>', img:'/images/crop-beans.jpg',       cat:'legumes' },
  'pishori rice': { emoji:'<svg class=ic aria-hidden=true><use href=#i-wheat></use></svg>', img:'/images/crop-rice.jpg',        cat:'grains' },
  'rice':         { emoji:'<svg class=ic aria-hidden=true><use href=#i-wheat></use></svg>', img:'/images/crop-rice.jpg',        cat:'grains' },
  'tea':          { emoji:'<svg class=ic aria-hidden=true><use href=#i-coffee></use></svg>', img:'/images/crop-tea.jpg',         cat:'cash' },
  'avocado':      { emoji:'<svg class=ic aria-hidden=true><use href=#i-apple></use></svg>', img:'/images/crop-avocado.jpg',     cat:'fruits' },
  'banana':       { emoji:'<svg class=ic aria-hidden=true><use href=#i-banana></use></svg>', img:'/images/crop-banana.jpg',      cat:'fruits' },
  'french beans': { emoji:'<svg class=ic aria-hidden=true><use href=#i-leafy-green></use></svg>', img:'/images/crop-frenchbeans.jpg', cat:'vegetables' },
  'sukuma wiki':  { emoji:'<svg class=ic aria-hidden=true><use href=#i-leafy-green></use></svg>', img:'/images/crop-sukuma.jpg',      cat:'vegetables' },
  'sweet potato': { emoji:'<svg class=ic aria-hidden=true><use href=#i-leafy-green></use></svg>', img:'/images/crop-sweetpotato.jpg', cat:'vegetables' },
};
function cropMeta(name) {
  var m = CROP_META[(name||'').toLowerCase().trim()] || { emoji:'<svg class=ic aria-hidden=true><use href=#i-sprout></use></svg>', img:null, cat:'vegetables' };
  // Illustrated icon (art-icons.js) in place of the line icon.
  if (typeof aicon === 'function') m = { emoji: aicon(cropArtName(name) || 'cat-produce'), img: m.img, cat: m.cat };
  return m;
}

/* Map a live listing (from market.list) into the shape cardHTML expects. */
// One freshness signal per card (never more — a wall of badges stops
// meaning anything). Today beats Farm Fresh since it's the more specific,
// more recent claim. Both come straight from real listing timestamps —
// never shown without real data behind them.
function freshnessBadge(l) {
  var now = Date.now();
  if (l.createdAt) {
    var listedAgeMs = now - new Date(l.createdAt).getTime();
    if (listedAgeMs >= 0 && listedAgeMs < 24 * 60 * 60 * 1000) return 'Today';
  }
  if (l.harvestDate) {
    var harvestAgeMs = now - new Date(l.harvestDate).getTime();
    if (harvestAgeMs >= 0 && harvestAgeMs < 3 * 24 * 60 * 60 * 1000) return 'Farm Fresh';
  }
  return null;
}

function mapListing(l) {
  var catSlug = l.categorySlug || 'produce';
  var meta = catSlug === 'produce' ? cropMeta(l.cropName) : { emoji: null, img: null };
  var cat = typeof lcat === 'function' ? lcat(catSlug) : null;
  var realPhoto = (l.images && l.images.length) ? l.images[0] : null;
  return {
    id: l.id,
    name: l.title || listingDisplayName(l.cropName, l.variety),
    crop: l.cropName,
    variety: l.variety || '',
    title: l.title || '',
    emoji: typeof listingArt === 'function' ? listingArt(cat || catSlug, l.cropName || l.title) : (meta.emoji || ''),
    img: realPhoto || meta.img,
    images: l.images || [],
    hasPhoto: !!realPhoto,
    cat: catSlug,
    sub: l.subcategorySlug || '',
    specs: l.specs || {},
    minOrder: l.minOrder || 0,
    qty: l.quantity,
    unitRaw: l.quantityUnit || 'kg',
    packSize: l.packSize || 1,
    desc: l.description || '',
    ward: l.ward || '',
    subCounty: l.subCounty || '',
    exactLocation: l.exactLocation || '',
    price: l.expectedPrice,
    old: null,
    unit: priceUnitLabel(l.quantityUnit, l.packSize),
    farmer: l.farmerName || 'Farmer',
    farmerId: l.farmerId,
    farmerPhone: l.farmerPhone || '',
    county: l.location,
    rating: l.farmerRating || 0, // 0 = no reviews yet (shown as "New seller")
    ok: !!l.farmerVerified,
    premium: !!l.farmerPremium,
    disc: null,
    fresh: freshnessBadge(l),
    fav: !!l.isFavorited,
    created: l.createdAt || null,
    since: l.farmerSince || null,
  };
}

/* ── HOME HERO SLIDESHOW: what people can get here, plus real listings ── */
var HERO_SLIDES = [
  { img: '/images/hero-farm-1.jpg', icon: 'wheat', text: 'Fresh produce straight from Kenyan farms', go: function() { shopCat('produce'); } },
  { img: '/images/blog-fertilizer.jpg', icon: 'sprout', text: 'Get quality seedlings for your shamba', go: function() { shopCat('seedlings'); } },
  { img: '/images/crop-tomato.jpg', icon: 'leafy-green', text: 'Vegetables harvested to order', go: function() { shopCat('produce'); } },
  { img: '/images/blog-dairy.jpg', icon: 'milk', text: 'Milk, eggs and livestock from local farmers', go: function() { shopCat('livestock'); } },
  { img: '/images/hero-farm-2.jpg', icon: 'shovel', text: 'Fertiliser, animal feeds and farm tools', go: function() { shopCat('fertilisers'); } },
  { img: '/images/crop-avocado.jpg', icon: 'apple', text: 'Avocados, bananas and fresh fruit', go: function() { shopCat('produce'); } },
  { img: '/images/crop-banana.jpg', icon: 'sparkles', text: 'Free farming advice from Zao, our AI advisor', go: function() { showPage('chat'); } },
];
var heroIdx = 0, heroTimer = null, heroListingsAdded = false;

function heroSafeUrl(u) {
  u = String(u || '');
  if (!/^(data:image\/|https?:\/\/|\/)/.test(u)) return '';
  return u.replace(/["'()\\\s]/g, function(c) { return encodeURIComponent(c); });
}

function heroRenderDots() {
  var dots = document.getElementById('heroDots');
  if (!dots) return;
  dots.innerHTML = HERO_SLIDES.map(function(sl, i) {
    return '<button type="button" role="tab" aria-label="Slide ' + (i + 1) + '" aria-selected="' + (i === heroIdx) + '"' + (i === heroIdx ? ' class="on"' : '') + ' onclick="heroShow(' + i + ', true)"></button>';
  }).join('');
}

function heroShow(i, byUser) {
  var box = document.getElementById('heroSlides');
  if (!box || !HERO_SLIDES.length) return;
  heroIdx = (i + HERO_SLIDES.length) % HERO_SLIDES.length;
  var sl = HERO_SLIDES[heroIdx];
  var layers = box.querySelectorAll('.hero-slide');
  // Two layers that swap: the new image fades in over the old one.
  var next = box.querySelector('.hero-slide:not(.on)') || layers[0];
  var cur = box.querySelector('.hero-slide.on');
  next.style.backgroundImage = 'url("' + heroSafeUrl(sl.img) + '")';
  next.classList.remove('kb'); void next.offsetWidth; next.classList.add('on', 'kb');
  if (cur && cur !== next) cur.classList.remove('on');
  var tag = document.getElementById('heroSlideTag');
  if (tag) {
    tag.style.display = '';
    tag.innerHTML = '<svg class=ic aria-hidden=true><use href=#i-' + sl.icon + '></use></svg><span>' + escChat(sl.text) + '</span><svg class="ic hero-tag-go" aria-hidden=true><use href=#i-chevron-left></use></svg>';
    tag.onclick = sl.go;
    tag.classList.remove('in'); void tag.offsetWidth; tag.classList.add('in');
  }
  heroRenderDots();
  // Preload the following image so the next fade has nothing to wait for.
  var after = HERO_SLIDES[(heroIdx + 1) % HERO_SLIDES.length];
  if (after) { var im = new Image(); im.src = after.img; }
  if (byUser) heroStart();
}

function heroStart() {
  clearInterval(heroTimer);
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  heroTimer = setInterval(function() {
    if (document.hidden) return;
    var home = document.getElementById('page-home');
    if (home && !home.classList.contains('active')) return;
    heroShow(heroIdx + 1);
  }, reduce ? 9000 : 5500);
}

// Real listings with their own photos join the slideshow once loaded.
function heroAddListings() {
  if (heroListingsAdded || typeof PRODUCTS === 'undefined' || !PRODUCTS.length) return;
  heroListingsAdded = true;
  var picks = PRODUCTS.filter(function(p) { return p.hasPhoto && p.img && heroSafeUrl(p.img); }).slice(0, 5);
  picks.forEach(function(p, k) {
    var price = p.price ? ' · KSh ' + Number(p.price).toLocaleString() + ' per ' + p.unit : '';
    var where = p.county ? ' · ' + p.county : '';
    HERO_SLIDES.splice(1 + k * 2, 0, { img: p.img, icon: 'map-pin', text: p.name + price + where, go: function() { openListingSheet(p.id); } });
  });
  heroRenderDots();
}

function initHeroSlides() {
  var box = document.getElementById('heroSlides');
  if (!box) return;
  // Light version: one plain background instead of a photo slideshow.
  if (document.documentElement.classList.contains('lite')) { box.innerHTML = ''; return; }
  box.innerHTML = '<div class="hero-slide"></div><div class="hero-slide"></div>';
  heroShow(0);
  heroStart();
}

function loadProducts() {
  return fetch('/api/trpc/market.list')
    .then(function(r){ return r.json(); })
    .then(function(d){
      var rows = (d && d.result && d.result.data && d.result.data.json) || [];
      PRODUCTS = rows.map(mapListing);
      applyLocationSort();
    })
    .catch(function(err){ console.error('Failed to load listings', err); PRODUCTS = []; })
    .then(function(){
      productsLoaded = true;
      heroAddListings();
      renderHomeGrid();
      renderShopGrid();
    });
}

/* ── "Farmers near me": buyer picks their town, matching listings float
   to the top. Client-side only (no new profile field, no location
   permission prompt) — just a stable sort over the already-fetched
   PRODUCTS array, so it works for logged-out browsing too. ── */
var BUYER_LOCATION = (function(){ try { return localStorage.getItem('sp_buyer_location') || ''; } catch(e){ return ''; } })();

function applyLocationSort() {
  if (typeof buyerOrigin === 'function' && buyerOrigin()) {
    PRODUCTS = sortByNearness(PRODUCTS, function(p){ return nearInfo(p.county); });
    return;
  }
  if (!BUYER_LOCATION) return;
  var loc = BUYER_LOCATION.toLowerCase();
  PRODUCTS = PRODUCTS
    .map(function(p, i){ return { p: p, i: i }; })
    .sort(function(a, b){
      var an = (a.p.county||'').toLowerCase() === loc ? 0 : 1;
      var bn = (b.p.county||'').toLowerCase() === loc ? 0 : 1;
      return an !== bn ? an - bn : a.i - b.i;
    })
    .map(function(x){ return x.p; });
}

function setBuyerLocation(loc, keepGps) {
  // Picking a county by hand replaces a "Near me" GPS point.
  if (!keepGps && typeof clearMyLocation === 'function') clearMyLocation();
  document.querySelectorAll('.near-me-btn').forEach(function(b){ b.classList.toggle('on', !!(keepGps && typeof BUYER_GPS !== 'undefined' && BUYER_GPS)); });
  BUYER_LOCATION = loc || '';
  try { localStorage.setItem('sp_buyer_location', BUYER_LOCATION); } catch(e){}
  // Multiple pages (Shop, Farmer Next Door) each have their own copy of this
  // picker — keep them all in sync rather than relying on one #id.
  document.querySelectorAll('.buyer-location-sel').forEach(function(sel){ sel.value = BUYER_LOCATION; });
  if (productsLoaded) {
    loadProducts(); // re-fetch so the sort re-applies from a clean base order
  }
  populateWardOptions(); // ward choices depend on which county is selected — may clear a stale BUYER_WARD
  updateNearMeBanner(); // must run after populateWardOptions so it reflects any ward reset above
  renderNearbyFarmers();
  renderFarmersPage();
}

/* ── Ward-level filtering, layered on top of the county picker above.
   Farmer Next Door only (not Shop) — a farmer's ward isn't collected
   anywhere yet, so options are built from whatever real farmers actually
   have on file rather than a fixed master list of Kenya's ~1,450 wards. ── */
var BUYER_WARD = (function(){ try { return localStorage.getItem('sp_buyer_ward') || ''; } catch(e){ return ''; } })();

function setBuyerWard(ward) {
  BUYER_WARD = ward || '';
  try { localStorage.setItem('sp_buyer_ward', BUYER_WARD); } catch(e){}
  document.querySelectorAll('.buyer-ward-sel').forEach(function(sel){ sel.value = BUYER_WARD; });
  updateNearMeBanner();
  renderNearbyFarmers();
  renderFarmersPage();
}

function populateWardOptions() {
  var sels = document.querySelectorAll('.buyer-ward-sel');
  if (!sels.length) return;

  var inCounty = NEARBY_FARMERS.filter(function(f){
    return !BUYER_LOCATION || (f.location||'').toLowerCase() === BUYER_LOCATION.toLowerCase();
  });
  var wards = [];
  inCounty.forEach(function(f){
    if (f.ward && wards.indexOf(f.ward) === -1) wards.push(f.ward);
  });

  // The selected ward may not belong to the newly-selected county anymore.
  if (BUYER_WARD && wards.indexOf(BUYER_WARD) === -1) { BUYER_WARD = ''; try { localStorage.setItem('sp_buyer_ward', ''); } catch(e){} }

  var optionsHTML = '<option value="">' + (wards.length ? 'Any ward' : 'No wards on file yet') + '</option>' +
    wards.map(function(w){ return '<option>' + w + '</option>'; }).join('');
  sels.forEach(function(sel){ sel.innerHTML = optionsHTML; sel.value = BUYER_WARD; sel.disabled = !wards.length; });
}

function updateNearMeBanner() {
  document.querySelectorAll('.near-me-banner').forEach(function(banner){
    var text = banner.querySelector('.near-me-text');
    var gps = typeof BUYER_GPS !== 'undefined' && BUYER_GPS;
    var radius = typeof BUYER_RADIUS !== 'undefined' && BUYER_RADIUS ? ' within ' + BUYER_RADIUS + ' km' : '';
    if (BUYER_LOCATION || gps) {
      var place = BUYER_WARD ? (BUYER_WARD + ', ' + BUYER_LOCATION) : BUYER_LOCATION;
      if (text) text.textContent = gps
        ? 'Closest to your location first' + radius + (BUYER_WARD ? ' · ' + BUYER_WARD + ' ward first' : '')
        : 'Showing sellers near ' + place + ' first' + radius;
      banner.style.display = 'flex';
    } else {
      banner.style.display = 'none';
    }
  });
}

/* ── "Farmer Next Door" — real verified farmers (market.nearbyFarmers),
   not the 5 hardcoded demo cards this used to be. Reuses BUYER_LOCATION
   from the near-me picker above so the same "near you" choice affects
   both listings and farmers. ── */
var NEARBY_FARMERS = [];

function loadNearbyFarmers() {
  return fetch('/api/trpc/market.nearbyFarmers')
    .then(function(r){ return r.json(); })
    .then(function(d) {
      NEARBY_FARMERS = (d && d.result && d.result.data && d.result.data.json) || [];
    })
    .catch(function(err){ console.error('Failed to load nearby farmers', err); NEARBY_FARMERS = []; })
    .then(function(){
      populateWardOptions();
      renderNearbyFarmers();
      renderFarmersPage();
    });
}

/* Ranks a ward match above a county-only match above no match at all —
   sort, not filter, since most farmers won't have a ward on file yet and
   a strict filter would too easily show an empty page. */
function farmerLocationRank(f) {
  if (BUYER_WARD && (f.ward||'').toLowerCase() === BUYER_WARD.toLowerCase()) return 0;
  if (BUYER_LOCATION && (f.location||'').toLowerCase() === BUYER_LOCATION.toLowerCase()) return 1;
  return 2;
}

function farmerNear(f) {
  return typeof nearInfo === 'function' ? nearInfo(f.location, f.lat, f.lng) : null;
}

function sortedNearbyFarmers() {
  var list = NEARBY_FARMERS.slice();
  if (typeof buyerOrigin === 'function' && buyerOrigin()) {
    list = list.filter(function(f){ return withinRadius(farmerNear(f)); });
    list = sortByNearness(list, farmerNear);
    if (!BUYER_WARD) return list;
    // A same-ward farmer still beats a slightly closer one from next door.
    return list.filter(function(f){ return farmerLocationRank(f) === 0; })
      .concat(list.filter(function(f){ return farmerLocationRank(f) !== 0; }));
  }
  if (!BUYER_LOCATION && !BUYER_WARD) return list;
  return list
    .map(function(f, i){ return { f: f, i: i }; })
    .sort(function(a, b){
      var an = farmerLocationRank(a.f), bn = farmerLocationRank(b.f);
      return an !== bn ? an - bn : a.i - b.i;
    })
    .map(function(x){ return x.f; });
}

// "★ 4.6 (12)", or "New seller" until someone has rated them. Never "0.0".
function ratingText(f) {
  var r = Number(f && f.rating) || 0;
  if (!r) return '<span class="rating-new">New seller</span>';
  return '★ ' + r.toFixed(1) + (f.reviewCount ? ' (' + Number(f.reviewCount) + ')' : '');
}

function farmerCardHTML(f) {
  var rank = farmerLocationRank(f);
  var wardMatch = rank === 0;
  var countyMatch = rank === 1;
  var placeText = escChat(f.ward ? (f.ward + ', ' + (f.location || 'Kenya')) : (f.location || 'Kenya'));
  return '<div class="farmer-card" onclick="showFarmerShop(' + f.id + ')">' +
    '<div class="farmer-av">' + (f.avatar ? '<img class="farmer-photo" src="' + escChat(f.avatar) + '" alt="" loading="lazy" onerror="this.remove()">' : '<span class="fa-emoji"><svg class=ic aria-hidden=true><use href=#i-user-round></use></svg></span>') + '</div>' +
    '<div class="farmer-name">' + escChat(f.name || 'Farmer') + '<span class="verified-badge-inline" title="Verified Seller">' + VERIFIED_BADGE_SVG + '</span></div>' +
    (wardMatch ? '<div class="near-me-tag" style="display:inline-block;margin:2px 0 3px">Same ward</div>'
      : (typeof buyerOrigin === 'function' && buyerOrigin()) ? '<div style="margin:2px 0 3px">' + nearTagHTML(farmerNear(f)) + '</div>'
      : countyMatch ? '<div class="near-me-tag" style="display:inline-block;margin:2px 0 3px">Near you</div>' : '') +
    '<div class="farmer-loc"><svg class=ic aria-hidden=true><use href=#i-map-pin></use></svg> ' + placeText + '</div>' +
    '<div class="farmer-stars">' + ratingText(f) + '</div>' +
    '<div class="farmer-count">' + f.listingCount + ' Listing' + (f.listingCount === 1 ? '' : 's') + '</div>' +
    '<button class="farmer-card-wa" data-farmer-phone="' + escChat(f.phone || '') + '" data-farmer-name="' + escChat(f.name || 'Farmer') + '" onclick="event.stopPropagation();contactFarmer(this.dataset.farmerPhone,this.dataset.farmerName)"><svg class=ic aria-hidden=true><use href=#i-message-circle></use></svg> Message</button>' +
  '</div>';
}

function renderNearbyFarmers() {
  var el = document.getElementById('nearbyFarmersRow');
  if (!el) return;
  var list = sortedNearbyFarmers();
  // The homepage teaser shouldn't go empty just because of a tight radius.
  if (!list.length && NEARBY_FARMERS.length) list = NEARBY_FARMERS.slice();
  el.innerHTML = list.length
    ? list.slice(0, 8).map(farmerCardHTML).join('')
    : '<p style="padding:12px 4px;color:var(--grey-text);font-size:12.5px">No verified farmers yet — check back soon.</p>';
}

/* Premium-tier verified farmers (admin-granted — same `premium` flag
   already used for listing sort priority elsewhere) get a distinct
   gradient carousel, echoing Shamba Direct's "Featured Farm
   Advertisements" reserved for farmers who'd hit the 5-sale milestone. */
function featuredFarmerCardHTML(f) {
  var placeText = escChat(f.ward ? (f.ward + ', ' + (f.location || 'Kenya')) : (f.location || 'Kenya'));
  return '<div class="featured-farmer-card" onclick="showFarmerShop(' + f.id + ')">' +
    '<div class="ff-badge"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15.477 12.89 1.515 8.526a.5.5 0 0 1-.81.47l-3.58-2.687a1 1 0 0 0-1.197 0l-3.586 2.686a.5.5 0 0 1-.81-.469l1.514-8.526"/><circle cx="12" cy="8" r="6"/></svg>Featured Farm</div>' +
    '<div class="ff-name">' + escChat(f.name || 'Farmer') + '<span class="verified-badge-inline" title="Verified Seller">' + VERIFIED_BADGE_SVG + '</span></div>' +
    '<div class="ff-loc"><svg class=ic aria-hidden=true><use href=#i-map-pin></use></svg> ' + placeText + '</div>' +
    '<div class="ff-stats">' +
      '<div class="ff-stat"><b>' + f.listingCount + '</b>Listings</div>' +
      '<div class="ff-stat">' + (f.rating ? '<b>★ ' + Number(f.rating).toFixed(1) + '</b>' + (f.reviewCount || 0) + ' reviews' : '<b>New</b>seller') + '</div>' +
    '</div>' +
  '</div>';
}

/* Full, uncapped version for the dedicated Farmer Next Door page (as
   opposed to the 8-card homepage teaser row above). */
function renderFarmersPage() {
  var el = document.getElementById('farmersGrid');
  var featuredWrap = document.getElementById('featuredFarmersWrap');
  var featuredRow = document.getElementById('featuredFarmersRow');
  if (!el) return;
  var list = sortedNearbyFarmers();
  var count = document.getElementById('farmersCount');
  var radiusTxt = typeof BUYER_RADIUS !== 'undefined' && BUYER_RADIUS && buyerOrigin() ? ' within ' + BUYER_RADIUS + ' km' : '';
  if (count) count.textContent = NEARBY_FARMERS.length ? (list.length + ' verified farmer' + (list.length !== 1 ? 's' : '') + radiusTxt) : 'Loading…';

  if (featuredWrap && featuredRow) {
    var featured = list.filter(function(f){ return f.premium; });
    if (featured.length) {
      featuredRow.innerHTML = featured.map(featuredFarmerCardHTML).join('');
      featuredWrap.style.display = '';
    } else {
      featuredWrap.style.display = 'none';
    }
  }

  el.innerHTML = list.length
    ? list.map(farmerCardHTML).join('')
    : (radiusTxt && NEARBY_FARMERS.length)
      ? '<p style="grid-column:1/-1;text-align:center;padding:24px;color:var(--grey-text)">No verified farmers' + radiusTxt + ' yet.<br><button class="near-wider" onclick="setBuyerRadius(' + (BUYER_RADIUS < 50 ? 50 : BUYER_RADIUS < 100 ? 100 : 0) + ')">Search ' + (BUYER_RADIUS < 50 ? 'within 50 km' : BUYER_RADIUS < 100 ? 'within 100 km' : 'everywhere') + '</button></p>'
      : '<p style="grid-column:1/-1;text-align:center;padding:24px;color:var(--grey-text)">No verified farmers yet — check back soon.</p>';
}

// Kenyan numbers are stored as +2547XXXXXXXX after sign-in, but older or
// bot-created accounts may hold 07XXXXXXXX / 7XXXXXXXX. wa.me needs the full
// international form without "+", so normalise before opening the chat.
function waDigits(phone) {
  var d = String(phone || '').replace(/[^\d]/g, '');
  if (!d) return '';
  if (d.indexOf('254') === 0) return d;
  if (d.charAt(0) === '0') return '254' + d.slice(1);
  if (d.charAt(0) === '7' || d.charAt(0) === '1') return '254' + d;
  return d;
}

function contactFarmer(phone, name, message) {
  var digits = waDigits(phone);
  if (!digits) { showToast(name + ' has no WhatsApp number on file', 'error'); return; }
  var url = 'https://wa.me/' + digits +
    '?text=' + encodeURIComponent(message || ('Habari ' + name + ', I found you on Shamba Sokoni. '));
  window.open(url, '_blank', 'noopener');
}

/* ── FARMER UPDATES FEED (public feed on Farmer Next Door — any signed-in
   user can post; posting "Restocked"/"Sold Out" against one of their own
   listings also applies that change to the real listing, not just text) ── */
var FARMER_FEED_POLL_STARTED = false;
var MY_LISTINGS_FOR_POST = [];
var POST_ACTION = 'none';

function initFarmerFeed() {
  var composeCard = document.getElementById('farmerComposeCard');
  var signinPrompt = document.getElementById('farmerComposeSignin');
  if (composeCard && signinPrompt) {
    if (CURRENT_USER) {
      composeCard.style.display = '';
      signinPrompt.style.display = 'none';
      loadMyListingsForPost();
    } else {
      composeCard.style.display = 'none';
      signinPrompt.style.display = '';
    }
  }
  loadFarmerFeed();
  // One poll loop for the whole session, gated on the panel actually being
  // open — avoids stacking a new interval every time it's reopened.
  if (!FARMER_FEED_POLL_STARTED) {
    FARMER_FEED_POLL_STARTED = true;
    setInterval(function() {
      var panel = document.getElementById('farmerFeedPanel');
      if (panel && panel.classList.contains('open')) loadFarmerFeed();
    }, 20000);
  }
}

function timeAgo(d) {
  var t = new Date(d).getTime();
  if (isNaN(t)) return '';
  var secs = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (secs < 60) return 'just now';
  var mins = Math.floor(secs / 60);
  if (mins < 60) return mins + 'm ago';
  var hrs = Math.floor(mins / 60);
  if (hrs < 24) return hrs + 'h ago';
  var days = Math.floor(hrs / 24);
  if (days < 7) return days + 'd ago';
  return new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

function farmerPostCardHTML(p) {
  var avatarInner = p.farmerAvatar ? '<img src="' + escChat(p.farmerAvatar) + '" alt="" loading="lazy" onerror="this.remove()">' : '<svg class=ic aria-hidden=true><use href=#i-user-round></use></svg>';
  var tagHTML = p.updateType === 'restocked'
    ? '<span class="fp-tag restocked"><svg class=ic aria-hidden=true><use href=#i-package></use></svg> Restocked' + (p.listing ? ' — ' + p.listing.quantity + escChat(p.listing.quantityUnit) + ' available' : '') + '</span>'
    : p.updateType === 'sold_out'
      ? '<span class="fp-tag sold_out"><svg class=ic aria-hidden=true><use href=#i-ban></use></svg> Sold Out' + (p.cropName ? ' — ' + escChat(p.cropName) : '') + '</span>'
      : '';
  var imageHTML = p.imageUrl ? '<img class="fp-photo" src="' + escChat(p.imageUrl) + '" alt="" loading="lazy" onerror="this.remove()">' : '';
  var isNew = FEED_PREV_SEEN && new Date(p.createdAt) > new Date(FEED_PREV_SEEN) && !(CURRENT_USER && p.farmerId === CURRENT_USER.id);
  return '<div class="farmer-post-card' + (isNew ? ' fp-new' : '') + '">' +
    '<div class="fp-av">' + avatarInner + '</div>' +
    '<div class="fp-body">' +
      '<div class="fp-head"><span class="fp-name">' + escChat(p.farmerName) + (isNew ? ' <span class="fp-new-tag">New</span>' : '') + '</span><span class="fp-time">' + timeAgo(p.createdAt) + '</span></div>' +
      '<div class="fp-content">' + escChat(p.content) + '</div>' +
      imageHTML +
      tagHTML +
      '<div class="fp-seen" title="People who have seen this post"><svg class=ic aria-hidden=true><use href=#i-eye></use></svg> ' + seenText(p.viewCount || 0) + '</div>' +
    '</div>' +
  '</div>';
}
function seenText(n) {
  return n === 0 ? 'Not seen yet' : 'Seen by ' + n.toLocaleString() + (n === 1 ? ' person' : ' people');
}

function loadFarmerFeed() {
  fetch('/api/trpc/farmerPosts.list')
    .then(function(r) { return r.json(); })
    .then(function(data) {
      var posts = (data && data.result && data.result.data && data.result.data.json) || [];
      var el = document.getElementById('farmerFeedList');
      if (!el) return;
      el.innerHTML = posts.length
        ? posts.map(farmerPostCardHTML).join('')
        : '<p class="fp-feed-empty">No updates yet — be the first to share what you have available.</p>';
      reportPostsSeen(posts);
    })
    .catch(function() {
      var el = document.getElementById('farmerFeedList');
      if (el) el.innerHTML = '<p class="fp-feed-empty">Couldn\'t load updates right now.</p>';
    });
}

function loadMyListingsForPost() {
  fetch('/api/trpc/market.myListings')
    .then(function(r) { return r.json(); })
    .then(function(data) {
      var rows = (data && data.result && data.result.data && data.result.data.json) || [];
      MY_LISTINGS_FOR_POST = rows.filter(function(l) { return l.status === 'active'; });
      var sel = document.getElementById('postListingSelect');
      if (!sel) return;
      sel.innerHTML = MY_LISTINGS_FOR_POST.length
        ? MY_LISTINGS_FOR_POST.map(function(l) { return '<option value="' + l.id + '">' + escChat(l.cropName) + ' — ' + l.quantity + l.quantityUnit + '</option>'; }).join('')
        : '<option value="">You have no active listings</option>';
    })
    .catch(function() { MY_LISTINGS_FOR_POST = []; });
}

function setPostAction(el) {
  POST_ACTION = el.getAttribute('data-action');
  document.querySelectorAll('.fc-tab').forEach(function(b) { b.classList.toggle('active', b === el); });
  var listingGroup = document.getElementById('postListingGroup');
  var qtyGroup = document.getElementById('postQuantityGroup');
  var needsListing = POST_ACTION === 'restocked' || POST_ACTION === 'sold_out';
  if (listingGroup) listingGroup.style.display = needsListing ? '' : 'none';
  if (qtyGroup) qtyGroup.style.display = POST_ACTION === 'restocked' ? '' : 'none';
}

// Attaching a photo reuses compressImage() (defined in index.html, same
// one Scan Plant and chat photos use) so a multi-MB phone photo becomes a
// small JPEG safe to post and store.
var POST_PHOTO_DATA_URL = null;

function handlePostPhoto(input) {
  var file = input.files && input.files[0];
  input.value = ''; // allow re-selecting the same file later
  if (!file) return;
  var reader = new FileReader();
  reader.onload = function(ev) {
    compressImage(ev.target.result, 900, 0.65).then(function(compressed) {
      POST_PHOTO_DATA_URL = compressed;
      var img = document.getElementById('postPhotoPreviewImg');
      if (img) img.src = compressed;
      var preview = document.getElementById('postPhotoPreview');
      if (preview) preview.style.display = '';
    });
  };
  reader.readAsDataURL(file);
}

function removePostPhoto() {
  POST_PHOTO_DATA_URL = null;
  var preview = document.getElementById('postPhotoPreview');
  if (preview) preview.style.display = 'none';
}

function submitFarmerPost() {
  var contentInput = document.getElementById('postContentInput');
  var content = (contentInput.value || '').trim();
  if (!content && !POST_PHOTO_DATA_URL) { showToast('Write something or add a photo first', 'warn'); return; }

  var body = { content: content || 'Photo', action: POST_ACTION };
  if (POST_PHOTO_DATA_URL) body.imageUrl = POST_PHOTO_DATA_URL;
  if (POST_ACTION === 'restocked' || POST_ACTION === 'sold_out') {
    var listingId = document.getElementById('postListingSelect').value;
    if (!listingId) { showToast('Pick which listing this update is for', 'warn'); return; }
    body.listingId = Number(listingId);
    if (POST_ACTION === 'restocked') {
      var qty = parseFloat(document.getElementById('postQuantityInput').value);
      if (!qty || qty <= 0) { showToast('Enter the new quantity available', 'warn'); return; }
      body.newQuantity = qty;
    }
  }

  fetch('/api/trpc/farmerPosts.create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: body })
  })
    .then(function(r) { return r.json(); })
    .then(function(data) {
      if (data.error) throw new Error(trpcErrorMessage(data.error) || 'Could not post update');
      contentInput.value = '';
      var qtyInput = document.getElementById('postQuantityInput');
      if (qtyInput) qtyInput.value = '';
      removePostPhoto();
      showToast('Posted', 'success');
      loadFarmerFeed();
      if (POST_ACTION !== 'none') loadMyListingsForPost();
    })
    .catch(function(err) {
      showToast((err.message || 'Could not post update'), 'error');
    });
}

/* ── FARMER SHOP (a farmer's own storefront — their profile + everything
   they currently have listed) ── */
function renderFarmerShopHeader(f) {
  var avatarEl = document.getElementById('fsAvatar');
  var photo = (f.business && f.business.logo) || f.avatar;
  if (avatarEl) avatarEl.innerHTML = photo
    ? '<img class="farmer-photo" src="' + escChat(photo) + '" alt="" loading="lazy" onerror="this.remove()">'
    : '<span class="fa-emoji"><svg class=ic aria-hidden=true><use href=#i-user-round></use></svg></span>';

  var nameEl = document.getElementById('fsName');
  if (nameEl) nameEl.textContent = f.name || 'Farmer';

  var badgesEl = document.getElementById('fsBadges');
  if (badgesEl) {
    var badges = '';
    if (f.verified) badges += '<span class="verified-badge-inline" title="Verified Seller">' + VERIFIED_BADGE_SVG + '</span>';
    if (f.premium) badges += '<span class="fs-premium-tag"><svg class=ic aria-hidden=true><use href=#i-star></use></svg> Premium Seller</span>';
    badgesEl.innerHTML = badges;
  }

  var metaEl = document.getElementById('fsMeta');
  if (metaEl) {
    var placeText = escChat(f.ward ? (f.ward + ', ' + (f.location || 'Kenya')) : (f.location || 'Kenya'));
    metaEl.innerHTML =
      '<span><svg class=ic aria-hidden=true><use href=#i-map-pin></use></svg> ' + placeText + '</span>' +
      '<span>' + (f.rating ? '★ ' + Number(f.rating).toFixed(1) + ' (' + (f.reviewCount || 0) + ' review' + (f.reviewCount === 1 ? '' : 's') + ')' : 'New seller') + '</span>' +
      '<span>' + f.listings.length + ' listing' + (f.listings.length === 1 ? '' : 's') + '</span>';
  }

  var waBtn = document.getElementById('fsWaBtn');
  if (waBtn) {
    waBtn.style.display = '';
    waBtn.onclick = function() { contactFarmer(f.phone, f.name || 'this farmer'); };
  }
  var bizEl = document.getElementById('fsBusiness');
  if (bizEl) bizEl.innerHTML = (f.business && typeof businessShopHTML === 'function') ? businessShopHTML(f.business) : '';
}

function renderFarmerShop(farmerId) {
  var grid = document.getElementById('farmerShopGrid');
  if (grid) grid.innerHTML = loadingHTML(4);
  var reviewsEl = document.getElementById('fsReviewsList');
  if (reviewsEl) reviewsEl.innerHTML = ssLoadingHTML('Loading reviews…');

  fetch('/api/trpc/market.farmerProfile?input=' + encodeURIComponent(JSON.stringify({ json: { farmerId: farmerId } })))
    .then(function(r){ return r.json(); })
    .then(function(data) {
      var f = data && data.result && data.result.data && data.result.data.json;
      if (!f) {
        document.getElementById('fsName').textContent = 'Farmer not found';
        document.getElementById('fsMeta').innerHTML = '';
        document.getElementById('fsBadges').innerHTML = '';
        var waBtn = document.getElementById('fsWaBtn'); if (waBtn) waBtn.style.display = 'none';
        if (grid) grid.innerHTML = '<p style="grid-column:1/-1;text-align:center;padding:24px;color:var(--grey-text)">This farmer couldn\'t be found.</p>';
        if (reviewsEl) reviewsEl.innerHTML = '';
        return;
      }
      renderFarmerShopHeader(f);
      var titleEl = document.getElementById('fsListingsTitle');
      var products = f.listings.map(mapListing);
      if (titleEl) titleEl.textContent = 'Listings (' + products.length + ')';
      if (grid) {
        grid.innerHTML = products.length
          ? products.map(cardHTML).join('')
          : '<p style="grid-column:1/-1;text-align:center;padding:24px;color:var(--grey-text)">No active listings right now — check back soon.</p>';
      }
    })
    .catch(function() {
      if (grid) grid.innerHTML = '<p style="grid-column:1/-1;text-align:center;padding:24px;color:var(--grey-text)">Couldn\'t load this shop. Try again shortly.</p>';
    });

  fetch('/api/trpc/ratings.getForUser?input=' + encodeURIComponent(JSON.stringify({ json: { userId: farmerId } })))
    .then(function(r){ return r.json(); })
    .then(function(data) {
      var d = data && data.result && data.result.data && data.result.data.json;
      if (!reviewsEl) return;
      var reviews = (d && d.reviews) || [];
      reviewsEl.innerHTML = reviews.length
        ? reviews.map(reviewCardHTML).join('')
        : '<p style="text-align:center;padding:20px;color:var(--grey-text)">No reviews yet — the first one shows up here once an order is delivered.</p>';
    })
    .catch(function() {
      if (reviewsEl) reviewsEl.innerHTML = '';
    });
}

function reviewCardHTML(r) {
  var stars = '★'.repeat(r.rating) + '☆'.repeat(5 - r.rating);
  var dateStr = r.createdAt ? new Date(r.createdAt).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  return '<div class="review-item">' +
    '<div class="review-item-top"><span class="review-item-stars">' + stars + '</span><span class="review-item-date">' + dateStr + '</span></div>' +
    '<div class="review-item-text">' + escChat(r.review) + '</div>' +
  '</div>';
}

/* ── CART (localStorage-backed) ── */
var cart = (function(){
  try { return JSON.parse(localStorage.getItem('sp_cart')||'[]'); } catch(e){ return []; }
})();
var activeCat = 'all', searchQ = '';

function saveCart() {
  try { localStorage.setItem('sp_cart', JSON.stringify(cart)); } catch(e){}
}

/* Green "verified seller" seal (Instagram/Twitter scalloped-badge style) —
   dropped into a .prod-check or .verified-badge-inline wrapper wherever a
   farmer has earned it via real completed sales (see
   VERIFIED_SELLER_ORDER_THRESHOLD server-side). The 16-point outline is a
   computed polygon (8 outer/8 inner vertices, alternating r=10.5/9.0 from
   center 12,12), not a hand-drawn curve — exact trig, not eyeballed. */
var VERIFIED_BADGE_SVG = '<svg viewBox="0 0 24 24"><polygon points="12,1.5 15.44,3.69 19.42,4.58 20.32,8.56 22.5,12 20.32,15.44 19.42,19.42 15.44,20.32 12,22.5 8.56,20.32 4.58,19.42 3.69,15.44 1.5,12 3.69,8.56 4.58,4.58 8.56,3.69" fill="url(#vbg)"/><path d="M5 13l5 5L19 7" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/* Zao's fallback avatar — a friendly sprout character (stem + two leaves
   growing into a simple smiling face), shown only if her real photo
   (/images/zao-avatar.jpg) ever fails to load — see ZAO_AVATAR_HTML
   below. Self-contained SVG, no external image asset. */
var ZAO_AVATAR_SVG = '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="url(#zaoAv)"/><path d="M20 30V18" stroke="#fff" stroke-width="2.2" stroke-linecap="round" fill="none"/><path d="M20 18c0-5-4-8-9-8 0 5 4 8 9 8z" fill="#fff"/><path d="M20 18c0-5 4-8 9-8 0 5-4 8-9 8z" fill="#fff" opacity=".82"/><circle cx="16.5" cy="27" r="1.4" fill="#0E6B3D"/><circle cx="23.5" cy="27" r="1.4" fill="#0E6B3D"/><path d="M17 30.2c1.2 1.1 4.8 1.1 6 0" stroke="#0E6B3D" stroke-width="1.4" stroke-linecap="round" fill="none"/></svg>';

var ZAO_AVATAR_HTML = '<img src="/images/zao-avatar.jpg" alt="Zao" onerror="this.outerHTML=ZAO_AVATAR_SVG;" />';

/* ── CARD HTML ── */
function cardHTML(p) {
  var inCart = cart.find(function(c){return c.id===p.id;});
  var specLine = typeof cardSpecsText === 'function' ? cardSpecsText(p.cat, p.sub, p.specs) : '';
  if (p.minOrder > 1) specLine += (specLine ? ' · ' : '') + 'Min. ' + p.minOrder;
  return '<div class="prod-card">' +
    '<div class="prod-img" onclick="openListingSheet(' + p.id + ')" style="cursor:pointer">' +
      '<span class="prod-emoji">' + p.emoji + '</span>' +
      (p.img ? '<img class="prod-photo" src="' + escChat(p.img) + '" alt="' + escChat(p.name) + '" loading="lazy" onerror="this.remove()">' : '') +
      (p.disc ? '<div class="prod-discount">' + p.disc + '</div>' : '') +
      (p.ok   ? '<div class="prod-check">' + VERIFIED_BADGE_SVG + '</div>' : '') +
      (p.hasPhoto ? '<div class="prod-photo-badge" title="Photo taken by the farmer"><svg class=ic aria-hidden=true><use href=#i-camera></use></svg> Real photo</div>' : '') +
      (p.fresh ? '<div class="prod-fresh-badge">' + (p.fresh === 'Today' ? '<svg class=ic aria-hidden=true><use href=#i-sprout></use></svg>' : '<svg class=ic aria-hidden=true><use href=#i-wheat></use></svg>') + ' ' + p.fresh + '</div>' : '') +
      '<button class="prod-fav' + (p.fav ? ' favorited' : '') + '" data-listing-id="' + p.id + '" onclick="event.stopPropagation();toggleFavoriteBtn(this)">' + (p.fav ? '♥' : '♡') + '</button>' +
    '</div>' +
    '<div class="prod-body">' +
      '<div class="prod-name" onclick="openListingSheet(' + p.id + ')" style="cursor:pointer">' + escChat(p.name) + (p.premium ? ' <span class="prod-premium-badge" title="Premium seller"><svg class=ic aria-hidden=true><use href=#i-star></use></svg></span>' : '') + '</div>' +
      (p.farmerId ? '<div class="prod-farmer" onclick="event.stopPropagation();showFarmerShop(' + p.farmerId + ')"><svg class=ic aria-hidden=true><use href=#i-user-round></use></svg> ' + escChat(p.farmer) + '</div>' : '') +
      (p.ok
        ? '<div class="seller-tag seller-ok" title="Checked by the Shamba Sokoni team"><svg class=ic aria-hidden=true><use href=#i-badge-check></use></svg> Verified seller</div>'
        : '<div class="seller-tag seller-new" title="Not yet checked by the Shamba Sokoni team — pay through the site, not directly">Not yet verified</div>') +
      (specLine ? '<div class="prod-specs">' + escChat(specLine) + '</div>' : '') +
      '<div class="prod-meta"><svg class=ic aria-hidden=true><use href=#i-map-pin></use></svg> ' + escChat(p.county) +
        ((typeof buyerOrigin === 'function' && buyerOrigin()) ? ' ' + nearTagHTML(nearInfo(p.county))
          : BUYER_LOCATION && (p.county||'').toLowerCase() === BUYER_LOCATION.toLowerCase() ? ' <span class="near-me-tag">Near you</span>' : '') +
        ' · ' + (p.rating ? '<span class="prod-rating">★ ' + Number(p.rating).toFixed(1) + '</span>' : '<span class="prod-rating prod-rating-new">New seller</span>') + '</div>' +
      '<div class="prod-price-row">' +
        '<div class="prod-price">KSh ' + p.price + '</div>' +
        '<div class="prod-unit">/' + p.unit + '</div>' +
        (p.old ? '<div class="prod-old">KSh ' + p.old + '</div>' : '') +
        '<button class="prod-report" title="Report this listing" aria-label="Report this listing" onclick="event.stopPropagation();openReportListing(' + p.id + ')"><svg class=ic aria-hidden=true><use href=#i-flag></use></svg></button>' +
      '</div>' +
      '<div class="prod-actions">' +
        '<button class="prod-add' + (inCart ? ' added' : '') + '" onclick="addToCart(event,' + p.id + ')">' +
          (inCart ? '✓ Added' : '<svg class=ic aria-hidden=true><use href=#i-shopping-cart></use></svg> Add') +
        '</button>' +
        '<button class="prod-wa" title="Chat with the farmer on WhatsApp" aria-label="Chat with the farmer on WhatsApp" data-crop-name="' + escChat(p.name) + '" data-farmer-phone="' + escChat(p.farmerPhone || '') + '" data-farmer-name="' + escChat(p.farmer) + '" onclick="event.stopPropagation();openWA(this.dataset.cropName,this.dataset.farmerPhone,this.dataset.farmerName)"><svg class=ic aria-hidden=true><use href=#i-message-circle></use></svg></button>' +
      '</div>' +
    '</div>' +
  '</div>';
}

function filtered() {
  return PRODUCTS.filter(function(p){
    if (typeof listingMatchesShop === 'function') return listingMatchesShop(p);
    return (activeCat==='all'||p.cat===activeCat) &&
           (!searchQ||p.name.toLowerCase().includes(searchQ.toLowerCase())||p.county.toLowerCase().includes(searchQ.toLowerCase()));
  });
}

function renderHomeGrid() {
  if (typeof renderHomeMarket === 'function') { renderHomeMarket(); return; }
  var el = document.getElementById('homeGrid'); if (!el) return;
  if (!productsLoaded) { el.innerHTML = loadingHTML(); return; }
  el.innerHTML = PRODUCTS.length ? PRODUCTS.slice(0,6).map(cardHTML).join('') :
    '<p style="grid-column:span 3;text-align:center;padding:24px;color:var(--grey-text)">No listings yet — be the first to sell!</p>';
}

function renderShopGrid() {
  var el = document.getElementById('shopGrid'); if (!el) return;
  if (!productsLoaded) {
    el.innerHTML = loadingHTML();
    var lc = document.getElementById('prodCount'); if (lc) lc.textContent = 'Loading…';
    return;
  }
  var f = filtered();
  el.innerHTML = f.length ? f.map(cardHTML).join('') :
    '<p style="grid-column:span 2;text-align:center;padding:24px;color:var(--grey-text)">No products found</p>';
  var c = document.getElementById('prodCount');
  if (c) c.textContent = f.length + ' product' + (f.length!==1?'s':'');
}

// Skeleton product cards, shaped like the real cards, while listings load.
function loadingHTML(n) {
  n = n || 6;
  var h = '<span class="sk-sr" role="status">Loading fresh produce…</span>';
  for (var i = 0; i < n; i++) {
    h += '<div class="prod-card sk-card" aria-hidden="true"><div class="prod-img sk"></div>' +
      '<div class="prod-body"><i class="sk sk-line w80"></i><i class="sk sk-line w50"></i><i class="sk sk-line w60"></i>' +
      '<div class="sk-row"><i class="sk sk-line w40"></i><i class="sk sk-pill"></i></div></div></div>';
  }
  return h;
}

// Small branded "loading" line for lists and panels (orders, farm, blog…).
function ssLoadingHTML(msg) {
  return '<div class="ss-inline-load" role="status"><span class="ss-inline-bar" aria-hidden="true"></span><span>' + escChat(msg || 'Loading…') + '</span></div>';
}

/* ── CART ACTIONS ── */
function addToCart(e, id) {
  e.stopPropagation();
  var p = PRODUCTS.find(function(x){return x.id===id;});
  var ex = cart.find(function(c){return c.id===id;});
  var min = Math.max(1, p.minOrder || 1);
  if (ex) ex.qty++; else cart.push({id:p.id,name:p.name,emoji:p.emoji,price:p.price,unit:p.unit,qty:min,min:min});
  saveCart(); updateCart(); renderHomeGrid(); renderShopGrid();
  showToast(p.name + ' added to cart', 'success');
}

function quickAdd(id) { addToCart({stopPropagation:function(){}}, id); }

// Real favorite toggle (was previously just a toast with nothing saved).
// Updates the button + in-memory PRODUCTS entry immediately for a snappy
// feel, then reverts if the server call fails. Favorites feed AI
// Recommendations and the Uliza Zao chat, not just a "saved" list.
function toggleFavoriteBtn(btn) {
  if (!CURRENT_USER) { askSignIn(); return; }
  var id = Number(btn.dataset.listingId);
  var p = PRODUCTS.find(function(x){return x.id===id;});
  var next = !(p && p.fav);
  if (p) p.fav = next;
  btn.classList.toggle('favorited', next);
  btn.textContent = next ? '♥' : '♡';
  fetch('/api/trpc/market.toggleFavorite', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { listingId: id } })
  })
  .then(function(r){ return r.json(); })
  .then(function(data) {
    if (data.error) throw new Error(trpcErrorMessage(data.error) || 'Could not update favorites');
    showToast(next ? 'Saved to favorites' : 'Removed from favorites', 'success');
  })
  .catch(function(err) {
    if (p) p.fav = !next;
    btn.classList.toggle('favorited', !next);
    btn.textContent = !next ? '♥' : '♡';
    showToast((err.message || 'Could not update favorites'), 'error');
  });
}

function changeQty(id, d) {
  var item = cart.find(function(c){return c.id===id;}); if (!item) return;
  item.qty += d;
  // Going below the seller's minimum order takes the item out of the cart.
  if (item.qty <= 0 || item.qty < (item.min || 1)) cart = cart.filter(function(c){return c.id!==id;});
  saveCart(); updateCart(); renderHomeGrid(); renderShopGrid();
}

function removeItem(id) {
  cart = cart.filter(function(c){return c.id!==id;});
  saveCart(); updateCart(); renderHomeGrid(); renderShopGrid();
}

function updateCart() {
  var count = cart.reduce(function(s,c){return s+c.qty;},0);
  var total = cart.reduce(function(s,c){return s+c.price*c.qty;},0);
  var badge = document.getElementById('cartBadge');
  var totEl = document.getElementById('cartTotal');
  if (badge) badge.textContent = count;
  if (totEl) totEl.textContent = 'KSh ' + total.toLocaleString();
  var body = document.getElementById('cartBody');
  if (!body) return;
  if (!cart.length) { body.innerHTML = '<div class="cart-empty"><span><svg class=ic aria-hidden=true><use href=#i-leaf></use></svg></span><p>Your cart is empty</p></div>'; return; }
  body.innerHTML = cart.map(function(c){
    return '<div class="cart-item">' +
      '<div class="cart-item-img">' + c.emoji + '</div>' +
      '<div class="cart-item-info">' +
        '<div class="cart-item-name">' + escChat(c.name) + '</div>' +
        '<div class="cart-item-price">KSh ' + (c.price*c.qty).toLocaleString() + '</div>' +
        (c.min > 1 ? '<div class="cart-item-min">Minimum order: ' + c.min + '</div>' : '') +
        '<div class="qty-row">' +
          '<button class="qty-btn" onclick="changeQty(' + c.id + ',-1)">−</button>' +
          '<span class="qty-val">' + c.qty + '</span>' +
          (c.unit ? '<span class="qty-unit">× ' + escChat(c.unit) + '</span>' : '') +
          '<button class="qty-btn" onclick="changeQty(' + c.id + ',1)">+</button>' +
          '<button class="cart-rm" onclick="removeItem(' + c.id + ')">Remove</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  }).join('');
}

/* ── FILTERS / SORT ── */
function setCat(cat, el) {
  activeCat = cat;
  document.querySelectorAll('.cat-card').forEach(function(c){c.classList.remove('active');});
  el.classList.add('active');
  renderShopGrid();
}

// filterProds() and handleSearch() now live in search.js (smart search).

// Logs what signed-in users search for so the AI (Uliza Zao chat + AI
// Recommendations) can factor recent interest into its answers — a guest
// browsing has no account to persist against, so this is a silent no-op
// for them rather than a login prompt (search shouldn't feel gated).
var _searchRecordTimer = null;
function recordSearchDebounced(q) {
  clearTimeout(_searchRecordTimer);
  _searchRecordTimer = setTimeout(function() { recordSearchNow(q); }, 800);
}
function recordSearchNow(q) {
  if (!CURRENT_USER) return;
  q = (q || '').trim();
  if (q.length < 2) return;
  fetch('/api/trpc/advisory.recordSearch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { query: q } })
  }).catch(function(){});
}

function sortProds(v) {
  if (v==='price-asc')  PRODUCTS.sort(function(a,b){return a.price-b.price;});
  if (v==='price-desc') PRODUCTS.sort(function(a,b){return b.price-a.price;});
  if (v==='rating')     PRODUCTS.sort(function(a,b){return b.rating-a.rating;});
  if (v==='default')    PRODUCTS.sort(function(a,b){return b.id-a.id;});
  renderShopGrid();
}

function shopCat(cat) { activeCat = cat; window.location.href = 'shop.html'; }

/* ── NAV / UI ── */
function toggleCart() {
  document.getElementById('cartOverlay').classList.toggle('open');
  document.getElementById('cartDrawer').classList.toggle('open');
}

// Signed-out visitor tried something that needs an account: open the
// sign-in sheet straight away (a toast alone left them stuck).
function askSignIn() {
  if (typeof enterApp === 'function') enterApp();
}

function checkout() {
  if (!cart.length) { showToast('Your cart is empty', 'info'); return; }
  if (!CURRENT_USER) {
    askSignIn();
    return;
  }
  toggleCart();
  openPaymentModal();
}

/* Turns the current cart into real `orders` records (one per line item) so
   a purchase actually shows up in My Orders / Farmer Next Door's flow —
   used by all three payment methods right before they charge the buyer. */
function createOrdersFromCart() {
  return fetch('/api/trpc/market.createOrders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { items: cart.map(function(c){ return { listingId: c.id, quantity: c.qty }; }) } })
  })
  .then(function(r){ return r.json(); })
  .then(function(data) {
    if (data.error) throw new Error(trpcErrorMessage(data.error) || 'Could not create your order');
    return data.result.data.json.orderIds;
  });
}

/* ── PAYMENT MODAL (choose method, then per-method detail) ── */
var PAY_TOTAL = 0;

function openPaymentModal() {
  PAY_TOTAL = cart.reduce(function(s,c){return s+c.price*c.qty;},0);
  var existing = document.getElementById('mpesaModal');
  if (existing) existing.remove();

  var modal = document.createElement('div');
  modal.id = 'mpesaModal';
  modal.innerHTML = [
    '<div class="mpesa-overlay" onclick="closeMpesa()"></div>',
    '<div class="mpesa-sheet">',
      '<button class="auth-close" onclick="closeMpesa()">✕</button>',
      '<h2 class="auth-title">Choose Payment Method</h2>',
      '<div class="mpesa-amount">KSh <strong>' + PAY_TOTAL.toLocaleString() + '</strong></div>',
      '<div class="mpesa-items">' + cart.map(function(c){ return '<span>' + c.emoji + ' ' + escChat(c.name) + ' ×' + c.qty + '</span>'; }).join('') + '</div>',
      '<div id="payMethods">',
        '<button class="pay-method-btn" onclick="selectPayMethod(\'mpesa\')"><img class="mpesa-icon" src="/images/mpesa-logo.png" alt="M-Pesa"><span>M-Pesa</span></button>',
        '<button class="pay-method-btn" onclick="selectPayMethod(\'paypal\')"><img class="pay-logo-icon" src="/images/paypal-logo.png" alt="PayPal"><span>PayPal</span></button>',
        '<button class="pay-method-btn" onclick="selectPayMethod(\'pesapal\')"><img class="pay-logo-icon pesapal" src="/images/pesapal-logo.png" alt="Pesapal"><span>Pesapal</span></button>',
      '</div>',
      '<div id="payDetail"></div>',
      '<div class="order-hold-line"><svg class=ic aria-hidden=true><use href=#i-shield-check></use></svg> Shamba Sokoni holds your payment and only pays the farmer after you confirm you received your order. <a href="/safety.html" target="_blank" rel="noopener" style="color:inherit">Learn more</a></div>',
    '</div>'
  ].join('');
  document.body.appendChild(modal);
  requestAnimationFrame(function(){ modal.classList.add('open'); });
}

function closeMpesa() {
  var m = document.getElementById('mpesaModal');
  if (m) m.remove();
}

function backToMethods() {
  var methods = document.getElementById('payMethods');
  var detail = document.getElementById('payDetail');
  if (methods) methods.style.display = '';
  if (detail) detail.innerHTML = '';
}

function selectPayMethod(method) {
  document.getElementById('payMethods').style.display = 'none';
  var detail = document.getElementById('payDetail');
  var knownPhone = (CURRENT_USER && CURRENT_USER.phone) ? CURRENT_USER.phone : '';
  if (method === 'mpesa') {
    detail.innerHTML = [
      '<div class="auth-field" style="margin-top:4px"><label>M-Pesa Phone Number</label>',
        '<input type="tel" id="mpesaPhone" placeholder="e.g. 0712 345 678" value="' + escChat(knownPhone) + '" />',
      '</div>',
      '<button class="auth-submit mpesa-pay-btn" onclick="initiateMpesa(' + PAY_TOTAL + ')"><svg class=ic aria-hidden=true><use href=#i-smartphone></use></svg> Send M-Pesa Request</button>',
      '<p class="pay-back-link" onclick="backToMethods()">↩ Choose a different method</p>',
      '<p style="text-align:center;font-size:11px;color:var(--grey-text);margin-top:10px">Powered by Safaricom Daraja · Secure · Instant</p>',
      '<div id="mpesaStatus" style="display:none"></div>',
    ].join('');
  } else if (method === 'paypal') {
    detail.innerHTML = [
      '<p class="auth-sub" style="margin-top:4px">You\'ll be redirected to PayPal to complete payment in USD.</p>',
      '<button class="auth-submit" id="paypalBtn" onclick="initiatePaypal()">Continue to PayPal →</button>',
      '<p class="pay-back-link" onclick="backToMethods()">↩ Choose a different method</p>',
    ].join('');
  } else if (method === 'pesapal') {
    detail.innerHTML = [
      '<div class="auth-field" style="margin-top:4px"><label>Phone Number</label><input type="tel" id="pesapalPhone" placeholder="e.g. 0712 345 678" value="' + escChat(knownPhone) + '" /></div>',
      '<div class="auth-field"><label>Email (optional)</label><input type="email" id="pesapalEmail" placeholder="you@example.com" /></div>',
      '<button class="auth-submit" id="pesapalBtn" onclick="initiatePesapal()">Continue to Pesapal →</button>',
      '<p class="pay-back-link" onclick="backToMethods()">↩ Choose a different method</p>',
      '<p style="text-align:center;font-size:11px;color:var(--grey-text);margin-top:10px">Accepts M-Pesa, Airtel Money &amp; cards</p>',
    ].join('');
  }
}

function initiatePaypal() {
  var btn = document.getElementById('paypalBtn');
  btn.textContent = 'Creating order…'; btn.disabled = true;
  createOrdersFromCart()
  .then(function(orderIds) {
    return fetch('/api/trpc/paypal.createOrder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ json: { amountKes: PAY_TOTAL, orderIds: orderIds } })
    });
  })
  .then(function(r){ return r.json(); })
  .then(function(data) {
    if (data.error) throw new Error(trpcErrorMessage(data.error) || 'Could not start PayPal checkout');
    window.location.href = data.result.data.json.approveUrl;
  })
  .catch(function(err) {
    btn.textContent = 'Continue to PayPal →'; btn.disabled = false;
    showToast((err.message || 'Could not start PayPal checkout'), 'error');
  });
}

function initiatePesapal() {
  var phone = (document.getElementById('pesapalPhone')||{}).value || '';
  var email = (document.getElementById('pesapalEmail')||{}).value || '';
  if (!phone.trim() && !email.trim()) { showToast('Please enter your phone number or email', 'warn'); return; }
  var btn = document.getElementById('pesapalBtn');
  btn.textContent = 'Creating order…'; btn.disabled = true;
  createOrdersFromCart()
  .then(function(orderIds) {
    return fetch('/api/trpc/pesapal.submitOrder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ json: { amount: PAY_TOTAL, orderIds: orderIds, phone: phone.trim() || undefined, email: email.trim() || undefined } })
    });
  })
  .then(function(r){ return r.json(); })
  .then(function(data) {
    if (data.error) throw new Error(trpcErrorMessage(data.error) || 'Could not start Pesapal checkout');
    window.location.href = data.result.data.json.redirectUrl;
  })
  .catch(function(err) {
    btn.textContent = 'Continue to Pesapal →'; btn.disabled = false;
    showToast((err.message || 'Could not start Pesapal checkout'), 'error');
  });
}

/* ── Handle redirect back from PayPal / Pesapal (full page redirect) ── */
function handlePaymentRedirect() {
  var params = new URLSearchParams(location.search);
  var pay = params.get('pay');
  if (!pay) return;
  var provider = params.get('provider') || 'payment';
  var label = provider === 'paypal' ? 'PayPal' : provider === 'pesapal' ? 'Pesapal' : provider;
  if (pay === 'success') {
    cart = []; saveCart(); updateCart(); renderHomeGrid(); renderShopGrid();
    showToast('Payment received via ' + label + '! Order confirmed.', 'success');
  } else if (pay === 'cancelled') {
    showToast(label + ' payment cancelled.', 'error');
  } else if (pay === 'pending') {
    showToast(label + ' payment is still processing — we\'ll confirm once it clears.', 'loading');
  } else if (pay === 'failed') {
    showToast(label + ' payment failed. Please try again.', 'error');
  } else {
    showToast('Something went wrong. Contact support if you were charged.', 'error');
  }
  history.replaceState(null, '', location.pathname + location.hash);
}

function initiateMpesa(amount) {
  var phone = (document.getElementById('mpesaPhone')||{}).value||'';
  if (!phone.trim()) { showToast('Please enter your M-Pesa phone number', 'warn'); return; }

  var btn = document.querySelector('.mpesa-pay-btn');
  btn.textContent = 'Sending request…';
  btn.disabled = true;

  var statusEl = document.getElementById('mpesaStatus');
  statusEl.style.display = 'block';
  statusEl.className = 'mpesa-status pending';
  statusEl.innerHTML = '<svg class=ic aria-hidden=true><use href=#i-smartphone></use></svg> <strong>Check your phone</strong><br>Enter your M-Pesa PIN when prompted.';

  // Create the real order records first, then request the STK push
  createOrdersFromCart()
  .then(function(orderIds) {
    return fetch('/api/trpc/mpesa.stkPush', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        json: {
          phone:       phone,
          amount:      amount,
          orderIds:    orderIds,
          accountRef:  'Shamba Sokoni',
          description: 'Farm Produce'
        }
      })
    });
  })
  .then(function(r){ return r.json(); })
  .then(function(data) {
    if (data.error) throw new Error(trpcErrorMessage(data.error) || 'STK Push failed');
    var result = data.result && data.result.data ? data.result.data : data.result;
    var checkoutId = result.checkoutRequestId;
    showToast('M-Pesa prompt sent! Check your phone.', 'info');
    pollMpesaStatus(checkoutId, 0);
  })
  .catch(function(err) {
    btn.textContent = 'Send M-Pesa Request';
    btn.disabled = false;
    statusEl.className = 'mpesa-status failed';
    statusEl.innerHTML = '<svg class=ic aria-hidden=true><use href=#i-circle-x></use></svg> <strong>Request failed:</strong> ' + (err.message || 'Please try again.');
    console.error('M-Pesa error:', err);
  });
}

function pollMpesaStatus(checkoutId, attempts) {
  if (attempts > 12) { // poll for max ~60 seconds
    var statusEl = document.getElementById('mpesaStatus');
    if (statusEl) {
      statusEl.className = 'mpesa-status failed';
      statusEl.innerHTML = '<svg class=ic aria-hidden=true><use href=#i-timer></use></svg> <strong>Timed out.</strong> Check your phone and try again.';
    }
    return;
  }
  setTimeout(function() {
    fetch('/api/trpc/mpesa.checkStatus?batch=1&input=' + encodeURIComponent(JSON.stringify({0:{json:{checkoutRequestId:checkoutId}}})))
    .then(function(r){ return r.json(); })
    .then(function(data) {
      var result = Array.isArray(data) ? data[0] : data;
      var status = result && result.result && result.result.data ? result.result.data.status : (result && result.result ? result.result.status : 'pending');
      var statusEl = document.getElementById('mpesaStatus');
      if (!statusEl) return;

      if (status === 'completed') {
        statusEl.className = 'mpesa-status completed';
        statusEl.innerHTML = '<svg class=ic aria-hidden=true><use href=#i-circle-check></use></svg> <strong>Payment confirmed!</strong><br>Your order has been placed. Thank you!';
        cart = []; saveCart(); updateCart(); renderHomeGrid(); renderShopGrid();
        showToast('Payment received! Order confirmed.', 'success');
        setTimeout(closeMpesa, 3000);
      } else if (status === 'failed') {
        statusEl.className = 'mpesa-status failed';
        statusEl.innerHTML = '<svg class=ic aria-hidden=true><use href=#i-circle-x></use></svg> <strong>Payment failed.</strong> Please try again.';
        var btn = document.querySelector('.mpesa-pay-btn');
        if (btn) { btn.textContent = 'Send M-Pesa Request'; btn.disabled = false; }
      } else if (status === 'cancelled') {
        statusEl.className = 'mpesa-status failed';
        statusEl.innerHTML = '<svg class=ic aria-hidden=true><use href=#i-ban></use></svg> <strong>Cancelled.</strong> You cancelled the M-Pesa prompt.';
        var btn = document.querySelector('.mpesa-pay-btn');
        if (btn) { btn.textContent = 'Send M-Pesa Request'; btn.disabled = false; }
      } else {
        pollMpesaStatus(checkoutId, attempts + 1);
      }
    })
    .catch(function(){ pollMpesaStatus(checkoutId, attempts + 1); });
  }, 5000);
}

/* ── SIGN-IN MODAL (phone + WhatsApp OTP — matches the identity model the
   WhatsApp bot and Sell form already use, no separate password to manage) ── */
var CURRENT_USER = null;
var _authPhone = '';
var _authChannel = 'sms';
var _resendTimer = null;
var _resendSecondsLeft = 0;
// Matches the server's OTP_RESEND_COOLDOWN_MS (auth-router.ts) — keep in sync.
var RESEND_COOLDOWN_SECONDS = 25;

/* Shared 3D-style icon markup for the auth buttons — kept as a constant so
   requestOtpCode()/verifyOtpCode() can restore the icon (not just plain
   text) when they reset button content after a request finishes. */
// tRPC errors come back wrapped by superjson as { json: { message } }, not
// { message } — read both so the server's real reason reaches the user.
function trpcErrorMessage(err) {
  if (!err) return '';
  return (err.json && err.json.message) || err.message || '';
}

// SMS (Africa's Talking) is always offered. WhatsApp is offered only when the
// server reports a real WhatsApp provider is connected (auth.otpChannels) —
// otherwise a WhatsApp "send" would never reach anyone.
var _waOtpAvailable = false;
var WA_BTN_HTML = '<svg class="auth-submit-icon" viewBox="0 0 24 24"><path d="M12 2a10 10 0 00-8.6 15.1L2 22l5-1.3A10 10 0 1012 2z" fill="rgba(255,255,255,.95)"/><path d="M8.6 7.5c.2-.4.4-.4.7-.4h.5c.2 0 .4 0 .6.5l.8 1.9c.1.2 0 .4-.1.6l-.5.6c-.1.1-.2.3 0 .5.5.9 1.6 2.1 3 2.7.2.1.4.1.5-.1l.7-.8c.2-.2.3-.2.6-.1l1.8.9c.3.1.4.2.4.4 0 .5-.2 1.3-1 1.7-.7.4-1.6.5-3.4-.3-2.3-1-3.9-3.4-4.1-3.6-.2-.3-1.1-1.4-1.1-2.7 0-1.2.6-1.8.9-2.1z" fill="#25D366"/></svg>Send Code via WhatsApp';
var SMS_BTN_HTML = '<svg class="auth-submit-icon" viewBox="0 0 24 24"><path d="M4 4h16a2 2 0 012 2v9a2 2 0 01-2 2H9l-5 4v-4H4a2 2 0 01-2-2V6a2 2 0 012-2z" fill="rgba(255,255,255,.95)"/></svg>Send Code via SMS';
var VERIFY_BTN_HTML = '<svg class="auth-submit-icon" viewBox="0 0 24 24"><path d="M12 2l7 3v6c0 5-3 8.5-7 11-4-2.5-7-6-7-11V5l7-3z" fill="rgba(255,255,255,.95)"/><path d="M8.5 12.5l2.3 2.3 4.7-5" stroke="#4A6B4D" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>Verify &amp; Continue';

function enterApp() {
  var existing = document.getElementById('authModal');
  if (existing) { existing.classList.add('open'); return; }

  var modal = document.createElement('div');
  modal.id = 'authModal';
  modal.innerHTML = [
    '<div class="auth-overlay" onclick="closeAuth()"></div>',
    '<div class="auth-sheet">',
      '<button class="auth-close" onclick="closeAuth()">✕</button>',
      '<div class="auth-logo"><svg viewBox="0 0 24 24">' +
        '<path d="M12 21v-8" stroke="rgba(255,255,255,.95)" stroke-width="2.2" stroke-linecap="round" fill="none"/>' +
        '<path d="M12 13c0-4.5-3.5-7-8-7 0 4.5 3.5 7 8 7z" fill="rgba(255,255,255,.95)"/>' +
        '<path d="M12 13c0-4.5 3.5-7 8-7 0 4.5-3.5 7-8 7z" fill="rgba(255,255,255,.75)"/>' +
      '</svg></div>',
      '<h2 class="auth-title">Welcome to Shamba Sokoni</h2>',
      '<p class="auth-sub" id="authSub">Sign in with your Google account to continue</p>',
      '<div class="auth-lang"><span class="auth-lang-label notranslate">Choose your language · Chagua lugha</span>' + langPickerHTML() + '</div>',
      /* Google is the only way to sign in. */
      '<div id="auth-step-phone">',
        '<p class="auth-sub" id="authLoadingNote">Loading sign-in…</p>',
        '<div id="authUnavailable" class="auth-note" style="display:none">',
          'Google sign-in couldn\'t load. Check your internet connection, or turn off any ad or tracker blocker for this site, then ',
          '<span class="auth-resend-link" onclick="retryGoogleSignIn()">try again</span>.',
        '</div>',
        '<div id="authGoogleWrap" style="display:none">',
          '<div id="authGoogleBtn" class="auth-google-btn"></div>',
          '<p class="auth-note">After signing in you can add your WhatsApp number so buyers can reach you.</p>',
        '</div>',
      '</div>',
    '</div>'
  ].join('');
  document.body.appendChild(modal);
  requestAnimationFrame(function(){ modal.classList.add('open'); });
  loadOtpChannels();
}

// Asks the server whether WhatsApp codes can actually be delivered, and
// reveals the WhatsApp button only if so.
function loadOtpChannels() {
  fetch('/api/trpc/auth.otpChannels')
    .then(function(r){ return r.json(); })
    .then(function(data) {
      var c = data && data.result && data.result.data && data.result.data.json;
      _waOtpAvailable = !!(c && c.whatsapp);
      var waBtn = document.getElementById('authWaBtn');
      if (waBtn) waBtn.style.display = _waOtpAvailable ? '' : 'none';
      renderResendRow();
      if (c && c.googleClientId) initGoogleSignIn(c.googleClientId);
      else showPhoneSignIn();
    })
    .catch(showPhoneSignIn);
}

// Google sign-in is the main way in. The phone + code form is only shown
// when Google isn't configured or its button can't load (e.g. blocked by
// the browser), so nobody is ever left without a way to sign in.
function showPhoneSignIn() {
  // Phone/SMS sign-in has been removed; if Google can't load, say so plainly.
  var note = document.getElementById('authLoadingNote');
  var msg = document.getElementById('authUnavailable');
  if (note) note.style.display = 'none';
  if (msg) msg.style.display = '';
}
function retryGoogleSignIn() {
  var note = document.getElementById('authLoadingNote');
  var msg = document.getElementById('authUnavailable');
  if (msg) msg.style.display = 'none';
  if (note) note.style.display = '';
  _googleScriptPromise = null;
  loadOtpChannels();
}

/* ── Sign in with Google ─────────────────────────────────────
   Loads Google Identity Services only when the server has a client ID
   configured, renders Google's own button, and posts the ID token it
   returns to auth.googleSignIn, which verifies it and sets the session. */
var _googleScriptPromise = null;
function loadGoogleScript() {
  if (window.google && google.accounts && google.accounts.id) return Promise.resolve();
  if (_googleScriptPromise) return _googleScriptPromise;
  _googleScriptPromise = new Promise(function(resolve, reject) {
    var s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true; s.defer = true;
    s.onload = function() { resolve(); };
    s.onerror = function() { _googleScriptPromise = null; reject(new Error('Could not load Google sign-in')); };
    document.head.appendChild(s);
  });
  return _googleScriptPromise;
}

function initGoogleSignIn(clientId) {
  loadGoogleScript().then(function() {
    var wrap = document.getElementById('authGoogleWrap');
    var target = document.getElementById('authGoogleBtn');
    if (!wrap || !target) return;
    google.accounts.id.initialize({ client_id: clientId, callback: handleGoogleCredential, ux_mode: 'popup' });
    wrap.style.display = '';
    var note = document.getElementById('authLoadingNote');
    if (note) note.style.display = 'none';
    var sub = document.getElementById('authSub');
    if (sub) sub.textContent = 'Sign in with your Google account to continue';
    target.innerHTML = '';
    var dark = document.documentElement.getAttribute('data-theme') === 'dark';
    google.accounts.id.renderButton(target, {
      type: 'standard', theme: dark ? 'filled_black' : 'outline', size: 'large',
      shape: 'pill', text: 'continue_with', logo_alignment: 'center',
      width: Math.min(400, Math.max(200, target.offsetWidth || 320)),
    });
  }).catch(showPhoneSignIn);
}

function handleGoogleCredential(response) {
  if (!response || !response.credential) { showToast('Google sign-in was cancelled', 'error'); return; }
  showToast('Signing you in…', 'loading');
  fetch('/api/trpc/auth.googleSignIn', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { credential: response.credential } })
  })
  .then(function(r){ return r.json(); })
  .then(function(data) {
    if (data.error) throw new Error(trpcErrorMessage(data.error) || 'Google sign-in failed');
    closeAuth();
    var res = (data.result && data.result.data && data.result.data.json) || {};
    checkAuthState().then(function() {
      // A new account first picks Farmer / Buyer / Business (business.js).
      if (res.needsAccountType && typeof openAccountTypePicker === 'function') { openAccountTypePicker(); return; }
      if (res.joinedBusinesses) showToast('You\'ve joined a business on Shamba Sokoni. Open it from My Account.', 'success');
      afterSignInPrompts();
    });
  })
  .catch(function(err) { showToast((err.message || 'Google sign-in failed'), 'error'); });
}

// After sign-in: ask for a WhatsApp number if missing, then (once per
// account) whether we may use their location to fill in their county.
function afterSignInPrompts() {
  if (CURRENT_USER && !CURRENT_USER.phone) openWhatsappPrompt();
  else if (!maybeAskLocation()) showToast('Welcome to Shamba Sokoni!', 'success');
}

function closeAuth() {
  var m = document.getElementById('authModal');
  if (m) m.classList.remove('open');
  stopResendCountdown();
}

function backToPhoneStep() {
  document.getElementById('auth-step-code').style.display = 'none';
  document.getElementById('auth-step-phone').style.display = '';
  stopResendCountdown();
}

function stopResendCountdown() {
  if (_resendTimer) { clearInterval(_resendTimer); _resendTimer = null; }
}

function startResendCountdown() {
  stopResendCountdown();
  _resendSecondsLeft = RESEND_COOLDOWN_SECONDS;
  renderResendRow();
  _resendTimer = setInterval(function() {
    _resendSecondsLeft--;
    if (_resendSecondsLeft <= 0) { stopResendCountdown(); }
    renderResendRow();
  }, 1000);
}

function renderResendRow() {
  var row = document.getElementById('authResendRow');
  if (!row) return;
  if (_resendSecondsLeft > 0) { row.innerHTML = 'Resend code in ' + _resendSecondsLeft + 's'; return; }
  var html = '<span class="auth-resend-link" onclick="resendOtpCode()">↻ Resend Code</span>';
  // Didn't arrive? Offer the other channel — mainly for SMS that a network
  // (e.g. Safaricom) accepts but never delivers.
  if (_waOtpAvailable) {
    html += _authChannel === 'whatsapp'
      ? '<div class="auth-switch">Didn\'t get it? <span class="auth-resend-link" onclick="requestOtpCode(\'sms\')">Send by SMS instead</span></div>'
      : '<div class="auth-switch">Didn\'t get the SMS? <span class="auth-resend-link" onclick="requestOtpCode(\'whatsapp\')">Send via WhatsApp instead</span></div>';
  }
  row.innerHTML = html;
}

function resendOtpCode() {
  if (_resendSecondsLeft > 0) return;
  var row = document.getElementById('authResendRow');
  if (row) row.innerHTML = 'Sending…';
  requestOtpCode(_authChannel);
}

function requestOtpCode(channel) {
  channel = channel === 'whatsapp' ? 'whatsapp' : 'sms';
  var phone = (document.getElementById('authPhone')||{}).value || '';
  if (!phone.trim()) { showToast('Please enter your phone number', 'warn'); return; }
  var smsBtn = document.getElementById('authSendBtn');
  var waBtn = document.getElementById('authWaBtn');
  var btn = channel === 'whatsapp' && waBtn ? waBtn : smsBtn;
  function resetButtons() {
    smsBtn.innerHTML = SMS_BTN_HTML; smsBtn.disabled = false;
    if (waBtn) { waBtn.innerHTML = WA_BTN_HTML; waBtn.disabled = false; }
  }
  btn.textContent = channel === 'whatsapp' ? 'Sending…' : 'Sending SMS…';
  smsBtn.disabled = true; if (waBtn) waBtn.disabled = true;
  var row = document.getElementById('authResendRow');
  if (row && document.getElementById('auth-step-code').style.display !== 'none') row.innerHTML = 'Sending…';
  fetch('/api/trpc/auth.requestOtp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { phone: phone, channel: channel } })
  })
  .then(function(r){ return r.json(); })
  .then(function(data) {
    resetButtons();
    if (data.error) throw new Error(trpcErrorMessage(data.error) || 'Could not send code');
    var res = (data.result && data.result.data && data.result.data.json) || {};
    var used = res.channel === 'whatsapp' ? 'whatsapp' : 'sms';
    _authPhone = phone;
    _authChannel = used;
    document.getElementById('auth-step-phone').style.display = 'none';
    document.getElementById('auth-step-code').style.display = '';
    document.getElementById('authCodeSentTo').textContent = 'Code sent to ' + phone + (used === 'whatsapp' ? ' via WhatsApp' : ' via SMS');
    if (res.fellBack) showToast(used === 'whatsapp' ? 'SMS failed, so we sent your code on WhatsApp' : 'WhatsApp failed, so we sent your code by SMS', 'info');
    else showToast(used === 'whatsapp' ? 'Check WhatsApp for your code' : 'Check your SMS inbox for your code', 'info');
    startResendCountdown();
  })
  .catch(function(err) {
    resetButtons();
    renderResendRow(); // undo the "Sending…" state a resend attempt shows, so retry is possible
    showToast((err.message || 'Could not send code'), 'error');
  });
}

function verifyOtpCode() {
  var code = (document.getElementById('authCode')||{}).value || '';
  var name = (document.getElementById('authName')||{}).value || '';
  if (!code.trim()) { showToast('Please enter the code', 'warn'); return; }
  var btn = document.getElementById('authVerifyBtn');
  btn.textContent = 'Verifying…'; btn.disabled = true;
  fetch('/api/trpc/auth.verifyOtp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { phone: _authPhone, code: code, name: name || undefined } })
  })
  .then(function(r){ return r.json(); })
  .then(function(data) {
    btn.innerHTML = VERIFY_BTN_HTML; btn.disabled = false;
    if (data.error) throw new Error(trpcErrorMessage(data.error) || 'Invalid code');
    closeAuth();
    checkAuthState();
    showToast('Welcome to Shamba Sokoni!', 'success');
  })
  .catch(function(err) {
    btn.innerHTML = VERIFY_BTN_HTML; btn.disabled = false;
    showToast((err.message || 'Invalid code'), 'error');
  });
}

// Re-renders whichever auth-gated page is currently open, so a sign-in or
// sign-out is reflected immediately without needing a manual page reload.
function refreshActivePageForAuth() {
  renderAuthState();
  if (typeof syncPushSubscription === 'function') syncPushSubscription(); // link this phone's notifications to whoever is signed in
  var chatPage = document.getElementById('page-chat');
  if (chatPage && chatPage.classList.contains('active') && typeof loadChatMessages === 'function') loadChatMessages();
  var ordersPage = document.getElementById('page-orders');
  if (ordersPage && ordersPage.classList.contains('active') && typeof renderOrdersPage === 'function') renderOrdersPage();
  var farmPage = document.getElementById('page-farm');
  if (farmPage && farmPage.classList.contains('active') && typeof renderFarmPage === 'function') renderFarmPage();
  var accountPage = document.getElementById('page-account');
  if (accountPage && accountPage.classList.contains('active') && typeof renderAccountPage === 'function') renderAccountPage();
  var scanPage = document.getElementById('page-scan');
  if (scanPage && scanPage.classList.contains('active') && typeof pcOnShow === 'function') pcOnShow();
  var bizPage = document.getElementById('page-business');
  if (bizPage && bizPage.classList.contains('active') && typeof renderBusinessPage === 'function') { BIZ.data = null; renderBusinessPage(); }
  var farmersPage = document.getElementById('page-farmers');
  if (farmersPage && farmersPage.classList.contains('active') && typeof initFarmerFeed === 'function') initFarmerFeed();
}

/* ── SITE LANGUAGE ───────────────────────────────────────────────────────
   The site is written in English. A user can choose Kiswahili when signing
   in (or on My Account / in the footer); the page is then translated with
   Google's website translator. The choice is kept on this device and on
   the account (auth.setLanguage), and Zao replies in the same language. */
var SITE_LANG = (function() { try { return localStorage.getItem('siteLang') === 'sw' ? 'sw' : 'en'; } catch (e) { return 'en'; } })();

function langPickerHTML() {
  var b = function(l, t) { return '<button type="button" class="lang-opt notranslate' + (SITE_LANG === l ? ' active' : '') + '" data-lang="' + l + '" onclick="setSiteLang(\'' + l + '\')">' + t + '</button>'; };
  return '<div class="lang-pick notranslate" role="group" aria-label="Language">' + b('en', 'English') + b('sw', 'Kiswahili') + '</div>';
}
function syncLangButtons() {
  document.querySelectorAll('.lang-opt').forEach(function(b) {
    var on = b.getAttribute('data-lang') === SITE_LANG;
    b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function setSiteLang(lang, fromAccount) {
  lang = lang === 'sw' ? 'sw' : 'en';
  var changed = lang !== SITE_LANG;
  SITE_LANG = lang;
  try { localStorage.setItem('siteLang', lang); localStorage.setItem('chatLang', lang); } catch (e) {}
  if (typeof setChatLang === 'function') setChatLang(lang);
  syncLangButtons();
  if (!fromAccount && CURRENT_USER) {
    CURRENT_USER.preferredLang = lang;
    fetch('/api/trpc/auth.setLanguage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ json: { lang: lang } }) }).catch(function() {});
  }
  applySiteLang(changed);
}

function googTransCookie(val) {
  var host = location.hostname;
  var parts = ['', host, '.' + host.split('.').slice(-2).join('.')];
  parts.forEach(function(d) {
    var dom = d ? ';domain=' + d : '';
    document.cookie = val
      ? 'googtrans=' + val + ';path=/' + dom
      : 'googtrans=;path=/;expires=Thu, 01 Jan 1970 00:00:00 GMT' + dom;
  });
}

var _gtPromise = null;
function loadGoogleTranslate() {
  if (window.google && google.translate && google.translate.TranslateElement) return Promise.resolve();
  if (_gtPromise) return _gtPromise;
  _gtPromise = new Promise(function(resolve, reject) {
    if (!document.getElementById('google_translate_element')) {
      var host = document.createElement('div');
      host.id = 'google_translate_element'; host.style.display = 'none';
      document.body.appendChild(host);
    }
    window.googleTranslateElementInit = function() {
      new google.translate.TranslateElement({ pageLanguage: 'en', includedLanguages: 'en,sw', autoDisplay: false }, 'google_translate_element');
      resolve();
    };
    var sc = document.createElement('script');
    sc.src = 'https://translate.google.com/translate_a/element.js?cb=googleTranslateElementInit';
    sc.async = true;
    sc.onerror = function() { _gtPromise = null; reject(new Error('translator unavailable')); };
    document.head.appendChild(sc);
  });
  return _gtPromise;
}

function applySiteLang(changed) {
  if (SITE_LANG === 'sw') {
    googTransCookie('/en/sw');
    loadGoogleTranslate().then(function() {
      // Pick Kiswahili in Google's (hidden) language box; retry while it loads.
      var tries = 0;
      (function pick() {
        var sel = document.querySelector('select.goog-te-combo');
        if (sel && sel.options.length > 1) {
          if (sel.value !== 'sw') { sel.value = 'sw'; sel.dispatchEvent(new Event('change')); }
        } else if (tries++ < 40) setTimeout(pick, 150);
      })();
    }).catch(function() {
      if (changed && typeof showToast === 'function') showToast('The translator could not load. Check your connection and try again.', 'error');
    });
  } else {
    var wasTranslated = /(^|;\s*)googtrans=\/en\/sw/.test(document.cookie) || document.documentElement.classList.contains('translated-ltr');
    googTransCookie('');
    // Google's translator can't be switched off in place: reload in English.
    if (wasTranslated && changed) location.reload();
  }
}
syncLangButtons();
if (SITE_LANG === 'sw') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function() { applySiteLang(false); });
  else applySiteLang(false);
}

function checkAuthState() {
  return fetch('/api/trpc/auth.me')
    .then(function(r){ return r.json(); })
    .then(function(d) {
      CURRENT_USER = (d && d.result && d.result.data && d.result.data.json) || null;
      // Keep the device and the account on the same language: the account
      // wins once it has one; a choice made while signing up is saved to it.
      if (CURRENT_USER) {
        var chosen = null; try { chosen = localStorage.getItem('siteLang'); } catch (e) {}
        if (CURRENT_USER.preferredLang && CURRENT_USER.preferredLang !== SITE_LANG) setSiteLang(CURRENT_USER.preferredLang, true);
        else if (!CURRENT_USER.preferredLang && chosen) setSiteLang(SITE_LANG);
      }
      refreshActivePageForAuth();
      prefillSellForm();
    })
    .catch(function() { CURRENT_USER = null; renderAuthState(); });
}

function renderAuthState() {
  var btn = document.getElementById('signInBtn');
  if (!btn) return;
  if (CURRENT_USER) {
    // Signed in: a round avatar (photo, or the first letter of the name)
    // instead of a wide name button, so the header always fits on phones.
    var who = '' + (CURRENT_USER.name || CURRENT_USER.phone || CURRENT_USER.email || 'Account');
    var initial = escChat((who.trim().charAt(0) || '?').toUpperCase());
    btn.classList.add('is-avatar');
    btn.innerHTML = '<span class="hdr-av-letter" aria-hidden="true">' + initial + '</span>' +
      (CURRENT_USER.avatar ? '<img class="hdr-av" src="' + escChat(CURRENT_USER.avatar) + '" alt="" referrerpolicy="no-referrer" onerror="this.remove()">' : '');
    btn.title = who + ' · My Account';
    btn.setAttribute('aria-label', 'My Account (' + who + ')');
    btn.onclick = function() { showPage('account'); };
  } else {
    btn.classList.remove('is-avatar');
    btn.removeAttribute('title');
    btn.removeAttribute('aria-label');
    btn.textContent = 'Sign In';
    btn.onclick = enterApp;
  }
}

function doLogout() {
  fetch('/api/trpc/auth.logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    .then(function(){ CURRENT_USER = null; refreshActivePageForAuth(); showToast('Signed out', 'info'); })
    .catch(function(){ showToast('Could not sign out, try again', 'error'); });
}

/* ── AI FARM ASSISTANT CHAT ── */
// Zao chat lives in /zao.js.

/* ── MY ORDERS (watch the flow of a sale from pending → delivered) ── */
var ORDER_STEPS = ['pending', 'confirmed', 'in_transit', 'delivered'];
var ORDER_STEP_LABELS = { pending: 'Pending', confirmed: 'Confirmed', in_transit: 'In Transit', delivered: 'Delivered' };
var ORDER_NEXT_STATUS = { pending: 'confirmed', confirmed: 'in_transit', in_transit: 'delivered' };
var ORDER_NEXT_LABEL  = { pending: '✓ Confirm Order', confirmed: '<svg class=ic aria-hidden=true><use href=#i-truck></use></svg> Mark In Transit', in_transit: '<svg class=ic aria-hidden=true><use href=#i-package></use></svg> Mark Delivered' };

function orderStepperHTML(status) {
  if (status === 'cancelled') return '<div class="order-cancelled-tag">✕ Order Cancelled</div>';
  var idx = ORDER_STEPS.indexOf(status);
  var html = '<div class="order-stepper">';
  ORDER_STEPS.forEach(function(s, i) {
    if (i > 0) html += '<span class="order-step-line' + (i <= idx ? ' filled' : '') + '"></span>';
    var cls = i < idx ? 'done' : (i === idx ? 'current' : '');
    html += '<div class="order-step ' + cls + '"><span class="order-step-dot">' + (i < idx ? '✓' : '') + '</span><span class="order-step-label">' + ORDER_STEP_LABELS[s] + '</span></div>';
  });
  return html + '</div>';
}

function orderCardHTML(o) {
  var meta = cropMeta(o.cropName);
  var dateStr = o.createdAt ? new Date(o.createdAt).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  var counterpartyLabel = o.role === 'farmer' ? 'Buyer' : 'Farmer';
  var roleTag = o.role === 'farmer'
    ? '<span class="order-role-tag seller">' + (o.forBusiness ? escChat(o.businessName || 'Business') + ' sale' : 'You\'re selling') + '</span>'
    : '<span class="order-role-tag buyer">You\'re buying</span>';
  if (o.role !== 'farmer' && o.businessName) counterpartyLabel = 'Seller';
  var actionBtn = (o.role === 'farmer' && ORDER_NEXT_STATUS[o.status])
    ? '<button class="order-action-btn" onclick="advanceOrderStatus(' + o.id + ',\'' + ORDER_NEXT_STATUS[o.status] + '\')">' + ORDER_NEXT_LABEL[o.status] + '</button>'
    : '';
  // A real review, tied to this specific delivered order — replaces the
  // fabricated "Verified Purchase" testimonials that used to sit on the
  // homepage with something that's actually backed by a transaction.
  var rateBtn = o.status === 'delivered'
    ? (o.hasReviewed
        ? '<span class="order-reviewed-tag">✓ Reviewed</span>'
        : '<button class="order-rate-btn" data-order-id="' + o.id + '" data-reviewee-id="' + o.counterpartyId + '" data-reviewee-name="' + escChat(o.counterpartyName) + '" onclick="openRatingModal(this)"><svg class=ic aria-hidden=true><use href=#i-star></use></svg> Rate ' + (o.role === 'farmer' ? 'Buyer' : 'Farmer') + '</button>')
    : '';
  // Payment hold: buyers pay Shamba Sokoni; the farmer is paid once the
  // buyer confirms delivery (or 24 hours after delivery with no complaint).
  var holdLine = '', buyerBtns = '';
  if (o.paid) {
    var ps = o.payoutState;
    if (o.role === 'buyer') {
      holdLine = ps === 'refunded' ? 'Refunded to you.'
        : ps === 'paid_out' ? 'Complete. The farmer has been paid.'
        : ps === 'paused' ? 'We\'re looking into the problem you reported. The farmer won\'t be paid until it\'s sorted.'
        : o.buyerConfirmed ? 'Thanks for confirming. We\'ll now pay the farmer.'
        : 'Your payment is held safely by Shamba Sokoni. The farmer is paid after you confirm you received your order.';
      if (!o.buyerConfirmed && ps !== 'paid_out' && ps !== 'refunded' && o.status !== 'pending' && o.status !== 'cancelled') {
        buyerBtns += '<button class="order-action-btn" onclick="confirmOrderReceived(' + o.id + ')"><svg class=ic aria-hidden=true><use href=#i-circle-check></use></svg> I received it</button>';
      }
      if (!o.hasOpenProblem && ps !== 'paid_out' && ps !== 'refunded') {
        buyerBtns += '<button class="order-problem-btn" onclick="reportOrderProblem(' + o.id + ')"><svg class=ic aria-hidden=true><use href=#i-flag></use></svg> Report a problem</button>';
      }
    } else {
      holdLine = ps === 'refunded' ? 'This order was refunded to the buyer.'
        : ps === 'paid_out' ? 'Paid to you' + (o.payoutRef ? ' (ref ' + escChat(o.payoutRef) + ')' : '') + '.'
        : ps === 'paused' ? 'The buyer reported a problem. Our team will contact you; payment is on hold until it\'s sorted.'
        : ps === 'due' ? 'Delivery confirmed. Shamba Sokoni will send your payment to your M-Pesa shortly.'
        : 'The buyer has paid. Shamba Sokoni holds the money and pays you once the buyer confirms delivery.';
    }
  }
  return '<div class="order-card">' +
    '<div class="order-card-top">' +
      '<div class="order-crop"><span class="order-crop-emoji">' + meta.emoji + '</span>' +
        '<div><div class="order-crop-name">' + escChat(listingDisplayName(o.cropName, o.variety)) + ' · ' + (o.packSize > 1 ? o.quantity + ' × ' + escChat(priceUnitLabel(o.quantityUnit, o.packSize)) : o.quantity + ' ' + escChat(unitName(o.quantityUnit, o.quantity))) + '</div>' +
        '<div class="order-crop-sub">' + counterpartyLabel + ': ' + escChat(o.counterpartyName) + ' · ' + dateStr + '</div></div>' +
      '</div>' +
      roleTag +
    '</div>' +
    orderStepperHTML(o.status) +
    '<div class="order-card-bottom">' +
      '<div class="order-total">KSh ' + o.totalAmount.toLocaleString() + '</div>' +
      actionBtn +
    '</div>' +
    (holdLine ? '<div class="order-hold-line"><svg class=ic aria-hidden=true><use href=#i-shield-check></use></svg> ' + holdLine + '</div>' : '') +
    (buyerBtns ? '<div class="order-buyer-btns">' + buyerBtns + '</div>' : '') +
    '<div class="order-rate-row">' + rateBtn +
      (o.status !== 'cancelled' ? '<button class="order-receipt-btn" onclick="openReceipt(' + o.id + ')"><svg class=ic aria-hidden=true><use href=#i-receipt></use></svg> ' + (o.paid ? 'Receipt' : 'Invoice') + '</button>' : '') +
    '</div>' +
  '</div>';
}

function confirmOrderReceived(orderId) {
  if (!confirm('Confirm you received this order in good condition? The farmer will then be paid.')) return;
  fetch('/api/trpc/market.confirmReceived', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { orderId: orderId } })
  })
  .then(function(r){ return r.json(); })
  .then(function(d){
    if (d.error) throw new Error(trpcErrorMessage(d.error) || 'Could not confirm');
    showToast('Thanks! The farmer will now be paid', 'success');
    renderOrdersPage();
  })
  .catch(function(err){ showToast(err.message || 'Could not confirm', 'error'); });
}

function reportOrderProblem(orderId) {
  var details = prompt('What went wrong with this order? (e.g. not delivered, spoiled, wrong quantity)\n\nThe farmer won\'t be paid until our team has looked into it.');
  if (details === null) return;
  details = details.trim();
  if (details.length < 5) { showToast('Please describe the problem', 'warn'); return; }
  fetch('/api/trpc/market.reportOrderProblem', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { orderId: orderId, details: details } })
  })
  .then(function(r){ return r.json(); })
  .then(function(d){
    if (d.error) throw new Error(trpcErrorMessage(d.error) || 'Could not send your report');
    showToast('Reported. Our team will contact you', 'success');
    renderOrdersPage();
  })
  .catch(function(err){ showToast(err.message || 'Could not send your report', 'error'); });
}

function showOrdersGate() {
  var gate = document.getElementById('ordersSignInGate'), wrap = document.getElementById('ordersWrap');
  if (gate) gate.style.display = '';
  if (wrap) wrap.style.display = 'none';
}

function showOrdersUI() {
  var gate = document.getElementById('ordersSignInGate'), wrap = document.getElementById('ordersWrap');
  if (gate) gate.style.display = 'none';
  if (wrap) wrap.style.display = '';
}

function renderOrdersPage() {
  if (!CURRENT_USER) { showOrdersGate(); return; }
  showOrdersUI();
  var list = document.getElementById('ordersList');
  var empty = document.getElementById('ordersEmpty');
  if (!list) return;
  list.innerHTML = ssLoadingHTML('Loading your orders…');
  if (empty) empty.style.display = 'none';
  fetch('/api/trpc/market.myOrders')
    .then(function(r){ return r.json(); })
    .then(function(data) {
      if (data.error) { showOrdersGate(); return; }
      var rows = (data.result && data.result.data && data.result.data.json) || [];
      if (!rows.length) {
        list.innerHTML = '';
        if (empty) empty.style.display = '';
        return;
      }
      list.innerHTML = rows.map(orderCardHTML).join('');
    })
    .catch(function() {
      list.innerHTML = '<p style="text-align:center;padding:24px;color:var(--grey-text)">Couldn\'t load your orders. Try again shortly.</p>';
    });
}

function advanceOrderStatus(orderId, newStatus) {
  fetch('/api/trpc/market.updateOrderStatus', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { orderId: orderId, status: newStatus } })
  })
  .then(function(r){ return r.json(); })
  .then(function(data) {
    if (data.error) throw new Error(trpcErrorMessage(data.error) || 'Could not update order');
    showToast('Order updated', 'success');
    renderOrdersPage();
  })
  .catch(function(err) {
    showToast((err.message || 'Could not update order'), 'error');
  });
}

/* ── MY FARM (planting log + day-by-day task guidance) ── */
var FARM_ACTIVITY_ICONS = { fertilizer: '<svg class=ic aria-hidden=true><use href=#i-flask-conical></use></svg>', pesticide: '<svg class=ic aria-hidden=true><use href=#i-bug></use></svg>', fungicide: '<svg class=ic aria-hidden=true><use href=#i-shield></use></svg>', herbicide: '<svg class=ic aria-hidden=true><use href=#i-leaf></use></svg>', irrigation: '<svg class=ic aria-hidden=true><use href=#i-droplets></use></svg>', pruning: '<svg class=ic aria-hidden=true><use href=#i-scissors></use></svg>', harvest: '<svg class=ic aria-hidden=true><use href=#i-wheat></use></svg>' };

function farmTaskLineHTML(t, muted) {
  var icon = FARM_ACTIVITY_ICONS[t.activityType] || '<svg class=ic aria-hidden=true><use href=#i-pin></use></svg>';
  var extra = t.productName ? ' — ' + t.productName : '';
  var sub = muted ? ('In ' + t.daysUntil + ' day' + (t.daysUntil === 1 ? '' : 's')) : (t.dosage || '');
  var amountLine = t.amount
    ? '<div class="farm-task-amount"><svg class=ic aria-hidden=true><use href=#i-shopping-cart></use></svg> Buy ' + t.amount.totalKg + ' kg' + (t.amount.bags ? ' (≈' + t.amount.bags + ' × 50kg bags)' : '') + ' for your plot</div>'
    : '';
  return '<div class="farm-task-line' + (muted ? ' muted' : '') + '"><span class="farm-task-icon">' + icon + '</span>' +
    '<div><div class="farm-task-main">' + t.instructions + extra + '</div>' +
    (sub ? '<div class="farm-task-sub">' + sub + '</div>' : '') +
    amountLine +
    '</div></div>';
}

function plantingCardHTML(p) {
  var meta = cropMeta(p.cropName);
  var dateStr = p.plantingDate ? new Date(p.plantingDate).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  var sizeText = p.farmSizeAcres ? (' · ' + p.farmSizeAcres + ' acre' + (p.farmSizeAcres === 1 ? '' : 's')) : '';
  var body;
  if (!p.hasGuideContent) {
    body = '<div class="farm-no-guide"><svg class=ic aria-hidden=true><use href=#i-clipboard-list></use></svg> Detailed day-by-day guidance for ' + escChat(p.cropName) + ' is coming soon. In the meantime, try Ask Zao for general advice.</div>';
  } else {
    var allTasks = p.currentTasks.concat(p.upcomingTasks);
    var canCalculate = allTasks.some(function(t){ return t.hasRate; });
    var sizePrompt = (!p.farmSizeAcres && canCalculate)
      ? '<div class="farm-size-prompt">' +
          '<span><svg class=ic aria-hidden=true><use href=#i-ruler></use></svg> Add your farm size to see exact fertilizer amounts</span>' +
          '<div class="farm-size-prompt-row">' +
            '<input type="number" min="0.1" step="0.1" placeholder="Acres" id="farmSizeInline' + p.id + '">' +
            '<button onclick="saveFarmSizeInline(' + p.id + ')">Save</button>' +
          '</div>' +
        '</div>'
      : '';
    body =
      '<div class="farm-stage-title">' + p.stage.title + '</div>' +
      '<div class="farm-stage-desc">' + p.stage.description + '</div>' +
      sizePrompt +
      (p.currentTasks.length ? '<div class="farm-task-group-label">Due now</div>' + p.currentTasks.map(function(t){ return farmTaskLineHTML(t, false); }).join('') : '') +
      (p.upcomingTasks.length ? '<div class="farm-task-group-label">Coming up</div>' + p.upcomingTasks.map(function(t){ return farmTaskLineHTML(t, true); }).join('') : '') +
      (p.stage.warnings && p.stage.warnings.length ? '<div class="farm-task-group-label">Watch for</div>' + p.stage.warnings.map(function(w){ return '<div class="farm-warning-line"><svg class=ic aria-hidden=true><use href=#i-triangle-alert></use></svg> ' + w + '</div>'; }).join('') : '');
  }
  return '<div class="farm-planting-card">' +
    '<div class="farm-planting-top">' +
      '<div class="farm-planting-crop"><span class="farm-crop-emoji">' + meta.emoji + '</span>' +
        '<div><div class="farm-crop-name">' + escChat(p.cropName) + (p.variety ? ' <span class="farm-crop-var">· ' + escChat(p.variety) + '</span>' : '') + '</div>' +
        '<div class="farm-crop-sub">Planted ' + dateStr + ' · Day ' + p.daysSincePlanting + (p.location ? ' · ' + escChat(p.location) : '') + sizeText + '</div></div>' +
      '</div>' +
    '</div>' +
    body +
    '<div class="farm-planting-actions">' +
      '<button class="farm-mark-btn" onclick="advancePlantingStatus(' + p.id + ',\'harvested\')"><svg class=ic aria-hidden=true><use href=#i-circle-check></use></svg> Mark Harvested</button>' +
      '<button class="farm-mark-btn ghost" onclick="advancePlantingStatus(' + p.id + ',\'abandoned\')">✕ Remove</button>' +
    '</div>' +
  '</div>';
}

function saveFarmSizeInline(plantingId) {
  var input = document.getElementById('farmSizeInline' + plantingId);
  var size = parseFloat(input.value);
  if (!size || size <= 0) { showToast('Please enter a valid farm size in acres', 'warn'); return; }
  fetch('/api/trpc/planting.updateFarmSize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { plantingId: plantingId, farmSizeAcres: size } })
  })
  .then(function(r){ return r.json(); })
  .then(function(data) {
    if (data.error) throw new Error(trpcErrorMessage(data.error) || 'Could not save farm size');
    showToast('Farm size saved!', 'success');
    renderFarmPage();
  })
  .catch(function(err) {
    showToast((err.message || 'Could not save farm size'), 'error');
  });
}

function showFarmGate() {
  var gate = document.getElementById('farmSignInGate'), wrap = document.getElementById('farmWrap');
  if (gate) gate.style.display = '';
  if (wrap) wrap.style.display = 'none';
}

function showFarmUI() {
  var gate = document.getElementById('farmSignInGate'), wrap = document.getElementById('farmWrap');
  if (gate) gate.style.display = 'none';
  if (wrap) wrap.style.display = '';
}

function renderFarmPage() {
  if (!CURRENT_USER) { showFarmGate(); return; }
  showFarmUI();

  var dateInput = document.getElementById('farmPlantDate');
  if (dateInput && !dateInput.value) {
    var today = new Date().toISOString().slice(0, 10);
    dateInput.max = today;
    dateInput.value = today;
  }
  // Prefill from the farmer's account-level farm size (set on My Account)
  // so they don't have to retype it for every crop — still overridable here.
  var sizeInput = document.getElementById('farmPlantSize');
  if (sizeInput && !sizeInput.value && CURRENT_USER.farmSizeAcres) {
    sizeInput.value = CURRENT_USER.farmSizeAcres;
  }

  var list = document.getElementById('farmPlantingsList');
  var empty = document.getElementById('farmPlantingsEmpty');
  if (!list) return;
  list.innerHTML = ssLoadingHTML('Loading your farm…');
  if (empty) empty.style.display = 'none';

  fetch('/api/trpc/planting.myPlantings')
    .then(function(r){ return r.json(); })
    .then(function(data) {
      if (data.error) { showFarmGate(); return; }
      var rows = (data.result && data.result.data && data.result.data.json) || [];
      var active = rows.filter(function(p){ return p.status === 'active'; });
      if (!active.length) {
        list.innerHTML = '';
        if (empty) empty.style.display = '';
        return;
      }
      list.innerHTML = active.map(plantingCardHTML).join('');
    })
    .catch(function() {
      list.innerHTML = '<p style="text-align:center;padding:24px;color:var(--grey-text)">Couldn\'t load your farm. Try again shortly.</p>';
    });
}

function submitPlanting() {
  var crop = typeof cpValue === 'function' ? cpValue('farmCropSelect') : ((document.getElementById('farmCropSelect')||{}).value || '');
  var variety = typeof cpVariety === 'function' ? cpVariety('farmCropSelect') : '';
  var date = (document.getElementById('farmPlantDate')||{}).value || '';
  var location = (document.getElementById('farmPlantLocation')||{}).value || '';
  var size = parseFloat((document.getElementById('farmPlantSize')||{}).value || '');
  if (!crop || crop === '__other') { showToast('Please choose or type a crop', 'warn'); return; }
  if (!date) { showToast('Please pick a planting date', 'warn'); return; }
  var payload = { cropName: crop, plantingDate: new Date(date).toISOString(), location: location.trim() || undefined };
  if (variety) payload.variety = variety;
  if (size > 0) payload.farmSizeAcres = size;
  fetch('/api/trpc/planting.create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: payload })
  })
  .then(function(r){ return r.json(); })
  .then(function(data) {
    if (data.error) throw new Error(trpcErrorMessage(data.error) || 'Could not log this planting');
    showToast('Planting logged!', 'success');
    if (typeof cpReset === 'function') cpReset('farmCropSelect'); else document.getElementById('farmCropSelect').value = '';
    document.getElementById('farmPlantLocation').value = '';
    document.getElementById('farmPlantSize').value = '';
    renderFarmPage();
  })
  .catch(function(err) {
    showToast((err.message || 'Could not log this planting'), 'error');
  });
}

function showAccountGate() {
  var gate = document.getElementById('accountSignInGate'), wrap = document.getElementById('accountWrap');
  if (gate) gate.style.display = '';
  if (wrap) wrap.style.display = 'none';
}

function renderAccountPage() {
  if (!CURRENT_USER) { showAccountGate(); return; }
  var gate = document.getElementById('accountSignInGate'), wrap = document.getElementById('accountWrap');
  if (gate) gate.style.display = 'none';
  if (wrap) wrap.style.display = '';

  var nameEl = document.getElementById('acctName');
  var phoneEl = document.getElementById('acctPhone');
  var locEl = document.getElementById('acctLocation');
  if (nameEl) nameEl.textContent = CURRENT_USER.name || '—';
  renderProfilePhoto();
  if (phoneEl) phoneEl.textContent = CURRENT_USER.email || CURRENT_USER.phone || '—';
  var waEl = document.getElementById('acctWhatsapp');
  if (waEl && document.activeElement !== waEl) waEl.value = CURRENT_USER.phone || '';
  if (locEl) locEl.textContent = CURRENT_USER.location ? CURRENT_USER.location + (CURRENT_USER.ward ? ', ' + CURRENT_USER.ward : '') : '—';
  loadMyListingsCard();
  if (typeof renderBusinessAccountCard === 'function') renderBusinessAccountCard();
  renderPushCard();
  renderVerificationCard();
  var adminLink = document.getElementById('acctAdminLink');
  if (adminLink) adminLink.style.display = CURRENT_USER.isAdmin ? '' : 'none';

  var sizeInput = document.getElementById('acctFarmSize');
  if (sizeInput) sizeInput.value = CURRENT_USER.farmSizeAcres || '';

  var boundarySummary = document.getElementById('farmBoundarySummary');
  if (boundarySummary) {
    if (CURRENT_USER.farmBoundary && CURRENT_USER.farmBoundary.length >= 3) {
      boundarySummary.style.display = '';
      boundarySummary.innerHTML = '<div class="farm-boundary-tag"><svg class=ic aria-hidden=true><use href=#i-map></use></svg> Mapped — ' + CURRENT_USER.farmSizeAcres + ' acres traced</div>';
    } else {
      boundarySummary.style.display = 'none';
    }
  }

  renderPremiumCard();
}

/* ── PREMIUM ── */
var PREMIUM_PRICE_KES = null;

function isPremiumActive(user) {
  if (!user || !user.premium) return false;
  if (!user.premiumExpiresAt) return true;
  return new Date(user.premiumExpiresAt).getTime() > Date.now();
}

function renderPremiumCard() {
  var pill = document.getElementById('premiumStatusPill');
  var sub = document.getElementById('premiumCardSub');
  var btn = document.getElementById('premiumCtaBtn');
  if (!pill || !btn) return;

  var active = isPremiumActive(CURRENT_USER);
  var activeActions = document.getElementById('premiumActiveActions');
  if (active) {
    pill.textContent = 'Premium';
    pill.className = 'premium-status-pill active';
    sub.textContent = CURRENT_USER.premiumExpiresAt
      ? 'Active until ' + new Date(CURRENT_USER.premiumExpiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + '.'
      : 'Active — granted by Shamba Sokoni.';
    btn.textContent = '✓ Premium Active';
    btn.disabled = true;
    btn.style.display = 'none';
    if (activeActions) activeActions.style.display = '';
    return;
  }

  pill.textContent = 'Free Plan';
  pill.className = 'premium-status-pill';
  btn.disabled = false;
  btn.style.display = '';
  if (activeActions) activeActions.style.display = 'none';

  fetch('/api/trpc/settings.get').then(function(r){ return r.json(); }).then(function(data) {
    var s = data && data.result && data.result.data && data.result.data.json;
    PREMIUM_PRICE_KES = (s && s.premiumMonthlyPriceKes) || null;
    if (PREMIUM_PRICE_KES) {
      sub.textContent = 'Unlock featured placement, farm analytics, and personalized AI recommendations.';
      btn.textContent = 'Go Premium — KSh ' + PREMIUM_PRICE_KES.toLocaleString() + '/month';
    } else {
      sub.textContent = 'Premium is coming soon — check back for pricing.';
      btn.textContent = 'Go Premium (Coming Soon)';
      btn.disabled = true;
    }
  }).catch(function() {});
}

function openPremiumModal() {
  if (!PREMIUM_PRICE_KES) return;
  var existing = document.getElementById('premiumModal');
  if (existing) existing.remove();

  var knownPhone = (CURRENT_USER && CURRENT_USER.phone) ? CURRENT_USER.phone : '';
  var modal = document.createElement('div');
  modal.id = 'premiumModal';
  modal.innerHTML = [
    '<div class="mpesa-overlay" onclick="closePremiumModal()"></div>',
    '<div class="mpesa-sheet">',
      '<button class="auth-close" onclick="closePremiumModal()">✕</button>',
      '<h2 class="auth-title"><svg class=ic aria-hidden=true><use href=#i-star></use></svg> Go Premium</h2>',
      '<div class="mpesa-amount">KSh <strong>' + PREMIUM_PRICE_KES.toLocaleString() + '</strong><span style="font-size:12px;font-weight:600;color:var(--grey-text)"> /month</span></div>',
      '<div class="auth-field" style="margin-top:4px"><label>M-Pesa Phone Number</label>',
        '<input type="tel" id="premiumPhone" placeholder="e.g. 0712 345 678" value="' + escChat(knownPhone) + '" />',
      '</div>',
      '<button class="auth-submit premium-pay-btn" onclick="initiatePremiumMpesa()"><svg class=ic aria-hidden=true><use href=#i-smartphone></use></svg> Send M-Pesa Request</button>',
      '<div id="premiumStatus" class="mpesa-status" style="display:none"></div>',
      '<p style="text-align:center;font-size:11px;color:var(--grey-text);margin-top:10px">Powered by Safaricom Daraja · Secure · Instant</p>',
    '</div>'
  ].join('');
  document.body.appendChild(modal);
  requestAnimationFrame(function(){ modal.classList.add('open'); });
}

function closePremiumModal() {
  var m = document.getElementById('premiumModal');
  if (m) m.remove();
}

/* ── RATINGS (real reviews tied to a delivered order — replaces the
   fabricated "Verified Purchase" homepage testimonials) ── */
var RATE_STARS_VALUE = 0;

function openRatingModal(btn) {
  var existing = document.getElementById('ratingModal');
  if (existing) existing.remove();

  var modal = document.createElement('div');
  modal.id = 'ratingModal';
  modal.dataset.orderId = btn.dataset.orderId;
  modal.dataset.revieweeId = btn.dataset.revieweeId;
  modal.innerHTML = [
    '<div class="mpesa-overlay" onclick="closeRatingModal()"></div>',
    '<div class="mpesa-sheet">',
      '<button class="auth-close" onclick="closeRatingModal()">✕</button>',
      '<h2 class="auth-title"><svg class=ic aria-hidden=true><use href=#i-star></use></svg> Rate ' + escChat(btn.dataset.revieweeName) + '</h2>',
      '<p class="auth-sub">How was your experience with this order?</p>',
      '<div class="rate-stars" id="rateStarsRow">' +
        [1, 2, 3, 4, 5].map(function(n) { return '<span class="rate-star" data-val="' + n + '" onclick="setRateStars(' + n + ')">☆</span>'; }).join('') +
      '</div>',
      '<textarea id="rateReviewText" maxlength="1000" placeholder="Tell other farmers and buyers how it went…"></textarea>',
      '<button class="auth-submit" id="rateSubmitBtn" onclick="submitRating()">Submit Review</button>',
    '</div>',
  ].join('');
  document.body.appendChild(modal);
  requestAnimationFrame(function(){ modal.classList.add('open'); });
  RATE_STARS_VALUE = 0;
}

function closeRatingModal() {
  var m = document.getElementById('ratingModal');
  if (m) m.remove();
}

function setRateStars(n) {
  RATE_STARS_VALUE = n;
  document.querySelectorAll('#rateStarsRow .rate-star').forEach(function(el, i) {
    el.textContent = (i < n) ? '★' : '☆';
    el.classList.toggle('filled', i < n);
  });
}

function submitRating() {
  var modal = document.getElementById('ratingModal');
  if (!modal) return;
  var orderId = Number(modal.dataset.orderId);
  var revieweeId = Number(modal.dataset.revieweeId);
  var review = (document.getElementById('rateReviewText') || {}).value || '';
  if (!RATE_STARS_VALUE) { showToast('Pick a star rating', 'warn'); return; }
  if (!review.trim()) { showToast('Add a short review', 'warn'); return; }

  var btn = document.getElementById('rateSubmitBtn');
  btn.textContent = 'Submitting…'; btn.disabled = true;
  fetch('/api/trpc/ratings.create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { revieweeId: revieweeId, orderId: orderId, rating: RATE_STARS_VALUE, review: review.trim() } })
  })
  .then(function(r){ return r.json(); })
  .then(function(d) {
    if (d.error) throw new Error(d.error.message || 'Could not submit review');
    closeRatingModal();
    showToast('Review submitted — thank you!', 'success');
    if (typeof renderOrdersPage === 'function') renderOrdersPage();
  })
  .catch(function(err) {
    btn.textContent = 'Submit Review'; btn.disabled = false;
    showToast((err.message || 'Could not submit review'), 'error');
  });
}

function initiatePremiumMpesa() {
  var phone = (document.getElementById('premiumPhone')||{}).value||'';
  if (!phone.trim()) { showToast('Please enter your M-Pesa phone number', 'warn'); return; }

  var btn = document.querySelector('.premium-pay-btn');
  btn.textContent = 'Sending request…';
  btn.disabled = true;

  var statusEl = document.getElementById('premiumStatus');
  statusEl.style.display = 'block';
  statusEl.className = 'mpesa-status pending';
  statusEl.innerHTML = '<svg class=ic aria-hidden=true><use href=#i-smartphone></use></svg> <strong>Check your phone</strong><br>Enter your M-Pesa PIN when prompted.';

  fetch('/api/trpc/auth.startPremiumCheckout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { phone: phone } })
  })
  .then(function(r){ return r.json(); })
  .then(function(data) {
    if (data.error) throw new Error(trpcErrorMessage(data.error) || 'STK Push failed');
    var result = data.result.data.json;
    showToast('M-Pesa prompt sent! Check your phone.', 'info');
    pollPremiumStatus(result.checkoutRequestId, 0);
  })
  .catch(function(err) {
    btn.textContent = 'Send M-Pesa Request';
    btn.disabled = false;
    statusEl.className = 'mpesa-status failed';
    statusEl.innerHTML = '<svg class=ic aria-hidden=true><use href=#i-circle-x></use></svg> <strong>Request failed:</strong> ' + (err.message || 'Please try again.');
  });
}

function pollPremiumStatus(checkoutId, attempts) {
  if (attempts > 12) {
    var statusEl = document.getElementById('premiumStatus');
    if (statusEl) {
      statusEl.className = 'mpesa-status failed';
      statusEl.innerHTML = '<svg class=ic aria-hidden=true><use href=#i-timer></use></svg> <strong>Timed out.</strong> Check your phone and try again.';
    }
    return;
  }
  setTimeout(function() {
    fetch('/api/trpc/mpesa.checkStatus?batch=1&input=' + encodeURIComponent(JSON.stringify({0:{json:{checkoutRequestId:checkoutId}}})))
    .then(function(r){ return r.json(); })
    .then(function(data) {
      var result = Array.isArray(data) ? data[0] : data;
      var status = result && result.result && result.result.data ? result.result.data.status : 'pending';
      var statusEl = document.getElementById('premiumStatus');
      if (!statusEl) return;

      if (status === 'completed') {
        statusEl.className = 'mpesa-status completed';
        statusEl.innerHTML = '<svg class=ic aria-hidden=true><use href=#i-circle-check></use></svg> <strong>Payment confirmed!</strong><br>Welcome to Shamba Premium.';
        showToast('You\'re now a Premium farmer!', 'success');
        setTimeout(function() {
          closePremiumModal();
          checkAuthState();
        }, 2500);
      } else if (status === 'failed') {
        statusEl.className = 'mpesa-status failed';
        statusEl.innerHTML = '<svg class=ic aria-hidden=true><use href=#i-circle-x></use></svg> <strong>Payment failed.</strong> Please try again.';
        var btn = document.querySelector('.premium-pay-btn');
        if (btn) { btn.textContent = 'Send M-Pesa Request'; btn.disabled = false; }
      } else if (status === 'cancelled') {
        statusEl.className = 'mpesa-status failed';
        statusEl.innerHTML = '<svg class=ic aria-hidden=true><use href=#i-ban></use></svg> <strong>Cancelled.</strong> You cancelled the M-Pesa prompt.';
        var btn = document.querySelector('.premium-pay-btn');
        if (btn) { btn.textContent = 'Send M-Pesa Request'; btn.disabled = false; }
      } else {
        pollPremiumStatus(checkoutId, attempts + 1);
      }
    })
    .catch(function(){ pollPremiumStatus(checkoutId, attempts + 1); });
  }, 5000);
}

/* ── FARM ANALYTICS (Premium) ── */
function renderAnalyticsPage() {
  var signinGate = document.getElementById('analyticsSignInGate');
  var premiumGate = document.getElementById('analyticsPremiumGate');
  var wrap = document.getElementById('analyticsWrap');

  if (!CURRENT_USER) {
    signinGate.style.display = ''; premiumGate.style.display = 'none'; wrap.style.display = 'none';
    return;
  }
  if (!isPremiumActive(CURRENT_USER)) {
    signinGate.style.display = 'none'; premiumGate.style.display = ''; wrap.style.display = 'none';
    return;
  }
  signinGate.style.display = 'none'; premiumGate.style.display = 'none'; wrap.style.display = '';

  fetch('/api/trpc/market.myAnalytics')
    .then(function(r){ return r.json(); })
    .then(function(data) {
      if (data.error) throw new Error(trpcErrorMessage(data.error) || 'Could not load analytics');
      var a = data.result.data.json;

      document.getElementById('anStatActive').textContent = a.activeListings;
      document.getElementById('anStatSold').textContent = a.soldListings;
      document.getElementById('anStatOrders').textContent = a.totalOrders;
      document.getElementById('anStatRevenue').textContent = 'KSh ' + a.totalRevenue.toLocaleString();

      var maxRevenue = Math.max.apply(null, a.monthlyRevenue.map(function(m){ return m.revenue; }).concat([1]));
      document.getElementById('anMonthlyBars').innerHTML = a.monthlyRevenue.map(function(m) {
        var pct = Math.max(3, Math.round((m.revenue / maxRevenue) * 100));
        return '<div class="analytics-bar-col"><div class="analytics-bar" style="height:' + pct + '%" title="KSh ' + m.revenue.toLocaleString() + '"></div><div class="analytics-bar-label">' + m.label + '</div></div>';
      }).join('');

      var statusEntries = Object.keys(a.statusCounts);
      document.getElementById('anStatusBreakdown').innerHTML = statusEntries.length
        ? statusEntries.map(function(s) { return '<div class="analytics-status-row"><span>' + s + '</span><span>' + a.statusCounts[s] + '</span></div>'; }).join('')
        : '<p style="text-align:center;padding:16px;color:var(--grey-text);font-size:12.5px">No orders yet.</p>';
    })
    .catch(function(err) {
      wrap.innerHTML = '<p style="text-align:center;padding:24px;color:var(--grey-text)">' + (err.message || 'Could not load analytics') + '</p>';
    });
}

/* ── AI RECOMMENDATIONS (Premium, distinct from Uliza Zao chat) ── */
function renderRecommendationsPage() {
  var signinGate = document.getElementById('recsSignInGate');
  var premiumGate = document.getElementById('recsPremiumGate');
  var wrap = document.getElementById('recsWrap');

  if (!CURRENT_USER) {
    signinGate.style.display = ''; premiumGate.style.display = 'none'; wrap.style.display = 'none';
    return;
  }
  if (!isPremiumActive(CURRENT_USER)) {
    signinGate.style.display = 'none'; premiumGate.style.display = ''; wrap.style.display = 'none';
    return;
  }
  signinGate.style.display = 'none'; premiumGate.style.display = 'none'; wrap.style.display = '';
  loadRecommendation(false);
}

function loadRecommendation(forceRefresh) {
  var content = document.getElementById('recsContent');
  var btn = document.getElementById('recsRefreshBtn');
  content.innerHTML = '<p style="text-align:center;padding:20px;color:var(--grey-text)"><svg class=ic aria-hidden=true><use href=#i-sparkles></use></svg> Thinking about your farm…</p>';
  if (btn) btn.disabled = true;

  fetch('/api/trpc/advisory.getRecommendation?input=' + encodeURIComponent(JSON.stringify({ json: { lang: (typeof CHAT_LANG !== 'undefined' && CHAT_LANG) || 'en', refresh: !!forceRefresh } })))
    .then(function(r){ return r.json(); })
    .then(function(data) {
      if (data.error) throw new Error(trpcErrorMessage(data.error) || 'Could not load your recommendation');
      var r = data.result.data.json;
      content.innerHTML =
        (r.cropsContext ? '<span class="rec-crop-tag"><svg class=ic aria-hidden=true><use href=#i-wheat></use></svg> Based on: ' + escChat(r.cropsContext) + '</span>' : '') +
        '<div class="rec-text">' + escChat(r.text) + '</div>' +
        '<div class="rec-meta">Generated ' + new Date(r.generatedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + '</div>';
    })
    .catch(function(err) {
      content.innerHTML = '<p style="text-align:center;padding:20px;color:var(--grey-text)"><svg class=ic aria-hidden=true><use href=#i-circle-x></use></svg> ' + (err.message || 'Could not load your recommendation') + '</p>';
    })
    .finally(function() {
      if (btn) btn.disabled = false;
    });
}

/* ── ADD YOUR FARM (boundary mapping — tap-corners map or GPS walk) ── */
var AFM_POINTS = [];
var AFM_LEAFLET_MAP = null;
var AFM_LEAFLET_MARKERS = [];
var AFM_LEAFLET_POLY = null;
var AFM_WALK_WATCH_ID = null;
var AFM_WALKING = false;

// Same shoelace-on-a-flat-projection approach as api/lib/geo.ts's
// polygonAcres — this copy is just for a live preview while tracing; the
// server recomputes the authoritative value on save.
function afmEstimateAcres(points) {
  if (points.length < 3) return 0;
  var lat0 = (points.reduce(function(s,p){ return s + p.lat; }, 0) / points.length) * (Math.PI / 180);
  var R = 6371000;
  var xy = points.map(function(p) {
    return { x: p.lng * (Math.PI / 180) * R * Math.cos(lat0), y: p.lat * (Math.PI / 180) * R };
  });
  var area2 = 0;
  for (var i = 0; i < xy.length; i++) {
    var a = xy[i], b = xy[(i + 1) % xy.length];
    area2 += a.x * b.y - b.x * a.y;
  }
  return Math.round((Math.abs(area2) / 2 / 4046.8564224) * 100) / 100;
}

function afmDistanceMeters(a, b) {
  var R = 6371000;
  var dLat = (b.lat - a.lat) * Math.PI / 180;
  var dLng = (b.lng - a.lng) * Math.PI / 180;
  var s = Math.sin(dLat/2)*Math.sin(dLat/2) + Math.cos(a.lat*Math.PI/180)*Math.cos(b.lat*Math.PI/180)*Math.sin(dLng/2)*Math.sin(dLng/2);
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

function openAddFarmModal() {
  if (!CURRENT_USER) { askSignIn(); return; }
  document.getElementById('addFarmOverlay').classList.add('open');
  document.getElementById('addFarmModal').classList.add('open');
  afmGoToIntro();
}

function closeAddFarmModal() {
  document.getElementById('addFarmOverlay').classList.remove('open');
  document.getElementById('addFarmModal').classList.remove('open');
  afmStopWalkWatch();
}

function afmShowStep(id) {
  document.querySelectorAll('.afm-step').forEach(function(s){ s.classList.remove('active'); });
  var el = document.getElementById(id);
  if (el) el.classList.add('active');
}

function afmGoToIntro() { afmShowStep('afmStepIntro'); }
function afmGoToChoice() { afmStopWalkWatch(); afmShowStep('afmStepChoice'); }

function afmStartMapTap() {
  AFM_POINTS = [];
  afmShowStep('afmStepMap');
  afmUpdateMapInfo();
  // Leaflet needs the container to have real, visible dimensions before
  // init — the step's display:none→flex swap above needs a frame to settle.
  setTimeout(function() {
    if (!AFM_LEAFLET_MAP) {
      AFM_LEAFLET_MAP = L.map('afmMapEl');
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 20,
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(AFM_LEAFLET_MAP);
      AFM_LEAFLET_MAP.on('click', function(e) {
        AFM_POINTS.push({ lat: e.latlng.lat, lng: e.latlng.lng });
        afmRedrawMapPoints();
      });
    } else {
      AFM_LEAFLET_MAP.invalidateSize();
    }
    afmRedrawMapPoints();
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(function(pos) {
        AFM_LEAFLET_MAP.setView([pos.coords.latitude, pos.coords.longitude], 18);
      }, function() {
        AFM_LEAFLET_MAP.setView([-0.7, 37.15], 13);
      }, { timeout: 8000 });
    } else {
      AFM_LEAFLET_MAP.setView([-0.7, 37.15], 13);
    }
  }, 60);
}

function afmRedrawMapPoints() {
  AFM_LEAFLET_MARKERS.forEach(function(m){ AFM_LEAFLET_MAP.removeLayer(m); });
  AFM_LEAFLET_MARKERS = [];
  if (AFM_LEAFLET_POLY) { AFM_LEAFLET_MAP.removeLayer(AFM_LEAFLET_POLY); AFM_LEAFLET_POLY = null; }

  AFM_POINTS.forEach(function(p) {
    AFM_LEAFLET_MARKERS.push(
      L.circleMarker([p.lat, p.lng], { radius: 6, color: '#16A863', fillColor: '#22E584', fillOpacity: 1, weight: 2 }).addTo(AFM_LEAFLET_MAP)
    );
  });
  if (AFM_POINTS.length >= 2) {
    AFM_LEAFLET_POLY = L.polygon(AFM_POINTS.map(function(p){ return [p.lat, p.lng]; }), { color: '#16A863', fillOpacity: .2 }).addTo(AFM_LEAFLET_MAP);
  }
  afmUpdateMapInfo();
}

function afmUndoPoint() {
  AFM_POINTS.pop();
  afmRedrawMapPoints();
}

function afmUpdateMapInfo() {
  var countEl = document.getElementById('afmPointCount');
  var acreageEl = document.getElementById('afmAcreagePreview');
  var finishBtn = document.getElementById('afmFinishMapBtn');
  if (countEl) countEl.textContent = AFM_POINTS.length + ' point' + (AFM_POINTS.length === 1 ? '' : 's');
  if (finishBtn) finishBtn.disabled = AFM_POINTS.length < 3;
  if (acreageEl) {
    acreageEl.textContent = AFM_POINTS.length >= 3 ? '~' + afmEstimateAcres(AFM_POINTS) + ' acres' : '';
    acreageEl.className = 'acreage';
  }
}

function afmStartWalk() {
  AFM_POINTS = [];
  AFM_WALKING = false;
  afmShowStep('afmStepWalk');
  document.getElementById('afmWalkToggleBtn').style.display = '';
  document.getElementById('afmWalkToggleBtn').textContent = '▶ Start Walking';
  document.getElementById('afmWalkToggleBtn').disabled = false;
  document.getElementById('afmFinishWalkBtn').style.display = 'none';
  afmUpdateWalkInfo();
}

function afmToggleWalk() {
  if (AFM_WALKING) {
    afmStopWalkWatch();
    document.getElementById('afmWalkToggleBtn').textContent = '▶ Resume Walking';
    if (AFM_POINTS.length >= 3) document.getElementById('afmFinishWalkBtn').style.display = '';
    return;
  }
  if (!navigator.geolocation) { showToast('GPS is not available on this device', 'warn'); return; }
  AFM_WALKING = true;
  document.getElementById('afmWalkToggleBtn').textContent = 'Pause Walking';
  AFM_WALK_WATCH_ID = navigator.geolocation.watchPosition(
    function(pos) {
      var next = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      var last = AFM_POINTS[AFM_POINTS.length - 1];
      // Skip near-duplicate points (standing still) so the polygon doesn't
      // fill up with GPS jitter noise.
      if (!last || afmDistanceMeters(last, next) > 3) {
        AFM_POINTS.push(next);
        afmUpdateWalkInfo();
      }
    },
    function() {
      showToast('Could not get your location — check GPS/location permissions', 'warn');
      afmStopWalkWatch();
      document.getElementById('afmWalkToggleBtn').textContent = '▶ Start Walking';
    },
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 },
  );
}

function afmStopWalkWatch() {
  if (AFM_WALK_WATCH_ID != null && navigator.geolocation) {
    navigator.geolocation.clearWatch(AFM_WALK_WATCH_ID);
  }
  AFM_WALK_WATCH_ID = null;
  AFM_WALKING = false;
}

function afmUpdateWalkInfo() {
  var countEl = document.getElementById('afmWalkPointCount');
  var acreageEl = document.getElementById('afmWalkAcreagePreview');
  if (countEl) countEl.textContent = AFM_POINTS.length + ' points recorded';
  if (acreageEl) {
    acreageEl.textContent = AFM_POINTS.length >= 3 ? '~' + afmEstimateAcres(AFM_POINTS) + ' acres' : '';
    acreageEl.className = 'acreage';
  }
  if (AFM_POINTS.length >= 3 && !AFM_WALKING) document.getElementById('afmFinishWalkBtn').style.display = '';
}

function afmFinishBoundary() {
  if (AFM_POINTS.length < 3) { showToast('Need at least 3 points to trace a boundary', 'warn'); return; }
  afmStopWalkWatch();
  fetch('/api/trpc/auth.updateFarmBoundary', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { points: AFM_POINTS } })
  })
  .then(function(r){ return r.json(); })
  .then(function(data) {
    if (data.error) throw new Error(trpcErrorMessage(data.error) || 'Could not save your farm boundary');
    var result = data.result.data.json;
    if (CURRENT_USER) { CURRENT_USER.farmBoundary = AFM_POINTS.slice(); CURRENT_USER.farmSizeAcres = result.acres; }
    showToast('Farm mapped — ' + result.acres + ' acres', 'success');
    closeAddFarmModal();
    if (typeof renderAccountPage === 'function') renderAccountPage();
  })
  .catch(function(err) {
    showToast((err.message || 'Could not save your farm boundary'), 'error');
  });
}

function saveAccountFarmSize() {
  var input = document.getElementById('acctFarmSize');
  var size = parseFloat(input.value);
  if (!size || size <= 0) { showToast('Please enter a valid farm size in acres', 'warn'); return; }
  fetch('/api/trpc/auth.updateFarmSize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { farmSizeAcres: size } })
  })
  .then(function(r){ return r.json(); })
  .then(function(data) {
    if (data.error) throw new Error(trpcErrorMessage(data.error) || 'Could not save farm size');
    if (CURRENT_USER) CURRENT_USER.farmSizeAcres = size;
    showToast('Farm size saved!', 'success');
  })
  .catch(function(err) {
    showToast((err.message || 'Could not save farm size'), 'error');
  });
}

function advancePlantingStatus(plantingId, status) {
  fetch('/api/trpc/planting.updateStatus', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { plantingId: plantingId, status: status } })
  })
  .then(function(r){ return r.json(); })
  .then(function(data) {
    if (data.error) throw new Error(trpcErrorMessage(data.error) || 'Could not update this planting');
    showToast(status === 'harvested' ? 'Marked as harvested' : 'Removed from your active list', 'success');
    renderFarmPage();
  })
  .catch(function(err) {
    showToast((err.message || 'Could not update this planting'), 'error');
  });
}

function openWA(cropName, phone, farmerName) {
  contactFarmer(phone, farmerName || 'the farmer',
    'Habari ' + (farmerName || '') + ', I am interested in your ' + cropName + ' on Shamba Sokoni. Is it still available?');
}
function openBlog(url) { window.location.href = url || 'blog.html'; }
/* ── BLOG (paid farm-product ads + agricultural events, admin-managed) ── */
var BLOG_TAB = '';
function setBlogTab(el) {
  document.querySelectorAll('.blog-tab').forEach(function(b){b.classList.remove('active');});
  el.classList.add('active');
  BLOG_TAB = el.getAttribute('data-anntab') || '';
  renderBlogPage();
}

function formatEventDate(d) {
  var t = new Date(d);
  if (isNaN(t)) return '';
  return t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function openAnnouncementCta(el) {
  var url = el.getAttribute('data-cta-url');
  if (url) window.open(url, '_blank', 'noopener');
}

function announcementCardHTML(a) {
  var isEvent = a.type === 'event';
  var imgHTML = a.imageUrl ? '<img class="blog-photo" src="' + escChat(a.imageUrl) + '" alt="" loading="lazy" onerror="this.remove()">' : '';
  var catLabel = isEvent ? 'Event' : (a.sponsorName || 'Sponsored');
  var footHTML;
  if (isEvent) {
    var metaBits = [];
    if (a.eventDate) metaBits.push('<svg class=ic aria-hidden=true><use href=#i-calendar></use></svg> ' + formatEventDate(a.eventDate));
    if (a.eventLocation) metaBits.push('<svg class=ic aria-hidden=true><use href=#i-map-pin></use></svg> ' + escChat(a.eventLocation));
    footHTML = '<div class="blog-card-foot"><span class="d">' + metaBits.join(' · ') + '</span></div>';
  } else {
    footHTML = '<div class="blog-card-foot"><span class="d"></span>' + (a.ctaUrl ? '<span class="read-tag">' + escChat(a.ctaLabel || 'Learn More') + ' →</span>' : '') + '</div>';
  }
  var clickable = !isEvent && a.ctaUrl;
  return '<div class="blog-card"' + (clickable ? ' data-cta-url="' + escChat(a.ctaUrl) + '" onclick="openAnnouncementCta(this)"' : ' style="cursor:default"') + '>' +
    '<div class="blog-card-img"><span class="bc-emoji">' + (isEvent ? '<svg class=ic aria-hidden=true><use href=#i-calendar></use></svg>' : '<svg class=ic aria-hidden=true><use href=#i-package></use></svg>') + '</span>' + imgHTML + '</div>' +
    '<div class="blog-card-body">' +
      '<span class="blog-card-cat">' + escChat(catLabel) + '</span>' +
      '<h3>' + escChat(a.title) + '</h3>' +
      '<p>' + escChat(a.description) + '</p>' +
      footHTML +
    '</div>' +
  '</div>';
}

// Invite for companies to buy advertising space on the Blog page.
function advertiseHereHTML(empty) {
  var wa = 'https://wa.me/254794446287?text=' + encodeURIComponent('Habari Shamba Sokoni, I would like to advertise our farm products on your website.');
  return '<div class="advertise-here' + (empty ? ' big' : '') + '">' +
    '<div class="ah-icon"><svg class=ic aria-hidden=true><use href=#i-megaphone></use></svg></div>' +
    '<h3>' + (empty ? 'Advertise your farm products here' : 'Want your products here too?') + '</h3>' +
    '<p>Seeds, fertilizer, animal feeds, chemicals or equipment — put them in front of farmers across Kenya who buy and sell on Shamba Sokoni.</p>' +
    '<div class="ah-btns"><button class="ah-btn ah-sub" onclick="document.getElementById(\'advertiseBox\').scrollIntoView({behavior:\'smooth\',block:\'center\'});setTimeout(function(){document.getElementById(\'advCompany\').focus();},400)">Subscribe to advertise</button>' +
    '<a class="ah-btn" href="' + wa + '" target="_blank" rel="noopener"><svg class=ic aria-hidden=true><use href=#i-message-circle></use></svg> WhatsApp us</a></div>' +
  '</div>';
}
function submitAdvertRequest(e) {
  e.preventDefault();
  var company = document.getElementById('advCompany').value.trim();
  var phone = document.getElementById('advPhone').value.trim();
  var products = document.getElementById('advProducts').value.trim();
  if (company.length < 2) { showToast('Please enter your company name', 'error'); return; }
  if (phone.replace(/\D/g, '').length < 9) { showToast('Please enter your phone number', 'error'); return; }
  var btn = document.getElementById('advBtn'); btn.disabled = true; btn.textContent = 'Sending…';
  fetch('/api/trpc/announcements.requestAdvert', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { company: company, phone: phone, products: products || undefined } })
  }).then(function(r){ return r.json(); }).then(function(d) {
    if (d.error) throw new Error((d.error.json && d.error.json.message) || 'Could not send');
    document.getElementById('advertiseBox').querySelector('form').outerHTML =
      '<div class="adv-done"><svg class=ic aria-hidden=true><use href=#i-circle-check></use></svg> Thank you! Our team will call you on ' + escChat(phone) + ' about advertising on Shamba Sokoni.</div>';
  }).catch(function(err) {
    btn.disabled = false; btn.textContent = 'Subscribe to advertise →';
    showToast(err && err.message && err.message.length < 120 ? err.message : 'Could not send — please try again', 'error');
  });
}
function renderBlogPage() {
  var el = document.getElementById('blogContent');
  if (!el) return;
  el.innerHTML = ssLoadingHTML('Loading…');
  var qs = BLOG_TAB ? ('?input=' + encodeURIComponent(JSON.stringify({ json: { type: BLOG_TAB } }))) : '';
  fetch('/api/trpc/announcements.list' + qs)
    .then(function(r){ return r.json(); })
    .then(function(d) {
      var rows = (d.result && d.result.data && d.result.data.json) || [];
      if (!rows.length) {
        el.innerHTML = (BLOG_TAB === 'event'
          ? '<p style="text-align:center;padding:40px 20px;color:var(--grey-text)">No upcoming events posted yet — check back soon!</p>'
          : '') + (BLOG_TAB === 'event' ? '' : advertiseHereHTML(true));
        return;
      }
      el.innerHTML = '<div class="blog-grid">' + rows.map(announcementCardHTML).join('') + '</div>' + (BLOG_TAB === 'event' ? '' : advertiseHereHTML(false));
    })
    .catch(function() {
      el.innerHTML = '<p style="text-align:center;padding:40px 20px;color:var(--grey-text)">Couldn\'t load right now. Try again shortly.</p>';
    });
}

/* ── LIVE PRICES (real marketPrices data — this whole page used to be
   hardcoded static numbers, including a "Set Price Alert" box that never
   called any API) + real Price Alerts on top of the existing backend ── */
var PRICES_DATA = [];
var PRICES_TOWN = null;
var PRICES_CAT = 'all';

function renderPricesPage() {
  fetch('/api/trpc/prices.getTowns')
    .then(function(r){ return r.json(); })
    .then(function(d) {
      var towns = (d.result && d.result.data && d.result.data.json) || [];
      var sel = document.getElementById('priceTownSelect');
      if (sel) {
        sel.innerHTML = towns.length
          ? towns.map(function(t){ return '<option value="' + escChat(t) + '">' + escChat(t) + '</option>'; }).join('')
          : '<option value="">No markets yet</option>';
        if (!PRICES_TOWN || towns.indexOf(PRICES_TOWN) < 0) PRICES_TOWN = towns[0] || null;
        sel.value = PRICES_TOWN || '';
      }
      loadPricesForTown();
    })
    .catch(function() {
      var rowsEl = document.getElementById('priceRows');
      if (rowsEl) rowsEl.innerHTML = '<div class="price-empty">Couldn\'t load prices right now.</div>';
    });
  loadAlertCropOptions();
  loadMyAlerts();
}

function onPriceTownChange(town) {
  PRICES_TOWN = town;
  loadPricesForTown();
}

function loadPricesForTown() {
  var rowsEl = document.getElementById('priceRows');
  if (!PRICES_TOWN) {
    if (rowsEl) rowsEl.innerHTML = '<div class="price-empty">No prices from the last 7 days yet. Check back soon.</div>';
    PRICES_DATA = []; renderPriceTip();
    var upd = document.getElementById('priceUpdatedText');
    if (upd) upd.textContent = 'No recent prices yet';
    return;
  }
  if (rowsEl) rowsEl.innerHTML = ssLoadingHTML('Loading prices…');
  fetch('/api/trpc/prices.getByTown?input=' + encodeURIComponent(JSON.stringify({ json: { town: PRICES_TOWN } })))
    .then(function(r){ return r.json(); })
    .then(function(d) {
      PRICES_DATA = (d.result && d.result.data && d.result.data.json) || [];
      renderPriceRows();
      renderPriceTip();
      renderPriceUpdatedText();
    })
    .catch(function() {
      if (rowsEl) rowsEl.innerHTML = '<div class="price-empty">Couldn\'t load prices right now.</div>';
    });
}

function setPricesCategory(cat) {
  PRICES_CAT = cat;
  renderPriceRows();
}

function trendHTML(trend, pct) {
  var cls = trend === 'up' ? 'price-trend-up' : trend === 'down' ? 'price-trend-down' : 'price-trend-flat';
  var arrow = trend === 'up' ? '▲' : trend === 'down' ? '▼' : '→';
  return '<div class="' + cls + '">' + arrow + ' ' + Math.abs(pct || 0) + '%</div>';
}

function renderPriceRows() {
  var rowsEl = document.getElementById('priceRows');
  if (!rowsEl) return;
  var rows = PRICES_CAT === 'all' ? PRICES_DATA : PRICES_DATA.filter(function(p){ return cropMeta(p.cropName).cat === PRICES_CAT; });
  if (!rows.length) { rowsEl.innerHTML = '<div class="price-empty">No prices in this category yet.</div>'; return; }
  rowsEl.innerHTML = rows.map(function(p) {
    var meta = cropMeta(p.cropName);
    return '<div class="price-row">' +
      '<div class="price-crop-name">' + meta.emoji + ' ' + escChat(p.cropName) + '</div>' +
      '<div class="price-wholesale">' + Number(p.wholesalePrice||0) + '</div>' +
      '<div class="price-retail">' + Number(p.retailPrice||0) + '</div>' +
      trendHTML(p.trend, p.trendPercent) +
    '</div>';
  }).join('');
}

// Only ever names a real crop from the fetched data with a real trend
// behind it — never a fabricated cause like "due to drought in X".
function renderPriceTip() {
  var strip = document.getElementById('priceTipStrip');
  var textEl = document.getElementById('priceTipText');
  if (!strip || !textEl) return;
  var best = PRICES_DATA.filter(function(p){ return p.trend === 'up' && p.trendPercent; })
    .sort(function(a,b){ return (b.trendPercent||0)-(a.trendPercent||0); })[0];
  if (!best) { strip.style.display = 'none'; return; }
  textEl.textContent = best.cropName + ' prices are up ' + best.trendPercent + '% right now — if you have some ready to harvest, listing it today catches the peak.';
  strip.style.display = '';
}

function renderPriceUpdatedText() {
  var el = document.getElementById('priceUpdatedText');
  if (!el) return;
  var p0 = PRICES_DATA[0];
  if (!p0) { el.textContent = 'No recent prices for ' + (PRICES_TOWN || 'this market') + ' yet'; return; }
  var sources = PRICES_DATA.map(function(p){ return p.source; }).filter(function(x, i, a){ return x && a.indexOf(x) === i; });
  el.textContent = 'Prices for ' + priceDateLabel(p0.priceDate) + ' · ' + (PRICES_TOWN || '') +
    (sources.length ? ' · Source: ' + sources.join(', ') : '');
}

// "2026-12-09" -> "9 Dec" (or "today" / "yesterday").
function priceDateLabel(d) {
  if (!d) return '';
  var dt = new Date(d + 'T00:00:00');
  var today = new Date(); today.setHours(0,0,0,0);
  var diff = Math.round((today - dt) / 86400000);
  if (diff === 0) return 'today';
  if (diff === 1) return 'yesterday';
  return dt.toLocaleDateString('en-KE', { day: 'numeric', month: 'short' });
}

function loadAlertCropOptions() {
  var sel = document.getElementById('alertCrop');
  if (!sel) return;
  fetch('/api/trpc/advisory.listCrops')
    .then(function(r){ return r.json(); })
    .then(function(d) {
      var crops = (d.result && d.result.data && d.result.data.json) || [];
      sel.innerHTML = crops.length
        ? crops.map(function(c){ return '<option value="' + escChat(c.name) + '">' + escChat(c.name) + '</option>'; }).join('')
        : '<option value="">No crops yet</option>';
    })
    .catch(function() {});
}

function submitPriceAlert() {
  if (!CURRENT_USER) { askSignIn(); return; }
  var cropName = (document.getElementById('alertCrop')||{}).value;
  var condition = (document.getElementById('alertCondition')||{}).value;
  var targetPrice = Number((document.getElementById('alertPrice')||{}).value);
  if (!cropName) { showToast('Choose a crop', 'warn'); return; }
  if (!targetPrice || targetPrice <= 0) { showToast('Enter a target price', 'warn'); return; }
  fetch('/api/trpc/prices.createAlert', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { cropName: cropName, condition: condition, targetPrice: targetPrice, notificationMethod: 'sms' } })
  })
  .then(function(r){ return r.json(); })
  .then(function(d) {
    if (d.error) throw new Error(d.error.message || 'Could not set alert');
    document.getElementById('alertPrice').value = '';
    loadMyAlerts();
    var made = (d.result && d.result.data && d.result.data.json) || {};
    if (made.reachable === false) {
      showToast('Alert saved. Add your number so we can reach you', 'warn');
      openWhatsappPrompt();
    } else showToast('Alert set. We\'ll tell you when the price is reached', 'success');
  })
  .catch(function(err) { showToast((err.message || 'Could not set alert'), 'error'); });
}

function loadMyAlerts() {
  var el = document.getElementById('myAlertsList');
  if (!el) return;
  if (!CURRENT_USER) { el.innerHTML = ''; return; }
  fetch('/api/trpc/prices.getMyAlerts')
    .then(function(r){ return r.json(); })
    .then(function(d) {
      var rows = (d.result && d.result.data && d.result.data.json) || [];
      el.innerHTML = rows.map(function(a) {
        var condText = a.condition === 'above' ? 'goes above' : 'drops below';
        var statusText = a.triggered ? ' · notified ✓' : a.reachedPrice ? ' · reached KSh ' + Number(a.reachedPrice) : '';
        return '<div class="my-alert-row"><span>' + escChat(a.cropName) + ' ' + condText + ' KSh ' + Number(a.targetPrice||0) + statusText + '</span>' +
          '<button class="maa-del" data-alert-id="' + a.id + '" onclick="deletePriceAlertBtn(this)">✕</button></div>';
      }).join('');
    })
    .catch(function() {});
}

function deletePriceAlertBtn(btn) {
  var id = Number(btn.dataset.alertId);
  fetch('/api/trpc/prices.deleteAlert', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { id: id } })
  })
  .then(function(r){ return r.json(); })
  .then(function(d) {
    if (d.error) throw new Error(d.error.message || 'Could not remove alert');
    loadMyAlerts();
  })
  .catch(function(err) { showToast((err.message || 'Could not remove alert'), 'error'); });
}

var TOAST_ICONS = {"error": "circle-x", "warn": "triangle-alert", "success": "circle-check", "loading": "loader-circle", "info": "info"};
function showToast(msg, kind) {
  var t = document.getElementById('toast');
  if (!t) return;
  t.innerHTML = '';
  var name = TOAST_ICONS[kind];
  if (name) t.insertAdjacentHTML('beforeend', '<svg class="ic toast-ic toast-' + kind + (kind === 'loading' ? ' ic-spin' : '') + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>');
  var span = document.createElement('span'); span.textContent = msg; t.appendChild(span);
  t.classList.add('show');
  setTimeout(function(){t.classList.remove('show');}, 2600);
}


/* ── WHATSAPP NUMBER ─────────────────────────────────────────
   Google sign-in gives no phone number, so we ask for one right after
   sign-in (skippable) and let people change it in My Account. */
function openWhatsappPrompt() {
  var m = document.getElementById('waNumModal');
  if (!m) {
    m = document.createElement('div');
    m.id = 'waNumModal';
    m.innerHTML = [
      '<div class="auth-overlay" onclick="closeWhatsappPrompt()"></div>',
      '<div class="auth-sheet">',
        '<button class="auth-close" onclick="closeWhatsappPrompt()">✕</button>',
        '<div class="auth-logo auth-logo-wa"><svg class="ic" aria-hidden="true"><use href="#i-message-circle"></use></svg></div>',
        '<h2 class="auth-title">Add your WhatsApp number</h2>',
        '<p class="auth-sub">Buyers and farmers use it to reach you about produce and orders. You can change it any time in My Account.</p>',
        '<div class="auth-field"><label>WhatsApp Number</label><input type="tel" id="waNumInput" placeholder="e.g. 0712 345 678" onkeydown="if(event.key===\'Enter\')saveWhatsappNumber(\'waNumInput\')" /></div>',
        '<button class="auth-submit" id="waNumSaveBtn" onclick="saveWhatsappNumber(\'waNumInput\')">Save Number</button>',
        '<div class="auth-forgot" onclick="closeWhatsappPrompt()">Skip for now</div>',
      '</div>'
    ].join('');
    document.body.appendChild(m);
  }
  requestAnimationFrame(function(){ m.classList.add('open'); });
}

function closeWhatsappPrompt() {
  var m = document.getElementById('waNumModal');
  var wasOpen = m && m.classList.contains('open');
  if (m) m.classList.remove('open');
  if (wasOpen) setTimeout(maybeAskLocation, 350);
}

function saveWhatsappNumber(inputId) {
  var input = document.getElementById(inputId);
  var phone = input ? input.value.trim() : '';
  if (!phone) { showToast('Please enter your WhatsApp number', 'warn'); return; }
  fetch('/api/trpc/auth.updatePhone', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { phone: phone } })
  })
  .then(function(r){ return r.json(); })
  .then(function(d) {
    if (d.error) throw new Error(trpcErrorMessage(d.error) || 'Could not save your number');
    var res = (d.result && d.result.data && d.result.data.json) || {};
    if (CURRENT_USER) CURRENT_USER.phone = res.phone;
    closeWhatsappPrompt();
    refreshActivePageForAuth();
    prefillSellForm();
    showToast('WhatsApp number saved', 'success');
  })
  .catch(function(err) { showToast(err.message || 'Could not save your number', 'error'); });
}

// Signed-in farmers shouldn't retype their name and number on the Sell form.
function prefillSellForm() {
  var note = document.getElementById('sellSignInNote');
  // Signed-in verified sellers don't need the reminder.
  if (note) note.style.display = (CURRENT_USER && CURRENT_USER.verified) ? 'none' : '';
  if (note && CURRENT_USER && !CURRENT_USER.verified) {
    note.querySelector('div').innerHTML = '<b>New seller check.</b> To keep buyers safe, our team reviews listings from sellers we haven\'t verified yet. They go live once approved.';
  }
  // Seller Terms checkbox: only shown until the seller has agreed to the current version.
  var termsRow = document.getElementById('sellTermsRow');
  if (termsRow) termsRow.style.display = (CURRENT_USER && CURRENT_USER.sellerTermsAccepted) ? 'none' : '';
  if (typeof prefillSellBusiness === 'function') prefillSellBusiness();
  if (!CURRENT_USER) return;
  var n = document.getElementById('fName'), p = document.getElementById('fPhone');
  if (n && !n.value && CURRENT_USER.name) n.value = CURRENT_USER.name;
  if (p && !p.value && CURRENT_USER.phone) p.value = CURRENT_USER.phone;
  var c = document.getElementById('fLocation'), w = document.getElementById('fWard');
  if (c && !c.value && CURRENT_USER.location) {
    var has = Array.prototype.some.call(c.options, function(o){ return o.value === CURRENT_USER.location; });
    if (has) c.value = CURRENT_USER.location;
  }
  if (w && !w.value && CURRENT_USER.ward) w.value = CURRENT_USER.ward;
}

/* ── HOME: live stats + prices (real data only, nothing hard-coded) ── */
function loadHomeStats() {
  fetch('/api/trpc/market.publicStats')
    .then(function(r){ return r.json(); })
    .then(function(d) {
      var st = d && d.result && d.result.data && d.result.data.json;
      // Nothing to show yet: hide the strip rather than advertise zeros.
      if (!st || (!st.farmers && !st.listings)) return;
      var set = function(id, v){ var e = document.getElementById(id); if (e) e.textContent = v; };
      set('statFarmers', Number(st.farmers || 0).toLocaleString());
      set('statListings', Number(st.listings || 0).toLocaleString());
      set('statCounties', Number(st.counties || 0).toLocaleString());
      var strip = document.getElementById('statsStrip');
      if (strip) strip.style.display = '';
    })
    .catch(function() { /* strip stays hidden rather than showing made-up numbers */ });
}
function loadHomePrices() {
  var el = document.getElementById('homePriceRows');
  if (!el) return;
  var section = document.getElementById('homePricesSection');
  // No recent prices: hide the whole section instead of showing an empty table.
  var hide = function(){ if (section) section.style.display = 'none'; };
  fetch('/api/trpc/prices.getTowns')
    .then(function(r){ return r.json(); })
    .then(function(d) {
      var towns = (d.result && d.result.data && d.result.data.json) || [];
      if (!towns.length) { hide(); return null; }
      var town = towns[0];
      return fetch('/api/trpc/prices.getByTown?input=' + encodeURIComponent(JSON.stringify({ json: { town: town } })))
        .then(function(r){ return r.json(); })
        .then(function(d2) {
          var rows = ((d2.result && d2.result.data && d2.result.data.json) || []).slice(0, 6);
          if (!rows.length) { hide(); return; }
          if (section) section.style.display = '';
          var note = document.getElementById('homePricesNote');
          if (note) note.textContent = town + ' · ' + priceDateLabel(rows[0].priceDate);
          el.innerHTML = rows.map(function(p) {
            var cls = p.trend === 'up' ? 'trend-up' : p.trend === 'down' ? 'trend-down' : 'trend-flat';
            var arrow = p.trend === 'up' ? '▲' : p.trend === 'down' ? '▼' : '→';
            return '<div class="price-row-item"><div class="price-crop">' + escChat(p.cropName) + '</div>' +
              '<div class="price-val">' + Number(p.wholesalePrice || 0) + '</div>' +
              '<div class="' + cls + '">' + arrow + ' ' + Math.abs(p.trendPercent || 0) + '%</div></div>';
          }).join('');
        });
    })
    .catch(hide);
}

/* ── INIT ── */
loadHomeStats();
loadHomePrices();
updateCart();
document.querySelectorAll('.buyer-location-sel').forEach(function(sel){ sel.value = BUYER_LOCATION; });
updateNearMeBanner();
initHeroSlides();
loadProducts();
loadNearbyFarmers();


/* ── Report a listing (goes to the admin Disputes list) ── */
var REPORT_LISTING_ID = null;
function openReportListing(listingId) {
  if (!CURRENT_USER) {
    showToast('Sign in to report a listing', 'info');
    enterApp();
    return;
  }
  REPORT_LISTING_ID = listingId;
  var p = (typeof PRODUCTS !== 'undefined' ? PRODUCTS : []).find(function(x){ return x.id === listingId; });
  var m = document.getElementById('reportModal');
  if (!m) {
    m = document.createElement('div');
    m.id = 'reportModal';
    m.innerHTML =
      '<div class="auth-overlay" onclick="closeReportListing()"></div>' +
      '<div class="auth-sheet">' +
        '<button class="auth-close" onclick="closeReportListing()" aria-label="Close">✕</button>' +
        '<div class="auth-logo"><svg class=ic aria-hidden=true style="width:26px;height:26px;color:#fff"><use href=#i-flag></use></svg></div>' +
        '<h2 class="auth-title">Report this listing</h2>' +
        '<p class="auth-sub" id="reportListingName"></p>' +
        '<div class="auth-field"><label>What\'s wrong?</label><select id="reportReason">' +
          '<option value="scam">Looks like a scam</option>' +
          '<option value="wrong_info">Wrong price, quantity or location</option>' +
          '<option value="bad_quality">Poor quality or not as described</option>' +
          '<option value="no_response">Seller doesn\'t respond</option>' +
          '<option value="other">Something else</option>' +
        '</select></div>' +
        '<div class="auth-field"><label>Details <span style="font-weight:400">(optional)</span></label><textarea id="reportDetails" rows="3" maxlength="500" placeholder="Tell us what happened"></textarea></div>' +
        '<button class="auth-submit" id="reportSubmitBtn" onclick="submitReportListing()">Send report</button>' +
        '<p class="auth-note">Our team reviews every report. Never pay a seller directly outside Shamba Sokoni.</p>' +
      '</div>';
    document.body.appendChild(m);
  }
  document.getElementById('reportListingName').textContent = p ? (p.name + ' from ' + p.farmer + ', ' + p.county) : '';
  document.getElementById('reportDetails').value = '';
  requestAnimationFrame(function(){ m.classList.add('open'); });
}
function closeReportListing() {
  var m = document.getElementById('reportModal');
  if (m) m.classList.remove('open');
}
function submitReportListing() {
  var btn = document.getElementById('reportSubmitBtn');
  btn.disabled = true; btn.textContent = 'Sending…';
  fetch('/api/trpc/market.reportListing', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: {
      listingId: REPORT_LISTING_ID,
      reason: document.getElementById('reportReason').value,
      details: document.getElementById('reportDetails').value.trim() || undefined
    } })
  })
  .then(function(r){ return r.json(); })
  .then(function(d){
    if (d.error) throw new Error(trpcErrorMessage(d.error) || 'Could not send report');
    closeReportListing();
    showToast('Thanks — our team will look into it', 'success');
  })
  .catch(function(err){ showToast(err.message || 'Could not send report', 'error'); })
  .then(function(){ btn.disabled = false; btn.textContent = 'Send report'; });
}


/* ── Seller verification (My Account) ──
   Farmers send their details once; the team checks them (calls the farmer
   and their reference) and approves in the admin panel. Only the last 4
   digits of the ID number are stored. */
var VERIFY_PHOTO = null;
function renderVerificationCard() {
  var body = document.getElementById('acctVerifyBody');
  if (!body || !CURRENT_USER) return;
  if (CURRENT_USER.verified) {
    body.innerHTML = '<div class="verify-status verify-ok"><svg class=ic aria-hidden=true><use href=#i-badge-check></use></svg><div><b>You\'re a verified seller.</b> Your listings go live straight away and show the Verified seller label.</div></div>';
    return;
  }
  fetch('/api/trpc/verification.myStatus')
    .then(function(r){ return r.json(); })
    .then(function(d){
      var st = (d.result && d.result.data && d.result.data.json) || { state: 'none' };
      if (st.state === 'verified' || st.state === 'approved') {
        body.innerHTML = '<div class="verify-status verify-ok"><svg class=ic aria-hidden=true><use href=#i-badge-check></use></svg><div><b>You\'re a verified seller.</b></div></div>';
      } else if (st.state === 'pending') {
        body.innerHTML = '<div class="verify-status verify-wait"><svg class=ic aria-hidden=true><use href=#i-timer></use></svg><div><b>Request received.</b> Our team will call you and your reference to confirm your details. Once approved, your listings go live straight away.</div></div>';
      } else {
        body.innerHTML = (st.state === 'rejected'
            ? '<div class="verify-status verify-no"><svg class=ic aria-hidden=true><use href=#i-circle-x></use></svg><div><b>Your last request wasn\'t approved.</b>' + (st.adminNote ? ' Reason: ' + escChat(st.adminNote) : '') + ' You can fix it and send it again below.</div></div>'
            : '<p class="acct-wa-hint" style="margin:0 0 12px">Get the <b>Verified seller</b> label: buyers trust it, your listings appear first in the shop, and they go live without waiting for review.</p>') +
          verificationFormHTML();
        var county = document.getElementById('vCounty'), src = document.getElementById('fLocation');
        if (county && src) county.innerHTML = src.innerHTML;
        var nm = document.getElementById('vFullName');
        if (nm && CURRENT_USER.name) nm.value = CURRENT_USER.name;
        if (county && CURRENT_USER.location) county.value = CURRENT_USER.location;
      }
    })
    .catch(function(){ body.innerHTML = '<p class="acct-wa-hint">Couldn\'t load your verification status right now.</p>'; });
}
function verificationFormHTML() {
  return '<div class="verify-form">' +
    '<div class="auth-field"><label>Full name (as on your ID)</label><input id="vFullName" maxlength="80" /></div>' +
    '<div class="auth-field"><label>National ID number</label><input id="vIdNumber" inputmode="numeric" maxlength="10" placeholder="e.g. 12345678" />' +
      '<small class="acct-wa-hint">We only keep the last 4 digits. We may ask to see your ID when we call.</small></div>' +
    '<div class="auth-field"><label>County</label><select id="vCounty"></select></div>' +
    '<div class="auth-field"><label>Ward or village</label><input id="vArea" maxlength="80" placeholder="e.g. Kabati" /></div>' +
    '<div class="auth-field"><label>Photo of your farm or produce</label>' +
      '<input type="file" accept="image/*" id="vPhotoInput" onchange="handleVerifyPhoto(this)" />' +
      '<img id="vPhotoPreview" alt="" style="display:none;margin-top:8px;max-width:180px;border-radius:10px" /></div>' +
    '<div class="auth-field"><label>What do you grow? <span style="font-weight:400">(optional)</span></label><input id="vFarmDesc" maxlength="400" placeholder="e.g. 2 acres of tomatoes and kale" /></div>' +
    '<div class="verify-ref-title">Someone who can vouch for you</div>' +
    '<div class="auth-field"><label>Their name</label><input id="vRefName" maxlength="80" /></div>' +
    '<div class="auth-field"><label>Who they are</label><select id="vRefRole">' +
      '<option>Chief or assistant chief</option><option>Co-op or farmer group official</option>' +
      '<option>Agricultural extension officer</option><option>Other community leader</option></select></div>' +
    '<div class="auth-field"><label>Their phone number</label><input type="tel" id="vRefPhone" placeholder="e.g. 0712 345 678" /></div>' +
    (CURRENT_USER && CURRENT_USER.sellerTermsAccepted ? '' : '<label class="terms-check" id="vTermsRow"><input type="checkbox" id="vAgreeTerms" /> <span>I agree to the <a href="/terms.html#sellers" target="_blank" rel="noopener">Seller Terms</a>: I am responsible for my produce and the orders I take, and Shamba Sokoni is not liable for them.</span></label>') +
    '<button class="btn-primary" id="vSubmitBtn" style="width:100%;height:46px;justify-content:center" onclick="submitVerification()"><svg class=ic aria-hidden=true><use href=#i-badge-check></use></svg> Send for verification</button>' +
  '</div>';
}
function handleVerifyPhoto(input) {
  var file = input.files && input.files[0];
  if (!file) return;
  var reader = new FileReader();
  reader.onload = function(ev) {
    compressImage(ev.target.result, 1000, 0.7).then(function(c) {
      VERIFY_PHOTO = c;
      var img = document.getElementById('vPhotoPreview');
      if (img) { img.src = c; img.style.display = ''; }
    });
  };
  reader.readAsDataURL(file);
}
function submitVerification() {
  var v = function(id){ return ((document.getElementById(id) || {}).value || '').trim(); };
  var idNum = v('vIdNumber').replace(/\s+/g, '');
  if (v('vFullName').length < 3) return showToast('Enter your full name', 'warn');
  if (!/^\d{6,10}$/.test(idNum)) return showToast('Enter your ID number (digits only)', 'warn');
  if (!v('vCounty')) return showToast('Choose your county', 'warn');
  if (!VERIFY_PHOTO) return showToast('Add a photo of your farm or produce', 'warn');
  if (v('vRefName').length < 3) return showToast('Enter the name of someone who can vouch for you', 'warn');
  if (!v('vRefPhone')) return showToast('Enter your reference\'s phone number', 'warn');
  var needTerms = !(CURRENT_USER && CURRENT_USER.sellerTermsAccepted);
  if (needTerms && !(document.getElementById('vAgreeTerms') || {}).checked) return showToast('Please tick the box to agree to the Seller Terms', 'warn');
  var btn = document.getElementById('vSubmitBtn');
  btn.disabled = true; btn.textContent = 'Sending…';
  fetch('/api/trpc/verification.submit', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: {
      fullName: v('vFullName'), idNumber: idNum, county: v('vCounty'), area: v('vArea') || undefined,
      farmPhoto: VERIFY_PHOTO, farmDescription: v('vFarmDesc') || undefined,
      referenceName: v('vRefName'), referenceRole: v('vRefRole'), referencePhone: v('vRefPhone'),
      acceptSellerTerms: needTerms ? true : undefined
    } })
  })
  .then(function(r){ return r.json(); })
  .then(function(d){
    if (d.error) throw new Error(trpcErrorMessage(d.error) || 'Could not send your request');
    VERIFY_PHOTO = null;
    if (CURRENT_USER) CURRENT_USER.sellerTermsAccepted = true;
    showToast('Request sent — we\'ll be in touch', 'success');
    renderVerificationCard();
  })
  .catch(function(err){
    showToast(err.message || 'Could not send your request', 'error');
    btn.disabled = false; btn.textContent = 'Send for verification';
  });
}


/* ── Units and types for listings ──
   Farmers sell by kg, but also by count: cobs, bunches, crates, bags...
   often several at a price ("3 cobs for KSh 50"). A listing stores the
   unit, the pack size and the price for one pack. */
var UNIT_PLURALS = { kg:'kg', piece:'pieces', cob:'cobs', bunch:'bunches', head:'heads', crate:'crates',
  '90 kg bag':'90 kg bags', '50 kg bag':'50 kg bags', debe:'debes', tray:'trays', dozen:'dozens' };
function unitName(unit, n) {
  unit = unit || 'kg';
  if (n === 1) return unit;
  return UNIT_PLURALS[unit] || (unit.slice(-1) === 's' ? unit : unit + 's');
}
// What the price is for: "kg", "crate", "3 cobs".
function priceUnitLabel(unit, packSize) {
  packSize = packSize || 1;
  return packSize > 1 ? packSize + ' ' + unitName(unit, packSize) : (unit || 'kg');
}
// "Maize (Green maize)" -> "Green maize"; "Beans" + "Dry" -> "Beans (Dry)".
function listingDisplayName(cropName, variety) {
  if (!variety) return cropName;
  var c = String(cropName || '').toLowerCase().replace(/(es|s)$/, '');
  return variety.toLowerCase().indexOf(c) >= 0 ? variety : cropName + ' (' + variety + ')';
}
var VARIETY_SUGGESTIONS = {
  'Maize': ['Green maize', 'Dry maize', 'Maize flour'],
  'Beans': ['Dry beans', 'Fresh beans', 'Rosecoco', 'Nyayo', 'Mwitemania'],
  'Banana': ['Ripe bananas', 'Green bananas (matoke)', 'Cooking bananas'],
  'Potato': ['Shangi', 'Dutch Robjin', 'Markies', 'Kenya Mpya'],
  'Tomato': ['Anna F1', 'Kilele F1', 'Rio Grande', 'Cherry tomatoes'],
  'Avocado': ['Hass', 'Fuerte', 'Local (kienyeji)'],
  'Onion': ['Red onion', 'White onion', 'Spring onion'],
  'Mango': ['Apple mango', 'Ngowe', 'Kent', 'Tommy Atkins'],
  'Cabbage': ['Gloria F1', 'Copenhagen', 'Red cabbage'],
  'Sukuma Wiki': ['Collard greens', 'Kale'],
  'Sweet Potato': ['Orange-fleshed', 'White-fleshed'],
  'Coffee': ['Cherry', 'Parchment', 'Mbuni'],
  'Tea': ['Green leaf'],
  'Pineapple': ['Smooth Cayenne', 'MD2'],
  'French Beans': ['Fine', 'Extra fine']
};
function updateVarietySuggestions() {
  var crop = (document.getElementById('fCrop') || {}).value || '';
  var list = document.getElementById('fVarietyList');
  if (!list) return;
  list.innerHTML = (VARIETY_SUGGESTIONS[crop] || []).map(function(v){ return '<option value="' + escChat(v) + '">'; }).join('');
  var input = document.getElementById('fVariety');
  if (input) input.placeholder = (VARIETY_SUGGESTIONS[crop] || ['e.g. Green maize, Dry maize']).slice(0, 2).join(', ');
}
function updateSellUnitLabels() {
  var unit = (document.getElementById('fUnit') || {}).value || 'kg';
  var packEl = document.getElementById('fPack');
  var pack = Math.max(1, Math.round(Number(packEl && packEl.value) || 1));
  var q = document.getElementById('fQtyLabel');
  if (q) q.textContent = 'How many ' + unitName(unit, 2) + ' do you have? *';
  var pu = document.getElementById('fPackUnit');
  if (pu) pu.textContent = unitName(unit, pack);
}



/* ── Location: "Use my location" ──
   Asked once after sign-in (and available on the Sell form and in My
   Account). The browser asks the person for permission; the server turns
   the position into a county and area and saves only those. */
function locAskedKey() { return 'ss-loc-asked-' + (CURRENT_USER ? CURRENT_USER.id : ''); }
function maybeAskLocation() {
  if (!CURRENT_USER || CURRENT_USER.location || !navigator.geolocation) return false;
  try { if (localStorage.getItem(locAskedKey())) return false; localStorage.setItem(locAskedKey(), '1'); } catch (e) {}
  var m = document.getElementById('locModal');
  if (!m) {
    m = document.createElement('div');
    m.id = 'locModal';
    m.innerHTML = [
      '<div class="auth-overlay" onclick="closeLocationPrompt()"></div>',
      '<div class="auth-sheet">',
        '<button class="auth-close" onclick="closeLocationPrompt()" aria-label="Close">✕</button>',
        '<div class="auth-logo"><svg class="ic" aria-hidden="true" style="width:26px;height:26px;color:#fff"><use href="#i-map-pin"></use></svg></div>',
        '<h2 class="auth-title">Use your location?</h2>',
        '<p class="auth-sub">We\'ll fill in your county and area for you, so selling is quicker and buyers nearby can find you. We only save your county and area, never your exact position.</p>',
        '<button class="auth-submit" id="locAllowBtn" onclick="closeLocationPrompt();useMyLocation()">Use my location</button>',
        '<div class="auth-forgot" onclick="closeLocationPrompt()">Not now</div>',
      '</div>'
    ].join('');
    document.body.appendChild(m);
  }
  requestAnimationFrame(function(){ m.classList.add('open'); });
  return true;
}
function closeLocationPrompt() {
  var m = document.getElementById('locModal');
  if (m) m.classList.remove('open');
}
function useMyLocation() {
  if (!CURRENT_USER) { showToast('Sign in first', 'info'); enterApp(); return; }
  if (!navigator.geolocation) { showToast('Location isn\'t available on this device. Please choose your county.', 'warn'); return; }
  showToast('Finding your location…', 'loading');
  navigator.geolocation.getCurrentPosition(function(pos) {
    fetch('/api/trpc/auth.setLocationFromCoords', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ json: { lat: pos.coords.latitude, lng: pos.coords.longitude } })
    })
    .then(function(r){ return r.json(); })
    .then(function(d){
      if (d.error) throw new Error(trpcErrorMessage(d.error) || 'Couldn\'t set your location');
      var res = (d.result && d.result.data && d.result.data.json) || {};
      CURRENT_USER.location = res.county;
      if (res.area) CURRENT_USER.ward = res.area;
      // Overwrite the Sell form's county/ward with the fresh result.
      var c = document.getElementById('fLocation'), w = document.getElementById('fWard');
      if (c) c.value = res.county;
      if (w && res.area) w.value = res.area;
      if (typeof BUYER_LOCATION !== 'undefined' && !BUYER_LOCATION && typeof setBuyerLocation === 'function') setBuyerLocation(res.county);
      var locEl = document.getElementById('acctLocation');
      if (locEl) locEl.textContent = res.county + (res.area ? ', ' + res.area : '');
      showToast('Location set: ' + res.county + (res.area ? ', ' + res.area : ''), 'success');
    })
    .catch(function(err){ showToast(err.message || 'Couldn\'t set your location', 'error'); });
  }, function(err) {
    showToast(err && err.code === 1
      ? 'Location permission was turned off. You can choose your county instead.'
      : 'Couldn\'t get your location. Please choose your county.', 'warn');
  }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 10 * 60 * 1000 });
}


/* ── My Listings (My Account) ──
   A seller can fix a mistake (edit amount, price, type...), mark produce
   sold or back on sale, or delete a listing posted by mistake. Delete
   hides it everywhere; the server keeps the record so past orders still
   show what was bought. */
var MY_LISTINGS = [];
var EDIT_LISTING_ID = null;
var EDIT_LISTING_PHOTO = null; // a new photo picked in the Edit popup
function renderEditListingPhoto(src) {
  var box = document.getElementById('elPhotoImg');
  box.innerHTML = src ? '<img src="' + escChat(src) + '" alt="">' : '<span>No photo</span>';
  document.getElementById('elPhotoBtnText').textContent = src ? 'Change photo' : 'Add photo';
}
function handleEditListingPhoto(input) {
  var file = input.files && input.files[0];
  input.value = '';
  if (!file || !/^image\//.test(file.type)) return;
  var reader = new FileReader();
  reader.onload = function(ev) {
    compressImage(ev.target.result, 900, 0.7).then(function(img) {
      return img.length > 390000 ? compressImage(img, 700, 0.55) : img;
    }).then(function(img) { EDIT_LISTING_PHOTO = img; renderEditListingPhoto(img); });
  };
  reader.readAsDataURL(file);
}
var LISTING_STATUS_LABELS = {
  active: ['Live', 'ml-live'], pending: ['Waiting for review', 'ml-wait'], rejected: ['Turned down', 'ml-off'],
  sold: ['Sold', 'ml-sold'], reserved: ['Reserved', 'ml-wait'], expired: ['Expired', 'ml-off']
};
function trpcMutation(path, input) {
  return fetch('/api/trpc/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: input })
  }).then(function(r){ return r.json(); }).then(function(d){
    if (d.error) throw new Error(trpcErrorMessage(d.error) || 'Something went wrong');
    return d.result && d.result.data && d.result.data.json;
  });
}
function openMyListings() {
  showPage('account');
  setTimeout(function(){
    var card = document.getElementById('acctListingsCard');
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 250);
}
function loadMyListingsCard() {
  var body = document.getElementById('acctListingsBody');
  if (!body) return;
  fetch('/api/trpc/market.myListings')
    .then(function(r){ return r.json(); })
    .then(function(d){
      MY_LISTINGS = (d && d.result && d.result.data && d.result.data.json) || [];
      renderMyListingsCard();
    })
    .catch(function(){ body.innerHTML = '<p class="acct-wa-hint">Couldn\'t load your listings. Pull to refresh and try again.</p>'; });
}
function renderMyListingsCard() {
  var body = document.getElementById('acctListingsBody');
  if (!body) return;
  if (!MY_LISTINGS.length) {
    body.innerHTML = '<p class="acct-wa-hint">You haven\'t listed any produce yet.</p>' +
      '<button class="btn-outline-green" style="width:100%;height:42px;justify-content:center;margin-top:8px" onclick="showPage(\'sell\')"><svg class=ic aria-hidden=true><use href=#i-plus></use></svg> Sell produce</button>';
    return;
  }
  body.innerHTML = '<p class="acct-wa-hint" style="margin-bottom:10px">Posted something by mistake or twice? Edit it or delete it here.</p>' +
    MY_LISTINGS.map(function(l){
      var st = LISTING_STATUS_LABELS[l.status] || [l.status, 'ml-off'];
      var unit = l.quantityUnit || 'kg', pack = l.packSize || 1;
      var img = (l.images && l.images[0])
        ? '<img class="ml-img" src="' + escChat(l.images[0]) + '" alt="">'
        : '<div class="ml-img ml-noimg"><svg class=ic aria-hidden=true><use href=#i-wheat></use></svg></div>';
      var acts = [];
      if (l.status !== 'rejected') acts.push('<button class="ml-btn" onclick="openEditListing(' + l.id + ')"><svg class=ic aria-hidden=true><use href=#i-pencil></use></svg> Edit</button>');
      if (l.status !== 'rejected') acts.push('<button class="ml-btn" onclick="openListingPhotos(' + l.id + ')"><svg class=ic aria-hidden=true><use href=#i-camera></use></svg> Photos (' + Math.min((l.images || []).length, 4) + '/4)</button>');
      if (l.status === 'active' || l.status === 'reserved') acts.push('<button class="ml-btn" onclick="setMyListingStatus(' + l.id + ',\'sold\')"><svg class=ic aria-hidden=true><use href=#i-circle-check></use></svg> Mark sold</button>');
      if (l.status === 'sold' || l.status === 'expired') acts.push('<button class="ml-btn" onclick="setMyListingStatus(' + l.id + ',\'active\')"><svg class=ic aria-hidden=true><use href=#i-refresh-cw></use></svg> Back on sale</button>');
      acts.push('<button class="ml-btn ml-del" onclick="deleteMyListing(' + l.id + ')"><svg class=ic aria-hidden=true><use href=#i-trash-2></use></svg> Delete</button>');
      return '<div class="ml-row">' + img +
        '<div class="ml-info">' +
          '<div class="ml-name">' + escChat(listingDisplayName(l.cropName, l.variety)) + ' <span class="ml-status ' + st[1] + '">' + escChat(st[0]) + '</span></div>' +
          '<div class="ml-meta">' + Number(l.quantity).toLocaleString() + ' ' + escChat(unitName(unit, l.quantity)) +
            ' · KSh ' + Number(l.expectedPrice).toLocaleString() + (pack > 1 ? ' for ' : '/') + escChat(priceUnitLabel(unit, pack)) +
            ' · ' + escChat(l.location || '') + '</div>' +
          ((l.images && l.images.length) || l.status === 'rejected' ? '' : '<div class="ml-meta ml-warn">No photo yet. Tap Photos to add one so buyers trust it.</div>') +
          '<div class="ml-meta">#' + l.id + (l.createdAt ? ' · posted ' + new Date(l.createdAt).toLocaleDateString('en-GB', { day:'numeric', month:'short' }) : '') + '</div>' +
          (l.stats && l.status !== 'rejected' ? '<div class="ml-stats">' +
            '<span title="Different people who opened it"><svg class=ic aria-hidden=true><use href=#i-eye></use></svg> <b>' + l.stats.views + '</b> view' + (l.stats.views === 1 ? '' : 's') + '</span>' +
            '<span title="Views in the last 7 days"><svg class=ic aria-hidden=true><use href=#i-trending-up></use></svg> <b>' + l.stats.viewsWeek + '</b> this week</span>' +
            '<span title="Buyers who saved it"><span aria-hidden=true>♥</span> <b>' + l.stats.saves + '</b> saved</span>' +
            (l.status === 'active' ? '<button class="ml-share" onclick="shareListing(' + l.id + ')"><svg class=ic aria-hidden=true><use href=#i-share-2></use></svg> Share</button>' : '') +
          '</div>' : '') +
          '<div class="ml-actions">' + acts.join('') + '</div>' +
        '</div></div>';
    }).join('');
}
function afterListingChange(msg) {
  showToast(msg, 'success');
  loadMyListingsCard();
  if (typeof loadProducts === 'function') loadProducts(); // keep Shop/Home in step
}
function setMyListingStatus(id, status) {
  trpcMutation('market.setMyListingStatus', { id: id, status: status })
    .then(function(){ afterListingChange(status === 'sold' ? 'Marked as sold — buyers can no longer order it' : 'Back on sale'); })
    .catch(function(e){ showToast(e.message, 'error'); });
}
function deleteMyListing(id) {
  var l = MY_LISTINGS.find(function(x){ return x.id === id; });
  var name = l ? listingDisplayName(l.cropName, l.variety) : 'this listing';
  if (!confirm('Delete ' + name + ' (#' + id + ')? Buyers will no longer see it. This can\'t be undone.')) return;
  trpcMutation('market.deleteMyListing', { id: id })
    .then(function(){ afterListingChange('Listing deleted'); })
    .catch(function(e){ showToast(e.message, 'error'); });
}
function openEditListing(id) {
  var l = MY_LISTINGS.find(function(x){ return x.id === id; });
  if (!l) return;
  EDIT_LISTING_ID = id;
  var m = document.getElementById('editListingModal');
  if (!m) {
    var unitOpts = ['kg','piece','cob','bunch','head','crate','90 kg bag','50 kg bag','debe','tray','dozen']
      .map(function(u){ return '<option value="' + u + '">' + u + '</option>'; }).join('');
    m = document.createElement('div');
    m.id = 'editListingModal';
    m.innerHTML =
      '<div class="auth-overlay" onclick="closeEditListing()"></div>' +
      '<div class="auth-sheet">' +
        '<button class="auth-close" onclick="closeEditListing()" aria-label="Close">✕</button>' +
        '<h2 class="auth-title">Edit listing</h2>' +
        '<p class="auth-sub" id="elName"></p>' +
        '<div class="el-photo"><div class="el-photo-img" id="elPhotoImg"></div><label class="ml-btn"><input type="file" accept="image/*" hidden onchange="handleEditListingPhoto(this)"><svg class=ic aria-hidden=true><use href=#i-camera></use></svg> <span id="elPhotoBtnText">Change photo</span></label></div>' +
        '<div class="auth-field"><label>Type / specification <span style="font-weight:400">(optional)</span></label><input id="elVariety" maxlength="40" list="elVarietyList" placeholder="e.g. Green maize"><datalist id="elVarietyList"></datalist></div>' +
        '<div class="el-row">' +
          '<div class="auth-field"><label>Quantity</label><input id="elQty" type="number" min="1" inputmode="decimal"></div>' +
          '<div class="auth-field"><label>Sold by</label><select id="elUnit" onchange="updateEditUnitLabel()">' + unitOpts + '</select></div>' +
        '</div>' +
        '<div class="auth-field"><label>Price</label><div class="el-price">KSh <input id="elPrice" type="number" min="1" inputmode="numeric"> for <input id="elPack" type="number" min="1" max="1000" inputmode="numeric" oninput="updateEditUnitLabel()"> <span id="elPackUnit">kg</span></div></div>' +
        '<div class="auth-field"><label>Location</label><input id="elLoc" maxlength="80"></div>' +
        '<div class="auth-field"><label>Description <span style="font-weight:400">(optional)</span></label><textarea id="elDesc" rows="2" maxlength="1000"></textarea></div>' +
        '<button class="auth-submit" id="elSaveBtn" onclick="saveEditListing()">Save changes</button>' +
      '</div>';
    document.body.appendChild(m);
  }
  document.getElementById('elName').textContent = l.cropName + ' · #' + l.id;
  EDIT_LISTING_PHOTO = null;
  renderEditListingPhoto((l.images && l.images[0]) || null);
  document.getElementById('elVariety').value = l.variety || '';
  document.getElementById('elVarietyList').innerHTML = (VARIETY_SUGGESTIONS[l.cropName] || []).map(function(v){ return '<option value="' + escChat(v) + '">'; }).join('');
  document.getElementById('elQty').value = l.quantity;
  var unitSel = document.getElementById('elUnit');
  var unit = l.quantityUnit || 'kg';
  if (![].some.call(unitSel.options, function(o){ return o.value === unit; })) unitSel.insertAdjacentHTML('beforeend', '<option value="' + escChat(unit) + '">' + escChat(unit) + '</option>');
  unitSel.value = unit;
  document.getElementById('elPrice').value = l.expectedPrice;
  document.getElementById('elPack').value = l.packSize || 1;
  document.getElementById('elLoc').value = l.location || '';
  document.getElementById('elDesc').value = l.description || '';
  updateEditUnitLabel();
  requestAnimationFrame(function(){ m.classList.add('open'); });
}
function updateEditUnitLabel() {
  var unit = document.getElementById('elUnit').value;
  var pack = Math.max(1, Math.round(Number(document.getElementById('elPack').value) || 1));
  document.getElementById('elPackUnit').textContent = unitName(unit, pack);
}
function closeEditListing() {
  var m = document.getElementById('editListingModal');
  if (m) m.classList.remove('open');
}
function saveEditListing() {
  var qty = Number(document.getElementById('elQty').value);
  var price = Number(document.getElementById('elPrice').value);
  var pack = Math.round(Number(document.getElementById('elPack').value) || 1);
  var loc = document.getElementById('elLoc').value.trim();
  if (!(qty > 0)) { showToast('Enter the quantity', 'warn'); return; }
  if (!(price > 0)) { showToast('Enter the price', 'warn'); return; }
  if (pack < 1 || pack > 1000) { showToast('The "for" number must be between 1 and 1000', 'warn'); return; }
  if (!loc) { showToast('Enter the location', 'warn'); return; }
  var btn = document.getElementById('elSaveBtn');
  btn.disabled = true; btn.textContent = 'Saving…';
  trpcMutation('market.updateMyListing', {
    id: EDIT_LISTING_ID,
    quantity: qty,
    quantityUnit: document.getElementById('elUnit').value,
    packSize: pack,
    variety: document.getElementById('elVariety').value.trim() || null,
    expectedPrice: price,
    location: loc,
    description: document.getElementById('elDesc').value.trim() || null,
    images: EDIT_LISTING_PHOTO ? [EDIT_LISTING_PHOTO] : undefined
  })
  .then(function(){ closeEditListing(); afterListingChange('Listing updated'); })
  .catch(function(e){ showToast(e.message, 'error'); })
  .then(function(){ btn.disabled = false; btn.textContent = 'Save changes'; });
}


/* ── Profile picture (My Account) ──
   Shown to buyers on Farmer Next Door, the farmer's shop page and their
   posts. The photo is cropped to a square and shrunk to a small JPEG in
   the browser before upload. */
function renderProfilePhoto() {
  var box = document.getElementById('acctPhoto');
  if (!box || !CURRENT_USER) return;
  var initial = (CURRENT_USER.name || '?').trim().charAt(0).toUpperCase();
  box.innerHTML = CURRENT_USER.avatar
    ? '<img src="' + escChat(CURRENT_USER.avatar) + '" alt="Your profile picture" referrerpolicy="no-referrer" onerror="this.outerHTML=\'<span>' + escChat(initial) + '</span>\'">'
    : '<span>' + escChat(initial) + '</span>';
  var rm = document.getElementById('acctPhotoRemove');
  if (rm) rm.style.display = CURRENT_USER.avatar ? '' : 'none';
  var ch = document.getElementById('acctPhotoChange');
  if (ch) ch.lastChild.textContent = CURRENT_USER.avatar ? ' Change photo' : ' Add photo';
}
function squareJpeg(dataUrl, size, quality) {
  return new Promise(function(resolve, reject) {
    var img = new Image();
    img.onload = function() {
      var side = Math.min(img.width, img.height);
      var c = document.createElement('canvas');
      c.width = c.height = Math.min(size, side);
      c.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = function() { reject(new Error('That file isn\'t a photo we can read. Try a JPG or PNG.')); };
    img.src = dataUrl;
  });
}
function handleProfilePhoto(input) {
  var file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  if (!/^image\//.test(file.type)) { showToast('Please choose a photo', 'warn'); return; }
  var reader = new FileReader();
  reader.onload = function(ev) {
    showToast('Uploading photo…', 'loading');
    squareJpeg(ev.target.result, 320, 0.82)
      .then(function(img) { return trpcMutation('auth.updateAvatar', { image: img }); })
      .then(function(res) {
        CURRENT_USER.avatar = res && res.avatar;
        renderProfilePhoto(); renderAuthState();
        showToast('Profile picture updated', 'success');
      })
      .catch(function(e) { showToast(e.message || 'Could not upload photo', 'error'); });
  };
  reader.readAsDataURL(file);
}
function removeProfilePhoto() {
  if (!confirm('Remove your profile picture?')) return;
  trpcMutation('auth.updateAvatar', { image: null })
    .then(function() {
      CURRENT_USER.avatar = null;
      renderProfilePhoto(); renderAuthState();
      showToast('Profile picture removed', 'success');
    })
    .catch(function(e) { showToast(e.message || 'Could not remove photo', 'error'); });
}


/* ── Farmer Updates notifications ──
   A red count on the Farmer Updates button shows posts made since you last
   opened it, and a short pop-up says who just posted. "Last opened" is
   kept on this device. First visit counts the last 24 hours. */
var FEED_SEEN_KEY = 'ss_feed_seen';
var FEED_PREV_SEEN = null;   // when the panel was opened, the previous "seen" time (for "New" tags)
var FEED_UNREAD = 0;
var FEED_LAST_NOTIFIED_ID = null;
var FEED_CHECKED_ONCE = false;
function feedSeenAt() {
  var v = null;
  try { v = localStorage.getItem(FEED_SEEN_KEY); } catch (e) {}
  if (!v || isNaN(new Date(v).getTime())) {
    v = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    try { localStorage.setItem(FEED_SEEN_KEY, v); } catch (e) {}
  }
  return v;
}
// Called when the Farmer Updates panel opens: everything is now read.
function markFeedSeen() {
  var pop = document.getElementById('feedPopup');
  if (pop) pop.classList.remove('show');
  FEED_PREV_SEEN = feedSeenAt();
  try { localStorage.setItem(FEED_SEEN_KEY, new Date().toISOString()); } catch (e) {}
  setFeedBadge(0);
}
function setFeedBadge(n) {
  FEED_UNREAD = n;
  // Phones have no floating button; the count shows on More and in its menu.
  document.querySelectorAll('.feed-count').forEach(function(c) {
    c.textContent = n > 9 ? '9+' : String(n || '');
    c.hidden = !n;
  });
  var fab = document.getElementById('farmerFeedFab');
  if (!fab) return;
  var b = fab.querySelector('.fab-badge');
  if (!n) { if (b) b.remove(); fab.setAttribute('aria-label', 'Farmer Updates'); return; }
  if (!b) { b = document.createElement('span'); b.className = 'fab-badge'; fab.appendChild(b); }
  b.textContent = n > 9 ? '9+' : String(n);
  fab.setAttribute('aria-label', 'Farmer Updates, ' + n + ' new');
}
function feedPanelOpen() {
  var panel = document.getElementById('farmerFeedPanel');
  return !!(panel && panel.classList.contains('open'));
}
function checkFeedUnread() {
  // Reading the panel right now: keep "seen" current, but leave this visit's "New" tags in place.
  if (feedPanelOpen()) { try { localStorage.setItem(FEED_SEEN_KEY, new Date().toISOString()); } catch (e) {} setFeedBadge(0); return; }
  var input = encodeURIComponent(JSON.stringify({ json: { after: feedSeenAt() } }));
  fetch('/api/trpc/farmerPosts.newSince?input=' + input)
    .then(function(r) { return r.json(); })
    .then(function(d) {
      var res = d && d.result && d.result.data && d.result.data.json;
      if (!res) return;
      var grew = res.count > FEED_UNREAD;
      setFeedBadge(res.count);
      // Pop-up for posts that arrive while the page is open (not for the
      // backlog found when the page first loads).
      if (FEED_CHECKED_ONCE && grew && res.latest && res.latest.id !== FEED_LAST_NOTIFIED_ID) {
        showFeedPopup(res.latest);
      }
      if (res.latest) FEED_LAST_NOTIFIED_ID = res.latest.id;
      FEED_CHECKED_ONCE = true;
    })
    .catch(function() {});
}
function showFeedPopup(latest) {
  var el = document.getElementById('feedPopup');
  if (!el) {
    el = document.createElement('button');
    el.id = 'feedPopup';
    el.type = 'button';
    el.onclick = function() { el.classList.remove('show'); openFarmerFeedFab(); };
    document.body.appendChild(el);
  }
  el.innerHTML = '<svg class=ic aria-hidden=true><use href=#i-bell></use></svg><span><b>' + escChat(latest.farmerName) + '</b> posted an update' +
    (latest.snippet ? ': ' + escChat(latest.snippet) : '') + '</span>';
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(function() { el.classList.remove('show'); }, 7000);
}
(function startFeedNotifications() {
  setTimeout(checkFeedUnread, 2500);
  setInterval(function() { if (document.visibilityState === 'visible') checkFeedUnread(); }, 60000);
  document.addEventListener('visibilitychange', function() { if (document.visibilityState === 'visible') checkFeedUnread(); });
})();


/* ── "Seen by N people" on Farmer Updates ──
   When the feed is open, tell the server which posts were shown. Each
   person counts once per post: by account when signed in, otherwise by a
   random id kept on this device (not linked to who they are). */
var POSTS_REPORTED_SEEN = {};
function deviceViewerId() {
  var k = 'ss_device_id', v = null;
  try { v = localStorage.getItem(k); } catch (e) {}
  if (!v) {
    v = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
      : 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
    try { localStorage.setItem(k, v); } catch (e) {}
  }
  return v;
}
function reportPostsSeen(posts) {
  if (!feedPanelOpen()) return;
  var ids = posts.filter(function(p) {
    return !POSTS_REPORTED_SEEN[p.id] && !(CURRENT_USER && p.farmerId === CURRENT_USER.id);
  }).map(function(p) { return p.id; }).slice(0, 50);
  if (!ids.length) return;
  ids.forEach(function(id) { POSTS_REPORTED_SEEN[id] = true; });
  fetch('/api/trpc/farmerPosts.markSeen', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: { ids: ids, deviceId: deviceViewerId() } })
  }).catch(function() { ids.forEach(function(id) { delete POSTS_REPORTED_SEEN[id]; }); });
}


/* ── Phone notifications (Web Push) ──
   Turned on per phone from My Account or the Farmer Updates panel; the
   browser asks permission only when the person taps the button. Android
   (Chrome, Samsung) works in the browser; iPhone only once the site is
   added to the Home Screen (iOS 16.4+). */
var PUSH_PREFS_KEY = 'ss_push_prefs';
var SW_REG = null;
function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}
function isIos() { return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
function isStandalone() { return navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches); }
function swRegistration() {
  if (!SW_REG) SW_REG = navigator.serviceWorker.register('/sw.js').then(function() { return navigator.serviceWorker.ready; });
  return SW_REG;
}
function pushPrefs() {
  try { var p = JSON.parse(localStorage.getItem(PUSH_PREFS_KEY) || '{}'); return { feed: p.feed !== false, orders: p.orders !== false }; }
  catch (e) { return { feed: true, orders: true }; }
}
function b64ToBytes(b64) {
  var pad = '='.repeat((4 - b64.length % 4) % 4);
  var raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  var out = new Uint8Array(raw.length);
  for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
function currentPushSubscription() {
  if (!pushSupported() || Notification.permission !== 'granted') return Promise.resolve(null);
  return swRegistration().then(function(reg) { return reg.pushManager.getSubscription(); });
}
function sendSubscription(sub) {
  var j = sub.toJSON(), prefs = pushPrefs();
  return trpcMutation('push.subscribe', { endpoint: j.endpoint, keys: j.keys, feed: prefs.feed, orders: prefs.orders });
}
function enablePush() {
  if (!pushSupported()) { renderPushCard(); return; }
  Notification.requestPermission().then(function(perm) {
    if (perm !== 'granted') { renderPushCard(); renderFeedPushBtn(); showToast(perm === 'denied' ? 'Notifications are blocked for this site in your browser settings' : 'Notifications not turned on', 'warn'); return; }
    return Promise.all([swRegistration(), fetch('/api/trpc/push.publicKey').then(function(r) { return r.json(); })])
      .then(function(res) {
        var reg = res[0], key = res[1] && res[1].result && res[1].result.data && res[1].result.data.json && res[1].result.data.json.publicKey;
        if (!key) throw new Error('Notifications are not available right now');
        return reg.pushManager.getSubscription().then(function(old) {
          return old || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
        });
      })
      .then(sendSubscription)
      .then(function() { showToast('Notifications are on for this phone', 'success'); renderPushCard(); renderFeedPushBtn(); });
  }).catch(function(e) { showToast((e && e.message) || 'Could not turn on notifications', 'error'); renderPushCard(); });
}
function disablePush() {
  currentPushSubscription().then(function(sub) {
    if (!sub) return;
    var endpoint = sub.endpoint;
    return sub.unsubscribe().then(function() { return trpcMutation('push.unsubscribe', { endpoint: endpoint }); });
  }).then(function() { showToast('Notifications turned off', 'info'); renderPushCard(); renderFeedPushBtn(); })
    .catch(function() { showToast('Could not turn off notifications', 'error'); });
}
function setPushPref(name, on) {
  var p = pushPrefs(); p[name] = on;
  try { localStorage.setItem(PUSH_PREFS_KEY, JSON.stringify(p)); } catch (e) {}
  currentPushSubscription().then(function(sub) { if (sub) return sendSubscription(sub); })
    .then(function() { showToast('Saved', 'success'); }).catch(function() {});
}
// Re-send on every visit and after sign-in/out, so the server knows whose
// phone this is (order notices go to the signed-in farmer).
function syncPushSubscription() {
  currentPushSubscription().then(function(sub) { if (sub) return sendSubscription(sub); }).catch(function() {});
}
function renderPushCard() {
  var body = document.getElementById('acctPushBody');
  if (!body) return;
  if (!pushSupported()) {
    body.innerHTML = isIos() && !isStandalone()
      ? '<p class="acct-wa-hint">On iPhone, add Shamba Sokoni to your Home Screen first: tap the Share button <b>⬆</b> in Safari, then <b>Add to Home Screen</b>. Open it from there and come back here to turn notifications on.</p>'
      : '<p class="acct-wa-hint">This browser can\'t show notifications. Try Chrome on Android.</p>';
    return;
  }
  if (Notification.permission === 'denied') {
    body.innerHTML = '<p class="acct-wa-hint">Notifications are blocked for this site. To allow them, tap the lock or ⓘ icon next to the web address, open <b>Permissions</b> or <b>Site settings</b>, and allow Notifications.</p>';
    return;
  }
  currentPushSubscription().then(function(sub) {
    var prefs = pushPrefs();
    if (!sub) {
      body.innerHTML = '<p class="acct-wa-hint" style="margin-bottom:10px">Get a notification on this phone when farmers post updates' + (CURRENT_USER ? ' and when someone orders your produce' : '') + ', even when the site is closed.</p>' +
        '<button class="btn-primary" style="width:100%;height:46px;justify-content:center" onclick="enablePush()"><svg class=ic aria-hidden=true><use href=#i-bell></use></svg> Turn on notifications</button>';
      return;
    }
    body.innerHTML =
      '<div class="push-on"><svg class=ic aria-hidden=true><use href=#i-circle-check></use></svg> On for this phone</div>' +
      '<label class="push-pref"><input type="checkbox" ' + (prefs.feed ? 'checked' : '') + ' onchange="setPushPref(\'feed\', this.checked)"> New Farmer Updates posts</label>' +
      (CURRENT_USER ? '<label class="push-pref"><input type="checkbox" ' + (prefs.orders ? 'checked' : '') + ' onchange="setPushPref(\'orders\', this.checked)"> New orders for my produce</label>' : '') +
      '<button class="ml-btn" style="margin-top:8px" onclick="disablePush()">Turn off</button>';
  });
}
// "Notify me" button in the Farmer Updates panel, shown until notifications are on.
function renderFeedPushBtn() {
  var btn = document.getElementById('feedPushBtn');
  if (!btn) return;
  if (!pushSupported() || Notification.permission === 'denied') { btn.style.display = 'none'; return; }
  currentPushSubscription().then(function(sub) { btn.style.display = sub ? 'none' : ''; });
}
// Links from a notification: /?open=updates or /?open=orders
function handleOpenParam() {
  var params = new URLSearchParams(location.search);
  var open = params.get('open');
  if (!open) return;
  params.delete('open');
  history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : '') + location.hash);
  if (open === 'updates' && typeof openFarmerFeedFab === 'function') openFarmerFeedFab();
  if (open === 'orders' && typeof showPage === 'function') showPage('orders');
  if (open === 'alerts' && typeof openCropAlerts === 'function') openCropAlerts();
}
window.addEventListener('load', function() {
  setTimeout(handleOpenParam, 300);
  if (pushSupported() && Notification.permission === 'granted') setTimeout(syncPushSubscription, 4000);
});
