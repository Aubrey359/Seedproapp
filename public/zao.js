/* ══════════════════════════════════════════════════════════════════════
   Zao — the farming advisor chat (Uliza Zao page).

   Replies stream from POST /api/zao/chat (Server-Sent Events). Signed-in
   farmers keep several conversations on the server (advisory.list/get/
   rename/deleteConversation); guests keep theirs in this browser's
   localStorage and send recent turns back with each message.
   ══════════════════════════════════════════════════════════════════════ */

// Which language Zao replies in (and this page's own text) — persisted.
// Farmers can still write in either language; Zao answers in the language
// they actually write in.
var CHAT_LANG = (function() {
  try { return localStorage.getItem('chatLang') === 'sw' ? 'sw' : 'en'; } catch (e) { return 'en'; }
})();

var ZAO_TEXT = {
  en: {
    heroSubtitle: 'Your farming advisor — crops, livestock, pests, soil, fertiliser, costs and selling. Send a photo for a crop check.',
    onlineStatus: 'Online · Kenyan farming advisor',
    gateTitle: 'Sign in to chat',
    gateText: "Zao remembers your conversations when you're signed in — it's free. You can also chat as a guest right away.",
    gateBtn: 'Sign In',
    inputPlaceholder: 'Ask Zao about your farm…',
    captionPlaceholder: 'Add a note (optional)…',
    attachTitle: 'Choose a photo', cameraTitle: 'Take a photo', sendTitle: 'Send', stopTitle: 'Stop',
    newChat: 'New chat', history: 'Conversations', noConvos: 'No conversations yet.',
    guestNote: 'Saved on this device only. Sign in to keep your chats on every device.',
    deleteConfirm: 'Delete this conversation? This cannot be undone.',
    renamePrompt: 'Rename conversation',
    rename: 'Rename', del: 'Delete', copy: 'Copy', copied: 'Copied', regenerate: 'Regenerate', retry: 'Try again',
    thinking: 'Zao is thinking…', searching: 'Searching trusted sources…', writing: 'Zao is writing…',
    stopped: 'Stopped', sources: 'Sources', you: 'You', today: 'Today', yesterday: 'Yesterday',
    disclaimer: 'Zao can make mistakes. Check important decisions with your local extension officer, agrovet or vet.',
    offline: 'Basic answer — the AI advisor is not available right now.',
    photoShared: 'Photo', removePhoto: 'Remove photo',
    networkError: "Couldn't reach Zao. Check your connection and try again.",
    photoTooBig: 'That photo is too large. Please try another one.',
    welcomeTitle: "Habari! I'm Zao 🌱",
    welcomeText: 'Ask me anything about your shamba — I can diagnose crop problems from a photo, build a growing guide, work out fertiliser and costs, and help you plan and sell. Tell me your county so my advice fits your area.',
    caps: [
      ['i-camera', 'Check a sick plant', 'Send a photo, or describe what you see', '__photo__'],
      ['i-sprout', 'Growing guide', 'Step by step, from seed to harvest', 'Give me a complete guide to growing tomatoes on a quarter acre.'],
      ['i-ruler', 'Farm calculator', 'Fertiliser, seed, spacing, profit', 'How much DAP and CAN do I need for 2 acres of maize, and what will it cost?'],
      ['i-trending-up', 'Plan & sell', 'Budgets, storage, buyers, timing', 'Help me make a budget for 1,000 broiler chicks.'],
    ],
    starters: ['My kale leaves have holes', 'Best maize variety for my area?', 'Tomato profit on ¼ acre', 'How do I start a dairy farm?'],
  },
  sw: {
    heroSubtitle: 'Mshauri wako wa kilimo — mazao, mifugo, wadudu, udongo, mbolea, gharama na mauzo. Tuma picha ukaguliwe zao.',
    onlineStatus: 'Mtandaoni · Mshauri wa kilimo Kenya',
    gateTitle: 'Ingia ili kuzungumza',
    gateText: 'Zao hukumbuka mazungumzo yako ukiingia — ni bure. Unaweza pia kuzungumza kama mgeni papo hapo.',
    gateBtn: 'Ingia',
    inputPlaceholder: 'Muulize Zao kuhusu shamba…',
    captionPlaceholder: 'Ongeza maelezo (si lazima)…',
    attachTitle: 'Chagua picha', cameraTitle: 'Piga picha', sendTitle: 'Tuma', stopTitle: 'Simamisha',
    newChat: 'Mazungumzo mapya', history: 'Mazungumzo', noConvos: 'Bado hakuna mazungumzo.',
    guestNote: 'Yamehifadhiwa kwenye kifaa hiki tu. Ingia ili mazungumzo yako yapatikane kila kifaa.',
    deleteConfirm: 'Futa mazungumzo haya? Hayawezi kurudishwa.',
    renamePrompt: 'Badilisha jina la mazungumzo',
    rename: 'Badilisha jina', del: 'Futa', copy: 'Nakili', copied: 'Imenakiliwa', regenerate: 'Jibu upya', retry: 'Jaribu tena',
    thinking: 'Zao anafikiria…', searching: 'Anatafuta vyanzo vya kuaminika…', writing: 'Zao anaandika…',
    stopped: 'Imesimamishwa', sources: 'Vyanzo', you: 'Wewe', today: 'Leo', yesterday: 'Jana',
    disclaimer: 'Zao anaweza kukosea. Thibitisha maamuzi muhimu na afisa wa kilimo, agrovet au daktari wa mifugo.',
    offline: 'Jibu la msingi — mshauri wa AI hapatikani kwa sasa.',
    photoShared: 'Picha', removePhoto: 'Ondoa picha',
    networkError: 'Imeshindikana kumfikia Zao. Angalia mtandao wako kisha ujaribu tena.',
    photoTooBig: 'Picha hiyo ni kubwa mno. Tafadhali jaribu nyingine.',
    welcomeTitle: 'Habari! Mimi ni Zao 🌱',
    welcomeText: 'Niulize chochote kuhusu shamba lako — naweza kutambua matatizo ya mazao kupitia picha, kukupa mwongozo wa kilimo, kuhesabu mbolea na gharama, na kukusaidia kupanga na kuuza. Niambie kaunti yako ili ushauri wangu ufae eneo lako.',
    caps: [
      ['i-camera', 'Kagua mmea mgonjwa', 'Tuma picha, au eleza unachokiona', '__photo__'],
      ['i-sprout', 'Mwongozo wa kilimo', 'Hatua kwa hatua, mbegu hadi mavuno', 'Nipe mwongozo kamili wa kulima nyanya kwenye robo ekari.'],
      ['i-ruler', 'Kikokotoo cha shamba', 'Mbolea, mbegu, nafasi, faida', 'Nahitaji DAP na CAN kiasi gani kwa ekari 2 za mahindi, na gharama ni ngapi?'],
      ['i-trending-up', 'Panga na uuze', 'Bajeti, uhifadhi, wanunuzi, wakati', 'Nisaidie kupanga bajeti ya vifaranga 1,000 vya kuku wa nyama.'],
    ],
    starters: ['Sukuma wiki ina mashimo', 'Mbegu bora ya mahindi eneo langu?', 'Faida ya nyanya robo ekari', 'Nianzeje ufugaji wa ng\'ombe wa maziwa?'],
  },
};
function zt(k) { return (ZAO_TEXT[CHAT_LANG] || ZAO_TEXT.en)[k]; }

// Kept for older callers.
var CHAT_WORDS = { tomato: { en: 'Tomato', sw: 'Nyanya' }, maize: { en: 'Maize', sw: 'Mahindi' }, pests: { en: 'pests', sw: 'wadudu' }, avocado: { en: 'avocado', sw: 'parachichi' } };
function chatWord(key) { var w = CHAT_WORDS[key]; return w ? (w[CHAT_LANG] || w.en) : key; }

var ZAO = {
  mode: 'guest',        // 'guest' | 'user'
  convId: null,         // number (user) or string (guest)
  messages: [],
  convs: [],
  streaming: false,
  abort: null,
  pendingImage: null,   // compressed data URL waiting to be sent
  guestMemory: {},
  loadedFor: undefined, // which user id the page was last loaded for
};

function escChat(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function zIcon(id) { return '<svg class=ic aria-hidden=true><use href=#' + id + '></use></svg>'; }

/* ── Markdown (safe subset: escaped first, then formatted) ─────────────── */
function zaoInline(s) {
  // s is already HTML-escaped
  var codes = [];
  s = s.replace(/`([^`]+)`/g, function(_, c) { codes.push(c); return '\u0000' + (codes.length - 1) + '\u0000'; });
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, function(_, t, u) { return '<a href="' + u + '" target="_blank" rel="noopener nofollow">' + t + '</a>'; });
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?])/g, function(_, p, u) { return p + '<a href="' + u + '" target="_blank" rel="noopener nofollow">' + u.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40) + '</a>'; });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/__([^_]+)__/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\*)/g, '$1<em>$2</em>').replace(/(^|[^_\w])_([^_\s][^_]*?)_(?!\w)/g, '$1<em>$2</em>');
  s = s.replace(/\u0000(\d+)\u0000/g, function(_, i) { return '<code>' + codes[+i] + '</code>'; });
  return s;
}

function zaoMarkdown(src) {
  var lines = escChat(String(src || '').replace(/\r\n?/g, '\n')).split('\n');
  var out = [], i = 0;
  var isTableSep = function(l) { return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(l); };
  var cells = function(l) { return l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function(c) { return zaoInline(c.trim()); }); };
  while (i < lines.length) {
    var line = lines[i];
    if (/^\s*```/.test(line)) {
      var code = []; i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
      i++; out.push('<pre><code>' + code.join('\n') + '</code></pre>'); continue;
    }
    var h = /^\s*(#{1,4})\s+(.*)$/.exec(line);
    if (h) { var lvl = Math.min(4, h[1].length + 1); out.push('<h' + lvl + '>' + zaoInline(h[2]) + '</h' + lvl + '>'); i++; continue; }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
    if (/\|/.test(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      var head = cells(line); i += 2; var rows = [];
      while (i < lines.length && /\|/.test(lines[i]) && lines[i].trim()) rows.push(cells(lines[i++]));
      out.push('<div class="zao-table-wrap"><table><thead><tr>' + head.map(function(c) { return '<th>' + c + '</th>'; }).join('') + '</tr></thead><tbody>' +
        rows.map(function(r) { return '<tr>' + r.map(function(c) { return '<td>' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>');
      continue;
    }
    if (/^\s*&gt;\s?/.test(line)) {
      var q = [];
      while (i < lines.length && /^\s*&gt;\s?/.test(lines[i])) q.push(lines[i++].replace(/^\s*&gt;\s?/, ''));
      var qt = q.join('\n').trim();
      var cls = /^(⚠️|⚠|❗|🚫)/.test(qt) ? ' class="zao-warn"' : /^(💡|✅|🌱)/.test(qt) ? ' class="zao-tip"' : '';
      out.push('<blockquote' + cls + '>' + zaoInline(qt).replace(/\n/g, '<br>') + '</blockquote>');
      continue;
    }
    if (/^\s*([-*•])\s+/.test(line)) {
      var items = [];
      while (i < lines.length && (/^\s*([-*•])\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        if (/^\s*([-*•])\s+/.test(lines[i])) items.push(lines[i].replace(/^\s*([-*•])\s+/, '')); else items[items.length - 1] += ' ' + lines[i].trim();
        i++;
      }
      out.push('<ul>' + items.map(function(t) { return '<li>' + zaoInline(t) + '</li>'; }).join('') + '</ul>');
      continue;
    }
    var ol = /^\s*(\d+)[.)]\s+/.exec(line);
    if (ol) {
      var start = +ol[1], its = [];
      while (i < lines.length && (/^\s*\d+[.)]\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && its.length))) {
        if (/^\s*\d+[.)]\s+/.test(lines[i])) its.push(lines[i].replace(/^\s*\d+[.)]\s+/, '')); else its[its.length - 1] += ' ' + lines[i].trim();
        i++;
      }
      out.push('<ol' + (start !== 1 ? ' start="' + start + '"' : '') + '>' + its.map(function(t) { return '<li>' + zaoInline(t) + '</li>'; }).join('') + '</ol>');
      continue;
    }
    if (!line.trim()) { i++; continue; }
    var para = [];
    while (i < lines.length && lines[i].trim() && !/^\s*(#{1,4}\s|```|&gt;|[-*•]\s|\d+[.)]\s)/.test(lines[i]) && !(/\|/.test(lines[i]) && i + 1 < lines.length && isTableSep(lines[i + 1]))) para.push(lines[i++]);
    if (!para.length) { para.push(lines[i++]); }
    out.push('<p>' + zaoInline(para.join('\n')).replace(/\n/g, '<br>') + '</p>');
  }
  return out.join('');
}

/* ── Time formatting ───────────────────────────────────────────────────── */
function zaoTime(d) {
  if (!d) return '';
  var dt = new Date(d); if (isNaN(dt)) return '';
  var hm = dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  var today = new Date(); var y = new Date(); y.setDate(today.getDate() - 1);
  if (dt.toDateString() === today.toDateString()) return hm;
  if (dt.toDateString() === y.toDateString()) return zt('yesterday') + ' ' + hm;
  return dt.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ' ' + hm;
}
function zaoDay(d) {
  var dt = new Date(d); if (isNaN(dt)) return '';
  var today = new Date(); var y = new Date(); y.setDate(today.getDate() - 1);
  if (dt.toDateString() === today.toDateString()) return zt('today');
  if (dt.toDateString() === y.toDateString()) return zt('yesterday');
  return dt.toLocaleDateString([], { day: 'numeric', month: 'short', year: dt.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

/* ── Rendering ─────────────────────────────────────────────────────────── */
function zaoMsgEl(m, idx, isLastIn) {
  var out = m.direction === 'outgoing';
  var meta = m.metadata || {};
  var time = '<span class="zao-time">' + escChat(zaoTime(m.createdAt)) + '</span>';
  if (out) {
    var inner;
    if (m.messageType === 'image') {
      inner = '<img class="chat-photo" src="' + escChat(m.content) + '" alt="' + escChat(zt('photoShared')) + '" />' +
        (meta.caption ? '<div class="zao-caption">' + escChat(meta.caption) + '</div>' : '');
    } else inner = escChat(m.content);
    return '<div class="chat-msg out" data-i="' + idx + '"><div class="chat-msg-content"><div class="chat-bubble' + (m.messageType === 'image' ? ' photo' : '') + '">' + inner + '</div><div class="zao-msg-foot">' + time + '</div></div></div>';
  }
  var sources = (meta.sources || []).filter(function(s) { return s && /^https?:\/\//.test(s.url); });
  var srcHTML = sources.length ? '<div class="zao-sources"><span>' + escChat(zt('sources')) + ':</span>' + sources.map(function(s) {
    return '<a href="' + escChat(s.url) + '" target="_blank" rel="noopener nofollow">' + escChat(s.title || s.url) + '</a>';
  }).join('') + '</div>' : '';
  var badges = (meta.stopped ? '<span class="zao-badge">' + escChat(zt('stopped')) + '</span>' : '') + (meta.offline ? '<span class="zao-badge">' + escChat(zt('offline')) + '</span>' : '');
  var actions = '<button class="zao-act" onclick="zaoCopy(' + idx + ', this)" title="' + escChat(zt('copy')) + '" aria-label="' + escChat(zt('copy')) + '">' + zIcon('i-copy') + '</button>' +
    (isLastIn ? '<button class="zao-act" onclick="zaoRegenerate()" title="' + escChat(zt('regenerate')) + '" aria-label="' + escChat(zt('regenerate')) + '">' + zIcon('i-refresh-cw') + '</button>' : '');
  return '<div class="chat-msg in" data-i="' + idx + '"><div class="chat-avatar">' + ZAO_AVATAR_HTML + '</div><div class="chat-msg-content">' +
    '<div class="chat-bubble zao-md">' + zaoMarkdown(m.content) + '</div>' + srcHTML +
    '<div class="zao-msg-foot">' + time + badges + '<span class="zao-acts">' + actions + '</span></div></div></div>';
}

function zaoWelcomeHTML() {
  var caps = zt('caps').map(function(c, i) {
    return '<button class="zao-cap" onclick="zaoCap(' + i + ')">' + zIcon(c[0]) + '<span><b>' + escChat(c[1]) + '</b><small>' + escChat(c[2]) + '</small></span></button>';
  }).join('');
  return '<div class="zao-welcome"><div class="zao-welcome-av">' + ZAO_AVATAR_HTML + '</div><h3>' + escChat(zt('welcomeTitle')) + '</h3><p>' + escChat(zt('welcomeText')) + '</p><div class="zao-caps">' + caps + '</div></div>';
}

function zaoRender(keepScroll) {
  var el = document.getElementById('chatMessages');
  if (!el) return;
  var lastIn = -1;
  ZAO.messages.forEach(function(m, i) { if (m.direction === 'incoming') lastIn = i; });
  if (lastIn !== ZAO.messages.length - 1) lastIn = -1; // regenerate only when the reply is the latest message
  if (!ZAO.messages.length) { el.innerHTML = zaoWelcomeHTML(); }
  else {
    var html = '', lastDay = '';
    ZAO.messages.forEach(function(m, i) {
      var day = m.createdAt ? zaoDay(m.createdAt) : '';
      if (day && day !== lastDay) { html += '<div class="zao-day"><span>' + escChat(day) + '</span></div>'; lastDay = day; }
      html += zaoMsgEl(m, i, i === lastIn && !ZAO.streaming);
    });
    el.innerHTML = html;
  }
  if (!keepScroll) el.scrollTop = el.scrollHeight;
  zaoRenderSuggestions();
}

function zaoRenderSuggestions() {
  var box = document.getElementById('chatSuggestions');
  if (!box) return;
  if (ZAO.streaming) { box.innerHTML = ''; return; }
  var list = null;
  for (var i = ZAO.messages.length - 1; i >= 0; i--) {
    var m = ZAO.messages[i];
    if (m.direction === 'incoming') { list = m.metadata && m.metadata.suggestions; break; }
    if (m.direction === 'outgoing') break;
  }
  if (!ZAO.messages.length) list = zt('starters');
  box.innerHTML = (list || []).slice(0, 4).map(function(q) {
    return '<button data-q="' + escChat(q) + '" onclick="quickChatSend(this.dataset.q)">' + escChat(q) + '</button>';
  }).join('');
}

function zaoNearBottom() {
  var el = document.getElementById('chatMessages');
  return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 90;
}

/* ── Language ──────────────────────────────────────────────────────────── */
function setChatLang(lang) {
  CHAT_LANG = (lang === 'sw') ? 'sw' : 'en';
  try { localStorage.setItem('chatLang', CHAT_LANG); } catch (e) {}
  var set = function(id, v) { var el = document.getElementById(id); if (el) el.textContent = v; };
  set('chatHeroSubtitle', zt('heroSubtitle'));
  var st = document.getElementById('chatOnlineStatus');
  if (st) st.innerHTML = '<span class="chat-status-dot"></span>' + escChat(zt('onlineStatus'));
  set('chatGateTitle', zt('gateTitle')); set('chatGateText', zt('gateText'));
  set('zaoHistoryTitle', zt('history')); set('zaoDisclaimer', zt('disclaimer')); set('zaoGuestNote', zt('guestNote'));
  set('zaoNewLabel', zt('newChat'));
  var gb = document.getElementById('chatGateBtn'); if (gb) gb.innerHTML = zIcon('i-user') + ' ' + escChat(zt('gateBtn'));
  var titles = { zaoHistoryBtn: 'history', zaoNewBtn: 'newChat', chatAttachBtn: 'attachTitle', chatCameraBtn: 'cameraTitle', zaoRemovePhoto: 'removePhoto' };
  Object.keys(titles).forEach(function(id) { var b = document.getElementById(id); if (b) { b.title = zt(titles[id]); b.setAttribute('aria-label', zt(titles[id])); } });
  zaoUpdateInputState();
  var en = document.getElementById('chatLangEn'), sw = document.getElementById('chatLangSw');
  if (en) { en.classList.toggle('active', CHAT_LANG === 'en'); en.setAttribute('aria-pressed', CHAT_LANG === 'en'); }
  if (sw) { sw.classList.toggle('active', CHAT_LANG === 'sw'); sw.setAttribute('aria-pressed', CHAT_LANG === 'sw'); }
  if (!ZAO.streaming) zaoRender(true);
  zaoRenderHistory();
}

/* ── Guest storage (this device only) ──────────────────────────────────── */
var ZAO_GUEST_KEY = 'zaoGuestConvos', ZAO_GUEST_ACTIVE = 'zaoGuestActive';
function zaoGuestLoad() {
  var data = [];
  try { data = JSON.parse(localStorage.getItem(ZAO_GUEST_KEY) || '[]') || []; } catch (e) { data = []; }
  // One-time move of the old single guest history into a conversation.
  try {
    var old = localStorage.getItem('guestChatHistory');
    if (old) {
      var msgs = JSON.parse(old) || [];
      if (msgs.length) {
        var first = msgs.filter(function(m) { return m.direction === 'outgoing'; })[0];
        data.unshift({ id: 'g' + Date.now(), title: first ? String(first.content).slice(0, 48) : 'Earlier chat', lang: CHAT_LANG, memory: {}, updatedAt: Date.now(),
          messages: msgs.map(function(m) { return { direction: m.direction, content: String(m.content || ''), messageType: 'text', metadata: m.metadata || {} }; }) });
      }
      localStorage.removeItem('guestChatHistory');
      localStorage.setItem(ZAO_GUEST_KEY, JSON.stringify(data));
    }
  } catch (e) {}
  return data;
}
function zaoGuestSave() {
  if (ZAO.mode !== 'guest') return;
  var data = zaoGuestLoad().filter(function(c) { return c.id !== ZAO.convId; });
  if (ZAO.messages.length) {
    var cur = ZAO.convs.filter(function(c) { return c.id === ZAO.convId; })[0] || {};
    var stored = ZAO.messages.slice(-60).map(function(m) {
      var c = { direction: m.direction, content: m.content, messageType: m.messageType || 'text', metadata: m.metadata || {}, createdAt: m.createdAt };
      if (m.messageType === 'image') c.content = m.thumb || ''; // small thumbnail only
      return c;
    });
    data.unshift({ id: ZAO.convId, title: cur.title || '', lang: CHAT_LANG, memory: ZAO.guestMemory || {}, updatedAt: Date.now(), messages: stored });
  }
  data = data.slice(0, 20);
  for (var attempt = 0; attempt < 4; attempt++) {
    try { localStorage.setItem(ZAO_GUEST_KEY, JSON.stringify(data)); break; }
    catch (e) { data = data.slice(0, Math.max(1, data.length - 5)); } // storage full: drop oldest
  }
  try { localStorage.setItem(ZAO_GUEST_ACTIVE, ZAO.convId || ''); } catch (e) {}
  ZAO.convs = data.map(function(c) { return { id: c.id, title: c.title, lastMessageAt: c.updatedAt }; });
}

function zaoThumb(dataUrl) {
  return new Promise(function(resolve) {
    if (typeof compressImage !== 'function') return resolve('');
    compressImage(dataUrl, 220, 0.6).then(resolve, function() { resolve(''); });
  });
}

/* ── API helpers ───────────────────────────────────────────────────────── */
function zaoTrpcGet(path, input) {
  var q = input ? '?input=' + encodeURIComponent(JSON.stringify({ json: input })) : '';
  return fetch('/api/trpc/' + path + q, { credentials: 'same-origin' }).then(function(r) { return r.json(); }).then(function(d) {
    if (d.error) throw d.error;
    return d.result && d.result.data && d.result.data.json;
  });
}
function zaoTrpcPost(path, input) {
  return fetch('/api/trpc/' + path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ json: input }) })
    .then(function(r) { return r.json(); }).then(function(d) {
      if (d.error) throw d.error;
      return d.result && d.result.data && d.result.data.json;
    });
}

/* ── Loading conversations ─────────────────────────────────────────────── */
function showChatGate() {
  var gate = document.getElementById('chatSignInGate'), wrap = document.getElementById('chatWrap');
  if (gate) gate.style.display = ''; if (wrap) wrap.style.display = 'none';
}
function showChatUI() {
  var gate = document.getElementById('chatSignInGate'), wrap = document.getElementById('chatWrap');
  if (gate) gate.style.display = 'none'; if (wrap) wrap.style.display = '';
}

function loadChatMessages() {
  setChatLang(CHAT_LANG);
  showChatUI();
  var uid = (typeof CURRENT_USER !== 'undefined' && CURRENT_USER) ? CURRENT_USER.id : null;
  if (ZAO.streaming) return Promise.resolve();
  if (ZAO.loadedFor === uid && ZAO.messages.length) { zaoRender(); return Promise.resolve(); }
  ZAO.loadedFor = uid;
  var guestNote = document.getElementById('zaoGuestNote');
  if (!uid) {
    ZAO.mode = 'guest';
    if (guestNote) guestNote.style.display = '';
    var data = zaoGuestLoad();
    ZAO.convs = data.map(function(c) { return { id: c.id, title: c.title, lastMessageAt: c.updatedAt }; });
    var active = null; try { active = localStorage.getItem(ZAO_GUEST_ACTIVE); } catch (e) {}
    var conv = data.filter(function(c) { return c.id === active; })[0];
    zaoOpenGuest(conv);
    zaoRenderHistory();
    return Promise.resolve();
  }
  ZAO.mode = 'user';
  if (guestNote) guestNote.style.display = 'none';
  var el = document.getElementById('chatMessages');
  if (el && !ZAO.messages.length) el.innerHTML = '<div class="zao-loading">' + zIcon('i-loader-circle') + '</div>';
  return zaoTrpcGet('advisory.listConversations', { lang: CHAT_LANG }).then(function(list) {
    ZAO.convs = list || [];
    zaoRenderHistory();
    var want = null; try { want = +localStorage.getItem('zaoActiveConv') || null; } catch (e) {}
    var pick = ZAO.convs.filter(function(c) { return c.id === want; })[0];
    if (pick) return zaoOpen(pick.id);
    ZAO.convId = null; ZAO.messages = []; zaoRender();
  }).catch(function(err) {
    if (err && err.data && err.data.code === 'UNAUTHORIZED') { ZAO.loadedFor = undefined; CURRENT_USER = null; return loadChatMessages(); }
    ZAO.convId = null; ZAO.messages = []; zaoRender();
    zaoShowError(zt('networkError'), function() { ZAO.loadedFor = undefined; loadChatMessages(); });
  });
}

function zaoOpenGuest(conv) {
  ZAO.convId = conv ? conv.id : null;
  ZAO.messages = conv ? (conv.messages || []).map(function(m) { var c = Object.assign({}, m); if (m.messageType === 'image') c.thumb = m.content; return c; }) : [];
  ZAO.guestMemory = conv ? (conv.memory || {}) : {};
  zaoRender();
}

function zaoOpen(id) {
  if (ZAO.streaming) return Promise.resolve();
  zaoCloseHistory();
  if (ZAO.mode === 'guest') {
    var conv = zaoGuestLoad().filter(function(c) { return c.id === id; })[0];
    zaoOpenGuest(conv);
    try { localStorage.setItem(ZAO_GUEST_ACTIVE, id); } catch (e) {}
    zaoRenderHistory();
    return Promise.resolve();
  }
  ZAO.convId = id;
  try { localStorage.setItem('zaoActiveConv', String(id)); } catch (e) {}
  zaoRenderHistory();
  var el = document.getElementById('chatMessages');
  if (el) el.innerHTML = '<div class="zao-loading">' + zIcon('i-loader-circle') + '</div>';
  return zaoTrpcGet('advisory.getConversation', { id: id }).then(function(d) {
    if (ZAO.convId !== id) return;
    ZAO.messages = (d && d.messages) || [];
    zaoRender();
  }).catch(function() {
    ZAO.convId = null; ZAO.messages = []; zaoRender();
    try { localStorage.removeItem('zaoActiveConv'); } catch (e) {}
  });
}

function zaoNewChat() {
  if (ZAO.streaming) zaoStop();
  zaoCloseHistory();
  ZAO.convId = null; ZAO.messages = []; ZAO.guestMemory = {};
  try { localStorage.removeItem(ZAO.mode === 'guest' ? ZAO_GUEST_ACTIVE : 'zaoActiveConv'); } catch (e) {}
  // Guests carry what Zao learned about their farm into the next chat.
  if (ZAO.mode === 'guest') {
    var last = zaoGuestLoad()[0];
    ZAO.guestMemory = last && last.memory ? last.memory : {};
  }
  zaoClearPhoto();
  zaoRender();
  zaoRenderHistory();
  var input = document.getElementById('chatInput'); if (input) input.focus();
}

/* ── History drawer ────────────────────────────────────────────────────── */
function zaoToggleHistory() {
  var h = document.getElementById('zaoHistory');
  if (!h) return;
  if (h.classList.contains('open')) zaoCloseHistory();
  else { h.classList.add('open'); zaoRenderHistory(); }
}
function zaoCloseHistory() { var h = document.getElementById('zaoHistory'); if (h) h.classList.remove('open'); }

function zaoRenderHistory() {
  var list = document.getElementById('zaoHistoryList');
  if (!list) return;
  if (!ZAO.convs.length) { list.innerHTML = '<div class="zao-hist-empty">' + escChat(zt('noConvos')) + '</div>'; return; }
  list.innerHTML = ZAO.convs.map(function(c) {
    var idArg = typeof c.id === 'number' ? c.id : "'" + escChat(c.id) + "'";
    return '<div class="zao-hist-item' + (c.id === ZAO.convId ? ' active' : '') + '">' +
      '<button class="zao-hist-open" onclick="zaoOpen(' + idArg + ')"><span class="zao-hist-title">' + escChat(c.title || zt('newChat')) + '</span><span class="zao-hist-date">' + escChat(c.lastMessageAt ? zaoDay(c.lastMessageAt) : '') + '</span></button>' +
      '<button class="zao-act" onclick="zaoRename(' + idArg + ')" title="' + escChat(zt('rename')) + '" aria-label="' + escChat(zt('rename')) + '">' + zIcon('i-pencil') + '</button>' +
      '<button class="zao-act" onclick="zaoDelete(' + idArg + ')" title="' + escChat(zt('del')) + '" aria-label="' + escChat(zt('del')) + '">' + zIcon('i-trash-2') + '</button></div>';
  }).join('');
}

function zaoRename(id) {
  var conv = ZAO.convs.filter(function(c) { return c.id === id; })[0];
  var title = window.prompt(zt('renamePrompt'), conv ? conv.title : '');
  if (title == null) return;
  title = title.trim().slice(0, 60);
  if (!title) return;
  if (ZAO.mode === 'guest') {
    var data = zaoGuestLoad();
    data.forEach(function(c) { if (c.id === id) c.title = title; });
    try { localStorage.setItem(ZAO_GUEST_KEY, JSON.stringify(data)); } catch (e) {}
    if (conv) conv.title = title;
    zaoRenderHistory();
    return;
  }
  zaoTrpcPost('advisory.renameConversation', { id: id, title: title }).then(function() {
    if (conv) conv.title = title; zaoRenderHistory();
  }).catch(function() { if (typeof showToast === 'function') showToast(zt('networkError'), 'error'); });
}

function zaoDelete(id) {
  if (!window.confirm(zt('deleteConfirm'))) return;
  var after = function() {
    ZAO.convs = ZAO.convs.filter(function(c) { return c.id !== id; });
    if (ZAO.convId === id) { ZAO.convId = null; ZAO.messages = []; zaoRender(); }
    zaoRenderHistory();
  };
  if (ZAO.mode === 'guest') {
    var data = zaoGuestLoad().filter(function(c) { return c.id !== id; });
    try { localStorage.setItem(ZAO_GUEST_KEY, JSON.stringify(data)); } catch (e) {}
    after();
    return;
  }
  zaoTrpcPost('advisory.deleteConversation', { id: id }).then(after).catch(function() {
    if (typeof showToast === 'function') showToast(zt('networkError'), 'error');
  });
}

/* ── Photos ────────────────────────────────────────────────────────────── */
function handleChatPhoto(input) {
  var file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  if (!/^image\//.test(file.type || 'image/')) return;
  var reader = new FileReader();
  reader.onload = function(ev) {
    // Larger than a thumbnail so Zao can actually see spots, mites and lesions.
    compressImage(ev.target.result, 1280, 0.8).then(function(c) {
      if (c.length > 850000) return compressImage(ev.target.result, 960, 0.7);
      return c;
    }).then(function(c) {
      if (c.length > 880000) { if (typeof showToast === 'function') showToast(zt('photoTooBig'), 'error'); return; }
      ZAO.pendingImage = c;
      var prev = document.getElementById('zaoAttachPreview');
      if (prev) { prev.querySelector('img').src = c; prev.hidden = false; }
      zaoUpdateInputState();
      var inp = document.getElementById('chatInput'); if (inp) inp.focus();
    });
  };
  reader.readAsDataURL(file);
}
function zaoClearPhoto() {
  ZAO.pendingImage = null;
  var prev = document.getElementById('zaoAttachPreview');
  if (prev) { prev.hidden = true; prev.querySelector('img').removeAttribute('src'); }
  zaoUpdateInputState();
}
function zaoCap(i) {
  var c = zt('caps')[i];
  if (!c) return;
  if (c[3] === '__photo__') { var b = document.getElementById('chatAttachBtn'); if (b) b.click(); return; }
  quickChatSend(c[3]);
}

/* ── Input ─────────────────────────────────────────────────────────────── */
function zaoUpdateInputState() {
  var input = document.getElementById('chatInput');
  if (input) {
    input.placeholder = ZAO.pendingImage ? zt('captionPlaceholder') : zt('inputPlaceholder');
    input.style.height = 'auto';
    input.style.height = Math.min(140, input.scrollHeight) + 'px';
  }
  var btn = document.getElementById('zaoSendBtn');
  if (btn) {
    btn.innerHTML = zIcon(ZAO.streaming ? 'i-square' : 'i-send');
    btn.classList.toggle('stop', ZAO.streaming);
    btn.title = zt(ZAO.streaming ? 'stopTitle' : 'sendTitle');
    btn.setAttribute('aria-label', btn.title);
  }
}
function zaoInputKey(e) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendChatMessage(); }
}
function zaoSendOrStop() { if (ZAO.streaming) zaoStop(); else sendChatMessage(); }

function sendChatMessage() {
  if (ZAO.streaming) return;
  var input = document.getElementById('chatInput');
  var text = ((input && input.value) || '').trim();
  var image = ZAO.pendingImage;
  if (!text && !image) return;
  if (input) input.value = '';
  zaoClearPhoto();
  zaoSend({ text: text, image: image });
}
function quickChatSend(text) {
  if (ZAO.streaming || !text) return;
  zaoSend({ text: String(text) });
}

/* ── Sending + streaming ───────────────────────────────────────────────── */
function zaoShowError(message, retry) {
  var el = document.getElementById('chatMessages');
  if (!el) return;
  var old = el.querySelector('.zao-error'); if (old) old.remove();
  var div = document.createElement('div');
  div.className = 'zao-error';
  div.innerHTML = zIcon('i-triangle-alert') + '<span>' + escChat(message) + '</span>' + (retry ? '<button>' + zIcon('i-refresh-cw') + ' ' + escChat(zt('retry')) + '</button>' : '');
  if (retry) div.querySelector('button').onclick = function() { div.remove(); retry(); };
  el.appendChild(div);
  el.scrollTop = el.scrollHeight;
}

function zaoRegenerate() {
  if (ZAO.streaming) return;
  var last = ZAO.messages[ZAO.messages.length - 1];
  if (last && last.direction === 'incoming') ZAO.messages.pop();
  zaoRender();
  zaoSend({ regenerate: true });
}

function zaoStop() {
  if (ZAO.abort) { try { ZAO.abort.abort(); } catch (e) {} }
}

function zaoGuestHistory() {
  return ZAO.messages.slice(-12).map(function(m) {
    var t = m.messageType === 'image'
      ? '[' + (CHAT_LANG === 'sw' ? 'Picha' : 'Photo') + ']' + (m.metadata && m.metadata.caption ? ' ' + m.metadata.caption : '')
      : String(m.content || '');
    return { role: m.direction === 'outgoing' ? 'user' : 'assistant', content: t.slice(0, 8000) };
  }).filter(function(h) { return h.content; });
}

function zaoSend(opts) {
  var el = document.getElementById('chatMessages');
  if (!el) return;
  var regenerate = !!opts.regenerate;
  var old = el.querySelector('.zao-error'); if (old) old.remove();
  var guest = ZAO.mode === 'guest';
  if (guest && !ZAO.convId) ZAO.convId = 'g' + Date.now();

  // History for guests is everything before this message.
  var history = guest ? zaoGuestHistory() : undefined;

  if (!regenerate) {
    var msg = { direction: 'outgoing', content: opts.image || opts.text, messageType: opts.image ? 'image' : 'text', metadata: opts.image && opts.text ? { caption: opts.text } : {}, createdAt: new Date().toISOString() };
    ZAO.messages.push(msg);
    if (guest && opts.image) zaoThumb(opts.image).then(function(t) { msg.thumb = t; zaoGuestSave(); });
    if (guest && ZAO.messages.length === 1) {
      ZAO.convs.unshift({ id: ZAO.convId, title: (opts.text || zt('photoShared')).slice(0, 48), lastMessageAt: Date.now() });
    }
  }
  ZAO.streaming = true;
  zaoRender();
  zaoUpdateInputState();
  if (guest) zaoGuestSave();

  // The reply bubble that fills in as text streams.
  var wrap = document.createElement('div');
  wrap.className = 'chat-msg in streaming';
  wrap.innerHTML = '<div class="chat-avatar">' + ZAO_AVATAR_HTML + '</div><div class="chat-msg-content"><div class="chat-bubble zao-md"><div class="zao-typing"><span class="zao-dots"><i></i><i></i><i></i></span><span class="zao-typing-label">' + escChat(zt('thinking')) + '</span></div></div></div>';
  el.appendChild(wrap);
  el.scrollTop = el.scrollHeight;
  var bubble = wrap.querySelector('.chat-bubble');

  var text = '', frame = 0, finished = false;
  var paint = function() {
    frame = 0;
    var stick = zaoNearBottom();
    bubble.innerHTML = zaoMarkdown(text) + '<span class="zao-caret"></span>';
    if (stick) el.scrollTop = el.scrollHeight;
  };
  var setStatus = function(s) {
    var lab = wrap.querySelector('.zao-typing-label');
    if (lab) lab.textContent = zt(s === 'searching' ? 'searching' : s === 'writing' ? 'writing' : 'thinking');
  };

  var ac = new AbortController();
  ZAO.abort = ac;
  var body = { lang: CHAT_LANG, regenerate: regenerate || undefined };
  if (!regenerate) { body.content = opts.text || ''; if (opts.image) body.image = opts.image; }
  if (guest) { body.history = history; body.memory = ZAO.guestMemory || {}; }
  else if (typeof ZAO.convId === 'number') body.conversationId = ZAO.convId;

  var finish = function(reply) {
    if (finished) return;
    finished = true;
    ZAO.streaming = false; ZAO.abort = null;
    if (reply) ZAO.messages.push(reply);
    zaoRender(!zaoNearBottom());
    zaoUpdateInputState();
    if (guest) zaoGuestSave();
  };
  var fail = function(message, canRetry) {
    finish(null);
    zaoShowError(message, canRetry ? function() {
      // A signed-in chat that never got created can't be regenerated —
      // send the original message again instead.
      if (!guest && !regenerate && typeof ZAO.convId !== 'number') {
        var last = ZAO.messages[ZAO.messages.length - 1];
        if (last && last.direction === 'outgoing') ZAO.messages.pop();
        zaoSend(opts);
      } else zaoSend({ regenerate: true });
    } : null);
  };

  fetch('/api/zao/chat', {
    method: 'POST', credentials: 'same-origin', signal: ac.signal,
    headers: { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' },
    body: JSON.stringify(body),
  }).then(function(res) {
    if (!res.ok || !res.body) {
      return res.json().catch(function() { return {}; }).then(function(d) {
        if (res.status === 404 && !guest) { ZAO.convId = null; }
        fail((d && d.error) || zt('networkError'), res.status !== 429 && res.status !== 400);
      });
    }
    var reader = res.body.getReader();
    var dec = new TextDecoder();
    var buf = '';
    var handle = function(event, data) {
      var d; try { d = JSON.parse(data); } catch (e) { return; }
      if (event === 'meta') {
        if (!guest && d.conversationId && ZAO.convId !== d.conversationId) {
          ZAO.convId = d.conversationId;
          try { localStorage.setItem('zaoActiveConv', String(d.conversationId)); } catch (e) {}
          if (!ZAO.convs.some(function(c) { return c.id === d.conversationId; })) {
            ZAO.convs.unshift({ id: d.conversationId, title: (opts.text || zt('photoShared')).slice(0, 48), lastMessageAt: new Date().toISOString() });
            zaoRenderHistory();
          }
        }
      } else if (event === 'status') {
        if (!text) setStatus(d.status);
      } else if (event === 'delta') {
        text += d.t || '';
        if (!frame) frame = requestAnimationFrame(paint);
      } else if (event === 'done') {
        if (frame) cancelAnimationFrame(frame);
        var meta = { suggestions: d.suggestions || [], sources: d.sources || [] };
        if (d.offline) meta.offline = true;
        finish({ id: d.messageId, direction: 'incoming', content: d.content || text, messageType: 'text', metadata: meta, createdAt: d.createdAt || new Date().toISOString() });
        var conv = ZAO.convs.filter(function(c) { return c.id === ZAO.convId; })[0];
        if (conv) {
          if (d.title) conv.title = d.title;
          conv.lastMessageAt = new Date().toISOString();
          ZAO.convs = [conv].concat(ZAO.convs.filter(function(c) { return c !== conv; }));
        }
        if (guest) { if (d.memory) ZAO.guestMemory = d.memory; zaoGuestSave(); }
        zaoRenderHistory();
      } else if (event === 'error') {
        if (frame) cancelAnimationFrame(frame);
        fail(d.message || zt('networkError'), d.code !== 'refused');
      }
    };
    var pump = function() {
      return reader.read().then(function(r) {
        if (r.done) {
          if (!finished) {
            if (text) finish({ direction: 'incoming', content: text, messageType: 'text', metadata: { stopped: true }, createdAt: new Date().toISOString() });
            else fail(zt('networkError'), true);
          }
          return;
        }
        buf += dec.decode(r.value, { stream: true });
        var parts = buf.split('\n\n');
        buf = parts.pop();
        parts.forEach(function(block) {
          var ev = 'message', data = [];
          block.split('\n').forEach(function(line) {
            if (line.indexOf('event:') === 0) ev = line.slice(6).trim();
            else if (line.indexOf('data:') === 0) data.push(line.slice(5).replace(/^ /, ''));
          });
          if (data.length) handle(ev, data.join('\n'));
        });
        return pump();
      });
    };
    return pump();
  }).catch(function(err) {
    if (finished) return;
    if (err && err.name === 'AbortError') {
      // Farmer pressed stop: keep what was already written.
      if (text) finish({ direction: 'incoming', content: text, messageType: 'text', metadata: { stopped: true }, createdAt: new Date().toISOString() });
      else finish(null);
      return;
    }
    fail(zt('networkError'), true);
  });
}

/* ── Copy ──────────────────────────────────────────────────────────────── */
function zaoCopy(idx, btn) {
  var m = ZAO.messages[idx];
  if (!m) return;
  var done = function() {
    if (!btn) return;
    btn.innerHTML = zIcon('i-check'); btn.classList.add('ok');
    setTimeout(function() { btn.innerHTML = zIcon('i-copy'); btn.classList.remove('ok'); }, 1500);
    if (typeof showToast === 'function') showToast(zt('copied'));
  };
  var text = String(m.content || '');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done, function() { zaoCopyFallback(text); done(); });
  } else { zaoCopyFallback(text); done(); }
}
function zaoCopyFallback(text) {
  var ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); } catch (e) {}
  ta.remove();
}

// Older code paths
function sendChatPhoto(dataUrl) { zaoSend({ image: dataUrl, text: '' }); }
function renderChatMessage(m) { return zaoMsgEl(m, -1, false); }
