/* ── PLANT HEALTH CHECK (Scan Plant page) ──────────────────────────────────
   Up to 4 photos of one plant (each checked for blur, darkness and size),
   optional details (crop, age, affected part, symptoms, when it started,
   county), a real upload progress bar, then Zao's structured diagnosis
   report. Server: advisory.scanPlant → api/lib/plant-diagnosis.ts.
   Uses escChat, showToast, compressImage, showPage and CURRENT_USER. */

var PC_SLOTS = [
  { view: 'whole',      label: 'Full plant',        hint: 'Step back so the whole plant shows' },
  { view: 'leaf',       label: 'Affected leaves',   hint: 'Close-up of the spots or damage' },
  { view: 'underside',  label: 'Under a leaf',      hint: 'Turn a leaf over: pests and mould hide here' },
  { view: 'fruit_stem', label: 'Fruit or stem',     hint: 'Any affected fruit, stem or root' }
];
var PC_PARTS = ['Leaves', 'Stem', 'Fruit', 'Flowers', 'Roots', 'Whole plant'];
var PC_SYMPTOMS = ['Yellowing', 'Brown or black spots', 'Wilting', 'Holes in leaves', 'Leaf curling', 'Rotting',
  'White powder', 'Insects seen', 'Stunted growth', 'Drying from edges', 'Fruit dropping', 'Mould or fuzz'];
var PC = { photos: [null, null, null, null], slot: 0, parts: {}, symptoms: {}, busy: false, xhr: null, timer: null, last: null, inited: false };

function pcLang() {
  if (typeof CHAT_LANG !== 'undefined' && CHAT_LANG === 'sw') return 'sw';
  if (typeof SITE_LANG !== 'undefined' && SITE_LANG === 'sw') return 'sw';
  return 'en';
}
function pcIco(n) { return '<svg class=ic aria-hidden=true><use href=#i-' + n + '></use></svg>'; }

function pcInit() {
  if (PC.inited) return;
  if (!document.getElementById('pcSlots')) return;
  PC.inited = true;
  document.getElementById('pcParts').innerHTML = PC_PARTS.map(function(p) {
    return '<button type="button" class="pc-chip" aria-pressed="false" onclick="pcToggleChip(this,\'parts\')" data-v="' + escChat(p) + '">' + escChat(p) + '</button>';
  }).join('');
  document.getElementById('pcSymptoms').innerHTML = PC_SYMPTOMS.map(function(p) {
    return '<button type="button" class="pc-chip" aria-pressed="false" onclick="pcToggleChip(this,\'symptoms\')" data-v="' + escChat(p) + '">' + escChat(p) + '</button>';
  }).join('');
  var loc = document.getElementById('pcLocation');
  var opts = document.querySelectorAll('#fLocation option');
  for (var i = 0; i < opts.length; i++) if (opts[i].value) loc.insertAdjacentHTML('beforeend', '<option>' + escChat(opts[i].value) + '</option>');
  pcRenderSlots();
}

// Called each time the Scan page opens.
function pcOnShow() {
  pcInit();
  var loc = document.getElementById('pcLocation');
  if (loc && !loc.value && typeof CURRENT_USER !== 'undefined' && CURRENT_USER && CURRENT_USER.location) {
    if ([].some.call(loc.options, function(o) { return o.value === CURRENT_USER.location; })) loc.value = CURRENT_USER.location;
  }
}

function pcToggleChip(btn, group) {
  var v = btn.getAttribute('data-v');
  var on = !PC[group][v];
  if (on) PC[group][v] = true; else delete PC[group][v];
  btn.classList.toggle('on', on);
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
}
function pcCropChanged() {
  var other = document.getElementById('pcCropOther');
  var isOther = document.getElementById('cropSelect').value === '__other';
  other.style.display = isOther ? '' : 'none';
  if (isOther) other.focus();
}

/* ── Photo slots ── */
function pcRenderSlots() {
  var box = document.getElementById('pcSlots');
  if (!box) return;
  box.innerHTML = PC_SLOTS.map(function(s, i) {
    var p = PC.photos[i];
    if (p && p.loading) {
      return '<div class="pc-slot loading"><div class="pc-spin" aria-hidden="true"></div><span>Preparing photo…</span></div>';
    }
    if (p) {
      var warn = p.warnings.length
        ? '<div class="pc-warn" title="' + escChat(p.warnings.join('. ')) + '">' + pcIco('triangle-alert') + '<span>' + escChat(p.warnings[0]) + '</span></div>'
        : '<div class="pc-ok">' + pcIco('circle-check') + '<span>Looks good</span></div>';
      return '<div class="pc-slot filled">' +
        '<img src="' + p.dataUrl + '" alt="' + escChat(s.label) + ' photo">' +
        '<span class="pc-slot-tag">' + escChat(s.label) + '</span>' +
        '<button type="button" class="pc-x" aria-label="Remove ' + escChat(s.label) + ' photo" onclick="pcRemove(' + i + ')">' + pcIco('x') + '</button>' +
        warn +
        '<div class="pc-slot-acts"><button type="button" onclick="pcPick(' + i + ',true)">' + pcIco('camera') + ' Retake</button>' +
          '<button type="button" onclick="pcPick(' + i + ',false)">' + pcIco('image') + ' Replace</button></div>' +
      '</div>';
    }
    return '<div class="pc-slot empty">' +
      '<div class="pc-slot-label"><b>' + (i + 1) + '. ' + escChat(s.label) + '</b><small>' + escChat(s.hint) + '</small></div>' +
      '<div class="pc-slot-acts"><button type="button" onclick="pcPick(' + i + ',true)">' + pcIco('camera') + ' Camera</button>' +
        '<button type="button" onclick="pcPick(' + i + ',false)">' + pcIco('image') + ' Gallery</button></div>' +
    '</div>';
  }).join('');
  pcUpdateSubmit();
}

function pcPhotoCount() { return PC.photos.filter(function(p) { return p && !p.loading; }).length; }

function pcUpdateSubmit() {
  var btn = document.getElementById('pcSubmit');
  if (!btn) return;
  var n = pcPhotoCount();
  var loading = PC.photos.some(function(p) { return p && p.loading; });
  btn.disabled = !n || loading || PC.busy;
  btn.querySelector('span').textContent = !n ? 'Add a photo to check your plant'
    : 'Check my plant (' + n + ' photo' + (n === 1 ? '' : 's') + ')';
}

function pcPick(i, camera) {
  PC.slot = i;
  var input = document.getElementById(camera ? 'pcCameraInput' : 'pcFileInput');
  input.value = '';
  input.click();
}

function pcRemove(i) {
  PC.photos[i] = null;
  pcRenderSlots();
}

function pcFilePicked(input) {
  var file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  if (!/^image\//.test(file.type)) { showToast('Please choose a photo', 'warn'); return; }
  var i = PC.slot;
  PC.photos[i] = { loading: true };
  pcRenderSlots();
  var reader = new FileReader();
  reader.onload = function(ev) {
    var original = ev.target.result;
    pcImageSize(original).then(function(size) {
      return compressImage(original, 1024, 0.72)
        .then(function(img) { return img.length > 450000 ? compressImage(img, 800, 0.6) : img; })
        .then(function(img) { return pcQuality(img, size).then(function(w) { return { dataUrl: img, warnings: w }; }); });
    }).then(function(p) {
      if (!/^data:image\/(jpeg|png|webp);base64,/.test(p.dataUrl)) throw new Error('That photo type isn\'t supported. Try a JPG or PNG.');
      PC.photos[i] = { dataUrl: p.dataUrl, warnings: p.warnings, view: PC_SLOTS[i].view };
      pcRenderSlots();
      if (p.warnings.length) showToast(p.warnings[0] + '. You can retake it, or keep it.', 'warn');
    }).catch(function(e) {
      PC.photos[i] = null;
      pcRenderSlots();
      showToast(e.message || 'Couldn\'t read that photo', 'error');
    });
  };
  reader.onerror = function() { PC.photos[i] = null; pcRenderSlots(); showToast('Couldn\'t read that photo', 'error'); };
  reader.readAsDataURL(file);
}

function pcImageSize(dataUrl) {
  return new Promise(function(resolve) {
    var img = new Image();
    img.onload = function() { resolve({ w: img.naturalWidth, h: img.naturalHeight }); };
    img.onerror = function() { resolve({ w: 0, h: 0 }); };
    img.src = dataUrl;
  });
}

// Quick on-phone checks so the farmer can retake a bad photo before
// sending it: too small, too dark, too bright, or blurry (low edge
// contrast, measured as the variance of a Laplacian filter).
function pcQuality(dataUrl, size) {
  return new Promise(function(resolve) {
    var img = new Image();
    img.onload = function() {
      var warnings = [];
      try {
        var W = 256, H = Math.max(1, Math.round(img.height * W / img.width));
        var c = document.createElement('canvas'); c.width = W; c.height = H;
        var ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, W, H);
        var d = ctx.getImageData(0, 0, W, H).data;
        var g = new Float32Array(W * H), sum = 0, bright = 0, dark = 0;
        for (var k = 0, j = 0; k < d.length; k += 4, j++) {
          var y = 0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2];
          g[j] = y; sum += y;
          if (y > 245) bright++;
          if (y < 25) dark++;
        }
        var n = W * H, mean = sum / n;
        var lsum = 0, lsq = 0, cnt = 0;
        for (var yy = 1; yy < H - 1; yy++) for (var xx = 1; xx < W - 1; xx++) {
          var p = yy * W + xx;
          var lap = g[p - W] + g[p + W] + g[p - 1] + g[p + 1] - 4 * g[p];
          lsum += lap; lsq += lap * lap; cnt++;
        }
        var lmean = lsum / cnt, lvar = lsq / cnt - lmean * lmean;
        if (mean < 55 || dark / n > 0.5) warnings.push('Too dark: take it in daylight');
        else if (mean > 215 || bright / n > 0.35) warnings.push('Too bright: avoid direct sun or flash glare');
        // Real crop photos score 500+; a blurred one under ~50.
        if (lvar < 50) warnings.push('May be blurry: hold steady and tap to focus');
        if (size && size.w && Math.min(size.w, size.h) < 360) warnings.push('Very small photo: move closer or use the camera');
      } catch (e) {}
      resolve(warnings);
    };
    img.onerror = function() { resolve([]); };
    img.src = dataUrl;
  });
}

/* ── Send ── */
function pcDetails() {
  var crop = typeof cpValue === 'function' ? cpValue('cropSelect') : document.getElementById('cropSelect').value;
  if (crop === '__other') crop = document.getElementById('pcCropOther').value.trim();
  var variety = typeof cpVariety === 'function' ? cpVariety('cropSelect') : '';
  if (crop && variety) crop = (crop + ' (' + variety + ')').slice(0, 60);
  var d = {
    plantAge: document.getElementById('pcAge').value.trim() || undefined,
    affectedParts: Object.keys(PC.parts),
    symptoms: Object.keys(PC.symptoms),
    otherSymptoms: document.getElementById('pcOtherSymptoms').value.trim() || undefined,
    started: document.getElementById('pcStarted').value || undefined,
    location: document.getElementById('pcLocation').value || undefined
  };
  if (!d.affectedParts.length) delete d.affectedParts;
  if (!d.symptoms.length) delete d.symptoms;
  return { crop: crop, details: d };
}

function pcSubmit() {
  if (PC.busy) return;
  var photos = PC.photos.filter(function(p) { return p && !p.loading; });
  if (!photos.length) { showToast('Add at least one photo first', 'warn'); return; }
  var info = pcDetails();
  var lang = pcLang();
  var body = JSON.stringify({ json: {
    photos: photos.map(function(p) { return { dataUrl: p.dataUrl, view: p.view }; }),
    cropName: info.crop || undefined,
    details: info.details,
    lang: lang
  } });
  PC.busy = true;
  pcShowProgress(photos);

  var xhr = new XMLHttpRequest();
  PC.xhr = xhr;
  xhr.open('POST', '/api/trpc/advisory.scanPlant');
  xhr.setRequestHeader('Content-Type', 'application/json');
  xhr.upload.onprogress = function(e) {
    if (e.lengthComputable) pcSetProgress(Math.round(e.loaded / e.total * 35), 'Uploading photos… ' + Math.round(e.loaded / 1024) + ' of ' + Math.round(e.total / 1024) + ' KB', 0);
  };
  xhr.upload.onload = function() { pcStartAnalysing(); };
  xhr.onload = function() {
    pcStopTimer();
    var d = null;
    try { d = JSON.parse(xhr.responseText); } catch (e) {}
    if (!d) return pcFail('Something went wrong. Please try again.');
    if (d.error) return pcFail((typeof trpcErrorMessage === 'function' && trpcErrorMessage(d.error)) || 'Couldn\'t check your plant. Please try again.');
    var res = (d.result && d.result.data && d.result.data.json) || {};
    pcSetProgress(100, 'Done', 3);
    setTimeout(function() { pcDone(res, photos, info); }, 250);
  };
  xhr.onerror = function() { pcStopTimer(); pcFail('No connection. Check your internet and try again; your photos are still here.'); };
  xhr.ontimeout = xhr.onerror;
  xhr.timeout = 180000;
  xhr.send(body);
}

var PC_STEPS = ['Uploading photos', 'Identifying the plant', 'Checking for pests and diseases', 'Writing your report'];
function pcShowProgress(photos) {
  document.getElementById('pcForm').style.display = 'none';
  document.getElementById('pcReport').style.display = 'none';
  document.getElementById('pcProgress').style.display = '';
  document.getElementById('pcProgThumbs').innerHTML = photos.map(function(p) { return '<img src="' + p.dataUrl + '" alt="">'; }).join('') + '<div class="scan-sweep"></div>';
  pcSetProgress(0, 'Uploading photos…', 0);
  var pr = document.getElementById('pcProgress');
  pr.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function pcSetProgress(pct, label, step) {
  document.getElementById('pcProgBar').style.width = pct + '%';
  document.getElementById('pcProgPct').textContent = pct + '%';
  document.getElementById('pcProgLabel').textContent = label;
  document.getElementById('pcProgSteps').innerHTML = PC_STEPS.map(function(s, i) {
    return '<li class="' + (i < step ? 'done' : i === step ? 'now' : '') + '">' + (i < step ? pcIco('check') : '<span></span>') + escChat(s) + '</li>';
  }).join('');
}
// The upload is done; Zao's check takes a while. Creep towards 95% so
// it never claims to be finished before the report arrives.
function pcStartAnalysing() {
  pcStopTimer();
  var pct = 35, t0 = Date.now();
  pcSetProgress(pct, 'Zao is identifying the plant…', 1);
  PC.timer = setInterval(function() {
    pct = Math.min(95, pct + (95 - pct) * 0.04);
    var secs = (Date.now() - t0) / 1000;
    var step = secs < 6 ? 1 : secs < 16 ? 2 : 3;
    var label = step === 1 ? 'Zao is identifying the plant…' : step === 2 ? 'Checking for pests and diseases…' : 'Writing your report…';
    pcSetProgress(Math.round(pct), label, step);
  }, 400);
}
function pcStopTimer() { if (PC.timer) { clearInterval(PC.timer); PC.timer = null; } }

function pcFail(msg) {
  PC.busy = false;
  pcStopTimer();
  document.getElementById('pcProgress').style.display = 'none';
  document.getElementById('pcForm').style.display = '';
  pcUpdateSubmit();
  showToast(msg, 'error');
}

function pcDone(res, photos, info) {
  PC.busy = false;
  document.getElementById('pcProgress').style.display = 'none';
  // Keep the first photo for the Sell form ("Continue to list produce").
  try { sessionStorage.setItem(PENDING_PHOTO_KEY, JSON.stringify({ crop: info.crop || (res.report && res.report.plant.name) || '', photo: photos[0].dataUrl, ts: Date.now() })); } catch (e) {}
  PC.last = { res: res, photos: photos, info: info };
  var box = document.getElementById('pcReport');
  box.innerHTML = res.report ? pcReportHTML(res.report, photos) : pcNoReportHTML(res.error);
  box.style.display = '';
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ── Report ── */
var PC_CAUSE = { fungus: 'Fungal disease', bacteria: 'Bacterial disease', virus: 'Virus', pest: 'Pest', nutrient: 'Nutrient problem',
  water: 'Water stress', weather: 'Weather damage', chemical: 'Chemical damage', other: 'Other', none: 'No problem' };
var PC_SEV = { none: 0, mild: 1, moderate: 2, severe: 3 };
var PC_SEV_LABEL = { none: 'None', mild: 'Mild', moderate: 'Moderate', severe: 'Severe' };
var PC_CONF = { high: 3, medium: 2, low: 1 };

function pcList(items, ordered) {
  if (!items || !items.length) return '';
  var tag = ordered ? 'ol' : 'ul';
  return '<' + tag + ' class="pc-list">' + items.map(function(t) { return '<li>' + escChat(t) + '</li>'; }).join('') + '</' + tag + '>';
}
function pcSection(icon, title, body, cls) {
  if (!body) return '';
  return '<section class="pc-sec ' + (cls || '') + '"><h3>' + pcIco(icon) + ' ' + escChat(title) + '</h3>' + body + '</section>';
}
function pcMeter(n, max, cls) {
  var out = '<span class="pc-meter ' + cls + '" aria-hidden="true">';
  for (var i = 1; i <= max; i++) out += '<i class="' + (i <= n ? 'on' : '') + '"></i>';
  return out + '</span>';
}

function pcReportHTML(r, photos) {
  var d = r.diagnosis;
  var nt = pcLang() === 'sw' ? ' notranslate' : '';
  var statusCls = { problem: 'problem', healthy: 'healthy', unclear: 'unclear', not_a_plant: 'unclear' }[r.status];
  var statusLabel = { problem: 'Problem found', healthy: 'Looks healthy', unclear: 'Not sure yet', not_a_plant: 'No plant found' }[r.status];
  var plant = r.plant.name ? escChat(r.plant.name) + (r.plant.variety ? ' <small>(' + escChat(r.plant.variety) + ')</small>' : '') : 'Your plant';

  var head = '<div class="pc-rep-head">' +
    '<div class="pc-rep-thumbs">' + photos.map(function(p) { return '<img src="' + p.dataUrl + '" alt="">'; }).join('') + '</div>' +
    '<div class="pc-rep-title"><span class="pc-status ' + statusCls + '">' + statusLabel + '</span>' +
      '<h2>' + plant + '</h2>' +
      (r.plant.identifiedFromPhoto && r.plant.name ? '<small class="pc-muted">Identified by Zao from your photo</small>' : '') + '</div>' +
  '</div>' +
  (r.headline ? '<p class="pc-headline' + nt + '">' + escChat(r.headline) + '</p>' : '');

  var main = '';
  if (r.status === 'problem' || (d.name && r.status !== 'not_a_plant')) {
    main = '<div class="pc-cause sev-' + d.severity + '">' +
      '<div class="pc-cause-top"><div><span class="pc-k">Most likely cause</span><h3 class="' + nt.trim() + '">' + escChat(d.name || 'Unknown') + '</h3>' +
        (d.localName ? '<span class="pc-local">Also called: ' + escChat(d.localName) + '</span>' : '') + '</div>' +
        (d.cause !== 'none' ? '<span class="pc-type">' + escChat(PC_CAUSE[d.cause] || 'Other') + '</span>' : '') + '</div>' +
      '<div class="pc-gauges">' +
        '<div><span class="pc-k">How sure Zao is</span>' + pcMeter(PC_CONF[d.confidence], 3, 'conf') + '<b>' + ({ high: 'High', medium: 'Medium', low: 'Low' }[d.confidence]) + '</b></div>' +
        '<div><span class="pc-k">How serious</span>' + pcMeter(PC_SEV[d.severity], 3, 'sev') + '<b>' + PC_SEV_LABEL[d.severity] + '</b></div>' +
      '</div>' +
      (d.summary ? '<p class="' + nt.trim() + '">' + escChat(d.summary) + '</p>' : '') +
    '</div>';
  }

  var chem = '';
  if (r.chemicalControl.length) {
    chem = '<div class="pc-chem">' + r.chemicalControl.map(function(c) {
      return '<div class="pc-chem-row"><b>' + escChat(c.product || c.activeIngredient) + '</b>' +
        (c.activeIngredient ? '<span>Active ingredient: ' + escChat(c.activeIngredient) + '</span>' : '') +
        (c.rate ? '<span>Rate: ' + escChat(c.rate) + '</span>' : '') +
        (c.notes ? '<span>' + escChat(c.notes) + '</span>' : '') + '</div>';
    }).join('') + '</div>' +
    (r.safety ? '<p class="pc-safety">' + pcIco('shield') + ' ' + escChat(r.safety) + '</p>' : '') +
    '<p class="pc-muted pc-small">Always read and follow the product label. Ask your agrovet for a product registered in Kenya with the same active ingredient.</p>';
  }

  var alts = r.alternatives.length ? '<ul class="pc-list pc-alts">' + r.alternatives.map(function(a) {
    return '<li><b>' + escChat(a.name) + '</b>' + (a.why ? ': ' + escChat(a.why) : '') + '</li>';
  }).join('') + '</ul>' : '';

  var body = '<div class="pc-rep-body' + nt + '">' +
    pcSection('triangle-alert', 'Do this now', pcList(r.actionsNow, true), 'pc-now') +
    pcSection('microscope', 'What Zao saw in your photos', pcList(r.evidence)) +
    pcSection('circle-help', 'Other possible causes', alts) +
    pcSection('leaf', 'Organic and farm practices', pcList(r.organicControl)) +
    pcSection('flask-conical', 'Chemical control', chem) +
    pcSection('refresh-cw', 'How it spreads', r.spreadRisk ? '<p>' + escChat(r.spreadRisk) + '</p>' : '') +
    pcSection('wheat', 'Harvest and selling', r.harvestAdvice ? '<p>' + escChat(r.harvestAdvice) + '</p>' : '') +
    pcSection('shield', 'Prevent it next season', pcList(r.prevention)) +
    pcSection('calendar', 'Check again in a few days', r.followUp ? '<p>' + escChat(r.followUp) + '</p>' : '') +
    pcSection('user', 'Get expert help if', r.getHelpIf ? '<p>' + escChat(r.getHelpIf) + '</p>' : '') +
    pcSection('camera', 'Better photos would help', pcList(r.photoTips), 'pc-tips') +
  '</div>';

  var acts = '<div class="pc-rep-acts">' +
    '<button class="btn-primary" onclick="pcAskZao()">' + pcIco('message-circle') + ' Ask Zao about this</button>' +
    '<button class="btn-outline-green" onclick="pcShare()">' + pcIco('share-2') + ' Share on WhatsApp</button>' +
    '<button class="btn-outline-green" onclick="pcAgain(true)">' + pcIco('camera') + ' Add or change photos</button>' +
    '<button class="btn-outline-green" onclick="pcAgain(false)">' + pcIco('rotate-ccw') + ' Check another plant</button>' +
  '</div>' +
  '<p class="pc-disclaimer">Zao\'s report is a guide based on photos, not a lab test. For serious or spreading problems, ask your ward agricultural extension officer.</p>';

  return '<div class="pc-card pc-rep">' + head + main + body + acts + '</div>';
}

function pcNoReportHTML(reason) {
  var msg = reason === 'busy' ? 'Zao is very busy right now. Please try again in a minute; your photos and details are kept.'
    : reason === 'refused' ? 'Zao couldn\'t check these photos. Make sure they show a plant, then try again.'
    : reason === 'no_key' ? 'The plant check isn\'t available right now. Please try again later, or describe the problem to Zao in the chat.'
    : 'Zao couldn\'t finish the check this time. Please try again; your photos and details are kept.';
  return '<div class="pc-card pc-rep pc-norep"><h2>' + pcIco('triangle-alert') + ' Check not finished</h2><p>' + escChat(msg) + '</p>' +
    '<div class="pc-rep-acts"><button class="btn-primary" onclick="pcRetry()">' + pcIco('refresh-cw') + ' Try again</button>' +
    '<button class="btn-outline-green" onclick="pcAgain(true)">' + pcIco('camera') + ' Change photos</button>' +
    '<button class="btn-outline-green" onclick="showPage(\'chat\')">' + pcIco('message-circle') + ' Ask Zao in chat</button></div></div>';
}

function pcRetry() {
  document.getElementById('pcReport').style.display = 'none';
  pcSubmit();
}

// keep = go back to the form with the same photos and details.
function pcAgain(keep) {
  document.getElementById('pcReport').style.display = 'none';
  if (!keep) {
    PC.photos = [null, null, null, null];
    PC.parts = {}; PC.symptoms = {};
    document.querySelectorAll('#pcForm .pc-chip.on').forEach(function(b) { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); });
    ['pcAge', 'pcOtherSymptoms', 'pcCropOther'].forEach(function(id) { document.getElementById(id).value = ''; });
    if (typeof cpReset === 'function') cpReset('cropSelect'); else document.getElementById('cropSelect').value = '';
    document.getElementById('pcStarted').value = '';
    document.getElementById('pcCropOther').style.display = 'none';
  }
  pcRenderSlots();
  document.getElementById('pcForm').style.display = '';
  document.getElementById('pcForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function pcSummaryText() {
  var L = PC.last;
  if (!L || !L.res.report) return '';
  var r = L.res.report, d = r.diagnosis;
  var lines = [
    'Plant check by Zao (Shamba Sokoni)',
    'Plant: ' + (r.plant.name || 'Unknown'),
    r.headline,
    d.name ? 'Likely cause: ' + d.name + ' (' + d.confidence + ' confidence, ' + d.severity + ')' : ''
  ];
  if (r.actionsNow.length) lines.push('Do now:\n' + r.actionsNow.map(function(a, i) { return (i + 1) + '. ' + a; }).join('\n'));
  return lines.filter(Boolean).join('\n');
}

function pcShare() {
  var t = pcSummaryText() + '\n\nCheck your plants free: https://shambasokoni.com/#scan';
  window.open('https://wa.me/?text=' + encodeURIComponent(t), '_blank', 'noopener');
}

// Opens the Zao chat with the report's main points ready to ask about.
function pcAskZao() {
  var L = PC.last;
  if (!L || !L.res.report) { showPage('chat'); return; }
  var r = L.res.report;
  var text = 'Zao checked my ' + (r.plant.name || 'plant').toLowerCase() + ' and found: ' +
    (r.diagnosis.name || r.headline) + ' (' + r.diagnosis.confidence + ' confidence). ' +
    'My question: ';
  showPage('chat');
  setTimeout(function() {
    var inp = document.getElementById('chatInput');
    if (!inp) return;
    inp.value = text;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.focus();
    try { inp.setSelectionRange(text.length, text.length); } catch (e) {}
  }, 300);
}

document.addEventListener('DOMContentLoaded', function() {
  pcInit();
  if ((location.hash || '') === '#scan') pcOnShow();
});
