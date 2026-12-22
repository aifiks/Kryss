/**
 * Tema-håndtering
 *
 * Leser brukerens temavalg fra localStorage og setter klasse(r) på body.
 * Importeres som vanlig script (ikke module) for å unngå FOUC.
 *
 * Tema-modell (familie + modifikator):
 *   'dark'  → ingen klasse            (mørkt, basetokens i :root)
 *   'light' → .theme-light            (lys-familie)
 *   'clean' → .theme-light .theme-clean (lys-familie + monokrom-modifikator)
 *
 * Clean arver hele lys-familiens layout og legger kun de monokrome
 * forskjellene (svart aksent, flate skygger) oppå. Nytt tema senere =
 * ny modifikator-klasse + en token-blokk i 1-tokens.css.
 *
 * Default er 'light' (lyst). Ukjent/manglende verdi → 'light'.
 */
(function() {
  var THEMES = ['dark', 'light', 'clean'];
  var theme = localStorage.getItem('ao_theme');
  if (THEMES.indexOf(theme) === -1) theme = 'light';

  var b = document.body;
  b.classList.remove('theme-light', 'theme-clean');
  if (theme === 'light') {
    b.classList.add('theme-light');
  } else if (theme === 'clean') {
    b.classList.add('theme-light', 'theme-clean');
  }
  // 'dark' = ingen klasse (basetokens gjelder)

  if (document.documentElement && typeof navigator !== 'undefined' && /SamsungBrowser/i.test(navigator.userAgent || '')) {
    document.documentElement.classList.add('samsung-browser');
  }

  function syncThemeColor() {
    var isLight = b.classList.contains('theme-light');
    var isReport = b.classList.contains('page-report');
    var barColor = isLight ? '#ffffff' : '#1a1a18';
    var rootBg = isReport ? barColor : (isLight ? '#f3f2ed' : '#111110');
    if (document.documentElement) {
      document.documentElement.style.colorScheme = isLight ? 'light' : 'dark';
      document.documentElement.style.backgroundColor = rootBg;
    }
    if (!document.head) return;
    var schemeContent = isLight ? 'only light' : 'only dark';
    var schemeMeta = document.querySelector('meta[name="color-scheme"]');
    if (!schemeMeta) {
      schemeMeta = document.createElement('meta');
      schemeMeta.setAttribute('name', 'color-scheme');
      schemeMeta.setAttribute('content', schemeContent);
      document.head.appendChild(schemeMeta);
    } else if (schemeMeta.getAttribute('content') !== schemeContent) {
      schemeMeta.setAttribute('content', schemeContent);
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      meta.setAttribute('content', barColor);
      document.head.appendChild(meta);
    } else if (meta.getAttribute('content') !== barColor) {
      var nextMeta = meta.cloneNode(false);
      nextMeta.setAttribute('content', barColor);
      if (meta.parentNode) {
        meta.parentNode.replaceChild(nextMeta, meta);
      } else {
        meta.setAttribute('content', barColor);
      }
    }
  }
  syncThemeColor();
  window.__syncThemeColor = syncThemeColor;

  // Tommelmodus er einaste layout (vanleg rapportering er fjerna).
  // Undersider (alt anna enn rapporteringssida og kartet) får klassa
  // felt-side, som 9-felt-sider.css brukar for felles designspråk.
  b.classList.add('layout-tommel');
  if (!b.classList.contains('page-report') && !b.classList.contains('page-map')) {
    b.classList.add('felt-side');
  }
  try {
    var hand = localStorage.getItem('ao_hand_v1');
    if (hand !== 'left' && hand !== 'right') hand = 'right';
    b.dataset.hand = hand;
    // Rydd bort det gamle layoutvalet
    localStorage.removeItem('ao_layout_v1');
  } catch (e) {}

  // Tekststorleik (-2 til +6 px offset, standard 0 = uendra frå i dag).
  // Setjast synkront her for å unngå FOUC på tekstsider, Liste/Send og
  // utvalde felt på rapporteringssida.
  var TEXT_SIZE_KEY = 'ao_text_size_v1';
  var TEXT_SIZE_MIN = -2;
  var TEXT_SIZE_MAX = 6;
  function normalizeTextSize(raw) {
    var n = parseInt(raw, 10);
    if (isNaN(n)) return 0;
    if (n < TEXT_SIZE_MIN) return TEXT_SIZE_MIN;
    if (n > TEXT_SIZE_MAX) return TEXT_SIZE_MAX;
    return n;
  }
  function applyTextSize(raw) {
    var size = normalizeTextSize(raw);
    if (document.documentElement) {
      document.documentElement.style.setProperty('--text-size-offset', size + 'px');
      document.documentElement.dataset.textSize = String(size);
    }
    b.dataset.textSize = String(size);
    return size;
  }
  function syncTextSizeFromStorage() {
    try {
      return applyTextSize(localStorage.getItem(TEXT_SIZE_KEY));
    } catch (e) {
      return applyTextSize(0);
    }
  }
  syncTextSizeFromStorage();
  window.__applyTextSize = applyTextSize;
  window.addEventListener('pageshow', syncTextSizeFromStorage);
  window.addEventListener('storage', function(e) {
    if (!e || e.key === TEXT_SIZE_KEY || e.key === null) syncTextSizeFromStorage();
  });

  // Settes som klassisk <script>, ikke type="module" (se filkommentaren over
  // - unngå FOUC), så dette er den ENE stedet appen kan lese språkvalget
  // synkront før i18n.js (en ES-modul) er lastet. window.__isNynorsk er en
  // bevisst smal, read-only unntaks-global for nettopp dette: pre-paint-bruk
  // i et klassisk <script> som ikke kan importere i18n.js. Modulkode skal
  // importere isNynorsk()/getLanguage() fra i18n.js direkte, ikke denne.
  function checkIsNynorsk() {
    try {
      var lang = localStorage.getItem('app_language_v1');
      if (lang === 'nn') return true;
      if (lang === 'nb') return false;
      var ny = localStorage.getItem('nynorsk_artsnavn_v1');
      if (ny === '0' || ny === 'false') return false;
      if (ny === '1' || ny === 'true') return true;
      return true;
    } catch (e) {
      return true;
    }
  }

  window.__isNynorsk = checkIsNynorsk;
  if (document.documentElement) {
    document.documentElement.lang = checkIsNynorsk() ? 'nn' : 'nb';
  }

  // Undersider: fast Attende-knapp nedst, innanfor tommelrekkjevidde
  // (same plassering som botnlinja på rapporteringssida, spegla for venstre hand).
  function leggTilFeltSideNav() {
    if (!b.classList.contains('felt-side') || document.querySelector('.felt-side-nav')) return;
    var kjelde = document.querySelector('a.back-link, a.fb-back, a[data-i18n$="back_link"]');
    var mal = (kjelde && kjelde.getAttribute('href')) || '/';
    var nav = document.createElement('nav');
    nav.className = 'felt-side-nav';
    nav.setAttribute('aria-label', 'Navigasjon');
    var a = document.createElement('a');
    a.className = 'felt-side-back';
    a.href = mal;
    a.textContent = checkIsNynorsk() ? '← Attende' : '← Tilbake';
    nav.appendChild(a);
    b.appendChild(nav);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', leggTilFeltSideNav);
  } else {
    leggTilFeltSideNav();
  }
})();
