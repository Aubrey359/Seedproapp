/* ── Light version (saves data) and "Install the app" ──
   Light version is remembered on this phone. It skips web fonts, the
   home slideshow, animations and listing photos in lists (photos still
   show when you open a listing). */
function isLite() { return document.documentElement.classList.contains('lite'); }

function renderLiteLabel() {
  var el = document.getElementById('liteLabelMore');
  if (el) el.textContent = isLite() ? 'Full version (photos & animations)' : 'Light version · saves data';
  document.querySelectorAll('.lite-toggle-txt').forEach(function(e){ e.textContent = isLite() ? 'Full version' : 'Light version (saves data)'; });
}

function toggleLite(on) {
  var next = typeof on === 'boolean' ? on : !isLite();
  try { localStorage.setItem('ss_lite', next ? '1' : '0'); } catch (e) {}
  if (typeof showToast === 'function') showToast(next ? 'Light version on — loading less data' : 'Full version on', 'success');
  // Fonts and the slideshow are decided at page load, so reload once.
  setTimeout(function(){ location.reload(); }, 500);
}

// On a slow or data-saving connection, offer the light version once.
(function(){
  if (isLite()) return;
  var asked = false; try { asked = localStorage.getItem('ss_lite') !== null || sessionStorage.getItem('ss_lite_asked') === '1'; } catch (e) {}
  if (asked) return;
  var c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (!c || !(c.saveData || /(^|-)2g$/.test(c.effectiveType || ''))) return;
  try { sessionStorage.setItem('ss_lite_asked', '1'); } catch (e) {}
  setTimeout(function(){
    var bar = document.createElement('div');
    bar.className = 'lite-offer';
    bar.innerHTML = '<span>Slow connection? Use the <b>light version</b> to save data.</span>' +
      '<button onclick="toggleLite(true)">Use light</button>' +
      '<button class="lite-no" aria-label="No thanks" onclick="try{localStorage.setItem(\'ss_lite\',\'0\')}catch(e){};this.parentNode.remove()">✕</button>';
    document.body.appendChild(bar);
  }, 2500);
})();

// "Install the app" (Android/desktop Chrome offer this; iPhone uses Share → Add to Home Screen).
var SS_INSTALL_PROMPT = null;
window.addEventListener('beforeinstallprompt', function(e){
  e.preventDefault();
  SS_INSTALL_PROMPT = e;
  var b = document.getElementById('installAppBtn'); if (b) b.style.display = '';
});
window.addEventListener('appinstalled', function(){
  SS_INSTALL_PROMPT = null;
  var b = document.getElementById('installAppBtn'); if (b) b.style.display = 'none';
  if (typeof showToast === 'function') showToast('Shamba Sokoni is on your home screen', 'success');
});
function installApp() {
  if (!SS_INSTALL_PROMPT) return;
  SS_INSTALL_PROMPT.prompt();
  SS_INSTALL_PROMPT.userChoice.finally(function(){ SS_INSTALL_PROMPT = null; var b = document.getElementById('installAppBtn'); if (b) b.style.display = 'none'; });
}

renderLiteLabel();
