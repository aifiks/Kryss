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

  // Fargepalett-tilpassing (ao_color_palette_v1):
  // Lèt brukaren testa førehandsvalde fargetema eller velja kvar einskild
  // GUI-farge sjølv for både lyst og mørkt tema, utan FOUC og utan å røra
  // toppknappane i header (--felt-header-warm*).
  var PALETTE_KEY = 'ao_color_palette_v1';
  var DEFAULT_PRESET_ID = 'kryss-default';
  var PALETTE_FIELDS = [
    { key: 'canvas', cssVar: '--felt-canvas', group: 'surfaces' },
    { key: 'surface', cssVar: '--felt-surface', group: 'surfaces' },
    { key: 'subtle', cssVar: '--felt-subtle', group: 'surfaces' },
    { key: 'border', cssVar: '--felt-border', group: 'surfaces' },
    { key: 'borderStrong', cssVar: '--felt-border-strong', group: 'surfaces' },
    { key: 'ink', cssVar: '--felt-ink', group: 'text' },
    { key: 'inkSecondary', cssVar: '--felt-ink-secondary', group: 'text' },
    { key: 'inkMuted', cssVar: '--felt-ink-muted', group: 'text' },
    { key: 'segTrack', cssVar: '--felt-seg-track', group: 'choices' },
    { key: 'segActiveBg', cssVar: '--felt-seg-active-bg', group: 'choices' },
    { key: 'segActiveInk', cssVar: '--felt-seg-active-ink', group: 'choices' },
    { key: 'segActiveBorder', cssVar: '--felt-seg-active-border', group: 'choices' },
    { key: 'accent', cssVar: '--felt-warm', group: 'actions' },
    { key: 'actionBg', cssVar: '--felt-action-bg', group: 'actions' },
    { key: 'actionInk', cssVar: '--felt-action-ink', group: 'actions' },
    { key: 'cta', cssVar: '--felt-cta', group: 'actions' },
    { key: 'ctaInk', cssVar: '--felt-cta-ink', group: 'actions' },
    { key: 'positive', cssVar: '--felt-positive', group: 'actions' },
    { key: 'danger', cssVar: '--felt-danger', group: 'actions' },
  ];

  var BASE_LIGHT = {
    canvas: '#feffff',
    surface: '#ffffff',
    subtle: '#ebebea',
    border: '#d8d8d6',
    borderStrong: '#999795',
    ink: '#141412',
    inkSecondary: '#2c2a25',
    inkMuted: '#4a473f',
    segTrack: '#e5e5e3',
    segActiveBg: '#feffff',
    segActiveInk: '#141412',
    segActiveBorder: '#161614',
    accent: '#161614',
    actionBg: '#161614',
    actionInk: '#ffffff',
    cta: '#161614',
    ctaInk: '#ffffff',
    positive: '#000000',
    danger: '#b91c1c',
  };

  var BASE_DARK = {
    canvas: '#111110',
    surface: '#1a1a18',
    subtle: '#242420',
    border: '#2d2d28',
    borderStrong: '#46463e',
    ink: '#f4f3ef',
    inkSecondary: '#c4c1b7',
    inkMuted: '#939085',
    segTrack: '#1e1e1b',
    segActiveBg: '#2e241d',
    segActiveInk: '#fb923c',
    segActiveBorder: '#f97316',
    accent: '#f97316',
    actionBg: '#c2410c',
    actionInk: '#ffffff',
    cta: '#f4f3ef',
    ctaInk: '#121210',
    positive: '#10b981',
    danger: '#f87171',
  };

  function mergeObj(base, patch) {
    var out = {};
    var k;
    for (k in base) {
      if (Object.prototype.hasOwnProperty.call(base, k)) out[k] = base[k];
    }
    if (patch) {
      for (k in patch) {
        if (Object.prototype.hasOwnProperty.call(patch, k)) out[k] = patch[k];
      }
    }
    return out;
  }

  var PALETTE_PRESETS = [
    {
      id: 'kryss-default',
      light: mergeObj(BASE_LIGHT, null),
      dark: mergeObj(BASE_DARK, null),
    },
    {
      id: 'warm-orange',
      light: mergeObj(BASE_LIGHT, {
        canvas: '#f3f2ed',
        subtle: '#eceae3',
        border: '#d9d6cc',
        borderStrong: '#b4afa1',
        segTrack: '#e6e3da',
        segActiveBg: '#ffffff',
        segActiveInk: '#c2410c',
        segActiveBorder: '#c2410c',
        accent: '#c2410c',
        actionBg: '#c2410c',
        actionInk: '#ffffff',
        positive: '#047857',
      }),
      dark: mergeObj(BASE_DARK, null),
    },
    {
      id: 'forest',
      light: mergeObj(BASE_LIGHT, {
        canvas: '#f2f4f0',
        subtle: '#e7ece4',
        border: '#d3dccf',
        borderStrong: '#a7b5a1',
        segTrack: '#e2e9df',
        segActiveBg: '#ffffff',
        segActiveInk: '#166534',
        segActiveBorder: '#166534',
        accent: '#166534',
        actionBg: '#166534',
        actionInk: '#ffffff',
        positive: '#15803d',
      }),
      dark: mergeObj(BASE_DARK, {
        canvas: '#0f1310',
        surface: '#171d18',
        subtle: '#202822',
        border: '#2b362d',
        borderStrong: '#435446',
        segTrack: '#18201a',
        segActiveBg: '#1d3324',
        segActiveInk: '#6ee7b7',
        segActiveBorder: '#34d399',
        accent: '#34d399',
        actionBg: '#15803d',
        actionInk: '#ffffff',
        positive: '#22c55e',
      }),
    },
    {
      id: 'fjord',
      light: mergeObj(BASE_LIGHT, {
        canvas: '#f1f4f8',
        subtle: '#e5ebf2',
        border: '#cfd8e3',
        borderStrong: '#9fb0c4',
        segTrack: '#dfe7f0',
        segActiveBg: '#ffffff',
        segActiveInk: '#1d4ed8',
        segActiveBorder: '#1d4ed8',
        accent: '#1d4ed8',
        actionBg: '#1d4ed8',
        actionInk: '#ffffff',
      }),
      dark: mergeObj(BASE_DARK, {
        canvas: '#0e1217',
        surface: '#161c24',
        subtle: '#1f2733',
        border: '#2b3646',
        borderStrong: '#44556d',
        segTrack: '#171f29',
        segActiveBg: '#1b2d45',
        segActiveInk: '#93c5fd',
        segActiveBorder: '#60a5fa',
        accent: '#60a5fa',
        actionBg: '#2563eb',
        actionInk: '#ffffff',
      }),
    },
    {
      id: 'ochre',
      light: mergeObj(BASE_LIGHT, {
        canvas: '#f5f2ea',
        subtle: '#ede7d9',
        border: '#ddd4c0',
        borderStrong: '#b8aa8d',
        segTrack: '#e8e0cf',
        segActiveBg: '#ffffff',
        segActiveInk: '#854d0e',
        segActiveBorder: '#9a5b08',
        accent: '#9a5b08',
        actionBg: '#9a5b08',
        actionInk: '#ffffff',
      }),
      dark: mergeObj(BASE_DARK, {
        canvas: '#13110e',
        surface: '#1c1915',
        subtle: '#26221c',
        border: '#352f26',
        borderStrong: '#52493b',
        segTrack: '#211d17',
        segActiveBg: '#362a18',
        segActiveInk: '#fbbf24',
        segActiveBorder: '#f59e0b',
        accent: '#f59e0b',
        actionBg: '#b45309',
        actionInk: '#ffffff',
      }),
    },
    {
      id: 'slate-ocean',
      light: mergeObj(BASE_LIGHT, {
        canvas: '#f0f4f5',
        subtle: '#e3ebed',
        border: '#ccd9dc',
        borderStrong: '#99b0b6',
        segTrack: '#dce6e9',
        segActiveBg: '#ffffff',
        segActiveInk: '#0e7490',
        segActiveBorder: '#0e7490',
        accent: '#0e7490',
        actionBg: '#0e7490',
        actionInk: '#ffffff',
      }),
      dark: mergeObj(BASE_DARK, {
        canvas: '#0d1316',
        surface: '#141d21',
        subtle: '#1c282e',
        border: '#27373f',
        borderStrong: '#3e5662',
        segTrack: '#162126',
        segActiveBg: '#17313d',
        segActiveInk: '#7dd3fc',
        segActiveBorder: '#38bdf8',
        accent: '#38bdf8',
        actionBg: '#0e7490',
        actionInk: '#ffffff',
      }),
    },
    {
      id: 'heather',
      light: mergeObj(BASE_LIGHT, {
        canvas: '#f4f2f6',
        subtle: '#eae6ef',
        border: '#d8d1e1',
        borderStrong: '#b0a5be',
        segTrack: '#e5e0ec',
        segActiveBg: '#ffffff',
        segActiveInk: '#6d28d9',
        segActiveBorder: '#6d28d9',
        accent: '#6d28d9',
        actionBg: '#6d28d9',
        actionInk: '#ffffff',
      }),
      dark: mergeObj(BASE_DARK, {
        canvas: '#121016',
        surface: '#1b1821',
        subtle: '#25212d',
        border: '#332d3f',
        borderStrong: '#4f4661',
        segTrack: '#1f1b27',
        segActiveBg: '#312345',
        segActiveInk: '#d8b4fe',
        segActiveBorder: '#c084fc',
        accent: '#c084fc',
        actionBg: '#7c3aed',
        actionInk: '#ffffff',
      }),
    },
    {
      id: 'deep-teal',
      light: mergeObj(BASE_LIGHT, {
        segTrack: '#e4e7e6',
        segActiveBg: '#ffffff',
        segActiveInk: '#0f5c64',
        segActiveBorder: '#0f5c64',
        accent: '#0f5c64',
        actionBg: '#0f5c64',
        actionInk: '#ffffff',
      }),
      dark: mergeObj(BASE_DARK, {
        segTrack: '#192121',
        segActiveBg: '#163336',
        segActiveInk: '#67e8f9',
        segActiveBorder: '#4db6bd',
        accent: '#4db6bd',
        actionBg: '#0f766e',
        actionInk: '#ffffff',
      }),
    },
    {
      id: 'monochrome',
      light: mergeObj(BASE_LIGHT, {
        canvas: '#f4f4f2',
        subtle: '#ebebea',
        border: '#d8d8d6',
        borderStrong: '#a6a6a3',
        segTrack: '#e5e5e3',
        segActiveBg: '#ffffff',
        segActiveInk: '#141412',
        segActiveBorder: '#161614',
        accent: '#161614',
        actionBg: '#161614',
        actionInk: '#ffffff',
      }),
      dark: mergeObj(BASE_DARK, {
        canvas: '#101010',
        surface: '#191919',
        subtle: '#242424',
        border: '#303030',
        borderStrong: '#4b4b4b',
        segTrack: '#1d1d1d',
        segActiveBg: '#2e2e2d',
        segActiveInk: '#f4f3ef',
        segActiveBorder: '#a6a6a3',
        accent: '#e7e5e0',
        actionBg: '#f4f3ef',
        actionInk: '#121210',
      }),
    },
  ];

  function normalizeHex(val) {
    if (typeof val !== 'string') return null;
    var s = val.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
      return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toLowerCase();
    }
    return null;
  }

  function hexToRgb(hex) {
    var h = normalizeHex(hex);
    if (!h) return null;
    return {
      r: parseInt(h.slice(1, 3), 16),
      g: parseInt(h.slice(3, 5), 16),
      b: parseInt(h.slice(5, 7), 16),
    };
  }

  function linearChannel(c) {
    var v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  function relativeLuminance(hex) {
    var rgb = hexToRgb(hex);
    if (!rgb) return null;
    return 0.2126 * linearChannel(rgb.r) + 0.7152 * linearChannel(rgb.g) + 0.0722 * linearChannel(rgb.b);
  }

  function contrastRatio(hexA, hexB) {
    var l1 = relativeLuminance(hexA);
    var l2 = relativeLuminance(hexB);
    if (l1 === null || l2 === null) return null;
    var lighter = Math.max(l1, l2);
    var darker = Math.min(l1, l2);
    return Math.round(((lighter + 0.05) / (darker + 0.05)) * 10) / 10;
  }

  function rgbaStr(hex, alpha) {
    var rgb = hexToRgb(hex);
    if (!rgb) return '';
    return 'rgba(' + rgb.r + ', ' + rgb.g + ', ' + rgb.b + ', ' + alpha + ')';
  }

  function mixHex(hexA, hexB, weightB) {
    var a = hexToRgb(hexA);
    var bRgb = hexToRgb(hexB);
    if (!a || !bRgb) return hexA;
    var w = Math.max(0, Math.min(1, weightB));
    var r = Math.round(a.r * (1 - w) + bRgb.r * w);
    var g = Math.round(a.g * (1 - w) + bRgb.g * w);
    var bl = Math.round(a.b * (1 - w) + bRgb.b * w);
    function to2(n) { return (n < 16 ? '0' : '') + n.toString(16); }
    return '#' + to2(r) + to2(g) + to2(bl);
  }

  function sanitizeModeColors(raw, fallback) {
    var out = mergeObj(fallback, null);
    if (!raw || typeof raw !== 'object') return out;
    for (var i = 0; i < PALETTE_FIELDS.length; i++) {
      var k = PALETTE_FIELDS[i].key;
      var norm = normalizeHex(raw[k]);
      if (norm) out[k] = norm;
    }
    return out;
  }

  function palettesEqual(a, b) {
    if (!a || !b) return false;
    for (var i = 0; i < PALETTE_FIELDS.length; i++) {
      var k = PALETTE_FIELDS[i].key;
      if (normalizeHex(a[k]) !== normalizeHex(b[k])) return false;
    }
    return true;
  }

  function resolvePresetId(mode, rawPreset, colors) {
    var m = mode === 'dark' ? 'dark' : 'light';
    if (typeof rawPreset === 'string' && rawPreset && rawPreset !== 'custom') {
      for (var i = 0; i < PALETTE_PRESETS.length; i++) {
        if (PALETTE_PRESETS[i].id === rawPreset && palettesEqual(colors, PALETTE_PRESETS[i][m])) {
          return rawPreset;
        }
      }
    }
    for (var j = 0; j < PALETTE_PRESETS.length; j++) {
      if (palettesEqual(colors, PALETTE_PRESETS[j][m])) {
        return PALETTE_PRESETS[j].id;
      }
    }
    return 'custom';
  }

  function loadStoredPaletteConfig() {
    try {
      var raw = localStorage.getItem(PALETTE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      var legacyPreset = typeof parsed.preset === 'string' ? parsed.preset : 'custom';
      var lightColors = sanitizeModeColors(parsed.light, BASE_LIGHT);
      var darkColors = sanitizeModeColors(parsed.dark, BASE_DARK);
      var lightPreset = resolvePresetId('light', typeof parsed.lightPreset === 'string' ? parsed.lightPreset : legacyPreset, lightColors);
      var darkPreset = resolvePresetId('dark', typeof parsed.darkPreset === 'string' ? parsed.darkPreset : legacyPreset, darkColors);
      return {
        preset: lightPreset === darkPreset ? lightPreset : legacyPreset,
        lightPreset: lightPreset,
        darkPreset: darkPreset,
        light: lightColors,
        dark: darkColors,
      };
    } catch (e) {
      return null;
    }
  }

  var PALETTE_ALL_VARS = [
    '--felt-canvas', '--felt-surface', '--felt-subtle', '--felt-border', '--felt-border-strong',
    '--felt-ink', '--felt-ink-secondary', '--felt-ink-muted',
    '--felt-seg-track', '--felt-seg-active-bg', '--felt-seg-active-ink', '--felt-seg-active-border',
    '--felt-warm', '--felt-warm-soft', '--felt-warm-border',
    '--felt-selection-bg', '--felt-selection-ink',
    '--felt-action-bg', '--felt-action-ink',
    '--felt-cta', '--felt-cta-ink',
    '--felt-positive', '--felt-positive-soft', '--felt-positive-border',
    '--felt-danger', '--felt-danger-soft',
    '--felt-search-bg', '--felt-search-border', '--felt-row-alt',
  ];

  function clearPaletteStyles() {
    for (var i = 0; i < PALETTE_ALL_VARS.length; i++) {
      b.style.removeProperty(PALETTE_ALL_VARS[i]);
    }
  }

  function applyColorPalette() {
    var cfg = loadStoredPaletteConfig();
    if (!cfg) {
      clearPaletteStyles();
      return null;
    }
    var isLight = b.classList.contains('theme-light');
    var colors = isLight ? cfg.light : cfg.dark;
    for (var i = 0; i < PALETTE_FIELDS.length; i++) {
      var f = PALETTE_FIELDS[i];
      b.style.setProperty(f.cssVar, colors[f.key]);
    }
    b.style.setProperty('--felt-warm-soft', rgbaStr(colors.accent, isLight ? 0.11 : 0.17));
    b.style.setProperty('--felt-warm-border', rgbaStr(colors.accent, isLight ? 0.38 : 0.45));
    b.style.setProperty('--felt-selection-bg', rgbaStr(colors.accent, isLight ? 0.20 : 0.30));
    b.style.setProperty('--felt-selection-ink', isLight ? mixHex(colors.accent, '#000000', 0.32) : mixHex(colors.accent, '#ffffff', 0.82));
    b.style.setProperty('--felt-positive-soft', rgbaStr(colors.positive, isLight ? 0.10 : 0.15));
    b.style.setProperty('--felt-positive-border', rgbaStr(colors.positive, isLight ? 0.36 : 0.42));
    b.style.setProperty('--felt-danger-soft', rgbaStr(colors.danger, isLight ? 0.09 : 0.14));
    b.style.setProperty('--felt-search-bg', isLight ? colors.surface : colors.subtle);
    b.style.setProperty('--felt-search-border', colors.borderStrong);
    b.style.setProperty('--felt-row-alt', colors.subtle);
    return colors;
  }

  function syncThemeColor() {
    var customColors = applyColorPalette();
    var isLight = b.classList.contains('theme-light');
    var isReport = b.classList.contains('page-report');
    var barColor = customColors ? customColors.surface : (isLight ? '#ffffff' : '#1a1a18');
    var rootBg = customColors
      ? (isReport ? customColors.surface : customColors.canvas)
      : (isReport ? barColor : (isLight ? '#feffff' : '#111110'));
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

  function setBaseMode(mode) {
    var target = mode === 'dark' ? 'dark' : 'light';
    b.classList.remove('theme-light', 'theme-clean');
    if (target === 'light') {
      b.classList.add('theme-light');
    }
    try { localStorage.setItem('ao_theme', target); } catch (e) {}
    syncThemeColor();
    return target;
  }

  window.__kryssPalette = {
    STORAGE_KEY: PALETTE_KEY,
    DEFAULT_PRESET_ID: DEFAULT_PRESET_ID,
    FIELDS: PALETTE_FIELDS,
    PRESETS: PALETTE_PRESETS,
    normalizeHex: normalizeHex,
    contrastRatio: contrastRatio,
    getDefaults: function(mode) {
      return mergeObj(mode === 'dark' ? BASE_DARK : BASE_LIGHT, null);
    },
    loadConfig: function() {
      var stored = loadStoredPaletteConfig();
      if (stored) return stored;
      return {
        preset: DEFAULT_PRESET_ID,
        lightPreset: DEFAULT_PRESET_ID,
        darkPreset: DEFAULT_PRESET_ID,
        light: mergeObj(BASE_LIGHT, null),
        dark: mergeObj(BASE_DARK, null),
      };
    },
    hasStoredConfig: function() {
      return loadStoredPaletteConfig() !== null;
    },
    saveConfig: function(cfg) {
      var fallbackPreset = typeof cfg.preset === 'string' ? cfg.preset : 'custom';
      var lightColors = sanitizeModeColors(cfg.light, BASE_LIGHT);
      var darkColors = sanitizeModeColors(cfg.dark, BASE_DARK);
      var lightPreset = resolvePresetId('light', typeof cfg.lightPreset === 'string' ? cfg.lightPreset : fallbackPreset, lightColors);
      var darkPreset = resolvePresetId('dark', typeof cfg.darkPreset === 'string' ? cfg.darkPreset : fallbackPreset, darkColors);
      var clean = {
        preset: lightPreset === darkPreset ? lightPreset : fallbackPreset,
        lightPreset: lightPreset,
        darkPreset: darkPreset,
        light: lightColors,
        dark: darkColors,
      };
      try { localStorage.setItem(PALETTE_KEY, JSON.stringify(clean)); } catch (e) {}
      syncThemeColor();
      return clean;
    },
    resetConfig: function() {
      try { localStorage.removeItem(PALETTE_KEY); } catch (e) {}
      syncThemeColor();
    },
    applyCurrent: syncThemeColor,
    getBaseMode: function() {
      return b.classList.contains('theme-light') ? 'light' : 'dark';
    },
    setBaseMode: setBaseMode,
  };

  // Tommelmodus er einaste layout (vanleg rapportering er fjerna).
  // Undersider (alt anna enn rapporteringssida og kartet) får klassa
  // felt-side, som 9-felt-sider.css brukar for felles designspråk.
  b.classList.add('layout-tommel');
  if (!b.classList.contains('page-report') && !b.classList.contains('page-map')) {
    b.classList.add('felt-side');
  }
  var HAND_KEY = 'ao_hand_v1';
  function syncHandFromStorage() {
    try {
      var hand = localStorage.getItem(HAND_KEY);
      if (hand !== 'left' && hand !== 'right') hand = 'right';
      b.dataset.hand = hand;
      if (document.documentElement) {
        document.documentElement.dataset.hand = hand;
      }
      // Rydd bort det gamle layoutvalet
      localStorage.removeItem('ao_layout_v1');
    } catch (e) {}
  }
  syncHandFromStorage();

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
  window.addEventListener('pageshow', function() {
    syncHandFromStorage();
    syncTextSizeFromStorage();
    syncThemeColor();
  });
  window.addEventListener('storage', function(e) {
    if (!e || e.key === HAND_KEY || e.key === null) syncHandFromStorage();
    if (!e || e.key === TEXT_SIZE_KEY || e.key === null) syncTextSizeFromStorage();
    if (!e || e.key === PALETTE_KEY || e.key === 'ao_theme' || e.key === null) {
      var nextTheme = localStorage.getItem('ao_theme');
      if (THEMES.indexOf(nextTheme) !== -1) {
        b.classList.remove('theme-light', 'theme-clean');
        if (nextTheme === 'light') b.classList.add('theme-light');
        else if (nextTheme === 'clean') b.classList.add('theme-light', 'theme-clean');
      }
      syncThemeColor();
    }
  });

  // Settes som klassisk <script>, ikke type="module" (se filkommentaren over
  // - unngå FOUC), så dette er den ENE stedet appen kan lese språkvalget
  // synkront før i18n.js (en ES-modul) er lastet. window.__isNynorsk er en
  // bevisst smal, read-only unntaks-global for nettopp dette: pre-paint-bruk
  // i et klassisk <script> som ikke kan importere i18n.js. Modulkode skal
  // importere isNynorsk()/getLanguage() fra i18n.js direkte, ikke denne.
  function getEarlyLanguage() {
    try {
      var lang = localStorage.getItem('app_language_v1');
      if (lang === 'nn' || lang === 'nb' || lang === 'en') return lang;
      var ny = localStorage.getItem('nynorsk_artsnavn_v1');
      if (ny === '0' || ny === 'false') return 'nb';
      if (ny === '1' || ny === 'true') return 'nn';
      return 'nn';
    } catch (e) {
      return 'nn';
    }
  }

  function checkIsNynorsk() {
    return getEarlyLanguage() === 'nn';
  }

  window.__isNynorsk = checkIsNynorsk;
  if (document.documentElement) {
    document.documentElement.lang = getEarlyLanguage();
  }

  var LAST_REPORT_URL_KEY = 'kryss_last_report_url_v1';

  function normaliserRapporteringsSti(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    try {
      var u = new URL(rawUrl, window.location.origin);
      if (u.origin !== window.location.origin) return null;
      if (u.pathname !== '/' && u.pathname !== '/index.html' && u.pathname !== '/arter.html') {
        return null;
      }
      var params = new URLSearchParams(u.search);
      params.delete('open');
      params.delete('tab');
      params.delete('_fresh');
      var qs = params.toString();
      var path = u.pathname === '/index.html' ? '/' : u.pathname;
      return qs ? path + '?' + qs : path;
    } catch (_e) {
      return null;
    }
  }

  if (b.classList.contains('page-report')) {
    var gjeldandeRapportSti = normaliserRapporteringsSti(window.location.href);
    if (gjeldandeRapportSti) {
      try { sessionStorage.setItem(LAST_REPORT_URL_KEY, gjeldandeRapportSti); } catch (_e) {}
    }
  }

  function finnRapporteringsSide() {
    var fraRef = normaliserRapporteringsSti(document.referrer);
    if (fraRef) {
      try { sessionStorage.setItem(LAST_REPORT_URL_KEY, fraRef); } catch (_e) {}
      return fraRef;
    }
    try {
      var lagra = normaliserRapporteringsSti(sessionStorage.getItem(LAST_REPORT_URL_KEY));
      if (lagra) return lagra;
    } catch (_e) {}
    return '/';
  }

  // Sjekk om me har ei trygg førre side på same opphav å gå attende til.
  function finnForreSide() {
    if (!document.referrer || !window.history || window.history.length <= 1) return null;
    try {
      var ref = new URL(document.referrer);
      if (ref.origin !== window.location.origin) return null;
      var curPath = window.location.pathname + window.location.search;
      var refPath = ref.pathname + ref.search;
      if (refPath === curPath) return null;
      return refPath;
    } catch (_e) {
      return null;
    }
  }

  function kobleAttendeKlikk(el) {
    el.addEventListener('click', function (ev) {
      if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) {
        return;
      }
      ev.preventDefault();
      window.history.back();
    });
  }

  // Undersider: fast Attende-knapp nedst, innanfor tommelrekkjevidde
  // (same plassering som botnlinja på rapporteringssida, spegla for venstre hand).
  function leggTilFeltSideNav() {
    if (!b.classList.contains('felt-side') || b.dataset.noSideNav === 'true' || document.querySelector('.felt-side-nav')) return;
    var direkteTilRapport = b.dataset.backToReport === 'true';
    var kjelde = document.querySelector('a.back-link, a.fb-back, a[data-i18n$="back_link"]');
    var forre = direkteTilRapport ? null : finnForreSide();
    var mal = direkteTilRapport
      ? finnRapporteringsSide()
      : (forre || (kjelde && kjelde.getAttribute('href')) || '/');
    var nav = document.createElement('nav');
    nav.className = 'felt-side-nav';
    nav.setAttribute('aria-label', 'Navigasjon');
    var a = document.createElement('a');
    a.className = 'felt-side-back';
    a.href = mal;
    a.textContent = checkIsNynorsk() ? '← Attende' : '← Tilbake';
    if (forre) {
      kobleAttendeKlikk(a);
    }
    nav.appendChild(a);
    b.appendChild(nav);

    // På sider som alltid skal gå rett attende til registreringsbiletet (t.d.
    // settings.html) peikar me alle attende-lenkjer direkte dit utan history.back(),
    // slik at eitt trykk alltid er nok sjølv etter seksjonshopp eller undersider.
    if (direkteTilRapport) {
      var rapportLenkjer = document.querySelectorAll('a.back-link, a.settings-back-top, .settings-footer-back a');
      for (var j = 0; j < rapportLenkjer.length; j++) {
        rapportLenkjer[j].setAttribute('href', mal);
      }
      return;
    }

    // Kobl òg den øvste generiske «Tilbake»-lenkja til førre side når ho ikkje
    // er ei eksplisitt «Tilbake til rapportering»-lenkje (t.d. .fb-back).
    if (forre) {
      var toppLenkjer = document.querySelectorAll('a.back-link');
      for (var i = 0; i < toppLenkjer.length; i++) {
        toppLenkjer[i].setAttribute('href', forre);
        kobleAttendeKlikk(toppLenkjer[i]);
      }
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', leggTilFeltSideNav);
  } else {
    leggTilFeltSideNav();
  }

  // Nyttårskryss-modus (visingsperiode 30.12.2026–03.01.2027, konkurranse 31.12.2026–02.01.2027):
  // Set klassa synkront før fyrste teikning for å unngå FOUC, og last berre
  // nyttaar.js innanfor visingsperioden. Utanom tidsrommet ligg funksjonaliteten
  // heilt i dvale og alle spor etter konkurransen vert skjulte frå UI.
  var NX_START = '2026-12-30';
  var NX_END = '2027-01-03';
  function getEarlyNxIsoDate() {
    try {
      if (window.location && window.location.search) {
        var p = new URLSearchParams(window.location.search);
        var q = (p.get('nx_date') || '').trim();
        if (q === 'clear' || q === 'reset' || q === 'off') {
          localStorage.removeItem('nyttaar_test_date_v1');
        } else if (/^\d{4}-\d{2}-\d{2}$/.test(q)) {
          localStorage.setItem('nyttaar_test_date_v1', q);
          return q;
        }
      }
      var savedDate = (localStorage.getItem('nyttaar_test_date_v1') || '').trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(savedDate)) return savedDate;
    } catch (e) {}
    var d = new Date();
    var m = String(d.getMonth() + 1);
    var day = String(d.getDate());
    return d.getFullYear() + '-' + (m.length < 2 ? '0' + m : m) + '-' + (day.length < 2 ? '0' + day : day);
  }
  function isEarlyNxWindow() {
    var iso = getEarlyNxIsoDate();
    return iso >= NX_START && iso <= NX_END;
  }
  function isEarlyNxActive() {
    if (!isEarlyNxWindow()) return false;
    try {
      var mode = (localStorage.getItem('nyttaar_mode_v1') || '').trim();
      if (mode === 'season' || mode === 'manual_on' || mode === 'on' || mode === '1' || mode === 'true') return true;
    } catch (e) {}
    return false;
  }
  var earlyNxActive = isEarlyNxActive();
  var earlyNxWindow = isEarlyNxWindow();
  b.classList.toggle('nyttaar-mode-active', earlyNxActive);

  function bootNyttaarIfNeeded() {
    if (!isEarlyNxWindow()) return;
    import('/js/nyttaar.js').then(function (mod) {
      if (mod && typeof mod.initNyttaar === 'function') {
        mod.initNyttaar();
      }
    }).catch(function () {});
  }
  if (earlyNxWindow) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bootNyttaarIfNeeded);
    } else {
      bootNyttaarIfNeeded();
    }
  }
  window.addEventListener('pageshow', function () {
    var nowActive = isEarlyNxActive();
    b.classList.toggle('nyttaar-mode-active', nowActive);
    if (isEarlyNxWindow()) bootNyttaarIfNeeded();
  });
})();
