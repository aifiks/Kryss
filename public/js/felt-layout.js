/**
 * Kontroller for tommelførst feltlayout (einaste layout på rapporteringssida).
 *
 * Bygger på den EKTE DOM-en, appState og alle modulene i main.js:
 *  - Ingen duplisert lagring, validering, sjeldenhetssjekk eller AO-sending.
 *  - Eget, justerbart norsk tommeltastatur forankret nede til høyre (speiles
 *    for venstre hånd) med kun nødvendige bokstaver + Mellomrom/Backspace/Neste,
 *    der brukeren selv kan dra eller trykke for å endre både bredde og høyde.
 *  - Navigasjonslinja er fast forankret nederst til enhver tid, og skjules KUN
 *    mens brukeren skriver inn artsnavn slik at artsfeltet ligger helt inntil
 *    tastaturet med artsforslag oppover (beste treff nærmest skrivefeltet).
 *  - Asymmetrisk to-kolonners cockpit:
 *      * Sidefelt: Underarter, Flere felt (2 linjer ved behov), Ukjent (hvis på),
 *        Medobs (nest nederst) og Flere … (nederst med ALLE aktiviteter).
 *      * Tommelsone: Antal + ca., Alder (1K/2K/2K+/ad. nederst) + Kjønn (liste
 *        til høyre), og Aktivitetspiller med balanserte rader (flest/bredest på
 *        nederste linje) og dra-og-slepp-sortering som lagres direkte.
 *  - Lista er skjult fra den øvre flata på mobil og åpnes via Lista-knappen
 *    (med Send inn-boksen rett under lista, i tillegg til egen Send inn-fane).
 */

import { t, getLanguage, setLanguage } from './i18n.js';
import {
  MAX_ACTIVITY_PILLS_PER_ROW,
  loadActivityPills,
  saveActivityPills,
  loadActivityRow1Count,
  saveActivityRow1Count,
  splitPillsIntoTwoRows,
  loadStagePills,
  saveStagePills,
  loadStageRow1Count,
  saveStageRow1Count,
  activityDisplayName,
  activityBokmalName,
  ageDisplayName,
  ageBokmalName,
  speciesDisplayName,
  loadAllowUnknownCount,
  loadMedobs,
  loadCurrentPlace,
  clearCurrentPlace,
  isPrivatePlace,
  loadLastKnownPosition,
  saveLastKnownPosition,
  lesPrivatArbeidsliste,
  lagrePrivatArbeidsliste,
} from './storage.js';
import { renderObservations } from './observations.js';
import { finnDraRadForFunn, initFlyttFunn } from './flytt-funn.js';
import { aoSendingPagar } from './export-operations.js';
import {
  hentAktivFellestur,
  erObsMedITur,
  settObsMedITur,
  hentEnkeltPrivatModus,
  settEnkeltPrivatModus,
} from './fellestur-client.js';
import * as apiModule from './api.js';
import { chooseItem } from './species-search.js';
import { getActiveSearchGroupIds } from './species-group-prefs.js';
import {
  MAP_BASELAYER_ORDER,
  MAP_BASELAYER_STORAGE_KEY,
  clearFallbackTileMemo,
  createBaseMapLayers,
  getBaseLayerAttributionHtml,
  resolveInitialBaseLayerName,
  savePreferredBaseLayerName,
} from './map-tiles.js';
import { getAllOfflineLocations, isOfflineMode, fetchLocationsWithNetworkMode } from './offline-db.js';
import { initRullehint, oppdaterRullehint } from './pill-rullehint.js';
import { setupPillsDragToScroll } from './observation-commit.js';
import { showOfflineNotAvailableDialog, showToast } from './ui.js';
import { utlosFlytteVibrasjon, FLYTT_VIBRASJON_MS } from './haptics.js';
import { GPS_SETTLE_MS, hentStabilGpsPosisjon } from './utils.js';

const FELT_DEFAULT_MAP_CENTER = { lat: 59.7963, lon: 5.1995 };
let leafletLoadPromise = null;

/**
 * Last Leaflet 1.9.4 på forespørsel (kun når tommelførst feltlayout er aktiv).
 * Gjenbruker eksisterende window.L dersom biblioteket allerede er lastet.
 */
function ensureLeafletLoaded() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  if (window.L && typeof window.L.map === 'function') {
    return Promise.resolve(window.L);
  }
  // Ikke last eksterne CDN-skript under jsdom-enhetstester
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '')) {
    return Promise.resolve(null);
  }
  if (leafletLoadPromise) return leafletLoadPromise;

  leafletLoadPromise = new Promise((resolve) => {
    if (!document.querySelector('link[data-felt-leaflet-css]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      link.crossOrigin = '';
      link.dataset.feltLeafletCss = '1';
      document.head.appendChild(link);
    }

    const loadScript = (src, fallbackSrc) => {
      const script = document.createElement('script');
      script.src = src;
      script.crossOrigin = '';
      script.async = true;
      script.onload = () => resolve(window.L && typeof window.L.map === 'function' ? window.L : null);
      script.onerror = () => {
        if (fallbackSrc) {
          loadScript(fallbackSrc, null);
        } else {
          leafletLoadPromise = null;
          resolve(null);
        }
      };
      document.head.appendChild(script);
    };

    loadScript(
      'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
      'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.js'
    );
  });

  return leafletLoadPromise;
}

const BIRD_AGE_ORDER = [
  { value: 'Egg', label: 'Egg' },
  { value: 'Pulli', label: 'Pulli' },
  { value: '1K', label: '1K' },
  { value: '2K', label: '2K' },
  { value: '2K+', label: '2K+' },
  { value: 'Adult', label: 'ad.' },
  { value: '1K+', label: '1K+' },
  { value: '2K-', label: '2K-' },
  { value: '3K-', label: '3K-' },
  { value: '3K', label: '3K' },
  { value: '3K+', label: '3K+' },
  { value: '4K-', label: '4K-' },
  { value: '4K', label: '4K' },
  { value: '4K+', label: '4K+' },
  { value: '5K-', label: '5K-' },
  { value: '5K', label: '5K' },
  { value: '5K+', label: '5K+' },
  { value: '6K-', label: '6K-' },
  { value: '6K', label: '6K' },
  { value: '6K+', label: '6K+' },
  { value: '7K-', label: '7K-' },
  { value: '7K', label: '7K' },
  { value: '7K+', label: '7K+' },
];
const GENDER_SVG_MALE = `<svg class="felt-gender-svg is-male" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="9.5" cy="14.5" r="5.5"/><path d="M13.4 10.6L20 4M14.8 4H20V9.2"/></svg>`;
const GENDER_SVG_FEMALE = `<svg class="felt-gender-svg is-female" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="8.8" r="5.5"/><path d="M12 14.3V21.5M8.5 18H15.5"/></svg>`;
const GENDER_QUICK_PILLS = [
  {
    value: 'Hann',
    symbol: '♂\uFE0E',
    srGlyph: '♂\uFE0E',
    html: GENDER_SVG_MALE,
    labelKey: 'index.common.gender_hann',
  },
  {
    value: 'Hunn',
    symbol: '♀\uFE0E',
    srGlyph: '♀\uFE0E',
    html: GENDER_SVG_FEMALE,
    labelKey: 'index.common.gender_hunn',
  },
  {
    value: 'Hunnfarget',
    symbol: '♀\uFE0Ef',
    srGlyph: '♀\uFE0E',
    html: `${GENDER_SVG_FEMALE}<span class="felt-gender-f" aria-hidden="true">f</span>`,
    labelKey: 'index.common.gender_hunnfarget',
  },
  {
    value: 'I par',
    symbol: '♂\uFE0E♀\uFE0E',
    srGlyph: '♂\uFE0E♀\uFE0E',
    html: `${GENDER_SVG_MALE}${GENDER_SVG_FEMALE}`,
    labelKey: 'index.common.gender_i_par',
  },
];
const EXTRA_GENDER_QUICK_PILLS = [
  {
    value: 'Tvekjønnet',
    symbol: '⚥\uFE0E',
    srGlyph: '⚥\uFE0E',
    html: `<span aria-hidden="true">⚥\uFE0E</span>`,
    labelKey: 'index.common.gender_tvekjonnet',
  },
  {
    value: 'Arbeider',
    symbol: 'Arb',
    srGlyph: 'Arb',
    html: `<span aria-hidden="true" style="font-size:11px;font-weight:700;">Arb</span>`,
    labelKey: 'index.common.gender_arbeider',
  },
];
const ALL_GENDER_QUICK_PILLS = [...GENDER_QUICK_PILLS, ...EXTRA_GENDER_QUICK_PILLS];
const THUMB_KB_MODE_KEY = 'ao_thumb_kb_v2';
const THUMB_KB_SIZE_KEY = 'ao_thumb_kb_size_v1';
const DEFAULT_KB_SIZE = { widthPct: 80, heightPx: 214 };

/**
 * Finn samme lokalitetsfarge som på Artsobservasjoner og i hovedkartet (map.js):
 * - Superlokalitet: mørkegrøn (#15803d)
 * - Privat lokalitet (egen og andres): gul (#eab308)
 * - Ålmen fuglelokalitet: grøn (#22c55e)
 */
export function resolveSiteColor(geo) {
  if (geo?.isSuper) return '#15803d';
  if (geo?.isPrivate || geo?.isMine) return '#eab308';
  return '#22c55e';
}

function resolveSiteStrokeColor(geo) {
  if (geo?.isSuper) return '#052e16';
  if (geo?.isPrivate || geo?.isMine) return '#854d0e';
  return '#14532d';
}

function isYellowSite(geo) {
  return Boolean(!geo?.isSuper && (geo?.isPrivate || geo?.isMine));
}

// Alle 29 norske bokstaver (standard norsk QWERTY-oppsett)
const THUMB_KB_ROWS = [
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', 'å'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'ø', 'æ'],
  ['z', 'x', 'c', 'v', 'b', 'n', 'm', 'BACKSPACE'],
];

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getCurrentHand() {
  try {
    return localStorage.getItem('ao_hand_v1') === 'left' ? 'left' : 'right';
  } catch {
    return 'right';
  }
}

function setCurrentHand(hand) {
  const norm = hand === 'left' ? 'left' : 'right';
  document.body.dataset.hand = norm;
  try {
    localStorage.setItem('ao_hand_v1', norm);
  } catch {
    // Ignorer ved full lagring
  }
}

function isThumbKbEnabled() {
  try {
    return localStorage.getItem(THUMB_KB_MODE_KEY) !== 'off';
  } catch {
    return true;
  }
}

function setThumbKbEnabled(enabled) {
  try {
    localStorage.setItem(THUMB_KB_MODE_KEY, enabled ? 'on' : 'off');
  } catch {
    // Ignorer
  }
}

function loadKbSize() {
  try {
    const raw = localStorage.getItem(THUMB_KB_SIZE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        widthPct: Math.max(56, Math.min(100, Number(parsed.widthPct) || DEFAULT_KB_SIZE.widthPct)),
        heightPx: Math.max(156, Math.min(340, Number(parsed.heightPx) || DEFAULT_KB_SIZE.heightPx)),
      };
    }
  } catch {
    // Ignorer
  }
  return { ...DEFAULT_KB_SIZE };
}

function saveKbSize(size) {
  const clean = {
    widthPct: Math.round(Math.max(56, Math.min(100, size.widthPct))),
    heightPx: Math.round(Math.max(156, Math.min(340, size.heightPx))),
  };
  try {
    localStorage.setItem(THUMB_KB_SIZE_KEY, JSON.stringify(clean));
  } catch {
    // Ignorer
  }
  return clean;
}

const PILL_BASE_WIDTH_PX = 18;
const PILL_CHAR_WIDTH_PX = 8;
const PILL_GAP_PX = 5;

function estimatePillWidthPx(item) {
  const text = String(item?.display || '');
  return PILL_BASE_WIDTH_PX + Math.max(1, text.length) * PILL_CHAR_WIDTH_PX;
}

export function estimatePillRowWidthPx(row) {
  if (!Array.isArray(row) || row.length === 0) return 0;
  const pillsWidth = row.reduce((sum, item) => sum + estimatePillWidthPx(item), 0);
  return pillsWidth + (row.length - 1) * PILL_GAP_PX;
}

/**
 * Fordel aktivitetspiller på balanserte rader og plasser bredeste rad nederst
 * (nærmest tommelen). Dersom f.eks. 3 piller med lengre navn blir bredere enn
 * 4 kortere piller, havner de 4 øverst og de 3 nederst.
 */
export function splitPillsIntoBalancedRows(items, maxRowWidthPx = 280) {
  const n = items.length;
  if (n === 0) return [];

  const totalWidth = estimatePillRowWidthPx(items);
  const rowCount = Math.min(
    n,
    Math.max(1, Math.ceil(n / 4), Math.ceil(totalWidth / maxRowWidthPx))
  );
  const base = Math.floor(n / rowCount);
  const rem = n % rowCount;

  // Velg hvilke `rem` rader som får `base + 1` piller: unngå breddeoverløp over
  // `maxRowWidthPx` først; ved likt overløp (typisk 0) foretrekkes `base` øverst
  // og `base + 1` nederst slik at brukerens rekkefølge bevares.
  let bestRows = null;
  let bestOverflow = Infinity;

  function search(rowIdx, cursor, remLeft, acc) {
    if (rowIdx === rowCount) {
      const overflow = Math.max(0, ...acc.map((row) => estimatePillRowWidthPx(row) - maxRowWidthPx));
      // `<=` sikrer at ved likt overløp vinner fordelingen der `base + 1` ligger nederst
      if (overflow <= bestOverflow) {
        bestOverflow = overflow;
        bestRows = acc.slice();
      }
      return;
    }
    const rowsLeft = rowCount - rowIdx;
    if (remLeft > 0) {
      acc.push(items.slice(cursor, cursor + base + 1));
      search(rowIdx + 1, cursor + base + 1, remLeft - 1, acc);
      acc.pop();
    }
    if (rowsLeft > remLeft) {
      acc.push(items.slice(cursor, cursor + base));
      search(rowIdx + 1, cursor + base, remLeft, acc);
      acc.pop();
    }
  }

  search(0, 0, rem, []);

  // Sorter radene slik at smaleste rad ligger øverst og bredeste rad nederst
  return bestRows
    .map((row, idx) => ({ row, idx, width: estimatePillRowWidthPx(row) }))
    .sort((a, b) => {
      if (a.width !== b.width) return a.width - b.width;
      if (a.row.length !== b.row.length) return a.row.length - b.row.length;
      return a.idx - b.idx;
    })
    .map((entry) => entry.row);
}

/**
 * Sikra at inga av dei to aktivitetsradene har fleire enn `maxPerRow` knappar
 * (standard 10 per rad, inntil 20 totalt), utan å endra rekkjefølgja.
 */
export function enforceMaxPerRow(rows, maxPerRow = MAX_ACTIVITY_PILLS_PER_ROW) {
  const r0 = Array.isArray(rows?.[0]) ? rows[0].slice() : [];
  const r1 = Array.isArray(rows?.[1]) ? rows[1].slice() : [];
  while (r0.length > maxPerRow) {
    r1.unshift(r0.pop());
  }
  while (r1.length > maxPerRow) {
    r0.push(r1.shift());
  }
  return [r0, r1];
}

export function initFeltLayout(appState, dom, callbacks, options = {}) {
  if (!document.body.classList.contains('layout-tommel')) return null;

  const card = document.querySelector('.shell.shell-main > .card');
  const listCol = document.querySelector('.tablet-list-column');
  const obsSection = document.querySelector('.section-observasjon');
  const locSection = document.querySelector('.section-lokasjon');
  const listSection = document.querySelector('.section-liste');
  const sendSection = document.querySelector('.section-handlinger');
  const clearWrap = document.getElementById('clear-btn')?.parentElement || null;
  const locPinned = document.getElementById('loc-pinned');
  const headerActions = document.querySelector('.header-actions');

  if (!card || !listCol || !obsSection) return null;

  // Lagre opprinnelige foreldre slik at ekte seksjoner alltid returneres ryddig
  const locHomeParent = locSection?.parentElement || null;
  const locHomeNext = locSection?.nextSibling || null;
  const listHomeParent = listSection?.parentElement || null;
  const listHomeNext = listSection?.nextSibling || null;
  const sendHomeParent = sendSection?.parentElement || null;
  const sendHomeNext = sendSection?.nextSibling || null;
  const clearHomeParent = clearWrap?.parentElement || null;
  const clearHomeNext = clearWrap?.nextSibling || null;

  let activeSheetKind = null;
  let activeListTab = 'privat';
  let baselineHeight = typeof window !== 'undefined' ? window.innerHeight : 0;
  let thumbKbOpen = false;
  let userWantsOsKb = false;
  let kbSize = loadKbSize();
  let suppressNextPillClick = false;

  // ------------------------------------------------------------------
  // 1. Flytt #loc-pinned øverst i lesesonen + tomt-kort + minikart
  // ------------------------------------------------------------------
  const emptySiteCard = document.createElement('div');
  emptySiteCard.className = 'felt-site-empty-card';
  emptySiteCard.id = 'felt-site-empty-card';
  emptySiteCard.setAttribute('role', 'button');
  emptySiteCard.tabIndex = 0;
  emptySiteCard.innerHTML = `
    <span class="felt-site-empty-text" id="felt-site-empty-text"></span>
  `;

  const miniMapCard = document.createElement('div');
  miniMapCard.className = 'felt-mini-map-card';
  miniMapCard.id = 'felt-mini-map-card';
  miniMapCard.innerHTML = `
    <div class="felt-mini-map-canvas" id="felt-mini-map"></div>
    <div class="felt-mini-map-controls" id="felt-mini-map-controls">
      <div class="felt-mini-map-top-row">
        <button type="button" class="felt-mini-map-btn" id="felt-mini-map-layer" aria-label="Bytt kartlag" title="Bytt kartlag">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 12 12 17 22 12"/><polyline points="2 17 12 22 22 17"/></svg>
        </button>
        <button type="button" class="felt-mini-map-btn" id="felt-mini-map-expand" aria-label="Opne fullskjermkart" title="Opne fullskjermkart">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
        </button>
      </div>
      <div class="felt-mini-map-zoom-row">
        <button type="button" class="felt-mini-map-btn" id="felt-mini-map-recenter" aria-label="Sentrer på min posisjon (GPS)" title="Sentrer på min posisjon (GPS)">
          <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="7"/><line x1="12" y1="1" x2="12" y2="4"/><line x1="12" y1="20" x2="12" y2="23"/><line x1="1" y1="12" x2="4" y2="12"/><line x1="20" y1="12" x2="23" y2="12"/></svg>
        </button>
        <div class="felt-mini-map-zoom-group" role="group" aria-label="Zoom">
          <button type="button" class="felt-mini-map-btn felt-mini-map-zoom-btn" id="felt-mini-map-zoom-in" aria-label="Zoom inn" title="Zoom inn">
            <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
          </button>
          <button type="button" class="felt-mini-map-btn felt-mini-map-zoom-btn" id="felt-mini-map-zoom-out" aria-label="Zoom ut" title="Zoom ut">
            <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/></svg>
          </button>
        </div>
      </div>
    </div>
    <div class="felt-mini-map-toast" id="felt-mini-map-toast" role="status" aria-live="polite" hidden></div>
    <div class="felt-mini-map-spinner" id="felt-mini-map-spinner" role="status" aria-live="polite" hidden>
      <span class="felt-mini-map-spinner-ring" aria-hidden="true"></span>
      <span class="felt-mini-map-spinner-text"></span>
    </div>
    <div class="felt-mini-map-scale" id="felt-mini-map-scale" aria-hidden="true"></div>
    <div class="felt-mini-map-attr" id="felt-mini-map-attr">
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>
    </div>
    <div class="felt-mini-map-alerts" id="felt-mini-map-alerts"></div>
  `;
  const miniMapCanvas = miniMapCard.querySelector('#felt-mini-map');
  const miniMapControls = miniMapCard.querySelector('#felt-mini-map-controls');
  const miniMapLayerBtn = miniMapCard.querySelector('#felt-mini-map-layer');
  const miniMapRecenterBtn = miniMapCard.querySelector('#felt-mini-map-recenter');
  const miniMapExpandBtn = miniMapCard.querySelector('#felt-mini-map-expand');
  const miniMapZoomGroup = miniMapCard.querySelector('.felt-mini-map-zoom-group');
  const miniMapZoomInBtn = miniMapCard.querySelector('#felt-mini-map-zoom-in');
  const miniMapZoomOutBtn = miniMapCard.querySelector('#felt-mini-map-zoom-out');
  const miniMapToast = miniMapCard.querySelector('#felt-mini-map-toast');
  const miniMapSpinner = miniMapCard.querySelector('#felt-mini-map-spinner');
  const miniMapSpinnerText = miniMapCard.querySelector('#felt-mini-map-spinner .felt-mini-map-spinner-text');
  const miniMapScaleSlot = miniMapCard.querySelector('#felt-mini-map-scale');
  const miniMapAttr = miniMapCard.querySelector('#felt-mini-map-attr');
  const miniMapAlerts = miniMapCard.querySelector('#felt-mini-map-alerts');

  // Flytt sjeldenheitsvarsel og eventuelt nyttårskryss-varsel inn flytande nedst i minikartet,
  // slik at brukaren slepp å rulla i skjemaet rundt artssøkboksen.
  const floatingRarityEl = dom.rarityWarning || document.getElementById('rarity-warning');
  if (miniMapAlerts && floatingRarityEl) {
    miniMapAlerts.appendChild(floatingRarityEl);
  }
  const existingNyttaarAlertEl = document.getElementById('nyttaar-species-alert');
  if (miniMapAlerts && existingNyttaarAlertEl && existingNyttaarAlertEl.parentElement !== miniMapAlerts) {
    miniMapAlerts.appendChild(existingNyttaarAlertEl);
  }

  // Samlet lokalitet + kart-kort (uten mellomrom og dobbel ramme mellom dem)
  const siteMapCard = document.createElement('div');
  siteMapCard.className = 'felt-location-map-card';
  siteMapCard.id = 'felt-location-map-card';

  if (locPinned) {
    const pinnedMapBtnEl = locPinned.querySelector('#loc-pinned-map-btn');
    if (pinnedMapBtnEl && !pinnedMapBtnEl.querySelector('svg')) {
      pinnedMapBtnEl.innerHTML =
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/></svg>';
    }
    siteMapCard.appendChild(locPinned);
  }
  siteMapCard.appendChild(emptySiteCard);
  siteMapCard.appendChild(miniMapCard);
  listCol.prepend(siteMapCard);

  // Dersom minikartet har for lite vertikal plass (t.d. når varsel flyt nedst eller på låg skjerm),
  // legg me kartlagknappen øvst og inn mot senter ved sida av fullskjermkartknappen.
  // Elles blir knappane forankra nedst og berre lyfta opp nok til å gi lik klaring
  // over varselboksen (8 px) som mellom nedre kant av minikartet og varselboksen.
  function syncMiniMapControlsLayout() {
    if (!miniMapCard || !miniMapControls) return;

    const rarityEl = miniMapAlerts?.querySelector('#rarity-warning') || document.getElementById('rarity-warning');
    const nyttaarEl = miniMapAlerts?.querySelector('#nyttaar-species-alert') || document.getElementById('nyttaar-species-alert');
    const isVisibleWithoutSuppress = (el) => {
      if (!el || el.hidden) return false;
      if (el.style?.display === 'none') return false;
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        return window.getComputedStyle(el).display !== 'none';
      }
      return true;
    };

    if (rarityEl && rarityEl.classList) {
      const nyttaarActive = Boolean(document.body?.classList?.contains('nyttaar-mode-active'));
      const nyttaarVisible = nyttaarActive && isVisibleWithoutSuppress(nyttaarEl);
      const shouldSuppress = nyttaarVisible && rarityEl.style?.display !== 'none';
      if (rarityEl.classList.contains('is-suppressed-by-nyttaar') !== shouldSuppress) {
        rarityEl.classList.toggle('is-suppressed-by-nyttaar', shouldSuppress);
        if (shouldSuppress) rarityEl.setAttribute('aria-hidden', 'true');
        else rarityEl.removeAttribute('aria-hidden');
      }
    }

    const hasVisibleAlert = Boolean(
      miniMapAlerts
      && Array.from(miniMapAlerts.children).some((el) => {
        if (el.classList?.contains('is-suppressed-by-nyttaar')) return false;
        return isVisibleWithoutSuppress(el);
      })
    );
    miniMapCard.classList.toggle('has-floating-alert', hasVisibleAlert);

    const topOffset = 8;
    const bottomOffset = 8;
    const alertsH = hasVisibleAlert && miniMapAlerts ? (miniMapAlerts.offsetHeight || 0) : 0;
    const desiredBottom = hasVisibleAlert && alertsH > 0
      ? (bottomOffset + alertsH + bottomOffset)
      : bottomOffset;

    const mapH = miniMapCard.clientHeight || 0;
    if (mapH <= 0) {
      miniMapControls.style.setProperty('--felt-mini-map-controls-bottom', `${desiredBottom}px`);
      return;
    }

    const btnGap = 6;
    const layerH = miniMapLayerBtn?.offsetHeight || 40;
    const expandH = miniMapExpandBtn?.offsetHeight || 40;
    const zoomH = miniMapZoomGroup?.offsetHeight || 79;
    const fullStackH = layerH + btnGap + expandH + btnGap + zoomH;
    const compactStackH = Math.max(layerH, expandH) + btnGap + zoomH;

    const availableH = mapH - topOffset - desiredBottom;
    const needCompact = availableH < fullStackH;
    const activeStackH = needCompact ? compactStackH : fullStackH;
    const maxBottom = Math.max(bottomOffset, mapH - topOffset - activeStackH);
    const effectiveBottom = Math.min(desiredBottom, maxBottom);

    miniMapControls.style.setProperty('--felt-mini-map-controls-bottom', `${effectiveBottom}px`);
    miniMapControls.classList.toggle('is-compact', needCompact);
    siteMapCard.classList.toggle('is-controls-compact', needCompact);
  }

  const MAP_RETURN_VIEW_KEY = 'mapReturnView_v1';

  function consumeFullscreenReturnView() {
    try {
      const raw = localStorage.getItem(MAP_RETURN_VIEW_KEY);
      if (!raw) return null;
      localStorage.removeItem(MAP_RETURN_VIEW_KEY);
      const parsed = JSON.parse(raw);
      if (
        !parsed
        || typeof parsed.lat !== 'number' || !Number.isFinite(parsed.lat)
        || typeof parsed.lon !== 'number' || !Number.isFinite(parsed.lon)
      ) {
        return null;
      }
      const zoom = typeof parsed.zoom === 'number' && Number.isFinite(parsed.zoom)
        ? Math.min(19, Math.max(0, parsed.zoom))
        : null;
      return zoom !== null
        ? { lat: parsed.lat, lon: parsed.lon, zoom }
        : { lat: parsed.lat, lon: parsed.lon };
    } catch {
      return null;
    }
  }

  let miniMap = null;
  let miniMapBaseLayers = null;
  let miniMapActiveBaseLayer = null;
  let miniMapActiveBaseName = resolveInitialBaseLayerName();
  let miniMapAllSitesLayer = null;
  let miniMapSiteLayer = null;
  let miniMapUserLayer = null;
  let hasMiniMapPanes = false;
  let miniMapLastKey = '';
  let miniMapInitStarted = false;
  let pendingFullscreenReturnView = consumeFullscreenReturnView();
  let miniMapHasCustomView = Boolean(pendingFullscreenReturnView);
  let cachedOfflineSites = [];
  let suppressNextAutoKbOnSiteSelect = false;

  function updateMiniMapBaseLayerUi(layerName) {
    miniMapCard.dataset.baseLayer = layerName;
    if (miniMapAttr) {
      miniMapAttr.innerHTML = getBaseLayerAttributionHtml(layerName);
    }
    if (miniMapLayerBtn) {
      const label = `Kartlag: ${layerName}`;
      miniMapLayerBtn.title = label;
      miniMapLayerBtn.setAttribute('aria-label', label);
    }
  }

  function setMiniMapBaseLayer(layerName, { persist = false, forceRedraw = false } = {}) {
    const resolvedName = MAP_BASELAYER_ORDER.includes(layerName) ? layerName : 'OpenStreetMap';
    if (persist) {
      savePreferredBaseLayerName(resolvedName);
    }
    miniMapActiveBaseName = resolvedName;

    const nextLayer = miniMap && miniMapBaseLayers ? miniMapBaseLayers[resolvedName] : null;
    updateMiniMapBaseLayerUi(resolvedName);

    if (!miniMap || !nextLayer) return;

    if (nextLayer !== miniMapActiveBaseLayer) {
      if (miniMapActiveBaseLayer && typeof miniMap.removeLayer === 'function') {
        miniMap.removeLayer(miniMapActiveBaseLayer);
      }
      nextLayer.addTo(miniMap);
      miniMapActiveBaseLayer = nextLayer;
    } else if (forceRedraw && typeof miniMapActiveBaseLayer.redraw === 'function') {
      miniMapActiveBaseLayer.redraw();
    }
  }

  updateMiniMapBaseLayerUi(miniMapActiveBaseName);

  function loadPrivateShapesCacheMap() {
    try {
      const raw = localStorage.getItem('ao_private_shapes_v1');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  function savePrivateShapesCacheEntries(entries) {
    try {
      const current = loadPrivateShapesCacheMap() || {};
      for (const [sid, form] of Object.entries(entries)) {
        current[sid] = form;
      }
      const keys = Object.keys(current);
      if (keys.length > 500) {
        keys.slice(0, keys.length - 500).forEach((k) => delete current[k]);
      }
      localStorage.setItem('ao_private_shapes_v1', JSON.stringify(current));
    } catch {
      // Ignorer lagringsfeil
    }
  }

  function enrichSiteWithCachedShape(site, shapesMap) {
    if (!site || typeof site !== 'object' || !shapesMap) return site;
    const sid = site.id != null && site.id !== '' ? String(site.id) : '';
    const form = sid ? shapesMap[sid] : null;
    if (!form || typeof form !== 'object') return site;
    const raw = { ...(site.raw || {}) };
    if (Array.isArray(form.polygon) && form.polygon.length >= 3 && !raw.isPolygon) {
      raw.isPolygon = true;
      raw.polygonCoordinates = form.polygon;
    } else if (typeof form.radius === 'number' && form.radius > 0 && !(parseFloat(raw.accuracy ?? raw.Accuracy) > 0)) {
      raw.accuracy = form.radius;
    }
    return {
      ...site,
      acc: site.acc ?? (typeof form.radius === 'number' && form.radius > 0 ? form.radius : undefined),
      raw,
    };
  }

  function parseGeoCandidate(obj) {
    if (!obj || typeof obj !== 'object') return null;
    const lat = parseFloat(obj.lat ?? obj.latitude ?? obj.y);
    const lon = parseFloat(obj.lon ?? obj.lng ?? obj.longitude ?? obj.x);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const acc = parseFloat(obj.raw?.accuracy ?? obj.raw?.Accuracy ?? obj.raw?.radius ?? obj.acc ?? obj.accuracy ?? obj.radius);
    const polygon =
      obj.raw?.isPolygon && Array.isArray(obj.raw.polygonCoordinates) && obj.raw.polygonCoordinates.length >= 3
        ? obj.raw.polygonCoordinates
        : Array.isArray(obj.polygon) && obj.polygon.length >= 3
          ? obj.polygon
          : null;
    const isMine = Boolean(obj.isMine);
    const rawPriv = obj.raw?.isPrivate ?? obj.raw?.IsPrivate ?? obj.isPrivate;
    const isPrivate = rawPriv === true || rawPriv === 'true';
    const rawSuper = obj.isSuper ?? obj.raw?.isSuper ?? obj.raw?.IsSuper;
    const isSuper = rawSuper === true || rawSuper === 'true';
    const rawMunicipality = obj.municipality || obj.raw?.municipalityName || obj.raw?.MunicipalityName || null;
    const municipality = typeof rawMunicipality === 'string' && rawMunicipality.trim() ? rawMunicipality.trim() : null;
    const rawCounty = obj.county || obj.raw?.countyName || obj.raw?.CountyName || null;
    const county = typeof rawCounty === 'string' && rawCounty.trim() ? rawCounty.trim() : null;
    return {
      lat,
      lon,
      acc: Number.isFinite(acc) && acc > 0 ? acc : null,
      polygon,
      isMine,
      isPrivate,
      isSuper,
      ...(municipality ? { municipality } : {}),
      ...(county ? { county } : {}),
    };
  }

  function findPrivateSiteGeoFromCache(placeName, placeId) {
    try {
      const list = loadCachedPrivateSitesList();
      const targetId = placeId != null && placeId !== '' ? String(placeId) : null;
      const targetName = (placeName || '').trim().toLowerCase();
      for (const site of list) {
        if (!site) continue;
        const siteIdStr = site.id != null && site.id !== '' ? String(site.id) : null;
        if (targetId && siteIdStr) {
          if (siteIdStr === targetId) {
            const g = parseGeoCandidate(site);
            if (g) return { ...g, isMine: true };
          }
          continue;
        }
        if (!targetId && targetName && typeof site.name === 'string' && site.name.trim().toLowerCase() === targetName) {
          const g = parseGeoCandidate(site);
          if (g) return { ...g, isMine: true };
        }
      }
    } catch {
      // Ignorer localStorage/JSON-feil
    }
    return null;
  }

  function getActiveSpeciesGroupId() {
    return String(
      document.getElementById('species-group-select')?.value ||
      (typeof callbacks?.getSpeciesGroup === 'function' ? callbacks.getSpeciesGroup() : '') ||
      appState.selectedSpeciesGroup ||
      '8'
    );
  }

  function getActiveSearchGroups() {
    if (typeof callbacks?.getSpeciesGroups === 'function') {
      const list = callbacks.getSpeciesGroups();
      if (Array.isArray(list) && list.length > 0) {
        return list.map((id) => String(id).trim()).filter(Boolean);
      }
    }
    return getActiveSearchGroupIds(getActiveSpeciesGroupId(), appState.enabledSpeciesGroups || null);
  }

  function isPrivateOnlySpeciesGroup() {
    // Både ålmenne (grøne) og eigne private (gule) lokalitetar skal alltid visast
    // dersom fugl ('8') er aktiv eller avhuka for fleirval i søk.
    return !getActiveSearchGroups().includes('8');
  }

  function resolveSelectedSiteGeo() {
    const placeName = ((dom.placeInput && dom.placeInput.value) || appState.currentPlaceName || '').trim();
    const placeId = appState.currentPlaceId ?? null;
    const targetId = placeId != null && placeId !== '' ? String(placeId) : null;
    const targetName = placeName.toLowerCase();
    const matchesTargetSite = (site) => {
      if (!site || typeof site !== 'object') return false;
      const siteIdStr = site.id != null && site.id !== '' ? String(site.id) : null;
      if (targetId && siteIdStr) return siteIdStr === targetId;
      if (targetId && !siteIdStr) return false;
      return Boolean(targetName && typeof site.name === 'string' && site.name.trim().toLowerCase() === targetName);
    };

    if (placeName) {
      const shapesMap = loadPrivateShapesCacheMap();

      // 1. Direkte lagrede koordinater på appState (så lenge de tilhører valgt lokalitet)
      const directRaw = appState.currentPlaceCoords;
      const directIdStr = directRaw && directRaw._placeId != null && directRaw._placeId !== '' ? String(directRaw._placeId) : null;
      const directMatchesPlace =
        !directRaw ||
        (targetId && directIdStr ? directIdStr === targetId : (!directRaw._placeName && !directIdStr) || (directRaw._placeName && directRaw._placeName === targetName));
      const directCandidate = directMatchesPlace && directRaw
        ? enrichSiteWithCachedShape({ ...directRaw, id: directRaw.id ?? placeId }, shapesMap)
        : null;
      const direct = directCandidate ? parseGeoCandidate(directCandidate) : null;
      if (direct) {
        if (!direct.isMine) {
          const privMatch = findPrivateSiteGeoFromCache(placeName, placeId);
          if (privMatch) {
            const enriched = {
              ...direct,
              isMine: true,
              isPrivate: Boolean(direct.isPrivate || privMatch.isPrivate),
              acc: direct.acc || privMatch.acc,
              polygon: direct.polygon || privMatch.polygon,
            };
            appState.currentPlaceCoords = { ...enriched, _placeName: targetName, _placeId: targetId };
            return { ...enriched, isSite: true, name: placeName };
          }
          const pools = [appState.currentAoSites, appState.lastBboxSites, appState.unfilteredAoSites];
          for (const pool of pools) {
            if (!Array.isArray(pool)) continue;
            for (const rawSite of pool) {
              if (!matchesTargetSite(rawSite)) continue;
              const g = parseGeoCandidate(enrichSiteWithCachedShape(rawSite, shapesMap));
              if (g && (g.isMine || g.isPrivate || g.isSuper)) {
                const merged = {
                  ...direct,
                  isMine: direct.isMine || g.isMine,
                  isPrivate: direct.isPrivate || g.isPrivate,
                  isSuper: direct.isSuper || g.isSuper,
                  acc: direct.acc || g.acc,
                  polygon: direct.polygon || g.polygon,
                };
                appState.currentPlaceCoords = { ...merged, _placeName: targetName, _placeId: targetId };
                return { ...merged, isSite: true, name: placeName };
              }
            }
          }
        }
        return { ...direct, isSite: true, name: placeName };
      }

      // 2. Oppslag i kjente AO-lokaliteter i minnet
      const pools = [appState.currentAoSites, appState.lastBboxSites, appState.unfilteredAoSites];
      for (const pool of pools) {
        if (!Array.isArray(pool)) continue;
        for (const rawSite of pool) {
          if (!matchesTargetSite(rawSite)) continue;
          const site = enrichSiteWithCachedShape(rawSite, shapesMap);
          const g = parseGeoCandidate(site);
          if (g) {
            appState.currentPlaceCoords = { ...g, _placeName: targetName, _placeId: targetId };
            return { ...g, isSite: true, name: placeName };
          }
        }
      }

      // 3. Felles lagra gjeldande lokalitet frå localStorage
      const rawSavedPlace = loadCurrentPlace();
      const savedPlace = rawSavedPlace && (!isPrivateOnlySpeciesGroup() || isPrivatePlace(rawSavedPlace))
        ? rawSavedPlace
        : null;
      if (
        savedPlace &&
        savedPlace.coords &&
        ((targetId && savedPlace.placeId != null && String(savedPlace.placeId) === targetId) ||
          savedPlace.placeName.trim().toLowerCase() === targetName)
      ) {
        const g = parseGeoCandidate(savedPlace.coords);
        if (g) {
          appState.currentPlaceCoords = g;
          return { ...g, isSite: true, name: placeName };
        }
      }

      // 4. Privat lokalitet i lokal cache
      const priv = findPrivateSiteGeoFromCache(placeName, placeId);
      if (priv) {
        appState.currentPlaceCoords = priv;
        return { ...priv, isSite: true, name: placeName };
      }

      // 5. Posisjon fra en observasjon registrert på samme lokalitet
      if (Array.isArray(appState.observations)) {
        for (let i = appState.observations.length - 1; i >= 0; i -= 1) {
          const obs = appState.observations[i];
          if (!obs || !obs.position) continue;
          const obsIdMatch = targetId && obs.placeId != null && String(obs.placeId) === targetId;
          const obsNameMatch = typeof obs.placeName === 'string' && obs.placeName.trim().toLowerCase() === targetName;
          if (obsIdMatch || obsNameMatch) {
            const g = parseGeoCandidate(obs.position);
            if (g) return { ...g, isSite: true, name: placeName };
          }
        }
      }
    }

    // Fallback når lokalitet mangler koordinater eller ikke er valgt ennå:
    // sentrer på brukerens posisjon (GPS -> sist kjente -> standard kartsenter)
    const gps = parseGeoCandidate(appState.currentPosition);
    if (gps) return { ...gps, isSite: false, isGps: true, name: placeName };
    const lastKnown = parseGeoCandidate(loadLastKnownPosition());
    if (lastKnown) return { ...lastKnown, isSite: false, isGps: true, name: placeName };
    return { ...FELT_DEFAULT_MAP_CENTER, acc: null, polygon: null, isSite: false, isGps: false, name: placeName };
  }

  let miniMapToastTimer = null;
  let miniMapLoadingCount = 0;

  function updateMiniMapSpinnerUi(active) {
    if (!miniMapSpinner) return;
    if (miniMapSpinnerText && !miniMapSpinnerText.textContent) {
      miniMapSpinnerText.textContent = t('felt.site.loading');
    }
    miniMapSpinner.hidden = !active;
    miniMapCard.classList.toggle('is-loading-sites', active);
  }

  function beginMiniMapSiteLoad() {
    miniMapLoadingCount += 1;
    updateMiniMapSpinnerUi(true);
  }

  function endMiniMapSiteLoad() {
    miniMapLoadingCount = Math.max(0, miniMapLoadingCount - 1);
    updateMiniMapSpinnerUi(miniMapLoadingCount > 0);
  }

  function setMiniMapSitesLoading(loading) {
    miniMapLoadingCount = loading ? Math.max(1, miniMapLoadingCount) : 0;
    updateMiniMapSpinnerUi(Boolean(loading));
  }

  function isMiniMapLoadingSites() {
    return miniMapLoadingCount > 0;
  }

  function showMiniMapToast(message, durationMs = 2000) {
    if (!miniMapToast) return;
    if (miniMapToastTimer) clearTimeout(miniMapToastTimer);
    miniMapToast.textContent = message;
    miniMapToast.hidden = false;
    miniMapToastTimer = setTimeout(() => {
      miniMapToast.hidden = true;
      miniMapToastTimer = null;
    }, durationMs);
  }

  function renderMiniMapUserMarker(L, userPos) {
    if (!miniMapUserLayer || !L) return;
    miniMapUserLayer.clearLayers();
    if (!userPos) return;
    const userPaneOpts = hasMiniMapPanes ? { pane: 'miniMapUserPane' } : {};
    const acc = parseFloat(userPos.acc ?? userPos.accuracy);
    if (Number.isFinite(acc) && acc > 5 && acc <= 500 && typeof L.circle === 'function') {
      L.circle([userPos.lat, userPos.lon], {
        radius: acc,
        color: '#2563eb',
        weight: 1.5,
        opacity: 0.45,
        fillColor: '#2563eb',
        fillOpacity: 0.14,
        interactive: false,
        ...userPaneOpts,
      }).addTo(miniMapUserLayer);
    }
    L.circleMarker([userPos.lat, userPos.lon], {
      radius: 6,
      color: '#ffffff',
      weight: 2,
      fillColor: '#2563eb',
      fillOpacity: 1,
      interactive: false,
      ...userPaneOpts,
    }).addTo(miniMapUserLayer);
  }

  function recordMiniMapView(lat, lon, zoom = null) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const validZoom = Number.isFinite(zoom) ? zoom : null;
    appState.miniMapView = validZoom !== null ? { lat, lon, zoom: validZoom } : { lat, lon };
    miniMapCard.dataset.centerLat = lat.toFixed(5);
    miniMapCard.dataset.centerLon = lon.toFixed(5);
    if (validZoom !== null) {
      miniMapCard.dataset.zoom = String(validZoom);
    }
    return appState.miniMapView;
  }

  function syncMiniMapViewToState() {
    if (miniMap && typeof miniMap.getCenter === 'function') {
      const c = miniMap.getCenter();
      if (c && Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
        const z = typeof miniMap.getZoom === 'function' ? miniMap.getZoom() : null;
        return recordMiniMapView(c.lat, c.lng, z);
      }
    }
    const lat = parseFloat(miniMapCard?.dataset?.centerLat);
    const lon = parseFloat(miniMapCard?.dataset?.centerLon);
    const zoom = parseFloat(miniMapCard?.dataset?.zoom);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      return recordMiniMapView(lat, lon, Number.isFinite(zoom) ? zoom : null);
    }
    return appState.miniMapView || null;
  }

  function getSiteTargetZoom(geo) {
    if (!geo || !geo.isSite) return geo?.isGps ? 15 : 13;
    return geo.acc >= 500 ? 13 : geo.acc >= 200 ? 14 : 15;
  }

  const MINI_MAP_FLY_MAX_DISTANCE_M = 5000;

  function moveMiniMapTo(lat, lon, zoom, { animate = true, duration = 0.6 } = {}) {
    recordMiniMapView(lat, lon, zoom);
    if (!miniMap) return;
    if (animate) {
      const currentCenter = typeof miniMap.getCenter === 'function' ? miniMap.getCenter() : null;
      const currentZoom = typeof miniMap.getZoom === 'function' ? miniMap.getZoom() : null;
      const distM = currentCenter && Number.isFinite(currentCenter.lat) && Number.isFinite(currentCenter.lng)
        ? haversineMeters(currentCenter.lat, currentCenter.lng, lat, lon)
        : null;
      // Lang flytting (> 5 km): hopp direkte i staden for kraftig ut-/innzooming
      if (distM != null && distM > MINI_MAP_FLY_MAX_DISTANCE_M && typeof miniMap.setView === 'function') {
        miniMap.setView([lat, lon], zoom, { animate: false });
        return;
      }
      // Same zoomnivå på kort avstand: mjuk sidepanorering utan zoom-hopp
      if (currentZoom === zoom && distM != null && distM <= 1500 && typeof miniMap.panTo === 'function') {
        miniMap.panTo([lat, lon], { animate: true, duration });
        return;
      }
      if (typeof miniMap.flyTo === 'function') {
        miniMap.flyTo([lat, lon], zoom, { duration });
        return;
      }
    }
    if (typeof miniMap.setView === 'function') {
      miniMap.setView([lat, lon], zoom, { animate });
    }
  }

  function moveMiniMapToBounds(bounds, { padding = [22, 22], maxZoom = 16, animate = true, duration = 0.6 } = {}) {
    if (!miniMap || !bounds) return;
    if (animate && typeof miniMap.flyToBounds === 'function') {
      miniMap.flyToBounds(bounds, { padding, maxZoom, duration });
    } else if (animate && typeof miniMap.flyTo === 'function' && typeof bounds.getCenter === 'function') {
      const c = bounds.getCenter();
      const z = typeof miniMap.getBoundsZoom === 'function'
        ? Math.min(maxZoom, miniMap.getBoundsZoom(bounds, false, [padding[0] * 2, padding[1] * 2]))
        : 15;
      miniMap.flyTo([c.lat, c.lng], z, { duration });
    } else if (typeof miniMap.fitBounds === 'function') {
      miniMap.fitBounds(bounds, { padding, maxZoom, animate });
    }
  }

  function isMiniMapCenteredNear(lat, lon) {
    if (!miniMap || typeof miniMap.getCenter !== 'function') return false;
    const c = miniMap.getCenter();
    if (!c || !Number.isFinite(c.lat) || !Number.isFinite(c.lng)) return false;
    return Math.abs(c.lat - lat) < 0.00045 && Math.abs(c.lng - lon) < 0.0009;
  }

  function getApiFn(name) {
    try {
      return typeof apiModule[name] === 'function' ? apiModule[name] : null;
    } catch {
      return null;
    }
  }

  function loadCachedPrivateSitesList() {
    try {
      let list = [];
      const getCachedFn = getApiFn('getCachedPrivateSites');
      if (getCachedFn) {
        const fromApi = getCachedFn();
        if (Array.isArray(fromApi) && fromApi.length > 0) {
          list = fromApi;
        }
      }
      // Offline-fallback (eller når getCachedPrivateSites ikkje er lasta): les ao_private_sites direkte
      if (!list.length) {
        const hasLoginFn = getApiFn('hasActiveAoLogin');
        const isLoggedIn = hasLoginFn ? hasLoginFn() : true;
        if (isLoggedIn) {
          const raw = localStorage.getItem('ao_private_sites');
          if (raw) {
            const parsed = JSON.parse(raw);
            const parsedList = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.sites) ? parsed.sites : []);
            const offline = typeof isOfflineMode === 'function' && isOfflineMode();
            const hasFreshTs = !parsed?.ts || (Date.now() - parsed.ts <= 24 * 60 * 60 * 1000);
            if (offline || hasFreshTs) {
              list = parsedList;
            }
          }
        }
      }
      const shapesMap = loadPrivateShapesCacheMap();
      return list
        .filter((s) => s && typeof s === 'object')
        .map((s) => enrichSiteWithCachedShape({ ...s, isMine: true, isPrivate: s.isPrivate !== false }, shapesMap));
    } catch {
      return [];
    }
  }

  function shouldShowOthersPrivateOnMiniMap() {
    try {
      return localStorage.getItem('showPrivateSitesOnMap') === '1';
    } catch {
      return false;
    }
  }

  function collectAllKnownMiniMapSites() {
    const privateOnly = isPrivateOnlySpeciesGroup();
    const showOthersPrivate = !privateOnly && shouldShowOthersPrivateOnMiniMap();
    const shapesMap = loadPrivateShapesCacheMap();
    const pools = privateOnly
      ? [appState.currentAoSites, loadCachedPrivateSitesList()]
      : [
          appState.currentAoSites,
          appState.lastBboxSites,
          appState.unfilteredAoSites,
          loadCachedPrivateSitesList(),
          cachedOfflineSites,
        ];
    const dedup = new Map();

    for (const pool of pools) {
      if (!Array.isArray(pool)) continue;
      for (const rawSite of pool) {
        if (!rawSite || typeof rawSite !== 'object') continue;
        const site = enrichSiteWithCachedShape(rawSite, shapesMap);
        const geo = parseGeoCandidate(site);
        if (!geo) continue;
        if (privateOnly && !geo.isMine) continue;
        if (geo.isPrivate && !geo.isMine && !showOthersPrivate) continue;
        const name = typeof site.name === 'string' ? site.name.trim() : '';
        if (!name) continue;
        const key =
          site.id != null && site.id !== ''
            ? `id:${String(site.id)}`
            : `name:${name.toLowerCase()}|${geo.lat.toFixed(4)}|${geo.lon.toFixed(4)}`;
        const existing = dedup.get(key);
        if (!existing) {
          dedup.set(key, { site, geo, name });
        } else {
          // Foretrekk variant med polygon, radius eller egne private metadata
          const hasBetterPoly = Boolean(geo.polygon && !existing.geo.polygon);
          const hasBetterAcc = Boolean(geo.acc && !existing.geo.acc);
          const hasMine = Boolean(geo.isMine && !existing.geo.isMine);
          if (hasBetterPoly || hasBetterAcc || hasMine) {
            dedup.set(key, {
              site: { ...existing.site, ...site, isMine: existing.geo.isMine || geo.isMine },
              geo: {
                ...existing.geo,
                ...geo,
                acc: geo.acc || existing.geo.acc,
                polygon: geo.polygon || existing.geo.polygon,
                isMine: existing.geo.isMine || geo.isMine,
                isPrivate: existing.geo.isPrivate || geo.isPrivate,
              },
              name,
            });
          }
        }
      }
    }

    return Array.from(dedup.values());
  }

  function isSiteCurrentlySelected(entry) {
    const placeName = ((dom.placeInput && dom.placeInput.value) || appState.currentPlaceName || '').trim().toLowerCase();
    const placeId = appState.currentPlaceId != null && appState.currentPlaceId !== '' ? String(appState.currentPlaceId) : null;
    const entryId = entry?.site?.id != null && entry.site.id !== '' ? String(entry.site.id) : null;
    if (placeId && entryId) return entryId === placeId;
    if (placeId && !entryId) return false;
    if (placeName && entry.name.toLowerCase() === placeName) return true;
    return false;
  }

  function selectSiteFromMiniMap(entry) {
    if (!entry || !entry.name) return;
    const siteId = entry.site.id ?? null;
    const isMine = Boolean(entry.geo.isMine);
    if (callbacks && typeof callbacks.selectLocation === 'function') {
      callbacks.selectLocation(entry.name, siteId, isMine, entry.site);
    } else {
      appState.currentPlaceName = entry.name;
      appState.currentPlaceId = siteId;
      appState.currentPlaceCoords = {
        ...entry.geo,
        _placeName: entry.name.toLowerCase(),
        _placeId: siteId != null ? String(siteId) : null,
      };
      if (dom.placeInput) {
        dom.placeInput.value = entry.name;
      }
      document.dispatchEvent(new CustomEvent('lokalitet:valgt'));
    }
    showMiniMapToast(entry.name);
  }

  // Sørg for at polygonringen går moturs (CCW) på skjermen (positivt forteikna
  // areal i (lon, lat)-planet), slik at CSS-animasjonen stroke-dashoffset: 0 → +16px
  // alltid flyttar den stipla linja medurs — likt som L.circle-radiussirklar.
  function ensureCounterClockwiseRing(latlngs) {
    if (!Array.isArray(latlngs) || latlngs.length < 3) return latlngs;
    const lat0 = latlngs[0][0];
    const lon0 = latlngs[0][1];
    let area2 = 0;
    for (let i = 0; i < latlngs.length; i += 1) {
      const a = latlngs[i];
      const b = latlngs[(i + 1) % latlngs.length];
      const ax = a[1] - lon0;
      const ay = a[0] - lat0;
      const bx = b[1] - lon0;
      const by = b[0] - lat0;
      area2 += ax * by - bx * ay;
    }
    return area2 < 0 ? latlngs.slice().reverse() : latlngs;
  }

  function polygonAreaApprox(coords) {
    if (!Array.isArray(coords) || coords.length < 3) return 0;
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;
    for (const pt of coords) {
      const lat = Array.isArray(pt) ? parseFloat(pt[1]) : NaN;
      const lon = Array.isArray(pt) ? parseFloat(pt[0]) : NaN;
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
    }
    if (!Number.isFinite(minLat) || !Number.isFinite(minLon)) return 0;
    return Math.max(0, maxLat - minLat) * Math.max(0, maxLon - minLon);
  }

  function haversineMeters(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  const MINI_CLUSTER_MIN_SITES = 3;

  function clusterMiniMapEntries(entries) {
    if (!miniMap || typeof miniMap.getZoom !== 'function') {
      return { clusters: [], singles: entries };
    }
    const zoom = miniMap.getZoom();
    if (!Number.isFinite(zoom) || zoom >= 16) {
      return { clusters: [], singles: entries };
    }
    const centerLat = typeof miniMap.getCenter === 'function' ? miniMap.getCenter().lat : (entries[0]?.geo.lat || 60);
    const metersPerPixel = (156543.03 * Math.cos((centerLat * Math.PI) / 180)) / Math.pow(2, zoom);
    // Høg terskel for klynging: smalare radius (24 px) og minst 3 lokalitetar
    // slik at einskildstadar og par held seg trykkbare ved vanleg feltzoom.
    const clusterRadiusMeters = Math.max(25, 24 * metersPerPixel);
    const clusters = [];
    for (const entry of entries) {
      let target = null;
      let bestDist = Infinity;
      for (const c of clusters) {
        const d = haversineMeters(c.lat, c.lon, entry.geo.lat, entry.geo.lon);
        if (d <= clusterRadiusMeters && d < bestDist) {
          bestDist = d;
          target = c;
        }
      }
      if (target) {
        const n = target.members.length;
        target.lat = (target.lat * n + entry.geo.lat) / (n + 1);
        target.lon = (target.lon * n + entry.geo.lon) / (n + 1);
        target.members.push(entry);
      } else {
        clusters.push({ lat: entry.geo.lat, lon: entry.geo.lon, members: [entry] });
      }
    }
    return {
      clusters: clusters.filter((c) => c.members.length >= MINI_CLUSTER_MIN_SITES),
      singles: clusters.filter((c) => c.members.length < MINI_CLUSTER_MIN_SITES).flatMap((c) => c.members),
    };
  }

  function renderMiniMapAllSites(L, focusGeo = null) {
    if (!miniMapAllSitesLayer || !L) return;
    miniMapAllSitesLayer.clearLayers();
    let allEntries = collectAllKnownMiniMapSites().filter((entry) => !isSiteCurrentlySelected(entry));
    if (allEntries.length > 80 && miniMap && typeof miniMap.getBounds === 'function') {
      const b = miniMap.getBounds();
      if (b && typeof b.getNorth === 'function') {
        const north = b.getNorth();
        const south = b.getSouth();
        const east = b.getEast();
        const west = b.getWest();
        if ([north, south, east, west].every(Number.isFinite)) {
          const latPad = Math.max(0.04, (north - south) * 0.8);
          const lonPad = Math.max(0.06, (east - west) * 0.8);
          const minLat = south - latPad;
          const maxLat = north + latPad;
          const minLon = west - lonPad;
          const maxLon = east + lonPad;
          const fLat = focusGeo && Number.isFinite(focusGeo.lat) ? focusGeo.lat : null;
          const fLon = focusGeo && Number.isFinite(focusGeo.lon) ? focusGeo.lon : null;
          allEntries = allEntries.filter(({ geo }) => {
            if (geo.lat >= minLat && geo.lat <= maxLat && geo.lon >= minLon && geo.lon <= maxLon) return true;
            if (fLat != null && fLon != null && Math.abs(geo.lat - fLat) <= 0.08 && Math.abs(geo.lon - fLon) <= 0.14) return true;
            return false;
          });
        }
      }
    }
    const canRenderClusters = typeof L.marker === 'function' && typeof L.divIcon === 'function';
    const { clusters, singles } = canRenderClusters
      ? clusterMiniMapEntries(allEntries)
      : { clusters: [], singles: allEntries };
    const entries = singles;
    const radiusPaneOpts = hasMiniMapPanes ? { pane: 'miniMapRadiusPane' } : {};
    const polygonPaneOpts = hasMiniMapPanes ? { pane: 'miniMapPolygonPane' } : {};
    const pointPaneOpts = hasMiniMapPanes ? { pane: 'miniMapPointPane' } : {};

    const bindSiteInteraction = (layer, entry) => {
      if (!layer) return;
      if (typeof layer.addTo === 'function') {
        layer.addTo(miniMapAllSitesLayer);
      }
      if (typeof layer.bindTooltip === 'function') {
        layer.bindTooltip(entry.name, { direction: 'top', offset: [0, -6] });
      }
      if (typeof layer.on === 'function') {
        layer.on('click', (ev) => {
          if (ev && L.DomEvent && typeof L.DomEvent.stopPropagation === 'function') {
            L.DomEvent.stopPropagation(ev);
          }
          selectSiteFromMiniMap(entry);
        });
      }
    };

    // 0. Tegn klyngebobler for tettliggende lokaliteter (zoom < 16)
    for (const cluster of clusters) {
      const count = cluster.members.length;
      const sizeClass = count >= 100 ? 'is-large' : count >= 10 ? 'is-medium' : 'is-small';
      const marker = L.marker([cluster.lat, cluster.lon], {
        icon: L.divIcon({
          className: `felt-mini-cluster-icon ${sizeClass}`,
          html: `<div class="felt-mini-cluster ${sizeClass}"><span>${count}</span></div>`,
          iconSize: [40, 40],
          iconAnchor: [20, 20],
        }),
        ...pointPaneOpts,
      });
      if (typeof marker.addTo === 'function') marker.addTo(miniMapAllSitesLayer);
      if (typeof marker.on === 'function') {
        marker.on('click', (ev) => {
          if (ev && L.DomEvent && typeof L.DomEvent.stopPropagation === 'function') {
            L.DomEvent.stopPropagation(ev);
          }
          if (!miniMap) return;
          const lats = cluster.members.map((m) => m.geo.lat);
          const lons = cluster.members.map((m) => m.geo.lon);
          const minLat = Math.min(...lats);
          const maxLat = Math.max(...lats);
          const minLon = Math.min(...lons);
          const maxLon = Math.max(...lons);
          const spanM = haversineMeters(minLat, minLon, maxLat, maxLon);
          const curZoom = typeof miniMap.getZoom === 'function' ? miniMap.getZoom() : 13;
          if (spanM >= 5 && (typeof miniMap.flyToBounds === 'function' || typeof miniMap.fitBounds === 'function')) {
            moveMiniMapToBounds([[minLat, minLon], [maxLat, maxLon]], { padding: [26, 26], maxZoom: 16, animate: true, duration: 0.6 });
          } else {
            moveMiniMapTo(cluster.lat, cluster.lon, Math.min(16, (Number.isFinite(curZoom) ? curZoom : 13) + 2), { animate: true });
          }
        });
      }
    }

    // 1. Tegn radius-sirkler nederst (størst radius først så mindre inni kan trykkes)
    if (typeof L.circle === 'function') {
      const radiusEntries = entries
        .filter(({ geo }) => !(geo.polygon && geo.polygon.length >= 3) && geo.acc > 0)
        .sort((a, b) => (b.geo.acc || 0) - (a.geo.acc || 0));
      for (const entry of radiusEntries) {
        const { geo } = entry;
        const color = resolveSiteColor(geo);
        const strokeColor = resolveSiteStrokeColor(geo);
        const radiusCircle = L.circle([geo.lat, geo.lon], {
          radius: geo.acc,
          color: strokeColor,
          weight: 2,
          opacity: 0.85,
          dashArray: '5 5',
          fillColor: color,
          fillOpacity: 0,
          interactive: true,
          className: 'felt-mini-map-site-radius',
          ...radiusPaneOpts,
        });
        bindSiteInteraction(radiusCircle, entry);
      }
    }

    // 2. Tegn polygoner i midten over radius-sirkler (størst først så mindre inni kan trykkes)
    if (typeof L.polygon === 'function') {
      const polyEntries = entries
        .filter(({ geo }) => geo.polygon && geo.polygon.length >= 3)
        .sort((a, b) => polygonAreaApprox(b.geo.polygon) - polygonAreaApprox(a.geo.polygon));
      for (const entry of polyEntries) {
        const { geo } = entry;
        const latlngs = geo.polygon
          .map((c) => [parseFloat(c[1]), parseFloat(c[0])])
          .filter((pt) => Number.isFinite(pt[0]) && Number.isFinite(pt[1]));
        if (latlngs.length < 3) continue;
        const color = resolveSiteColor(geo);
        const strokeColor = resolveSiteStrokeColor(geo);
        const poly = L.polygon(latlngs, {
          color: strokeColor,
          weight: 1.5,
          opacity: 0.9,
          fillColor: color,
          fillOpacity: isYellowSite(geo) ? 0.36 : 0.16,
          interactive: true,
          className: 'felt-mini-map-site-poly',
          ...polygonPaneOpts,
        });
        bindSiteInteraction(poly, entry);
      }
    }

    // 3. Tegn punktmarkører øverst for lokaliteter uten polygon
    if (typeof L.circleMarker === 'function') {
      for (const entry of entries) {
        const { geo } = entry;
        if (geo.polygon && geo.polygon.length >= 3) continue;
        const color = resolveSiteColor(geo);
        const dot = L.circleMarker([geo.lat, geo.lon], {
          radius: 6,
          color: '#ffffff',
          weight: 1.5,
          fillColor: color,
          fillOpacity: 0.88,
          interactive: true,
          className: 'felt-mini-map-site-dot',
          ...pointPaneOpts,
        });
        bindSiteInteraction(dot, entry);
      }
    }
  }

  function applyMiniMapView(L, geo, { forceCenter = false, animate = false, preserveView = false } = {}) {
    if (!miniMap || !L || !geo) return;
    const accent = resolveSiteColor(geo);
    const selectedPaneOpts = hasMiniMapPanes ? { pane: 'miniMapSelectedPane' } : {};
    const key = [
      geo.isSite ? '1' : '0',
      geo.name || '',
      geo.lat.toFixed(5),
      geo.lon.toFixed(5),
      geo.acc || 0,
      geo.polygon ? geo.polygon.length : 0,
      accent,
    ].join('|');

    // Tegn alle øvrige lokaliteter; lagrekkefølge holdes også via dedikerte panes (radius < polygon < punkt)
    renderMiniMapAllSites(L, geo);

    if (miniMapSiteLayer) {
      miniMapSiteLayer.clearLayers();
    }

    let boundsToFit = null;

    if (geo.isSite && miniMapSiteLayer) {
      const strokeColor = resolveSiteStrokeColor(geo);
      const yellow = isYellowSite(geo);
      const addPulseMarker = () => {
        if (typeof L.marker !== 'function' || typeof L.divIcon !== 'function') return;
        const size = 64;
        L.marker([geo.lat, geo.lon], {
          icon: L.divIcon({
            className: 'felt-site-pulse-icon',
            html: `<span class="felt-site-pulse-ring${yellow ? ' is-yellow' : ''}" style="--felt-site-color:${accent};--felt-site-stroke:${strokeColor}"></span>`,
            iconSize: [size, size],
            iconAnchor: [size / 2, size / 2],
          }),
          interactive: false,
          keyboard: false,
          ...selectedPaneOpts,
        }).addTo(miniMapSiteLayer);
      };

      const latlngs =
        geo.polygon && geo.polygon.length >= 3
          ? geo.polygon
              .map((c) => [parseFloat(c[1]), parseFloat(c[0])])
              .filter((pt) => Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
          : [];

      if (latlngs.length >= 3 && typeof L.polygon === 'function') {
        // Hele polygonlokaliteten pulserer øvst over andre lokalitetar (ytre glød + pustende fyll/kant), uten senterprikk
        const halo = L.polygon(latlngs, {
          color: yellow ? '#ca8a04' : accent,
          weight: 9,
          opacity: yellow ? 0.36 : 0.24,
          fill: false,
          interactive: false,
          className: 'felt-site-polygon-halo',
          ...selectedPaneOpts,
        });
        if (halo && typeof halo.addTo === 'function') {
          halo.addTo(miniMapSiteLayer);
        }

        const poly = L.polygon(latlngs, {
          color: strokeColor,
          weight: 3,
          opacity: 0.9,
          fillColor: accent,
          fillOpacity: yellow ? 0.24 : 0.16,
          interactive: false,
          className: 'felt-site-polygon-pulse',
          ...selectedPaneOpts,
        });
        const addedPoly = poly && typeof poly.addTo === 'function' ? (poly.addTo(miniMapSiteLayer) || poly) : poly;
        if (addedPoly && typeof addedPoly.getBounds === 'function') {
          boundsToFit = addedPoly.getBounds();
        }

        // Stipla høgkontrast-linje som alltid rører seg medurs langs yttergrensa
        const march = L.polygon(ensureCounterClockwiseRing(latlngs), {
          color: '#ffffff',
          weight: 2,
          opacity: 0.95,
          dashArray: '8 8',
          lineCap: 'butt',
          lineJoin: 'round',
          fill: false,
          interactive: false,
          className: 'felt-site-polygon-march',
          ...selectedPaneOpts,
        });
        if (march && typeof march.addTo === 'function') {
          march.addTo(miniMapSiteLayer);
        }
      } else {
        if (geo.acc && geo.acc > 0 && typeof L.circle === 'function') {
          // Ytre diffus glød rundt radiussirkelen
          const radiusHalo = L.circle([geo.lat, geo.lon], {
            radius: geo.acc,
            color: yellow ? '#ca8a04' : accent,
            weight: yellow ? 9 : 8,
            opacity: yellow ? 0.3 : 0.2,
            fill: false,
            interactive: false,
            className: 'felt-site-radius-halo',
            ...selectedPaneOpts,
          });
          if (radiusHalo && typeof radiusHalo.addTo === 'function') {
            radiusHalo.addTo(miniMapSiteLayer);
          }

          L.circle([geo.lat, geo.lon], {
            radius: geo.acc,
            color: strokeColor,
            weight: 3,
            opacity: 0.9,
            fillColor: accent,
            fillOpacity: 0,
            interactive: false,
            className: 'felt-site-shape-pulse',
            ...selectedPaneOpts,
          }).addTo(miniMapSiteLayer);

          // Stipla høgkontrast-linje som rører seg langs periferien til radiussirkelen
          const radiusMarch = L.circle([geo.lat, geo.lon], {
            radius: geo.acc,
            color: '#ffffff',
            weight: 2,
            opacity: 0.95,
            dashArray: '8 8',
            lineCap: 'butt',
            lineJoin: 'round',
            fill: false,
            interactive: false,
            className: 'felt-site-radius-march',
            ...selectedPaneOpts,
          });
          if (radiusMarch && typeof radiusMarch.addTo === 'function') {
            radiusMarch.addTo(miniMapSiteLayer);
          }
        }
        addPulseMarker();
        L.circleMarker([geo.lat, geo.lon], {
          radius: 7.5,
          stroke: false,
          fillColor: accent,
          fillOpacity: 1,
          interactive: false,
          className: 'felt-site-dot-pulse',
          ...selectedPaneOpts,
        }).addTo(miniMapSiteLayer);
      }
    }

    // Vis brukerens egen GPS-posisjon som en diskret blå prikk når tilgjengelig
    const userPos = appState.currentPosition && !appState.currentPosition.isFallback
      ? parseGeoCandidate(appState.currentPosition)
      : null;
    renderMiniMapUserMarker(L, userPos);

    if (preserveView) {
      miniMapLastKey = key;
    } else if (forceCenter || (!miniMapHasCustomView && key !== miniMapLastKey)) {
      miniMapLastKey = key;
      miniMapRecenterBtn?.classList.remove('is-active');
      if (boundsToFit && (typeof miniMap.flyToBounds === 'function' || typeof miniMap.fitBounds === 'function')) {
        recordMiniMapView(geo.lat, geo.lon, getSiteTargetZoom(geo));
        moveMiniMapToBounds(boundsToFit, { padding: [22, 22], maxZoom: 16, animate, duration: 0.6 });
        if (!animate) syncMiniMapViewToState();
      } else {
        moveMiniMapTo(geo.lat, geo.lon, getSiteTargetZoom(geo), { animate });
      }
    } else if (miniMapHasCustomView) {
      miniMapLastKey = key;
    }
  }

  function loadOfflineSitesForMiniMap() {
    // Ikke-fugl-grupper (f.eks. pattedyr) bruker kun egne private lokaliteter
    if (isPrivateOnlySpeciesGroup()) return;
    if (typeof getAllOfflineLocations !== 'function') return;
    getAllOfflineLocations()
      .then((sites) => {
        if (!Array.isArray(sites) || sites.length === 0) return;
        cachedOfflineSites = sites;
        if (miniMap && window.L) {
          applyMiniMapView(window.L, resolveSelectedSiteGeo(), { forceCenter: false });
        }
      })
      .catch(() => {});
  }

  let miniMapStartupSitesRequested = false;
  let lastMiniMapFetchedCenter = null;
  let miniMapFetchSeq = 0;
  let miniMapMoveEndTimer = null;

  function mergeMiniMapSites(existingList, incomingList) {
    const out = [];
    const seen = new Set();
    const keyFor = (s) => {
      if (!s || typeof s !== 'object') return null;
      if (s.id != null && s.id !== '') return `id:${String(s.id)}`;
      const name = typeof s.name === 'string' ? s.name.trim().toLowerCase() : '';
      return name ? `name:${name}` : null;
    };
    for (const list of [incomingList, existingList]) {
      if (!Array.isArray(list)) continue;
      for (const s of list) {
        const k = keyFor(s);
        if (!k || seen.has(k)) continue;
        seen.add(k);
        out.push(s);
      }
    }
    return out;
  }

  const miniMapShapeFetchedIds = new Set();

  async function fetchMissingPrivateShapesForMiniMap() {
    if (typeof isOfflineMode === 'function' && isOfflineMode()) return;
    if (!miniMap || typeof miniMap.getBounds !== 'function' || typeof fetch !== 'function') return;
    const zoom = typeof miniMap.getZoom === 'function' ? miniMap.getZoom() : 15;
    if (Number.isFinite(zoom) && zoom < 12) return;
    const bounds = miniMap.getBounds();
    if (!bounds || typeof bounds.getNorth !== 'function') return;
    const north = bounds.getNorth();
    const south = bounds.getSouth();
    const east = bounds.getEast();
    const west = bounds.getWest();
    if (![north, south, east, west].every(Number.isFinite)) return;
    if (north - south > 0.5 || east - west > 1.0) return;

    const entries = collectAllKnownMiniMapSites();
    const missingIds = entries
      .filter(({ site, geo }) => (geo.isPrivate || geo.isMine) && !(geo.polygon && geo.polygon.length >= 3))
      .filter(({ geo }) => geo.lat >= south && geo.lat <= north && geo.lon >= west && geo.lon <= east)
      .map(({ site }) => (site.id != null ? String(site.id) : ''))
      .filter((sid) => /^\d+$/.test(sid) && !miniMapShapeFetchedIds.has(sid))
      .slice(0, 200);

    if (!missingIds.length) return;
    missingIds.forEach((sid) => miniMapShapeFetchedIds.add(sid));

    try {
      const qs = new URLSearchParams({
        north: north.toFixed(5),
        south: south.toFixed(5),
        east: east.toFixed(5),
        west: west.toFixed(5),
        ids: missingIds.join(','),
      });
      const resp = await fetch(`/api/private-site-shapes?${qs.toString()}`);
      if (!resp.ok) {
        missingIds.forEach((sid) => miniMapShapeFetchedIds.delete(sid));
        return;
      }
      const data = await resp.json();
      const shapes = (data && data.shapes) || {};
      const toSave = {};
      for (const sid of missingIds) {
        toSave[sid] = shapes[sid] || { polygon: null, radius: null };
      }
      savePrivateShapesCacheEntries(toSave);
      if (miniMap && window.L) {
        applyMiniMapView(window.L, resolveSelectedSiteGeo(), { forceCenter: false });
      }
    } catch {
      missingIds.forEach((sid) => miniMapShapeFetchedIds.delete(sid));
    }
  }

  function applyMiniMapFetchedSites(sites, { merge = true } = {}) {
    if (!Array.isArray(sites) || sites.length === 0) return;
    if (merge) {
      appState.unfilteredAoSites = mergeMiniMapSites(appState.unfilteredAoSites, sites);
      appState.lastBboxSites = mergeMiniMapSites(appState.lastBboxSites, sites);
      appState.currentAoSites = mergeMiniMapSites(appState.currentAoSites, sites);
    } else {
      const hasSites = (appState.currentAoSites && appState.currentAoSites.length > 0)
        || (appState.lastBboxSites && appState.lastBboxSites.length > 0);
      if (!hasSites) {
        appState.unfilteredAoSites = sites;
        appState.lastBboxSites = sites;
        appState.currentAoSites = sites;
      }
    }
    if (miniMap && window.L) {
      applyMiniMapView(window.L, resolveSelectedSiteGeo(), { forceCenter: false });
    }
    fetchMissingPrivateShapesForMiniMap();
    document.dispatchEvent(new CustomEvent('lokalitet:posisjon-oppdatert'));
  }

  function validerOgNullstillSlettaValtLokalitet(gyldigeIder, deletedIds = null) {
    try {
      if (!localStorage.getItem('ao_private_sites')) return false;
    } catch {
      return false;
    }
    const rawId = appState.currentPlaceId;
    if (rawId == null || rawId === '') return false;
    const numId = Number(rawId);
    if (!Number.isFinite(numId) || numId <= 0) return false;

    const idStr = String(rawId);
    const validSet = gyldigeIder instanceof Set
      ? gyldigeIder
      : new Set(Array.from(gyldigeIder || []).map((id) => String(id)));
    if (validSet.has(idStr)) return false;

    const deletedSet = deletedIds ? new Set(Array.from(deletedIds).map((id) => String(id))) : null;
    const coords = appState.currentPlaceCoords;
    const erPrivat = Boolean(
      (coords && (coords.isPrivate === true || (coords.isMine === true && coords.isPrivate !== false)))
      || (deletedSet && deletedSet.has(idStr))
    );
    if (!erPrivat) return false;

    appState.currentPlaceName = '';
    appState.currentPlaceId = null;
    appState.currentPlaceCoords = null;
    clearCurrentPlace();
    if (dom.placeInput) {
      dom.placeInput.value = '';
    }
    if (dom.aoSitesEl) {
      dom.aoSitesEl.textContent = '';
    }
    miniMapLastKey = null;
    if (miniMapSiteLayer && typeof miniMapSiteLayer.clearLayers === 'function') {
      miniMapSiteLayer.clearLayers();
    }
    if (callbacks && typeof callbacks.saveState === 'function') {
      callbacks.saveState();
    }
    document.dispatchEvent(new CustomEvent('lokalitet:valgt'));
    return true;
  }

  function ryddSlettaPrivateFraMiniKart(gyldigeIder, deletedIds = null) {
    const validSet = gyldigeIder instanceof Set
      ? gyldigeIder
      : new Set(Array.from(gyldigeIder || []).map((id) => String(id)));
    const erSlettaPrivat = (s) => {
      if (!s || typeof s !== 'object') return false;
      const geo = parseGeoCandidate(s);
      const erEgenPrivat = Boolean((geo && geo.isMine) || s.fraAo3);
      if (!erEgenPrivat) return false;
      const numId = Number(s.id);
      if (!Number.isFinite(numId) || numId <= 0) return false;
      return !validSet.has(String(s.id));
    };
    if (Array.isArray(cachedOfflineSites)) {
      cachedOfflineSites = cachedOfflineSites.filter((s) => !erSlettaPrivat(s));
    }
    if (Array.isArray(appState.currentAoSites)) {
      appState.currentAoSites = appState.currentAoSites.filter((s) => !erSlettaPrivat(s));
    }
    if (Array.isArray(appState.lastBboxSites)) {
      appState.lastBboxSites = appState.lastBboxSites.filter((s) => !erSlettaPrivat(s));
    }
    if (Array.isArray(appState.unfilteredAoSites)) {
      appState.unfilteredAoSites = appState.unfilteredAoSites.filter((s) => !erSlettaPrivat(s));
    }
    return validerOgNullstillSlettaValtLokalitet(validSet, deletedIds);
  }

  function refreshPrivateSitesForMiniMap({ forceSync = false } = {}) {
    if (typeof isOfflineMode === 'function' && isOfflineMode()) {
      if (miniMap && window.L) {
        applyMiniMapView(window.L, resolveSelectedSiteGeo(), { forceCenter: false });
      }
      return Promise.resolve([]);
    }
    const hasLoginFn = getApiFn('hasActiveAoLogin');
    if (hasLoginFn && !hasLoginFn()) {
      return Promise.resolve([]);
    }
    const syncFn = forceSync
      ? (getApiFn('fetchAndCachePrivateSites') || getApiFn('ensureAoPrivateSites'))
      : getApiFn('ensureAoPrivateSites');
    if (!syncFn) {
      fetchMissingPrivateShapesForMiniMap();
      return Promise.resolve([]);
    }
    const sigOf = (list) => list.map((s) => `${s.id ?? s.name}:${s.lat}:${s.lon}`).join('|');
    const beforeSig = sigOf(loadCachedPrivateSitesList());
    return Promise.resolve(syncFn())
      .then((ok) => {
        const afterList = loadCachedPrivateSitesList();
        let valNullstilt = false;
        if (ok === true && localStorage.getItem('ao_private_sites')) {
          valNullstilt = ryddSlettaPrivateFraMiniKart(afterList.map((s) => String(s.id)));
        }
        const afterSig = sigOf(afterList);
        if (valNullstilt || afterSig !== beforeSig || (ok && isPrivateOnlySpeciesGroup() && afterList.length > 0)) {
          if (miniMapAllSitesLayer && typeof miniMapAllSitesLayer.clearLayers === 'function') {
            miniMapAllSitesLayer.clearLayers();
          }
          if (miniMap && window.L) {
            applyMiniMapView(window.L, resolveSelectedSiteGeo(), { forceCenter: false });
          }
        }
        if (afterList.length > 0) {
          fetchMissingPrivateShapesForMiniMap();
        }
        return afterList;
      })
      .catch(() => []);
  }

  function fetchAndApplyMiniMapSites(lat, lon, { merge = true } = {}) {
    const emitLoaded = (count) => {
      try {
        document.dispatchEvent(new CustomEvent('felt:mini-map-sites-loaded', { detail: { lat, lon, count } }));
      } catch (_) {}
    };
    if (isPrivateOnlySpeciesGroup()) {
      beginMiniMapSiteLoad();
      return Promise.resolve(refreshPrivateSitesForMiniMap())
        .then((sites) => {
          const list = Array.isArray(sites) ? sites : [];
          emitLoaded(list.length);
          return list;
        })
        .catch(() => {
          emitLoaded(0);
          return [];
        })
        .finally(() => {
          endMiniMapSiteLoad();
        });
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return Promise.resolve([]);
    const finalizeLoad = (promise) =>
      promise
        .then((sites) => {
          const list = Array.isArray(sites) ? sites : [];
          emitLoaded(list.length);
          return list;
        })
        .catch(() => {
          emitLoaded(0);
          return [];
        })
        .finally(() => {
          endMiniMapSiteLoad();
        });
    try {
      const fetchOnline = getApiFn('fetchAoSitesCached') || getApiFn('fetchAoSites');
      const ensureTokens = getApiFn('ensureAoPrivateSites') || undefined;
      const radius = Math.max(3000, Number(appState.currentAoSizeMeters) || 1000);
      const seq = ++miniMapFetchSeq;
      lastMiniMapFetchedCenter = { lat, lon };

      if (typeof isOfflineMode === 'function' && isOfflineMode()) {
        if (typeof getAllOfflineLocations !== 'function') return Promise.resolve([]);
        beginMiniMapSiteLoad();
        return finalizeLoad(
          Promise.resolve(getAllOfflineLocations()).then((offlineSites) => {
            if (seq !== miniMapFetchSeq || !Array.isArray(offlineSites) || offlineSites.length === 0) return [];
            applyMiniMapFetchedSites(offlineSites, { merge });
            return offlineSites;
          }),
        );
      }

      if (typeof fetchLocationsWithNetworkMode === 'function' && fetchOnline) {
        beginMiniMapSiteLoad();
        return finalizeLoad(
          Promise.resolve(
            fetchLocationsWithNetworkMode(lat, lon, radius, {
              ensureTokens,
              fetchOnline,
              persistOpportunistic: true,
              onCachedSites(cachedSites) {
                if (seq !== miniMapFetchSeq || !Array.isArray(cachedSites) || cachedSites.length === 0) return;
                applyMiniMapFetchedSites(cachedSites, { merge });
              },
            }),
          ).then((res) => {
            const sites = res && Array.isArray(res.sites) ? res.sites : [];
            if (seq !== miniMapFetchSeq || sites.length === 0) return [];
            applyMiniMapFetchedSites(sites, { merge });
            return sites;
          }),
        );
      }

      if (!fetchOnline) return Promise.resolve([]);
      beginMiniMapSiteLoad();
      return finalizeLoad(
        Promise.resolve(fetchOnline(lat, lon, radius)).then((sites) => {
          if (seq !== miniMapFetchSeq || !Array.isArray(sites) || sites.length === 0) return [];
          applyMiniMapFetchedSites(sites, { merge });
          return sites;
        }),
      );
    } catch {
      return Promise.resolve([]);
    }
  }

  function handleMiniMapMoveEnd() {
    if (!miniMap || typeof miniMap.getCenter !== 'function') return;
    syncMiniMapViewToState();
    if (miniMapMoveEndTimer) clearTimeout(miniMapMoveEndTimer);
    miniMapMoveEndTimer = setTimeout(() => {
      miniMapMoveEndTimer = null;
      if (!miniMap || typeof miniMap.getCenter !== 'function') return;
      if (window.L) {
        renderMiniMapAllSites(window.L);
      }
      if (isPrivateOnlySpeciesGroup()) {
        fetchMissingPrivateShapesForMiniMap();
        return;
      }
      const c = miniMap.getCenter();
      if (!c || !Number.isFinite(c.lat) || !Number.isFinite(c.lng)) return;
      const radius = Math.max(3000, Number(appState.currentAoSizeMeters) || 1000);
      const minRefetchDist = Math.max(150, radius / 4);
      if (lastMiniMapFetchedCenter) {
        const moved = haversineMeters(lastMiniMapFetchedCenter.lat, lastMiniMapFetchedCenter.lon, c.lat, c.lng);
        if (moved < minRefetchDist) {
          fetchMissingPrivateShapesForMiniMap();
          return;
        }
      }
      fetchAndApplyMiniMapSites(c.lat, c.lng, { merge: true });
    }, 280);
  }

  function preloadMiniMapSitesOnStartup() {
    if (miniMapStartupSitesRequested) return;
    miniMapStartupSitesRequested = true;
    if (isPrivateOnlySpeciesGroup()) {
      refreshPrivateSitesForMiniMap();
      return;
    }
    if (typeof isOfflineMode === 'function' && isOfflineMode()) return;
    // Sørg alltid for at brukerens egne private lokaliteter er hentet og tegnet i minikartet,
    // også uten at hovedkartet har vært åpnet først eller når offentlige lokaliteter allerede er lastet.
    refreshPrivateSitesForMiniMap();
    // Ved retur frå fullskjermkartet hentar me lokalitetar rundt returpunktet
    // slik at kartutsnittet blir fylt med lokalitetar på den nye staden.
    if (
      miniMapHasCustomView
      && appState.miniMapView
      && Number.isFinite(appState.miniMapView.lat)
      && Number.isFinite(appState.miniMapView.lon)
    ) {
      fetchAndApplyMiniMapSites(appState.miniMapView.lat, appState.miniMapView.lon, { merge: true });
      return;
    }
    const alreadyHasSites = (appState.currentAoSites && appState.currentAoSites.length > 0)
      || (appState.lastBboxSites && appState.lastBboxSites.length > 0);
    if (alreadyHasSites) {
      const geo = resolveSelectedSiteGeo();
      if (Number.isFinite(geo.lat) && Number.isFinite(geo.lon)) {
        lastMiniMapFetchedCenter = { lat: geo.lat, lon: geo.lon };
      }
      return;
    }

    const currentGps = parseGeoCandidate(appState.currentPosition);
    const lastKnown = parseGeoCandidate(loadLastKnownPosition());
    const initialPos = currentGps || lastKnown;
    if (initialPos) {
      fetchAndApplyMiniMapSites(initialPos.lat, initialPos.lon, { merge: true });
    }

    if (!currentGps && typeof navigator !== 'undefined' && navigator.geolocation && typeof navigator.geolocation.getCurrentPosition === 'function') {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (!pos || !pos.coords) return;
          const fresh = {
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            isFallback: false,
          };
          appState.currentPosition = fresh;
          saveLastKnownPosition(fresh);
          if (miniMap && window.L) {
            const shouldCenterOnGps = !miniMapHasCustomView && !appState.currentPlaceName && !((dom.placeInput && dom.placeInput.value) || '').trim();
            applyMiniMapView(window.L, resolveSelectedSiteGeo(), { forceCenter: shouldCenterOnGps, animate: false });
          }
          fetchAndApplyMiniMapSites(fresh.lat, fresh.lon, { merge: true });
        },
        () => {
          if (!initialPos) {
            const fallbackGeo = resolveSelectedSiteGeo();
            fetchAndApplyMiniMapSites(fallbackGeo.lat, fallbackGeo.lon, { merge: true });
          }
        },
        { enableHighAccuracy: false, maximumAge: 60000, timeout: 6000 },
      );
    } else if (!initialPos) {
      const fallbackGeo = resolveSelectedSiteGeo();
      fetchAndApplyMiniMapSites(fallbackGeo.lat, fallbackGeo.lon, { merge: true });
    }
  }

  function applyFullscreenReturnViewToMiniMap(returnView) {
    if (!returnView || !Number.isFinite(returnView.lat) || !Number.isFinite(returnView.lon)) return;
    miniMapHasCustomView = true;
    const fallbackZoom = miniMap && typeof miniMap.getZoom === 'function'
      ? miniMap.getZoom()
      : getSiteTargetZoom(resolveSelectedSiteGeo());
    const targetZoom = Number.isFinite(returnView.zoom)
      ? Math.min(19, Math.max(0, returnView.zoom))
      : (Number.isFinite(fallbackZoom) ? fallbackZoom : 15);
    if (miniMap && window.L) {
      pendingFullscreenReturnView = null;
      moveMiniMapTo(returnView.lat, returnView.lon, targetZoom, { animate: false });
      applyMiniMapView(window.L, resolveSelectedSiteGeo(), { forceCenter: false, preserveView: true });
      const movedFar = !lastMiniMapFetchedCenter
        || haversineMeters(lastMiniMapFetchedCenter.lat, lastMiniMapFetchedCenter.lon, returnView.lat, returnView.lon) >= 150;
      if (movedFar) {
        fetchAndApplyMiniMapSites(returnView.lat, returnView.lon, { merge: true });
      }
    } else {
      pendingFullscreenReturnView = { lat: returnView.lat, lon: returnView.lon, zoom: targetZoom };
      recordMiniMapView(returnView.lat, returnView.lon, targetZoom);
    }
  }

  function syncMiniMap({ forceCenter = false } = {}) {
    const geo = resolveSelectedSiteGeo();
    const defaultZoom = getSiteTargetZoom(geo);
    const activeReturnView = !miniMap ? pendingFullscreenReturnView : null;
    const viewLat = activeReturnView ? activeReturnView.lat : geo.lat;
    const viewLon = activeReturnView ? activeReturnView.lon : geo.lon;
    const viewZoom = activeReturnView && Number.isFinite(activeReturnView.zoom)
      ? Math.min(19, Math.max(0, activeReturnView.zoom))
      : defaultZoom;
    if (!miniMap || forceCenter) {
      miniMapCard.dataset.centerLat = viewLat.toFixed(5);
      miniMapCard.dataset.centerLon = viewLon.toFixed(5);
      miniMapCard.dataset.zoom = String(viewZoom);
    }
    miniMapCard.dataset.hasSite = geo.isSite ? 'true' : 'false';
    miniMapCard.dataset.siteColor = geo.isSite ? resolveSiteColor(geo) : '';
    if (!miniMap) {
      recordMiniMapView(viewLat, viewLon, viewZoom);
    }

    if (miniMap && window.L) {
      applyMiniMapView(window.L, geo, { forceCenter });
      return;
    }

    if (miniMapInitStarted) return;
    miniMapInitStarted = true;

    ensureLeafletLoaded().then((L) => {
      if (!L || !miniMapCanvas || !miniMapCanvas.isConnected) {
        miniMapInitStarted = false;
        return;
      }
      if (!miniMap) {
        const initialGeo = resolveSelectedSiteGeo();
        const returnView = pendingFullscreenReturnView;
        const startLat = returnView ? returnView.lat : initialGeo.lat;
        const startLon = returnView ? returnView.lon : initialGeo.lon;
        const startZoom = returnView && Number.isFinite(returnView.zoom)
          ? Math.min(19, Math.max(0, returnView.zoom))
          : getSiteTargetZoom(initialGeo);
        miniMap = L.map(miniMapCanvas, {
          minZoom: 0,
          maxZoom: 19,
          zoomControl: false,
          attributionControl: false,
          center: [startLat, startLon],
          zoom: startZoom,
        });
        if (typeof L.control?.scale === 'function') {
          const miniScaleControl = L.control
            .scale({ metric: true, imperial: false, maxWidth: 96, position: 'bottomleft' })
            .addTo(miniMap);
          if (miniMapScaleSlot && typeof miniScaleControl?.getContainer === 'function') {
            const scaleContainer = miniScaleControl.getContainer();
            if (scaleContainer) {
              miniMapScaleSlot.innerHTML = '';
              miniMapScaleSlot.appendChild(scaleContainer);
            }
          }
        }
        miniMapBaseLayers = createBaseMapLayers(L);
        setMiniMapBaseLayer(resolveInitialBaseLayerName(), { persist: false });
        if (typeof miniMap.createPane === 'function') {
          const rPane = miniMap.createPane('miniMapRadiusPane');
          if (rPane) {
            rPane.style.zIndex = 405;
            rPane.style.pointerEvents = 'none';
          }
          const pgPane = miniMap.createPane('miniMapPolygonPane');
          if (pgPane) {
            pgPane.style.zIndex = 415;
            pgPane.style.pointerEvents = 'none';
          }
          const ptPane = miniMap.createPane('miniMapPointPane');
          if (ptPane) {
            ptPane.style.zIndex = 425;
            ptPane.style.pointerEvents = 'none';
          }
          const selPane = miniMap.createPane('miniMapSelectedPane');
          if (selPane) {
            selPane.style.zIndex = 430;
            selPane.style.pointerEvents = 'none';
          }
          const uPane = miniMap.createPane('miniMapUserPane');
          if (uPane) {
            uPane.style.zIndex = 435;
            uPane.style.pointerEvents = 'none';
          }
          hasMiniMapPanes = true;
        }
        miniMapAllSitesLayer = L.layerGroup().addTo(miniMap);
        miniMapSiteLayer = L.layerGroup().addTo(miniMap);
        miniMapUserLayer = L.layerGroup().addTo(miniMap);
        if (typeof miniMap.on === 'function') {
          miniMap.on('moveend', handleMiniMapMoveEnd);
          miniMap.on('zoomend', () => {
            syncMiniMapViewToState();
            if (miniMap && window.L) {
              renderMiniMapAllSites(window.L);
            }
          });
        }
      }
      if (localStorage.getItem('ao_private_sites')) {
        validerOgNullstillSlettaValtLokalitet(loadCachedPrivateSitesList().map((s) => String(s.id)));
      }
      const activeReturnView = pendingFullscreenReturnView;
      pendingFullscreenReturnView = null;
      if (activeReturnView) {
        miniMapHasCustomView = true;
        const startZoom = Number.isFinite(activeReturnView.zoom)
          ? Math.min(19, Math.max(0, activeReturnView.zoom))
          : getSiteTargetZoom(resolveSelectedSiteGeo());
        applyMiniMapView(L, resolveSelectedSiteGeo(), { forceCenter: false, preserveView: true });
        moveMiniMapTo(activeReturnView.lat, activeReturnView.lon, startZoom, { animate: false });
      } else {
        applyMiniMapView(L, resolveSelectedSiteGeo(), { forceCenter: true });
        syncMiniMapViewToState();
      }
      loadOfflineSitesForMiniMap();
      preloadMiniMapSitesOnStartup();
      if (typeof miniMap.invalidateSize === 'function') {
        miniMap.invalidateSize({ animate: false });
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            if (miniMap && typeof miniMap.invalidateSize === 'function') {
              miniMap.invalidateSize({ animate: false });
            }
          });
        }
      }
    });
  }

  function refreshMiniMapSizeAndCenter() {
    if (!miniMap) return;
    if (typeof miniMap.invalidateSize === 'function') {
      miniMap.invalidateSize({ animate: false });
    }
    syncMiniMap({ forceCenter: !miniMapHasCustomView });
  }

  miniMapLayerBtn?.addEventListener('click', () => {
    const idx = MAP_BASELAYER_ORDER.indexOf(miniMapActiveBaseName);
    const nextName = MAP_BASELAYER_ORDER[(idx + 1) % MAP_BASELAYER_ORDER.length];
    setMiniMapBaseLayer(nextName, { persist: true });
  });

  let miniMapRecenterSeq = 0;
  let cancelPendingMiniMapGps = null;

  function stopPendingMiniMapGps() {
    if (typeof cancelPendingMiniMapGps === 'function') {
      cancelPendingMiniMapGps();
      cancelPendingMiniMapGps = null;
    }
  }

  function flyMiniMapToSite(siteGeo) {
    if (!siteGeo) return;
    stopPendingMiniMapGps();
    miniMapRecenterBtn.classList.remove('is-active');
    miniMapRecenterBtn.classList.remove('is-locating');
    if (siteGeo.polygon && siteGeo.polygon.length >= 3) {
      const latlngs = siteGeo.polygon.map(([lng, lat]) => [lat, lng]);
      const bounds = (window.L && typeof window.L.latLngBounds === 'function')
        ? window.L.latLngBounds(latlngs)
        : latlngs;
      recordMiniMapView(siteGeo.lat, siteGeo.lon, getSiteTargetZoom(siteGeo));
      moveMiniMapToBounds(bounds, { padding: [22, 22], maxZoom: 16, animate: true, duration: 0.6 });
    } else {
      moveMiniMapTo(siteGeo.lat, siteGeo.lon, getSiteTargetZoom(siteGeo), { animate: true });
    }
  }

  function recenterMiniMapToGpsOrSite() {
    miniMapHasCustomView = false;
    pendingFullscreenReturnView = null;
    if (!miniMap || !window.L) {
      syncMiniMap({ forceCenter: true });
      return;
    }
    const reqSeq = ++miniMapRecenterSeq;
    stopPendingMiniMapGps();
    // Unngå å avbryta animasjon med invalidateSize når kartet alt har gyldig storleik
    if (typeof miniMap.invalidateSize === 'function' && typeof miniMap.getSize === 'function') {
      const sz = miniMap.getSize();
      if (!sz || sz.x <= 0 || sz.y <= 0) {
        miniMap.invalidateSize({ animate: false });
      }
    }

    const siteGeo = resolveSelectedSiteGeo();
    const existingGps = appState.currentPosition && !appState.currentPosition.isFallback
      ? parseGeoCandidate(appState.currentPosition)
      : null;

    // Hvis kartet allerede står sentrert på brukerens GPS og valgt lokalitet ligger et annet sted,
    // flyg mjukt tilbake til valgt lokalitet med same flyTo/flyToBounds-rørsle som bort til GPS.
    const gpsDiffersFromSite = Boolean(
      existingGps &&
      siteGeo.isSite &&
      (Math.abs(existingGps.lat - siteGeo.lat) > 0.00045 || Math.abs(existingGps.lon - siteGeo.lon) > 0.0009),
    );
    if (gpsDiffersFromSite && isMiniMapCenteredNear(existingGps.lat, existingGps.lon)) {
      flyMiniMapToSite(siteGeo);
      showMiniMapToast(siteGeo.name || 'Vald lokalitet');
      return;
    }

    const focusOnGps = (pos, toastLabel = 'Min posisjon') => {
      renderMiniMapUserMarker(window.L, pos);
      const currentZoom = typeof miniMap.getZoom === 'function' ? miniMap.getZoom() : 15;
      const targetZoom = Math.max(Number.isFinite(currentZoom) ? currentZoom : 15, 15);
      moveMiniMapTo(pos.lat, pos.lon, targetZoom, { animate: true });
      miniMapCard.dataset.centerLat = pos.lat.toFixed(5);
      miniMapCard.dataset.centerLon = pos.lon.toFixed(5);
      miniMapRecenterBtn.classList.add('is-active');
      if (toastLabel) showMiniMapToast(toastLabel);
    };

    const ensureSitesForPos = (pos) => {
      if (!pos || !Number.isFinite(pos.lat) || !Number.isFinite(pos.lon)) return;
      const movedFar =
        !lastMiniMapFetchedCenter ||
        haversineMeters(lastMiniMapFetchedCenter.lat, lastMiniMapFetchedCenter.lon, pos.lat, pos.lon) >= 150;
      const hasSites = Array.isArray(appState.currentAoSites) && appState.currentAoSites.length > 0;
      if (movedFar || !hasSites) {
        fetchAndApplyMiniMapSites(pos.lat, pos.lon, { merge: true });
      }
    };

    const emitGpsTourEvent = (name, detail) => {
      try {
        document.dispatchEvent(new CustomEvent(name, { detail }));
      } catch (_) {}
    };

    const geoApi = typeof navigator !== 'undefined' ? navigator.geolocation : null;
    const hasGeolocation = Boolean(
      geoApi && (typeof geoApi.watchPosition === 'function' || typeof geoApi.getCurrentPosition === 'function'),
    );

    if (!hasGeolocation) {
      const fallbackPos = existingGps || parseGeoCandidate(loadLastKnownPosition());
      if (fallbackPos && (!siteGeo.isSite || !isMiniMapCenteredNear(fallbackPos.lat, fallbackPos.lon))) {
        focusOnGps(fallbackPos, existingGps ? 'Min posisjon' : 'Sist kjende posisjon');
        ensureSitesForPos(fallbackPos);
        emitGpsTourEvent('felt:gps-located', { source: existingGps ? 'gps' : 'lastKnown', pos: fallbackPos });
      } else {
        flyMiniMapToSite(siteGeo);
        showMiniMapToast(siteGeo.isSite ? (siteGeo.name || 'Vald lokalitet') : 'GPS ikkje tilgjengeleg');
        emitGpsTourEvent('felt:gps-failed', { reason: 'unavailable' });
      }
      return;
    }

    // Vent på ein stabilisert fersk GPS-posisjon før me flyttar/zoomar kartet,
    // så me unngår at kartet først hoppar til gamal posisjon og deretter til ny.
    miniMapRecenterBtn.classList.add('is-locating');
    showMiniMapToast('Finn posisjon …', GPS_SETTLE_MS + 1000);

    cancelPendingMiniMapGps = hentStabilGpsPosisjon({
      geolocation: geoApi,
      settleMs: GPS_SETTLE_MS,
      timeoutMs: 12000,
      onPosition: (fix) => {
        if (reqSeq !== miniMapRecenterSeq) return;
        cancelPendingMiniMapGps = null;
        miniMapRecenterBtn.classList.remove('is-locating');
        const fresh = {
          lat: fix.lat,
          lon: fix.lon,
          acc: Number.isFinite(fix.accuracy) ? fix.accuracy : null,
          accuracy: fix.accuracy,
          isFallback: false,
        };
        appState.currentPosition = {
          lat: fresh.lat,
          lon: fresh.lon,
          accuracy: fresh.accuracy,
          isFallback: false,
        };
        saveLastKnownPosition(appState.currentPosition);
        focusOnGps(fresh, 'Min posisjon');
        ensureSitesForPos(fresh);
        emitGpsTourEvent('felt:gps-located', { source: 'gps', pos: fresh });
      },
      onError: (err) => {
        if (reqSeq !== miniMapRecenterSeq) return;
        cancelPendingMiniMapGps = null;
        miniMapRecenterBtn.classList.remove('is-locating');
        const fallbackPos = err?.code === 1 ? null : (existingGps || parseGeoCandidate(loadLastKnownPosition()));
        if (fallbackPos) {
          focusOnGps(fallbackPos, 'Sist kjende posisjon');
          ensureSitesForPos(fallbackPos);
          emitGpsTourEvent('felt:gps-located', { source: 'lastKnown', pos: fallbackPos });
        } else {
          flyMiniMapToSite(siteGeo);
          showMiniMapToast('Fann ikkje GPS-posisjon');
          emitGpsTourEvent('felt:gps-failed', { reason: err?.code === 1 ? 'denied' : 'failed' });
        }
      },
    });
  }

  window.addEventListener('pagehide', stopPendingMiniMapGps);

  miniMapRecenterBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    recenterMiniMapToGpsOrSite();
  });

  miniMapExpandBtn.addEventListener('click', () => {
    syncMiniMapViewToState();
    const pinnedMapBtn = document.getElementById('loc-pinned-map-btn');
    const realMapBtn = document.getElementById('loc-map-btn');
    if (pinnedMapBtn) pinnedMapBtn.click();
    else if (realMapBtn) realMapBtn.click();
  });

  miniMapZoomInBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!miniMap) return;
    if (typeof miniMap.zoomIn === 'function') {
      miniMap.zoomIn();
    } else if (typeof miniMap.getZoom === 'function' && typeof miniMap.setZoom === 'function') {
      miniMap.setZoom(miniMap.getZoom() + 1);
    }
  });

  miniMapZoomOutBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!miniMap) return;
    if (typeof miniMap.zoomOut === 'function') {
      miniMap.zoomOut();
    } else if (typeof miniMap.getZoom === 'function' && typeof miniMap.setZoom === 'function') {
      miniMap.setZoom(miniMap.getZoom() - 1);
    }
  });

  const syncMiniMapWithNetworkOrPref = ({ forceRedraw = false } = {}) => {
    clearFallbackTileMemo();
    setMiniMapBaseLayer(resolveInitialBaseLayerName(), { persist: false, forceRedraw });
  };

  window.addEventListener('network_mode_changed', () => {
    syncMiniMapWithNetworkOrPref({ forceRedraw: true });
  });
  window.addEventListener('offline_mode_changed', () => {
    syncMiniMapWithNetworkOrPref({ forceRedraw: true });
  });
  window.addEventListener('ao_egne_lokaliteter', (e) => {
    const egne = (e?.detail?.sites || [])
      .filter((s) => s && typeof s === 'object')
      .map((s) => ({ ...s, isMine: true }));
    if (!egne.length) return;
    applyMiniMapFetchedSites(egne, { merge: true });
  });
  window.addEventListener('ao_oppdaterte_lokaliteter', (e) => {
    const oppdaterte = (e?.detail?.sites || []).filter(
      (s) => s && typeof s === 'object' && s.id != null && !s.isPrivate
    );
    if (!oppdaterte.length) return;
    applyMiniMapFetchedSites(oppdaterte, { merge: true });
  });
  window.addEventListener('ao_tokens_updated', () => {
    refreshPrivateSitesForMiniMap({ forceSync: true });
  });
  window.addEventListener('ao:private-sites-updated', (e) => {
    const sites = Array.isArray(e?.detail?.sites) ? e.detail.sites : loadCachedPrivateSitesList();
    const deletedIds = Array.isArray(e?.detail?.deletedIds) ? e.detail.deletedIds : null;
    ryddSlettaPrivateFraMiniKart(sites.map((s) => String(s.id)), deletedIds);
    if (miniMapAllSitesLayer && typeof miniMapAllSitesLayer.clearLayers === 'function') {
      miniMapAllSitesLayer.clearLayers();
    }
    if (miniMap && window.L) {
      applyMiniMapView(window.L, resolveSelectedSiteGeo(), { forceCenter: false });
    }
    if (sites.length > 0) {
      fetchMissingPrivateShapesForMiniMap();
    }
  });
  window.addEventListener('storage', (e) => {
    if (e && e.key === MAP_BASELAYER_STORAGE_KEY) {
      syncMiniMapWithNetworkOrPref({ forceRedraw: false });
    } else if (e && (e.key === 'ao_private_sites' || e.key === 'ao_egne_raw')) {
      ryddSlettaPrivateFraMiniKart(loadCachedPrivateSitesList().map((s) => String(s.id)));
      if (miniMapAllSitesLayer && typeof miniMapAllSitesLayer.clearLayers === 'function') {
        miniMapAllSitesLayer.clearLayers();
      }
      if (miniMap && window.L) {
        applyMiniMapView(window.L, resolveSelectedSiteGeo(), { forceCenter: false });
      }
    }
  });
  window.addEventListener('pageshow', () => {
    if (!card.isConnected) return;
    const returnView = consumeFullscreenReturnView();
    if (returnView) {
      applyFullscreenReturnViewToMiniMap(returnView);
    }
    syncMiniMapWithNetworkOrPref({ forceRedraw: true });
    refreshPrivateSitesForMiniMap({ forceSync: true });
    if (typeof syncActivityUI === 'function') syncActivityUI();
    if (typeof syncNavAndLabels === 'function') syncNavAndLabels();
    if (typeof refreshOpenListSheet === 'function') refreshOpenListSheet();
  });
  document.addEventListener('visibilitychange', () => {
    if (!card.isConnected) return;
    if (document.visibilityState === 'visible') {
      const returnView = consumeFullscreenReturnView();
      if (returnView) {
        applyFullscreenReturnViewToMiniMap(returnView);
      }
      syncMiniMapWithNetworkOrPref({ forceRedraw: false });
      refreshPrivateSitesForMiniMap({ forceSync: true });
      if (typeof syncNavAndLabels === 'function') syncNavAndLabels();
      if (typeof refreshOpenListSheet === 'function') refreshOpenListSheet();
    }
  });
  window.addEventListener('focus', () => {
    if (typeof syncNavAndLabels === 'function') syncNavAndLabels();
  });
  window.addEventListener('storage', (e) => {
    if (!e || !e.key || e.key === 'aktivFellestur_v1') {
      if (typeof syncNavAndLabels === 'function') syncNavAndLabels();
      if (typeof refreshOpenListSheet === 'function') refreshOpenListSheet();
    }
  });

  if (typeof ResizeObserver === 'function') {
    let resizeRaf = null;
    const mapRo = new ResizeObserver(() => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = null;
        syncMiniMapControlsLayout();
        if (miniMap) refreshMiniMapSizeAndCenter();
      });
    });
    mapRo.observe(miniMapCard);
    if (miniMapAlerts) {
      mapRo.observe(miniMapAlerts);
    }
  }
  window.addEventListener('resize', syncMiniMapControlsLayout);
  document.addEventListener('kryss:nyttaar-mode-changed', syncMiniMapControlsLayout);
  if (miniMapAlerts && typeof MutationObserver === 'function') {
    new MutationObserver(() => {
      syncMiniMapControlsLayout();
    }).observe(miniMapAlerts, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden'],
    });
  }
  syncMiniMapControlsLayout();
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(syncMiniMapControlsLayout);
  }

  // ------------------------------------------------------------------
  // 2. Toppknapper (H/V tommelgrep, lys/mørk modus)
  // ------------------------------------------------------------------
  const appHeader = document.querySelector('.app-header');
  let handBtn = document.getElementById('felt-hand-btn');
  if (!handBtn) {
    handBtn = document.createElement('button');
    handBtn.type = 'button';
    handBtn.className = 'felt-top-btn';
    handBtn.id = 'felt-hand-btn';
  }

  const themeBtn = document.createElement('button');
  themeBtn.type = 'button';
  themeBtn.className = 'felt-top-btn';
  themeBtn.id = 'felt-theme-btn';
  themeBtn.innerHTML =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';

  if (headerActions) {
    headerActions.prepend(themeBtn);
  }
  if (appHeader && headerActions && handBtn.parentElement !== appHeader) {
    appHeader.insertBefore(handBtn, headerActions);
  } else if (!handBtn.parentElement && headerActions) {
    headerActions.prepend(handBtn);
  }

  // ------------------------------------------------------------------
  // 3. Søkefelt-knapper + Asymmetrisk tommel-cockpit i ② Registrer art
  // ------------------------------------------------------------------
  const searchWrap = dom.input?.closest('.input-wrap');
  const searchFieldWrap = document.createElement('span');
  searchFieldWrap.className = 'felt-search-field';

  const searchSelection = document.createElement('span');
  searchSelection.className = 'felt-search-selection';
  searchSelection.setAttribute('aria-hidden', 'true');
  searchSelection.hidden = true;

  const searchMirror = document.createElement('span');
  searchMirror.className = 'felt-search-mirror';
  searchMirror.setAttribute('aria-hidden', 'true');

  const searchCaret = document.createElement('span');
  searchCaret.className = 'felt-search-caret';
  searchCaret.setAttribute('aria-hidden', 'true');
  searchCaret.style.left = '0px';

  const searchLoupe = document.createElement('div');
  searchLoupe.className = 'felt-text-loupe';
  searchLoupe.id = 'felt-text-loupe';
  searchLoupe.hidden = true;
  searchLoupe.setAttribute('aria-hidden', 'true');
  searchLoupe.innerHTML = `
    <div class="felt-text-loupe-viewport">
      <div class="felt-text-loupe-track">
        <span class="felt-text-loupe-before"></span><span class="felt-text-loupe-caret"></span><span class="felt-text-loupe-after"></span>
      </div>
    </div>
    <div class="felt-text-loupe-arrow"></div>
  `;
  document.body.appendChild(searchLoupe);
  const loupeViewport = searchLoupe.querySelector('.felt-text-loupe-viewport');
  const loupeTrack = searchLoupe.querySelector('.felt-text-loupe-track');
  const loupeBefore = searchLoupe.querySelector('.felt-text-loupe-before');
  const loupeAfter = searchLoupe.querySelector('.felt-text-loupe-after');
  const loupeArrow = searchLoupe.querySelector('.felt-text-loupe-arrow');

  let caretIndex = dom.input ? (dom.input.value || '').length : 0;
  let caretModeActive = false;
  let isDispatchingThumbInput = false;
  let loupeActive = false;
  let caretMeasureCtx = null;

  function clampCaretIndex(idx) {
    const len = (dom.input?.value || '').length;
    const n = Number.isFinite(idx) ? Math.round(idx) : len;
    return Math.max(0, Math.min(len, n));
  }

  function syncMirrorFont() {
    if (!dom.input) return null;
    const cs =
      typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
        ? window.getComputedStyle(dom.input)
        : null;
    if (cs) {
      if (cs.fontFamily) searchMirror.style.fontFamily = cs.fontFamily;
      if (cs.fontSize) searchMirror.style.fontSize = cs.fontSize;
      if (cs.fontWeight) searchMirror.style.fontWeight = cs.fontWeight;
      if (cs.letterSpacing) searchMirror.style.letterSpacing = cs.letterSpacing;
    }
    return cs;
  }

  function measureInputTextWidth(text, csOverride = null) {
    if (!text || !dom.input) return 0;
    const cs = csOverride || syncMirrorFont();
    searchMirror.textContent = text;
    const mirrorRect = typeof searchMirror.getBoundingClientRect === 'function'
      ? searchMirror.getBoundingClientRect().width
      : 0;
    const domWidth = mirrorRect || searchMirror.offsetWidth || 0;
    if (domWidth > 0) return domWidth;

    // Fallback via Canvas 2D når DOM-bredde ikke er målt ennå
    try {
      if (!caretMeasureCtx && typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        caretMeasureCtx = canvas.getContext ? canvas.getContext('2d') : null;
      }
      if (caretMeasureCtx) {
        const fontWeight = (cs && cs.fontWeight) || '600';
        const fontSize = (cs && cs.fontSize) || '16px';
        const fontFamily = (cs && cs.fontFamily) || 'sans-serif';
        caretMeasureCtx.font = `${fontWeight} ${fontSize} ${fontFamily}`;
        const m = caretMeasureCtx.measureText(text);
        if (m && m.width > 0) return m.width;
      }
    } catch {
      // Ignorer canvas-feil i testmiljø
    }
    // Siste utvei i miljø uten layout/canvas (f.eks. jsdom)
    return text.length * 9;
  }

  function findCaretIndexAtClientX(clientX) {
    if (!dom.input) return 0;
    const text = dom.input.value || '';
    if (!text) return 0;
    const rect = dom.input.getBoundingClientRect();
    const scrollLeft = dom.input.scrollLeft || 0;
    const targetX = clientX - rect.left + scrollLeft;
    if (targetX <= 0) return 0;

    const cs = syncMirrorFont();
    let prevW = 0;
    for (let i = 1; i <= text.length; i += 1) {
      const w = measureInputTextWidth(text.slice(0, i), cs);
      const mid = (prevW + w) / 2;
      if (targetX < mid) return i - 1;
      prevW = w;
    }
    return text.length;
  }

  function ensureCaretVisible() {
    if (!dom.input) return;
    const text = dom.input.value || '';
    const clientW = dom.input.clientWidth || 0;
    if (clientW <= 0) return;
    const prefixWidth = measureInputTextWidth(text.slice(0, clampCaretIndex(caretIndex)));
    const margin = 18;
    const curScroll = dom.input.scrollLeft || 0;
    if (prefixWidth < curScroll + margin) {
      dom.input.scrollLeft = Math.max(0, prefixWidth - margin);
    } else if (prefixWidth > curScroll + clientW - margin) {
      dom.input.scrollLeft = Math.max(0, prefixWidth - clientW + margin);
    }
  }

  function syncSearchSelection() {
    if (!dom.input || !searchSelection) return;
    const isMarked =
      dom.input.classList.contains('is-marked') &&
      (dom.input.value || '').trim().length > 0;
    searchSelection.hidden = !isMarked;
    if (!isMarked) {
      searchSelection.style.left = '0px';
      searchSelection.style.width = '0px';
      return;
    }
    const text = dom.input.value || '';
    const textWidth = measureInputTextWidth(text);
    const scrollLeft = dom.input.scrollLeft || 0;
    const fieldW = dom.input.clientWidth || searchFieldWrap.clientWidth || 0;
    const rawLeft = -scrollLeft;
    const rawRight = textWidth - scrollLeft + 3;
    const clampedLeft = Math.max(0, rawLeft);
    const clampedRight = fieldW > 0 ? Math.min(fieldW, rawRight) : rawRight;
    const width = Math.max(0, clampedRight - clampedLeft);
    searchSelection.style.left = `${Math.round(clampedLeft * 10) / 10}px`;
    searchSelection.style.width = `${Math.round(width * 10) / 10}px`;
  }

  function syncCaretPosition() {
    if (!dom.input) return;
    const text = dom.input.value || '';
    caretIndex = clampCaretIndex(caretIndex);
    if (!text) {
      searchMirror.textContent = '';
      searchCaret.style.left = '0px';
      syncSearchSelection();
      return;
    }
    const prefix = text.slice(0, caretIndex);
    const prefixWidth = measureInputTextWidth(prefix);
    const scrollLeft = dom.input.scrollLeft || 0;
    const maxLeft = dom.input.clientWidth > 4 ? dom.input.clientWidth - 3 : Infinity;
    const leftPx = Math.min(maxLeft, Math.max(0, prefixWidth - scrollLeft + 1));
    searchCaret.style.left = `${Math.round(leftPx * 10) / 10}px`;
    syncSearchSelection();
  }

  function updateTextLoupe() {
    if (!dom.input || !dom.input.isConnected) return;
    const text = dom.input.value || '';
    if (!text) {
      searchLoupe.hidden = true;
      return;
    }
    caretIndex = clampCaretIndex(caretIndex);
    const beforeText = text.slice(0, caretIndex);
    const afterText = text.slice(caretIndex);
    loupeBefore.textContent = beforeText;
    loupeAfter.textContent = afterText;
    searchLoupe.hidden = false;

    const inputRect = dom.input.getBoundingClientRect();
    const prefixW = measureInputTextWidth(beforeText);
    const scrollLeft = dom.input.scrollLeft || 0;
    const relX = Math.max(0, Math.min(inputRect.width || 220, prefixW - scrollLeft));
    const caretScreenX = inputRect.left + relX;

    const vw = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 360;
    const loupeW = searchLoupe.offsetWidth || Math.min(232, vw - 24);
    const loupeLeft = Math.max(12, Math.min(vw - loupeW - 12, caretScreenX - loupeW / 2));
    const loupeTop = Math.max(8, inputRect.top - 58);
    searchLoupe.style.left = `${Math.round(loupeLeft)}px`;
    searchLoupe.style.top = `${Math.round(loupeTop)}px`;

    const arrowLeft = Math.max(18, Math.min(loupeW - 18, caretScreenX - loupeLeft));
    loupeArrow.style.left = `${Math.round(arrowLeft)}px`;

    const viewportW = loupeViewport.clientWidth || (loupeW - 4);
    const beforeRectW =
      typeof loupeBefore.getBoundingClientRect === 'function'
        ? loupeBefore.getBoundingClientRect().width
        : 0;
    const beforeW = beforeRectW || measureInputTextWidth(beforeText) * 1.5;
    const shiftX = viewportW / 2 - beforeW - 1.25;
    loupeTrack.style.transform = `translateX(${Math.round(shiftX * 10) / 10}px)`;
  }

  function hideTextLoupe() {
    loupeActive = false;
    searchLoupe.hidden = true;
  }

  function placeCaretAtClientX(clientX, { cancelPendingClear = true } = {}) {
    if (!dom.input) return;
    caretIndex = findCaretIndexAtClientX(clientX);
    if (cancelPendingClear) {
      caretModeActive = true;
      delete dom.input.dataset.pendingClear;
      dom.input.classList.remove('is-marked');
    }
    ensureCaretVisible();
    try {
      dom.input.setSelectionRange?.(caretIndex, caretIndex);
    } catch {
      // Ignorer på readOnly eller test-input
    }
    syncSearchCaretState();
  }

  const voiceConfirmBtn = document.createElement('button');
  voiceConfirmBtn.type = 'button';
  voiceConfirmBtn.className = 'felt-voice-confirm-btn';
  voiceConfirmBtn.id = 'felt-voice-confirm-btn';
  voiceConfirmBtn.innerHTML =
    '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  voiceConfirmBtn.hidden = true;

  const clearSearchBtn = document.createElement('button');
  clearSearchBtn.type = 'button';
  clearSearchBtn.className = 'felt-clear-search';
  clearSearchBtn.id = 'felt-clear-search';
  clearSearchBtn.textContent = '×';
  clearSearchBtn.hidden = true;

  const subtaxaBtn = document.createElement('button');
  subtaxaBtn.type = 'button';
  subtaxaBtn.className = 'felt-subtaxa-btn';
  subtaxaBtn.id = 'felt-btn-subtaxa';
  subtaxaBtn.textContent = 'ua.';
  subtaxaBtn.setAttribute('aria-pressed', 'false');

  const kbToThumbBtn = document.createElement('button');
  kbToThumbBtn.type = 'button';
  kbToThumbBtn.className = 'felt-kb-to-thumb-btn';
  kbToThumbBtn.id = 'felt-kb-to-thumb-btn';
  kbToThumbBtn.innerHTML =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M10 13h.01M14 13h.01M18 13h.01M8 16h8"/></svg>';
  kbToThumbBtn.hidden = true;

  const kbHideBtn = document.createElement('button');
  kbHideBtn.type = 'button';
  kbHideBtn.className = 'felt-kb-hide-btn';
  kbHideBtn.id = 'felt-kb-hide-btn';
  kbHideBtn.innerHTML =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

  if (searchWrap) {
    const searchIconEl = searchWrap.querySelector('.search-icon');
    if (searchIconEl && !searchIconEl.querySelector('svg')) {
      searchIconEl.setAttribute('aria-hidden', 'true');
      searchIconEl.innerHTML =
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/></svg>';
    }
    if (dom.input) {
      dom.input.insertAdjacentElement('beforebegin', searchFieldWrap);
      searchFieldWrap.appendChild(searchSelection);
      searchFieldWrap.appendChild(dom.input);
      searchFieldWrap.appendChild(searchMirror);
      searchFieldWrap.appendChild(searchCaret);
    }
    const taleBtn = searchWrap.querySelector('.tale-knapp');
    if (taleBtn) {
      searchWrap.insertBefore(voiceConfirmBtn, taleBtn);
      searchWrap.insertBefore(clearSearchBtn, taleBtn);
      searchWrap.insertBefore(subtaxaBtn, taleBtn);
    } else {
      searchWrap.appendChild(voiceConfirmBtn);
      searchWrap.appendChild(clearSearchBtn);
      searchWrap.appendChild(subtaxaBtn);
    }
    searchWrap.appendChild(kbToThumbBtn);
    searchWrap.appendChild(kbHideBtn);
  }

  // Sidefelt: Flere felt (2 linjer ved behov), Ukjent (hvis på),
  // Medobs (nest nederst), Flere … (nederst).
  const cockpitGrid = document.createElement('div');
  cockpitGrid.className = 'felt-cockpit-grid';
  cockpitGrid.id = 'felt-cockpit-grid';
  cockpitGrid.innerHTML = `
    <div class="felt-cockpit-top">
      <div class="felt-side-rail" id="felt-side-rail">
        <button type="button" class="felt-rail-btn is-extra" id="felt-btn-extra" aria-expanded="false">
          <span class="felt-extra-title" id="felt-extra-title"></span>
          <span class="felt-extra-sub" id="felt-extra-sub" aria-hidden="true">
            <span class="felt-extra-icon" data-extra-icon="photo"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg></span>
            <span class="felt-extra-icon" data-extra-icon="comment"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg></span>
            <span class="felt-extra-icon" data-extra-icon="hide"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="2" y1="2" x2="22" y2="22"/></svg></span>
            <span class="felt-extra-icon" data-extra-icon="checks"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="m8.5 12.5 2.5 2.5 4.5-5.5"/></svg></span>
          </span>
          <span class="felt-extra-badge" id="felt-extra-badge" hidden></span>
        </button>
        <button type="button" class="felt-rail-btn" id="felt-btn-unknown" hidden></button>
      </div>
      <div class="felt-thumb-col" id="felt-thumb-col">
        <div class="felt-count-block" id="felt-count-cockpit">
          <div class="felt-section-head">
            <span class="felt-section-title" id="felt-count-title"></span>
            <span class="felt-section-sub" id="felt-count-status"></span>
          </div>
          <div class="felt-count-top">
            <button type="button" class="felt-count-readout" id="felt-count-readout">
              <span class="felt-count-readout-val" id="felt-count-val">1</span>
              <span class="felt-count-readout-tag">123</span>
            </button>
            <button type="button" class="felt-ca-btn" id="felt-btn-ca" aria-pressed="false"></button>
            <button type="button" class="felt-count-key is-muted" data-felt-delta="-1">−1</button>
            <button type="button" class="felt-count-key is-delta" data-felt-delta="1">+1</button>
          </div>
          <div class="felt-count-presets" role="group">
            <button type="button" class="felt-count-key" data-felt-count="5">5</button>
            <button type="button" class="felt-count-key" data-felt-count="4">4</button>
            <button type="button" class="felt-count-key" data-felt-count="3">3</button>
            <button type="button" class="felt-count-key" data-felt-count="2">2</button>
          </div>
        </div>
      </div>
    </div>

    <div class="felt-attr-row" id="felt-attr-row" role="group">
      <div class="felt-age-col" id="felt-age-col">
        <div class="felt-age-scroll" id="felt-age-scroll" role="group"></div>
        <div class="felt-age-scroll-track" id="felt-age-scroll-track" aria-hidden="true" hidden>
          <div class="felt-age-scroll-thumb" id="felt-age-scroll-thumb"></div>
        </div>
        <div class="felt-activity-grid felt-stage-grid" id="felt-stage-grid" role="group" hidden></div>
      </div>
      <span class="felt-attr-sep" id="felt-attr-sep" aria-hidden="true"></span>
      <div class="felt-gender-group" id="felt-gender-group" role="group">
        ${GENDER_QUICK_PILLS.map(
          (g) => `<button type="button" class="felt-quick-pill is-gender-pill" data-felt-gender="${escapeHtml(g.value)}" aria-pressed="false"><span class="felt-sr-glyph" aria-hidden="true">${escapeHtml(g.srGlyph)}</span>${g.html}</button>`
        ).join('')}
      </div>
    </div>

    <div class="felt-group-extra-row" id="felt-group-extra-row" role="group" hidden>
      <button type="button" class="felt-rail-btn is-more felt-stage-more-btn" id="felt-btn-stage-more" hidden></button>
      <button type="button" class="felt-attr-btn felt-group-extra-btn" id="felt-btn-unit" hidden></button>
      <button type="button" class="felt-attr-btn felt-group-extra-btn" id="felt-btn-method" hidden></button>
    </div>

    <div class="felt-activity-block" id="felt-activity-block">
      <div class="felt-section-head">
        <span class="felt-section-title" id="felt-activity-title"></span>
        <span class="felt-section-sub" id="felt-activity-hint"></span>
      </div>
      <div class="felt-activity-split">
        <div class="felt-activity-left" id="felt-activity-left">
          <button type="button" class="felt-rail-btn is-more" id="felt-act-more"></button>
          <button type="button" class="felt-rail-btn is-medobs" id="felt-btn-medobs"></button>
        </div>
        <div class="felt-activity-grid" id="felt-activity-grid" role="group"></div>
      </div>
    </div>
  `;
  const cockpitScrollWrap = document.createElement('div');
  cockpitScrollWrap.className = 'felt-cockpit-scroll-wrap';
  cockpitScrollWrap.id = 'felt-cockpit-scroll-wrap';
  const cockpitScrollTrack = document.createElement('div');
  cockpitScrollTrack.className = 'felt-cockpit-scroll-track';
  cockpitScrollTrack.id = 'felt-cockpit-scroll-track';
  cockpitScrollTrack.setAttribute('aria-hidden', 'true');
  cockpitScrollTrack.hidden = true;
  const cockpitScrollThumb = document.createElement('div');
  cockpitScrollThumb.className = 'felt-cockpit-scroll-thumb';
  cockpitScrollThumb.id = 'felt-cockpit-scroll-thumb';
  cockpitScrollTrack.appendChild(cockpitScrollThumb);
  cockpitScrollWrap.appendChild(cockpitGrid);
  cockpitScrollWrap.appendChild(cockpitScrollTrack);
  obsSection.prepend(cockpitScrollWrap);

  const COCKPIT_SCROLL_TOLERANCE_PX = 2;

  function syncCockpitScrollIndicator() {
    const clientH = cockpitGrid.clientHeight || 0;
    const scrollH = cockpitGrid.scrollHeight || 0;
    const scrollTop = cockpitGrid.scrollTop || 0;
    const ekstra = scrollH - clientH;
    const mer = clientH > 0 && ekstra > COCKPIT_SCROLL_TOLERANCE_PX;
    const merOppe = mer && scrollTop > COCKPIT_SCROLL_TOLERANCE_PX;
    const merNede = mer && scrollTop < ekstra - COCKPIT_SCROLL_TOLERANCE_PX;

    if (cockpitGrid.hasAttribute('data-mer-oppe') !== merOppe) {
      cockpitGrid.toggleAttribute('data-mer-oppe', merOppe);
    }
    if (cockpitGrid.hasAttribute('data-mer-nede') !== merNede) {
      cockpitGrid.toggleAttribute('data-mer-nede', merNede);
    }
    if (cockpitScrollTrack.hidden !== !mer) {
      cockpitScrollTrack.hidden = !mer;
    }
    if (!mer) return;

    const maxScroll = Math.max(1, ekstra);
    const ratio = Math.max(0.18, Math.min(1, clientH / scrollH));
    const heightPct = ratio * 100;
    const progress = Math.max(0, Math.min(1, scrollTop / maxScroll));
    const topPct = progress * (100 - heightPct);
    cockpitScrollThumb.style.height = `${heightPct.toFixed(2)}%`;
    cockpitScrollThumb.style.top = `${topPct.toFixed(2)}%`;
  }

  let cockpitScrollRaf = 0;
  function scheduleCockpitScrollIndicator() {
    if (typeof requestAnimationFrame !== 'function') {
      syncCockpitScrollIndicator();
      return;
    }
    if (cockpitScrollRaf) cancelAnimationFrame(cockpitScrollRaf);
    cockpitScrollRaf = requestAnimationFrame(() => {
      cockpitScrollRaf = 0;
      syncCockpitScrollIndicator();
    });
  }

  cockpitGrid.addEventListener('scroll', syncCockpitScrollIndicator, { passive: true });
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(scheduleCockpitScrollIndicator).observe(cockpitGrid);
  } else if (typeof window !== 'undefined') {
    window.addEventListener('resize', scheduleCockpitScrollIndicator);
  }
  if (typeof MutationObserver === 'function') {
    const rarityWarningEl = dom.rarityWarning || document.getElementById('rarity-warning');
    if (rarityWarningEl) {
      new MutationObserver(scheduleCockpitScrollIndicator).observe(rarityWarningEl, {
        attributes: true,
        attributeFilter: ['style', 'class', 'data-rarity-level'],
      });
    }
  }

  const countCockpit = cockpitGrid.querySelector('#felt-count-cockpit');
  const countTitle = cockpitGrid.querySelector('#felt-count-title');
  const countStatus = cockpitGrid.querySelector('#felt-count-status');
  const attrRow = cockpitGrid.querySelector('#felt-attr-row');
  const attrSep = cockpitGrid.querySelector('#felt-attr-sep');
  const ageColEl = cockpitGrid.querySelector('#felt-age-col');
  const ageScrollEl = cockpitGrid.querySelector('#felt-age-scroll');
  const ageScrollTrack = cockpitGrid.querySelector('#felt-age-scroll-track');
  const ageScrollThumb = cockpitGrid.querySelector('#felt-age-scroll-thumb');
  const stageGrid = cockpitGrid.querySelector('#felt-stage-grid');
  const genderGroupEl = cockpitGrid.querySelector('#felt-gender-group');
  const groupExtraRow = cockpitGrid.querySelector('#felt-group-extra-row');
  const stageMoreBtn = cockpitGrid.querySelector('#felt-btn-stage-more');
  const unitBtn = cockpitGrid.querySelector('#felt-btn-unit');
  const methodBtn = cockpitGrid.querySelector('#felt-btn-method');
  const activityBlock = cockpitGrid.querySelector('#felt-activity-block');
  const activityTitle = cockpitGrid.querySelector('#felt-activity-title');
  const activityHint = cockpitGrid.querySelector('#felt-activity-hint');
  const activityGrid = cockpitGrid.querySelector('#felt-activity-grid');
  const caBtn = cockpitGrid.querySelector('#felt-btn-ca');
  const unknownBtn = cockpitGrid.querySelector('#felt-btn-unknown');
  const moreActBtn = cockpitGrid.querySelector('#felt-act-more');

  setupPillsDragToScroll(ageScrollEl);
  initRullehint(ageScrollEl);

  let renderedAgeSig = '';
  let isBirdAgeTrack = true;
  let ageScrollAnimId = 0;
  let ageScrollRafId = 0;
  let ageScrollAnimMode = null;
  let pendingAgeScrollAnim = null;
  let ageScrollWasHidden = false;
  let lastAgeScrollSpeciesKey = '';
  let userScrolledAge = false;
  let suppressNextAgeScrollAnim = false;

  function syncAgeScrollIndicator() {
    if (!ageScrollTrack || !ageScrollThumb) return;
    const clientW = ageScrollEl.clientWidth || 0;
    const scrollW = ageScrollEl.scrollWidth || 0;
    const show = isBirdAgeTrack && !ageScrollEl.hidden && clientW > 0 && scrollW > clientW + 2;
    const nextHidden = !show;
    if (ageScrollTrack.hidden !== nextHidden) {
      ageScrollTrack.hidden = nextHidden;
    }
    if (!show) return;
    const maxScroll = Math.max(1, scrollW - clientW);
    const ratio = Math.max(0.18, Math.min(1, clientW / scrollW));
    const widthPct = ratio * 100;
    const progress = Math.max(0, Math.min(1, (ageScrollEl.scrollLeft || 0) / maxScroll));
    const leftPct = progress * (100 - widthPct);
    ageScrollThumb.style.width = `${widthPct.toFixed(2)}%`;
    ageScrollThumb.style.left = `${leftPct.toFixed(2)}%`;
  }

  ageScrollEl.addEventListener('scroll', syncAgeScrollIndicator, { passive: true });

  function getSelectedSpeciesKey() {
    const sp = appState.selectedSpecies;
    if (!sp) return '';
    return String(sp.taxonId ?? sp.id ?? sp.taxonName ?? sp.nameNob ?? sp.displayName ?? '__selected__');
  }

  function isAgeScrollVisible() {
    return (ageScrollEl.clientWidth || 0) > 0 && (ageScrollEl.scrollWidth || 0) > (ageScrollEl.clientWidth || 0) + 2;
  }

  function cancelAgeScrollAnimation() {
    if (ageScrollAnimId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(ageScrollAnimId);
    }
    if (ageScrollRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(ageScrollRafId);
    }
    ageScrollAnimId = 0;
    ageScrollRafId = 0;
    ageScrollAnimMode = null;
  }

  function noteAgeScrollHidden() {
    ageScrollWasHidden = true;
    if (ageScrollAnimMode) {
      const modeToPreserve = ageScrollAnimMode;
      cancelAgeScrollAnimation();
      if (!pendingAgeScrollAnim || modeToPreserve === 'intro') {
        pendingAgeScrollAnim = modeToPreserve;
      }
    }
  }

  function queueAgeScrollAnim(mode) {
    if (mode === 'intro' || !pendingAgeScrollAnim) {
      pendingAgeScrollAnim = mode;
    }
    if (isAgeScrollVisible()) {
      onAgeScrollMaybeVisible();
    } else {
      ageScrollWasHidden = true;
    }
  }

  function onAgeScrollMaybeVisible({ justBecameVisible = false } = {}) {
    if (!isAgeScrollVisible()) {
      ageScrollWasHidden = true;
      return;
    }
    const wasHidden = justBecameVisible || ageScrollWasHidden;
    ageScrollWasHidden = false;
    if (pendingAgeScrollAnim) {
      const mode = pendingAgeScrollAnim;
      pendingAgeScrollAnim = null;
      positionAgeScrollToDefault({
        animate: true,
        fromStart: mode === 'intro',
        fromLeftEdge: mode === 'intro' && wasHidden,
      });
    }
  }

  ['touchstart', 'pointerdown', 'wheel', 'mousedown'].forEach((ev) => {
    ageScrollEl.addEventListener(ev, () => {
      userScrolledAge = true;
      pendingAgeScrollAnim = null;
      cancelAgeScrollAnimation();
    }, { passive: true });
  });

  if (typeof ResizeObserver === 'function') {
    let ageResizeRaf = 0;
    const handleAgeResize = () => {
      if (!isAgeScrollVisible()) {
        noteAgeScrollHidden();
        syncAgeScrollIndicator();
        return;
      }
      if (pendingAgeScrollAnim) {
        onAgeScrollMaybeVisible({ justBecameVisible: ageScrollWasHidden });
        syncAgeScrollIndicator();
        return;
      }
      ageScrollWasHidden = false;
      if (!userScrolledAge && !ageScrollAnimId && !ageScrollRafId) {
        positionAgeScrollToDefault({ animate: false });
      }
      syncAgeScrollIndicator();
    };
    new ResizeObserver(() => {
      if (typeof requestAnimationFrame !== 'function') {
        handleAgeResize();
        return;
      }
      if (ageResizeRaf) cancelAnimationFrame(ageResizeRaf);
      ageResizeRaf = requestAnimationFrame(() => {
        ageResizeRaf = 0;
        handleAgeResize();
      });
    }).observe(ageScrollEl);
  }

  function buildAgePillConfigs() {
    const opts = dom.ageSelect
      ? Array.from(dom.ageSelect.options)
          .filter((o) => o && String(o.value || '').trim() !== '')
          .map((o) => ({
            value: String(o.value),
            text: (o.textContent || o.value || '').trim(),
          }))
      : [];
    if (opts.length === 0) {
      if (getActiveSpeciesGroupId() !== '8') return [];
      return BIRD_AGE_ORDER.map((a) => ({ value: a.value, label: a.label, title: a.value }));
    }
    const byValue = new Map(opts.map((o) => [o.value, o]));
    if (!byValue.has('1K')) {
      return opts.map((o) => ({ value: o.value, label: o.text, title: o.text }));
    }
    const ordered = [];
    const used = new Set();
    for (const item of BIRD_AGE_ORDER) {
      const opt = byValue.get(item.value);
      if (opt) {
        ordered.push({ value: item.value, label: item.label, title: item.value });
        used.add(item.value);
      }
    }
    for (const opt of opts) {
      if (!used.has(opt.value)) {
        ordered.push({ value: opt.value, label: opt.text, title: opt.text });
      }
    }
    return ordered;
  }

  function getDefaultAgeScrollLeft() {
    const pills = Array.from(ageScrollEl.querySelectorAll('[data-felt-age]'));
    if (pills.length === 0) return 0;
    const anchorIdx = pills.findIndex((b) => b.dataset.feltAge === '1K');
    if (anchorIdx <= 0) return 0;
    const anchorBtn = pills[anchorIdx];
    const clientW = ageScrollEl.clientWidth || 0;
    const maxScroll = Math.max(0, (ageScrollEl.scrollWidth || 0) - clientW);
    const left1K = anchorBtn.offsetLeft;
    if (left1K > 0) {
      return maxScroll > 0 ? Math.min(Math.max(0, left1K), maxScroll) : Math.max(0, left1K);
    }
    if (maxScroll > 0 && ageScrollEl.scrollWidth > 0) {
      const approx = Math.round((anchorIdx / pills.length) * ageScrollEl.scrollWidth);
      return Math.min(approx, maxScroll);
    }
    return 0;
  }

  function getIntroAgeStartScrollLeft() {
    const pills = Array.from(ageScrollEl.querySelectorAll('[data-felt-age]'));
    if (pills.length === 0) return 0;
    // Kun fugl (kalenderår 1K/2K- osv.) bruker to-fase rullehint fra 2K- via Egg til 1K
    if (!pills.some((b) => b.dataset.feltAge === '1K')) return 0;
    const clientW = ageScrollEl.clientWidth || 0;
    const maxScroll = Math.max(0, (ageScrollEl.scrollWidth || 0) - clientW);
    if (maxScroll <= 0) return 0;
    const idx2KMinus = pills.findIndex((b) => b.dataset.feltAge === '2K-');
    if (idx2KMinus >= 0) {
      const btn2KMinus = pills[idx2KMinus];
      if (btn2KMinus.offsetLeft > 0) {
        const rightEdge = btn2KMinus.offsetWidth > 0 && clientW > 0
          ? btn2KMinus.offsetLeft + btn2KMinus.offsetWidth - clientW
          : btn2KMinus.offsetLeft;
        const candidate = rightEdge > 0 ? rightEdge : btn2KMinus.offsetLeft;
        return Math.min(maxScroll, Math.max(0, candidate));
      }
      if (ageScrollEl.scrollWidth > 0) {
        const rightApprox = Math.round(((idx2KMinus + 1) / pills.length) * ageScrollEl.scrollWidth - clientW);
        const approx = rightApprox > 0 ? rightApprox : Math.round((idx2KMinus / pills.length) * ageScrollEl.scrollWidth);
        return Math.min(maxScroll, Math.max(0, approx));
      }
    }
    return maxScroll;
  }

  function positionAgeScrollToDefault({ animate = false, fromStart = true } = {}) {
    cancelAgeScrollAnimation();
    userScrolledAge = false;
    const target = getDefaultAgeScrollLeft();
    const reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!animate || reducedMotion || typeof requestAnimationFrame !== 'function') {
      ageScrollEl.scrollLeft = target;
      oppdaterRullehint(ageScrollEl);
      syncAgeScrollIndicator();
      return;
    }

    if (!isAgeScrollVisible()) {
      ageScrollWasHidden = true;
      pendingAgeScrollAnim = fromStart ? 'intro' : 'reset';
      syncAgeScrollIndicator();
      return;
    }

    const initialStart = fromStart ? getIntroAgeStartScrollLeft() : (ageScrollEl.scrollLeft || 0);
    if (fromStart && initialStart > 0) {
      ageScrollEl.scrollLeft = initialStart;
      oppdaterRullehint(ageScrollEl);
      syncAgeScrollIndicator();
    }

    const startLeft = initialStart;
    const mode = fromStart ? 'intro' : 'reset';
    ageScrollAnimMode = mode;

    ageScrollRafId = requestAnimationFrame(() => {
      ageScrollRafId = 0;
      if (!isAgeScrollVisible()) {
        noteAgeScrollHidden();
        syncAgeScrollIndicator();
        return;
      }
      const finalTarget = getDefaultAgeScrollLeft();
      const sweepStart = fromStart ? getIntroAgeStartScrollLeft() : startLeft;
      if (finalTarget <= 0 && sweepStart <= 0) {
        ageScrollAnimMode = null;
        ageScrollEl.scrollLeft = 0;
        oppdaterRullehint(ageScrollEl);
        syncAgeScrollIndicator();
        return;
      }
      if (!fromStart && Math.abs(finalTarget - startLeft) <= 1) {
        ageScrollAnimMode = null;
        ageScrollEl.scrollLeft = finalTarget;
        oppdaterRullehint(ageScrollEl);
        syncAgeScrollIndicator();
        return;
      }
      const durationMs = 1500;
      const sweepFromIntro = fromStart && sweepStart > 0;
      const split = 0.68;
      const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
      let startTime = null;
      const step = (now) => {
        if (!isAgeScrollVisible()) {
          noteAgeScrollHidden();
          syncAgeScrollIndicator();
          return;
        }
        const current = typeof now === 'number' ? now : Date.now();
        if (startTime === null) startTime = current;
        const progress = Math.min(1, Math.max(0, (current - startTime) / durationMs));
        let nextLeft;
        if (sweepFromIntro) {
          if (progress <= split) {
            const p1 = easeInOut(progress / split);
            nextLeft = sweepStart * (1 - p1);
          } else {
            const p2 = easeInOut((progress - split) / (1 - split));
            nextLeft = finalTarget * p2;
          }
        } else {
          nextLeft = startLeft + (finalTarget - startLeft) * easeInOut(progress);
        }
        ageScrollEl.scrollLeft = progress >= 1 ? finalTarget : nextLeft;
        oppdaterRullehint(ageScrollEl);
        syncAgeScrollIndicator();
        if (progress < 1) {
          ageScrollAnimId = requestAnimationFrame(step);
        } else {
          ageScrollAnimId = 0;
          ageScrollAnimMode = null;
          ageScrollEl.scrollLeft = finalTarget;
          oppdaterRullehint(ageScrollEl);
          syncAgeScrollIndicator();
        }
      };
      ageScrollAnimId = requestAnimationFrame(step);
    });
  }

  function syncAgePillButtons() {
    const configs = buildAgePillConfigs();
    const isWordAges = configs.length > 0 && !configs.some((c) => c.value === '1K');
    isBirdAgeTrack = !isWordAges;
    ageScrollEl.classList.toggle('is-word-ages', isWordAges);
    const sig = configs.map((c) => `${c.value}:${c.label}`).join('|');
    if (sig !== renderedAgeSig) {
      renderedAgeSig = sig;
      ageScrollEl.innerHTML = configs
        .map(
          (age) =>
            `<button type="button" class="felt-quick-pill" data-felt-age="${escapeHtml(age.value)}" title="${escapeHtml(age.title)}" aria-label="${escapeHtml(age.title)}" aria-pressed="false">${escapeHtml(age.label)}</button>`
        )
        .join('');
      ageScrollEl.setAttribute('aria-label', t('felt.detail.age'));
      positionAgeScrollToDefault({ animate: false });
    }
    syncAgeScrollIndicator();
  }

  // ------------------------------------------------------------------
  // 4. Eget, justerbart tommeltastatur (nede til høyre / speilet venstre)
  // ------------------------------------------------------------------
  const thumbKbWrap = document.createElement('div');
  thumbKbWrap.className = 'felt-thumb-kb-wrap';
  thumbKbWrap.id = 'felt-thumb-kb';
  thumbKbWrap.hidden = true;
  thumbKbWrap.innerHTML = `
    <div class="felt-thumb-kb-panel" id="felt-thumb-kb-panel">
      <div class="felt-kb-toolbar">
        <button type="button" class="felt-kb-resize-handle" id="felt-kb-resize-handle" aria-label="Endre størrelse">⤢</button>
        <div class="felt-kb-size-group">
          <span class="felt-kb-dim-lbl" id="felt-kb-lbl-w">B</span>
          <button type="button" class="felt-kb-mini-btn" data-kb-dw="-6" aria-label="Smalere">−</button>
          <button type="button" class="felt-kb-mini-btn" data-kb-dw="6" aria-label="Bredere">+</button>
          <span class="felt-kb-dim-lbl" id="felt-kb-lbl-h">H</span>
          <button type="button" class="felt-kb-mini-btn" data-kb-dh="-18" aria-label="Lavere">−</button>
          <button type="button" class="felt-kb-mini-btn" data-kb-dh="18" aria-label="Høyere">+</button>
        </div>
        <button type="button" class="felt-kb-mini-btn is-os-btn" id="felt-kb-os-btn" aria-label="Systemtastatur" title="Systemtastatur">⌨️</button>
        <button type="button" class="felt-kb-mini-btn is-close-btn" id="felt-kb-close-btn">⌄</button>
      </div>
      <div class="felt-kb-keys" id="felt-kb-keys">
        ${THUMB_KB_ROWS.map(
          (row, rIdx) => `
          <div class="felt-kb-row felt-kb-row-${rIdx}">
            ${row
              .map((k) =>
                k === 'BACKSPACE'
                  ? `<button type="button" class="felt-kb-key is-fn is-back" data-kb-key="BACKSPACE" aria-label="Slett">⌫</button>`
                  : `<button type="button" class="felt-kb-key" data-kb-key="${k}">${k.toUpperCase()}</button>`
              )
              .join('')}
          </div>
        `
        ).join('')}
        <div class="felt-kb-row felt-kb-row-actions">
          <button type="button" class="felt-kb-key is-space" data-kb-key=" " id="felt-kb-space-btn"></button>
          <button type="button" class="felt-kb-key is-enter" data-kb-key="ENTER" id="felt-kb-enter-btn"></button>
        </div>
      </div>
    </div>
  `;
  obsSection.appendChild(thumbKbWrap);

  const thumbKbPanel = thumbKbWrap.querySelector('#felt-thumb-kb-panel');
  const thumbKbKeys = thumbKbWrap.querySelector('#felt-kb-keys');
  const kbResizeHandle = thumbKbWrap.querySelector('#felt-kb-resize-handle');

  function applyKbSize(next) {
    kbSize = saveKbSize(next);
    thumbKbPanel.style.setProperty('--felt-kb-w', `${kbSize.widthPct}%`);
    thumbKbPanel.style.setProperty('--felt-kb-h', `${kbSize.heightPx}px`);
    obsSection.style.setProperty('--felt-kb-h', `${kbSize.heightPx}px`);
  }
  applyKbSize(kbSize);

  function applyInputMode() {
    const useThumb = isThumbKbEnabled();
    kbToThumbBtn.hidden = useThumb;
    const toThumbLabel = t('felt.kb.use_thumb');
    kbToThumbBtn.title = toThumbLabel;
    kbToThumbBtn.setAttribute('aria-label', toThumbLabel);
    if (!dom.input) return;
    if (useThumb) {
      dom.input.setAttribute('inputmode', 'none');
      dom.input.setAttribute('virtualkeyboardpolicy', 'manual');
      dom.input.readOnly = true;
    } else {
      dom.input.setAttribute('inputmode', 'text');
      dom.input.removeAttribute('virtualkeyboardpolicy');
      dom.input.readOnly = false;
    }
  }
  applyInputMode();

  // ------------------------------------------------------------------
  // 5. Fast 4-faners bunnmeny + bunn-ark (Bottom Sheet)
  // ------------------------------------------------------------------
  const bottomNav = document.createElement('nav');
  bottomNav.className = 'felt-bottom-nav';
  bottomNav.id = 'felt-bottom-nav';
  bottomNav.innerHTML = `
    <a href="/fellestur.html" class="felt-nav-tab felt-nav-tab-fellestur" data-felt-nav="fellestur">
      <span class="felt-nav-icon"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3.2"/><path d="M6 20v-1.2A4 4 0 0 1 10 14.8h4a4 4 0 0 1 4 4V20"/><circle cx="4.5" cy="10" r="2"/><path d="M1.8 19.4v-1a3.2 3.2 0 0 1 2.4-3.1"/><circle cx="19.5" cy="10" r="2"/><path d="M22.2 19.4v-1a3.2 3.2 0 0 0-2.4-3.1"/></svg></span>
      <span class="felt-nav-lbl" data-felt-nav-label="fellestur"></span>
      <span class="felt-nav-badge felt-nav-badge-fellestur" id="felt-nav-fellestur-badge" hidden>0</span>
    </a>
    <button type="button" class="felt-nav-tab felt-nav-tab-list-send" data-felt-nav="list">
      <span class="felt-nav-list-send-wrap">
        <span class="felt-nav-list-send-labels">
          <span class="felt-nav-lbl" data-felt-nav-label="list"></span>
          <span class="felt-nav-lbl" data-felt-nav-label="send_short"></span>
        </span>
        <span class="felt-nav-icon felt-nav-list-send-icons" aria-hidden="true">
          <svg data-felt-icon="list" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>
          <svg data-felt-icon="send" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>
        </span>
      </span>
      <span class="felt-nav-badge" id="felt-nav-list-badge" hidden>0</span>
    </button>
    <button type="button" class="felt-nav-tab felt-nav-tab-snakk" data-felt-nav="snakk" aria-pressed="false">
      <span class="felt-nav-icon"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v4M8 21h8"/></svg></span>
      <span class="felt-nav-lbl" data-felt-nav-label="snakk"></span>
    </button>
    <button type="button" class="felt-nav-tab" data-felt-nav="menu">
      <span class="felt-nav-icon"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></span>
      <span class="felt-nav-lbl" data-felt-nav-label="menu"></span>
    </button>
  `;
  document.body.appendChild(bottomNav);

  const snakkNavTab = bottomNav.querySelector('[data-felt-nav="snakk"]');
  const fellesturNavTab = bottomNav.querySelector('[data-felt-nav="fellestur"]');
  if (fellesturNavTab) {
    fellesturNavTab.addEventListener('click', (e) => {
      if (typeof isOfflineMode === 'function' && isOfflineMode()) {
        e.preventDefault();
        e.stopPropagation();
        showOfflineNotAvailableDialog(
          t('main.offline_dialog.title'),
          t('main.offline_dialog.body', { navn: t('main.nav.fellestur') }),
        );
      }
    });
  }

  const sheetBackdrop = document.createElement('div');
  sheetBackdrop.className = 'felt-sheet-backdrop';
  sheetBackdrop.id = 'felt-sheet-backdrop';
  sheetBackdrop.hidden = true;
  sheetBackdrop.innerHTML = `
    <div id="felt-sheet" class="felt-sheet" role="dialog" aria-modal="true" aria-labelledby="felt-sheet-title">
      <div class="felt-sheet-handle" aria-hidden="true"></div>
      <div id="felt-sheet-header" class="felt-sheet-header">
        <h2 class="felt-sheet-title" id="felt-sheet-title"></h2>
        <button type="button" class="felt-sheet-close" id="felt-sheet-close"></button>
      </div>
      <div id="felt-list-tabs" class="felt-list-tabs" role="tablist" hidden>
        <button type="button" role="tab" class="felt-list-tab" data-list-tab="privat" aria-selected="true"></button>
        <button type="button" role="tab" class="felt-list-tab" data-list-tab="fellestur" aria-selected="false"></button>
      </div>
      <div id="felt-sheet-body" class="felt-sheet-body"></div>
      <div id="felt-sheet-footer" class="felt-sheet-footer" hidden></div>
    </div>
  `;
  document.body.appendChild(sheetBackdrop);

  const sheetEl = sheetBackdrop.querySelector('.felt-sheet');
  const sheetHandle = sheetBackdrop.querySelector('.felt-sheet-handle');
  const sheetHeader = sheetBackdrop.querySelector('.felt-sheet-header');
  const sheetTitle = sheetBackdrop.querySelector('#felt-sheet-title');
  const sheetClose = sheetBackdrop.querySelector('#felt-sheet-close');
  const listTabsBar = sheetBackdrop.querySelector('#felt-list-tabs');
  const listTabPrivatBtn = listTabsBar.querySelector('[data-list-tab="privat"]');
  const listTabFellesturBtn = listTabsBar.querySelector('[data-list-tab="fellestur"]');
  const sheetBody = sheetBackdrop.querySelector('#felt-sheet-body');

  function lesPrivatListeTrygt() {
    try { return lesPrivatArbeidsliste(); } catch { return []; }
  }

  function updateListSheetChrome() {
    const aktivTur = hentAktivFellestur();
    const privatCount = aktivTur ? lesPrivatListeTrygt().length : (appState.observations || []).length;
    const fellesturCount = aktivTur ? (appState.observations || []).length : 0;

    listTabPrivatBtn.textContent = t('felt.sheet.list_tab_private', { n: privatCount });
    listTabFellesturBtn.textContent = t('felt.sheet.list_tab_fellestur', { n: fellesturCount });
    listTabPrivatBtn.classList.toggle('is-active', activeListTab === 'privat');
    listTabFellesturBtn.classList.toggle('is-active', activeListTab === 'fellestur');
    listTabPrivatBtn.setAttribute('aria-selected', String(activeListTab === 'privat'));
    listTabFellesturBtn.setAttribute('aria-selected', String(activeListTab === 'fellestur'));
    sheetEl.dataset.activeListTab = activeListTab;

    if (activeSheetKind === 'list') {
      sheetTitle.textContent = activeListTab === 'fellestur'
        ? t('felt.sheet.list_title_fellestur', { n: fellesturCount })
        : t('felt.sheet.list_title', { n: privatCount });
    }
  }

  function startSoloObservationFromSheet() {
    settEnkeltPrivatModus(true);
    closeSheet();
    dom.input?.focus?.();
  }

  function byggReturTilListeUrl(tab) {
    try {
      const path = window.location?.pathname || '/';
      const params = new URLSearchParams(window.location?.search || '');
      params.set('open', 'list');
      if (tab === 'privat' || tab === 'fellestur') {
        params.set('tab', tab);
      } else {
        params.delete('tab');
      }
      const qs = params.toString();
      return `${path}${qs ? `?${qs}` : ''}`;
    } catch {
      return tab ? `/?open=list&tab=${tab}` : '/?open=list';
    }
  }

  function byggListeHandlingsrad({ soloBtnId, mapBtnId, hasObservations, onShowMap }) {
    const toolbar = document.createElement('div');
    toolbar.className = 'felt-fellestur-toolbar';

    if (hentEnkeltPrivatModus()) {
      const soloWrap = document.createElement('div');
      soloWrap.className = 'felt-fellestur-solo-active';
      const soloMsg = document.createElement('span');
      soloMsg.textContent = t('felt.sheet.fellestur_solo_banner');
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'felt-fellestur-solo-cancel';
      cancelBtn.textContent = t('felt.sheet.fellestur_solo_cancel');
      cancelBtn.addEventListener('click', () => {
        settEnkeltPrivatModus(false);
        renderListSheetContent();
      });
      soloWrap.appendChild(soloMsg);
      soloWrap.appendChild(cancelBtn);
      toolbar.appendChild(soloWrap);
    } else {
      const soloBtn = document.createElement('button');
      soloBtn.type = 'button';
      soloBtn.className = 'felt-fellestur-solo-btn';
      soloBtn.id = soloBtnId;
      soloBtn.textContent = t('felt.sheet.fellestur_solo_btn');
      soloBtn.addEventListener('click', startSoloObservationFromSheet);
      toolbar.appendChild(soloBtn);
    }

    const mapBtn = document.createElement('button');
    mapBtn.type = 'button';
    mapBtn.className = 'obs-map-all-btn';
    mapBtn.id = mapBtnId;
    mapBtn.title = t('observations.show_all_on_map_title');
    mapBtn.hidden = !hasObservations;
    mapBtn.innerHTML = '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/></svg><span></span>';
    mapBtn.querySelector('span').textContent = t('observations.show_all_on_map');
    mapBtn.addEventListener('click', onShowMap);
    toolbar.appendChild(mapBtn);

    return { toolbar, mapBtn };
  }

  let sheetFlyttFunnCleanup = null;

  function renderListSheetContent() {
    if (typeof sheetFlyttFunnCleanup === 'function') {
      sheetFlyttFunnCleanup();
      sheetFlyttFunnCleanup = null;
    }
    const aktivTur = hentAktivFellestur();
    updateListSheetChrome();
    sheetBody.innerHTML = '';

    if (activeListTab === 'fellestur') {
      const pane = document.createElement('div');
      pane.className = 'felt-fellestur-pane';
      pane.id = 'felt-fellestur-pane';

      if (!aktivTur) {
        const emptyWrap = document.createElement('div');
        emptyWrap.className = 'felt-fellestur-inactive';
        const msg = document.createElement('p');
        msg.className = 'obs-empty-msg';
        msg.textContent = t('felt.sheet.fellestur_empty_inactive');
        const link = document.createElement('a');
        link.href = '/fellestur.html';
        link.className = 'felt-fellestur-cta-link';
        link.textContent = t('felt.sheet.fellestur_open_page');
        emptyWrap.appendChild(msg);
        emptyWrap.appendChild(link);
        pane.appendChild(emptyWrap);
        sheetBody.appendChild(pane);
        return;
      }

      const { toolbar: actions, mapBtn } = byggListeHandlingsrad({
        soloBtnId: 'felt-sheet-solo-btn',
        mapBtnId: 'felt-fellestur-show-map-btn',
        hasObservations: (appState.observations || []).length > 0,
        onShowMap: () => {
          if (typeof callbacks?.showObservationsOnMap === 'function') {
            callbacks.showObservationsOnMap(appState.observations || [], {
              returnTo: byggReturTilListeUrl('fellestur'),
            });
          }
        },
      });
      pane.appendChild(actions);

      const ftListEl = document.createElement('div');
      ftListEl.className = 'obs-list';
      ftListEl.id = 'felt-fellestur-obs-list';
      const saveFtState = () => {
        const ok = typeof callbacks.saveState === 'function' ? callbacks.saveState() : true;
        mapBtn.hidden = (appState.observations || []).length === 0;
        updateListSheetChrome();
        syncAll();
        return ok;
      };
      renderObservations(
        appState.observations || [],
        ftListEl,
        {},
        saveFtState,
        {
          showIncludeCheckbox: true,
          isIncluded: (o) => erObsMedITur(aktivTur.kode, o?.obsId),
          onToggleInclude: (o, med) => settObsMedITur(aktivTur.kode, o?.obsId, med),
          emptyMessage: t('felt.sheet.fellestur_empty_list'),
        },
      );
      sheetFlyttFunnCleanup = initFlyttFunn({
        listeEl: ftListEl,
        observations: appState.observations || [],
        hentAktivPlass: () => ({ navn: appState.currentPlaceName, id: appState.currentPlaceId }),
        lagre: saveFtState,
        tegn: () => renderListSheetContent(),
        varsle: showToast,
        sendingPagar: aoSendingPagar,
      });
      pane.appendChild(ftListEl);

      const footerLink = document.createElement('a');
      footerLink.href = '/fellestur.html';
      footerLink.className = 'felt-fellestur-manage-link';
      footerLink.textContent = t('felt.sheet.fellestur_manage_link');
      pane.appendChild(footerLink);

      sheetBody.appendChild(pane);
      return;
    }

    // Fane: Lista di
    if (aktivTur) {
      const privPane = document.createElement('div');
      privPane.className = 'felt-privat-pane';
      privPane.id = 'felt-privat-pane';

      const privatObs = lesPrivatListeTrygt();
      const { toolbar: actions, mapBtn } = byggListeHandlingsrad({
        soloBtnId: 'felt-privat-solo-btn',
        mapBtnId: 'felt-privat-show-map-btn',
        hasObservations: privatObs.length > 0,
        onShowMap: () => {
          if (typeof callbacks?.showObservationsOnMap === 'function') {
            const ferskePrivatObs = lesPrivatListeTrygt();
            callbacks.showObservationsOnMap(
              ferskePrivatObs.length ? ferskePrivatObs : privatObs,
              { returnTo: byggReturTilListeUrl('privat') },
            );
          }
        },
      });
      privPane.appendChild(actions);

      const note = document.createElement('p');
      note.className = 'felt-privat-note';
      note.textContent = t('felt.sheet.fellestur_private_note');
      privPane.appendChild(note);

      const privListEl = document.createElement('div');
      privListEl.className = 'obs-list';
      privListEl.id = 'felt-privat-obs-list';
      const savePrivState = () => {
        const ok = lagrePrivatArbeidsliste(privatObs);
        mapBtn.hidden = privatObs.length === 0;
        updateListSheetChrome();
        return ok;
      };
      renderObservations(
        privatObs,
        privListEl,
        {},
        savePrivState,
      );
      sheetFlyttFunnCleanup = initFlyttFunn({
        listeEl: privListEl,
        observations: privatObs,
        hentAktivPlass: () => ({ navn: appState.currentPlaceName, id: appState.currentPlaceId }),
        lagre: savePrivState,
        tegn: () => renderListSheetContent(),
        varsle: showToast,
        sendingPagar: aoSendingPagar,
      });
      privPane.appendChild(privListEl);
      sheetBody.appendChild(privPane);
    } else {
      if (listSection) sheetBody.appendChild(listSection);
    }
    if (sendSection) sheetBody.appendChild(sendSection);
    if (clearWrap) sheetBody.appendChild(clearWrap);
  }

  function switchListTab(tab) {
    if (tab !== 'privat' && tab !== 'fellestur') return;
    if (activeListTab === tab) return;
    activeListTab = tab;
    renderListSheetContent();
    sheetBody.scrollTop = 0;
  }

  listTabPrivatBtn.addEventListener('click', () => switchListTab('privat'));
  listTabFellesturBtn.addEventListener('click', () => switchListTab('fellestur'));

  const refreshOpenListSheet = () => {
    if (activeSheetKind === 'list' && !sheetBackdrop.hidden) {
      renderListSheetContent();
    } else {
      updateListSheetChrome();
    }
  };
  document.addEventListener('fellestur:status-endret', () => {
    syncNavAndLabels();
    refreshOpenListSheet();
  });
  document.addEventListener('fellestur:valg-endret', () => {
    if (activeSheetKind === 'list' && !sheetBackdrop.hidden && activeListTab === 'fellestur') {
      updateListSheetChrome();
    } else {
      refreshOpenListSheet();
    }
  });
  document.addEventListener('fellestur:liste-oppdatert', refreshOpenListSheet);
  document.addEventListener('fellestur:enkelt-privat-endret', refreshOpenListSheet);
  document.addEventListener('privatliste:endret', refreshOpenListSheet);
  document.addEventListener('observation:committed', refreshOpenListSheet);
  const sheetFooter = sheetBackdrop.querySelector('#felt-sheet-footer');
  const navListBadge = bottomNav.querySelector('#felt-nav-list-badge');
  const navFellesturBadge = bottomNav.querySelector('#felt-nav-fellestur-badge');

  function tellUnikeArtar(observasjoner) {
    const artar = new Set();
    (Array.isArray(observasjoner) ? observasjoner : []).forEach((obs) => {
      if (!obs || !obs.species) return;
      const key = (obs.species.taxonName || obs.species.nameNno || obs.species.nameNob || obs.species.norwegianName || '')
        .trim()
        .toLowerCase();
      if (key) artar.add(key);
    });
    return artar.size;
  }

  function syncFellesturBadge() {
    if (!navFellesturBadge) return;
    const aktivTur = !!hentAktivFellestur();
    const n = aktivTur ? tellUnikeArtar(appState.observations) : 0;
    navFellesturBadge.hidden = !aktivTur || n === 0;
    navFellesturBadge.textContent = n > 99 ? '99+' : String(n);
  }

  // ------------------------------------------------------------------
  // 6. Tastatur-tilstand (eget tommeltastatur + systemtastatur)
  // ------------------------------------------------------------------
  function isCompactMobile() {
    if (typeof window === 'undefined') return false;
    const hasCoarsePointer =
      typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    const hasTouch =
      (typeof navigator !== 'undefined' && (navigator.maxTouchPoints || 0) > 0) ||
      'ontouchstart' in window;
    return window.innerWidth < 900 || hasCoarsePointer || hasTouch;
  }

  function openThumbKeyboard() {
    if (!isThumbKbEnabled()) return;
    if (dom.input?.disabled) return;
    const wasOpen = thumbKbOpen;
    if (dom.input) {
      const hasOldText = (dom.input.value || '').trim().length > 0;
      if (!wasOpen && hasOldText) {
        caretModeActive = false;
        dom.input.dataset.pendingClear = 'true';
        dom.input.scrollLeft = 0;
      }
      if (document.activeElement === dom.input) {
        dom.input.blur();
      }
    }
    thumbKbOpen = true;
    thumbKbWrap.hidden = false;
    document.body.classList.add('felt-kb-open', 'felt-thumb-kb-open');
    noteAgeScrollHidden();
    document.documentElement.style.removeProperty('--felt-vvh');
    document.documentElement.style.removeProperty('--felt-vvt');
    syncSearchCaretState();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        syncCaretPosition();
        refreshMiniMapSizeAndCenter();
      });
    }
  }

  function hasVoiceConfirmPending() {
    return Boolean(
      appState.voiceConfirmPending ||
      dom.input?.dataset?.voiceConfirmPending === 'true'
    );
  }

  function clearVoiceConfirmState() {
    appState.voiceConfirmPending = false;
    if (dom.input) {
      delete dom.input.dataset.voiceConfirmPending;
    }
    document.body.classList.remove('felt-voice-confirm-open');
    voiceConfirmBtn.hidden = true;
  }

  function confirmVoiceSpeciesSelection() {
    if (!appState.selectedSpecies && Array.isArray(appState.currentResults) && appState.currentResults.length > 0) {
      const idx = appState.activeIndex >= 0 ? appState.activeIndex : 0;
      chooseItem(idx, appState, dom, callbacks);
    } else {
      appState.currentResults = [];
      appState.activeIndex = -1;
      if (dom.resultsEl) {
        dom.resultsEl.innerHTML = '';
        dom.resultsEl.style.display = '';
      }
      if (dom.resultCount) {
        dom.resultCount.textContent = '0 treff';
      }
      if (appState.selectedSpecies && dom.input) {
        dom.input.value = speciesDisplayName(appState.selectedSpecies);
        dom.input.classList.add('species-selected');
      }
      callbacks?.updateSectionStates?.();
    }
    clearVoiceConfirmState();
    caretModeActive = false;
    caretIndex = (dom.input?.value || '').length;
    document.dispatchEvent(new CustomEvent('tale:skjul-forslag'));
    queueAgeScrollAnim('intro');
    closeKeyboard();
    syncAll();
  }

  function closeKeyboard({ hideBubble = true } = {}) {
    const wasKbOpen =
      thumbKbOpen ||
      document.body.classList.contains('felt-kb-open') ||
      document.body.classList.contains('felt-thumb-kb-open');
    thumbKbOpen = false;
    userWantsOsKb = false;
    caretModeActive = false;
    hideTextLoupe();
    thumbKbWrap.hidden = true;
    document.body.classList.remove('felt-kb-open', 'felt-thumb-kb-open');
    document.documentElement.style.removeProperty('--felt-vvh');
    document.documentElement.style.removeProperty('--felt-vvt');
    syncSearchCaretState();
    if (hideBubble && dom.input?.classList.contains('species-selected')) {
      document.dispatchEvent(new CustomEvent('tale:skjul-forslag'));
    }
    if (dom.input && document.activeElement === dom.input) {
      dom.input.blur();
    }
    if (wasKbOpen) {
      onAgeScrollMaybeVisible({ justBecameVisible: true });
    }
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(refreshMiniMapSizeAndCenter);
    }
  }

  function updateKeyboardViewport() {
    // Eget tommeltastatur styrer felt-kb-open direkte uten å bruke visualViewport-krymping
    if (thumbKbOpen) {
      document.body.classList.add('felt-kb-open', 'felt-thumb-kb-open');
      noteAgeScrollHidden();
      return;
    }

    if (!isCompactMobile() || isThumbKbEnabled()) {
      const wasOpen = document.body.classList.contains('felt-kb-open');
      document.body.classList.remove('felt-kb-open', 'felt-thumb-kb-open');
      document.documentElement.style.removeProperty('--felt-vvh');
      document.documentElement.style.removeProperty('--felt-vvt');
      if (wasOpen) onAgeScrollMaybeVisible({ justBecameVisible: true });
      return;
    }

    const vv = window.visualViewport;
    if (vv && vv.height > baselineHeight) {
      baselineHeight = vv.height;
    } else if (!vv && window.innerHeight > baselineHeight) {
      baselineHeight = window.innerHeight;
    }

    const vvh = vv ? vv.height : window.innerHeight;
    const vvt = vv ? vv.offsetTop : 0;
    const shrunk = baselineHeight > 0 && vvh < baselineHeight - 110;
    const searchFocused = document.activeElement === dom.input;
    const kbOpen = (shrunk && searchFocused) || (userWantsOsKb && searchFocused);
    const wasOpen = document.body.classList.contains('felt-kb-open');

    document.body.classList.toggle('felt-kb-open', kbOpen);
    document.body.classList.remove('felt-thumb-kb-open');
    if (kbOpen) {
      noteAgeScrollHidden();
      document.documentElement.style.setProperty('--felt-vvh', `${Math.round(vvh)}px`);
      document.documentElement.style.setProperty('--felt-vvt', `${Math.round(vvt)}px`);
    } else {
      document.documentElement.style.removeProperty('--felt-vvh');
      document.documentElement.style.removeProperty('--felt-vvt');
      if (wasOpen) onAgeScrollMaybeVisible({ justBecameVisible: true });
    }
    if ((kbOpen !== wasOpen || kbOpen) && typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(refreshMiniMapSizeAndCenter);
    }
  }

  if (typeof window !== 'undefined') {
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', updateKeyboardViewport);
      window.visualViewport.addEventListener('scroll', updateKeyboardViewport);
    }
    window.addEventListener('resize', updateKeyboardViewport);
    window.addEventListener('resize', syncCaretPosition);
    if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
      document.fonts.ready.then(syncCaretPosition).catch(() => {});
    }
  }

  if (dom.input) {
    // Åpne tastatur kun ved eksplisitt brukertrykk i søkefeltet (ikke ved
    // programmatisk .focus() etter observasjonsregistrering!). Når eget
    // tommeltastatur er aktivt, blokkeres systemtastaturet, medan trykk og dra
    // i søkefeltet plasserer markøren (med iOS-inspirert forstørringslupe).
    let activeSearchPointerId = null;
    let searchHoldTimer = null;
    let searchPressStartX = 0;
    let searchPressStartY = 0;
    let searchLatestX = 0;
    let searchPressedWithPendingClear = false;
    let searchPressedWithSelected = false;
    let searchPressedWithText = false;
    let searchWasKbOpenOnDown = false;
    let searchWasOsFocusedOnDown = false;
    let lastSearchPointerUpTs = 0;

    function clearSearchHoldTimer() {
      if (searchHoldTimer) {
        clearTimeout(searchHoldTimer);
        searchHoldTimer = null;
      }
    }

    function activateSearchLoupe(clientX) {
      if (!dom.input || !(dom.input.value || '').length) return;
      clearSearchHoldTimer();
      loupeActive = true;
      placeCaretAtClientX(clientX, { cancelPendingClear: true });
      updateTextLoupe();
    }

    function finishSearchPointer(ev, cancelled = false) {
      if (activeSearchPointerId === null || (ev && ev.pointerId !== undefined && ev.pointerId !== activeSearchPointerId)) {
        return;
      }
      clearSearchHoldTimer();
      const wasLoupe = loupeActive;
      activeSearchPointerId = null;
      window.removeEventListener('pointermove', onSearchPointerMove);
      window.removeEventListener('pointerup', onSearchPointerUp);
      window.removeEventListener('pointercancel', onSearchPointerCancel);

      if (wasLoupe) {
        hideTextLoupe();
        if (!cancelled && ev && typeof ev.clientX === 'number') {
          placeCaretAtClientX(ev.clientX, { cancelPendingClear: true });
        }
      } else if (!cancelled && ev && typeof ev.clientX === 'number') {
        lastSearchPointerUpTs = Date.now();
        if (isThumbKbEnabled()) {
          const keepReplaceMode =
            searchPressedWithPendingClear ||
            (!searchWasKbOpenOnDown && (searchPressedWithSelected || searchPressedWithText));
          if (!keepReplaceMode) {
            placeCaretAtClientX(ev.clientX, { cancelPendingClear: true });
          }
        } else {
          setTimeout(() => {
            if (typeof dom.input?.selectionStart === 'number') {
              caretIndex = dom.input.selectionStart;
              syncCaretPosition();
            }
          }, 0);
        }
      }
    }

    function onSearchPointerMove(ev) {
      if (activeSearchPointerId === null || (ev.pointerId !== undefined && ev.pointerId !== activeSearchPointerId)) return;
      searchLatestX = ev.clientX;
      if (loupeActive) {
        if (ev.cancelable) ev.preventDefault();
        placeCaretAtClientX(ev.clientX, { cancelPendingClear: true });
        updateTextLoupe();
        return;
      }
      const dx = Math.abs(ev.clientX - searchPressStartX);
      const dy = Math.abs(ev.clientY - searchPressStartY);
      if (dy > 18 && dx < 10) {
        clearSearchHoldTimer();
        return;
      }
      if (dx >= 6 && (dom.input.value || '').length > 0) {
        if (ev.cancelable) ev.preventDefault();
        activateSearchLoupe(ev.clientX);
      }
    }

    function onSearchPointerUp(ev) {
      finishSearchPointer(ev, false);
    }

    function onSearchPointerCancel(ev) {
      finishSearchPointer(ev, true);
    }

    dom.input.addEventListener('touchstart', (e) => {
      if (isThumbKbEnabled() && e.cancelable) {
        e.preventDefault();
      }
    }, { passive: false });

    dom.input.addEventListener('contextmenu', (e) => {
      if (isThumbKbEnabled() || loupeActive) {
        e.preventDefault();
      }
    });

    dom.input.addEventListener('pointerdown', (e) => {
      if (e.button && e.button !== 0) return;
      searchWasKbOpenOnDown = thumbKbOpen;
      searchWasOsFocusedOnDown = typeof document !== 'undefined' && document.activeElement === dom.input;
      searchPressedWithPendingClear = dom.input.dataset.pendingClear === 'true';
      searchPressedWithSelected = Boolean(appState.selectedSpecies || dom.input.classList.contains('species-selected'));
      searchPressedWithText = Boolean((dom.input.value || '').trim().length > 0);

      if (isThumbKbEnabled()) {
        if (e.cancelable) e.preventDefault();
        if (document.activeElement === dom.input) {
          dom.input.blur();
        }
        openThumbKeyboard();
      } else {
        if (!searchWasOsFocusedOnDown && searchPressedWithText) {
          dom.input.dataset.pendingClear = 'true';
          syncSearchCaretState();
        }
        userWantsOsKb = true;
        updateKeyboardViewport();
        setTimeout(updateKeyboardViewport, 140);
      }

      if ((dom.input.value || '').length > 0 && typeof e.clientX === 'number') {
        clearSearchHoldTimer();
        activeSearchPointerId = e.pointerId !== undefined ? e.pointerId : 1;
        searchPressStartX = e.clientX;
        searchPressStartY = e.clientY || 0;
        searchLatestX = e.clientX;
        try {
          dom.input.setPointerCapture?.(e.pointerId);
        } catch {
          // Ignorer dersom nettlesar ikkje stør pointer capture
        }
        searchHoldTimer = setTimeout(() => {
          activateSearchLoupe(searchLatestX);
        }, 210);
        window.addEventListener('pointermove', onSearchPointerMove);
        window.addEventListener('pointerup', onSearchPointerUp);
        window.addEventListener('pointercancel', onSearchPointerCancel);
      }
    });

    dom.input.addEventListener('mousedown', (e) => {
      if (isThumbKbEnabled()) e.preventDefault();
    });

    dom.input.addEventListener('click', (e) => {
      const recentlyHandled = Date.now() - lastSearchPointerUpTs < 450;
      const wasKbOpen = thumbKbOpen;
      const hadPendingClear = dom.input.dataset.pendingClear === 'true';
      const hadOldText = (dom.input.value || '').trim().length > 0;
      const hadPendingOrSelected =
        hadPendingClear || Boolean(appState.selectedSpecies || dom.input.classList.contains('species-selected'));

      if (isThumbKbEnabled()) {
        if (e.cancelable) e.preventDefault();
        if (!wasKbOpen) openThumbKeyboard();
        if (!recentlyHandled && (e.clientX !== 0 || e.clientY !== 0) && (dom.input.value || '').length > 0) {
          const keepReplaceMode = hadPendingClear || (!wasKbOpen && (hadPendingOrSelected || hadOldText));
          if (!keepReplaceMode) {
            placeCaretAtClientX(e.clientX, { cancelPendingClear: true });
          }
        }
      } else {
        const shouldSelectAll = !searchWasOsFocusedOnDown && hadOldText;
        if (shouldSelectAll) {
          dom.input.dataset.pendingClear = 'true';
          syncSearchCaretState();
        }
        userWantsOsKb = true;
        updateKeyboardViewport();
        setTimeout(() => {
          updateKeyboardViewport();
          if (shouldSelectAll) {
            try {
              dom.input.select?.();
            } catch {
              // Ignorer i miljø utan select()
            }
          }
          if (typeof dom.input?.selectionStart === 'number') {
            caretIndex = dom.input.selectionStart;
            syncCaretPosition();
          }
        }, 0);
      }
    });

    if (searchWrap) {
      searchWrap.addEventListener('click', (e) => {
        if (dom.input?.disabled) return;
        if (!isThumbKbEnabled()) return;
        if (e.target.closest('button') || e.target === dom.input) return;
        if (e.cancelable) e.preventDefault();
        if (!thumbKbOpen) openThumbKeyboard();
      });
    }

    dom.input.addEventListener('input', () => {
      if (!isDispatchingThumbInput) {
        clearVoiceConfirmState();
        if (
          typeof document !== 'undefined' &&
          document.activeElement === dom.input &&
          typeof dom.input.selectionStart === 'number'
        ) {
          caretIndex = dom.input.selectionStart;
        } else {
          caretIndex = (dom.input.value || '').length;
        }
        if (!(dom.input.value || '').length) {
          caretModeActive = false;
        }
      }
      syncCaretPosition();
    });

    dom.input.addEventListener('keyup', () => {
      if (!isThumbKbEnabled() && typeof dom.input.selectionStart === 'number') {
        caretIndex = dom.input.selectionStart;
        syncCaretPosition();
      }
    });
    dom.input.addEventListener('scroll', syncCaretPosition);
    dom.input.addEventListener('focus', () => {
      if (isThumbKbEnabled()) {
        dom.input.blur();
      }
    });
    dom.input.addEventListener('blur', () => {
      hideTextLoupe();
      if (!thumbKbOpen) {
        userWantsOsKb = false;
        setTimeout(updateKeyboardViewport, 120);
      }
    });
  }

  // Lukk tommeltastaturet og stadfest val idet brukeren trykker på et treff i #results
  const resultsEl = document.getElementById('results');
  if (resultsEl) {
    resultsEl.addEventListener('click', (e) => {
      if (e.target.closest('.result-item')) {
        clearVoiceConfirmState();
        caretModeActive = false;
        queueAgeScrollAnim('intro');
        setTimeout(() => {
          caretIndex = (dom.input?.value || '').length;
          closeKeyboard();
          syncAll();
        }, 0);
      }
    });
  }

  // ------------------------------------------------------------------
  // 7. Tastetrykk + dra-størrelse på tommeltastaturet
  // ------------------------------------------------------------------
  function handleThumbKey(key) {
    if (!dom.input) return;

    if (key === 'ENTER') {
      if (hasVoiceConfirmPending()) {
        confirmVoiceSpeciesSelection();
        return;
      }
      // Velg beste treff (#1) dersom det finnes artsforslag, og lukk tastaturet
      let pickedSpecies = false;
      if (Array.isArray(appState.currentResults) && appState.currentResults.length > 0) {
        const idx = appState.activeIndex >= 0 ? appState.activeIndex : 0;
        chooseItem(idx, appState, dom, callbacks);
        pickedSpecies = true;
      }
      caretModeActive = false;
      caretIndex = (dom.input.value || '').length;
      if (pickedSpecies) {
        queueAgeScrollAnim('intro');
      }
      closeKeyboard();
      syncAll();
      return;
    }

    clearVoiceConfirmState();

    const pending = dom.input.dataset.pendingClear === 'true';
    const hasSelection =
      !caretModeActive &&
      typeof dom.input.selectionStart === 'number' &&
      typeof dom.input.selectionEnd === 'number' &&
      dom.input.selectionEnd > dom.input.selectionStart &&
      dom.input.selectionStart === 0 &&
      dom.input.selectionEnd === dom.input.value.length;

    const currentVal = dom.input.value || '';
    caretIndex = clampCaretIndex(caretIndex);

    if (key === 'BACKSPACE') {
      if (pending || hasSelection) {
        dom.input.value = '';
        caretIndex = 0;
        caretModeActive = false;
      } else if (caretIndex > 0) {
        dom.input.value = currentVal.slice(0, caretIndex - 1) + currentVal.slice(caretIndex);
        caretIndex -= 1;
        caretModeActive = dom.input.value.length > 0;
      }
    } else {
      if (pending || hasSelection) {
        dom.input.value = key;
        caretIndex = key.length;
        caretModeActive = true;
      } else {
        dom.input.value = currentVal.slice(0, caretIndex) + key + currentVal.slice(caretIndex);
        caretIndex += key.length;
        caretModeActive = true;
      }
    }

    delete dom.input.dataset.pendingClear;
    try {
      dom.input.setSelectionRange?.(caretIndex, caretIndex);
    } catch {
      // Ignorer på readOnly eller test-input
    }
    ensureCaretVisible();
    isDispatchingThumbInput = true;
    try {
      dom.input.dispatchEvent(new Event('input', { bubbles: true }));
    } finally {
      isDispatchingThumbInput = false;
    }
  }

  // Mousedown preventDefault slik at tastetrykk ikke stjeler fokus fra #search
  thumbKbWrap.addEventListener('mousedown', (e) => e.preventDefault());

  // Hindre scroll, zoom og forseinka touch-klikk på sjølve tastane
  if (thumbKbKeys) {
    thumbKbKeys.addEventListener('touchstart', (e) => {
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
  }

  let backspaceHoldTimer = null;
  let backspaceRepeatTimer = null;
  let backspacePointerId = null;
  function clearBackspaceRepeat() {
    clearTimeout(backspaceHoldTimer);
    clearInterval(backspaceRepeatTimer);
    backspaceHoldTimer = null;
    backspaceRepeatTimer = null;
    backspacePointerId = null;
  }

  const spaceBtn = thumbKbWrap.querySelector('#felt-kb-space-btn');
  let spaceHoldTimer = null;
  let spaceTrackpadActive = false;
  let spacePointerId = null;
  let spaceStartX = 0;
  let spaceStartY = 0;
  let spaceStartCaret = 0;

  function endSpaceTrackpad() {
    clearTimeout(spaceHoldTimer);
    spaceHoldTimer = null;
    if (spacePointerId !== null) {
      window.removeEventListener('pointermove', onSpacePointerMove);
      window.removeEventListener('pointerup', onSpacePointerUp);
      window.removeEventListener('pointercancel', onSpacePointerCancel);
    }
    spacePointerId = null;
    if (spaceTrackpadActive) {
      spaceTrackpadActive = false;
      spaceBtn?.classList.remove('is-trackpad');
      hideTextLoupe();
    }
  }

  function onSpacePointerMove(ev) {
    if (spacePointerId === null || (ev.pointerId !== undefined && ev.pointerId !== spacePointerId)) return;
    if (!spaceTrackpadActive) {
      if (
        Math.abs(ev.clientX - spaceStartX) > 12 ||
        Math.abs(ev.clientY - spaceStartY) > 12
      ) {
        clearTimeout(spaceHoldTimer);
        spaceHoldTimer = null;
      }
      return;
    }
    if (ev.cancelable) ev.preventDefault();
    const charStep = Math.round((ev.clientX - spaceStartX) / 14);
    caretIndex = clampCaretIndex(spaceStartCaret + charStep);
    ensureCaretVisible();
    syncSearchCaretState();
    updateTextLoupe();
  }

  function onSpacePointerUp(ev) {
    if (spacePointerId !== null && ev && ev.pointerId !== undefined && ev.pointerId !== spacePointerId) return;
    const wasTrackpad = spaceTrackpadActive;
    const dx = typeof ev?.clientX === 'number' ? Math.abs(ev.clientX - spaceStartX) : 0;
    const dy = typeof ev?.clientY === 'number' ? Math.abs(ev.clientY - spaceStartY) : 0;
    endSpaceTrackpad();
    if (!wasTrackpad && dx <= 28 && dy <= 28) {
      handleThumbKey(' ');
    }
  }

  function onSpacePointerCancel(ev) {
    if (spacePointerId !== null && ev && ev.pointerId !== undefined && ev.pointerId !== spacePointerId) return;
    endSpaceTrackpad();
  }

  // Aktiv peikar-sporing per pointerId slik at rask tommelskriving med overlappande trykk
  // registrerer alle tastar straks på pointerdown (og finn næraste tast i 3px-glipa)
  const activeKeyPointers = new Map();
  const suppressedClicksByBtn = new WeakMap();

  function markClickSuppressed(btn) {
    if (!btn) return;
    const now = Date.now();
    const prev = suppressedClicksByBtn.get(btn);
    const count = prev && now - prev.ts < 600 ? prev.count + 1 : 1;
    suppressedClicksByBtn.set(btn, { count, ts: now });
  }

  function consumeSuppressedClick(btn) {
    if (!btn) return false;
    const entry = suppressedClicksByBtn.get(btn);
    if (!entry || entry.count <= 0) return false;
    if (Date.now() - entry.ts >= 600) {
      suppressedClicksByBtn.delete(btn);
      return false;
    }
    entry.count -= 1;
    if (entry.count <= 0) suppressedClicksByBtn.delete(btn);
    return true;
  }

  function syncKeyPressedVisual(btn) {
    if (!btn) return;
    let stillHeld = false;
    for (const info of activeKeyPointers.values()) {
      if (info.btn === btn) {
        stillHeld = true;
        break;
      }
    }
    btn.classList.toggle('is-pressed', stillHeld);
  }

  function findKbKeyButton(target, clientX, clientY) {
    const direct = target && typeof target.closest === 'function' ? target.closest('[data-kb-key]') : null;
    if (direct) return direct;
    if (!thumbKbKeys || !target || !thumbKbKeys.contains(target)) return null;
    if (typeof clientX !== 'number' || typeof clientY !== 'number' || (clientX === 0 && clientY === 0)) {
      return null;
    }
    let bestBtn = null;
    let bestDistSq = 14 * 14;
    const keys = thumbKbKeys.querySelectorAll('[data-kb-key]');
    for (const btn of keys) {
      const r = btn.getBoundingClientRect();
      if (!r || r.width <= 0 || r.height <= 0) continue;
      const dx = clientX < r.left ? r.left - clientX : clientX > r.right ? clientX - r.right : 0;
      const dy = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
      const distSq = dx * dx + dy * dy;
      if (distSq <= bestDistSq) {
        bestDistSq = distSq;
        bestBtn = btn;
      }
    }
    return bestBtn;
  }

  function onWindowKeyPointerEnd(ev) {
    const pid = ev && ev.pointerId !== undefined ? ev.pointerId : 1;
    const info = activeKeyPointers.get(pid);
    if (!info) return;
    activeKeyPointers.delete(pid);
    syncKeyPressedVisual(info.btn);

    if (backspacePointerId === pid) {
      clearBackspaceRepeat();
    }

    if (activeKeyPointers.size === 0) {
      window.removeEventListener('pointerup', onWindowKeyPointerEnd);
      window.removeEventListener('pointercancel', onWindowKeyPointerEnd);
    }

    if (ev?.type === 'pointerup' && info.key === 'ENTER') {
      const panelRect = thumbKbPanel?.getBoundingClientRect?.();
      const hasCoords = typeof ev.clientX === 'number' && typeof ev.clientY === 'number';
      const insidePanel =
        !panelRect ||
        !panelRect.width ||
        !hasCoords ||
        (ev.clientX >= panelRect.left - 24 &&
          ev.clientX <= panelRect.right + 24 &&
          ev.clientY >= panelRect.top - 24 &&
          ev.clientY <= panelRect.bottom + 24);
      if (insidePanel) {
        handleThumbKey('ENTER');
      }
    }
  }

  thumbKbWrap.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const keyBtn = findKbKeyButton(e.target, e.clientX, e.clientY);
    if (!keyBtn) return;
    if (e.cancelable) e.preventDefault();

    const key = keyBtn.dataset.kbKey;
    const pid = e.pointerId !== undefined ? e.pointerId : 1;
    const hadActive = activeKeyPointers.size > 0;
    activeKeyPointers.set(pid, { btn: keyBtn, key });
    keyBtn.classList.add('is-pressed');
    markClickSuppressed(keyBtn);

    if (!hadActive) {
      window.addEventListener('pointerup', onWindowKeyPointerEnd);
      window.addEventListener('pointercancel', onWindowKeyPointerEnd);
    }

    if (key === 'BACKSPACE') {
      clearBackspaceRepeat();
      backspacePointerId = pid;
      handleThumbKey('BACKSPACE');
      backspaceHoldTimer = setTimeout(() => {
        backspaceRepeatTimer = setInterval(() => handleThumbKey('BACKSPACE'), 75);
      }, 380);
    } else if (key === ' ') {
      if ((dom.input?.value || '').length > 0) {
        endSpaceTrackpad();
        spacePointerId = pid;
        spaceStartX = e.clientX || 0;
        spaceStartY = e.clientY || 0;
        spaceStartCaret = clampCaretIndex(caretIndex);
        spaceHoldTimer = setTimeout(() => {
          spaceTrackpadActive = true;
          caretModeActive = true;
          delete dom.input.dataset.pendingClear;
          dom.input.classList.remove('is-marked');
          spaceBtn?.classList.add('is-trackpad');
          loupeActive = true;
          syncSearchCaretState();
          updateTextLoupe();
        }, 260);
        window.addEventListener('pointermove', onSpacePointerMove);
        window.addEventListener('pointerup', onSpacePointerUp);
        window.addEventListener('pointercancel', onSpacePointerCancel);
      } else {
        handleThumbKey(' ');
      }
    } else if (key !== 'ENTER') {
      handleThumbKey(key);
    }
  });

  thumbKbWrap.addEventListener('click', (e) => {
    const keyBtn = e.target.closest('[data-kb-key]');
    if (keyBtn) {
      if (consumeSuppressedClick(keyBtn)) {
        return;
      }
      handleThumbKey(keyBtn.dataset.kbKey);
      return;
    }
    const dwBtn = e.target.closest('[data-kb-dw]');
    if (dwBtn) {
      applyKbSize({ widthPct: kbSize.widthPct + Number(dwBtn.dataset.kbDw), heightPx: kbSize.heightPx });
      return;
    }
    const dhBtn = e.target.closest('[data-kb-dh]');
    if (dhBtn) {
      applyKbSize({ widthPct: kbSize.widthPct, heightPx: kbSize.heightPx + Number(dhBtn.dataset.kbDh) });
      return;
    }
  });

  thumbKbWrap.querySelector('#felt-kb-close-btn').addEventListener('click', () => {
    if (hasVoiceConfirmPending() || (appState.selectedSpecies && Array.isArray(appState.currentResults) && appState.currentResults.length > 0)) {
      confirmVoiceSpeciesSelection();
    } else {
      closeKeyboard();
      syncAll();
    }
  });
  thumbKbWrap.querySelector('#felt-kb-os-btn').addEventListener('click', () => {
    setThumbKbEnabled(false);
    applyInputMode();
    closeKeyboard();
    userWantsOsKb = true;
    dom.input?.focus();
    updateKeyboardViewport();
  });

  // Dra hjørnehåndtaket for å justere bredde og høyde direkte med finger/mus
  kbResizeHandle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = kbSize.widthPct;
    const startH = kbSize.heightPx;
    const vw = Math.max(320, thumbKbWrap.clientWidth || Math.min(460, window.innerWidth || 390));
    const isLeft = getCurrentHand() === 'left';

    kbResizeHandle.setPointerCapture?.(e.pointerId);

    const onMove = (ev) => {
      // Høyrehendt: dra mot venstre øker bredden; venstrehendt: dra mot høyre øker bredden
      const dx = isLeft ? ev.clientX - startX : startX - ev.clientX;
      // Dra oppover øker høyden
      const dy = startY - ev.clientY;
      applyKbSize({
        widthPct: startW + (dx / vw) * 100,
        heightPx: startH + dy,
      });
    };

    const onUp = () => {
      kbResizeHandle.removeEventListener('pointermove', onMove);
      kbResizeHandle.removeEventListener('pointerup', onUp);
      kbResizeHandle.removeEventListener('pointercancel', onUp);
    };

    kbResizeHandle.addEventListener('pointermove', onMove);
    kbResizeHandle.addEventListener('pointerup', onUp);
    kbResizeHandle.addEventListener('pointercancel', onUp);
  });

  // ------------------------------------------------------------------
  // 8. Bunn-ark og sikker retur av ekte seksjoner
  // ------------------------------------------------------------------
  let listScrollIntroRafId = null;
  let cancelListScrollIntroListeners = null;

  function cancelListScrollIntro() {
    if (listScrollIntroRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(listScrollIntroRafId);
    }
    listScrollIntroRafId = null;
    if (typeof cancelListScrollIntroListeners === 'function') {
      cancelListScrollIntroListeners();
      cancelListScrollIntroListeners = null;
    }
  }

  function startListScrollIntro() {
    cancelListScrollIntro();
    if (!sheetBody) return;
    const maxScroll = Math.max(0, (sheetBody.scrollHeight || 0) - (sheetBody.clientHeight || 0));
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (maxScroll <= 0 || reducedMotion || typeof requestAnimationFrame !== 'function') {
      sheetBody.scrollTop = 0;
      return;
    }

    sheetBody.scrollTop = maxScroll;
    const nowMs = () =>
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
    const startTime = nowMs();
    const holdMs = 120;
    const durationMs = Math.min(950, Math.max(450, Math.round(350 + maxScroll * 0.45)));

    const onUserInteract = () => cancelListScrollIntro();
    const events = ['touchstart', 'pointerdown', 'wheel'];
    events.forEach((evt) => sheetBody.addEventListener(evt, onUserInteract, { passive: true }));
    cancelListScrollIntroListeners = () => {
      events.forEach((evt) => sheetBody.removeEventListener(evt, onUserInteract));
    };

    const step = () => {
      if (activeSheetKind !== 'list') {
        cancelListScrollIntro();
        return;
      }
      const elapsed = nowMs() - startTime;
      if (elapsed < holdMs) {
        sheetBody.scrollTop = maxScroll;
        listScrollIntroRafId = requestAnimationFrame(step);
        return;
      }
      const progress = Math.min(1, (elapsed - holdMs) / durationMs);
      const eased =
        progress < 0.5
          ? 4 * progress * progress * progress
          : 1 - Math.pow(-2 * progress + 2, 3) / 2;
      sheetBody.scrollTop = Math.round(maxScroll * (1 - eased));
      if (progress < 1) {
        listScrollIntroRafId = requestAnimationFrame(step);
      } else {
        sheetBody.scrollTop = 0;
        cancelListScrollIntro();
      }
    };

    listScrollIntroRafId = requestAnimationFrame(step);
  }

  function restoreMountedSections() {
    cancelListScrollIntro();
    if (locSection && locHomeParent && locSection.parentElement !== locHomeParent) {
      locHomeParent.insertBefore(locSection, locHomeNext);
    }
    if (listSection && listHomeParent && listSection.parentElement !== listHomeParent) {
      listHomeParent.insertBefore(listSection, listHomeNext);
    }
    if (sendSection && sendHomeParent && sendSection.parentElement !== sendHomeParent) {
      sendHomeParent.insertBefore(sendSection, sendHomeNext);
    }
    if (clearWrap && clearHomeParent && clearWrap.parentElement !== clearHomeParent) {
      clearHomeParent.insertBefore(clearWrap, clearHomeNext);
    }
    sheetEl.classList.remove('is-tall', 'is-list', 'is-site', 'is-menu');
    delete sheetEl.dataset.activeListTab;
    if (listTabsBar) listTabsBar.hidden = true;
    if (sheetHeader && sheetClose.parentElement !== sheetHeader) {
      sheetHeader.appendChild(sheetClose);
    }
    if (sheetFooter) sheetFooter.hidden = true;
  }

  function setActiveTab(name) {
    bottomNav.querySelectorAll('.felt-nav-tab').forEach((btn) => {
      btn.classList.toggle('is-active', Boolean(name) && btn.dataset.feltNav === name);
    });
  }

  function closeSheet() {
    restoreMountedSections();
    sheetEl.style.transform = '';
    sheetEl.style.transition = '';
    sheetBody.innerHTML = '';
    sheetBackdrop.hidden = true;
    activeSheetKind = null;
    setActiveTab(null);
    syncAll();
  }

  function openCustomSheet(kind, title, html, onMount, { tall = false, className = '' } = {}) {
    closeKeyboard();
    restoreMountedSections();
    activeSheetKind = kind;
    sheetEl.classList.toggle('is-tall', tall);
    if (className) sheetEl.classList.add(className);
    sheetTitle.textContent = title;
    sheetClose.textContent = t('felt.sheet.done');
    sheetBody.innerHTML = html;
    sheetBackdrop.hidden = false;
    if (typeof onMount === 'function') onMount(sheetBody);
  }

  function openSiteSheet() {
    if (activeSheetKind === 'site') {
      closeSheet();
      return;
    }
    closeKeyboard();
    restoreMountedSections();
    activeSheetKind = 'site';
    setActiveTab('site');
    sheetEl.classList.add('is-site');
    sheetTitle.textContent = t('felt.sheet.site_title');
    sheetClose.textContent = t('felt.sheet.done');
    if (sheetFooter) {
      sheetFooter.appendChild(sheetClose);
      sheetFooter.hidden = false;
    }
    sheetBody.innerHTML = '';
    if (locSection) {
      sheetBody.appendChild(locSection);
      locSection.style.display = 'block';
    }
    sheetBackdrop.hidden = false;
    if (typeof callbacks.expandLocation === 'function') {
      callbacks.expandLocation();
    }
    sheetBody.scrollTop = 0;
  }

  function openListSheet({ forceOpen = false, tab = null } = {}) {
    if (activeSheetKind === 'list' && !sheetBackdrop.hidden) {
      if (forceOpen) return;
      closeSheet();
      return;
    }
    closeKeyboard();
    restoreMountedSections();
    activeSheetKind = 'list';
    if (tab === 'privat' || tab === 'fellestur') {
      activeListTab = tab;
    } else {
      // Under aktiv fellestur skal Fellesturlista alltid opnast som standard kvar gong
      activeListTab = hentAktivFellestur() ? 'fellestur' : 'privat';
    }
    setActiveTab('list');
    sheetEl.classList.add('is-tall', 'is-list');
    if (listTabsBar) listTabsBar.hidden = false;
    sheetClose.textContent = t('felt.sheet.done');
    if (sheetFooter) {
      sheetFooter.appendChild(sheetClose);
      sheetFooter.hidden = false;
    }
    renderListSheetContent();
    sheetBackdrop.hidden = false;
    try {
      document.dispatchEvent(new CustomEvent('felt:sheet-opened', { detail: { kind: 'list', tab: activeListTab } }));
    } catch { /* ignorer */ }
    if (document.body?.dataset?.kryssTour === '1') {
      sheetBody.scrollTop = 0;
    } else {
      startListScrollIntro();
    }
  }

  function openSendSheet() {
    if (activeSheetKind === 'send') {
      closeSheet();
      return;
    }
    closeKeyboard();
    restoreMountedSections();
    activeSheetKind = 'send';
    setActiveTab('send');
    sheetTitle.textContent = t('felt.sheet.send_title');
    sheetClose.textContent = t('felt.sheet.done');
    sheetBody.innerHTML = '';
    if (sendSection) sheetBody.appendChild(sendSection);
    if (clearWrap) sheetBody.appendChild(clearWrap);
    sheetBackdrop.hidden = false;
    try {
      document.dispatchEvent(new CustomEvent('felt:sheet-opened', { detail: { kind: 'send' } }));
    } catch { /* ignorer */ }
  }

  // ------------------------------------------------------------------
  // 9. Registrer direkte via aktivitetspill + dra-og-slepp-sortering
  // ------------------------------------------------------------------
  function reorderActivityPills(fromIndex, toIndex) {
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return false;
    const gid = getActiveSpeciesGroupId();
    const pills = loadActivityPills(gid, appState.groupMeta?.defaultPills || null);
    if (fromIndex >= pills.length || toIndex >= pills.length) return false;
    const next = pills.slice();
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    saveActivityPills(next, gid);
    syncActivityUI();
    return true;
  }

  function commitWithActivityOption(matchValue, matchCanonicalNb) {
    if (!dom.activitySelect) return;
    const hasLocation = !!(dom.placeInput && dom.placeInput.value.trim());
    const hasSpecies = !!appState.selectedSpecies;
    if (!hasSpecies) return;

    dom.activitySelect.disabled = false;
    for (let i = 0; i < dom.activitySelect.options.length; i++) {
      const opt = dom.activitySelect.options[i];
      const matchesVal = matchValue !== undefined && matchValue !== null && opt.value === matchValue;
      const matchesNb =
        matchCanonicalNb &&
        (opt.dataset?.canonicalLabel === matchCanonicalNb ||
          activityBokmalName((opt.text || opt.textContent || '').trim()) === matchCanonicalNb);
      if (matchesVal || matchesNb) {
        dom.activitySelect.selectedIndex = i;
        break;
      }
    }

    if (typeof callbacks.doCommit === 'function') {
      callbacks.doCommit();
    } else if (dom.activitySubmitBtn) {
      dom.activitySubmitBtn.disabled = false;
      dom.activitySubmitBtn.click();
    }
    // Etter registrering av art med aktivitet: marker arten og opna tastaturet
    // automatisk klart for neste art, men berre dersom lokalitet faktisk er vald.
    if (hasLocation && document.body?.dataset?.kryssTour !== '1') {
      activateSearchKeyboard();
    } else {
      if (!hasLocation) closeKeyboard();
      syncAll();
    }
  }

  // Dra-og-slepp i iPad-stil på aktivitetspiller: langt trykk (450 ms) starter
  // ristende redigeringsmodus (vibrasjon + jiggle), valgt pill løftes i en
  // flytende kopi som følger fingeren mens nabopiller glir mykt til side (FLIP).
  const PILL_LONG_PRESS_MS = 450;
  const PILL_MOVE_TOLERANCE_PX = 8;
  const PILL_FLIP_MS = 180;
  const pillFlipAnims = new WeakMap();
  let isPillReordering = false;
  let dragState = null;

  function prefersReducedMotion() {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  function enterPillReorderMode() {
    if (isPillReordering) return;
    isPillReordering = true;
    activityGrid.classList.add('is-reordering');
    activityGrid.dataset.reordering = 'true';
    utlosFlytteVibrasjon(FLYTT_VIBRASJON_MS);
  }

  function exitPillReorderMode() {
    suppressNextPillClick = false;
    activityGrid.querySelectorAll('.felt-activity-row').forEach((row) => {
      if (row.dataset.isDragging === 'true') row.dataset.isDragging = 'false';
    });
    if (!isPillReordering) return;
    isPillReordering = false;
    activityGrid.classList.remove('is-reordering');
    delete activityGrid.dataset.reordering;
    if (dragState) finishPillDrag(true);
  }

  function createFloatingPillClone(pill) {
    const rect = pill.getBoundingClientRect();
    const stil =
      typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
        ? window.getComputedStyle(pill)
        : null;
    const klon = pill.cloneNode(true);
    klon.classList.remove('is-reordering-drag', 'is-dragging');
    klon.classList.add('activity-pill-floating');
    klon.removeAttribute('id');
    klon.disabled = false;
    klon.setAttribute('aria-hidden', 'true');
    klon.tabIndex = -1;
    klon.style.position = 'fixed';
    klon.style.left = `${rect.left}px`;
    klon.style.top = `${rect.top}px`;
    klon.style.width = `${rect.width}px`;
    klon.style.height = `${rect.height}px`;
    klon.style.margin = '0';
    klon.style.zIndex = '20050';
    klon.style.pointerEvents = 'none';
    klon.style.boxSizing = 'border-box';
    if (stil) {
      if (stil.backgroundColor) klon.style.backgroundColor = stil.backgroundColor;
      if (stil.borderColor) klon.style.borderColor = stil.borderColor;
      if (stil.color) klon.style.color = stil.color;
      if (stil.fontSize) klon.style.fontSize = stil.fontSize;
      if (stil.fontWeight) klon.style.fontWeight = stil.fontWeight;
      if (stil.fontFamily) klon.style.fontFamily = stil.fontFamily;
      if (stil.padding) klon.style.padding = stil.padding;
      if (stil.borderRadius) klon.style.borderRadius = stil.borderRadius;
      if (stil.lineHeight) klon.style.lineHeight = stil.lineHeight;
    }
    document.body.appendChild(klon);
    return { klon, startLeft: rect.left, startTop: rect.top };
  }

  function startFloatingDrag(state) {
    if (state.active) return;
    state.active = true;
    const { klon, startLeft, startTop } = createFloatingPillClone(state.btn);
    state.floatingClone = klon;
    state.cloneStartLeft = startLeft;
    state.cloneStartTop = startTop;
    state.btn.classList.add('is-reordering-drag');
  }

  function findFeltPillAtPoint(clientX, clientY, ignoreBtn) {
    const pills = activityGrid.querySelectorAll('.felt-act-btn');
    for (const pill of pills) {
      if (pill === ignoreBtn) continue;
      const r = pill.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      const rowEl = pill.closest('.felt-activity-row');
      if (rowEl) {
        const rr = rowEl.getBoundingClientRect();
        if (rr.width > 0 && (clientX < rr.left || clientX > rr.right || clientY < rr.top || clientY > rr.bottom)) {
          continue;
        }
      }
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        return pill;
      }
    }
    return null;
  }

  function findFeltRowAtPoint(clientX, clientY) {
    const rowEls = activityGrid.querySelectorAll('.felt-activity-row');
    for (const rowEl of rowEls) {
      const r = rowEl.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (clientX >= r.left - 8 && clientX <= r.right + 8 && clientY >= r.top - 4 && clientY <= r.bottom + 4) {
        return rowEl;
      }
    }
    return null;
  }

  function syncEmptyRowPlaceholders() {
    const rowEls = activityGrid.querySelectorAll('.felt-activity-row');
    const hintText = t('felt.activity.drop_here');
    rowEls.forEach((rowEl) => {
      const hasPills = rowEl.querySelector('.felt-act-btn') !== null;
      rowEl.classList.toggle('is-empty-row', !hasPills);
      let hint = rowEl.querySelector('.felt-activity-drop-hint');
      if (!hasPills && !hint) {
        hint = document.createElement('span');
        hint.className = 'felt-activity-drop-hint';
        hint.textContent = hintText;
        const addBtn = rowEl.querySelector('.felt-act-add-btn');
        rowEl.insertBefore(hint, addBtn || null);
      } else if (hasPills && hint) {
        hint.remove();
      }
    });
  }

  function capturePillRects(ignoreBtn) {
    const beforeRects = new Map();
    if (prefersReducedMotion()) return beforeRects;
    const allPills = activityGrid.querySelectorAll('.felt-act-btn');
    for (const el of allPills) {
      if (el !== ignoreBtn) beforeRects.set(el, el.getBoundingClientRect());
    }
    return beforeRects;
  }

  function animatePillFlip(beforeRects) {
    if (!beforeRects || beforeRects.size === 0) return;
    for (const [el, prev] of beforeRects.entries()) {
      const running = pillFlipAnims.get(el);
      if (running) {
        running.cancel();
        pillFlipAnims.delete(el);
      }
      const next = el.getBoundingClientRect();
      const dx = prev.left - next.left;
      const dy = prev.top - next.top;
      if ((Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) && typeof el.animate === 'function') {
        const anim = el.animate(
          [{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }],
          { duration: PILL_FLIP_MS, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
        );
        pillFlipAnims.set(el, anim);
        anim.onfinish = () => {
          if (pillFlipAnims.get(el) === anim) pillFlipAnims.delete(el);
        };
      }
    }
  }

  function swapPillsWithFlip(draggedBtn, targetBtn) {
    if (!draggedBtn || !targetBtn || draggedBtn === targetBtn) return false;
    const allPills = Array.from(activityGrid.querySelectorAll('.felt-act-btn'));
    const beforeRects = capturePillRects(draggedBtn);

    const draggedIdx = allPills.indexOf(draggedBtn);
    const targetIdx = allPills.indexOf(targetBtn);
    if (draggedIdx === -1 || targetIdx === -1) return false;

    const targetParent = targetBtn.parentNode;
    if (!targetParent) return false;
    if (draggedIdx < targetIdx) {
      targetParent.insertBefore(draggedBtn, targetBtn.nextSibling);
    } else {
      targetParent.insertBefore(draggedBtn, targetBtn);
    }

    syncEmptyRowPlaceholders();
    animatePillFlip(beforeRects);
    syncActivityRowScrollIndicator(draggedBtn.closest('.felt-activity-row'));
    syncActivityRowScrollIndicator(targetParent.closest?.('.felt-activity-row') || targetParent);
    return true;
  }

  function movePillIntoRowWithFlip(draggedBtn, targetRow, clientX) {
    if (!draggedBtn || !targetRow) return false;
    const otherPills = Array.from(targetRow.querySelectorAll('.felt-act-btn')).filter((el) => el !== draggedBtn);
    if (draggedBtn.parentNode !== targetRow && otherPills.length >= MAX_ACTIVITY_PILLS_PER_ROW) {
      return false;
    }
    let insertBeforeEl = null;
    if (Number.isFinite(clientX)) {
      for (const pill of otherPills) {
        const r = pill.getBoundingClientRect();
        if (r.width > 0 && clientX < r.left + r.width / 2) {
          insertBeforeEl = pill;
          break;
        }
      }
    }

    // Allerede på nøyaktig riktig plass i samme rad?
    if (draggedBtn.parentNode === targetRow) {
      const nextEl = draggedBtn.nextElementSibling;
      const nextPill = nextEl && nextEl.classList.contains('felt-act-btn') ? nextEl : null;
      if (nextPill === insertBeforeEl) return false;
    }

    const beforeRects = capturePillRects(draggedBtn);
    if (insertBeforeEl) {
      targetRow.insertBefore(draggedBtn, insertBeforeEl);
    } else {
      const addBtn = targetRow.querySelector('.felt-act-add-btn');
      targetRow.insertBefore(draggedBtn, addBtn || null);
    }

    syncEmptyRowPlaceholders();
    animatePillFlip(beforeRects);
    syncActivityRowScrollIndicator(targetRow);
    return true;
  }

  function clearRowDropTargets() {
    activityGrid.querySelectorAll('.felt-activity-row.is-row-drop-target').forEach((el) => {
      el.classList.remove('is-row-drop-target');
    });
  }

  function saveDomPillOrder() {
    const gid = getActiveSpeciesGroupId();
    const current = loadActivityPills(gid, appState.groupMeta?.defaultPills || null);
    const rowEls = Array.from(activityGrid.querySelectorAll('.felt-activity-row'));
    const domIdxs = Array.from(activityGrid.querySelectorAll('.felt-act-btn'))
      .map((b) => Number(b.dataset.feltActIdx))
      .filter((i) => Number.isFinite(i) && i >= 0 && i < current.length);
    if (domIdxs.length !== current.length) return;
    const reordered = domIdxs.map((i) => current[i]);
    saveActivityPills(reordered, gid);
    if (rowEls.length >= 2) {
      const rawRow0Len = rowEls[0].querySelectorAll('.felt-act-btn').length;
      const minRow0 = Math.max(0, reordered.length - MAX_ACTIVITY_PILLS_PER_ROW);
      const clampedRow0 = Math.min(MAX_ACTIVITY_PILLS_PER_ROW, Math.max(minRow0, rawRow0Len));
      saveActivityRow1Count(clampedRow0, gid);
    }
    syncActivityUI();
  }

  function moveActivityPillToRow(fromIndex, fromRow, toRow, targetIndex = null) {
    const gid = getActiveSpeciesGroupId();
    const current = loadActivityPills(gid, appState.groupMeta?.defaultPills || null);
    if (fromIndex < 0 || fromIndex >= current.length) return false;

    const rowEls = Array.from(activityGrid.querySelectorAll('.felt-activity-row'));
    const currentRow0Count = rowEls[0] ? rowEls[0].querySelectorAll('.felt-act-btn').length : 0;

    if (targetIndex !== null && targetIndex >= 0 && targetIndex < current.length) {
      if (fromIndex === targetIndex && fromRow === toRow) return false;
      const next = current.slice();
      const [moved] = next.splice(fromIndex, 1);
      next.splice(targetIndex, 0, moved);
      let nextRow0Count = currentRow0Count;
      if (fromRow === 0 && toRow === 1) nextRow0Count = Math.max(0, currentRow0Count - 1);
      else if (fromRow === 1 && toRow === 0) nextRow0Count = Math.min(next.length, currentRow0Count + 1);
      const minRow0 = Math.max(0, next.length - MAX_ACTIVITY_PILLS_PER_ROW);
      nextRow0Count = Math.min(MAX_ACTIVITY_PILLS_PER_ROW, Math.max(minRow0, nextRow0Count));
      saveActivityPills(next, gid);
      saveActivityRow1Count(nextRow0Count, gid);
      syncActivityUI();
      try {
        document.dispatchEvent(new CustomEvent('felt:activity-reordered', {
          detail: { sameRow: fromRow === toRow, crossRow: fromRow !== toRow },
        }));
      } catch (_) {}
      return true;
    }

    // Sluppet på en rad (tom rad eller åpen plass i raden)
    const row0Items = current.slice(0, currentRow0Count);
    const row1Items = current.slice(currentRow0Count);
    let moved;
    if (fromRow === 0 && fromIndex < row0Items.length) {
      if (toRow === 1 && row1Items.length >= MAX_ACTIVITY_PILLS_PER_ROW) return false;
      [moved] = row0Items.splice(fromIndex, 1);
    } else if (fromIndex >= currentRow0Count) {
      if (toRow === 0 && row0Items.length >= MAX_ACTIVITY_PILLS_PER_ROW) return false;
      [moved] = row1Items.splice(fromIndex - currentRow0Count, 1);
    } else {
      return false;
    }
    if (toRow === 0) row0Items.push(moved);
    else row1Items.push(moved);

    const [clampedRow0, clampedRow1] = enforceMaxPerRow([row0Items, row1Items], MAX_ACTIVITY_PILLS_PER_ROW);
    saveActivityPills([...clampedRow0, ...clampedRow1], gid);
    saveActivityRow1Count(clampedRow0.length, gid);
    syncActivityUI();
    try {
      document.dispatchEvent(new CustomEvent('felt:activity-reordered', {
        detail: { sameRow: fromRow === toRow, crossRow: fromRow !== toRow },
      }));
    } catch (_) {}
    return true;
  }

  let lastPointerType = 'mouse';
  let lastTouchTime = 0;
  let activeScrollDrag = null;
  const ROW_EDGE_SCROLL_PX = 28;
  const ROW_EDGE_SCROLL_STEP_PX = 6;
  let rowEdgeScrollRaf = null;
  let rowEdgeScrollTarget = null;
  let lastDragClientX = 0;

  function syncActivityRowScrollIndicator(rowEl) {
    if (!rowEl) return;
    const wrapEl = rowEl.parentElement;
    const track = wrapEl ? wrapEl.querySelector('.felt-activity-scroll-track') : null;
    const thumb = track ? track.querySelector('.felt-activity-scroll-thumb') : null;
    if (!track || !thumb) return;
    const clientW = rowEl.clientWidth || 0;
    const scrollW = rowEl.scrollWidth || 0;
    const show = !rowEl.hidden && clientW > 0 && scrollW > clientW + 2;
    const nextHidden = !show;
    if (track.hidden !== nextHidden) {
      track.hidden = nextHidden;
    }
    if (!show) return;
    const maxScroll = Math.max(1, scrollW - clientW);
    const ratio = Math.max(0.18, Math.min(1, clientW / scrollW));
    const widthPct = ratio * 100;
    const progress = Math.max(0, Math.min(1, (rowEl.scrollLeft || 0) / maxScroll));
    const leftPct = progress * (100 - widthPct);
    thumb.style.width = `${widthPct.toFixed(2)}%`;
    thumb.style.left = `${leftPct.toFixed(2)}%`;
  }

  function stopRowEdgeScroll() {
    if (rowEdgeScrollRaf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rowEdgeScrollRaf);
    }
    rowEdgeScrollRaf = null;
    rowEdgeScrollTarget = null;
  }

  function runRowEdgeScroll() {
    rowEdgeScrollRaf = null;
    if (!dragState || !dragState.active || !rowEdgeScrollTarget) return;
    const rowEl = rowEdgeScrollTarget;
    if (rowEl.scrollWidth <= rowEl.clientWidth) return;
    const rect = rowEl.getBoundingClientRect();
    let delta = 0;
    if (lastDragClientX < rect.left + ROW_EDGE_SCROLL_PX && rowEl.scrollLeft > 0) {
      delta = -ROW_EDGE_SCROLL_STEP_PX;
    } else if (
      lastDragClientX > rect.right - ROW_EDGE_SCROLL_PX &&
      rowEl.scrollLeft + rowEl.clientWidth < rowEl.scrollWidth
    ) {
      delta = ROW_EDGE_SCROLL_STEP_PX;
    }
    if (delta !== 0) {
      rowEl.scrollLeft += delta;
      oppdaterRullehint(rowEl);
      syncActivityRowScrollIndicator(rowEl);
      if (movePillIntoRowWithFlip(dragState.btn, rowEl, lastDragClientX)) {
        dragState.changed = true;
      }
      if (typeof requestAnimationFrame === 'function') {
        rowEdgeScrollRaf = requestAnimationFrame(runRowEdgeScroll);
      }
    }
  }

  function stopActiveScrollDrag() {
    if (!activeScrollDrag) return;
    const { rowEl, hasDragged } = activeScrollDrag;
    activeScrollDrag = null;
    rowEl.classList.remove('is-dragging-scroll');
    if (hasDragged) {
      setTimeout(() => {
        rowEl.dataset.isDragging = 'false';
      }, 60);
    } else {
      rowEl.dataset.isDragging = 'false';
    }
  }

  window.addEventListener('mousemove', (e) => {
    if (!activeScrollDrag) return;
    if (isPillReordering) {
      stopActiveScrollDrag();
      return;
    }
    const { rowEl, startX, startScrollLeft } = activeScrollDrag;
    const walk = e.clientX - startX;
    if (Math.abs(walk) > 5) {
      activeScrollDrag.hasDragged = true;
      rowEl.dataset.isDragging = 'true';
      if (dragState && !dragState.active && dragState.rowEl === rowEl) {
        if (dragState.holdTimer !== null) {
          clearTimeout(dragState.holdTimer);
          dragState.holdTimer = null;
        }
        dragState.moved = true;
      }
    }
    const maxScroll = Math.max(0, (rowEl.scrollWidth || 0) - (rowEl.clientWidth || 0));
    rowEl.scrollLeft = Math.max(0, Math.min(maxScroll, startScrollLeft - walk));
    oppdaterRullehint(rowEl);
    syncActivityRowScrollIndicator(rowEl);
  });

  window.addEventListener('mouseup', stopActiveScrollDrag);
  window.addEventListener('blur', stopActiveScrollDrag);

  function setupActivityRowScroll(rowEl) {
    if (!rowEl) return;
    initRullehint(rowEl);
    syncActivityRowScrollIndicator(rowEl);
    if (rowEl.dataset.activityRowScrollInit === 'true') return;
    rowEl.dataset.activityRowScrollInit = 'true';

    rowEl.addEventListener('scroll', () => {
      if (dragState && !dragState.active && dragState.rowEl === rowEl) {
        if (dragState.holdTimer !== null) {
          clearTimeout(dragState.holdTimer);
          dragState.holdTimer = null;
        }
        dragState.scrolled = true;
      }
      syncActivityRowScrollIndicator(rowEl);
      try {
        document.dispatchEvent(new CustomEvent('felt:activity-scrolled', {
          detail: { row: Number(rowEl.dataset.feltRow ?? 0), scrollLeft: rowEl.scrollLeft || 0 },
        }));
      } catch (_) {}
    }, { passive: true });

    if (typeof ResizeObserver === 'function') {
      let rowResizeRaf = 0;
      new ResizeObserver(() => {
        if (typeof requestAnimationFrame !== 'function') {
          syncActivityRowScrollIndicator(rowEl);
          return;
        }
        if (rowResizeRaf) cancelAnimationFrame(rowResizeRaf);
        rowResizeRaf = requestAnimationFrame(() => {
          rowResizeRaf = 0;
          syncActivityRowScrollIndicator(rowEl);
        });
      }).observe(rowEl);
    } else if (typeof window !== 'undefined') {
      window.addEventListener('resize', () => syncActivityRowScrollIndicator(rowEl));
    }

    rowEl.addEventListener('wheel', (e) => {
      if (isPillReordering) return;
      if (rowEl.scrollWidth <= rowEl.clientWidth + 1) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && e.deltaY !== 0) {
        const maxScroll = Math.max(0, (rowEl.scrollWidth || 0) - (rowEl.clientWidth || 0));
        rowEl.scrollLeft = Math.max(0, Math.min(maxScroll, (rowEl.scrollLeft || 0) + e.deltaY));
        oppdaterRullehint(rowEl);
        syncActivityRowScrollIndicator(rowEl);
        e.preventDefault();
      }
    }, { passive: false });

    rowEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || isPillReordering) return;
      if (lastPointerType !== 'mouse' && Date.now() - lastTouchTime < 500) return;
      if (rowEl.scrollWidth <= rowEl.clientWidth + 1) return;
      if (e.target && e.target.closest?.('.is-register-direct')) return;
      activeScrollDrag = {
        rowEl,
        startX: e.clientX,
        startScrollLeft: rowEl.scrollLeft || 0,
        hasDragged: false,
      };
      rowEl.dataset.isDragging = 'false';
      rowEl.classList.add('is-dragging-scroll');
    });
  }

  activityGrid.addEventListener('touchstart', (e) => {
    lastTouchTime = Date.now();
    const btn = e.target && typeof e.target.closest === 'function' ? e.target.closest('.felt-act-btn') : null;
    if (btn && !btn.classList.contains('is-register-direct')) {
      btn.draggable = false;
    }
  }, { passive: true });

  activityGrid.addEventListener('pointerdown', (e) => {
    lastPointerType = e.pointerType || 'mouse';
    if (lastPointerType !== 'mouse') {
      lastTouchTime = Date.now();
    }
    const btn = e.target.closest('.felt-act-btn');
    if (!btn || btn.classList.contains('is-register-direct')) return;
    btn.draggable = false;
    const fromIdx = Number(btn.dataset.feltActIdx);
    if (!Number.isFinite(fromIdx)) return;

    const rowEl = btn.closest('.felt-activity-row');
    dragState = {
      pointerId: e.pointerId,
      pointerType: lastPointerType,
      fromIdx,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      changed: false,
      moved: false,
      scrolled: false,
      rowEl,
      startRowIdx: Number(rowEl?.dataset.feltRow ?? 0),
      startRowScrollLeft: rowEl ? rowEl.scrollLeft || 0 : 0,
      btn,
      floatingClone: null,
      cloneStartLeft: 0,
      cloneStartTop: 0,
      holdTimer: null,
    };

    if (isPillReordering) {
      e.preventDefault();
      startFloatingDrag(dragState);
      try { activityGrid.setPointerCapture?.(e.pointerId); } catch { /* ignorer */ }
    } else {
      dragState.holdTimer = setTimeout(() => {
        if (!dragState) return;
        stopActiveScrollDrag();
        enterPillReorderMode();
        startFloatingDrag(dragState);
        try { activityGrid.setPointerCapture?.(dragState.pointerId); } catch { /* ignorer */ }
      }, PILL_LONG_PRESS_MS);
    }
  });

  activityGrid.addEventListener('contextmenu', (e) => {
    if (e.target.closest('.felt-act-btn')) {
      e.preventDefault();
    }
  });

  window.addEventListener('touchmove', (e) => {
    if (dragState && dragState.active) {
      e.preventDefault();
    }
  }, { passive: false });

  window.addEventListener('pointermove', (e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;
    if (!dragState.active) {
      const tol = dragState.pointerType === 'touch' ? 10 : PILL_MOVE_TOLERANCE_PX;
      if (Math.hypot(dx, dy) > tol) {
        clearTimeout(dragState.holdTimer);
        dragState.holdTimer = null;
        dragState.moved = true;
      }
      return;
    }

    e.preventDefault();
    lastDragClientX = e.clientX;
    if (dragState.floatingClone) {
      dragState.floatingClone.style.left = `${dragState.cloneStartLeft + dx}px`;
      dragState.floatingClone.style.top = `${dragState.cloneStartTop + dy}px`;
    }

    clearRowDropTargets();
    const hitEl = findFeltPillAtPoint(e.clientX, e.clientY, dragState.btn);
    let activeRow = hitEl ? hitEl.closest('.felt-activity-row') : null;
    if (hitEl) {
      if (swapPillsWithFlip(dragState.btn, hitEl)) {
        dragState.changed = true;
      }
    } else {
      const hitRow = findFeltRowAtPoint(e.clientX, e.clientY);
      if (hitRow) {
        activeRow = hitRow;
        hitRow.classList.add('is-row-drop-target');
        if (movePillIntoRowWithFlip(dragState.btn, hitRow, e.clientX)) {
          dragState.changed = true;
        }
      }
    }

    if (activeRow && activeRow.scrollWidth > activeRow.clientWidth) {
      const rr = activeRow.getBoundingClientRect();
      if (rr.width > 0 && (e.clientX < rr.left + ROW_EDGE_SCROLL_PX || e.clientX > rr.right - ROW_EDGE_SCROLL_PX)) {
        rowEdgeScrollTarget = activeRow;
        if (rowEdgeScrollRaf === null && typeof requestAnimationFrame === 'function') {
          rowEdgeScrollRaf = requestAnimationFrame(runRowEdgeScroll);
        }
      } else {
        stopRowEdgeScroll();
      }
    } else {
      stopRowEdgeScroll();
    }
  });

  function finishPillDrag(commitReorder) {
    if (!dragState) return;
    stopRowEdgeScroll();
    clearTimeout(dragState.holdTimer);
    clearRowDropTargets();
    const { active, changed, moved, scrolled, pointerType, rowEl, startRowIdx, startRowScrollLeft, btn, floatingClone } = dragState;
    if (floatingClone && floatingClone.parentNode) {
      floatingClone.parentNode.removeChild(floatingClone);
    }
    const endRowIdx = Number(btn.closest('.felt-activity-row')?.dataset.feltRow ?? startRowIdx ?? 0);
    btn.classList.remove('is-reordering-drag', 'is-dragging');
    dragState = null;

    if (active) {
      suppressNextPillClick = true;
      setTimeout(() => { suppressNextPillClick = false; }, 250);
      if (commitReorder && changed) {
        saveDomPillOrder();
        exitPillReorderMode();
        try {
          document.dispatchEvent(new CustomEvent('felt:activity-reordered', {
            detail: { sameRow: endRowIdx === startRowIdx, crossRow: endRowIdx !== startRowIdx },
          }));
        } catch (_) {}
      }
    } else {
      const didMouseScrollDrag = Boolean(
        activeScrollDrag && activeScrollDrag.rowEl === rowEl && activeScrollDrag.hasDragged
      );
      const rowScrollDelta = rowEl ? Math.abs((rowEl.scrollLeft || 0) - (startRowScrollLeft || 0)) : 0;
      if (scrolled || didMouseScrollDrag || rowScrollDelta > 2 || (pointerType === 'touch' && moved)) {
        suppressNextPillClick = true;
        setTimeout(() => { suppressNextPillClick = false; }, 180);
      }
    }
  }

  window.addEventListener('pointerup', () => finishPillDrag(true));
  window.addEventListener('pointercancel', () => finishPillDrag(false));

  // Trykk utenfor aktivitetspillene avslutter ristende omsorteringsmodus
  document.addEventListener('pointerdown', (e) => {
    if (isPillReordering && !activityGrid.contains(e.target)) {
      exitPillReorderMode();
    }
  }, true);

  // Støtt også HTML5 dra-og-slepp på PC-mus (både på piller og på tomme/åpne rader)
  let html5DragFrom = null;
  let html5DragFromRow = 0;
  activityGrid.addEventListener('dragstart', (e) => {
    stopActiveScrollDrag();
    if (
      (dragState && dragState.pointerType && dragState.pointerType !== 'mouse') ||
      lastPointerType !== 'mouse'
    ) {
      e.preventDefault();
      return;
    }
    const btn = e.target.closest('.felt-act-btn');
    if (!btn || btn.classList.contains('is-register-direct')) return;
    html5DragFrom = Number(btn.dataset.feltActIdx);
    html5DragFromRow = Number(btn.closest('.felt-activity-row')?.dataset.feltRow ?? 0);
    btn.classList.add('is-dragging');
    e.dataTransfer?.setData('text/plain', String(html5DragFrom));
  });
  activityGrid.addEventListener('dragover', (e) => {
    if (html5DragFrom === null) return;
    const btn = e.target.closest('.felt-act-btn');
    const rowEl =
      e.target.closest('.felt-activity-row') ||
      e.target.closest('.felt-activity-row-wrap')?.querySelector('.felt-activity-row');
    if (!btn && !rowEl) return;
    e.preventDefault();
    activityGrid.querySelectorAll('.felt-act-btn.is-drop-target').forEach((el) => el.classList.remove('is-drop-target'));
    clearRowDropTargets();
    if (btn) {
      if (Number(btn.dataset.feltActIdx) !== html5DragFrom) {
        btn.classList.add('is-drop-target');
      }
    } else if (rowEl) {
      rowEl.classList.add('is-row-drop-target');
    }
  });
  activityGrid.addEventListener('drop', (e) => {
    if (html5DragFrom === null) return;
    const btn = e.target.closest('.felt-act-btn');
    const rowEl =
      e.target.closest('.felt-activity-row') ||
      e.target.closest('.felt-activity-row-wrap')?.querySelector('.felt-activity-row');
    if (!btn && !rowEl) return;
    e.preventDefault();
    const fromIdx = html5DragFrom;
    const fromRow = html5DragFromRow;
    html5DragFrom = null;
    html5DragFromRow = 0;
    clearRowDropTargets();
    suppressNextPillClick = true;
    setTimeout(() => { suppressNextPillClick = false; }, 120);
    let moved = false;
    if (btn) {
      const toIdx = Number(btn.dataset.feltActIdx);
      const toRow = Number(btn.closest('.felt-activity-row')?.dataset.feltRow ?? 0);
      moved = moveActivityPillToRow(fromIdx, fromRow, toRow, toIdx);
    } else if (rowEl) {
      const toRow = Number(rowEl.dataset.feltRow ?? 0);
      moved = moveActivityPillToRow(fromIdx, fromRow, toRow, null);
    }
    if (moved && isPillReordering) {
      exitPillReorderMode();
    }
  });
  activityGrid.addEventListener('dragend', () => {
    html5DragFrom = null;
    html5DragFromRow = 0;
    clearRowDropTargets();
    activityGrid.querySelectorAll('.felt-act-btn').forEach((el) => {
      el.classList.remove('is-dragging', 'is-drop-target');
    });
  });

  // ------------------------------------------------------------------
  // 10. Synkronisering med ekte tilstand
  // ------------------------------------------------------------------
  function setCountValue(nextVal) {
    if (!dom.countInput) return;
    if (dom.countUnknownCheckbox && dom.countUnknownCheckbox.checked) {
      dom.countUnknownCheckbox.checked = false;
      dom.countUnknownCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const clean = Math.max(1, Math.min(99999, parseInt(nextVal, 10) || 1));
    dom.countInput.value = String(clean);
    delete dom.countInput.dataset.isDefault;
    dom.countInput.dispatchEvent(new Event('input', { bubbles: true }));
    syncAll();
  }

  function syncNavAndLabels() {
    bottomNav.querySelector('[data-felt-nav-label="fellestur"]').textContent = t('main.nav.fellestur');
    bottomNav.querySelector('[data-felt-nav-label="list"]').textContent = t('felt.nav.list');
    bottomNav.querySelector('[data-felt-nav-label="send_short"]').textContent = t('felt.nav.send_short');
    const snakkLbl = bottomNav.querySelector('[data-felt-nav-label="snakk"]');
    if (snakkLbl) snakkLbl.textContent = t('felt.nav.snakk');
    if (fellesturNavTab) {
      const offline = typeof isOfflineMode === 'function' && isOfflineMode();
      const aktivTur = !!hentAktivFellestur();
      const navn = t('main.nav.fellestur');
      fellesturNavTab.classList.toggle('is-offline-disabled', offline);
      fellesturNavTab.classList.toggle('is-fellestur-active', aktivTur);
      if (!aktivTur) fellesturNavTab.classList.remove('is-fellestur-ended');
      fellesturNavTab.setAttribute('aria-disabled', offline ? 'true' : 'false');
      if (offline) {
        fellesturNavTab.title = t('main.nav.unavailable_offline_title', { navn });
      } else {
        fellesturNavTab.removeAttribute('title');
      }
    }
    syncFellesturBadge();
    bottomNav.querySelector('[data-felt-nav-label="menu"]').textContent = t('felt.nav.menu');

    const hand = getCurrentHand();
    document.body.dataset.hand = hand;
    handBtn.textContent = hand === 'left' ? 'V' : 'H';
    handBtn.classList.toggle('is-active', hand === 'left');
    handBtn.title = `${t('felt.menu.hand')}: ${hand === 'left' ? t('felt.menu.hand_left') : t('felt.menu.hand_right')}`;

    const isDark = !document.body.classList.contains('theme-light');
    themeBtn.classList.toggle('is-active', isDark);
    themeBtn.innerHTML = isDark
      ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>'
      : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';

    const locChangeBtn = document.getElementById('loc-change-btn');
    if (locChangeBtn) locChangeBtn.textContent = t('felt.site.change');

    emptySiteCard.querySelector('#felt-site-empty-text').textContent = isPrivateOnlySpeciesGroup()
      ? t('felt.site.none_private')
      : t('felt.site.none');
    if (miniMapSpinnerText) {
      miniMapSpinnerText.textContent = t('felt.site.loading');
    }
    kbHideBtn.title = t('felt.kb.hide');
    kbHideBtn.setAttribute('aria-label', t('felt.kb.hide'));
    const voiceConfirmLbl = t('felt.voice.confirm_species');
    voiceConfirmBtn.title = voiceConfirmLbl;
    voiceConfirmBtn.setAttribute('aria-label', voiceConfirmLbl);

    thumbKbWrap.querySelector('#felt-kb-lbl-w').textContent = t('felt.kb.width_short');
    thumbKbWrap.querySelector('#felt-kb-lbl-h').textContent = t('felt.kb.height_short');
    thumbKbWrap.querySelector('#felt-kb-space-btn').textContent = t('felt.kb.space');
    thumbKbWrap.querySelector('#felt-kb-enter-btn').textContent = t('felt.kb.next');
    const osKbBtn = thumbKbWrap.querySelector('#felt-kb-os-btn');
    if (osKbBtn) {
      const sysLbl = t('felt.kb.use_system');
      osKbBtn.title = sysLbl;
      osKbBtn.setAttribute('aria-label', sysLbl);
    }
    const kbCloseBtn = thumbKbWrap.querySelector('#felt-kb-close-btn');
    if (kbCloseBtn) {
      const closeLbl = t('common.close');
      kbCloseBtn.textContent = closeLbl;
      kbCloseBtn.title = closeLbl;
      kbCloseBtn.setAttribute('aria-label', closeLbl);
    }
    kbResizeHandle.title = t('felt.kb.resize_title');
  }

  function syncLocationVisibility() {
    const rawName = (dom.placeInput && dom.placeInput.value.trim()) || '';
    const hasLocation = !!rawName;
    emptySiteCard.style.display = hasLocation ? 'none' : 'flex';
    if (locPinned) {
      locPinned.style.display = hasLocation ? 'flex' : 'none';
      if (hasLocation) {
        const geo = resolveSelectedSiteGeo();
        const siteColor = resolveSiteColor(geo);
        locPinned.style.setProperty('--felt-pinned-site-color', siteColor);
        const pinnedNameEl = locPinned.querySelector('#loc-pinned-name');
        if (pinnedNameEl) {
          const isPrivate = Boolean(
            geo?.isPrivate ||
            appState.currentPlaceCoords?.isPrivate,
          );
          pinnedNameEl.textContent = isPrivate && !/\(Privat\)\s*$/i.test(rawName)
            ? `${rawName} (Privat)`
            : rawName;
        }
      } else {
        locPinned.style.removeProperty('--felt-pinned-site-color');
      }
    }
    if (activeSheetKind === 'site' && hasLocation && locSection && locSection.style.display === 'none') {
      closeSheet();
    }
  }

  function syncCountUI() {
    const hasSpecies = !!appState.selectedSpecies;
    const unknown = !!(dom.countUnknownCheckbox && dom.countUnknownCheckbox.checked);
    const estimated = !!(dom.countEstimatedCheckbox && dom.countEstimatedCheckbox.checked);
    const rawCount = parseInt(dom.countInput?.value, 10);
    const countNum = Number.isFinite(rawCount) && rawCount > 0 ? rawCount : 0;
    const displayCount = countNum > 0 ? countNum : 1;
    const isDefaultCount = dom.countInput?.dataset?.isDefault === 'true';

    countCockpit.classList.toggle('is-disabled', !hasSpecies);
    countCockpit.classList.toggle('needs-attention', hasSpecies && !unknown && (isDefaultCount || countNum <= 0));

    countTitle.textContent = t('felt.count.heading');
    if (!hasSpecies) {
      countStatus.textContent = '';
    } else if (unknown) {
      countStatus.textContent = t('felt.count.unknown');
    } else if (isDefaultCount || countNum <= 0) {
      countStatus.textContent = t('felt.count.hint_required');
    } else {
      countStatus.textContent = estimated ? `${t('felt.count.ca_short')} ${countNum}` : String(countNum);
    }

    countCockpit.querySelector('#felt-count-val').textContent = unknown
      ? '–'
      : estimated
        ? `~${displayCount}`
        : String(displayCount);

    caBtn.textContent = t('felt.count.ca_short');
    caBtn.classList.toggle('is-active', estimated);
    caBtn.setAttribute('aria-pressed', String(estimated));
    caBtn.title = t('index.count_estimated_title');

    countCockpit.querySelectorAll('[data-felt-count]').forEach((btn) => {
      const v = Number(btn.dataset.feltCount);
      btn.classList.toggle('is-active', !unknown && countNum === v);
    });
  }

  let renderedActivitySig = '';
  let renderedActivityGid = '';

  function syncActivityUI() {
    const hasLocation = !!(dom.placeInput && dom.placeInput.value.trim());
    const hasSpecies = !!appState.selectedSpecies;
    const unknown = !!(dom.countUnknownCheckbox && dom.countUnknownCheckbox.checked);
    const countOk = unknown || (parseInt(dom.countInput?.value, 10) > 0);
    const ready = hasSpecies && countOk;

    const gid = getActiveSpeciesGroupId();
    const hasActivities = gid === '8'
      ? true
      : Array.isArray(appState.groupLists?.activities)
        ? appState.groupLists.activities.length > 0
        : dom.activitySelect
          ? Array.from(dom.activitySelect.options).some((o) => o && String(o.value || '').trim() !== '')
          : true;

    activityBlock.classList.toggle('is-disabled', !ready);
    moreActBtn.hidden = !hasActivities;
    moreActBtn.disabled = !ready || !hasActivities;

    activityTitle.textContent = hasActivities ? t('felt.activity.heading') : t('felt.register.heading');
    if (!hasSpecies) {
      activityHint.textContent = t('felt.submit.pick_species');
    } else if (!hasLocation) {
      activityHint.textContent = t('felt.submit.pick_location');
    } else {
      const spName = speciesDisplayName(appState.selectedSpecies);
      activityHint.textContent = t('felt.activity.tap_to_register', { art: spName });
    }

    if (!hasActivities) {
      const regLabel = t('felt.register.btn');
      const sig = `none:${gid}:${regLabel}`;
      if (sig === renderedActivitySig) {
        activityGrid.querySelectorAll('.felt-activity-row').forEach((rowEl) => {
          oppdaterRullehint(rowEl);
          syncActivityRowScrollIndicator(rowEl);
        });
        return;
      }
      renderedActivitySig = sig;
      renderedActivityGid = gid;
      const safeRegLabel = escapeHtml(regLabel);
      activityGrid.innerHTML = `
        <div class="felt-activity-row-wrap" data-felt-row-wrap="0">
          <div class="felt-activity-row" data-felt-row="0">
            <button type="button" draggable="false" class="felt-act-btn is-register-direct" data-felt-act-idx="0" data-felt-act-val="" data-felt-act-nb="" title="${safeRegLabel}">${safeRegLabel}</button>
          </div>
          <div class="felt-activity-scroll-track" data-felt-row-track="0" aria-hidden="true" hidden>
            <div class="felt-activity-scroll-thumb" data-felt-row-thumb="0"></div>
          </div>
        </div>
      `;
      activityGrid.querySelectorAll('.felt-activity-row').forEach((rowEl) => setupActivityRowScroll(rowEl));
      return;
    }

    const pills = loadActivityPills(gid, appState.groupMeta?.defaultPills || null);
    const decorated = pills.map((p, idx) => {
      const labelNb = p.label ?? '';
      const translated = activityDisplayName(labelNb);
      const short = (p.short || '').trim();
      const display = short || translated;
      return { p, idx, labelNb, translated, display, isShort: display.length <= 3 };
    });

    const customRow1Count = loadActivityRow1Count(gid);
    let rows;
    if (customRow1Count !== null) {
      const split = Math.max(0, Math.min(decorated.length, customRow1Count));
      rows = enforceMaxPerRow([decorated.slice(0, split), decorated.slice(split)], MAX_ACTIVITY_PILLS_PER_ROW);
    } else if (decorated.length > 8) {
      const split = Math.floor(decorated.length / 2);
      rows = enforceMaxPerRow([decorated.slice(0, split), decorated.slice(split)], MAX_ACTIVITY_PILLS_PER_ROW);
    } else {
      const balanced = splitPillsIntoBalancedRows(decorated);
      if (balanced.length === 0) {
        rows = [[], []];
      } else if (balanced.length === 1) {
        rows = [[], balanced[0]];
      } else if (balanced.length === 2) {
        rows = balanced;
      } else {
        rows = [balanced.slice(0, -1).flat(), balanced[balanced.length - 1]];
      }
      rows = enforceMaxPerRow(rows, MAX_ACTIVITY_PILLS_PER_ROW);
    }

    const moreLabel = t('felt.activity.more_full');
    moreActBtn.textContent = moreLabel;
    moreActBtn.title = moreLabel;

    const dropHintRaw = t('felt.activity.drop_here');
    const configureLabelRaw = t('felt.activity.configure_aria');
    const sig = `${gid}:${customRow1Count ?? 'auto'}:${dropHintRaw}:${configureLabelRaw}:${rows
      .map((row) => row.map((item) => `${item.idx}:${item.p.value ?? ''}:${item.labelNb}:${item.display}`).join(','))
      .join('|')}`;
    if (sig === renderedActivitySig) {
      activityGrid.querySelectorAll('.felt-activity-row').forEach((rowEl) => {
        oppdaterRullehint(rowEl);
        syncActivityRowScrollIndicator(rowEl);
      });
      return;
    }

    const prevScrollLefts = gid === renderedActivityGid
      ? Array.from(activityGrid.querySelectorAll('.felt-activity-row')).map((r) => r.scrollLeft || 0)
      : [];
    renderedActivitySig = sig;
    renderedActivityGid = gid;

    const dropHintText = escapeHtml(dropHintRaw);
    const configureLabel = escapeHtml(configureLabelRaw);
    const addHref = `/aktivitetsknappar.html?gruppe=${encodeURIComponent(gid)}&fra=rapport`;
    activityGrid.innerHTML = rows
      .map(
        (row, rowIdx) => `
          <div class="felt-activity-row-wrap" data-felt-row-wrap="${rowIdx}">
            <div class="felt-activity-row${row.length === 0 ? ' is-empty-row' : ''}" data-felt-row="${rowIdx}">
              ${
                row.length === 0
                  ? `<span class="felt-activity-drop-hint">${dropHintText}</span>`
                  : row
                      .map(
                        ({ p, idx, labelNb, translated, display, isShort }) =>
                          `<button type="button" draggable="false" class="felt-act-btn${isShort ? ' is-short-pill' : ''}" data-felt-act-idx="${idx}" data-felt-act-val="${escapeHtml(p.value ?? '')}" data-felt-act-nb="${escapeHtml(labelNb)}" title="${escapeHtml(translated)}">${escapeHtml(display)}</button>`
                      )
                      .join('')
              }
              <a href="${addHref}" class="felt-act-add-btn" data-felt-row-add="${rowIdx}" draggable="false" aria-label="${configureLabel}" title="${configureLabel}">+</a>
            </div>
            <div class="felt-activity-scroll-track" data-felt-row-track="${rowIdx}" aria-hidden="true" hidden>
              <div class="felt-activity-scroll-thumb" data-felt-row-thumb="${rowIdx}"></div>
            </div>
          </div>
        `
      )
      .join('');
    activityGrid.querySelectorAll('.felt-activity-row').forEach((rowEl, rowIdx) => {
      if (prevScrollLefts[rowIdx]) {
        rowEl.scrollLeft = prevScrollLefts[rowIdx];
      }
      setupActivityRowScroll(rowEl);
    });
  }

  let renderedStageSig = '';
  let stageHtml5DragFrom = null;
  let stageHtml5DragFromRow = 0;

  function isPlantStagePillsMode() {
    return getActiveSpeciesGroupId() === '1';
  }

  function syncStagePillsUI(disabled) {
    if (!stageGrid) return;
    const gid = getActiveSpeciesGroupId();
    const pills = loadStagePills(gid);
    const customRow1Count = loadStageRow1Count(gid);
    const decorated = pills.map((p, idx) => {
      const labelNb = ageBokmalName(p.label ?? '');
      const translated = ageDisplayName(labelNb);
      const short = (p.short || '').trim();
      const display = short || translated;
      return { p, idx, labelNb, translated, display, isShort: display.length <= 3 };
    });
    // Bruk éi enkelt horisontalt rullbar rad side om side med kjønnssymbola
    const orderedRows = splitPillsIntoTwoRows(decorated, customRow1Count, MAX_ACTIVITY_PILLS_PER_ROW);
    const singleRow = [...orderedRows[0], ...orderedRows[1]];
    const dropHintRaw = t('felt.activity.drop_here');
    const configureLabelRaw = t('felt.stage.configure_aria');
    const sig = `single:${gid}:${customRow1Count ?? 'auto'}:${dropHintRaw}:${configureLabelRaw}:${singleRow
      .map((item) => `${item.idx}:${item.p.value ?? ''}:${item.labelNb}:${item.display}`)
      .join(',')}`;

    stageGrid.classList.toggle('is-disabled', disabled);
    stageGrid.setAttribute('aria-label', t('felt.stage.heading'));

    if (sig !== renderedStageSig) {
      const prevScrollLeft = stageGrid.querySelector('.felt-activity-row')?.scrollLeft || 0;
      renderedStageSig = sig;
      const configureLabel = escapeHtml(configureLabelRaw);
      const addHref = `/aktivitetsknappar.html?modus=stadium&gruppe=${encodeURIComponent(gid)}&fra=rapport`;
      stageGrid.innerHTML = `
        <div class="felt-activity-row-wrap" data-felt-stage-row-wrap="0">
          <div class="felt-activity-row felt-stage-row" data-felt-stage-row="0">
            ${singleRow
              .map(
                ({ p, idx, labelNb, translated, display, isShort }) =>
                  `<button type="button" draggable="true" class="felt-quick-pill felt-stage-btn${isShort ? ' is-short-pill' : ''}" data-felt-stage-idx="${idx}" data-felt-stage-val="${escapeHtml(p.value ?? '')}" data-felt-stage-nb="${escapeHtml(labelNb)}" title="${escapeHtml(translated)}" aria-pressed="false">${escapeHtml(display)}</button>`
              )
              .join('')}
            <a href="${addHref}" class="felt-act-add-btn felt-stage-add-btn" data-felt-stage-add="0" draggable="false" aria-label="${configureLabel}" title="${configureLabel}">+</a>
          </div>
          <div class="felt-activity-scroll-track" data-felt-stage-track="0" aria-hidden="true" hidden>
            <div class="felt-activity-scroll-thumb" data-felt-stage-thumb="0"></div>
          </div>
        </div>
      `;
      const rowEl = stageGrid.querySelector('.felt-activity-row');
      if (rowEl) {
        if (prevScrollLeft) rowEl.scrollLeft = prevScrollLeft;
        setupActivityRowScroll(rowEl);
      }
    }

    const activeNb = ageBokmalName(dom.ageSelect?.value || '');
    stageGrid.querySelectorAll('[data-felt-stage-nb]').forEach((btn) => {
      const active = Boolean(activeNb) && btn.dataset.feltStageNb === activeNb;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
      btn.disabled = disabled;
    });
    stageGrid.querySelectorAll('.felt-activity-row').forEach((rowEl) => {
      oppdaterRullehint(rowEl);
      syncActivityRowScrollIndicator(rowEl);
    });
  }

  function moveStagePillToRow(fromIndex, fromRow, toRow, targetIndex = null) {
    const gid = getActiveSpeciesGroupId();
    const current = loadStagePills(gid);
    if (fromIndex < 0 || fromIndex >= current.length) return false;
    const rowEls = Array.from(stageGrid.querySelectorAll('.felt-activity-row'));
    const currentRow0Count = rowEls[0] ? rowEls[0].querySelectorAll('.felt-stage-btn').length : 0;

    if (targetIndex !== null && targetIndex >= 0 && targetIndex < current.length) {
      if (fromIndex === targetIndex && fromRow === toRow) return false;
      const next = current.slice();
      const [moved] = next.splice(fromIndex, 1);
      next.splice(targetIndex, 0, moved);
      let nextRow0Count = currentRow0Count;
      if (fromRow === 0 && toRow === 1) nextRow0Count = Math.max(0, currentRow0Count - 1);
      else if (fromRow === 1 && toRow === 0) nextRow0Count = Math.min(next.length, currentRow0Count + 1);
      const minRow0 = Math.max(0, next.length - MAX_ACTIVITY_PILLS_PER_ROW);
      nextRow0Count = Math.min(MAX_ACTIVITY_PILLS_PER_ROW, Math.max(minRow0, nextRow0Count));
      saveStagePills(next, gid);
      saveStageRow1Count(nextRow0Count, gid);
      syncAll();
      return true;
    }

    const row0Items = current.slice(0, currentRow0Count);
    const row1Items = current.slice(currentRow0Count);
    let moved;
    if (fromRow === 0 && fromIndex < row0Items.length) {
      if (toRow === 1 && row1Items.length >= MAX_ACTIVITY_PILLS_PER_ROW) return false;
      [moved] = row0Items.splice(fromIndex, 1);
    } else if (fromIndex >= currentRow0Count) {
      if (toRow === 0 && row0Items.length >= MAX_ACTIVITY_PILLS_PER_ROW) return false;
      [moved] = row1Items.splice(fromIndex - currentRow0Count, 1);
    } else {
      return false;
    }
    if (toRow === 0) row0Items.push(moved);
    else row1Items.push(moved);

    const [clampedRow0, clampedRow1] = enforceMaxPerRow([row0Items, row1Items], MAX_ACTIVITY_PILLS_PER_ROW);
    saveStagePills([...clampedRow0, ...clampedRow1], gid);
    saveStageRow1Count(clampedRow0.length, gid);
    syncAll();
    return true;
  }

  function syncAttributesAndRail() {
    const hasSpecies = !!appState.selectedSpecies;
    const disabled = !hasSpecies;
    const plantStageMode = isPlantStagePillsMode();

    attrRow.classList.toggle('is-stage-pills-mode', plantStageMode);
    let hasAges = false;

    if (plantStageMode) {
      if (ageColEl) ageColEl.hidden = false;
      ageScrollEl.hidden = true;
      if (ageScrollTrack) ageScrollTrack.hidden = true;
      if (stageGrid) stageGrid.hidden = false;
      syncStagePillsUI(disabled);
      hasAges = true;
    } else {
      if (stageGrid) stageGrid.hidden = true;
      syncAgePillButtons();

      const ageVal = dom.ageSelect?.value || '';
      const ageButtons = ageScrollEl.querySelectorAll('[data-felt-age]');
      hasAges = ageButtons.length > 0;
      if (ageColEl) ageColEl.hidden = !hasAges;
      ageScrollEl.hidden = !hasAges;
      ageButtons.forEach((btn) => {
        const val = btn.dataset.feltAge;
        const active = ageVal === val;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
        btn.disabled = disabled;
      });
      oppdaterRullehint(ageScrollEl);
      syncAgeScrollIndicator();
    }

    const spKey = getSelectedSpeciesKey();
    if (plantStageMode) {
      lastAgeScrollSpeciesKey = spKey;
    } else if (!spKey) {
      lastAgeScrollSpeciesKey = '';
    } else if (spKey !== lastAgeScrollSpeciesKey) {
      lastAgeScrollSpeciesKey = spKey;
      if (suppressNextAgeScrollAnim) {
        suppressNextAgeScrollAnim = false;
      } else {
        queueAgeScrollAnim('intro');
      }
    } else if (pendingAgeScrollAnim && isAgeScrollVisible()) {
      onAgeScrollMaybeVisible();
    }

    const genderVal = dom.genderSelect?.value || '';
    const genderOptions = dom.genderSelect
      ? Array.from(dom.genderSelect.options).filter((o) => o && String(o.value || '').trim() !== '')
      : [];
    if (genderGroupEl) {
      const availableVals = new Set(genderOptions.map((o) => o.value));
      EXTRA_GENDER_QUICK_PILLS.forEach((g) => {
        const existing = genderGroupEl.querySelector(`[data-felt-gender="${g.value}"]`);
        if (availableVals.has(g.value)) {
          if (!existing) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'felt-quick-pill is-gender-pill';
            btn.dataset.feltGender = g.value;
            btn.setAttribute('aria-pressed', 'false');
            btn.innerHTML = `<span class="felt-sr-glyph" aria-hidden="true">${escapeHtml(g.srGlyph)}</span>${g.html}`;
            genderGroupEl.appendChild(btn);
          }
        } else if (existing) {
          existing.remove();
        }
      });
    }
    const hasPopulatedGenders = genderOptions.length > 0;
    let visibleGenderCount = 0;
    attrRow.querySelectorAll('[data-felt-gender]').forEach((btn) => {
      const val = btn.dataset.feltGender;
      const cfg = ALL_GENDER_QUICK_PILLS.find((g) => g.value === val);
      const label = cfg ? t(cfg.labelKey) : val;
      const opt = dom.genderSelect
        ? Array.from(dom.genderSelect.options).find((o) => o.value === val)
        : null;
      const shouldHide = hasPopulatedGenders ? !opt : (getActiveSpeciesGroupId() !== '8');
      btn.hidden = shouldHide;
      if (!shouldHide) visibleGenderCount += 1;
      const active = !shouldHide && genderVal === val;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.disabled = disabled || Boolean(opt && opt.disabled);
    });
    if (genderGroupEl) {
      genderGroupEl.hidden = visibleGenderCount === 0;
      genderGroupEl.dataset.genderCount = String(visibleGenderCount);
    }
    if (attrSep) {
      attrSep.hidden = plantStageMode || !(hasAges && visibleGenderCount > 0);
    }
    attrRow.hidden = !hasAges && visibleGenderCount === 0;

    // Artsgruppespesifikke ekstra-felt (f.eks. Fleire livsstadium for karplantar, Enhet og Metode)
    const unitOptions = dom.unitSelect
      ? Array.from(dom.unitSelect.options).filter((o) => o && String(o.value || '').trim() !== '')
      : [];
    const methodOptions = dom.discoveryMethodSelect
      ? Array.from(dom.discoveryMethodSelect.options).filter((o) => o && String(o.value || '').trim() !== '')
      : [];
    const showStageMore = plantStageMode;
    const showUnit = unitOptions.length > 0;
    const showMethod = methodOptions.length > 0;
    if (groupExtraRow) {
      groupExtraRow.hidden = !showStageMore && !showUnit && !showMethod;
    }
    if (stageMoreBtn) {
      stageMoreBtn.hidden = !showStageMore;
      if (showStageMore) {
        const moreLabel = t('felt.stage.more_full');
        stageMoreBtn.textContent = moreLabel;
        stageMoreBtn.title = moreLabel;
        stageMoreBtn.setAttribute('aria-label', moreLabel);
        stageMoreBtn.disabled = disabled;
      }
    }
    if (unitBtn) {
      unitBtn.hidden = !showUnit;
      if (showUnit) {
        const unitVal = dom.unitSelect?.value || '';
        const selectedOpt = dom.unitSelect?.options?.[dom.unitSelect.selectedIndex];
        const selectedText = unitVal && selectedOpt ? (selectedOpt.textContent || '').trim() : '';
        const unitLabel = t('index.field.unit');
        unitBtn.innerHTML = selectedText
          ? `<span class="felt-ge-lbl">${escapeHtml(unitLabel)}:</span><span class="felt-ge-val">${escapeHtml(selectedText)}</span>`
          : `<span class="felt-ge-lbl">${escapeHtml(unitLabel)}</span><span class="felt-ge-caret" aria-hidden="true">▾</span>`;
        unitBtn.classList.toggle('has-value', Boolean(unitVal));
        unitBtn.title = selectedText ? `${unitLabel}: ${selectedText}` : unitLabel;
        unitBtn.setAttribute('aria-label', unitBtn.title);
        unitBtn.disabled = Boolean(dom.unitSelect?.disabled);
      }
    }
    if (methodBtn) {
      methodBtn.hidden = !showMethod;
      if (showMethod) {
        const methodVal = dom.discoveryMethodSelect?.value || '';
        const selectedOpt = dom.discoveryMethodSelect?.options?.[dom.discoveryMethodSelect.selectedIndex];
        const selectedText = methodVal && selectedOpt ? (selectedOpt.textContent || '').trim() : '';
        const methodLabel = t('index.field.method');
        methodBtn.innerHTML = selectedText
          ? `<span class="felt-ge-lbl">${escapeHtml(methodLabel)}:</span><span class="felt-ge-val">${escapeHtml(selectedText)}</span>`
          : `<span class="felt-ge-lbl">${escapeHtml(methodLabel)}</span><span class="felt-ge-caret" aria-hidden="true">▾</span>`;
        methodBtn.classList.toggle('has-value', Boolean(methodVal));
        methodBtn.title = selectedText ? `${methodLabel}: ${selectedText}` : methodLabel;
        methodBtn.setAttribute('aria-label', methodBtn.title);
        methodBtn.disabled = Boolean(dom.discoveryMethodSelect?.disabled);
      }
    }

    // Underart-knapp («ua.») i søkefeltet + sidefelt (Flere felt, Ukjent, Medobs og Flere)
    const subtaxaCb = document.getElementById('include-subtaxa');
    const subActive = Boolean(subtaxaCb && subtaxaCb.checked);
    const subLabel = t('felt.detail.subtaxa');
    subtaxaBtn.textContent = 'ua.';
    subtaxaBtn.title = subLabel;
    subtaxaBtn.setAttribute('aria-label', subLabel);
    subtaxaBtn.setAttribute('aria-pressed', String(subActive));
    subtaxaBtn.classList.toggle('has-value', subActive);

    const extraBtn = cockpitGrid.querySelector('#felt-btn-extra');
    const extraOpenBtnReal = document.getElementById('extra-fields-open-btn');
    const extraModalEl = document.getElementById('extra-fields-modal');
    const isExtraOpen = Boolean(extraModalEl && extraModalEl.style.display === 'flex');
    const extraCount = Number(extraOpenBtnReal?.dataset?.extraCount || 0);
    const hasExtra = Boolean(extraOpenBtnReal?.classList.contains('has-extra')) || extraCount > 0;
    const extraTitleEl = extraBtn.querySelector('#felt-extra-title');
    const extraBadgeEl = extraBtn.querySelector('#felt-extra-badge');
    if (extraTitleEl) {
      extraTitleEl.textContent = t('felt.detail.extra');
    }
    extraBtn.title = `${t('felt.detail.extra')}: ${t('felt.detail.extra_sub')}`;
    if (extraBadgeEl) {
      extraBadgeEl.hidden = !hasExtra;
      extraBadgeEl.textContent = extraCount > 0 ? String(extraCount) : '';
    }
    extraBtn.setAttribute('aria-expanded', String(isExtraOpen));
    extraBtn.classList.toggle('has-value', hasExtra);

    const FULL_MEDOBS_GROUP_IDS = new Set(['1', '4', '2', '3', '5']);
    const medobsBtn = cockpitGrid.querySelector('#felt-btn-medobs');
    const medobsLabel = FULL_MEDOBS_GROUP_IDS.has(getActiveSpeciesGroupId())
      ? t('felt.detail.medobs_full')
      : t('felt.detail.medobs');
    const activeMedobsCount = loadMedobs().filter((m) => m && m.active && m.name).length;
    medobsBtn.textContent = activeMedobsCount > 0 ? `${medobsLabel} (${activeMedobsCount})` : medobsLabel;
    medobsBtn.classList.toggle('has-value', activeMedobsCount > 0);

    const showUnknown = loadAllowUnknownCount();
    unknownBtn.hidden = !showUnknown;
    if (showUnknown) {
      const isUnk = !!(dom.countUnknownCheckbox && dom.countUnknownCheckbox.checked);
      unknownBtn.textContent = t('felt.count.unknown');
      unknownBtn.classList.toggle('has-value', isUnk);
    }

    syncSearchCaretState();

    const countObs = (appState.observations || []).length;
    navListBadge.hidden = countObs === 0;
    navListBadge.textContent = String(countObs);
    syncFellesturBadge();
    if (activeSheetKind === 'list') {
      updateListSheetChrome();
    }
  }

  function syncSearchCaretState() {
    clearSearchBtn.hidden = !(dom.input && dom.input.value.trim().length > 0);
    const hasSelectedText = Boolean(
      dom.input &&
      dom.input.value.trim().length > 0 &&
      (appState.selectedSpecies || dom.input.classList.contains('species-selected'))
    );
    const voicePending = Boolean(hasVoiceConfirmPending() && hasSelectedText);
    if (hasVoiceConfirmPending() && !hasSelectedText) {
      clearVoiceConfirmState();
    }
    voiceConfirmBtn.hidden = !voicePending;
    document.body.classList.toggle('felt-voice-confirm-open', voicePending);

    if (dom.input && dom.input.dataset.pendingClear === 'true') {
      caretModeActive = false;
    }
    const isSpeciesMarked = Boolean(
      dom.input &&
      !caretModeActive &&
      (dom.input.dataset.pendingClear === 'true' ||
        appState.selectedSpecies ||
        dom.input.classList.contains('species-selected'))
    );
    searchCaret.hidden = isSpeciesMarked;
    if (dom.input) {
      dom.input.classList.toggle(
        'is-marked',
        Boolean(dom.input.dataset.pendingClear === 'true' && dom.input.value.trim().length > 0)
      );
    }
    syncCaretPosition();
  }

  function syncAll() {
    syncNavAndLabels();
    syncLocationVisibility();
    syncMiniMap();
    syncCountUI();
    syncActivityUI();
    syncAttributesAndRail();
    syncCockpitScrollIndicator();
  }

  // ------------------------------------------------------------------
  // 11. Bunn-ark for 123-tallpad, alle aktiviteter, alder, kjønn og meny
  // ------------------------------------------------------------------
  function openNumpadSheet() {
    let buffer = dom.countInput?.value || '1';
    let fresh = true;
    const allowUnk = loadAllowUnknownCount();

    const html = `
      <div class="felt-numpad-wrap">
        <div class="felt-numpad-display">
          <span style="font-size:12px;color:var(--felt-ink-muted);font-weight:600;">${escapeHtml(t('felt.count.label'))}</span>
          <span class="felt-numpad-val" id="felt-np-val">${escapeHtml(buffer)}</span>
        </div>
        <div class="felt-numpad-grid">
          ${['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK']
            .map((k) => `<button type="button" class="felt-numpad-key${k === 'OK' ? ' is-ok' : ''}" data-np="${k}">${k}</button>`)
            .join('')}
        </div>
        <button type="button" class="felt-chip-btn${dom.countEstimatedCheckbox?.checked ? ' is-active' : ''}" id="felt-np-est">${escapeHtml(dom.countEstimatedCheckbox?.checked ? t('felt.count.estimated_active') : t('felt.count.estimated_toggle'))}</button>
        ${allowUnk ? `<button type="button" class="felt-chip-btn${dom.countUnknownCheckbox?.checked ? ' is-active' : ''}" id="felt-np-unk">${escapeHtml(dom.countUnknownCheckbox?.checked ? t('felt.count.unknown_active') : t('felt.count.unknown_toggle'))}</button>` : ''}
      </div>
    `;

    openCustomSheet('numpad', t('felt.count.numpad_title'), html, (body) => {
      const valEl = body.querySelector('#felt-np-val');
      body.querySelectorAll('[data-np]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const k = btn.dataset.np;
          if (k === 'OK') {
            setCountValue(buffer);
            closeSheet();
            return;
          }
          if (k === '⌫') {
            buffer = fresh ? '' : buffer.slice(0, -1);
            fresh = false;
          } else {
            buffer = fresh ? k : `${buffer}${k}`.slice(0, 5);
            fresh = false;
          }
          valEl.textContent = buffer || '0';
        });
      });

      const estBtn = body.querySelector('#felt-np-est');
      if (estBtn && dom.countEstimatedCheckbox) {
        estBtn.addEventListener('click', () => {
          dom.countEstimatedCheckbox.checked = !dom.countEstimatedCheckbox.checked;
          dom.countEstimatedCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
          estBtn.classList.toggle('is-active', dom.countEstimatedCheckbox.checked);
          estBtn.textContent = dom.countEstimatedCheckbox.checked ? t('felt.count.estimated_active') : t('felt.count.estimated_toggle');
          syncAll();
        });
      }

      const unkBtn = body.querySelector('#felt-np-unk');
      if (unkBtn && dom.countUnknownCheckbox) {
        unkBtn.addEventListener('click', () => {
          dom.countUnknownCheckbox.checked = !dom.countUnknownCheckbox.checked;
          dom.countUnknownCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
          syncAll();
          closeSheet();
        });
      }
    });
  }

  async function openActivitiesSheet() {
    const sel = dom.activitySelect;
    if (!sel) return;

    // Dersom #activity av en eller annen grunn ikke er fylt ennå, last full liste for aktiv artsgruppe
    if (sel.options.length <= 1) {
      try {
        const gid = getActiveSpeciesGroupId();
        let list = [];
        if (gid !== '8' && typeof apiModule.loadSpeciesGroupLists === 'function') {
          const groupLists = await apiModule.loadSpeciesGroupLists(gid);
          list = Array.isArray(groupLists?.activities) ? groupLists.activities : [];
        } else if (typeof apiModule.loadActivities === 'function') {
          list = await apiModule.loadActivities();
        }
        if (Array.isArray(list) && list.length > 0) {
          sel.innerHTML = '';
          const noneOpt = document.createElement('option');
          noneOpt.value = '';
          noneOpt.textContent = t('index.common.not_specified');
          sel.appendChild(noneOpt);
          list.forEach((a) => {
            const opt = document.createElement('option');
            opt.value = a.value;
            opt.dataset.canonicalLabel = a.label;
            if (a.group) opt.dataset.activityGroup = a.group;
            opt.textContent = activityDisplayName(a.label);
            sel.appendChild(opt);
          });
        }
      } catch {
        // Vis det som allerede finnes i #activity
      }
    }

    const options = Array.from(sel.options).map((opt, idx) => ({
      idx,
      value: opt.value,
      canonical: opt.dataset?.canonicalLabel || activityBokmalName((opt.textContent || '').trim()),
      label: opt.textContent?.trim() || '',
      group: opt.dataset?.activityGroup || '',
    }));

    let lastGroup = '';
    const html = `
      <div class="felt-option-list" id="felt-all-activities-list">
        ${options
          .map((o) => {
            let heading = '';
            if (o.group && o.group !== lastGroup) {
              lastGroup = o.group;
              const groupKey = `felt.activity.group.${o.group}`;
              const groupLabel = t(groupKey);
              if (groupLabel && groupLabel !== groupKey) {
                heading = `<div class="felt-option-group-head" data-act-group="${escapeHtml(o.group)}">${escapeHtml(groupLabel)}</div>`;
              }
            }
            return `${heading}
              <button type="button" class="felt-option-btn" data-act-idx="${o.idx}" data-act-val="${escapeHtml(o.value)}" data-act-nb="${escapeHtml(o.canonical)}">
                <span>${escapeHtml(o.label)}</span>
                <span class="felt-option-sub">→</span>
              </button>`;
          })
          .join('')}
      </div>
    `;
    openCustomSheet(
      'activity',
      t('felt.activity.sheet_commit_title'),
      html,
      (body) => {
        body.querySelectorAll('[data-act-idx]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const val = btn.dataset.actVal;
            const nb = btn.dataset.actNb;
            closeSheet();
            commitWithActivityOption(val, nb);
          });
        });
      },
      { tall: true }
    );
  }

  function openAgeSheet() {
    const selectEl = dom.ageSelect;
    if (!selectEl) return;
    const allOptions = Array.from(selectEl.options).map((opt, idx) => ({
      idx,
      value: opt.value,
      label: opt.textContent?.trim() || '',
      active: idx === selectEl.selectedIndex,
      disabled: opt.disabled,
    }));

    const html = `
      <div class="felt-age-sheet-wrap" id="felt-age-sheet-wrap">
        <div class="felt-chip-grid felt-age-other-grid">
          ${allOptions
            .map(
              (o) => `<button type="button" class="felt-chip-btn${o.active ? ' is-active' : ''}" data-sel-idx="${o.idx}" data-age-val="${escapeHtml(o.value)}" ${o.disabled ? 'disabled' : ''}>${escapeHtml(o.label)}</button>`
            )
            .join('')}
        </div>
      </div>
    `;
    openCustomSheet('age', t('felt.detail.age'), html, (body) => {
      body.querySelectorAll('[data-sel-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectEl.selectedIndex = Number(btn.dataset.selIdx);
          selectEl.dispatchEvent(new Event('change', { bubbles: true }));
          closeSheet();
        });
      });
    });
  }

  async function openStagesSheet() {
    const sel = dom.ageSelect;
    if (!sel) return;

    if (sel.options.length <= 1) {
      try {
        const gid = getActiveSpeciesGroupId();
        if (typeof apiModule.loadSpeciesGroupLists === 'function') {
          const groupLists = await apiModule.loadSpeciesGroupLists(gid);
          const stages = Array.isArray(groupLists?.stages) ? groupLists.stages : [];
          if (stages.length > 0) {
            sel.innerHTML = '';
            const noneOpt = document.createElement('option');
            noneOpt.value = '';
            noneOpt.textContent = t('index.common.not_specified');
            sel.appendChild(noneOpt);
            stages.forEach((s) => {
              const opt = document.createElement('option');
              opt.value = s.label;
              opt.dataset.canonicalLabel = s.label;
              opt.textContent = ageDisplayName(s.label);
              sel.appendChild(opt);
            });
          }
        }
      } catch {
        // Vis det som allereie finst i #age
      }
    }

    const options = Array.from(sel.options).map((opt, idx) => ({
      idx,
      value: opt.value,
      label: opt.textContent?.trim() || '',
      active: idx === sel.selectedIndex,
      disabled: opt.disabled,
    }));

    const html = `
      <div class="felt-option-list" id="felt-all-stages-list">
        ${options
          .map(
            (o) => `
              <button type="button" class="felt-option-btn${o.active ? ' is-active' : ''}" data-stage-idx="${o.idx}" data-stage-val="${escapeHtml(o.value)}" ${o.disabled ? 'disabled' : ''}>
                <span>${escapeHtml(o.label)}</span>
                <span class="felt-option-sub">${o.active ? '✓' : ''}</span>
              </button>
            `
          )
          .join('')}
      </div>
    `;

    openCustomSheet(
      'stage',
      t('felt.stage.sheet_title'),
      html,
      (body) => {
        body.querySelectorAll('[data-stage-idx]').forEach((btn) => {
          btn.addEventListener('click', () => {
            sel.disabled = false;
            sel.selectedIndex = Number(btn.dataset.stageIdx);
            sel.dispatchEvent(new Event('change', { bubbles: true }));
            closeSheet();
            syncAll();
          });
        });
      },
      { tall: true }
    );
  }

  function openGenderSheet() {
    const selectEl = dom.genderSelect;
    if (!selectEl) return;
    const options = Array.from(selectEl.options).map((opt, idx) => ({
      idx,
      label: opt.textContent?.trim() || '',
      active: idx === selectEl.selectedIndex,
      disabled: opt.disabled,
    }));

    const html = `
      <div class="felt-option-list felt-gender-list" id="felt-gender-list">
        ${options
          .map(
            (o) => `
              <button type="button" class="felt-option-btn${o.active ? ' is-active' : ''}" data-sel-idx="${o.idx}" ${o.disabled ? 'disabled' : ''}>
                <span>${escapeHtml(o.label)}</span>
                <span class="felt-option-sub">${o.active ? '✓' : ''}</span>
              </button>
            `
          )
          .join('')}
      </div>
    `;
    openCustomSheet('gender', t('felt.detail.gender'), html, (body) => {
      body.querySelectorAll('[data-sel-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectEl.selectedIndex = Number(btn.dataset.selIdx);
          selectEl.dispatchEvent(new Event('change', { bubbles: true }));
          closeSheet();
        });
      });
    });
  }

  function openSelectListSheet(kind, title, selectEl, listId, { tall = false } = {}) {
    if (!selectEl) return;
    const options = Array.from(selectEl.options).map((opt, idx) => ({
      idx,
      label: opt.textContent?.trim() || '',
      active: idx === selectEl.selectedIndex,
      disabled: opt.disabled,
    }));

    const html = `
      <div class="felt-option-list" id="${escapeHtml(listId)}">
        ${options
          .map(
            (o) => `
              <button type="button" class="felt-option-btn${o.active ? ' is-active' : ''}" data-sel-idx="${o.idx}" ${o.disabled ? 'disabled' : ''}>
                <span>${escapeHtml(o.label)}</span>
                <span class="felt-option-sub">${o.active ? '✓' : ''}</span>
              </button>
            `
          )
          .join('')}
      </div>
    `;
    openCustomSheet(
      kind,
      title,
      html,
      (body) => {
        body.querySelectorAll('[data-sel-idx]').forEach((btn) => {
          btn.addEventListener('click', () => {
            selectEl.disabled = false;
            selectEl.selectedIndex = Number(btn.dataset.selIdx);
            selectEl.dispatchEvent(new Event('change', { bubbles: true }));
            closeSheet();
          });
        });
      },
      { tall }
    );
  }

  function openUnitSheet() {
    openSelectListSheet('unit', t('index.field.unit'), dom.unitSelect, 'felt-unit-list', { tall: false });
  }

  function openDiscoveryMethodSheet() {
    openSelectListSheet('discovery-method', t('index.field.method'), dom.discoveryMethodSelect, 'felt-method-list', { tall: true });
  }

  function openMenuSheet({ forceOpen = false } = {}) {
    if (activeSheetKind === 'menu' && !sheetBackdrop.hidden) {
      if (forceOpen) {
        setActiveTab('menu');
        return;
      }
      closeSheet();
      return;
    }
    setActiveTab('menu');
    const aoStatusText = document.getElementById('ao-status-dot')?.textContent?.trim() || '';

    const menuIcon = (svgInner) =>
      `<span class="felt-option-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${svgInner}</svg></span>`;

    const overforBtn = document.getElementById('arbeidsliste-overfor');
    const hentBtn = document.getElementById('arbeidsliste-hent');
    const lokalBtn = document.getElementById('arbeidsliste-lokal');
    const offline = typeof isOfflineMode === 'function' && isOfflineMode();
    const aoNavn = t('main.nav.artsobservasjoner');

    const icons = {
      transfer: menuIcon('<path d="M17 17h2a4 4 0 0 0 .7-7.9A5.5 5.5 0 0 0 9 7.2 4 4 0 0 0 5.4 15"/><path d="M12 12v9"/><path d="m9 15 3-3 3 3"/>'),
      help: menuIcon('<circle cx="12" cy="12" r="9"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>'),
      tour: menuIcon('<circle cx="12" cy="12" r="9"/><path d="m10 8.5 5.5 3.5-5.5 3.5z"/>'),
      about: menuIcon('<circle cx="12" cy="12" r="9"/><path d="M12 16v-4"/><path d="M12 8h.01"/>'),
      alerts: menuIcon('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>'),
      account: menuIcon('<circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/>'),
      ao: '<span class="felt-option-icon" aria-hidden="true"><img src="/img/ao-favicon.png" width="18" height="18" alt="" class="felt-option-ao-img"></span>',
      settings: menuIcon('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>'),
    };

    const transferItemsHtml = [
      overforBtn && !overforBtn.hidden
        ? `<button type="button" class="felt-option-btn" id="felt-m-transfer-overfor">
             <span class="felt-option-main">${icons.transfer}<span>${escapeHtml(overforBtn.textContent?.trim() || t('index.arbeidsliste.overfor'))}</span></span>
             <span class="felt-option-sub">→</span>
           </button>`
        : '',
      hentBtn && !hentBtn.hidden
        ? `<button type="button" class="felt-option-btn" id="felt-m-transfer-hent">
             <span class="felt-option-main">${icons.transfer}<span>${escapeHtml(hentBtn.textContent?.trim() || t('index.arbeidsliste.hent'))}</span></span>
             <span class="felt-option-sub">→</span>
           </button>`
        : '',
      lokalBtn && !lokalBtn.hidden
        ? `<button type="button" class="felt-option-btn" id="felt-m-transfer-lokal">
             <span class="felt-option-main">${icons.transfer}<span>${escapeHtml(lokalBtn.textContent?.trim() || t('index.arbeidsliste.lokal'))}</span></span>
             <span class="felt-option-sub">→</span>
           </button>`
        : '',
    ].join('');

    const isNxMode = Boolean(document.body && document.body.classList.contains('nyttaar-mode-active'));
    const modePillEl = document.getElementById('mode-pill');
    const offlineToggleEl = document.getElementById('offline-mode-toggle');
    const readModeLabel = () => {
      const isAfter = localStorage.getItem('afterRegistrationMode') === '1';
      return isAfter ? t('main.mode.after') : t('main.mode.field');
    };
    const readNetLabel = () => {
      const raw = (offlineToggleEl?.dataset?.networkMode || localStorage.getItem('network_mode_v1') || 'hybrid').trim();
      if (raw === 'offline') return 'Offline';
      if (raw === 'online') return 'Online';
      return 'Hybrid';
    };
    const readNxScoreSub = () => {
      const duel = window.nyttaar?.getStatusData?.()?.duel;
      if (duel) return `${Number(duel.midthordland) || 0}–${Number(duel.resten) || 0} →`;
      return '→';
    };

    const nxMenuItemsHtml = isNxMode
      ? `
        <button type="button" id="felt-m-nyttaar" class="felt-option-btn is-nyttaar-highlight">
          <span class="felt-option-main"><span class="felt-option-icon" aria-hidden="true">🎇</span><span>${escapeHtml(t('nyttaar.menu_link_plain'))}</span></span>
          <span class="felt-option-sub">${escapeHtml(readNxScoreSub())}</span>
        </button>
        <button type="button" id="felt-m-mode-toggle" class="felt-option-btn">
          <span class="felt-option-main">${menuIcon('<path d="M3 8.5h14"/><path d="M13.5 4.5 17.5 8.5 13.5 12.5"/><path d="M21 15.5H7"/><path d="M10.5 11.5 6.5 15.5 10.5 19.5"/>')}<span>${escapeHtml(t('nyttaar.menu.mode_label'))}</span></span>
          <span class="felt-option-sub" id="felt-m-mode-val">${escapeHtml(readModeLabel())} ⇄</span>
        </button>
        <button type="button" id="felt-m-net-toggle" class="felt-option-btn">
          <span class="felt-option-main">${menuIcon('<circle cx="12" cy="12" r="9"/><path d="M2 12h20"/><path d="M12 3a15 15 0 0 1 0 18"/><path d="M12 3a15 15 0 0 0 0 18"/>')}<span>${escapeHtml(t('nyttaar.menu.network_label'))}</span></span>
          <span class="felt-option-sub" id="felt-m-net-val">${escapeHtml(readNetLabel())} ⇄</span>
        </button>
      `
      : '';

    // Sortert frå nedst til øvst: 1. Innstillingar, 2. Artsobservasjoner, 3. AO-konto, 4. Varsel, 5. Om (+ Hjelp og overføring)
    const html = `
      <div class="felt-option-list">
        <a href="/om.html" class="felt-option-btn">
          <span class="felt-option-main">${icons.about}<span>${escapeHtml(t('felt.menu.about'))}</span></span>
          <span class="felt-option-sub">→</span>
        </a>
        <a href="/help.html" id="felt-m-help" class="felt-option-btn">
          <span class="felt-option-main">${icons.help}<span>${escapeHtml(t('index.help_link'))}</span></span>
          <span class="felt-option-sub">→</span>
        </a>
        <button type="button" id="felt-m-tour" class="felt-option-btn">
          <span class="felt-option-main">${icons.tour}<span>${escapeHtml(t('tour.menu_item'))}</span></span>
          <span class="felt-option-sub">▶</span>
        </button>
        <a href="/varsler.html" class="felt-option-btn">
          <span class="felt-option-main">${icons.alerts}<span>${escapeHtml(t('index.varsler_link'))}</span></span>
          <span class="felt-option-sub">→</span>
        </a>
        <a href="/profil.html" class="felt-option-btn">
          <span class="felt-option-main">${icons.account}<span>${escapeHtml(t('felt.menu.account'))}</span></span>
          <span class="felt-option-sub">${escapeHtml(aoStatusText)} →</span>
        </a>
        <a href="/artsobservasjoner.html" id="felt-m-ao" class="felt-option-btn${offline ? ' is-offline-disabled' : ''}" aria-disabled="${offline ? 'true' : 'false'}"${offline ? ` title="${escapeHtml(t('main.nav.unavailable_offline_title', { navn: aoNavn }))}"` : ''}>
          <span class="felt-option-main">${icons.ao}<span>${escapeHtml(aoNavn)}</span></span>
          <span class="felt-option-sub">→</span>
        </a>
        ${transferItemsHtml}
        ${nxMenuItemsHtml}
        <a href="/settings.html" class="felt-option-btn">
          <span class="felt-option-main">${icons.settings}<span>${escapeHtml(t('settings.title'))}</span></span>
          <span class="felt-option-sub">→</span>
        </a>
      </div>
    `;

    openCustomSheet('menu', t('felt.sheet.menu_title'), html, (body) => {
      body.querySelector('#felt-m-nyttaar')?.addEventListener('click', () => {
        closeSheet();
        if (window.nyttaar && typeof window.nyttaar.openDashboard === 'function') {
          window.nyttaar.openDashboard();
        } else {
          window.location.assign('/nx/');
        }
      });
      body.querySelector('#felt-m-mode-toggle')?.addEventListener('click', () => {
        modePillEl?.click();
        const valEl = body.querySelector('#felt-m-mode-val');
        if (valEl) valEl.textContent = `${readModeLabel()} ⇄`;
      });
      body.querySelector('#felt-m-net-toggle')?.addEventListener('click', () => {
        offlineToggleEl?.click();
        const valEl = body.querySelector('#felt-m-net-val');
        if (valEl) valEl.textContent = `${readNetLabel()} ⇄`;
      });
      // Omvisinga bor i onboarding-tour.js; ho lyttar på denne hendinga (løs kopling).
      body.querySelector('#felt-m-tour')?.addEventListener('click', () => {
        closeSheet();
        document.dispatchEvent(new CustomEvent('kryss:start-tour'));
      });
      body.querySelector('#felt-m-ao')?.addEventListener('click', (e) => {
        if (typeof isOfflineMode === 'function' && isOfflineMode()) {
          e.preventDefault();
          e.stopPropagation();
          showOfflineNotAvailableDialog(
            t('main.offline_dialog.title'),
            t('main.offline_dialog.body', { navn: t('main.nav.artsobservasjoner') }),
          );
        }
      });
      body.querySelectorAll('a[href]').forEach((link) => {
        link.addEventListener('click', (e) => {
          const href = link.getAttribute('href');
          if (
            !href ||
            e.defaultPrevented ||
            (typeof e.button === 'number' && e.button !== 0) ||
            e.metaKey ||
            e.ctrlKey ||
            e.shiftKey ||
            e.altKey ||
            link.target === '_blank'
          ) {
            return;
          }
          e.preventDefault();
          closeSheet();
          // La nettlesaren teikna utan menyside før navigasjon, slik at
          // tilbake-skjermbiletet (bfcache) på Android ikkje blinkar med open meny.
          const navigate = () => {
            window.location.assign(href);
          };
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => {
              requestAnimationFrame(navigate);
            });
          } else {
            navigate();
          }
        });
      });
      body.querySelector('#felt-m-transfer-overfor')?.addEventListener('click', () => {
        closeSheet();
        overforBtn?.click();
      });
      body.querySelector('#felt-m-transfer-hent')?.addEventListener('click', () => {
        closeSheet();
        hentBtn?.click();
      });
      body.querySelector('#felt-m-transfer-lokal')?.addEventListener('click', () => {
        closeSheet();
        lokalBtn?.click();
      });
    }, { className: 'is-menu' });
    try {
      document.dispatchEvent(new CustomEvent('felt:sheet-opened', { detail: { kind: 'menu' } }));
    } catch { /* ignorer */ }
  }

  function toggleQuickTheme() {
    const isLight = document.body.classList.contains('theme-light');
    if (isLight) {
      document.body.classList.remove('theme-light', 'theme-clean');
      try { localStorage.setItem('ao_theme', 'dark'); } catch { /* ignorer */ }
    } else {
      document.body.classList.add('theme-light');
      document.body.classList.remove('theme-clean');
      try { localStorage.setItem('ao_theme', 'light'); } catch { /* ignorer */ }
    }
    if (typeof window.__syncThemeColor === 'function') {
      window.__syncThemeColor();
    }
    syncAll();
  }

  // ------------------------------------------------------------------
  // 12. Event-koblinger
  // ------------------------------------------------------------------
  handBtn.addEventListener('click', () => {
    setCurrentHand(getCurrentHand() === 'right' ? 'left' : 'right');
    syncAll();
  });

  themeBtn.addEventListener('click', toggleQuickTheme);

  emptySiteCard.addEventListener('click', openSiteSheet);
  emptySiteCard.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openSiteSheet();
    }
  });

  const locChangeBtn = document.getElementById('loc-change-btn');
  const locPinnedLabel = document.getElementById('loc-pinned-label');
  if (locChangeBtn) {
    locChangeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      openSiteSheet();
    }, true);
  }
  if (locPinnedLabel) {
    locPinnedLabel.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      openSiteSheet();
    }, true);
  }

  voiceConfirmBtn.addEventListener('mousedown', (e) => e.preventDefault());
  voiceConfirmBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    confirmVoiceSpeciesSelection();
  });

  clearSearchBtn.addEventListener('mousedown', (e) => e.preventDefault());
  clearSearchBtn.addEventListener('click', (e) => {
    if (!dom.input) return;
    e.stopPropagation();
    const wasVoiceConfirmPending = hasVoiceConfirmPending();
    const wasKbOpen =
      thumbKbOpen ||
      document.body.classList.contains('felt-kb-open') ||
      document.body.classList.contains('felt-thumb-kb-open') ||
      (!isThumbKbEnabled() && (userWantsOsKb || document.activeElement === dom.input));
    clearVoiceConfirmState();
    delete appState._preserveSpeciesWithoutLocation;
    caretIndex = 0;
    caretModeActive = false;
    hideTextLoupe();
    delete dom.input.dataset.pendingClear;
    dom.input.classList.remove('is-marked');
    dom.input.value = '';
    dom.input.dispatchEvent(new Event('input', { bubbles: true }));
    if (wasVoiceConfirmPending) {
      document.dispatchEvent(new CustomEvent('tale:skjul-forslag'));
    }
    // Ved avvising av taleforslag eller når tastaturet ikkje alt er ope, skal
    // trykk på × ikkje framkalla tastaturet før brukaren trykkjer i feltet.
    if (wasVoiceConfirmPending || !wasKbOpen) {
      closeKeyboard({ hideBubble: false });
    } else if (isThumbKbEnabled()) {
      openThumbKeyboard();
    } else {
      userWantsOsKb = true;
      dom.input.focus();
      updateKeyboardViewport();
    }
    syncAll();
  });

  // Underart-knapp («ua.») i søkefeltet: behold tastatur/fokus under skriving
  subtaxaBtn.addEventListener('mousedown', (e) => e.preventDefault());
  subtaxaBtn.addEventListener('click', (e) => {
    e.preventDefault();
    const cb = document.getElementById('include-subtaxa');
    if (cb) {
      cb.checked = !cb.checked;
      cb.dispatchEvent(new Event('change', { bubbles: true }));
      syncAll();
    }
  });

  kbToThumbBtn.addEventListener('mousedown', (e) => e.preventDefault());
  kbToThumbBtn.addEventListener('click', (e) => {
    e.preventDefault();
    setThumbKbEnabled(true);
    applyInputMode();
    userWantsOsKb = false;
    if (dom.input && document.activeElement === dom.input) {
      dom.input.blur();
    }
    openThumbKeyboard();
    syncAll();
  });

  kbHideBtn.addEventListener('click', () => {
    dom.input?.blur();
    if (hasVoiceConfirmPending()) {
      confirmVoiceSpeciesSelection();
    } else {
      closeKeyboard();
      syncAll();
    }
  });

  // Antall-knapper og ca.-knapp
  countCockpit.querySelector('#felt-count-readout').addEventListener('click', openNumpadSheet);
  caBtn.addEventListener('click', () => {
    if (!dom.countEstimatedCheckbox) return;
    dom.countEstimatedCheckbox.checked = !dom.countEstimatedCheckbox.checked;
    dom.countEstimatedCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
    syncAll();
  });
  countCockpit.addEventListener('click', (e) => {
    const setBtn = e.target.closest('[data-felt-count]');
    if (setBtn) {
      setCountValue(setBtn.dataset.feltCount);
      return;
    }
    const deltaBtn = e.target.closest('[data-felt-delta]');
    if (deltaBtn) {
      const cur = parseInt(dom.countInput?.value, 10) || 1;
      setCountValue(cur + Number(deltaBtn.dataset.feltDelta));
    }
  });

  // Aktivitetspiller -> REGISTRERER FUNNET UMIDDELBART VED TRYKK (ikke ved dra-og-slepp / omsorteringsmodus / siderulling)
  activityGrid.addEventListener('click', (e) => {
    if (suppressNextPillClick || isPillReordering) return;
    const rowEl = e.target.closest('.felt-activity-row');
    if (rowEl && rowEl.dataset.isDragging === 'true') return;
    const actBtn = e.target.closest('[data-felt-act-nb]');
    if (!actBtn) return;
    commitWithActivityOption(actBtn.dataset.feltActVal, actBtn.dataset.feltActNb);
  });

  attrRow.addEventListener('click', (e) => {
    const agePill = e.target.closest('[data-felt-age]');
    if (agePill && dom.ageSelect) {
      if (ageScrollEl.dataset.isDragging === 'true') return;
      const val = agePill.dataset.feltAge;
      dom.ageSelect.disabled = false;
      dom.ageSelect.value = dom.ageSelect.value === val ? '' : val;
      dom.ageSelect.dispatchEvent(new Event('change', { bubbles: true }));
      syncAll();
      return;
    }
    const genderPill = e.target.closest('[data-felt-gender]');
    if (genderPill && dom.genderSelect) {
      const val = genderPill.dataset.feltGender;
      dom.genderSelect.disabled = false;
      dom.genderSelect.value = dom.genderSelect.value === val ? '' : val;
      dom.genderSelect.dispatchEvent(new Event('change', { bubbles: true }));
      syncAll();
    }
  });

  if (stageGrid) {
    stageGrid.addEventListener('click', (e) => {
      const rowEl = e.target.closest('.felt-activity-row');
      if (rowEl && rowEl.dataset.isDragging === 'true') return;
      const stageBtn = e.target.closest('[data-felt-stage-nb]');
      if (!stageBtn || stageBtn.disabled || !dom.ageSelect) return;
      const targetNb = stageBtn.dataset.feltStageNb;
      const currentNb = ageBokmalName(dom.ageSelect.value || '');
      dom.ageSelect.disabled = false;
      if (currentNb === targetNb) {
        dom.ageSelect.value = '';
      } else {
        const match = Array.from(dom.ageSelect.options).find(
          (o) => o.value === targetNb || o.dataset?.canonicalLabel === targetNb
        );
        if (match) {
          dom.ageSelect.value = match.value;
        } else {
          // Fallback dersom #age manglar alternativet (t.d. før asynkron lasting er ferdig)
          const opt = document.createElement('option');
          opt.value = targetNb;
          opt.dataset.canonicalLabel = targetNb;
          opt.textContent = ageDisplayName(targetNb);
          dom.ageSelect.appendChild(opt);
          dom.ageSelect.value = targetNb;
        }
      }
      dom.ageSelect.dispatchEvent(new Event('change', { bubbles: true }));
      syncAll();
    });

    stageGrid.addEventListener('dragstart', (e) => {
      const btn = e.target.closest('.felt-stage-btn');
      if (!btn || btn.disabled) return;
      stageHtml5DragFrom = Number(btn.dataset.feltStageIdx);
      stageHtml5DragFromRow = Number(btn.closest('.felt-activity-row')?.dataset.feltStageRow ?? 0);
      btn.classList.add('is-dragging');
      e.dataTransfer?.setData('text/plain', String(stageHtml5DragFrom));
    });
    stageGrid.addEventListener('dragover', (e) => {
      if (stageHtml5DragFrom === null) return;
      const btn = e.target.closest('.felt-stage-btn');
      const rowEl =
        e.target.closest('.felt-activity-row') ||
        e.target.closest('.felt-activity-row-wrap')?.querySelector('.felt-activity-row');
      if (!btn && !rowEl) return;
      e.preventDefault();
      stageGrid.querySelectorAll('.felt-stage-btn.is-drop-target').forEach((el) => el.classList.remove('is-drop-target'));
      stageGrid.querySelectorAll('.felt-activity-row.is-row-drop-target').forEach((el) => el.classList.remove('is-row-drop-target'));
      if (btn && Number(btn.dataset.feltStageIdx) !== stageHtml5DragFrom) {
        btn.classList.add('is-drop-target');
      } else if (rowEl) {
        rowEl.classList.add('is-row-drop-target');
      }
    });
    stageGrid.addEventListener('drop', (e) => {
      if (stageHtml5DragFrom === null) return;
      const btn = e.target.closest('.felt-stage-btn');
      const rowEl =
        e.target.closest('.felt-activity-row') ||
        e.target.closest('.felt-activity-row-wrap')?.querySelector('.felt-activity-row');
      stageGrid.querySelectorAll('.felt-stage-btn.is-drop-target').forEach((el) => el.classList.remove('is-drop-target'));
      stageGrid.querySelectorAll('.felt-activity-row.is-row-drop-target').forEach((el) => el.classList.remove('is-row-drop-target'));
      const from = stageHtml5DragFrom;
      const fromRow = stageHtml5DragFromRow;
      stageHtml5DragFrom = null;
      if (btn) {
        e.preventDefault();
        const to = Number(btn.dataset.feltStageIdx);
        const toRow = Number(btn.closest('.felt-activity-row')?.dataset.feltStageRow ?? fromRow);
        moveStagePillToRow(from, fromRow, toRow, to);
      } else if (rowEl) {
        e.preventDefault();
        const toRow = Number(rowEl.dataset.feltStageRow ?? fromRow);
        moveStagePillToRow(from, fromRow, toRow, null);
      }
    });
    stageGrid.addEventListener('dragend', () => {
      stageHtml5DragFrom = null;
      stageGrid.querySelectorAll('.felt-stage-btn.is-dragging, .felt-stage-btn.is-drop-target').forEach((el) => {
        el.classList.remove('is-dragging', 'is-drop-target');
      });
      stageGrid.querySelectorAll('.felt-activity-row.is-row-drop-target').forEach((el) => {
        el.classList.remove('is-row-drop-target');
      });
    });
  }

  if (stageMoreBtn) {
    stageMoreBtn.addEventListener('click', openStagesSheet);
  }
  if (unitBtn) {
    unitBtn.addEventListener('click', openUnitSheet);
  }
  if (methodBtn) {
    methodBtn.addEventListener('click', openDiscoveryMethodSheet);
  }

  // Når «Hent lokalitetar» finn posisjon og fyller ut forslagslista, utvid
  // lokalitetsarket utan å scrolla ned forbi toppstatusen («Lokalitetar innanfor ...»).
  const aoSitesDropdown = document.getElementById('ao-sites-dropdown');
  const aoSitesInfo = document.getElementById('ao-sites');
  const expandSiteSheetForDiscoveredSites = () => {
    if (activeSheetKind !== 'site') return;
    const hasDropdown =
      aoSitesDropdown &&
      aoSitesDropdown.style.display !== 'none' &&
      aoSitesDropdown.children.length > 0;
    const hasInfo =
      aoSitesInfo &&
      aoSitesInfo.style.display !== 'none' &&
      aoSitesInfo.textContent.trim().length > 0;
    if (!hasDropdown && !hasInfo) return;
    sheetEl.classList.add('is-tall');
  };
  if (typeof MutationObserver !== 'undefined') {
    const sitesObserver = new MutationObserver(expandSiteSheetForDiscoveredSites);
    if (aoSitesDropdown) {
      sitesObserver.observe(aoSitesDropdown, { attributes: true, attributeFilter: ['style'], childList: true });
    }
    if (aoSitesInfo) {
      sitesObserver.observe(aoSitesInfo, { attributes: true, attributeFilter: ['style'], childList: true });
    }
  }

  // Sidefelt: Flere felt, Ukjent, Medobs (nest nederst), Flere … (nederst)
  cockpitGrid.querySelector('#felt-btn-extra').addEventListener('click', () => {
    document.getElementById('extra-fields-open-btn')?.click();
  });
  cockpitGrid.querySelector('#felt-btn-medobs').addEventListener('click', () => {
    document.getElementById('medobs-open-btn')?.click();
  });
  unknownBtn.addEventListener('click', () => {
    if (!dom.countUnknownCheckbox) return;
    dom.countUnknownCheckbox.checked = !dom.countUnknownCheckbox.checked;
    dom.countUnknownCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
    syncAll();
  });
  moreActBtn.addEventListener('click', openActivitiesSheet);

  function resolveSnakkFelt() {
    const tilstand = snakkNavTab?.dataset.tilstand || 'klar';
    if (tilstand === 'opptak' || tilstand === 'tenker') {
      return activeSheetKind === 'site' ? 'lokasjon' : 'art';
    }
    if (activeSheetKind === 'site') {
      return 'lokasjon';
    }
    if (activeSheetKind) {
      closeSheet();
    }
    return 'art';
  }

  if (snakkNavTab) {
    snakkNavTab.addEventListener('mousedown', (e) => e.preventDefault());
    snakkNavTab.addEventListener('contextmenu', (e) => e.preventDefault());
    snakkNavTab.addEventListener('pointerdown', (e) => {
      if (typeof e.button === 'number' && e.button !== 0) return;
      const felt = resolveSnakkFelt();
      document.dispatchEvent(new CustomEvent('tale:pointerdown', { detail: { felt } }));
    });
  }

  // Bunnmeny
  bottomNav.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-felt-nav]');
    if (!tab) return;
    const target = tab.dataset.feltNav;
    if (target === 'snakk') {
      e.preventDefault();
      e.stopPropagation();
      const felt = resolveSnakkFelt();
      document.dispatchEvent(new CustomEvent('tale:toggle', { detail: { felt } }));
    } else if (target === 'list') {
      openListSheet();
    } else if (target === 'menu') {
      openMenuSheet();
    }
  });

  // Lukk menysida og tommeltastaturet ved navigasjon bort og ved retur frå bfcache
  // (Attende-knappen), slik at rapporteringsbiletet alltid opnar i normalvisning.
  const closeMenuSheetOnNav = (e) => {
    if (!card.isConnected) return;
    if (activeSheetKind === 'menu' && !sheetBackdrop.hidden) {
      closeSheet();
    }
    if (e?.type === 'pagehide' || e?.persisted) {
      closeKeyboard();
    }
  };
  window.addEventListener('pagehide', closeMenuSheetOnNav);
  window.addEventListener('pageshow', closeMenuSheetOnNav);

  document.addEventListener('tale:tilstand', (e) => {
    const tilstand = e.detail?.tilstand || 'klar';
    const erOpptak = tilstand === 'opptak';
    const erTenker = tilstand === 'tenker';
    if (erOpptak && e.detail?.felt !== 'lokasjon') {
      closeKeyboard({ hideBubble: false });
    }
    if (!snakkNavTab) return;
    snakkNavTab.dataset.tilstand = tilstand;
    snakkNavTab.classList.toggle('is-recording', erOpptak);
    snakkNavTab.classList.toggle('is-thinking', erTenker);
    if (!erOpptak) {
      snakkNavTab.classList.remove('has-audio-signal');
      snakkNavTab.style.removeProperty('--tale-level');
    }
    snakkNavTab.setAttribute('aria-pressed', erOpptak ? 'true' : 'false');
    snakkNavTab.setAttribute('aria-label', erOpptak ? t('tale.btn_stop_aria') : t('felt.nav.snakk'));
  });

  document.addEventListener('tale:level', (e) => {
    if (!snakkNavTab || !snakkNavTab.classList.contains('is-recording')) return;
    const level = Math.max(0, Math.min(1, Number(e.detail?.level) || 0));
    const pct = Math.round(level * 100);
    snakkNavTab.style.setProperty('--tale-level', level.toFixed(3));
    snakkNavTab.classList.toggle('has-audio-signal', pct >= 4);
  });

  // Lukk bunn-ark (Ferdig-knapp, trykk utenfor kortet, dra ned på kortet eller Escape)
  sheetClose.addEventListener('click', closeSheet);
  let sheetBackdropDownOutside = false;
  let sheetDrag = null;
  let lastFlyttFunnEndTs = 0;

  function erFlyttFunnAktiv() {
    return document.body.classList.contains('flytter-funn');
  }

  function canDragSheetFrom(target, source = null, clientX = 0, clientY = 0) {
    if (!target || erFlyttFunnAktiv()) return false;
    if ((sheetHandle && sheetHandle.contains(target)) || (sheetHeader && sheetHeader.contains(target))) {
      return !target.closest('button, a, input, select, textarea');
    }
    if (target.closest && target.closest('input, textarea, select, [contenteditable="true"]')) {
      return false;
    }
    if (source === 'pointer' && finnDraRadForFunn(target, clientX, clientY)) {
      return false;
    }
    return sheetBody.scrollTop <= 0;
  }

  function startSheetDrag(source, clientX, clientY, target, pointerId = null) {
    if (sheetBackdrop.hidden || !canDragSheetFrom(target, source, clientX, clientY)) return false;
    const fromTopHandle = Boolean(
      (sheetHandle && sheetHandle.contains(target)) || (sheetHeader && sheetHeader.contains(target))
    );
    sheetDrag = {
      source,
      pointerId,
      startX: clientX,
      startY: clientY,
      startTime: Date.now(),
      dy: 0,
      active: false,
      fromTopHandle,
    };
    return true;
  }

  function moveSheetDrag(clientX, clientY, ev) {
    if (!sheetDrag) return;
    if (erFlyttFunnAktiv()) {
      endSheetDrag(true);
      return;
    }
    const dx = clientX - sheetDrag.startX;
    const dy = clientY - sheetDrag.startY;
    if (!sheetDrag.active) {
      if (dy < 0 && !sheetDrag.fromTopHandle) {
        sheetDrag = null;
        return;
      }
      if (dy > 8 && dy > Math.abs(dx)) {
        sheetDrag.active = true;
      } else {
        return;
      }
    }
    if (ev && ev.cancelable) ev.preventDefault();
    sheetDrag.dy = Math.max(0, dy);
    sheetEl.style.transition = 'none';
    sheetEl.style.transform = `translateY(${Math.round(sheetDrag.dy)}px)`;
  }

  function endSheetDrag(cancelled = false) {
    if (!sheetDrag) return;
    const current = sheetDrag;
    sheetDrag = null;
    if (!current.active) return;
    if (cancelled) {
      sheetEl.style.transition = 'transform 180ms ease';
      sheetEl.style.transform = '';
      return;
    }
    const elapsed = Math.max(1, Date.now() - current.startTime);
    const velocity = current.dy / elapsed;
    if (current.dy >= 72 || (velocity > 0.45 && current.dy >= 28)) {
      closeSheet();
    } else {
      sheetEl.style.transition = 'transform 180ms ease';
      sheetEl.style.transform = '';
    }
  }

  // Når eit observasjonsdrag tek til, avbryt eventuelt væpna botnark-drag straks
  // så arket blir ståande i ro medan brukaren dreg funnet nedover i lista.
  document.addEventListener('flytt-funn:start', () => {
    endSheetDrag(true);
    sheetBackdropDownOutside = false;
  });
  document.addEventListener('flytt-funn:end', () => {
    lastFlyttFunnEndTs = Date.now();
    sheetBackdropDownOutside = false;
  });

  sheetEl.addEventListener('touchstart', (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    const touch = e.touches[0];
    startSheetDrag('touch', touch.clientX, touch.clientY, e.target);
  }, { passive: true });
  sheetEl.addEventListener('touchmove', (e) => {
    if (!sheetDrag || sheetDrag.source !== 'touch' || !e.touches || e.touches.length !== 1) return;
    const touch = e.touches[0];
    moveSheetDrag(touch.clientX, touch.clientY, e);
  }, { passive: false });
  sheetEl.addEventListener('touchend', () => {
    if (sheetDrag && sheetDrag.source === 'touch') endSheetDrag(false);
  });
  sheetEl.addEventListener('touchcancel', () => {
    if (sheetDrag && sheetDrag.source === 'touch') endSheetDrag(true);
  });

  sheetEl.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') return;
    if (typeof e.button === 'number' && e.button !== 0) return;
    startSheetDrag('pointer', e.clientX, e.clientY, e.target, e.pointerId);
  });
  window.addEventListener('pointermove', (e) => {
    if (!sheetDrag || sheetDrag.source !== 'pointer') return;
    if (sheetDrag.pointerId != null && e.pointerId != null && e.pointerId !== sheetDrag.pointerId) return;
    moveSheetDrag(e.clientX, e.clientY, e);
  });
  window.addEventListener('pointerup', (e) => {
    if (!sheetDrag || sheetDrag.source !== 'pointer') return;
    if (sheetDrag.pointerId != null && e.pointerId != null && e.pointerId !== sheetDrag.pointerId) return;
    endSheetDrag(false);
  });
  window.addEventListener('pointercancel', (e) => {
    if (!sheetDrag || sheetDrag.source !== 'pointer') return;
    if (sheetDrag.pointerId != null && e.pointerId != null && e.pointerId !== sheetDrag.pointerId) return;
    endSheetDrag(true);
  });

  sheetBackdrop.addEventListener('pointerdown', (e) => {
    if (erFlyttFunnAktiv()) {
      sheetBackdropDownOutside = false;
      return;
    }
    sheetBackdropDownOutside = !sheetEl.contains(e.target);
  });
  sheetBackdrop.addEventListener('click', (e) => {
    if (erFlyttFunnAktiv() || Date.now() - lastFlyttFunnEndTs < 400) {
      sheetBackdropDownOutside = false;
      return;
    }
    const clickedOutside = !sheetEl.contains(e.target) || sheetBackdropDownOutside;
    sheetBackdropDownOutside = false;
    if (clickedOutside) closeSheet();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (isPillReordering) exitPillReorderMode();
      else if (erFlyttFunnAktiv()) return;
      else if (!sheetBackdrop.hidden) closeSheet();
      else if (thumbKbOpen) closeKeyboard();
    }
  });
  // Lukkar tommeltastatur eller aktivt søketastatur ved tilbakeknapp på Android.
  document.addEventListener('felt:lukk-tastatur', (e) => {
    if (!card.isConnected) return;
    const tastaturOpe =
      thumbKbOpen ||
      document.body.classList.contains('felt-kb-open') ||
      document.body.classList.contains('felt-thumb-kb-open') ||
      (userWantsOsKb && dom.input && document.activeElement === dom.input);
    if (tastaturOpe) {
      e.preventDefault();
      closeKeyboard();
    }
  });

  // Etter valg av lokalitet (både i bunnarket og ved retur fra kartet):
  // lukk lokalitetsarket, sett markør i skrivefeltet og aktiver det
  // proprietære tommeltastaturet automatisk (eller OS-tastatur).
  function activateSearchKeyboard() {
    if (activeSheetKind === 'site') {
      closeSheet();
    }
    syncAll();
    if (isThumbKbEnabled()) {
      openThumbKeyboard();
    } else {
      userWantsOsKb = true;
      dom.input?.focus();
      updateKeyboardViewport();
    }
  }

  document.addEventListener('lokalitet:valgt', (e) => {
    if (!card.isConnected) return;
    miniMapHasCustomView = false;
    pendingFullscreenReturnView = null;
    syncMiniMap({ forceCenter: true });
    const hasLocation = Boolean(dom.placeInput && dom.placeInput.value.trim());
    const suppressFromEvent = Boolean(e?.detail?.suppressAutoKb);
    if (
      !hasLocation ||
      appState.selectedSpecies ||
      suppressFromEvent ||
      suppressNextAutoKbOnSiteSelect ||
      appState.suppressAutoKbOnSiteSelect ||
      document.body?.dataset?.kryssTour === '1'
    ) {
      suppressNextAutoKbOnSiteSelect = false;
      appState.suppressAutoKbOnSiteSelect = false;
      if (hasLocation && activeSheetKind === 'site') {
        closeSheet();
      }
      syncAll();
    } else {
      activateSearchKeyboard();
    }
  });
  document.addEventListener('lokalitet:posisjon-oppdatert', () => {
    if (!card.isConnected) return;
    syncMiniMap();
  });

  function syncAfterSpeciesInput() {
    syncLocationVisibility();
    syncCountUI();
    syncActivityUI();
    syncAttributesAndRail();
  }

  // Reager på alle ekte skjema-, liste- og språkhendelser
  if (dom.input) {
    dom.input.addEventListener('input', syncAfterSpeciesInput);
    dom.input.addEventListener('change', syncAll);
  }
  const syncEvents = ['input', 'change'];
  [
    dom.countInput,
    dom.countEstimatedCheckbox,
    dom.countUnknownCheckbox,
    dom.activitySelect,
    dom.ageSelect,
    dom.genderSelect,
    dom.unitSelect,
    dom.discoveryMethodSelect,
    dom.placeInput,
  ].forEach((el) => {
    if (!el) return;
    syncEvents.forEach((ev) => el.addEventListener(ev, syncAll));
  });

  const mo = new MutationObserver(() => syncAll());
  if (dom.obsListEl) mo.observe(dom.obsListEl, { childList: true, subtree: true });
  if (dom.activitySubmitBtn) mo.observe(dom.activitySubmitBtn, { attributes: true, attributeFilter: ['disabled'] });
  if (locSection) mo.observe(locSection, { attributes: true, attributeFilter: ['style'] });
  if (obsSection) mo.observe(obsSection, { attributes: true, attributeFilter: ['data-registration-state'] });
  if (dom.ageSelect) mo.observe(dom.ageSelect, { childList: true, attributes: true, attributeFilter: ['disabled'] });
  if (dom.genderSelect) mo.observe(dom.genderSelect, { childList: true, attributes: true, attributeFilter: ['disabled'] });
  if (dom.unitSelect) mo.observe(dom.unitSelect, { childList: true, attributes: true, attributeFilter: ['disabled'] });
  if (dom.discoveryMethodSelect) mo.observe(dom.discoveryMethodSelect, { childList: true, attributes: true, attributeFilter: ['disabled'] });
  if (dom.activitySelect) mo.observe(dom.activitySelect, { childList: true, attributes: true });
  const extraBtnReal = document.getElementById('extra-fields-open-btn');
  if (extraBtnReal) mo.observe(extraBtnReal, { attributes: true, attributeFilter: ['class', 'data-extra-count'] });
  const extraModalReal = document.getElementById('extra-fields-modal');
  if (extraModalReal) mo.observe(extraModalReal, { attributes: true, attributeFilter: ['style'] });

  document.addEventListener('i18n:language-changed', () => {
    if (!card.isConnected) return;
    if (appState.selectedSpecies && dom.input) {
      dom.input.value = speciesDisplayName(appState.selectedSpecies);
    }
    syncAll();
  });
  function syncMiniMapForSpeciesGroupChange() {
    if (!card.isConnected) return;
    syncAll();
    syncMiniMap({ forceCenter: false });
    if (!isPrivateOnlySpeciesGroup()) {
      const hasPublicPool =
        (Array.isArray(appState.lastBboxSites) && appState.lastBboxSites.some((s) => s && !s.isMine)) ||
        (Array.isArray(appState.unfilteredAoSites) && appState.unfilteredAoSites.some((s) => s && !s.isMine));
      if (!hasPublicPool && miniMap && typeof miniMap.getCenter === 'function') {
        const c = miniMap.getCenter();
        if (c && Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
          fetchAndApplyMiniMapSites(c.lat, c.lng, { merge: true });
        }
      }
      if (typeof isOfflineMode === 'function' && isOfflineMode() && cachedOfflineSites.length === 0) {
        loadOfflineSitesForMiniMap();
      }
    }
  }
  document.addEventListener('speciesgroup:switched', syncMiniMapForSpeciesGroupChange);
  document.addEventListener('species-groups:changed', syncMiniMapForSpeciesGroupChange);
  document.addEventListener('obs:utkast-gjenopprettet', () => {
    if (!card.isConnected) return;
    suppressNextAgeScrollAnim = true;
    syncAll();
    suppressNextAgeScrollAnim = false;
  });
  document.addEventListener('obs:extra-felt-nullstilt', () => {
    if (!card.isConnected) return;
    syncAll();
    if (!dom.ageSelect?.value) {
      const target = getDefaultAgeScrollLeft();
      if (!isAgeScrollVisible() || Math.abs((ageScrollEl.scrollLeft || 0) - target) > 2) {
        queueAgeScrollAnim('reset');
      }
    }
  });
  document.addEventListener('tale:art-valgt', () => {
    if (!card.isConnected) return;
    caretModeActive = false;
    caretIndex = (dom.input?.value || '').length;
    queueAgeScrollAnim('intro');
    syncAll();
  });
  document.addEventListener('tale:sokt', () => {
    if (!card.isConnected) return;
    if (
      thumbKbOpen ||
      userWantsOsKb ||
      document.activeElement === dom.input ||
      document.body.classList.contains('felt-kb-open') ||
      document.body.classList.contains('felt-thumb-kb-open')
    ) {
      closeKeyboard({ hideBubble: false });
    }
    caretModeActive = false;
    caretIndex = (dom.input?.value || '').length;
    syncAll();
    syncCaretPosition();
  });
  document.addEventListener('observation:committed', () => {
    if (!card.isConnected) return;
    clearVoiceConfirmState();
    syncAll();
  });

  // Hindre utilsikta tekstmerking og nettlesar-kontekstmeny ved langtrykk på
  // rapporteringsskjermen og i Liste / Send, medan skrivefelt framleis kan redigerast.
  const erRedigerbartTekstfelt = (target) => {
    const el = target && target.nodeType === 3 ? target.parentElement : target;
    if (!el || typeof el.closest !== 'function') return false;
    const felt = el.closest('input, textarea, [contenteditable="true"]');
    if (!felt) return false;
    if (felt === dom.input && (isThumbKbEnabled() || thumbKbOpen || loupeActive)) {
      return false;
    }
    if (felt.tagName === 'INPUT') {
      const type = String(felt.type || 'text').toLowerCase();
      if (['checkbox', 'radio', 'button', 'submit', 'reset', 'range'].includes(type)) {
        return false;
      }
    }
    return true;
  };

  document.addEventListener('selectstart', (e) => {
    if (!card.isConnected || !document.body?.classList?.contains('page-report')) return;
    if (!erRedigerbartTekstfelt(e.target)) {
      e.preventDefault();
    }
  });

  document.addEventListener('contextmenu', (e) => {
    if (!card.isConnected || !document.body?.classList?.contains('page-report')) return;
    if (!erRedigerbartTekstfelt(e.target)) {
      e.preventDefault();
    }
  });

  if (dom.countInput && !(dom.countUnknownCheckbox && dom.countUnknownCheckbox.checked) && !dom.countInput.value.trim()) {
    dom.countInput.value = '1';
  }

  syncAll();
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      if (!ageScrollAnimId && !ageScrollRafId && !pendingAgeScrollAnim) {
        positionAgeScrollToDefault({ animate: false });
      }
    });
  }

  if (options && options.autoOpenSearch) {
    activateSearchKeyboard();
  }

  return {
    syncAll,
    syncMiniMap,
    activateSearchKeyboard,
    openSiteSheet,
    openListSheet,
    openActivitiesSheet,
    openStagesSheet,
    openAgeSheet,
    openGenderSheet,
    openUnitSheet,
    openDiscoveryMethodSheet,
    openThumbKeyboard,
    closeKeyboard,
    closeSheet,
    openMenuSheet,
    syncActivityUI,
    reorderActivityPills,
    updateKeyboardViewport,
    exitPillReorderMode,
    setMiniMapSitesLoading,
    isMiniMapLoadingSites,
    loadDemoMiniMapSites(populateFn) {
      beginMiniMapSiteLoad();
      let finished = false;
      let timerId = null;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (timerId !== null) window.clearTimeout(timerId);
        if (miniMap && typeof miniMap.off === 'function') {
          miniMap.off('moveend', onMoveEnd);
        }
        try {
          if (typeof populateFn === 'function') populateFn();
        } finally {
          endMiniMapSiteLoad();
        }
      };
      const onMoveEnd = () => finish();
      if (miniMap && typeof miniMap.once === 'function') {
        miniMap.once('moveend', onMoveEnd);
        timerId = window.setTimeout(finish, 350);
      } else if (miniMap && typeof miniMap.on === 'function') {
        miniMap.on('moveend', onMoveEnd);
        timerId = window.setTimeout(finish, 350);
      } else {
        timerId = window.setTimeout(finish, 180);
      }
    },
  };
}
