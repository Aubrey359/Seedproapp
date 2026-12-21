/* ── Growth features ─────────────────────────────────────────
   • Shareable listing links (/l/<id>) and a Share button on listings
   • Counting listing views for sellers' stats
   • "Rate your order" links from notifications (/?open=rate&order=<id>)
   • Crop alerts: "tell me when <crop> is listed near me"
   ───────────────────────────────────────────────────────────── */

function gEsc(s) { return typeof escChat === 'function' ? escChat(s) : String(s == null ? '' : s); }
function gIcon(n) { return '<svg class=ic aria-hidden=true><use href=#i-' + n + '></use></svg>'; }

// Waits for something to become true (checked every 200 ms), up to a limit.
function gWaitFor(test, ms) {
  return new Promise(function(resolve){
    var t0 = Date.now();
    (function tick(){
      var v = null; try { v = test(); } catch(e){}
      if (v) return resolve(v);
      if (Date.now() - t0 > ms) return resolve(null);
      setTimeout(tick, 200);
    })();
  });
}

/* ── Listing sheet: count the view, add Share and Alert buttons ── */
var G_VIEWED = {};
(function(){
  if (typeof openListingSheet !== 'function') return;
  var orig = openListingSheet;
  window.openListingSheet = function(id) {
    orig(id);
    var p = (typeof PRODUCTS !== 'undefined' ? PRODUCTS : []).find(function(x){ return x.id === id; });
    if (!p) return;
    if (!G_VIEWED[id]) {
      G_VIEWED[id] = 1;
      fetch('/api/trpc/market.recordView', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ json: { listingId: id } }) }).catch(function(){});
    }
    var acts = document.querySelector('#lsBody .ls-actions');
    if (acts && !acts.querySelector('.ls-share')) {
      acts.insertAdjacentHTML('beforeend',
        '<button class="ls-share" title="Share this listing" aria-label="Share this listing" onclick="shareListing(' + id + ')">' + gIcon('share-2') + '</button>');
      acts.insertAdjacentHTML('afterend',
        '<button class="ls-alert-link" data-crop="' + gEsc(p.crop || p.name) + '" onclick="closeListingSheet();openCropAlerts(this.getAttribute(\'data-crop\'))">' + gIcon('bell') + ' Alert me when more ' + gEsc(p.crop || p.name) + ' is listed near me</button>');
    }
  };
})();

function listingShareUrl(id) { return 'https://shambasokoni.com/l/' + id; }

function shareListing(id) {
  var p = (typeof PRODUCTS !== 'undefined' ? PRODUCTS : []).find(function(x){ return x.id === id; }) || {};
  var url = listingShareUrl(id);
  var text = (p.name || 'Fresh produce') + (p.price ? ' – KSh ' + Number(p.price).toLocaleString() + '/' + (p.unit || '') : '') + (p.county ? ' in ' + p.county : '') + ' on Shamba Sokoni';
  if (navigator.share) {
    navigator.share({ title: p.name || 'Shamba Sokoni', text: text, url: url }).catch(function(){});
    return;
  }
  window.open('https://wa.me/?text=' + encodeURIComponent(text + '\n' + url), '_blank', 'noopener');
}

/* ── Opening a listing from a shared link (/l/<id>) ── */
(function(){
  var id = window.SS_OPEN_LISTING;
  if (!id) return;
  gWaitFor(function(){ return typeof productsLoaded !== 'undefined' && productsLoaded; }, 15000).then(function(ok){
    if (!ok) return;
    var found = (PRODUCTS || []).some(function(x){ return x.id === id; });
    if (found) openListingSheet(id);
    else if (typeof showToast === 'function') showToast('This listing has been sold or removed. Here is what else is on sale.', 'info');
  });
})();

/* ── "Rate your order" links ── */
function openRateFromLink(orderId) {
  gWaitFor(function(){ return typeof CURRENT_USER !== 'undefined' && CURRENT_USER; }, 5000).then(function(user){
    if (!user) { if (typeof askSignIn === 'function') askSignIn(); return; }
    showPage('orders');
    gWaitFor(function(){
      return document.querySelector('.order-rate-btn[data-order-id="' + orderId + '"]') ||
        (document.querySelector('#ordersList .order-card') && !document.querySelector('#ordersList .ss-inline-load') ? 'done' : null);
    }, 10000).then(function(btn){
      if (btn && btn !== 'done') btn.click();
      else if (btn === 'done') showToast('Thanks — you already rated this order', 'info');
    });
  });
}
(function(){
  var params = new URLSearchParams(location.search);
  if (params.get('open') !== 'rate') return;
  var id = Number(params.get('order'));
  params.delete('open'); params.delete('order');
  history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : '') + location.hash);
  if (id) setTimeout(function(){ openRateFromLink(id); }, 400);
})();

/* ── Crop alerts ── */
var CROP_ALERTS = [];

function openCropAlerts(prefill) {
  if (typeof CURRENT_USER === 'undefined' || !CURRENT_USER) { if (typeof askSignIn === 'function') askSignIn(); return; }
  var m = document.getElementById('cropAlertModal');
  if (m) m.remove();
  m = document.createElement('div');
  m.id = 'cropAlertModal';
  var near = typeof BUYER_GPS !== 'undefined' && BUYER_GPS;
  var county = (typeof BUYER_LOCATION !== 'undefined' && BUYER_LOCATION) || (CURRENT_USER && CURRENT_USER.location) || '';
  var counties = [].slice.call(document.querySelectorAll('.buyer-location-sel')[0] ? document.querySelectorAll('.buyer-location-sel')[0].options : [])
    .filter(function(o){ return o.value; }).map(function(o){ return o.value; });
  var crops = typeof cpGroups === 'function' ? [].concat.apply([], cpGroups().map(function(g){ return g[1]; })) : [];
  m.innerHTML = '<div class="mpesa-overlay" onclick="closeCropAlerts()"></div>' +
    '<div class="mpesa-sheet ca-sheet" role="dialog" aria-labelledby="caTitle">' +
      '<button class="auth-close" onclick="closeCropAlerts()" aria-label="Close">✕</button>' +
      '<h2 class="auth-title" id="caTitle">' + gIcon('bell') + ' Crop alerts</h2>' +
      '<p class="auth-sub">We\'ll message you the moment a farmer near you lists it — on WhatsApp and as a phone notification.</p>' +
      '<label class="ca-lbl" for="caCrop">What are you looking for?</label>' +
      '<input class="auth-input" id="caCrop" list="caCropList" maxlength="40" placeholder="e.g. Avocado, Maize, Dorper sheep" value="' + gEsc(prefill || '') + '">' +
      '<datalist id="caCropList">' + crops.map(function(c){ return '<option value="' + gEsc(c) + '">'; }).join('') + '</datalist>' +
      '<label class="ca-lbl" for="caRadius">How far?</label>' +
      '<select class="auth-input" id="caRadius">' +
        '<option value="10">Within 10 km</option><option value="25" selected>Within 25 km</option><option value="50">Within 50 km</option>' +
        '<option value="100">Within 100 km</option><option value="0">Anywhere in Kenya</option></select>' +
      '<label class="ca-lbl" for="caCounty">Measured from</label>' +
      '<div class="ca-from">' +
        '<select class="auth-input" id="caCounty"><option value="">Choose your county</option>' +
          counties.map(function(c){ return '<option' + (c === county ? ' selected' : '') + '>' + gEsc(c) + '</option>'; }).join('') + '</select>' +
        '<button type="button" class="near-me-btn' + (near ? ' on' : '') + '" id="caNear" onclick="caUseNearMe(this)">' + gIcon('map-pin') + (near ? ' Using my location' : ' Near me') + '</button>' +
      '</div>' +
      '<button class="auth-submit" id="caSave" onclick="saveCropAlert()">' + gIcon('bell') + ' Create alert</button>' +
      '<p class="ca-note" id="caPushNote"></p>' +
      '<div class="ca-list" id="caList"><p class="ca-note">Loading your alerts…</p></div>' +
    '</div>';
  document.body.appendChild(m);
  caRenderPushNote();
  loadCropAlerts();
  setTimeout(function(){ var i = document.getElementById('caCrop'); if (i && !prefill) i.focus(); }, 50);
}
function closeCropAlerts() { var m = document.getElementById('cropAlertModal'); if (m) m.remove(); }

function caUseNearMe(btn) {
  if (typeof findNearMe !== 'function') return;
  findNearMe(btn);
  gWaitFor(function(){ return typeof BUYER_GPS !== 'undefined' && BUYER_GPS; }, 15000).then(function(ok){
    if (!ok) return;
    var b = document.getElementById('caNear'); if (b) { b.classList.add('on'); b.innerHTML = gIcon('map-pin') + ' Using my location'; }
    var c = document.getElementById('caCounty'); if (c && typeof BUYER_LOCATION !== 'undefined' && BUYER_LOCATION) c.value = BUYER_LOCATION;
  });
}

function caRenderPushNote() {
  var el = document.getElementById('caPushNote'); if (!el) return;
  var wa = CURRENT_USER && CURRENT_USER.phone;
  var pushOk = typeof pushSupported === 'function' && pushSupported();
  if (!pushOk) { el.innerHTML = wa ? 'Alerts will come on WhatsApp.' : 'Add your WhatsApp number in My Account so alerts can reach you.'; return; }
  currentPushSubscription().then(function(sub){
    el.innerHTML = sub ? (wa ? 'Alerts come on WhatsApp and as phone notifications.' : 'Alerts come as phone notifications.')
      : (wa ? 'Alerts come on WhatsApp. ' : '') + '<button class="ca-push" onclick="enablePush()">' + gIcon('bell') + ' Also turn on phone notifications</button>';
  }).catch(function(){});
}

function loadCropAlerts() {
  fetch('/api/trpc/market.myCropAlerts').then(function(r){ return r.json(); }).then(function(d){
    CROP_ALERTS = (d && d.result && d.result.data && d.result.data.json) || [];
    renderCropAlertList();
  }).catch(function(){ var l = document.getElementById('caList'); if (l) l.innerHTML = ''; });
}

function renderCropAlertList() {
  var el = document.getElementById('caList'); if (!el) return;
  if (!CROP_ALERTS.length) { el.innerHTML = ''; return; }
  el.innerHTML = '<div class="ca-list-head">Your alerts</div>' + CROP_ALERTS.map(function(a){
    var where = a.radiusKm ? 'within ' + a.radiusKm + ' km of ' + (a.nearMe ? 'your location' : (a.county || 'you')) : 'anywhere in Kenya';
    return '<div class="ca-item"><div><b>' + gEsc(a.crop) + '</b><small>' + gEsc(where) + (a.sentCount ? ' · ' + a.sentCount + ' sent' : '') + '</small></div>' +
      '<button class="ca-del" aria-label="Remove alert" onclick="removeCropAlert(' + a.id + ')">' + gIcon('trash-2') + '</button></div>';
  }).join('');
}

function saveCropAlert() {
  var crop = (document.getElementById('caCrop').value || '').trim();
  var radius = Number(document.getElementById('caRadius').value);
  var county = document.getElementById('caCounty').value;
  if (crop.length < 2) { showToast('Type what you\'re looking for', 'warn'); return; }
  var gps = typeof BUYER_GPS !== 'undefined' && BUYER_GPS;
  if (radius && !county && !gps) { showToast('Choose your county or tap Near me', 'warn'); return; }
  var body = { crop: crop, radiusKm: radius };
  if (county) body.county = county;
  if (gps) { body.lat = gps.lat; body.lng = gps.lng; }
  var btn = document.getElementById('caSave');
  btn.disabled = true; btn.textContent = 'Saving…';
  trpcMutation('market.addCropAlert', body).then(function(res){
    showToast(res && res.updated ? 'Alert updated' : 'Alert created — we\'ll tell you when ' + crop + ' is listed', 'success');
    document.getElementById('caCrop').value = '';
    loadCropAlerts();
  }).catch(function(e){ showToast(e.message, 'error'); })
    .then(function(){ btn.disabled = false; btn.innerHTML = gIcon('bell') + ' Create alert'; });
}

function removeCropAlert(id) {
  trpcMutation('market.removeCropAlert', { id: id }).then(function(){ showToast('Alert removed', 'info'); loadCropAlerts(); })
    .catch(function(e){ showToast(e.message, 'error'); });
}
