/* ── BUSINESS ACCOUNTS ─────────────────────────────────────────────────────
   For agrovets, shops and co-ops: a business profile & tax details (printed
   on every receipt and invoice), staff & roles, branches, and receipts.
   Server: api/business-router.ts. Uses escChat, showToast, trpcMutation and
   CURRENT_USER from site.js. */

var BIZ = { data: null, active: 0, tab: 'profile', editBranch: null, logo: undefined, loading: false };

var BIZ_TYPES = [
  ['agrovet', 'Agrovet'], ['shop', 'Shop / Retailer'], ['coop', 'Co-operative / SACCO'],
  ['processor', 'Processor / Miller'], ['transport', 'Transport / Logistics'], ['other', 'Other business']
];
var BIZ_ROLES = {
  owner:   { label: 'Owner',   desc: 'Everything, including the business profile and staff' },
  manager: { label: 'Manager', desc: 'Listings, orders, branches and receipts' },
  sales:   { label: 'Sales',   desc: 'Handles orders and prints receipts' },
  stock:   { label: 'Stock',   desc: 'Posts and updates listings' }
};

function bizTypeLabel(t) {
  for (var i = 0; i < BIZ_TYPES.length; i++) if (BIZ_TYPES[i][0] === t) return BIZ_TYPES[i][1];
  return 'Business';
}
function bizCan(m, perm) { return !!m && (m.perms || []).indexOf(perm) >= 0; }
function bizCounties() {
  var opts = document.querySelectorAll('#fLocation option');
  var out = [];
  for (var i = 0; i < opts.length; i++) if (opts[i].value) out.push(opts[i].value);
  return out;
}
function bizCountyOptions(selected) {
  return '<option value="">Select county…</option>' + bizCounties().map(function(c) {
    return '<option' + (c === selected ? ' selected' : '') + '>' + escChat(c) + '</option>';
  }).join('');
}
function bizQuery(path, input) {
  var url = '/api/trpc/' + path + (input ? '?input=' + encodeURIComponent(JSON.stringify({ json: input })) : '');
  return fetch(url).then(function(r) { return r.json(); }).then(function(d) {
    if (d.error) throw new Error(trpcErrorMessage(d.error) || 'Something went wrong');
    return d.result && d.result.data && d.result.data.json;
  });
}
function bizVal(id) { var e = document.getElementById(id); return e ? String(e.value || '').trim() : ''; }

/* ── Choose account type after the first sign-in ── */
function openAccountTypePicker() {
  var old = document.getElementById('acctTypeModal');
  if (old) old.remove();
  var opts = [
    ['farmer', 'sprout', 'Farmer', 'Sell your produce, get farm advice and track your plantings.'],
    ['buyer', 'shopping-cart', 'Buyer', 'Buy fresh produce, seedlings and inputs from sellers near you.'],
    ['business', 'store', 'Business', 'Agrovet, shop or co-op: business profile, staff, branches and receipts.']
  ];
  var m = document.createElement('div');
  m.id = 'acctTypeModal';
  m.innerHTML =
    '<div class="mpesa-overlay" onclick="closeAccountTypePicker()"></div>' +
    '<div class="mpesa-sheet acct-type-sheet" role="dialog" aria-labelledby="acctTypeTitle">' +
      '<button class="auth-close" onclick="closeAccountTypePicker()" aria-label="Close">✕</button>' +
      '<h2 class="auth-title" id="acctTypeTitle">How will you use Shamba Sokoni?</h2>' +
      '<p class="auth-sub">You can change this later in My Account.</p>' +
      '<div class="acct-type-list">' + opts.map(function(o) {
        return '<button type="button" class="acct-type-opt" onclick="chooseAccountType(\'' + o[0] + '\')">' +
          '<span class="acct-type-ico"><svg class=ic aria-hidden=true><use href=#i-' + o[1] + '></use></svg></span>' +
          '<span class="acct-type-txt"><b>' + o[2] + '</b><small>' + o[3] + '</small></span>' +
          '<svg class="ic acct-type-go" aria-hidden=true><use href=#i-chevron-right></use></svg></button>';
      }).join('') + '</div>' +
    '</div>';
  document.body.appendChild(m);
  requestAnimationFrame(function() { m.classList.add('open'); });
}
function closeAccountTypePicker(chosen) {
  var m = document.getElementById('acctTypeModal');
  if (m) m.remove();
  if (!chosen && typeof afterSignInPrompts === 'function') afterSignInPrompts();
}
function chooseAccountType(type) {
  trpcMutation('auth.setUserType', { userType: type })
    .then(function(res) {
      closeAccountTypePicker(true);
      if (CURRENT_USER) CURRENT_USER.userType = res.userType;
      if (type === 'business') {
        BIZ.tab = 'profile';
        showPage('business');
        showToast('Add your business details to finish setting up', 'info');
      } else if (typeof afterSignInPrompts === 'function') {
        afterSignInPrompts();
      }
    })
    .catch(function(e) { showToast(e.message, 'error'); });
}

/* ── My Account card ── */
function renderBusinessAccountCard() {
  var body = document.getElementById('acctBizBody');
  if (!body || !CURRENT_USER) return;
  bizQuery('auth.myBusinesses').then(function(list) {
    list = list || [];
    if (!list.length) {
      body.innerHTML = '<p class="acct-wa-hint" style="margin-bottom:10px">Run an agrovet, shop or co-op? A business account gives you a business profile with your KRA PIN, staff with their own roles, branches, and printable receipts and invoices.</p>' +
        '<button class="btn-outline-green biz-wide-btn" onclick="openBusinessSetup()"><svg class=ic aria-hidden=true><use href=#i-store></use></svg> Set up a business account</button>';
      return;
    }
    body.innerHTML = list.map(function(b, i) {
      return '<div class="account-info-row"><span>' + escChat(b.name) + '</span><strong class="biz-role-pill">' + escChat((BIZ_ROLES[b.role] || {}).label || b.role) + '</strong></div>';
    }).join('') +
      '<button class="btn-primary biz-wide-btn" style="margin-top:12px" onclick="showPage(\'business\')"><svg class=ic aria-hidden=true><use href=#i-store></use></svg> Open Business</button>' +
      (list.some(function(b) { return b.role === 'owner'; }) ? '' :
        '<button class="btn-outline-green biz-wide-btn" style="margin-top:8px" onclick="openBusinessSetup()"><svg class=ic aria-hidden=true><use href=#i-plus></use></svg> Set up your own business</button>');
  }).catch(function() { body.innerHTML = '<p class="acct-wa-hint">Couldn\'t load your business details.</p>'; });
}
function openBusinessSetup() {
  BIZ.setup = true;
  BIZ.tab = 'profile';
  showPage('business');
}

/* ── Business page ── */
function renderBusinessPage() {
  var gate = document.getElementById('bizSignInGate'), wrap = document.getElementById('bizWrap');
  if (!CURRENT_USER) { if (gate) gate.style.display = ''; if (wrap) wrap.style.display = 'none'; return; }
  if (gate) gate.style.display = 'none';
  if (wrap) wrap.style.display = '';
  var panel = document.getElementById('bizPanel');
  if (panel && !BIZ.data) panel.innerHTML = (typeof ssLoadingHTML === 'function') ? ssLoadingHTML('Loading your business…') : '<p class="biz-muted">Loading…</p>';
  BIZ.loading = true;
  bizQuery('business.mine').then(function(d) {
    BIZ.loading = false;
    BIZ.data = d || { memberships: [] };
    if (BIZ.active >= BIZ.data.memberships.length) BIZ.active = 0;
    drawBusinessPage();
  }).catch(function(e) {
    BIZ.loading = false;
    if (panel) panel.innerHTML = '<p class="biz-muted">' + escChat(e.message || 'Couldn\'t load your business.') + '</p>';
  });
}

function bizCurrent() {
  var d = BIZ.data;
  if (!d || !d.memberships.length || BIZ.setup) return null;
  return d.memberships[BIZ.active] || null;
}

function drawBusinessPage() {
  var m = bizCurrent();
  var head = document.getElementById('bizHead'), tabs = document.getElementById('bizTabs');
  var mems = (BIZ.data && BIZ.data.memberships) || [];
  if (!m) {
    // No business yet (or setting up their own): the setup form.
    if (head) head.innerHTML = '<div class="biz-intro"><h2>Set up your business account</h2><p>For agrovets, shops, co-ops and other businesses. Your details are printed at the top of every receipt and invoice, and buyers see your business name on your listings.</p>' +
      (mems.length ? '<button class="biz-link" onclick="BIZ.setup=false;drawBusinessPage()">← Back to ' + escChat(mems[BIZ.active].business.name) + '</button>' : '') + '</div>';
    if (tabs) tabs.innerHTML = '';
    document.getElementById('bizPanel').innerHTML = bizProfileForm(null, true);
    return;
  }
  var b = m.business;
  if (head) {
    var sw = mems.length > 1
      ? '<select class="biz-switch" onchange="BIZ.active=Number(this.value);BIZ.tab=\'profile\';drawBusinessPage()" aria-label="Business">' +
          mems.map(function(x, i) { return '<option value="' + i + '"' + (i === BIZ.active ? ' selected' : '') + '>' + escChat(x.business.name) + '</option>'; }).join('') + '</select>'
      : '';
    head.innerHTML = '<div class="biz-head">' +
      '<div class="biz-logo">' + (b.logo ? '<img src="' + escChat(b.logo) + '" alt="">' : '<svg class=ic aria-hidden=true><use href=#i-store></use></svg>') + '</div>' +
      '<div class="biz-head-txt"><h2>' + escChat(b.name) + '</h2><span>' + escChat(bizTypeLabel(b.bizType)) + ' · You\'re the ' + escChat(BIZ_ROLES[m.role].label.toLowerCase()) + '</span></div>' +
      sw + '</div>';
  }
  var list = [['profile', 'Business & tax']];
  if (m.staff) list.push(['staff', 'Staff & roles']);
  list.push(['branches', 'Branches']);
  if (bizCan(m, 'receipts')) list.push(['receipts', 'Receipts & invoices']);
  if (!list.some(function(t) { return t[0] === BIZ.tab; })) BIZ.tab = 'profile';
  if (tabs) tabs.innerHTML = list.map(function(t) {
    return '<button role="tab" class="biz-tab' + (t[0] === BIZ.tab ? ' active' : '') + '" aria-selected="' + (t[0] === BIZ.tab) + '" onclick="bizTab(\'' + t[0] + '\')">' + t[1] + '</button>';
  }).join('');
  var panel = document.getElementById('bizPanel');
  if (BIZ.tab === 'profile') panel.innerHTML = bizProfileForm(m, false);
  else if (BIZ.tab === 'staff') panel.innerHTML = bizStaffPanel(m);
  else if (BIZ.tab === 'branches') panel.innerHTML = bizBranchesPanel(m);
  else if (BIZ.tab === 'receipts') { panel.innerHTML = '<p class="biz-muted">Loading orders…</p>'; bizLoadReceipts(m); }
}
function bizTab(t) { BIZ.tab = t; BIZ.editBranch = null; drawBusinessPage(); }

/* Business & tax */
function bizProfileForm(m, creating) {
  var b = (m && m.business) || {};
  var ro = !creating && m.role !== 'owner';
  var dis = ro ? ' disabled' : '';
  BIZ.logo = undefined;
  var types = BIZ_TYPES.map(function(t) { return '<option value="' + t[0] + '"' + ((b.bizType || 'agrovet') === t[0] ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('');
  return '<div class="farm-log-card biz-card">' +
    (ro ? '<p class="biz-note">Only the owner can change these details.</p>' : '') +
    '<div class="biz-logo-row"><div class="biz-logo big" id="bizLogoPrev">' + (b.logo ? '<img src="' + escChat(b.logo) + '" alt="">' : '<svg class=ic aria-hidden=true><use href=#i-store></use></svg>') + '</div>' +
      (ro ? '' : '<div><label class="ml-btn"><input type="file" accept="image/*" hidden onchange="bizPickLogo(this)"><svg class=ic aria-hidden=true><use href=#i-camera></use></svg> ' + (b.logo ? 'Change logo' : 'Add logo') + '</label>' +
        (b.logo ? ' <button type="button" class="ml-btn ml-del" onclick="bizRemoveLogo()">Remove</button>' : '') +
        '<div class="farm-field-hint">Optional. Shown on receipts and your shop page.</div></div>') + '</div>' +
    '<div class="form-group"><label for="bizName">Business name *</label><input id="bizName" maxlength="80" value="' + escChat(b.name || '') + '" placeholder="e.g. Kabati Agrovet"' + dis + '>' +
      '<div class="farm-field-hint">Printed at the top of every receipt and invoice.</div></div>' +
    '<div class="form-row"><div class="form-group"><label for="bizType">Type of business</label><select id="bizType"' + dis + '>' + types + '</select></div>' +
      '<div class="form-group"><label for="bizKra">KRA PIN</label><input id="bizKra" maxlength="11" value="' + escChat(b.kraPin || '') + '" placeholder="e.g. P051234567X" style="text-transform:uppercase"' + dis + '></div></div>' +
    '<label class="biz-check"><input type="checkbox" id="bizVat"' + (b.vatRegistered ? ' checked' : '') + dis + '> Registered for VAT (receipts say prices include VAT)</label>' +
    '<div class="form-row"><div class="form-group"><label for="bizPhone">Phone</label><input id="bizPhone" type="tel" maxlength="20" value="' + escChat(b.phone || '') + '" placeholder="e.g. 0712 345 678"' + dis + '></div>' +
      '<div class="form-group"><label for="bizEmail">Email</label><input id="bizEmail" type="email" maxlength="120" value="' + escChat(b.email || '') + '" placeholder="e.g. sales@kabatiagrovet.co.ke"' + dis + '></div></div>' +
    '<div class="form-row"><div class="form-group"><label for="bizCounty">County</label><select id="bizCounty"' + dis + '>' + bizCountyOptions(b.county || (creating && CURRENT_USER && CURRENT_USER.location) || '') + '</select></div>' +
      '<div class="form-group"><label for="bizTown">Town</label><input id="bizTown" maxlength="60" value="' + escChat(b.town || '') + '" placeholder="e.g. Kenol"' + dis + '></div></div>' +
    '<div class="form-group"><label for="bizAddress">Address</label><input id="bizAddress" maxlength="160" value="' + escChat(b.address || '') + '" placeholder="e.g. Shop 4, Kenol Market, along Thika Road"' + dis + '></div>' +
    '<div class="form-group"><label for="bizFooter">Receipt note</label><input id="bizFooter" maxlength="200" value="' + escChat(b.receiptFooter || '') + '" placeholder="e.g. Thank you for your business. Goods once sold are not returnable."' + dis + '>' +
      '<div class="farm-field-hint">Printed at the bottom of receipts and invoices.</div></div>' +
    (ro ? '' : '<button class="btn-primary biz-wide-btn" id="bizSaveBtn" onclick="bizSaveProfile(' + (creating ? 'true' : 'false') + ')"><svg class=ic aria-hidden=true><use href=#i-save></use></svg> ' + (creating ? 'Create business account' : 'Save changes') + '</button>') +
  '</div>' +
  (!creating && m.role !== 'owner' ? '<button class="btn-retry biz-wide-btn" onclick="bizLeave(' + b.id + ')">Leave this business</button>' : '');
}

function bizPickLogo(input) {
  var file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  if (!/^image\//.test(file.type)) { showToast('Please choose a photo', 'warn'); return; }
  var reader = new FileReader();
  reader.onload = function(ev) {
    squareJpeg(ev.target.result, 240, 0.85).then(function(img) {
      BIZ.logo = img;
      var p = document.getElementById('bizLogoPrev');
      if (p) p.innerHTML = '<img src="' + img + '" alt="">';
    }).catch(function(e) { showToast(e.message || 'Could not read that photo', 'error'); });
  };
  reader.readAsDataURL(file);
}
function bizRemoveLogo() {
  BIZ.logo = '';
  var p = document.getElementById('bizLogoPrev');
  if (p) p.innerHTML = '<svg class=ic aria-hidden=true><use href=#i-store></use></svg>';
}

function bizSaveProfile(creating) {
  var name = bizVal('bizName');
  if (name.length < 2) { showToast('Please enter the business name', 'warn'); document.getElementById('bizName').focus(); return; }
  var kra = bizVal('bizKra').toUpperCase().replace(/\s/g, '');
  if (kra && !/^[AP]\d{9}[A-Z]$/.test(kra)) { showToast('A KRA PIN looks like P051234567X', 'warn'); document.getElementById('bizKra').focus(); return; }
  var payload = {
    name: name, bizType: bizVal('bizType') || 'agrovet', kraPin: kra,
    vatRegistered: !!(document.getElementById('bizVat') || {}).checked,
    phone: bizVal('bizPhone'), email: bizVal('bizEmail'), county: bizVal('bizCounty'), town: bizVal('bizTown'),
    address: bizVal('bizAddress'), receiptFooter: bizVal('bizFooter')
  };
  if (BIZ.logo !== undefined) payload.logo = BIZ.logo;
  var btn = document.getElementById('bizSaveBtn');
  if (btn) { btn.disabled = true; }
  trpcMutation('business.saveProfile', payload).then(function(res) {
    showToast(res.created ? 'Business account created' : 'Business details saved', 'success');
    BIZ.setup = false;
    BIZ.logo = undefined;
    if (res.created) {
      BIZ.active = 0;
      if (CURRENT_USER) CURRENT_USER.userType = 'business';
      if (typeof checkAuthState === 'function') checkAuthState();
    }
    renderBusinessPage();
  }).catch(function(e) {
    if (btn) btn.disabled = false;
    showToast(e.message, 'error');
  });
}

function bizLeave(businessId) {
  if (!confirm('Leave this business? You will no longer see its listings and orders.')) return;
  trpcMutation('business.leave', { businessId: businessId }).then(function() {
    showToast('You left the business', 'info');
    BIZ.active = 0; BIZ.data = null;
    renderBusinessPage();
  }).catch(function(e) { showToast(e.message, 'error'); });
}

/* Staff & roles */
function bizBranchName(m, id) {
  if (id == null) return 'All branches';
  for (var i = 0; i < m.branches.length; i++) if (m.branches[i].id === id) return m.branches[i].name;
  return 'All branches';
}
function bizBranchOptions(m, selected, withAll) {
  return (withAll ? '<option value="">All branches</option>' : '') + m.branches.map(function(br) {
    return '<option value="' + br.id + '"' + (br.id === selected ? ' selected' : '') + '>' + escChat(br.name) + '</option>';
  }).join('');
}
function bizStaffPanel(m) {
  var owner = m.role === 'owner';
  var rows = (m.staff || []).map(function(s) {
    var who = '<div class="biz-person"><b>' + escChat(s.name || s.email || 'Owner') + '</b>' + (s.name && s.email ? '<small>' + escChat(s.email) + '</small>' : '') + '</div>';
    var status = s.status === 'invited' ? '<span class="biz-status invited" title="They join when they sign in with this Google email">Invited</span>' : '<span class="biz-status">Active</span>';
    var roleCell, branchCell, act = '';
    if (s.isOwner || !owner) {
      roleCell = '<span class="biz-role-pill">' + BIZ_ROLES[s.role].label + '</span>';
      branchCell = '<span class="biz-muted-sm">' + escChat(s.isOwner ? 'All branches' : bizBranchName(m, s.branchId)) + '</span>';
    } else {
      roleCell = '<select class="biz-mini-sel" aria-label="Role" onchange="bizUpdateStaff(' + s.id + ',{role:this.value})">' +
        ['manager', 'sales', 'stock'].map(function(r) { return '<option value="' + r + '"' + (r === s.role ? ' selected' : '') + '>' + BIZ_ROLES[r].label + '</option>'; }).join('') + '</select>';
      branchCell = '<select class="biz-mini-sel" aria-label="Branch" onchange="bizUpdateStaff(' + s.id + ',{branchId:this.value?Number(this.value):null})">' + bizBranchOptions(m, s.branchId, true) + '</select>';
      act = '<button class="biz-icon-btn" title="Remove" aria-label="Remove ' + escChat(s.name || s.email) + '" onclick="bizRemoveStaff(' + s.id + ')"><svg class=ic aria-hidden=true><use href=#i-trash-2></use></svg></button>';
    }
    return '<div class="biz-staff-row">' + who + '<div class="biz-staff-meta">' + roleCell + branchCell + status + act + '</div></div>';
  }).join('');
  var roles = '<div class="biz-roles">' + ['owner', 'manager', 'sales', 'stock'].map(function(r) {
    return '<div><b>' + BIZ_ROLES[r].label + '</b><span>' + BIZ_ROLES[r].desc + '</span></div>';
  }).join('') + '</div>';
  var invite = owner
    ? '<div class="farm-log-card biz-card"><div class="farm-log-title"><svg class=ic aria-hidden=true><use href=#i-user-plus></use></svg> Add staff</div>' +
        '<p class="acct-wa-hint" style="margin-bottom:12px">Enter the Google (Gmail) address they sign in with. They join your business as soon as they sign in.</p>' +
        '<div class="form-row"><div class="form-group"><label for="bizStEmail">Google email *</label><input id="bizStEmail" type="email" maxlength="120" placeholder="e.g. mary@gmail.com"></div>' +
        '<div class="form-group"><label for="bizStName">Name</label><input id="bizStName" maxlength="60" placeholder="e.g. Mary Wanjiku"></div></div>' +
        '<div class="form-row"><div class="form-group"><label for="bizStRole">Role</label><select id="bizStRole">' +
          ['sales', 'stock', 'manager'].map(function(r) { return '<option value="' + r + '">' + BIZ_ROLES[r].label + '</option>'; }).join('') + '</select></div>' +
        '<div class="form-group"><label for="bizStBranch">Branch</label><select id="bizStBranch">' + bizBranchOptions(m, null, true) + '</select></div></div>' +
        '<button class="btn-primary biz-wide-btn" onclick="bizInviteStaff()"><svg class=ic aria-hidden=true><use href=#i-user-plus></use></svg> Add staff member</button></div>'
    : '<p class="biz-note">Only the owner can add or change staff.</p>';
  return '<div class="farm-log-card biz-card"><div class="farm-log-title"><svg class=ic aria-hidden=true><use href=#i-users></use></svg> Staff (' + (m.staff || []).length + ')</div>' + rows + '</div>' +
    invite +
    '<div class="farm-log-card biz-card"><div class="farm-log-title">What each role can do</div>' + roles + '</div>';
}
function bizInviteStaff() {
  var m = bizCurrent();
  var email = bizVal('bizStEmail').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showToast('Enter their Google email address', 'warn'); document.getElementById('bizStEmail').focus(); return; }
  var br = bizVal('bizStBranch');
  trpcMutation('business.inviteStaff', {
    businessId: m.business.id, email: email, name: bizVal('bizStName') || undefined,
    role: bizVal('bizStRole') || 'sales', branchId: br ? Number(br) : null
  }).then(function(res) {
    showToast(res.status === 'active' ? 'Staff member added' : 'Invite saved. They join when they sign in with ' + email, 'success');
    renderBusinessPage();
  }).catch(function(e) { showToast(e.message, 'error'); });
}
function bizUpdateStaff(id, change) {
  var m = bizCurrent();
  var payload = { businessId: m.business.id, id: id };
  for (var k in change) payload[k] = change[k];
  trpcMutation('business.updateStaff', payload).then(function() {
    showToast('Saved', 'success');
    renderBusinessPage();
  }).catch(function(e) { showToast(e.message, 'error'); renderBusinessPage(); });
}
function bizRemoveStaff(id) {
  if (!confirm('Remove this staff member? They will lose access to the business.')) return;
  var m = bizCurrent();
  trpcMutation('business.removeStaff', { businessId: m.business.id, id: id }).then(function() {
    showToast('Staff member removed', 'info');
    renderBusinessPage();
  }).catch(function(e) { showToast(e.message, 'error'); });
}

/* Branches */
function bizBranchForm(m, br) {
  br = br || {};
  var p = br.id ? 'bizBrE' : 'bizBrN';
  return '<div class="biz-branch-form">' +
    '<div class="form-row"><div class="form-group"><label for="' + p + 'Name">Branch name *</label><input id="' + p + 'Name" maxlength="60" value="' + escChat(br.name || '') + '" placeholder="e.g. Thika branch"></div>' +
      '<div class="form-group"><label for="' + p + 'Phone">Phone</label><input id="' + p + 'Phone" type="tel" maxlength="20" value="' + escChat(br.phone || '') + '" placeholder="e.g. 0712 345 678"></div></div>' +
    '<div class="form-row"><div class="form-group"><label for="' + p + 'County">County</label><select id="' + p + 'County">' + bizCountyOptions(br.county || '') + '</select></div>' +
      '<div class="form-group"><label for="' + p + 'Town">Town</label><input id="' + p + 'Town" maxlength="60" value="' + escChat(br.town || '') + '" placeholder="e.g. Thika"></div></div>' +
    '<div class="form-group"><label for="' + p + 'Address">Address</label><input id="' + p + 'Address" maxlength="160" value="' + escChat(br.address || '') + '" placeholder="e.g. Next to the bus stage"></div>' +
    '<div class="biz-btn-row"><button class="btn-primary" onclick="bizSaveBranch(' + (br.id || 0) + ')"><svg class=ic aria-hidden=true><use href=#i-save></use></svg> ' + (br.id ? 'Save branch' : 'Add branch') + '</button>' +
      (br.id ? '<button class="btn-outline-green" onclick="BIZ.editBranch=null;drawBusinessPage()">Cancel</button>' : '') + '</div>' +
  '</div>';
}
function bizBranchesPanel(m) {
  var edit = bizCan(m, 'branches');
  var rows = m.branches.map(function(br) {
    if (BIZ.editBranch === br.id) return '<div class="biz-branch-row editing">' + bizBranchForm(m, br) + '</div>';
    var place = [br.address, br.town, br.county].filter(Boolean).join(', ');
    return '<div class="biz-branch-row"><div class="biz-person"><b>' + escChat(br.name) + (br.isMain ? ' <span class="biz-status">Main</span>' : '') + '</b>' +
        '<small>' + escChat(place || 'No address yet') + (br.phone ? ' · ' + escChat(br.phone) : '') + '</small></div>' +
      (edit ? '<div class="biz-staff-meta"><button class="biz-icon-btn" title="Edit" aria-label="Edit ' + escChat(br.name) + '" onclick="BIZ.editBranch=' + br.id + ';drawBusinessPage()"><svg class=ic aria-hidden=true><use href=#i-pencil></use></svg></button>' +
        (br.isMain ? '' : '<button class="biz-icon-btn" title="Remove" aria-label="Remove ' + escChat(br.name) + '" onclick="bizRemoveBranch(' + br.id + ')"><svg class=ic aria-hidden=true><use href=#i-trash-2></use></svg></button>') + '</div>' : '') +
    '</div>';
  }).join('');
  return '<div class="farm-log-card biz-card"><div class="farm-log-title"><svg class=ic aria-hidden=true><use href=#i-building-2></use></svg> Branches (' + m.branches.length + ')</div>' +
      (rows || '<p class="biz-muted">No branches yet.</p>') +
      '<div class="farm-field-hint" style="margin-top:10px">Listings show the branch they are sold from, and receipts print that branch\'s address and phone.</div></div>' +
    (edit && BIZ.editBranch == null ? '<div class="farm-log-card biz-card"><div class="farm-log-title"><svg class=ic aria-hidden=true><use href=#i-plus></use></svg> Add a branch</div>' + bizBranchForm(m, null) + '</div>' : '') +
    (edit ? '' : '<p class="biz-note">Only the owner or a manager can change branches.</p>');
}
function bizSaveBranch(id) {
  var m = bizCurrent();
  var p = id ? 'bizBrE' : 'bizBrN';
  var name = bizVal(p + 'Name');
  if (name.length < 2) { showToast('Please enter the branch name', 'warn'); document.getElementById(p + 'Name').focus(); return; }
  var payload = { businessId: m.business.id, name: name, phone: bizVal(p + 'Phone'), county: bizVal(p + 'County'), town: bizVal(p + 'Town'), address: bizVal(p + 'Address') };
  if (id) payload.id = id;
  trpcMutation(id ? 'business.updateBranch' : 'business.addBranch', payload).then(function() {
    showToast(id ? 'Branch saved' : 'Branch added', 'success');
    BIZ.editBranch = null;
    renderBusinessPage();
  }).catch(function(e) { showToast(e.message, 'error'); });
}
function bizRemoveBranch(id) {
  if (!confirm('Remove this branch? Its listings move to the main branch.')) return;
  var m = bizCurrent();
  trpcMutation('business.removeBranch', { businessId: m.business.id, id: id }).then(function() {
    showToast('Branch removed', 'info');
    renderBusinessPage();
  }).catch(function(e) { showToast(e.message, 'error'); });
}

/* Receipts & invoices: this business's sales */
function bizLoadReceipts(m) {
  bizQuery('market.myOrders').then(function(rows) {
    var panel = document.getElementById('bizPanel');
    if (!panel || BIZ.tab !== 'receipts' || bizCurrent() !== m) return;
    var mine = (rows || []).filter(function(o) { return o.role === 'farmer' && o.sellerId === m.business.ownerId && o.status !== 'cancelled'; });
    if (!mine.length) {
      panel.innerHTML = '<div class="farm-log-card biz-card"><p class="biz-muted">No sales yet. When a buyer orders from ' + escChat(m.business.name) + ', a receipt (paid) or invoice (not yet paid) appears here, ready to print.</p></div>';
      return;
    }
    var total = 0, paid = 0;
    mine.forEach(function(o) { total += o.totalAmount; if (o.paid) paid += o.totalAmount; });
    panel.innerHTML = '<div class="biz-stats"><div><b>' + mine.length + '</b><span>Orders</span></div><div><b>KSh ' + Math.round(total).toLocaleString() + '</b><span>Total sales</span></div><div><b>KSh ' + Math.round(paid).toLocaleString() + '</b><span>Paid</span></div></div>' +
      '<div class="farm-log-card biz-card">' + mine.map(function(o) {
        var d = o.createdAt ? new Date(o.createdAt).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
        return '<div class="biz-sale-row"><div class="biz-person"><b>' + escChat(listingDisplayName(o.cropName, o.variety)) + ' · KSh ' + o.totalAmount.toLocaleString() + '</b>' +
          '<small>#' + o.id + ' · ' + escChat(o.counterpartyName) + ' · ' + d + ' · ' + (o.paid ? 'Paid' : 'Not paid') + '</small></div>' +
          '<button class="order-receipt-btn" onclick="openReceipt(' + o.id + ')"><svg class=ic aria-hidden=true><use href=#i-receipt></use></svg> ' + (o.paid ? 'Receipt' : 'Invoice') + '</button></div>';
      }).join('') + '</div>';
  }).catch(function(e) {
    var panel = document.getElementById('bizPanel');
    if (panel) panel.innerHTML = '<p class="biz-muted">' + escChat(e.message) + '</p>';
  });
}

/* ── Receipt / invoice (printable) ── */
function kes(n) { return 'KSh ' + Number(n || 0).toLocaleString('en-KE', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
function openReceipt(orderId) {
  closeReceipt();
  var m = document.createElement('div');
  m.id = 'receiptModal';
  m.innerHTML = '<div class="mpesa-overlay" onclick="closeReceipt()"></div><div class="receipt-sheet" role="dialog" aria-label="Receipt"><p class="biz-muted">Loading…</p></div>';
  document.body.appendChild(m);
  bizQuery('business.receipt', { orderId: orderId }).then(function(r) {
    var sheet = m.querySelector('.receipt-sheet');
    if (sheet) sheet.innerHTML = receiptHTML(r) +
      '<div class="receipt-actions no-print"><button class="btn-primary" onclick="printReceipt()"><svg class=ic aria-hidden=true><use href=#i-printer></use></svg> Print or save as PDF</button>' +
      '<button class="btn-outline-green" onclick="closeReceipt()">Close</button></div>';
  }).catch(function(e) { closeReceipt(); showToast(e.message, 'error'); });
}
function closeReceipt() {
  var m = document.getElementById('receiptModal');
  if (m) m.remove();
  document.body.classList.remove('printing-receipt');
}
function printReceipt() {
  document.body.classList.add('printing-receipt');
  var done = function() { document.body.classList.remove('printing-receipt'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
  setTimeout(done, 1500);
}
function receiptHTML(r) {
  var s = r.seller;
  var date = function(d) { return d ? new Date(d).toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric' }) : ''; };
  var statusLabel = { pending: 'Pending', confirmed: 'Confirmed', in_transit: 'In transit', delivered: 'Delivered', cancelled: 'Cancelled' }[r.status] || r.status;
  var head = '<div class="rc-head">' +
    (s.logo ? '<img class="rc-logo" src="' + escChat(s.logo) + '" alt="">' : '') +
    '<div class="rc-seller"><div class="rc-name">' + escChat(s.name) + '</div>' +
      (s.branch ? '<div>' + escChat(s.branch) + '</div>' : '') +
      (s.address ? '<div>' + escChat(s.address) + '</div>' : '') +
      (s.phone ? '<div>Tel: ' + escChat(s.phone) + '</div>' : '') +
      (s.email ? '<div>' + escChat(s.email) + '</div>' : '') +
      (s.kraPin ? '<div>KRA PIN: <b>' + escChat(s.kraPin) + '</b></div>' : '') +
    '</div>' +
    '<div class="rc-doc"><div class="rc-kind">' + (r.kind === 'receipt' ? 'RECEIPT' : 'INVOICE') + '</div>' +
      '<div>No. <b>' + escChat(r.number) + '</b></div><div>' + date(r.date) + '</div><div>Order #' + r.orderId + '</div></div>' +
  '</div>';
  var items = r.items.map(function(it) {
    return '<tr><td>' + escChat(it.name) + '<small>' + escChat(it.unitLabel) + '</small></td><td class="num">' + it.quantity + '</td><td class="num">' + kes(it.unitPrice) + '</td><td class="num">' + kes(it.total) + '</td></tr>';
  }).join('');
  var payLine = r.refunded ? 'Refunded'
    : r.paid ? 'Paid on ' + date(r.paidAt) + ' via Shamba Sokoni'
    : 'Not yet paid · Pay through Shamba Sokoni';
  return '<div class="receipt-doc" id="receiptDoc">' + head +
    '<div class="rc-parties"><div><span>Billed to</span><b>' + escChat(r.buyer.name) + '</b>' + (r.buyer.phone ? '<div>' + escChat(r.buyer.phone) + '</div>' : '') + '</div>' +
      '<div><span>Order</span><b>' + escChat(statusLabel) + '</b><div>' + (r.deliveryMethod === 'delivery' ? 'Delivery' : 'Pickup') + ' · Ordered ' + date(r.orderedAt) + '</div></div></div>' +
    '<table class="rc-items"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead><tbody>' + items + '</tbody></table>' +
    '<div class="rc-totals"><div><span>Subtotal</span><span>' + kes(r.subtotal) + '</span></div>' +
      '<div class="rc-grand"><span>Total</span><span>' + kes(r.total) + '</span></div>' +
      (s.vatRegistered ? '<div class="rc-vat">Prices include VAT at 16%</div>' : '') + '</div>' +
    '<div class="rc-pay' + (r.paid ? ' paid' : '') + '">' + escChat(payLine) + '</div>' +
    (r.notes ? '<div class="rc-notes"><span>Notes</span>' + escChat(r.notes) + '</div>' : '') +
    (s.footer ? '<div class="rc-footer">' + escChat(s.footer) + '</div>' : '') +
    '<div class="rc-brand">Sold on Shamba Sokoni · shambasokoni.com</div>' +
  '</div>';
}

/* ── Business details on a seller's shop page ── */
function businessShopHTML(b) {
  var place = [b.address, b.town, b.county].filter(Boolean).join(', ');
  var branches = (b.branches || []).filter(function(br) { return !br.isMain; });
  return '<div class="fs-biz">' +
    '<div class="fs-biz-top">' +
      '<div><span class="biz-role-pill">' + escChat(bizTypeLabel(b.bizType)) + '</span>' +
      (place ? '<div class="fs-biz-line"><svg class=ic aria-hidden=true><use href=#i-map-pin></use></svg> ' + escChat(place) + '</div>' : '') +
      (b.email ? '<div class="fs-biz-line">' + escChat(b.email) + '</div>' : '') + '</div></div>' +
    (branches.length ? '<div class="fs-biz-branches"><b>Branches</b>' + branches.map(function(br) {
      return '<div>' + escChat(br.name) + (br.town || br.county ? ' · ' + escChat([br.town, br.county].filter(Boolean).join(', ')) : '') + (br.phone ? ' · ' + escChat(br.phone) : '') + '</div>';
    }).join('') + '</div>' : '') +
  '</div>';
}

/* ── Sell form: post for a business (and which branch) ── */
var SELL_BIZ = null;
function prefillSellBusiness() {
  var row = document.getElementById('sellBizRow');
  if (!row) return;
  if (!CURRENT_USER) { row.style.display = 'none'; SELL_BIZ = null; return; }
  bizQuery('business.mine').then(function(d) {
    var mems = ((d && d.memberships) || []).filter(function(m) { return bizCan(m, 'listings'); });
    SELL_BIZ = mems;
    if (!mems.length) { row.style.display = 'none'; return; }
    var owns = mems.some(function(m) { return m.role === 'owner'; });
    var sel = document.getElementById('fSellAs');
    sel.innerHTML = (owns ? '' : '<option value="">Myself</option>') + mems.map(function(m) {
      return '<option value="' + m.business.id + '">' + escChat(m.business.name) + '</option>';
    }).join('');
    row.style.display = '';
    sellBizChanged();
  }).catch(function() { row.style.display = 'none'; });
}
function sellBizChanged() {
  var sel = document.getElementById('fSellAs'), brSel = document.getElementById('fSellBranch'), brWrap = document.getElementById('sellBranchWrap');
  if (!sel || !brSel) return;
  var m = null;
  (SELL_BIZ || []).forEach(function(x) { if (String(x.business.id) === sel.value) m = x; });
  if (!m || m.branches.length < 2 && m.branchId == null) { if (brWrap) brWrap.style.display = 'none'; brSel.innerHTML = ''; return; }
  var list = m.branchId != null ? m.branches.filter(function(b) { return b.id === m.branchId; }) : m.branches;
  brSel.innerHTML = list.map(function(b) { return '<option value="' + b.id + '">' + escChat(b.name) + '</option>'; }).join('');
  if (brWrap) brWrap.style.display = '';
}
function sellBusinessPayload() {
  var row = document.getElementById('sellBizRow');
  if (!row || row.style.display === 'none') return {};
  var biz = (document.getElementById('fSellAs') || {}).value;
  var br = (document.getElementById('fSellBranch') || {}).value;
  var out = {};
  if (biz) out.businessId = Number(biz);
  if (biz && br) out.branchId = Number(br);
  return out;
}
