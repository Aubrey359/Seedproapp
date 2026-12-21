/* ── Near me: distance-based "who's closest" for Farmer Next Door and Shop.
   The buyer's position is either their phone's GPS (kept in this browser
   tab only — never sent to the server) or the centre of the county they
   picked. A farmer's position is their mapped farm (rounded to ~1 km by
   the server) or, failing that, their county's main town. Distances that
   rest on a county centre are shown as approximate. ── */

// Main town of each county — good enough for "how far roughly".
var COUNTY_CENTERS = {
  'baringo':[0.49,35.74],'bomet':[-0.78,35.34],'bungoma':[0.56,34.56],'busia':[0.46,34.11],
  'elgeyomarakwet':[0.67,35.51],'embu':[-0.54,37.45],'garissa':[-0.45,39.65],'homabay':[-0.53,34.46],
  'isiolo':[0.35,37.58],'kajiado':[-1.85,36.78],'kakamega':[0.28,34.75],'kericho':[-0.37,35.28],
  'kiambu':[-1.17,36.83],'kilifi':[-3.63,39.85],'kirinyaga':[-0.50,37.28],'kisii':[-0.68,34.77],
  'kisumu':[-0.09,34.77],'kitui':[-1.37,38.01],'kwale':[-4.17,39.45],'laikipia':[0.02,37.07],
  'lamu':[-2.27,40.90],'machakos':[-1.52,37.26],'makueni':[-1.78,37.63],'mandera':[3.94,41.86],
  'marsabit':[2.33,37.99],'meru':[0.05,37.65],'migori':[-1.06,34.47],'mombasa':[-4.04,39.67],
  'muranga':[-0.72,37.15],'nairobi':[-1.29,36.82],'nakuru':[-0.30,36.07],'nandi':[0.20,35.10],
  'narok':[-1.08,35.87],'nyamira':[-0.57,34.94],'nyandarua':[-0.27,36.38],'nyeri':[-0.42,36.95],
  'samburu':[1.10,36.70],'siaya':[0.06,34.29],'taitataveta':[-3.40,38.56],'tanariver':[-1.50,40.03],
  'tharakanithi':[-0.33,37.65],'transnzoia':[1.02,35.00],'turkana':[3.12,35.60],'uasingishu':[0.51,35.27],
  'vihiga':[0.08,34.72],'wajir':[1.75,40.06],'westpokot':[1.24,35.11]
};
var COUNTY_NAMES = {};
document.querySelectorAll('.buyer-location-sel option').forEach(function(o){
  if (o.value) COUNTY_NAMES[nmKey(o.value)] = o.value;
});

function nmKey(s) { return String(s || '').toLowerCase().replace(/county/g, '').replace(/[^a-z]/g, ''); }

function countyCenter(name) {
  var k = nmKey(name);
  if (!k) return null;
  if (COUNTY_CENTERS[k]) return { lat: COUNTY_CENTERS[k][0], lng: COUNTY_CENTERS[k][1] };
  // "Nakuru Town", "Eldoret, Uasin Gishu" and the like.
  for (var c in COUNTY_CENTERS) if (k.indexOf(c) >= 0) return { lat: COUNTY_CENTERS[c][0], lng: COUNTY_CENTERS[c][1] };
  return null;
}

var BUYER_GPS = (function(){
  try { var g = JSON.parse(sessionStorage.getItem('sp_buyer_gps') || 'null'); return g && isFinite(g.lat) && isFinite(g.lng) ? g : null; }
  catch(e){ return null; }
})();
var BUYER_RADIUS = (function(){ try { return Number(localStorage.getItem('sp_buyer_radius')) || 0; } catch(e){ return 0; } })();

// Where distances are measured from, or null when the buyer hasn't said.
function buyerOrigin() {
  if (BUYER_GPS) return { lat: BUYER_GPS.lat, lng: BUYER_GPS.lng, exact: true };
  var c = typeof BUYER_LOCATION !== 'undefined' && BUYER_LOCATION ? countyCenter(BUYER_LOCATION) : null;
  return c ? { lat: c.lat, lng: c.lng, exact: false } : null;
}

function kmBetween(a, b) {
  var R = 6371, toR = Math.PI / 180;
  var dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR;
  var s = Math.sin(dLat/2) * Math.sin(dLat/2) + Math.cos(a.lat*toR) * Math.cos(b.lat*toR) * Math.sin(dLng/2) * Math.sin(dLng/2);
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

// { km, approx, sameCounty } for a farmer or listing, or null if unknown.
function nearInfo(county, lat, lng) {
  var o = buyerOrigin();
  if (!o) return null;
  var p = (lat != null && lng != null && isFinite(lat) && isFinite(lng)) ? { lat: Number(lat), lng: Number(lng), exact: true } : null;
  if (!p) { var c = countyCenter(county); if (c) p = { lat: c.lat, lng: c.lng, exact: false }; }
  if (!p) return null;
  var same = typeof BUYER_LOCATION !== 'undefined' && BUYER_LOCATION && nmKey(county) === nmKey(BUYER_LOCATION);
  // A county centre says nothing about distance inside that same county.
  if (!p.exact && same) return { km: 0, approx: true, sameCounty: true };
  return { km: kmBetween(o, p), approx: !(p.exact && o.exact), sameCounty: !!same };
}

function nearLabel(info) {
  if (!info) return '';
  if (info.approx && info.km === 0 && info.sameCounty) return 'In your county';
  var km = info.km;
  var txt = km < 1 ? 'Under 1 km' : km < 10 ? (Math.round(km * 10) / 10) + ' km' : Math.round(km) + ' km';
  return (info.approx && km >= 1 ? '~' : '') + txt + ' away';
}

function nearTagHTML(info) {
  var t = nearLabel(info);
  if (!t) return '';
  var close = info.km <= 15 || info.sameCounty;
  return '<span class="near-me-tag' + (close ? '' : ' far') + '">' + t + '</span>';
}

// Inside the chosen radius? Same-county items always pass when the
// distance only comes from county centres, since we can't tell better.
function withinRadius(info) {
  if (!BUYER_RADIUS) return true;
  if (!info) return false;
  if (info.approx && info.sameCounty) return true;
  return info.km <= BUYER_RADIUS;
}

// Stable sort by distance; unknown distances go last.
function sortByNearness(list, infoOf) {
  return list
    .map(function(x, i){ var n = infoOf(x); return { x: x, i: i, d: n ? n.km : Infinity }; })
    .sort(function(a, b){ return a.d !== b.d ? a.d - b.d : a.i - b.i; })
    .map(function(o){ return o.x; });
}

function nearestCounty(pt) {
  var best = null, bestKm = Infinity;
  for (var k in COUNTY_CENTERS) {
    var d = kmBetween(pt, { lat: COUNTY_CENTERS[k][0], lng: COUNTY_CENTERS[k][1] });
    if (d < bestKm) { bestKm = d; best = k; }
  }
  return best ? (COUNTY_NAMES[best] || '') : '';
}

function findNearMe(btn) {
  if (!navigator.geolocation) { showToast('Your browser can\'t share its location. Pick your county instead.', 'error'); return; }
  var label = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Finding you…'; }
  navigator.geolocation.getCurrentPosition(function(pos){
    if (btn) { btn.disabled = false; btn.innerHTML = label; }
    var pt = { lat: Math.round(pos.coords.latitude * 1000) / 1000, lng: Math.round(pos.coords.longitude * 1000) / 1000 };
    if (pt.lat < -4.9 || pt.lat > 5.1 || pt.lng < 33.8 || pt.lng > 42.0) {
      showToast('You seem to be outside Kenya. Pick a county instead.', 'error');
      return;
    }
    BUYER_GPS = pt;
    try { sessionStorage.setItem('sp_buyer_gps', JSON.stringify(pt)); } catch(e){}
    var county = nearestCounty(pt);
    // setBuyerLocation clears the GPS point when the county changes by hand,
    // so set the county first, then put the point back.
    if (county && typeof setBuyerLocation === 'function') setBuyerLocation(county, true);
    else refreshNearMe();
    showToast('Showing sellers closest to you first', 'success');
  }, function(err){
    if (btn) { btn.disabled = false; btn.innerHTML = label; }
    showToast(err && err.code === 1 ? 'Location is blocked. Allow it in your browser, or pick your county.' : 'Couldn\'t find your location. Pick your county instead.', 'error');
  }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 });
}

function clearMyLocation() {
  BUYER_GPS = null;
  try { sessionStorage.removeItem('sp_buyer_gps'); } catch(e){}
}

function setBuyerRadius(v) {
  BUYER_RADIUS = Number(v) || 0;
  try { localStorage.setItem('sp_buyer_radius', String(BUYER_RADIUS)); } catch(e){}
  document.querySelectorAll('.buyer-radius-sel').forEach(function(s){ s.value = String(BUYER_RADIUS); });
  if (BUYER_RADIUS && !buyerOrigin()) showToast('Pick your county or tap "Near me" so we know where to measure from', 'info');
  refreshNearMe();
}

function refreshNearMe() {
  document.querySelectorAll('.near-me-btn').forEach(function(b){ b.classList.toggle('on', !!BUYER_GPS); });
  if (typeof updateNearMeBanner === 'function') updateNearMeBanner();
  if (typeof renderNearbyFarmers === 'function') renderNearbyFarmers();
  if (typeof renderFarmersPage === 'function') renderFarmersPage();
  if (typeof productsLoaded !== 'undefined' && productsLoaded && typeof loadProducts === 'function') loadProducts();
}

document.querySelectorAll('.buyer-radius-sel').forEach(function(s){ s.value = String(BUYER_RADIUS); });
document.querySelectorAll('.near-me-btn').forEach(function(b){ b.classList.toggle('on', !!BUYER_GPS); });
