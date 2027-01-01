/**
 * Kart-modul for visning av brukerposisjon og AO-lokaliteter
 */

// Versjonert import
import { createAoSite, ensureAoTokens, ensureAoPrivateSites, fetchAoSitesCached, fetchAoSitesByBounds, getCachedPrivateSites, hasFreshPrivateSitesCache, hasActiveAoLogin, loadSpeciesGroupsIndex } from './api.js';
import { mergeAoSitesWithPrivateCache, isPrivateSite, shouldShowOthersPrivateSites, DEFAULT_MAP_CENTER } from './location.js';
import { saveLastKnownPosition, loadLastKnownPosition, clearLastKnownPosition } from './storage.js';
import { haversine, GPS_SETTLE_MS, hentStabilGpsPosisjon } from './utils.js';
import { t, getLanguage, applyTranslations } from './i18n.js';
import { byggFunnPopupDom, lagFunnSirkelStorrelse } from './funn-kart.js';
import { byggReturUrlMedSiteId } from './private-sites-ui.js';

applyTranslations(); // statisk data-i18n-markup i map.html (back-lenke, FAB, opprett-panel)
// Versjonert import: HARD avhengighet til navngitte eksporter i en modul som
// er ny her. Samme begrunnelse som location.js-importen over.
import {
  knappetekst,
  knappetittel,
  lesLagretVisning,
  nesteVisning,
  tilLagretVerdi,
  visLinjer,
  visLokaliteter,
  visNavn,
} from './kart-visning.js';
import {
  DEFAULT_OFFLINE_AREA_SIDE_M,
  KARTVERKET_TOPO_URL_TEMPLATE,
  MAP_TILE_CACHE_NAME,
  MAX_TILE_BATCH_SIZE,
  MAX_OFFLINE_TILES_PER_AREA,
  MAX_OFFLINE_AREAS,
  MAX_OFFLINE_TOTAL_TILES,
  OFFLINE_ZOOM_LEVELS,
  calculateTilesForBounds,
  countTilesForBounds,
  checkOfflineAreaLimits,
  boundsAreaKm2,
  MAX_OFFLINE_AREA_KM2,
  KB_PER_FLIS,
  computeDynamicFetchBounds,
  createCenteredBounds,
  downloadTilesInBatches,
  fetchDynamicViewportSites,
  filterSitesForOfflineDownload,
  filterSitesInBounds,
  isOthersPrivateSite,
  mergeCachedSites,
  getBoundsDimensionsMeters,
  moveBoundsToCenter,
  resizeBoundsFromCorner,
} from './offline-area.js';
import {
  getNetworkMode,
  setNetworkMode,
  fetchLocationsWithNetworkMode,
  isOfflineMode,
  isHybridMode,
  formatAreaId,
  saveOfflineAreaLocations,
  saveOpportunisticOfflineLocations,
  getAllOfflineLocations,
  getOfflineLocationsInBounds,
  getOfflineAreas,
  ensureOfflineAreaTileTimestamps,
  getAreaTileExpiryStatus,
  cleanupExpiredAreaTilesIfOnline,
  updateOfflineAreaTileTimestamps,
  checkStorageQuotaForTiles,
  formatOfflineMB,
  deleteOfflineArea,
  syncNetworkModeToServiceWorker,
} from './offline-db.js';
import { initStedsnavnForslag } from './stedsnavn.js';
import { initAutocomplete } from './autocomplete.js';
import { shouldShowOnlyPrivateSites } from './species-group-prefs.js';
import {
  OSM_URL_TEMPLATE,
  KARTVERKET_GRAYSCALE_URL_TEMPLATE,
  SATELLITE_URL_TEMPLATE,
  SATELLITE_ATTRIBUTION_HTML,
  cancelAllPendingTileLoads,
  clearFallbackTileMemo,
  createCachedTileLayer as createSharedCachedTileLayer,
  loadPreferredBaseLayerName,
  resolveInitialBaseLayerName,
  savePreferredBaseLayerName,
} from './map-tiles.js';

// Hent data fra localStorage — fall tilbake til Svortland, Bømlo dersom mapData mangler
let data = {};
try {
  const rawMapData = localStorage.getItem('mapData');
  if (rawMapData) {
    data = JSON.parse(rawMapData) || {};
  }
} catch (e) {
  console.warn('Kunne ikke lese mapData fra localStorage, bruker standard kartsenter:', e);
}

const hasValidUserPos = Boolean(
  data.userPosition
    && typeof data.userPosition.lat === 'number' && !isNaN(data.userPosition.lat)
    && typeof data.userPosition.lon === 'number' && !isNaN(data.userPosition.lon)
);

let isUserPositionAvailable = hasValidUserPos && !data.userPosition.isFallback;

if (isUserPositionAvailable) {
  saveLastKnownPosition(data.userPosition);
}

let lastMapCenter = null;
try {
  const storedMapCenter = localStorage.getItem('lastMapCenter_v1');
  if (storedMapCenter) lastMapCenter = JSON.parse(storedMapCenter);
} catch (e) {}

const lastKnown = loadLastKnownPosition();

// Pri 1: GPS, Pri 2: Førre aktive kart-lokasjon, Pri 3: Sist kjende/Svortland
let userPosition;
if (isUserPositionAvailable) {
  userPosition = { ...data.userPosition };
} else if (lastMapCenter && typeof lastMapCenter.lat === 'number' && typeof lastMapCenter.lon === 'number') {
  userPosition = { ...lastMapCenter, isFallback: true };
} else if (lastKnown && typeof lastKnown.lat === 'number' && typeof lastKnown.lon === 'number') {
  userPosition = { ...lastKnown, isFallback: true, isLastKnown: true };
} else {
  userPosition = { ...DEFAULT_MAP_CENTER, isFallback: true };
}

const mapUrlParams = new URLSearchParams(window.location.search);
const urlLat = Number(mapUrlParams.get('lat'));
const urlLon = Number(mapUrlParams.get('lon'));
const urlZoom = mapUrlParams.has('zoom') ? Number(mapUrlParams.get('zoom')) : NaN;
const hasValidUrlView = Boolean(
  mapUrlParams.has('lat')
    && mapUrlParams.has('lon')
    && Number.isFinite(urlLat) && urlLat >= -90 && urlLat <= 90
    && Number.isFinite(urlLon) && urlLon >= -180 && urlLon <= 180
);
const urlInitialView = hasValidUrlView
  ? {
      lat: urlLat,
      lon: urlLon,
      ...(Number.isFinite(urlZoom) ? { zoom: Math.min(19, Math.max(0, urlZoom)) } : {}),
    }
  : null;

// Startutsnitt frå URL eller minikartet (overstyrer GPS-sentrering når det finst)
const hasValidInitialView = Boolean(
  data.initialView
    && typeof data.initialView.lat === 'number' && !isNaN(data.initialView.lat)
    && typeof data.initialView.lon === 'number' && !isNaN(data.initialView.lon)
);
const initialView = urlInitialView || (hasValidInitialView
  ? {
      lat: data.initialView.lat,
      lon: data.initialView.lon,
      ...(typeof data.initialView.zoom === 'number' && !isNaN(data.initialView.zoom)
        ? { zoom: Math.min(19, Math.max(0, data.initialView.zoom)) }
        : {}),
    }
  : null);
const initialMapCenter = initialView || userPosition;

const sizeMeters = (typeof data.sizeMeters === 'number' && data.sizeMeters > 0) ? data.sizeMeters : 1000;
const isObservationsOverviewMode = data.mode === 'observations' || mapUrlParams.get('mode') === 'funn';
const rawReturnTo = mapUrlParams.get('returnTo')
  || data.returnTo
  || (isObservationsOverviewMode ? '/?open=list' : '/');
const returnToUrl = (typeof rawReturnTo === 'string' && rawReturnTo.startsWith('/') && !rawReturnTo.startsWith('//'))
  ? rawReturnTo
  : (isObservationsOverviewMode ? '/?open=list' : '/');
const backLinkEl = document.getElementById('map-back-btn') || document.querySelector('.map-thumb-tools a.back-btn');
if (backLinkEl && returnToUrl !== '/') {
  backLinkEl.href = returnToUrl;
}
const MAP_RETURN_VIEW_KEY = 'mapReturnView_v1';
const shouldSyncReturnViewToMiniMap = !isObservationsOverviewMode && (
  returnToUrl === '/'
  || returnToUrl.startsWith('/?')
  || returnToUrl === '/index.html'
  || returnToUrl.startsWith('/index.html?')
  || returnToUrl === '/arter.html'
  || returnToUrl.startsWith('/arter.html?')
);
const rawGroupParam = mapUrlParams.get('speciesGroup') || data.speciesGroup || '8';
const activeSpeciesGroup = /^\d+$/.test(String(rawGroupParam).trim()) ? String(rawGroupParam).trim() : '8';
const onlyOwnPrivateSites = mapUrlParams.get('mode') === 'private' || shouldShowOnlyPrivateSites(activeSpeciesGroup);
const hideOthersPrivateInMap = Boolean(data.hideOthersPrivate);

const PRIVATE_SHAPES_CACHE_KEY = 'ao_private_shapes_v1';
const privateShapeCache = new Map();
const privateShapeFetchedIds = new Set();
const renderedSiteGeoById = new Map();
const renderedSiteGeoByName = new Map();

(function lastLagredePrivateFormer() {
  try {
    const raw = JSON.parse(localStorage.getItem(PRIVATE_SHAPES_CACHE_KEY) || '{}');
    if (raw && typeof raw === 'object') {
      Object.entries(raw).forEach(([sid, form]) => {
        if (form && typeof form === 'object') {
          privateShapeCache.set(String(sid), form);
          privateShapeFetchedIds.add(String(sid));
        }
      });
    }
  } catch (_) {}
})();

function lagrePrivateFormerTilCache() {
  try {
    const obj = {};
    const entries = Array.from(privateShapeCache.entries()).slice(-500);
    entries.forEach(([sid, form]) => {
      obj[sid] = form;
    });
    localStorage.setItem(PRIVATE_SHAPES_CACHE_KEY, JSON.stringify(obj));
  } catch (_) {}
}

function berikEgneLokaliteterMedFormer(liste, { tillatUbekreftetRadius = false } = {}) {
  return liste.map((site) => {
    const sid = site && site.id != null ? String(site.id) : '';
    const form = sid ? privateShapeCache.get(sid) : null;
    if (form) {
      const raw = { ...(site.raw || {}) };
      if (Array.isArray(form.polygon) && form.polygon.length >= 3) {
        raw.isPolygon = true;
        raw.polygonCoordinates = form.polygon;
      } else if (typeof form.radius === 'number' && form.radius > 0) {
        raw.accuracy = form.radius;
      } else if (typeof site.acc === 'number' && site.acc > 0 && !(raw.accuracy > 0)) {
        raw.accuracy = site.acc;
      }
      return { ...site, acc: form.radius ?? site.acc, raw };
    }
    if (tillatUbekreftetRadius && typeof site.acc === 'number' && site.acc > 0) {
      const raw = { ...(site.raw || {}) };
      if (!(raw.accuracy > 0)) raw.accuracy = site.acc;
      return { ...site, raw };
    }
    return site;
  });
}

function hentAlleEgnePrivateLokaliteter(options = {}) {
  if (!hasActiveAoLogin()) return [];
  const egne = getCachedPrivateSites().map((site) => ({ ...site, isMine: true, isPrivate: true }));
  return berikEgneLokaliteterMedFormer(egne, options);
}

const startLokaliteter = Array.isArray(data.sites) ? data.sites : [];
const mergedStartSites = mergeAoSitesWithPrivateCache(
  startLokaliteter,
  initialMapCenter,
  sizeMeters,
  hideOthersPrivateInMap ? { includeOthersPrivate: false } : {},
);
const sites = onlyOwnPrivateSites
  ? mergeCachedSites(
      mergedStartSites.filter((s) => hasActiveAoLogin() && Boolean(s && s.isMine)),
      hentAlleEgnePrivateLokaliteter(),
    )
  : mergedStartSites;

const speciesGroupBanner = document.getElementById('map-species-group-banner');
function plasserArtsgruppeBanner() {
  if (!speciesGroupBanner || speciesGroupBanner.style.display === 'none') return;
  const maxWidth = speciesGroupBanner.clientWidth;
  if (!maxWidth) return;
  speciesGroupBanner.style.padding = '6px 12px';

  let fontSize = 13;
  speciesGroupBanner.style.fontSize = `${fontSize}px`;
  while (speciesGroupBanner.scrollWidth > speciesGroupBanner.clientWidth && fontSize > 8.5) {
    fontSize -= 0.5;
    speciesGroupBanner.style.fontSize = `${fontSize}px`;
    if (fontSize <= 11) {
      speciesGroupBanner.style.padding = '5px 8px';
    }
  }
}

if (speciesGroupBanner) {
  if (onlyOwnPrivateSites) {
    speciesGroupBanner.textContent = t('map.species_group.only_own_private');
    speciesGroupBanner.title = t('map.species_group.only_own_private_title');
    speciesGroupBanner.style.display = 'block';
    requestAnimationFrame(plasserArtsgruppeBanner);
    window.addEventListener('resize', plasserArtsgruppeBanner);
    const fabEl = document.getElementById('add-site-fab');
    if (fabEl && typeof MutationObserver !== 'undefined') {
      new MutationObserver(plasserArtsgruppeBanner).observe(fabEl, { attributes: true, attributeFilter: ['style'] });
    }
    loadSpeciesGroupsIndex()
      .then((index) => {
        const gruppe = (index?.groups || []).find((g) => g && String(g.id) === activeSpeciesGroup);
        if (!gruppe) return;
        const navn = getLanguage() === 'nn' ? (gruppe.nameNn || gruppe.nameNb || '') : (gruppe.nameNb || gruppe.nameNn || '');
        const ikon = gruppe.icon || '🌿';
        speciesGroupBanner.textContent = t('map.species_group.only_own_private_group', { ikon, navn });
        speciesGroupBanner.title = t('map.species_group.only_own_private_group_title', { navn });
        requestAnimationFrame(plasserArtsgruppeBanner);
      })
      .catch(() => {});

    const helpBackdrop = document.getElementById('species-group-help-backdrop');
    const helpTitle = document.getElementById('species-group-help-title');
    const helpBody = document.getElementById('species-group-help-body');
    const helpOkBtn = document.getElementById('species-group-help-ok-btn');
    const closeHelp = () => {
      if (helpBackdrop) helpBackdrop.style.display = 'none';
    };
    if (!speciesGroupBanner.dataset.helpBound) {
      speciesGroupBanner.dataset.helpBound = '1';
      speciesGroupBanner.addEventListener('click', () => {
        if (!helpBackdrop) return;
        if (helpTitle) helpTitle.textContent = t('map.species_group.help_title');
        if (helpBody) helpBody.textContent = t('map.species_group.help_body');
        helpBackdrop.style.display = 'flex';
        if (helpOkBtn) helpOkBtn.focus();
      });
      if (helpOkBtn) helpOkBtn.addEventListener('click', closeHelp);
      if (helpBackdrop) {
        helpBackdrop.addEventListener('click', (e) => {
          if (e.target === helpBackdrop) closeHelp();
        });
      }
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && helpBackdrop && helpBackdrop.style.display === 'flex') {
          closeHelp();
        }
      });
    }
  } else {
    speciesGroupBanner.style.display = 'none';
  }
}

const missingLocationBanner = document.getElementById('missing-location-banner');
if (missingLocationBanner) {
  if (!isObservationsOverviewMode && !isUserPositionAvailable) {
    missingLocationBanner.textContent = t('map.banner.no_position');
    missingLocationBanner.style.display = 'block';
  } else {
    missingLocationBanner.style.display = 'none';
  }
}

const GEOLOCATION_ZOOM_LEVEL = 17;
// Fullskjermkartet skal ikkje panorera automatisk til GPS ved innlasting — det beheld
// sentreringa frå minikartet (eller sist kjende utsnitt). Brukaren kan trykkja
// GPS-knappen for å panorera manuelt til eigen posisjon.
let userHasMovedMap = false;

function initMap(centerPosition) {
  if (typeof L === 'undefined') {
    return null;
  }
  const centerLat = (centerPosition && typeof centerPosition.lat === 'number' && !isNaN(centerPosition.lat)) ? centerPosition.lat : DEFAULT_MAP_CENTER.lat;
  const centerLon = (centerPosition && typeof centerPosition.lon === 'number' && !isNaN(centerPosition.lon)) ? centerPosition.lon : DEFAULT_MAP_CENTER.lon;
  const initialZoom = (centerPosition && typeof centerPosition.zoom === 'number' && !isNaN(centerPosition.zoom))
    ? Math.min(19, Math.max(0, centerPosition.zoom))
    : GEOLOCATION_ZOOM_LEVEL;

  const mapInstance = L.map('map', {
    minZoom: 0,
    maxZoom: 19,
    zoomControl: false,
    attributionControl: false,
  }).setView([centerLat, centerLon], initialZoom);

  if (L.control && typeof L.control.attribution === 'function') {
    L.control.attribution({ position: 'topleft' }).addTo(mapInstance);
  }

  if (L.control && typeof L.control.zoom === 'function') {
    const zoomCtrl = L.control.zoom({ position: 'bottomright' }).addTo(mapInstance);
    const zoomSlot = document.getElementById('map-slot-zoom');
    if (zoomSlot && typeof zoomCtrl.getContainer === 'function') {
      zoomSlot.appendChild(zoomCtrl.getContainer());
    }
  }

  return mapInstance;
}

syncNetworkModeToServiceWorker(getNetworkMode()).catch(() => {});

// Over-/underzoom-fallback og flis-cache ligger i felles modul (map-tiles.js)
// slik at hovedkartet og minikartet i tommelmodus deler nøyaktig samme kartgrunnlag.

// ============================================================
// Varsel når kartet ikke får en eneste flis
// ============================================================
// I offline-modus settes manglende fliser til BLANK_TILE_DATA_URL. Det gir et
// helt tomt kart der lokalitetspinnene likevel står (de kommer fra den lokale
// databasen) — og uten en forklaring leser det som at kartet er ødelagt, ikke
// som at området aldri ble lastet ned. Feltmelding 05.11.2026.
//
// Vi teller fliser i stedet for å gjette på modus: hybrid uten dekning ender i
// samme tomme kart, og over-/underzoom-fallbacken kan redde et utsnitt selv i
// offline. Bare «null ekte fliser» er et sikkert tegn.
let flisTeller = { ekte: 0, blanke: 0 };
let flisVarselTimer = null;

/** Registrerer hva en flis endte opp med, og vurderer varselet etterpå. */
function registrerFlis(erEkte) {
  if (erEkte) flisTeller.ekte += 1;
  else flisTeller.blanke += 1;
  clearTimeout(flisVarselTimer);
  // Fliser kommer i puljer; vent til utsnittet har satt seg før vi dømmer.
  flisVarselTimer = setTimeout(oppdaterTomtKartVarsel, 600);
}

// Flis-kilde og utfallsrapportering håndteres av createSharedCachedTileLayer i map-tiles.js.

/** Nullstiller tellingen — nytt utsnitt skal vurderes på egne fliser. */
function nullstillFlisTeller() {
  flisTeller = { ekte: 0, blanke: 0 };
  clearTimeout(flisVarselTimer);
}

function hentFlisVarselEl() {
  let el = document.getElementById('tomt-kart-varsel');
  if (el) return el;
  const kartEl = document.getElementById('map');
  if (!kartEl) return null;
  el = document.createElement('div');
  el.id = 'tomt-kart-varsel';
  el.className = 'tomt-kart-varsel';
  el.setAttribute('role', 'status');
  el.style.display = 'none';
  // Bygges her, ikke i map.html: da slipper siden å holde to blokker i synk,
  // og varselet følger koden som vet når det trengs.
  el.innerHTML = `
    <div class="tomt-kart-varsel-ikon" aria-hidden="true">🗺️</div>
    <h2 class="tomt-kart-varsel-tittel">${t('map.empty_title')}</h2>
    <p class="tomt-kart-varsel-tekst" id="tomt-kart-varsel-tekst"></p>
    <div class="tomt-kart-varsel-knapper">
      <button type="button" id="tomt-kart-varsel-online-btn">${t('map.empty_switch_online')}</button>
      <button type="button" id="tomt-kart-varsel-lukk-btn">${t('common.close')}</button>
    </div>`;
  kartEl.appendChild(el);
  el.querySelector('#tomt-kart-varsel-lukk-btn').addEventListener('click', () => {
    el.style.display = 'none';
    flisVarselLukket = true;
  });
  el.querySelector('#tomt-kart-varsel-online-btn').addEventListener('click', () => {
    setNetworkMode('online');
    // Enklest og tryggest: hent siden på nytt, så alle lag bygges i ny modus.
    window.location.reload();
  });
  return el;
}

// Lukker brukeren varselet, skal det ikke komme tilbake ved hver panorering.
let flisVarselLukket = false;

function oppdaterTomtKartVarsel() {
  const el = hentFlisVarselEl();
  if (!el) return;
  const tomt = flisTeller.ekte === 0 && flisTeller.blanke > 0;
  if (!tomt || flisVarselLukket) {
    el.style.display = 'none';
    return;
  }
  const mode = getNetworkMode();
  const tekst = el.querySelector('#tomt-kart-varsel-tekst');
  const onlineBtn = el.querySelector('#tomt-kart-varsel-online-btn');
  if (mode === 'offline') {
    tekst.textContent = t('map.empty_offline_msg');
    onlineBtn.style.display = '';
  } else {
    tekst.textContent = t('map.empty_no_signal_msg');
    onlineBtn.style.display = 'none';
  }
  el.style.display = '';
}

function createCachedTileLayer(urlTemplate, options = {}) {
  return createSharedCachedTileLayer(L, urlTemplate, options, { onTileResult: registrerFlis });
}

function startMapUI() {
  if (typeof L === 'undefined') {
    console.warn('Leaflet er ikke tilgjengelig (L is not defined)');
    const mapEl = document.getElementById('map');
    if (mapEl) {
      mapEl.innerHTML = `
        <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;padding:20px;text-align:center;color:var(--text, #e5e7eb);background:var(--bg, #0f172a);font-family:system-ui,-apple-system,sans-serif;">
          <div style="font-size:2.5rem;margin-bottom:12px;">🗺️</div>
          <h2 style="font-size:1.15rem;font-weight:600;margin-bottom:8px;">Kunne ikke laste kartet</h2>
          <p style="color:var(--muted, #9ca3af);max-width:380px;font-size:0.9rem;line-height:1.4;margin-bottom:16px;">
            Kartressursene (Leaflet) kunne ikke lastes inn. Sjekk internettforbindelsen og last siden på nytt for å lagre kartet til offline bruk.
          </p>
          <button type="button" onclick="window.location.reload()" style="padding:8px 18px;border-radius:8px;background:var(--accent, #3b82f6);color:white;border:none;cursor:pointer;font-size:0.95rem;font-weight:500;">
            Prøv igjen
          </button>
        </div>
      `;
    }
    return;
  }

  const map = initMap(initialMapCenter);
  if (!map) return;

  const invalidateMapSizeSafe = () => {
    if (map && typeof map.invalidateSize === 'function') {
      map.invalidateSize({ animate: false });
    }
  };
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(invalidateMapSizeSafe);
  }
  setTimeout(invalidateMapSizeSafe, 200);

  const markUserMovedMap = () => { userHasMovedMap = true; };
  ['pointerdown', 'touchstart', 'wheel'].forEach((evt) => {
    map.getContainer().addEventListener(evt, markUserMovedMap, { once: true, passive: true });
  });
  const zoomSlotEl = document.getElementById('map-slot-zoom');
  if (zoomSlotEl) {
    ['pointerdown', 'touchstart', 'click'].forEach((evt) => {
      zoomSlotEl.addEventListener(evt, markUserMovedMap, { capture: true, once: true, passive: true });
    });
  }
  map.on('dragstart', markUserMovedMap);

// Sikring: hald startutsnittet (frå minikartet eller standard nivå 17) stabilt i
// lokalitetsveljar-modus. I funnoversikt («Vis alle på kart») vert fitBounds brukt.
const START_VIEW_GUARD_MS = 5000;
let startViewGuardUntil = Date.now() + START_VIEW_GUARD_MS;
let startViewCenter = [initialMapCenter.lat, initialMapCenter.lon];
const startViewMinZoom = (initialView && typeof initialView.zoom === 'number')
  ? initialView.zoom
  : GEOLOCATION_ZOOM_LEVEL;
if (!isObservationsOverviewMode) {
  map.on('zoomend', () => {
    if (userHasMovedMap || Date.now() > startViewGuardUntil) return;
    if (map.getZoom() < startViewMinZoom) {
      map.setView(startViewCenter, startViewMinZoom, { animate: false });
    }
  });
}

const kartverketTopoLayer = createCachedTileLayer(KARTVERKET_TOPO_URL_TEMPLATE, {
  attribution: 'Kart: © <a href="https://www.kartverket.no/" target="_blank" rel="noopener">Kartverket</a>',
  minZoom: 0,
  maxZoom: 19,
  maxNativeZoom: 18,
  crossOrigin: 'anonymous',
});

const kartverketGrayscaleLayer = createCachedTileLayer(
  'https://cache.kartverket.no/v1/wmts/1.0.0/topograatone/default/webmercator/{z}/{y}/{x}.png',
  {
    attribution: 'Kart: © <a href="https://www.kartverket.no/" target="_blank" rel="noopener">Kartverket</a>',
    minZoom: 0,
    maxZoom: 19,
    maxNativeZoom: 18,
    crossOrigin: 'anonymous',
  },
);

const osmLayer = createCachedTileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> bidragsytere',
  minZoom: 0,
  maxZoom: 19,
  crossOrigin: 'anonymous',
});

// Satellittbilete frå Esri (krev nett). Over zoom 18 blir zoom 18 forstørra.
const satellittNavn = t('map.satellitt');
const satellittLayer = createCachedTileLayer(SATELLITE_URL_TEMPLATE, {
  attribution: SATELLITE_ATTRIBUTION_HTML,
  minZoom: 0,
  maxZoom: 19,
  maxNativeZoom: 18,
  crossOrigin: 'anonymous',
});

const siteRadiusPane = map.createPane('siteRadiusPane');
siteRadiusPane.style.zIndex = 390;

const sitePolygonPane = map.createPane('sitePolygonPane');
sitePolygonPane.style.zIndex = 410;

const userLocationPane = map.createPane('userLocationPane');
userLocationPane.style.zIndex = 650;

const pinDropPane = map.createPane('pinDropPane');
pinDropPane.style.zIndex = 660;

const canonicalBaseLayerName = (name) => (name === satellittNavn ? 'Satellitt' : name);

const baseLayersByName = {
  'OpenStreetMap': osmLayer,
  'Kartverket Topo': kartverketTopoLayer,
  'Kartverket Gråtone': kartverketGrayscaleLayer,
  'Satellitt': satellittLayer,
};

let activeTileUrlTemplate = OSM_URL_TEMPLATE;
const preferredBaseLayer = loadPreferredBaseLayerName();
let activeBaseLayerName = 'OpenStreetMap';
let activeBaseLayer = osmLayer;

if (isOfflineMode()) {
  kartverketTopoLayer.addTo(map);
  activeBaseLayerName = 'Kartverket Topo';
  activeBaseLayer = kartverketTopoLayer;
  activeTileUrlTemplate = KARTVERKET_TOPO_URL_TEMPLATE;
} else if (preferredBaseLayer === 'Kartverket Topo') {
  kartverketTopoLayer.addTo(map);
  activeBaseLayerName = 'Kartverket Topo';
  activeBaseLayer = kartverketTopoLayer;
  activeTileUrlTemplate = KARTVERKET_TOPO_URL_TEMPLATE;
} else if (preferredBaseLayer === 'Kartverket Gråtone') {
  kartverketGrayscaleLayer.addTo(map);
  activeBaseLayerName = 'Kartverket Gråtone';
  activeBaseLayer = kartverketGrayscaleLayer;
  activeTileUrlTemplate = KARTVERKET_GRAYSCALE_URL_TEMPLATE;
} else if (preferredBaseLayer === 'Satellitt') {
  satellittLayer.addTo(map);
  activeBaseLayerName = 'Satellitt';
  activeBaseLayer = satellittLayer;
  activeTileUrlTemplate = SATELLITE_URL_TEMPLATE;
} else {
  osmLayer.addTo(map);
  activeBaseLayer = osmLayer;
}

const layersCtrl = L.control.layers({
  'OpenStreetMap': osmLayer,
  'Kartverket Topo': kartverketTopoLayer,
  'Kartverket Gråtone': kartverketGrayscaleLayer,
  [satellittNavn]: satellittLayer,
}, null, { position: 'topright', collapsed: true }).addTo(map);
const layersSlot = document.getElementById('map-slot-layers');
if (layersSlot && typeof layersCtrl.getContainer === 'function') {
  layersSlot.appendChild(layersCtrl.getContainer());
}

function syncTopLeftBannersPosition() {
  const bannersWrap = document.getElementById('map-top-left-banners');
  if (!bannersWrap) return;
  const cornerAttr = document.getElementById('map-corner-attribution');
  const leafletAttr = map.getContainer()?.querySelector('.leaflet-control-attribution');
  const activeAttr =
    cornerAttr && window.getComputedStyle(cornerAttr).display !== 'none'
      ? cornerAttr
      : (leafletAttr && window.getComputedStyle(leafletAttr).display !== 'none' ? leafletAttr : null);
  if (!activeAttr) {
    bannersWrap.style.removeProperty('top');
    return;
  }
  const rect = activeAttr.getBoundingClientRect();
  if (rect.bottom > 0) {
    bannersWrap.style.top = `${Math.round(rect.bottom + 6)}px`;
  }
}

function updateMapAttribution(activeLayerName) {
  const canonical = canonicalBaseLayerName(activeLayerName);
  const cornerAttr = document.getElementById('map-corner-attribution');
  const leafletAttr = map.getContainer()?.querySelector('.leaflet-control-attribution');
  map.getContainer()?.classList.toggle('kart-satellitt', canonical === 'Satellitt');
  if (!canonical || canonical === 'OpenStreetMap' || canonical === 'Satellitt') {
    if (cornerAttr) cornerAttr.style.display = 'none';
    if (leafletAttr) leafletAttr.style.display = '';
  } else {
    if (cornerAttr) {
      cornerAttr.style.display = 'block';
      cornerAttr.innerHTML = '<a href="https://www.kartverket.no/" target="_blank" rel="noopener">Kart: © Kartverket</a>';
    }
    if (leafletAttr) leafletAttr.style.display = 'none';
  }
  requestAnimationFrame(syncTopLeftBannersPosition);
}

window.addEventListener('resize', () => {
  requestAnimationFrame(syncTopLeftBannersPosition);
});

map.on('baselayerchange', (e) => {
  const canonical = canonicalBaseLayerName(e.name);
  updateMapAttribution(canonical);
  savePreferredBaseLayerName(canonical);
  activeBaseLayerName = canonical;
  activeBaseLayer = baseLayersByName[canonical] || activeBaseLayer;
  if (canonical === 'Kartverket Topo') activeTileUrlTemplate = KARTVERKET_TOPO_URL_TEMPLATE;
  else if (canonical === 'Kartverket Gråtone') activeTileUrlTemplate = KARTVERKET_GRAYSCALE_URL_TEMPLATE;
  else if (canonical === 'Satellitt') activeTileUrlTemplate = SATELLITE_URL_TEMPLATE;
  else activeTileUrlTemplate = OSM_URL_TEMPLATE;
});
updateMapAttribution(activeBaseLayerName);

let lastAppliedNetworkMode = getNetworkMode();
function applyNetworkModeToMap({ force = false } = {}) {
  const nextMode = getNetworkMode();
  if (!force && nextMode === lastAppliedNetworkMode) return;
  lastAppliedNetworkMode = nextMode;

  if (!isObservationsOverviewMode && typeof abortActiveMapFetches === 'function') {
    abortActiveMapFetches();
  }
  cancelAllPendingTileLoads();
  clearFallbackTileMemo();
  nullstillFlisTeller();
  flisVarselLukket = false;
  const varselEl = document.getElementById('tomt-kart-varsel');
  if (varselEl) varselEl.style.display = 'none';

  const targetName = resolveInitialBaseLayerName({ offline: nextMode === 'offline' });
  const targetLayer = baseLayersByName[targetName] || kartverketTopoLayer;
  if (targetLayer !== activeBaseLayer) {
    if (activeBaseLayer && typeof map.hasLayer === 'function' && map.hasLayer(activeBaseLayer)) {
      map.removeLayer(activeBaseLayer);
    }
    targetLayer.addTo(map);
    activeBaseLayer = targetLayer;
    activeBaseLayerName = targetName;
    if (targetName === 'Kartverket Topo') activeTileUrlTemplate = KARTVERKET_TOPO_URL_TEMPLATE;
    else if (targetName === 'Kartverket Gråtone') activeTileUrlTemplate = KARTVERKET_GRAYSCALE_URL_TEMPLATE;
    else if (targetName === 'Satellitt') activeTileUrlTemplate = SATELLITE_URL_TEMPLATE;
    else activeTileUrlTemplate = OSM_URL_TEMPLATE;
    updateMapAttribution(activeBaseLayerName);
  } else if (activeBaseLayer && typeof activeBaseLayer.redraw === 'function') {
    updateMapAttribution(activeBaseLayerName);
    activeBaseLayer.redraw();
  }

  invalidateMapSizeSafe();
}

window.addEventListener('pageshow', () => {
  invalidateMapSizeSafe();
  syncNetworkModeToServiceWorker(getNetworkMode()).catch(() => {});
  updateDownloadButtonOfflineState();
  applyNetworkModeToMap();
});

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      invalidateMapSizeSafe();
      syncNetworkModeToServiceWorker(getNetworkMode()).catch(() => {});
      updateDownloadButtonOfflineState();
      applyNetworkModeToMap();
    }
  });
}

if (typeof L.control.scale === 'function') {
  const scaleControl = L.control.scale({ metric: true, imperial: false, maxWidth: 140, position: 'bottomleft' }).addTo(map);
  const scaleSlot = document.getElementById('map-slot-scale');
  if (scaleSlot && typeof scaleControl.getContainer === 'function') {
    const scaleContainer = scaleControl.getContainer();
    if (scaleContainer) scaleSlot.appendChild(scaleContainer);
  }
}

const mapContainer = document.getElementById('map');

// ============================================================
// Oversiktsmodus: «Vis alle på kart»
// Viser en tallsirkel med antall observasjoner over hver lokalitet med funn.
// Trykk på en sirkel åpner popup med lokalitetsnavn, dato og artsliste med antall.
// ============================================================
if (isObservationsOverviewMode) {
  [
    'toggle-labels-btn',
    'offline-area-controls',
    'toggle-offline-area-btn',
    'offline-areas-list-btn',
    'add-site-fab',
    'missing-location-banner',
    'map-sites-status',
    'offline-area-panel',
    'download-offline-area-btn',
    'map-species-group-banner',
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });

  const observationPoints = Array.isArray(data.observationPoints) ? data.observationPoints : [];
  const obsLayerGroup = L.featureGroup().addTo(map);

  observationPoints.forEach((punkt) => {
    if (!punkt || typeof punkt.lat !== 'number' || typeof punkt.lon !== 'number') return;
    const countInt = Math.max(0, Math.floor(Number(punkt.antallObservasjoner) || 0));
    const size = lagFunnSirkelStorrelse(countInt);
    const icon = L.divIcon({
      className: 'obs-count-circle-wrap',
      html: `<div class="obs-count-circle" style="width:${size}px;height:${size}px;">${countInt}</div>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
      popupAnchor: [0, -(size / 2 + 4)],
    });

    const marker = L.marker([punkt.lat, punkt.lon], {
      icon,
      zIndexOffset: 500 + countInt,
      title: punkt.placeName || '',
    });

    marker.bindPopup(byggFunnPopupDom(punkt), {
      className: 'obs-map-leaflet-popup',
      maxWidth: 460,
      minWidth: 250,
      closeButton: true,
      autoPanPadding: [28, 28],
    });

    marker.on('popupopen', () => {
      const el = marker.getElement?.();
      const circle = el?.querySelector?.('.obs-count-circle');
      if (circle) circle.classList.add('is-active');
      if (mapContainer) mapContainer.classList.add('has-active-obs-popup');
    });

    marker.on('popupclose', () => {
      const el = marker.getElement?.();
      const circle = el?.querySelector?.('.obs-count-circle');
      if (circle) circle.classList.remove('is-active');
      if (mapContainer && !mapContainer.querySelector('.obs-count-circle.is-active')) {
        mapContainer.classList.remove('has-active-obs-popup');
      }
    });

    if (punkt.placeName) {
      const labelEl = document.createElement('span');
      labelEl.textContent = punkt.placeName;
      marker.bindTooltip(labelEl, {
        direction: 'bottom',
        offset: [0, Math.round(size / 2) + 4],
        className: 'site-label obs-site-label',
        permanent: observationPoints.length <= 15,
      });
    }

    marker.addTo(obsLayerGroup);
  });

  const fitAllObservations = (animate = false) => {
    if (observationPoints.length === 1) {
      map.setView([observationPoints[0].lat, observationPoints[0].lon], 14, { animate });
    } else if (observationPoints.length > 1) {
      map.fitBounds(obsLayerGroup.getBounds(), { padding: [64, 64], maxZoom: 15, animate });
    }
  };

  fitAllObservations(false);

  const summaryEl = document.getElementById('obs-map-summary');
  const oppdaterOversiktsOppsummering = () => {
    if (!summaryEl) return;
    const totalObs = observationPoints.reduce((acc, p) => acc + (Number(p?.antallObservasjoner) || 0), 0);
    const locCount = observationPoints.length;
    summaryEl.textContent = '';

    const hovedLinje = document.createElement('span');
    hovedLinje.textContent = t('map.observations.summary', {
      obs: totalObs,
      obsWord: totalObs === 1 ? t('observations.word_singular') : t('observations.word_plural'),
      loc: locCount,
      locWord: locCount === 1 ? t('map.observations.locality_singular') : t('map.observations.locality_plural'),
    });
    summaryEl.appendChild(hovedLinje);

    const manglerAntall = Number(data.missingCoordinateCount) || 0;
    if (manglerAntall > 0) {
      const manglerLinje = document.createElement('span');
      manglerLinje.className = 'obs-map-summary-missing';
      manglerLinje.textContent = t('map.observations.missing_coords', { n: manglerAntall });
      summaryEl.appendChild(manglerLinje);
    }

    summaryEl.style.display = 'flex';
  };

  oppdaterOversiktsOppsummering();
  if (summaryEl) {
    summaryEl.addEventListener('click', () => fitAllObservations(true));
  }

  // Vis egen posisjon hvis den finnes, men ikke overstyr oversiktsutsnittet automatisk
  let overviewUserMarker = null;
  const tegnBrukerPunkt = (pos) => {
    if (!pos || typeof pos.lat !== 'number' || typeof pos.lon !== 'number' || isNaN(pos.lat) || isNaN(pos.lon)) return;
    userLocationPane.style.display = '';
    if (!overviewUserMarker) {
      overviewUserMarker = L.circleMarker([pos.lat, pos.lon], {
        pane: 'userLocationPane', color: '#ffffff', fillColor: '#ef4444', fillOpacity: 0.9, radius: 9, weight: 3,
      }).addTo(map);
    } else {
      overviewUserMarker.setLatLng([pos.lat, pos.lon]);
    }
  };
  if (isUserPositionAvailable) tegnBrukerPunkt(userPosition);
  else userLocationPane.style.display = 'none';

  const gpsBtn = document.getElementById('gps-recenter-btn');
  if (gpsBtn) {
    gpsBtn.addEventListener('click', () => {
      if (!navigator.geolocation || typeof navigator.geolocation.getCurrentPosition !== 'function') return;
      gpsBtn.classList.add('is-locating');
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          gpsBtn.classList.remove('is-locating');
          if (!pos || !pos.coords) return;
          const p = { lat: pos.coords.latitude, lon: pos.coords.longitude, accuracy: pos.coords.accuracy };
          tegnBrukerPunkt(p);
          map.setView([p.lat, p.lon], Math.max(map.getZoom(), 14), { animate: true });
        },
        () => gpsBtn.classList.remove('is-locating'),
        { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 },
      );
    });
  }

  document.addEventListener('i18n:language-changed', oppdaterOversiktsOppsummering);
  return;
}

// Hvor mye av lokalitetene kartet viser — tre trinn på én knapp:
// Alt → Skjul navn → Skjul alt → Alt. Se public/js/kart-visning.js for
// tilstandsmaskinen og hvorfor det ble tre trinn og ikke to knapper.
//
// Første trykk gjør nøyaktig det samme som den gamle to-tilstands-knappen,
// så valget er bakoverkompatibelt både i oppførsel og i localStorage.
const SHOW_LABELS_KEY = 'mapShowLabels_v1';
let visning = lesLagretVisning(localStorage.getItem(SHOW_LABELS_KEY));
// Manuelt opprettede lokasjoner (pin-drop, se addNewSiteMarker) — disse ligger
// utenfor siteLayerGroup og overlever derfor en panorer-oppdatering uendret.
// De blir også stående gjennom «skjul alt»: en markør brukeren nettopp har
// laget er svaret på en handling han gjorde, og forsvant den med resten ville
// en vellykket opprettelse sett ut som en feilet. Bare navnet følger navn-trinnet.
const labelMarkers = [];
// Hentede AO-lokaliteter — bygges på nytt for hvert kall til renderSites().
const siteLabelMarkers = [];
// Polygonlagene fra siste tegning. Må leve på modulnivå fordi rekkefølgen
// deres må gjenopprettes HVER gang laggruppa legges tilbake på kartet, ikke
// bare når den tegnes — se anvendVisning().
let sistePolygonLag = [];
const toggleLabelsBtn = document.getElementById('toggle-labels-btn');

function applyLabelsVisibilityDom() {
  if (mapContainer) {
    mapContainer.classList.toggle('map-hide-labels', !visNavn(visning));
  }
}

/**
 * Tegn kartet slik gjeldende visning sier. Kalles både ved trykk på knappen
 * og etter hver renderSites(), så en panorer-oppdatering ikke smetter inn
 * lokaliteter brukeren har valgt å skjule.
 */
function anvendVisning({ bringPolygonsToFront = false } = {}) {
  let shapesReAdded = false;
  if (visLokaliteter(visning)) {
    if (!map.hasLayer(siteLayerGroup)) siteLayerGroup.addTo(map);
    if (!map.hasLayer(siteShapesGroup)) {
      siteShapesGroup.addTo(map);
      shapesReAdded = true;
    }
    if (visLinjer(visning)) {
      if (!map.hasLayer(siteLinksGroup)) siteLinksGroup.addTo(map);
    } else if (map.hasLayer(siteLinksGroup)) {
      map.removeLayer(siteLinksGroup);
    }
  } else {
    if (map.hasLayer(siteLayerGroup)) map.removeLayer(siteLayerGroup);
    if (map.hasLayer(siteShapesGroup)) map.removeLayer(siteShapesGroup);
    if (map.hasLayer(siteLinksGroup)) map.removeLayer(siteLinksGroup);
  }

  // Vis/skjul site-label-tooltips berre via CSS-klassa map-hide-labels (ingen synkron
  // openTooltip/closeTooltip-løkke over alle markørar).
  applyLabelsVisibilityDom();

  // Løft polygonene over eventuelle overlappende radius-sirkler når laget blir
  // teikna på nytt eller lagt tilbake på kartet etter «skjul alt».
  if (bringPolygonsToFront || shapesReAdded) {
    sistePolygonLag.forEach((polygon) => polygon.bringToFront());
  }

  if (toggleLabelsBtn) {
    toggleLabelsBtn.textContent = knappetekst(visning, getLanguage());
    // Tittelen må følge teksten: i «skjul alt»-tilstanden VISER neste trykk
    // alt, og en fast tittel ville lovet det motsatte ved hover på PC.
    toggleLabelsBtn.title = knappetittel(visning, getLanguage());
  }
}

function enforceLabelsVisibility() {
  applyLabelsVisibilityDom();
}

function setVisning(nyVisning) {
  visning = nyVisning;
  const lagretVerdi = tilLagretVerdi(visning);
  // null = «ikke en innstilling» (gjelder 'ingen'). Da står den forrige,
  // lagrede preferansen urørt, og kartet åpner ikke tomt neste gang.
  if (lagretVerdi !== null) {
    try {
      localStorage.setItem(SHOW_LABELS_KEY, lagretVerdi);
    } catch (e) {
      // Ikke kritisk om preferansen ikke lar seg lagre
    }
  }
  anvendVisning();
}

applyLabelsVisibilityDom();
if (toggleLabelsBtn) {
  toggleLabelsBtn.textContent = knappetekst(visning, getLanguage());
  toggleLabelsBtn.title = knappetittel(visning, getLanguage());
  toggleLabelsBtn.addEventListener('click', () => setVisning(nesteVisning(visning)));
}

const offlinePanel = document.getElementById('offline-area-panel');
let offlineSelectMode = false;
const GPS_WATCH_MAX_DURATION_MS = 22000;
const GPS_UPDATE_MIN_DISTANCE_M = 5;
const GPS_UPDATE_MIN_ACCURACY_DELTA_M = 5;

let userMarker = null;
let lastPersistedUserPos = null;
let mapGpsWatchId = null;
let mapGpsWatchTimer = null;

function clearMapGpsWatch() {
  if (mapGpsWatchTimer !== null) {
    clearTimeout(mapGpsWatchTimer);
    mapGpsWatchTimer = null;
  }
  if (
    mapGpsWatchId !== null &&
    typeof navigator !== 'undefined' &&
    navigator.geolocation &&
    typeof navigator.geolocation.clearWatch === 'function'
  ) {
    navigator.geolocation.clearWatch(mapGpsWatchId);
  }
  mapGpsWatchId = null;
}

function updateUserPositionOnMap({ lat, lon, accuracy }) {
  if (typeof lat !== 'number' || typeof lon !== 'number' || isNaN(lat) || isNaN(lon)) return;

  const wasAvailable = isUserPositionAvailable;
  isUserPositionAvailable = true;
  userPosition.lat = lat;
  userPosition.lon = lon;
  userPosition.accuracy = accuracy;
  userPosition.isFallback = false;
  data.userPosition = { lat, lon, accuracy, isFallback: false };

  userLocationPane.style.display = '';

  const createdMarker = !userMarker;
  if (!userMarker) {
    userMarker = L.circleMarker([lat, lon], {
      pane: 'userLocationPane', color: '#ffffff', fillColor: '#2563eb', fillOpacity: 1, radius: 13, weight: 4,
    }).addTo(map);
  }

  const movedM = lastPersistedUserPos
    ? haversine(lastPersistedUserPos.lat, lastPersistedUserPos.lon, lat, lon)
    : Infinity;
  const prevAcc = lastPersistedUserPos && typeof lastPersistedUserPos.accuracy === 'number'
    ? lastPersistedUserPos.accuracy
    : null;
  const currAcc = typeof accuracy === 'number' ? accuracy : null;
  const accuracyChanged = (prevAcc === null) !== (currAcc === null)
    || (prevAcc !== null && currAcc !== null && Math.abs(currAcc - prevAcc) >= GPS_UPDATE_MIN_ACCURACY_DELTA_M);
  const isMeaningfulChange = createdMarker
    || !wasAvailable
    || !lastPersistedUserPos
    || (movedM != null && movedM > GPS_UPDATE_MIN_DISTANCE_M)
    || accuracyChanged;

  if (!isMeaningfulChange) return;

  if (!createdMarker) {
    userMarker.setLatLng([lat, lon]);
  }

  let popupContent = `<strong>${t('map.your_position')}</strong>`;
  if (accuracy) popupContent += `<br>${t('map.accuracy', { m: Math.round(accuracy) })}`;
  userMarker.bindPopup(popupContent);

  if (missingLocationBanner && missingLocationBanner.style.display !== 'none') {
    missingLocationBanner.style.display = 'none';
    updateBannerAndOfflinePanelLayout();
  }

  saveLastKnownPosition({ lat, lon, accuracy });
  lastPersistedUserPos = { lat, lon, accuracy: currAcc };
}

if (isUserPositionAvailable) {
  updateUserPositionOnMap(userPosition);
} else {
  userLocationPane.style.display = 'none';
}

function handleGeolocationDenied() {
  isUserPositionAvailable = false;
  userPosition.isFallback = true;
  lastPersistedUserPos = null;
  clearLastKnownPosition();
  if (userMarker) {
    try { map.removeLayer(userMarker); } catch (_) {}
    userMarker = null;
  }
  userLocationPane.style.display = 'none';
  clearMapGpsWatch();
  const btn = document.getElementById('gps-recenter-btn');
  if (btn) btn.classList.remove('is-locating');
  if (missingLocationBanner) {
    missingLocationBanner.textContent = t('map.banner.no_position');
    missingLocationBanner.style.display = 'block';
    updateBannerAndOfflinePanelLayout();
  }
}

if (
  typeof navigator !== 'undefined' &&
  'geolocation' in navigator &&
  typeof navigator.geolocation.watchPosition === 'function' &&
  (typeof document === 'undefined' || document.visibilityState !== 'hidden')
) {
  mapGpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      if (!pos || !pos.coords) return;
      const { latitude, longitude, accuracy } = pos.coords;
      updateUserPositionOnMap({ lat: latitude, lon: longitude, accuracy });
      if (typeof accuracy === 'number' && accuracy <= 20 && mapGpsWatchId !== null) {
        clearMapGpsWatch();
      }
    },
    (err) => {
      console.warn('GPS-oppslag i bakgrunnen:', err);
      if (err && err.code === 1) {
        handleGeolocationDenied();
      }
    },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
  );
  mapGpsWatchTimer = setTimeout(clearMapGpsWatch, GPS_WATCH_MAX_DURATION_MS);

  window.addEventListener('pagehide', clearMapGpsWatch);
  window.addEventListener('beforeunload', clearMapGpsWatch);
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') clearMapGpsWatch();
    });
  }
}

let gpsToggleTarget = 'gps'; // 'gps' | 'site'

function resolveSelectedSiteCoords() {
  if (
    data?.selectedSite &&
    typeof data.selectedSite.lat === 'number' &&
    typeof data.selectedSite.lon === 'number'
  ) {
    return {
      lat: data.selectedSite.lat,
      lon: data.selectedSite.lon,
      name: data.selectedSite.name || '',
    };
  }
  try {
    const rawPlace = localStorage.getItem('current_place_v1');
    if (rawPlace) {
      const parsed = JSON.parse(rawPlace);
      if (parsed?.cleared === true) return null;
      const isMine = parsed?.isMine === true || parsed?.coords?.isMine === true;
      const isPrivate = parsed?.isPrivate === true || parsed?.coords?.isPrivate === true;
      const isExplicitlyPublic = parsed?.isPrivate === false || parsed?.coords?.isPrivate === false;
      if (onlyOwnPrivateSites && !isMine && (isExplicitlyPublic || !isPrivate)) {
        return null;
      }
      if (
        parsed?.coords &&
        typeof parsed.coords.lat === 'number' &&
        typeof parsed.coords.lon === 'number'
      ) {
        return {
          lat: parsed.coords.lat,
          lon: parsed.coords.lon,
          name: parsed.placeName || '',
        };
      }
      if (parsed?.placeId != null && renderedSiteGeoById.has(String(parsed.placeId))) {
        const g = renderedSiteGeoById.get(String(parsed.placeId));
        return { lat: g.lat, lon: g.lon, name: parsed.placeName || '' };
      }
      if (parsed?.placeName) {
        const g = renderedSiteGeoByName.get(String(parsed.placeName).trim().toLowerCase());
        if (g) return { lat: g.lat, lon: g.lon, name: parsed.placeName };
      }
    }
  } catch {
    // Ignorer ugyldig localStorage
  }
  return null;
}

function updateGpsToggleButtonUi(siteTarget) {
  const btn = document.getElementById('gps-recenter-btn');
  if (!btn) return;
  const showingSiteNext = gpsToggleTarget === 'site' && Boolean(siteTarget);
  btn.classList.toggle('is-at-gps', showingSiteNext);
  const label = showingSiteNext
    ? (siteTarget.name ? `Tilbake til ${siteTarget.name}` : 'Tilbake til valgt lokalitet')
    : 'Sentrer på min posisjon (GPS)';
  btn.title = label;
  btn.setAttribute('aria-label', label);
}

const GPS_FLY_MAX_DISTANCE_M = 2000;
const GPS_FLY_DURATION_S = 0.4;

function moveMapToTarget(lat, lon, targetZoom) {
  const currentCenter = typeof map.getCenter === 'function' ? map.getCenter() : null;
  const currentZoom = typeof map.getZoom === 'function' ? map.getZoom() : targetZoom;
  const distM = currentCenter
    ? haversine(currentCenter.lat, currentCenter.lng, lat, lon)
    : null;
  // Ved lang avstand hoppar me direkte så 120 Hz + skjermopptak slepp tunge mellomframes.
  if (distM != null && distM > GPS_FLY_MAX_DISTANCE_M) {
    map.setView([lat, lon], targetZoom, { animate: false });
    return;
  }
  if (currentZoom === targetZoom && typeof map.panTo === 'function') {
    map.panTo([lat, lon], { animate: true, duration: GPS_FLY_DURATION_S });
    return;
  }
  if (typeof map.flyTo === 'function') {
    map.flyTo([lat, lon], targetZoom, { duration: GPS_FLY_DURATION_S });
  } else {
    map.setView([lat, lon], targetZoom, { animate: true, duration: GPS_FLY_DURATION_S });
  }
}

let gpsRecenterSeq = 0;
let cancelPendingGpsRecenter = null;

function stopPendingGpsRecenter() {
  if (typeof cancelPendingGpsRecenter === 'function') {
    cancelPendingGpsRecenter();
    cancelPendingGpsRecenter = null;
  }
}

window.addEventListener('pagehide', stopPendingGpsRecenter);
window.addEventListener('beforeunload', stopPendingGpsRecenter);
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') stopPendingGpsRecenter();
  });
}

function recenterToGps() {
  const reqSeq = ++gpsRecenterSeq;
  stopPendingGpsRecenter();
  const btn = document.getElementById('gps-recenter-btn');
  const selectedSite = resolveSelectedSiteCoords();

  if (gpsToggleTarget === 'site' && selectedSite) {
    if (btn) btn.classList.remove('is-locating');
    userHasMovedMap = true;
    const targetZoom = Math.max(map.getZoom(), GEOLOCATION_ZOOM_LEVEL);
    moveMapToTarget(selectedSite.lat, selectedSite.lon, targetZoom);
    gpsToggleTarget = 'gps';
    updateGpsToggleButtonUi(selectedSite);
    return;
  }

  // Stopp pågåande watchPosition så ikkje to high-accuracy GPS-søk køyrer samstundes.
  clearMapGpsWatch();

  const hasGeolocation = Boolean(
    navigator.geolocation &&
    (typeof navigator.geolocation.watchPosition === 'function' ||
      typeof navigator.geolocation.getCurrentPosition === 'function'),
  );
  if (!hasGeolocation) {
    if (btn) btn.classList.remove('is-locating');
    if (missingLocationBanner) {
      missingLocationBanner.textContent = t('map.geo_unsupported');
      missingLocationBanner.style.display = 'block';
      updateBannerAndOfflinePanelLayout();
    }
    return;
  }

  if (btn) btn.classList.add('is-locating');

  cancelPendingGpsRecenter = hentStabilGpsPosisjon({
    geolocation: navigator.geolocation,
    settleMs: GPS_SETTLE_MS,
    timeoutMs: 15000,
    onPosition: (fix) => {
      if (reqSeq !== gpsRecenterSeq) return;
      cancelPendingGpsRecenter = null;
      if (btn) btn.classList.remove('is-locating');
      userHasMovedMap = true;
      updateUserPositionOnMap({ lat: fix.lat, lon: fix.lon, accuracy: fix.accuracy });
      const targetZoom = Math.max(map.getZoom(), GEOLOCATION_ZOOM_LEVEL);
      moveMapToTarget(fix.lat, fix.lon, targetZoom);
      const siteAfter = resolveSelectedSiteCoords();
      if (siteAfter) {
        gpsToggleTarget = 'site';
        updateGpsToggleButtonUi(siteAfter);
      }
    },
    onError: (err) => {
      if (reqSeq !== gpsRecenterSeq) return;
      cancelPendingGpsRecenter = null;
      if (btn) btn.classList.remove('is-locating');
      console.warn('Kunne ikke hente fersk GPS-posisjon:', err);
      if (err && err.code === 1) {
        handleGeolocationDenied();
        return;
      }
      const fallback = isUserPositionAvailable ? userPosition : loadLastKnownPosition();
      if (fallback && typeof fallback.lat === 'number' && typeof fallback.lon === 'number') {
        moveMapToTarget(fallback.lat, fallback.lon, Math.max(map.getZoom(), 13));
      }
      if (missingLocationBanner) {
        missingLocationBanner.textContent = t('map.banner.gps_failed');
        missingLocationBanner.style.display = 'block';
        updateBannerAndOfflinePanelLayout();
        setTimeout(() => {
          missingLocationBanner.style.display = isUserPositionAvailable ? 'none' : 'block';
          if (!isUserPositionAvailable) missingLocationBanner.textContent = t('map.banner.no_position');
          updateBannerAndOfflinePanelLayout();
        }, 4000);
      }
    },
  });
}

const gpsRecenterBtn = document.getElementById('gps-recenter-btn');
if (gpsRecenterBtn) gpsRecenterBtn.addEventListener('click', recenterToGps);

const downloadModalBackdropEl = document.getElementById('offline-download-modal-backdrop');
const downloadModalTextEl = document.getElementById('offline-download-modal-text');
const downloadModalOkBtnEl = document.getElementById('offline-download-modal-ok-btn');

function openDownloadModal(
  publicCount,
  privateCount,
  alreadyDownloaded = false,
  totalTiles = 0,
  failedTiles = 0,
  tileResult = null,
) {
  let message;
  const cachedTiles = tileResult && typeof tileResult.cached === 'number'
    ? tileResult.cached
    : Math.max(0, totalTiles - failedTiles);

  if (tileResult && tileResult.aborted) {
    message = t('map.offline.aborted_msg', { cached: cachedTiles, total: totalTiles });
  } else {
    message = alreadyDownloaded
      ? t('map.offline.saved_already', { public: publicCount, private: privateCount, tiles: totalTiles })
      : t('map.offline.downloaded_now', { public: publicCount, private: privateCount, tiles: totalTiles });

    if (tileResult && tileResult.quotaExceeded) {
      message += `\n\n${t('map.offline.error_quota', { cached: cachedTiles, total: totalTiles })}`;
    } else if (tileResult && (tileResult.rateLimited || tileResult.stopReason === 'rate_limit' || tileResult.stopReason === 'forbidden')) {
      message += `\n\n${t('map.offline.error_rate_limit', {
        status: tileResult.failedStatus || '429',
        cached: cachedTiles,
        total: totalTiles,
      })}`;
    } else if (tileResult && (tileResult.serviceUnavailable || tileResult.stopReason === 'service_unavailable')) {
      message += `\n\n${t('map.offline.error_service_unavailable', {
        status: tileResult.failedStatus || '503',
        cached: cachedTiles,
        total: totalTiles,
      })}`;
    } else if (failedTiles > 0) {
      message += `\n\n${t('map.offline.error_network', { failed: failedTiles, total: totalTiles })}`;
    }
  }

  if (downloadModalTextEl) downloadModalTextEl.innerText = message; // Bruker innerText for å respektere linjeskift
  if (downloadModalBackdropEl) downloadModalBackdropEl.style.display = 'flex';
  if (downloadModalOkBtnEl) downloadModalOkBtnEl.focus();
}

/** Vis en enkel melding i samme dialog som nedlastingsresultatet. */
function openMessageModal(message) {
  if (downloadModalTextEl) downloadModalTextEl.innerText = message;
  if (downloadModalBackdropEl) downloadModalBackdropEl.style.display = 'flex';
  if (downloadModalOkBtnEl) downloadModalOkBtnEl.focus();
}

function closeDownloadModal() {
  if (downloadModalBackdropEl) downloadModalBackdropEl.style.display = 'none';
}

if (downloadModalOkBtnEl) downloadModalOkBtnEl.addEventListener('click', closeDownloadModal);
if (downloadModalBackdropEl) downloadModalBackdropEl.addEventListener('click', (e) => {
  if (e.target === downloadModalBackdropEl) closeDownloadModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && downloadModalBackdropEl && downloadModalBackdropEl.style.display === 'flex') {
    closeDownloadModal();
  }
});

function showDownloadedSitesFeedback(publicCount, privateCount) {
  const siteCountEl = document.getElementById('site-count');
  const privateSiteCountEl = document.getElementById('private-site-count');
  if (siteCountEl) siteCountEl.textContent = String(publicCount);
  if (privateSiteCountEl) privateSiteCountEl.textContent = String(privateCount);
}

const siteShapesGroup = L.layerGroup().addTo(map);
const siteLinksGroup = L.layerGroup().addTo(map);

const siteLayerGroup = (
  typeof L.markerClusterGroup === 'function'
    ? L.markerClusterGroup({
        maxClusterRadius: 24, disableClusteringAtZoom: 16, spiderfyOnMaxZoom: true, zoomToBoundsOnClick: false,
        showCoverageOnHover: false, // ikke tegn omrisset av lokalitetene under en samlesirkel ved hover
      })
    : L.layerGroup()
).addTo(map);

if (typeof siteLayerGroup.on === 'function') {
  siteLayerGroup.on('clusterclick', (event) => {
    if (pinDropMode) return;
    const cluster = event && event.layer;
    if (!cluster) return;
    const childMarkers = typeof cluster.getAllChildMarkers === 'function' ? cluster.getAllChildMarkers() : [];
    const clusterBounds = typeof cluster.getBounds === 'function' ? cluster.getBounds() : null;

    if (clusterBounds && typeof clusterBounds.getNorthEast === 'function' && typeof clusterBounds.getSouthWest === 'function') {
      const ne = clusterBounds.getNorthEast();
      const sw = clusterBounds.getSouthWest();
      const spanMeters = haversine(sw.lat, sw.lng, ne.lat, ne.lng);
      if (spanMeters < 1.5 && typeof cluster.spiderfy === 'function') {
        cluster.spiderfy();
        return;
      }
    }

    let splitTarget = cluster;
    while (splitTarget && Array.isArray(splitTarget._childClusters) && splitTarget._childClusters.length === 1 && (!Array.isArray(splitTarget._markers) || splitTarget._markers.length === 0)) {
      splitTarget = splitTarget._childClusters[0];
    }

    const currentZoom = map.getZoom();
    const maxMapZoom = typeof map.getMaxZoom === 'function' ? map.getMaxZoom() : 18;
    const disableZoom = 16;
    const treeSplitZoom = splitTarget && typeof splitTarget._zoom === 'number' ? Math.min(splitTarget._zoom + 1, disableZoom) : currentZoom + 2;
    let boundsZoom = currentZoom + 2;
    if (clusterBounds && typeof map.getBoundsZoom === 'function') boundsZoom = map.getBoundsZoom(clusterBounds, false, L.point(80, 80));

    const targetZoom = Math.min(maxMapZoom, Math.max(treeSplitZoom, Math.min(boundsZoom, disableZoom), currentZoom + 1));
    const centerLatLng = clusterBounds && typeof clusterBounds.getCenter === 'function' ? clusterBounds.getCenter() : cluster.getLatLng();
    map.setView(centerLatLng, targetZoom, { animate: true });
  });
}

let currentRenderedSites = Array.isArray(sites) ? sites : [];
const manuallyPlacedSiteIds = new Set();

// Former (polygon, nøyaktighetssirkel, linje til superlokalitet) hører til én eller to markører.
// De skal bare vises når markøren(e) vises enkeltvis — ikke når de ligger skjult under en
// samlesirkel (klynge med tall i).
let siteShapeLinks = []; // [{ markers: [L.Marker], layers: [L.Layer] }]
let shapeVisibilityTimer = null;

function isMarkerHiddenInCluster(marker) {
  if (typeof siteLayerGroup.getVisibleParent !== 'function') return false;
  const visibleParent = siteLayerGroup.getVisibleParent(marker);
  // Markøren er skjult kun når en klynge med ikon (synlig sirkel) dekker den.
  return Boolean(visibleParent && visibleParent !== marker && visibleParent._icon);
}

function updateClusteredShapeVisibility() {
  siteShapeLinks.forEach(({ markers, layers, group = siteShapesGroup }) => {
    const hidden = markers.some(isMarkerHiddenInCluster);
    layers.forEach((layer) => {
      const shown = group.hasLayer(layer);
      if (hidden && shown) group.removeLayer(layer);
      else if (!hidden && !shown) group.addLayer(layer);
    });
  });
}

function scheduleShapeVisibilityUpdate() {
  clearTimeout(shapeVisibilityTimer);
  shapeVisibilityTimer = setTimeout(updateClusteredShapeVisibility, 30);
}

if (typeof siteLayerGroup.on === 'function') {
  ['animationend', 'spiderfied', 'unspiderfied'].forEach((evt) => {
    siteLayerGroup.on(evt, scheduleShapeVisibilityUpdate);
    siteLayerGroup.on(evt, enforceLabelsVisibility);
  });
}
map.on('movestart zoomstart', nullstillFlisTeller);
map.on('zoomend moveend', scheduleShapeVisibilityUpdate);
map.on('zoomend', enforceLabelsVisibility);

function createSharedPinIcon(fill, stroke) {
  const pinSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 25 41" width="25" height="41"><path d="M12.5 0C5.6 0 0 5.6 0 12.5c0 9.4 12.5 28.5 12.5 28.5S25 21.9 25 12.5C25 5.6 19.4 0 12.5 0z" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/><circle cx="12.5" cy="12.5" r="4.8" fill="#ffffff"/></svg>`;
  return L.icon({
    iconUrl: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(pinSvg)}`,
    iconSize: [25, 41],
    iconAnchor: [12, 41],
    popupAnchor: [1, -34],
  });
}

const SHARED_SITE_COLORS = {
  green: { fill: '#22c55e', stroke: '#14532d' }, // Ålmen fuglelokalitet: grøn
  darkGreen: { fill: '#15803d', stroke: '#052e16' }, // Superlokalitet: mørkegrøn
  yellow: { fill: '#eab308', stroke: '#713f12' }, // Privat lokalitet: gul
};
const SHARED_PIN_ICONS = {
  green: createSharedPinIcon(SHARED_SITE_COLORS.green.fill, SHARED_SITE_COLORS.green.stroke),
  darkGreen: createSharedPinIcon(SHARED_SITE_COLORS.darkGreen.fill, SHARED_SITE_COLORS.darkGreen.stroke),
  yellow: createSharedPinIcon(SHARED_SITE_COLORS.yellow.fill, SHARED_SITE_COLORS.yellow.stroke),
};
const SHARED_POLYGON_ANCHOR_ICON = L.divIcon({
  className: 'site-polygon-anchor',
  html: '',
  iconSize: [0, 0],
  iconAnchor: [0, 0],
});

let lastRenderedSignature = null;
let lastRenderedCount = 0;
let renderSitesTimer = null;
let pendingRenderSites = null;
let pendingRenderOptions = null;
let isMapMoving = false;
let deferredRenderAfterMove = null;

map.on('movestart', () => {
  isMapMoving = true;
});
map.on('moveend', () => {
  isMapMoving = false;
  if (deferredRenderAfterMove) {
    const { sitesToRender: nextSites, options: nextOptions } = deferredRenderAfterMove;
    deferredRenderAfterMove = null;
    renderSites(nextSites, nextOptions);
  }
});

function computeSitesRenderSignature(sitesToRender) {
  if (!Array.isArray(sitesToRender)) return 'none';
  const showPrivate = !hideOthersPrivateInMap && shouldShowOthersPrivateSites();
  const hasLogin = hasActiveAoLogin();
  const parts = [`${sitesToRender.length}|${showPrivate ? 1 : 0}|${hasLogin ? 1 : 0}|${manuallyPlacedSiteIds.size}`];
  for (let i = 0; i < sitesToRender.length; i++) {
    const s = sitesToRender[i];
    if (!s) continue;
    const raw = s.raw;
    const poly = raw && raw.isPolygon && Array.isArray(raw.polygonCoordinates) ? raw.polygonCoordinates : null;
    const polyKey = poly && poly.length > 0
      ? `P${poly.length}:${poly[0][0]},${poly[0][1]},${poly[poly.length - 1][0]},${poly[poly.length - 1][1]}`
      : '';
    const acc = raw?.accuracy ?? raw?.Accuracy ?? s.acc ?? '';
    parts.push(`${s.id ?? ''}:${s.name ?? ''}:${s.lat ?? ''}:${s.lon ?? ''}:${s.isMine ? 1 : 0}:${s.isPrivate ? 1 : 0}:${s.isSuper ? 1 : 0}:${s.parentId ?? ''}:${acc}:${polyKey}`);
  }
  return parts.join(';');
}

function scheduleRenderSites(sitesToRender, options = {}, delayMs = 120) {
  pendingRenderSites = sitesToRender;
  pendingRenderOptions = options;
  clearTimeout(renderSitesTimer);
  renderSitesTimer = setTimeout(() => {
    const nextSites = pendingRenderSites;
    const nextOptions = pendingRenderOptions || {};
    pendingRenderSites = null;
    pendingRenderOptions = null;
    renderSitesTimer = null;
    // Ikkje riv ned/bygg opp laga midt under drag eller inertia-animasjon
    if (isMapMoving) {
      deferredRenderAfterMove = { sitesToRender: nextSites, options: nextOptions };
      return;
    }
    renderSites(nextSites, nextOptions);
  }, delayMs);
}

// Når kartet svarer fra den lokale basen, kommer brukerens egne lokaliteter med polygon
// litt etter, fra AO (hentEgneIBakgrunnen i api.js). Flett dem inn og tegn på nytt.
window.addEventListener('ao_egne_lokaliteter', (e) => {
  const egne = (e.detail?.sites || []).map((s) => ({ ...s, isMine: true }));
  if (!egne.length) return;
  const baseList = pendingRenderSites || deferredRenderAfterMove?.sitesToRender || currentRenderedSites;
  const egneById = new Map(egne.map((s) => [s.id, s]));
  const merged = baseList.map((s) => (egneById.has(s.id) ? { ...s, ...egneById.get(s.id) } : s));
  const finnes = new Set(merged.map((s) => s.id));
  egne.forEach((s) => { if (!finnes.has(s.id)) merged.push(s); });
  scheduleRenderSites(merged, { fitToBounds: false });
});

window.addEventListener('ao_oppdaterte_lokaliteter', (e) => {
  const oppdaterte = (e.detail?.sites || []).filter(
    (s) => s && typeof s === 'object' && s.id != null && !s.isPrivate
  );
  if (!oppdaterte.length) return;
  const baseList = pendingRenderSites || deferredRenderAfterMove?.sitesToRender || currentRenderedSites;
  const byId = new Map(oppdaterte.map((s) => [s.id, s]));
  const merged = baseList.map((s) => {
    if (!byId.has(s.id)) return s;
    const incoming = byId.get(s.id);
    return {
      ...s,
      ...incoming,
      isMine: Boolean(s.isMine),
      ...(incoming.raw === undefined && s.raw !== undefined ? { raw: s.raw } : {}),
    };
  });
  const finnes = new Set(merged.map((s) => s.id));
  oppdaterte.forEach((s) => { if (!finnes.has(s.id)) merged.push(s); });
  scheduleRenderSites(merged, { fitToBounds: false });
});

function renderSites(sitesToRender, { fitToBounds = false, force = false } = {}) {
  clearTimeout(renderSitesTimer);
  renderSitesTimer = null;
  pendingRenderSites = null;
  pendingRenderOptions = null;
  deferredRenderAfterMove = null;

  const signature = computeSitesRenderSignature(sitesToRender);
  if (!force && !fitToBounds && signature === lastRenderedSignature) {
    return lastRenderedCount;
  }

  if (Array.isArray(sitesToRender)) currentRenderedSites = sitesToRender;
  siteLayerGroup.clearLayers();
  siteShapesGroup.clearLayers();
  siteLinksGroup.clearLayers();
  siteLabelMarkers.length = 0;
  // Nullstilles sammen med resten: står det igjen lag fra forrige tegning her,
  // ville anvendVisning() prøvd å løfte lag som allerede er ryddet bort.
  sistePolygonLag = [];
  siteShapeLinks = [];
  const markerBySiteId = new Map();

  const bounds = L.latLngBounds([[userPosition.lat, userPosition.lon]]);
  const siteCoordsById = new Map();
  const polygonLayers = [];

  let siteCount = 0;
  let publicSiteCount = 0;
  let privateSiteCount = 0;

  if (sitesToRender && Array.isArray(sitesToRender)) {
    sitesToRender.forEach(site => {
      if (site.id != null && manuallyPlacedSiteIds.has(String(site.id))) return;

      const isPrivate = isPrivateSite(site);
      const showPrivateSites = !hideOthersPrivateInMap && shouldShowOthersPrivateSites();
      const isMine = hasActiveAoLogin() && Boolean(site.isMine);

      if (onlyOwnPrivateSites && !isMine) return;
      if (isPrivate && !isMine && !showPrivateSites) return;

      const lat = parseFloat(site.lat);
      const lon = parseFloat(site.lon);
      if (isNaN(lat) || isNaN(lon)) return;

      if (site.id != null) siteCoordsById.set(String(site.id), { lat, lon });
      const geoEntry = {
        lat,
        lon,
        isMine,
        isPrivate,
        isSuper: Boolean(site.isSuper),
      };
      const accVal = parseFloat(site.raw?.accuracy ?? site.raw?.Accuracy ?? site.acc);
      if (!isNaN(accVal) && accVal > 0) geoEntry.acc = accVal;
      if (site.raw?.isPolygon && Array.isArray(site.raw.polygonCoordinates) && site.raw.polygonCoordinates.length >= 3) {
        geoEntry.polygon = site.raw.polygonCoordinates;
      }
      if (site.id != null) renderedSiteGeoById.set(String(site.id), geoEntry);
      if (site.name) renderedSiteGeoByName.set(String(site.name).trim().toLowerCase(), geoEntry);

      let polygonColor, strokeColor, pinIcon;
      if (site.isSuper) {
        polygonColor = SHARED_SITE_COLORS.darkGreen.fill; // Superlokalitet: mørkegrøn
        strokeColor = SHARED_SITE_COLORS.darkGreen.stroke;
        pinIcon = SHARED_PIN_ICONS.darkGreen;
      } else if (isPrivate || isMine) {
        polygonColor = SHARED_SITE_COLORS.yellow.fill; // Privat lokalitet: gul
        strokeColor = SHARED_SITE_COLORS.yellow.stroke;
        pinIcon = SHARED_PIN_ICONS.yellow;
      } else {
        polygonColor = SHARED_SITE_COLORS.green.fill; // Ålmen fuglelokalitet: grøn
        strokeColor = SHARED_SITE_COLORS.green.stroke;
        pinIcon = SHARED_PIN_ICONS.green;
      }

      const siteName = site.name || t('map.unknown_site');
      // Navnene velges av AO-brukerne selv, og Leaflet setter popup og tooltip
      // som HTML. Uescapet ødela et «"» i navnet knappen under, og «<» ble tolket.
      const navnHtml = escapeHtml(siteName);
      const displayName = isMine ? `★ ${navnHtml}` : navnHtml;

      const distance = isUserPositionAvailable ? haversine(userPosition.lat, userPosition.lon, lat, lon) : null;
      let distStr = '';
      if (distance !== null) distStr = distance < 1000 ? `${Math.round(distance)} m` : `${(distance / 1000).toFixed(1)} km`;

      const siteIdStr = site.id != null ? String(site.id) : '';
      let popupHtml = `<strong>${displayName}</strong>`;
      if (distStr) popupHtml += `<br>${t('map.distance', { dist: distStr })}`;
      popupHtml += `<br><br><button onclick="selectLocation(${escapeHtml(JSON.stringify(siteName))}, ${escapeHtml(JSON.stringify(siteIdStr))}, ${isMine ? 'true' : 'false'})">${t('map.site.select_button')}</button>`;

      const isYellow = !site.isSuper && (isPrivate || isMine);
      const siteShapeLayers = [];
      const hasPolygon = !!(site.raw && site.raw.isPolygon && site.raw.polygonCoordinates && site.raw.polygonCoordinates.length > 0);
      if (hasPolygon) {
        const leafletCoords = site.raw.polygonCoordinates.map(coord => [coord[1], coord[0]]);
        const polygon = L.polygon(leafletCoords, {
          pane: 'sitePolygonPane',
          color: strokeColor, weight: 2.5, opacity: 0.92, fillColor: polygonColor, fillOpacity: isYellow ? 0.36 : 0.18
        }).addTo(siteShapesGroup).bindPopup(popupHtml);
        polygon.on('click', () => { if (pinDropMode || !visNavn(visning)) return; selectLocation(siteName, site.id ?? null, isMine); });
        polygonLayers.push(polygon);
        siteShapeLayers.push(polygon);
      }

      if (!hasPolygon && site.raw) {
        const accuracyM = parseFloat(site.raw.accuracy ?? site.raw.Accuracy);
        if (!isNaN(accuracyM) && accuracyM > 0) {
          const radiusCircle = L.circle([lat, lon], {
            pane: 'siteRadiusPane',
            radius: accuracyM, color: strokeColor, weight: 2, opacity: 0.85, fillColor: polygonColor, fillOpacity: 0, dashArray: '5 5'
          }).addTo(siteShapesGroup).bindPopup(popupHtml);
          radiusCircle.on('click', () => { if (pinDropMode || !visNavn(visning)) return; selectLocation(siteName, site.id ?? null, isMine); });
          siteShapeLayers.push(radiusCircle);
        }
      }

      // Polygon-lokaliteter får ingen synlig nål i «senteret»: polygonet er selve markeringen.
      // En usynlig anker-markør beholdes, slik at navnelappen og samlesirkelen fortsatt virker.
      const marker = L.marker([lat, lon], hasPolygon
        ? {
            icon: SHARED_POLYGON_ANCHOR_ICON,
            interactive: false,
            keyboard: false,
          }
        : {
            icon: pinIcon,
          }).addTo(siteLayerGroup);
      if (!hasPolygon) marker.bindPopup(popupHtml);
      if (site.id != null) markerBySiteId.set(String(site.id), marker);
      if (siteShapeLayers.length > 0) siteShapeLinks.push({ markers: [marker], layers: siteShapeLayers });

      const tooltipText = distStr ? `${navnHtml} (${distStr})` : navnHtml;
      const tooltipClasses = ['site-label'];
      if (isMine) tooltipClasses.push('mine-label');
      if (site.isSuper) tooltipClasses.push('super-label');
      marker.bindTooltip(tooltipText, { permanent: true, direction: 'top', className: tooltipClasses.join(' '), offset: hasPolygon ? [0, -4] : [0, -35] });
      siteLabelMarkers.push(marker);

      marker.on('click', () => { if (pinDropMode || !visNavn(visning)) return; selectLocation(siteName, site.id ?? null, isMine); });

      bounds.extend([lat, lon]);
      siteCount++;
      if (isPrivate || isMine) privateSiteCount++; else publicSiteCount++;
    });

    sitesToRender.forEach(site => {
      if (site.id == null || site.parentId == null) return;
      const childCoords = siteCoordsById.get(String(site.id));
      const parentCoords = siteCoordsById.get(String(site.parentId));
      if (!childCoords || !parentCoords) return;
      const link = L.polyline(
        [[childCoords.lat, childCoords.lon], [parentCoords.lat, parentCoords.lon]],
        { color: '#f97316', weight: 1.5, opacity: 0.6, dashArray: '4 6' }
      ).addTo(siteLinksGroup);
      const childMarker = markerBySiteId.get(String(site.id));
      const parentMarker = markerBySiteId.get(String(site.parentId));
      if (childMarker && parentMarker) siteShapeLinks.push({ markers: [childMarker, parentMarker], layers: [link], group: siteLinksGroup });
    });

    // Selve løftingen gjøres av anvendVisning() på slutten av denne
    // funksjonen OG hver gang laggruppa legges tilbake på kartet — se
    // begrunnelsen der.
    sistePolygonLag = polygonLayers;
  }

  lastRenderedSignature = signature;
  lastRenderedCount = siteCount;

  if (fitToBounds && siteCount > 0) map.fitBounds(bounds, { padding: [50, 50], animate: false });
  scheduleShapeVisibilityUpdate();
  showDownloadedSitesFeedback(publicSiteCount, privateSiteCount);

  // Håndhev gjeldende visning på det nylig tegnede: lagene over ble lagt inn
  // i siteLayerGroup uten hensyn til om brukeren har skjult navn eller alt.
  // Uten dette ville en panorer-oppdatering smettet lokalitetene inn igjen.
  anvendVisning({ bringPolygonsToFront: true });

  return siteCount;
}

// Kartet åpnes alltid på nivå 15 med gjeldende GPS (ellers sist brukte kartposisjon).
// Oppstarts-rendring av lokaliteter må derfor IKKE bruke fitBounds — det zoomet tidligere
// kartet bort fra posisjonen og nivå 15 så snart lokalitetene var tegnet.
if (sites && sites.length > 0) saveOpportunisticOfflineLocations(sites).catch(() => {});

if (isOfflineMode()) {
  (async () => {
    try {
      const offlineSites = await getAllOfflineLocations();
      const baseOffline = offlineSites.length > 0
        ? mergeCachedSites(offlineSites, sites.filter(site => site.fraAo3))
        : sites;
      renderSites(
        onlyOwnPrivateSites ? mergeCachedSites(baseOffline, hentAlleEgnePrivateLokaliteter()) : baseOffline,
        { fitToBounds: false }
      );
    } catch (e) {
      renderSites(sites, { fitToBounds: false });
    }
  })();
} else {
  renderSites(sites, { fitToBounds: false });
}

const MAX_AUTO_FETCH_RADIUS_M = 3000;
const AUTO_FETCH_RADIUS_M = Math.max(MAX_AUTO_FETCH_RADIUS_M, sizeMeters);
const MIN_REFETCH_DISTANCE_M = Math.max(150, AUTO_FETCH_RADIUS_M / 4);

let lastFetchedCenter = { lat: map.getCenter().lat, lon: map.getCenter().lng };
let moveendTimer = null;
let privateSitesUpdatedTimer = null;
let fetchSeq = 0;
let mapFetchAbortController = null;
let shapesFetchAbortController = null;
const lokalitetsstatus = document.getElementById('map-sites-status');

function createFetchSignal(kind) {
  if (kind === 'shapes') {
    if (shapesFetchAbortController) shapesFetchAbortController.abort();
    shapesFetchAbortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    return shapesFetchAbortController ? shapesFetchAbortController.signal : undefined;
  }
  if (mapFetchAbortController) mapFetchAbortController.abort();
  mapFetchAbortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
  return mapFetchAbortController ? mapFetchAbortController.signal : undefined;
}

function abortActiveMapFetches() {
  if (mapFetchAbortController) {
    mapFetchAbortController.abort();
    mapFetchAbortController = null;
  }
  if (shapesFetchAbortController) {
    shapesFetchAbortController.abort();
    shapesFetchAbortController = null;
  }
  clearTimeout(moveendTimer);
  clearTimeout(privateSitesUpdatedTimer);
  clearTimeout(renderSitesTimer);
}

map.on('moveend', handleMapMoveEnd);

// ── Gå til ein vald lokalitet ───────────────────────────────────────────────
// Vert brukt av søkefeltet øvst på kartet og når kartet opnar med ein lokalitet
// vald i hovudskjemaet. Kartet panorerer dit, og panorer-og-oppdater hentar
// lokalitetane rundt.
let valgtStedMarkor = null;
const SEARCH_ZOOM_LEVEL = 15;

// Ringen markerer staden; namnet står allereie på lokalitetsmarkøren.
function gaTilSted(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  userHasMovedMap = true;
  startViewGuardUntil = 0;
  startViewCenter = [lat, lon];

  if (valgtStedMarkor) map.removeLayer(valgtStedMarkor);
  valgtStedMarkor = L.circleMarker([lat, lon], {
    radius: 22, color: '#f59e0b', weight: 4, fill: false, interactive: false,
  }).addTo(map);
  map.setView([lat, lon], Math.max(map.getZoom(), SEARCH_ZOOM_LEVEL), { animate: false });
}

// Startutsnittet frå minikartet (initialView) eller URL skal alltid gå framfor
// data.fokus, slik at fullskjermkartet opnar på nøyaktig same stad som minikartet.
if (!isObservationsOverviewMode && !initialView && data.fokus) {
  gaTilSted(Number(data.fokus.lat), Number(data.fokus.lon));
  // Berre éin gong: ei omlasting av kartet skal ikkje hoppa tilbake hit.
  try {
    const lagret = JSON.parse(localStorage.getItem('mapData') || '{}');
    delete lagret.fokus;
    localStorage.setItem('mapData', JSON.stringify(lagret));
  } catch (_) {}
}

const kartSok = document.getElementById('kart-sok');
const kartSokInput = document.getElementById('kart-sok-input');
function lukkKartSok() {
  if (!kartSok || !kartSokInput) return;
  kartSokInput.value = '';
  kartSok.classList.remove('apen');
}

if (kartSok && kartSokInput && !isObservationsOverviewMode) {
  kartSok.style.display = '';
  // Lukka er søket berre ein 🔍-knapp, så det ikkje tek plass frå kartet.
  document.getElementById('kart-sok-knapp')?.addEventListener('click', () => {
    kartSok.classList.add('apen');
    kartSokInput.focus();
  });
  kartSokInput.addEventListener('keydown', (e) => { if (e.key === 'Escape') lukkKartSok(); });
  kartSokInput.addEventListener('blur', () => { if (!kartSokInput.value.trim()) lukkKartSok(); });
  initAutocomplete(
    kartSokInput,
    (navn, _id, _isMine, posisjon) => {
      kartSokInput.blur();
      lukkKartSok();
      if (posisjon) {
        gaTilSted(posisjon.lat, posisjon.lon);
      } else {
        lokalitetsstatus?.replaceChildren(t('map.search.no_position', { name: navn }));
        setTimeout(() => lokalitetsstatus?.replaceChildren(), 4000);
      }
    },
    () => { const c = map.getCenter(); return { lat: c.lat, lon: c.lng }; },
    () => activeSpeciesGroup,
    { hideOthersPrivate: hideOthersPrivateInMap, onlyPrivate: onlyOwnPrivateSites },
  );
}

async function hentFormerForSynligeEgneLokaliteter(liste, seq) {
  if (isOfflineMode() || map.getZoom() < 12) return false;
  const bounds = map.getBounds();
  const north = bounds.getNorth();
  const south = bounds.getSouth();
  const east = bounds.getEast();
  const west = bounds.getWest();
  if (north - south > 0.5 || east - west > 1.0) return false;

  const mangler = liste
    .filter((s) => s && s.id != null && typeof s.lat === 'number' && typeof s.lon === 'number')
    .filter((s) => s.lat >= south && s.lat <= north && s.lon >= west && s.lon <= east)
    .filter((s) => !(s.raw && s.raw.isPolygon && Array.isArray(s.raw.polygonCoordinates) && s.raw.polygonCoordinates.length >= 3))
    .map((s) => String(s.id))
    .filter((sid) => /^\d+$/.test(sid) && !privateShapeFetchedIds.has(sid))
    .slice(0, 200);

  if (!mangler.length) return false;
  mangler.forEach((sid) => privateShapeFetchedIds.add(sid));

  const signal = createFetchSignal('shapes');

  try {
    const qs = new URLSearchParams({
      north: north.toFixed(5),
      south: south.toFixed(5),
      east: east.toFixed(5),
      west: west.toFixed(5),
      ids: mangler.join(','),
    });
    const resp = await fetch(`/api/private-site-shapes?${qs.toString()}`, signal ? { signal } : undefined);
    if (!resp.ok) {
      mangler.forEach((sid) => privateShapeFetchedIds.delete(sid));
      return false;
    }
    const data = await resp.json();
    const shapes = (data && data.shapes) || {};
    let oppdatert = false;
    mangler.forEach((sid) => {
      const form = shapes[sid] || { polygon: null, radius: null };
      privateShapeCache.set(sid, form);
      oppdatert = true;
    });
    if (oppdatert) {
      lagrePrivateFormerTilCache();
    }
    if (oppdatert && seq === fetchSeq && !(signal && signal.aborted)) {
      scheduleRenderSites(hentAlleEgnePrivateLokaliteter({ tillatUbekreftetRadius: true }), { fitToBounds: false });
    }
    return oppdatert;
  } catch (err) {
    mangler.forEach((sid) => privateShapeFetchedIds.delete(sid));
    if (err && err.name === 'AbortError') return false;
    // Best-effort: ved feil vises fortsatt punkt og nøyaktighet fra cachen
    return false;
  }
}

async function hentOgTegnLokaliteter(center, seq) {
  const signal = createFetchSignal('sites');

  if (onlyOwnPrivateSites) {
    // For ikke-fugl vises kun egne private lokaliteter — unngå unødige bbox-kall mot AO.
    if (hasActiveAoLogin() && !hasFreshPrivateSitesCache()) {
      lokalitetsstatus?.replaceChildren(t('map.fetching_sites'));
      try {
        await ensureAoPrivateSites();
      } catch (e) {
        console.warn('Kunne ikke hente egne private lokaliteter:', e);
      } finally {
        if (seq === fetchSeq) lokalitetsstatus?.replaceChildren();
      }
    }
    if (seq !== fetchSeq || (signal && signal.aborted)) return;
    const kanHenteFormer = !isOfflineMode() && map.getZoom() >= 12;
    const egne = hentAlleEgnePrivateLokaliteter({ tillatUbekreftetRadius: !kanHenteFormer });
    const hentetNye = kanHenteFormer ? await hentFormerForSynligeEgneLokaliteter(egne, seq) : false;
    if (!hentetNye && seq === fetchSeq && !(signal && signal.aborted)) {
      scheduleRenderSites(hentAlleEgnePrivateLokaliteter({ tillatUbekreftetRadius: true }), { fitToBounds: false });
    }
    return;
  }

  const diameter = AUTO_FETCH_RADIUS_M * 2;
  const bounds = createCenteredBounds(center.lat, center.lng, diameter, diameter);
  const egneLokaliteter = () => filterSitesInBounds(getCachedPrivateSites(), bounds)
    .map((site) => ({ ...site, isMine: true, isPrivate: true }));
  lokalitetsstatus?.replaceChildren(t('map.fetching_sites'));
  try {
    const fetchResult = await fetchLocationsWithNetworkMode(center.lat, center.lng, AUTO_FETCH_RADIUS_M, {
      ensureTokens: ensureAoPrivateSites,
      fetchOnline: (lat, lon, radius) => fetchAoSitesCached(lat, lon, radius, signal ? { signal } : {}),
      persistOpportunistic: true,
      onCachedSites(cachedSites) {
        if (seq !== fetchSeq || (signal && signal.aborted)) return;
        // Eiendomsmerking i offline-lageret kan være fra en tidligere konto.
        const offentlige = cachedSites.filter((site) => !site.isMine && !isOthersPrivateSite(site));
        const lokale = mergeCachedSites(offentlige, egneLokaliteter());
        if (lokale.length === 0) return;
        scheduleRenderSites(lokale, { fitToBounds: false });
        lokalitetsstatus?.replaceChildren();
      },
    }).catch((feil) => {
      if ((feil && feil.name === 'AbortError') || (signal && signal.aborted)) {
        return { sites: [], aborted: true };
      }
      if (!egneLokaliteter().length) throw feil;
      return { sites: [] };
    });
    if (fetchResult.aborted || seq !== fetchSeq || (signal && signal.aborted)) return;
    const bboxSites = fetchResult.sites || [];
    if (!bboxSites.length && !egneLokaliteter().length) return;

    const merged = mergeAoSitesWithPrivateCache(
      mergeCachedSites(egneLokaliteter(), bboxSites),
      { lat: center.lat, lon: center.lng },
      sizeMeters,
      hideOthersPrivateInMap ? { includeOthersPrivate: false } : {},
    );
    scheduleRenderSites(merged, { fitToBounds: false });
  } finally {
    if (seq === fetchSeq) lokalitetsstatus?.replaceChildren();
  }
}

// Hent alltid ferske lokaliteter for faktisk kartsenter ved oppstart (når vi ikke er offline),
// så kartet ikke blir stående tomt hvis lagret mapData var fra et annet sted eller utdatert.
if (!isOfflineMode() && (!onlyOwnPrivateSites || hasActiveAoLogin())) {
  const startCenter = map.getCenter();
  lastFetchedCenter = { lat: startCenter.lat, lon: startCenter.lng };
  hentOgTegnLokaliteter(startCenter, ++fetchSeq).catch((e) => {
    if (e && e.name === 'AbortError') return;
    console.warn('Kunne ikke hente lokaliteter ved kartoppstart:', e);
  });
}

window.addEventListener('ao:private-sites-updated', () => {
  const gyldigeIder = new Set(getCachedPrivateSites().map((s) => String(s.id)));
  for (let i = labelMarkers.length - 1; i >= 0; i--) {
    const m = labelMarkers[i];
    if (m && m._siteId && !gyldigeIder.has(m._siteId)) {
      manuallyPlacedSiteIds.delete(m._siteId);
      if (m._radiusLayer) map.removeLayer(m._radiusLayer);
      map.removeLayer(m);
      labelMarkers.splice(i, 1);
    }
  }
  clearTimeout(privateSitesUpdatedTimer);
  privateSitesUpdatedTimer = setTimeout(() => {
    hentOgTegnLokaliteter(map.getCenter(), ++fetchSeq).catch(() => {});
  }, 120);
});

let isNavigatingAfterSelection = false;

function lagreSistKartSenter() {
  try {
    const c = map.getCenter();
    if (c && typeof c.lat === 'number' && typeof c.lng === 'number' && !isNaN(c.lat) && !isNaN(c.lng)) {
      const z = typeof map.getZoom === 'function' ? map.getZoom() : NaN;
      const payload = Number.isFinite(z)
        ? { lat: c.lat, lon: c.lng, zoom: Math.min(19, Math.max(0, z)) }
        : { lat: c.lat, lon: c.lng };
      const serialized = JSON.stringify(payload);
      localStorage.setItem('lastMapCenter_v1', serialized);
      if (shouldSyncReturnViewToMiniMap && !isNavigatingAfterSelection) {
        localStorage.setItem(MAP_RETURN_VIEW_KEY, serialized);
      }
    }
  } catch (e) {}
}

map.on('zoomend', lagreSistKartSenter);
if (backLinkEl) {
  backLinkEl.addEventListener('click', lagreSistKartSenter);
}

window.addEventListener('pagehide', () => {
  abortActiveMapFetches();
  lagreSistKartSenter();
});
window.addEventListener('beforeunload', () => {
  abortActiveMapFetches();
  lagreSistKartSenter();
});
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') lagreSistKartSenter();
  });
}

function handleMapMoveEnd() {
  lagreSistKartSenter();

  clearTimeout(moveendTimer);
  moveendTimer = setTimeout(async () => {
    const center = map.getCenter();
    const moved = haversine(lastFetchedCenter.lat, lastFetchedCenter.lon, center.lat, center.lng);
    if (moved != null && moved < MIN_REFETCH_DISTANCE_M) return;

    const previousFetchedCenter = lastFetchedCenter;
    lastFetchedCenter = { lat: center.lat, lon: center.lng };

    const revertFetchBookkeepingIfStillCurrent = () => {
      if (seq === fetchSeq) lastFetchedCenter = previousFetchedCenter;
    };

    const seq = ++fetchSeq;

    if (isOfflineMode()) {
      lokalitetsstatus?.replaceChildren();
      try {
        const offlineSites = await getAllOfflineLocations();
        if (seq !== fetchSeq) return;
        const offlineToRender = onlyOwnPrivateSites
          ? mergeCachedSites(offlineSites, hentAlleEgnePrivateLokaliteter())
          : offlineSites;
        if (offlineToRender.length > 0) renderSites(offlineToRender, { fitToBounds: false });
      } catch (e) {
        console.warn('Kunne ikke oppdatere lokaliteter:', e);
        revertFetchBookkeepingIfStillCurrent();
      }
      return;
    }

    try {
      await hentOgTegnLokaliteter(center, seq);
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      if (isHybridMode()) {
        try {
          const offlineSites = await getOfflineLocationsInBounds(createCenteredBounds(center.lat, center.lng, AUTO_FETCH_RADIUS_M * 2, AUTO_FETCH_RADIUS_M * 2));
          if (seq !== fetchSeq) return;
          if (offlineSites && offlineSites.length > 0) {
            renderSites(offlineSites, { fitToBounds: false });
            return;
          }
        } catch(fallbackErr) {}
      }
      revertFetchBookkeepingIfStillCurrent();
      console.warn('Kunne ikke oppdatere lokaliteter etter panorering:', e);
    }
  }, 600);
}

function selectLocation(locationName, locationId, isMine = false, explicitCoords = null) {
  const erEgenPrivat = Boolean(isMine);
  if (onlyOwnPrivateSites && !erEgenPrivat) return;
  localStorage.setItem('selectedLocation', locationName);
  if (locationId != null && locationId !== '') localStorage.setItem('selectedLocationId', String(locationId));
  else localStorage.removeItem('selectedLocationId');
  localStorage.setItem('selectedLocationIsMine', erEgenPrivat ? '1' : '0');
  const geo =
    explicitCoords ||
    (locationId != null && locationId !== '' ? renderedSiteGeoById.get(String(locationId)) : null) ||
    (locationName ? renderedSiteGeoByName.get(String(locationName).trim().toLowerCase()) : null) ||
    null;
  if (geo && Number.isFinite(Number(geo.lat)) && Number.isFinite(Number(geo.lon))) {
    try {
      const geoToStore = {
        ...geo,
        isMine: erEgenPrivat || Boolean(geo.isMine),
        isPrivate: erEgenPrivat || Boolean(geo.isPrivate),
        isSuper: Boolean(geo.isSuper),
      };
      localStorage.setItem('selectedLocationCoords', JSON.stringify(geoToStore));
    } catch (_) {}
  } else {
    localStorage.removeItem('selectedLocationCoords');
  }
  isNavigatingAfterSelection = true;
  try {
    localStorage.removeItem(MAP_RETURN_VIEW_KEY);
  } catch (_) {}
  window.location.href = byggReturUrlMedSiteId(returnToUrl, locationId);
}
window.selectLocation = selectLocation;

const fab = document.getElementById('add-site-fab');
const hint = document.getElementById('pin-drop-hint');
const cancelPinBtn = document.getElementById('cancel-pin-btn');
const panel = document.getElementById('create-site-panel');
const nameInput = document.getElementById('new-site-name');
const accuracySelect = document.getElementById('new-site-accuracy');
const createBtn = document.getElementById('panel-create-btn');
const panelCancelBtn = document.getElementById('panel-cancel-btn');
const panelStatus = document.getElementById('panel-status');
// Navneforslag fra Kartverket under navnefeltet. Fyller aldri feltet uten et trykk.
const stedsnavnForslag = initStedsnavnForslag({ container: document.getElementById('new-site-name-forslag'), input: nameInput });

function hasAoCredentials() {
  return hasActiveAoLogin();
}
if (hasAoCredentials() && fab) fab.style.display = '';

let pinDropMode = false, dropMarker = null, mapClickHandler = null, accuracyCircle = null;

function updateAccuracyCircle(latlng) {
  if (accuracyCircle) { map.removeLayer(accuracyCircle); accuracyCircle = null; }
  const radiusM = parseInt(accuracySelect.value, 10) || 0;
  if (radiusM > 0) {
    accuracyCircle = L.circle(latlng, { radius: radiusM, color: '#ef4444', weight: 2, dashArray: '5 5', fillColor: '#ef4444', fillOpacity: 0.12, interactive: false }).addTo(map);
  }
}
function removeAccuracyCircle() {
  if (accuracyCircle) { map.removeLayer(accuracyCircle); accuracyCircle = null; }
}

function enterPinDropMode() {
  if (typeof offlineSelectMode !== 'undefined' && offlineSelectMode) exitOfflineSelectMode();
  pinDropMode = true;
  if (typeof map.closePopup === 'function') map.closePopup();
  const container = map.getContainer();
  if (container) {
    container.classList.add('map-pin-drop-mode');
    container.style.cursor = 'crosshair';
  }
  fab.style.display = 'none'; hint.style.display = 'block'; cancelPinBtn.style.display = 'block';
  if (kartSok) { lukkKartSok(); kartSok.classList.add('skjult'); }

  mapClickHandler = (e) => {
    if (dropMarker) map.removeLayer(dropMarker);
    dropMarker = L.marker(e.latlng, {
      pane: 'pinDropPane',
      icon: L.icon({ iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-red.png', shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png', iconSize: [25, 41], iconAnchor: [12, 41], popupAnchor: [1, -34], shadowSize: [41, 41] }),
      draggable: true
    }).addTo(map);
    updateAccuracyCircle(e.latlng);
    dropMarker.on('drag', (ev) => updateAccuracyCircle(ev.target.getLatLng()));
    dropMarker.on('dragend', (ev) => { const p = ev.target.getLatLng(); stedsnavnForslag.oppdater(p.lat, p.lng); });
    hint.style.display = 'none'; cancelPinBtn.style.display = 'none';
    map.off('click', mapClickHandler);
    openCreatePanel();
    stedsnavnForslag.oppdater(e.latlng.lat, e.latlng.lng);
  };
  map.on('click', mapClickHandler);
}

function exitPinDropMode() {
  pinDropMode = false;
  hint.style.display = 'none'; cancelPinBtn.style.display = 'none'; panel.style.display = 'none';
  const container = map.getContainer();
  if (container) {
    container.classList.remove('map-pin-drop-mode');
    container.style.cursor = '';
  }
  if (mapClickHandler) { map.off('click', mapClickHandler); mapClickHandler = null; }
  if (dropMarker) { map.removeLayer(dropMarker); dropMarker = null; }
  removeAccuracyCircle();
  stedsnavnForslag.tom();
  if (kartSok) kartSok.classList.remove('skjult');
  if (hasAoCredentials() && fab) fab.style.display = '';
}

function openCreatePanel() {
  nameInput.value = ''; panelStatus.style.display = 'none'; createBtn.disabled = false; panel.style.display = 'block';
}
function showPanelStatus(msg, isError) {
  panelStatus.textContent = msg; panelStatus.style.display = 'block';
  panelStatus.style.background = isError ? 'rgba(239,68,68,0.15)' : 'rgba(34,197,94,0.15)';
  panelStatus.style.color = isError ? '#ef4444' : '#22c55e';
}

function addNewSiteMarker(name, lat, lon, siteId, accuracyM = 0) {
  if (siteId != null) manuallyPlacedSiteIds.add(String(siteId));
  // Nyoppretta privat lokalitet skal bruka same gule nål og radiussirkel som andre private lokalitetar
  const marker = L.marker([lat, lon], { icon: SHARED_PIN_ICONS.yellow }).addTo(map);
  marker._siteId = siteId != null ? String(siteId) : null;
  if (accuracyM > 0) {
    marker._radiusLayer = L.circle([lat, lon], {
      pane: 'siteRadiusPane',
      radius: accuracyM,
      color: SHARED_SITE_COLORS.yellow.stroke,
      weight: 2,
      opacity: 0.85,
      fillColor: SHARED_SITE_COLORS.yellow.fill,
      fillOpacity: 0,
      dashArray: '5 5',
    }).addTo(map);
  }
  marker.bindTooltip(`★ ${escapeHtml(name)}`, { permanent: true, direction: 'top', className: 'site-label mine-label', offset: [0, -35] });
  labelMarkers.push(marker);
  marker.bindPopup(`<strong>★ ${escapeHtml(name)}</strong><br><em>${t('map.just_created')}</em>`);
}

if (fab) fab.addEventListener('click', enterPinDropMode);
if (cancelPinBtn) cancelPinBtn.addEventListener('click', exitPinDropMode);
if (panelCancelBtn) panelCancelBtn.addEventListener('click', exitPinDropMode);
if (accuracySelect) accuracySelect.addEventListener('change', () => { if (dropMarker) updateAccuracyCircle(dropMarker.getLatLng()); });
if (createBtn) createBtn.addEventListener('click', async () => {
  const name = nameInput.value.trim();
  if (!name) { showPanelStatus(t('location.create_enter_name'), true); return; }
  if (!dropMarker) { showPanelStatus(t('map.create_no_position'), true); return; }
  const latlng = dropMarker.getLatLng();
  createBtn.disabled = true; showPanelStatus(t('location.create_logging_in'), false);

  try {
    const loggedIn = await ensureAoTokens();
    if (!loggedIn) { showPanelStatus(t('map.create_login_failed'), true); createBtn.disabled = false; return; }
    showPanelStatus(t('map.create_site.creating'), false);
    const accuracyM = parseInt(accuracySelect.value, 10) || 0;
    const result = await createAoSite(name, latlng.lat, latlng.lng, accuracyM);
    if (result.success) {
      showPanelStatus(result.message || t('map.create_site.created'), false);
      if (dropMarker) { map.removeLayer(dropMarker); dropMarker = null; }
      removeAccuracyCircle();
      stedsnavnForslag.tom();
      const newSiteId = (result.siteId > 0 || result.pending) ? result.siteId : null;
      const newSiteGeo = {
        lat: latlng.lat,
        lon: latlng.lng,
        isMine: true,
        isPrivate: true,
        isSuper: false,
        ...(accuracyM > 0 ? { acc: accuracyM } : {}),
      };
      if (newSiteId != null) renderedSiteGeoById.set(String(newSiteId), newSiteGeo);
      renderedSiteGeoByName.set(String(name).trim().toLowerCase(), newSiteGeo);
      addNewSiteMarker(name, latlng.lat, latlng.lng, result.siteId, accuracyM);
      if (!result.pending) {
        saveOpportunisticOfflineLocations([{
          id: result.siteId > 0 ? result.siteId : undefined,
          name,
          lat: latlng.lat,
          lon: latlng.lng,
          isMine: true,
          isPrivate: true,
          ...(accuracyM > 0 ? { acc: accuracyM } : {}),
          raw: {
            isPrivate: true,
            ...(accuracyM > 0 ? { accuracy: accuracyM } : {}),
          },
        }]).catch(() => {});
      }
      setTimeout(() => selectLocation(name, newSiteId, true, newSiteGeo), 1500);
    } else {
      showPanelStatus(result.message || result.error || t('location.create_unknown_error'), true);
      createBtn.disabled = false;
    }
  } catch (e) {
    showPanelStatus(t('location.create_network_error', { msg: e.message }), true); createBtn.disabled = false;
  }
});

const toggleOfflineBtn = document.getElementById('toggle-offline-area-btn');
const offlineAreasListBtn = document.getElementById('offline-areas-list-btn');
if (offlineAreasListBtn) {
  // Sikre at knappen har listeikon og er skjult ved oppstart (vises kun i områdevalg)
  offlineAreasListBtn.innerHTML = `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <line x1="8" y1="6" x2="21" y2="6"></line>
      <line x1="8" y1="12" x2="21" y2="12"></line>
      <line x1="8" y1="18" x2="21" y2="18"></line>
      <line x1="3" y1="6" x2="3.01" y2="6"></line>
      <line x1="3" y1="12" x2="3.01" y2="12"></line>
      <line x1="3" y1="18" x2="3.01" y2="18"></line>
    </svg>
  `;
  offlineAreasListBtn.style.display = 'none';
}

const downloadedAreasModalBackdrop = document.getElementById('downloaded-areas-modal-backdrop');
const downloadedAreasListEl = document.getElementById('downloaded-areas-list');
const closeDownloadedAreasBtn = document.getElementById('close-downloaded-areas-btn');

const mapTopProgressEl = document.getElementById('map-top-progress');
const mapTopProgressBarEl = document.getElementById('map-top-progress-bar');
const mapTopProgressTextEl = document.getElementById('map-top-progress-text');

const offlineDimsEl = document.getElementById('offline-area-dims');
const offlineLimitMsgEl = document.getElementById('offline-area-limit-msg');
const downloadOfflineBtn = document.getElementById('download-offline-area-btn');
const downloadOfflineLabelEl = document.getElementById('download-offline-area-label');

function setDownloadOfflineBtnText(text) {
  if (downloadOfflineLabelEl) downloadOfflineLabelEl.textContent = text;
  else if (downloadOfflineBtn) downloadOfflineBtn.textContent = text;
}

const offlineOverlayPane = map.createPane('offlineOverlayPane');
offlineOverlayPane.style.zIndex = 380;
offlineOverlayPane.style.pointerEvents = 'none';

const offlineAreaPane = map.createPane('offlineAreaPane');
offlineAreaPane.style.zIndex = 620;

const offlineHandlesPane = map.createPane('offlineHandlesPane');
offlineHandlesPane.style.zIndex = 750;

let currentOfflineBounds = null, offlineRectLayer = null, offlineCenterMarker = null;
let offlineDarkOverlayLayer = null;
const offlineCornerMarkers = {};
let isBoxDragging = false, boxDragStartLatLng = null, boxDragStartCenter = null;
let isDownloadingArea = false;

/**
 * Sørger for at meldinga under kartkrediteringa er rett posisjonert og at offline-panelet
 * nedst ikkje blir forskyvt (sidan manglande-posisjon-meldinga no ligg oppe til venstre).
 */
function updateBannerAndOfflinePanelLayout() {
  if (offlinePanel) {
    offlinePanel.style.removeProperty('margin-bottom');
    offlinePanel.style.removeProperty('transform');
  }
  requestAnimationFrame(syncTopLeftBannersPosition);
}

function formatKm(meters) { return (meters / 1000).toFixed(1).replace('.', ','); }

function updateOfflineUI(clamped = false) {
  if (!currentOfflineBounds) return;
  const { north, south, east, west } = currentOfflineBounds;
  const latLngBounds = [[south, west], [north, east]];
  const strokeColor = clamped ? '#f59e0b' : '#2563eb';
  if (offlineRectLayer) { offlineRectLayer.setBounds(latLngBounds); offlineRectLayer.setStyle({ color: strokeColor, fillColor: strokeColor }); }
  
  const cornerPositions = { nw: [north, west], ne: [north, east], se: [south, east], sw: [south, west] };
  Object.entries(cornerPositions).forEach(([key, pos]) => {
    if (offlineCornerMarkers[key]) {
      offlineCornerMarkers[key].setLatLng(pos);
      const handleEl = offlineCornerMarkers[key].getElement()?.querySelector('.offline-corner-handle');
      if (handleEl) handleEl.classList.toggle('is-clamped', clamped);
    }
  });

  if (offlineCenterMarker) {
    offlineCenterMarker.setLatLng([(north + south) / 2, (east + west) / 2]);
    const handleEl = offlineCenterMarker.getElement()?.querySelector('.offline-move-handle');
    if (handleEl) handleEl.classList.toggle('is-clamped', clamped);
  }

  const { widthM, heightM } = getBoundsDimensionsMeters(currentOfflineBounds);
  // Arealet og flistalet styrer nedlastinga — vis begge saman med anslag i MB
  // så brukaren ser tydeleg dersom 800-flistaket eller 250 km²-grensa avgrensar området.
  const arealKm2 = boundsAreaKm2(currentOfflineBounds);
  const antallFliser = countTilesForBounds(currentOfflineBounds, OFFLINE_ZOOM_LEVELS);
  const anslagMb = (antallFliser * KB_PER_FLIS) / 1024;
  const anslag = anslagMb >= 1
    ? `~${anslagMb.toFixed(anslagMb >= 10 ? 0 : 1).replace('.', ',')} MB`
    : `~${Math.round(antallFliser * KB_PER_FLIS)} KB`;
  if (offlineDimsEl) {
    offlineDimsEl.textContent =
      `${formatKm(widthM)} × ${formatKm(heightM)} km · ${Math.round(arealKm2)} km² · ${antallFliser} fliser (${anslag})`;
  }
  const tileCapReached = lastOfflineClampReason === 'tiles' || antallFliser >= MAX_OFFLINE_TILES_PER_AREA;
  const areaCapReached = lastOfflineClampReason === 'area' || (clamped && !tileCapReached);
  const limitActive = Boolean(clamped || tileCapReached || areaCapReached);
  if (offlinePanel) {
    offlinePanel.classList.toggle('is-clamped', limitActive);
  }
  if (offlineLimitMsgEl) {
    if (tileCapReached) {
      offlineLimitMsgEl.textContent = t('map.offline.limit_tiles_reached', { max: MAX_OFFLINE_TILES_PER_AREA });
      offlineLimitMsgEl.classList.add('limit-reached');
    } else if (areaCapReached) {
      offlineLimitMsgEl.textContent = t('map.offline.limit_area_reached', { max: MAX_OFFLINE_AREA_KM2 });
      offlineLimitMsgEl.classList.add('limit-reached');
    } else {
      offlineLimitMsgEl.textContent = t('map.offline.limit_hint', {
        maxKm2: MAX_OFFLINE_AREA_KM2,
        maxTiles: MAX_OFFLINE_TILES_PER_AREA,
      });
      offlineLimitMsgEl.classList.remove('limit-reached');
    }
  }
}

let lastOfflineClampReason = null;

function attachDirectHandleDrag(marker, onLatLngMove, onDragFinish) {
  const el = marker.getElement();
  if (!el) return;
  let activePointer = false;
  function onTouchMove(ev) {
    if (!activePointer || !ev.touches || ev.touches.length === 0) return;
    if (ev.cancelable) ev.preventDefault();
    const containerRect = map.getContainer().getBoundingClientRect();
    onLatLngMove(map.containerPointToLatLng(L.point(ev.touches[0].clientX - containerRect.left, ev.touches[0].clientY - containerRect.top)));
  }
  function onTouchEnd() {
    if (!activePointer) return;
    activePointer = false; map.dragging.enable();
    window.removeEventListener('touchmove', onTouchMove, { passive: false });
    window.removeEventListener('touchend', onTouchEnd); window.removeEventListener('touchcancel', onTouchEnd);
    if (typeof onDragFinish === 'function') onDragFinish();
  }
  el.addEventListener('touchstart', (ev) => {
    if (!ev.touches || ev.touches.length !== 1) return;
    ev.stopPropagation(); activePointer = true; map.dragging.disable();
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd); window.addEventListener('touchcancel', onTouchEnd);
  }, { passive: true });
  el.addEventListener('mousedown', (ev) => ev.stopPropagation());
}

function createCornerHandleMarker(cornerKey, initialLatLng) {
  const marker = L.marker(initialLatLng, {
    icon: L.divIcon({ className: '', html: `<div class="offline-handle-hit-corner corner-${cornerKey}" data-corner="${cornerKey}" title="Dra hjørnet for å endre størrelse"><div class="offline-corner-handle corner-${cornerKey}"></div></div>`, iconSize: [48, 48], iconAnchor: [24, 24] }),
    pane: 'offlineHandlesPane', draggable: true, zIndexOffset: 2000,
  }).addTo(map);

  const applyPos = (pos) => {
    if (!currentOfflineBounds) return;
    const { bounds, clamped, clampedReason } = resizeBoundsFromCorner(currentOfflineBounds, cornerKey, { lat: pos.lat, lon: pos.lng });
    lastOfflineClampReason = clamped ? clampedReason : null;
    currentOfflineBounds = bounds;
    updateOfflineUI(clamped);
  };

  marker.on('drag', () => applyPos(marker.getLatLng()));
  marker.on('dragend', () => { if (currentOfflineBounds) updateOfflineUI(false); });
  attachDirectHandleDrag(marker, applyPos, () => { updateOfflineUI(false); });
  return marker;
}

function onMapBoxDragMove(e) {
  if (!isBoxDragging || !boxDragStartLatLng || !boxDragStartCenter || !currentOfflineBounds) return;
  currentOfflineBounds = moveBoundsToCenter(currentOfflineBounds, boxDragStartCenter.lat + (e.latlng.lat - boxDragStartLatLng.lat), boxDragStartCenter.lon + (e.latlng.lng - boxDragStartLatLng.lng));
  updateOfflineUI(false);
}

function stopMapBoxDrag() {
  if (!isBoxDragging) return;
  isBoxDragging = false; boxDragStartLatLng = null; boxDragStartCenter = null;
  map.dragging.enable(); map.off('mousemove', onMapBoxDragMove); map.off('mouseup', stopMapBoxDrag);
}

/**
 * Slår sammen overlappende rektangler til ikke-overlappende rektangler som dekker nøyaktig
 * samme område. Nødvendig for det mørke laget: Leaflet tegner polygoner med fill-rule «evenodd»,
 * så et punkt der to hull overlapper telles to ganger og blir fylt (mørkt) igjen — som om
 * området ikke var lastet ned.
 * @param {Array<{south:number, west:number, north:number, east:number}>} rects
 * @returns {Array<{south:number, west:number, north:number, east:number}>}
 */
function unionRectangles(rects) {
  const xs = [...new Set(rects.flatMap((r) => [r.west, r.east]))].sort((a, b) => a - b);
  const strips = [];

  // Del kartet i vertikale striper mellom alle kant-koordinatene, og slå sammen y-intervallene
  // som dekker hver stripe.
  for (let i = 0; i < xs.length - 1; i++) {
    const x0 = xs[i];
    const x1 = xs[i + 1];
    const intervals = rects
      .filter((r) => r.west <= x0 && r.east >= x1)
      .map((r) => [r.south, r.north])
      .sort((a, b) => a[0] - b[0]);
    const merged = [];
    intervals.forEach(([south, north]) => {
      const last = merged[merged.length - 1];
      if (last && south <= last[1]) last[1] = Math.max(last[1], north);
      else merged.push([south, north]);
    });
    merged.forEach(([south, north]) => strips.push({ south, west: x0, north, east: x1 }));
  }

  // Slå sammen nabostriper med identisk y-intervall til ett rektangel (færre hull, færre sømmer)
  const result = [];
  strips.forEach((strip) => {
    const prev = result.find((r) => r.south === strip.south && r.north === strip.north && r.east === strip.west);
    if (prev) prev.east = strip.east;
    else result.push({ ...strip });
  });
  return result;
}

async function updateOfflineDarkOverlay() {
  if (!offlineSelectMode) return;
  try {
    const areas = await getOfflineAreas();
    const worldRing = [
      [-90, -180],
      [-90, 180],
      [90, 180],
      [90, -180],
    ];
    // Overlappende områder må slås sammen, ellers blir overlappen mørk (se unionRectangles).
    // Utløpte og rydda område har ikkje lenger aktive kartfliser i cachen.
    const holes = unionRectangles(
      (Array.isArray(areas) ? areas : [])
        .filter((a) => a && a.bounds && typeof a.bounds.south === 'number' && !a.tilesExpiredCleanedAt)
        .map((a) => a.bounds),
    )
      .map((b) => [
        [b.south, b.west],
        [b.north, b.west],
        [b.north, b.east],
        [b.south, b.east],
      ]);

    if (offlineDarkOverlayLayer) {
      map.removeLayer(offlineDarkOverlayLayer);
      offlineDarkOverlayLayer = null;
    }

    offlineDarkOverlayLayer = L.polygon([worldRing, ...holes], {
      pane: 'offlineOverlayPane',
      color: 'transparent',
      fillColor: '#0f172a',
      fillOpacity: 0.45,
      interactive: false,
    }).addTo(map);
  } catch (err) {
    console.warn('Kunne ikke oppdatere mørkt overlay for offline-områder:', err);
  }
}

function enterOfflineSelectMode() {
  if (pinDropMode) exitPinDropMode();
  offlineSelectMode = true;
  if (kartSok) { lukkKartSok(); kartSok.classList.add('skjult'); }

  // Brukeren har åpnet offline-valg: deaktiver oppstartssikringa
  userHasMovedMap = true;
  startViewGuardUntil = 0;

  if (toggleOfflineBtn) toggleOfflineBtn.textContent = t('map.offline_close_select');
  if (offlineAreasListBtn) offlineAreasListBtn.style.display = 'flex';
  if (offlinePanel) offlinePanel.style.display = 'block';
  if (downloadOfflineBtn) {
    downloadOfflineBtn.style.display = 'inline-flex';
    if (!isDownloadingArea) setDownloadOfflineBtnText(t('map.offline_download_btn'));
  }
  updateDownloadButtonOfflineState();
  updateBannerAndOfflinePanelLayout();

  lastOfflineClampReason = null;
  const center = map.getCenter();
  currentOfflineBounds = createCenteredBounds(center.lat, center.lng, DEFAULT_OFFLINE_AREA_SIDE_M, DEFAULT_OFFLINE_AREA_SIDE_M);
  const { north, south, east, west } = currentOfflineBounds;

  offlineRectLayer = L.rectangle([[south, west], [north, east]], { pane: 'offlineAreaPane', color: '#2563eb', weight: 3, dashArray: '6 4', fillColor: '#2563eb', fillOpacity: 0.14, interactive: true }).addTo(map);
  offlineRectLayer.on('mousedown', (e) => {
    L.DomEvent.stopPropagation(e); isBoxDragging = true; boxDragStartLatLng = e.latlng;
    boxDragStartCenter = { lat: (currentOfflineBounds.north + currentOfflineBounds.south) / 2, lon: (currentOfflineBounds.east + currentOfflineBounds.west) / 2 };
    map.dragging.disable(); map.on('mousemove', onMapBoxDragMove); map.on('mouseup', stopMapBoxDrag);
  });

  offlineCornerMarkers.nw = createCornerHandleMarker('nw', [north, west]);
  offlineCornerMarkers.ne = createCornerHandleMarker('ne', [north, east]);
  offlineCornerMarkers.se = createCornerHandleMarker('se', [south, east]);
  offlineCornerMarkers.sw = createCornerHandleMarker('sw', [south, west]);

  offlineCenterMarker = L.marker([(north + south) / 2, (east + west) / 2], {
    icon: L.divIcon({ className: '', html: `<div class="offline-handle-hit-center" title="${escapeHtml(t('map.offline_drag_center'))}"><div class="offline-move-handle">✥</div></div>`, iconSize: [56, 56], iconAnchor: [28, 28] }),
    pane: 'offlineHandlesPane', draggable: true, zIndexOffset: 2100,
  }).addTo(map);

  const applyCenter = (pos) => {
    if (currentOfflineBounds) { currentOfflineBounds = moveBoundsToCenter(currentOfflineBounds, pos.lat, pos.lng); updateOfflineUI(false); }
  };
  offlineCenterMarker.on('drag', () => applyCenter(offlineCenterMarker.getLatLng()));
  attachDirectHandleDrag(offlineCenterMarker, applyCenter, () => updateOfflineUI(false));

  updateOfflineUI(false);
  updateOfflineDarkOverlay();

  // Fast zoom-nivå 11 når offline-område opnast
  const centerPoint = [(north + south) / 2, (east + west) / 2];
  map.setView(centerPoint, 11, { animate: true });
}

function exitOfflineSelectMode() {
  stopMapBoxDrag(); offlineSelectMode = false; lastOfflineClampReason = null;
  if (kartSok) kartSok.classList.remove('skjult');
  if (toggleOfflineBtn) toggleOfflineBtn.textContent = t('map.offline_open_btn');
  if (offlineAreasListBtn) offlineAreasListBtn.style.display = 'none';
  if (offlinePanel) offlinePanel.style.display = 'none';
  if (downloadOfflineBtn) downloadOfflineBtn.style.display = 'none';
  updateBannerAndOfflinePanelLayout();

  if (offlineRectLayer) { map.removeLayer(offlineRectLayer); offlineRectLayer = null; }
  if (offlineCenterMarker) { map.removeLayer(offlineCenterMarker); offlineCenterMarker = null; }
  if (offlineDarkOverlayLayer) { map.removeLayer(offlineDarkOverlayLayer); offlineDarkOverlayLayer = null; }
  Object.keys(offlineCornerMarkers).forEach((key) => {
    if (offlineCornerMarkers[key]) { map.removeLayer(offlineCornerMarkers[key]); delete offlineCornerMarkers[key]; }
  });
}

if (toggleOfflineBtn) toggleOfflineBtn.addEventListener('click', () => { offlineSelectMode ? exitOfflineSelectMode() : enterOfflineSelectMode(); });

const mapTopProgressAbortBtnEl = document.getElementById('map-top-progress-abort-btn');
let activeDownloadAbortController = null;

if (mapTopProgressAbortBtnEl) {
  mapTopProgressAbortBtnEl.addEventListener('click', () => {
    if (activeDownloadAbortController) {
      mapTopProgressAbortBtnEl.disabled = true;
      activeDownloadAbortController.abort();
    }
  });
}

function setTileDownloadProgressVisible(
  visible,
  text = t('map.offline.downloading_tiles'),
  percent = null,
  { abortable = false } = {},
) {
  if (mapTopProgressEl) {
    if (visible) {
      if (mapTopProgressTextEl) mapTopProgressTextEl.textContent = text;
      if (mapTopProgressBarEl) {
        if (percent !== null) {
          mapTopProgressBarEl.style.width = `${Math.min(100, Math.max(5, Math.round(percent)))}%`;
        } else {
          mapTopProgressBarEl.style.width = '30%';
        }
      }
      if (mapTopProgressAbortBtnEl) {
        mapTopProgressAbortBtnEl.style.display = abortable ? 'inline-flex' : 'none';
        if (!abortable) mapTopProgressAbortBtnEl.disabled = false;
      }
      mapTopProgressEl.style.display = 'flex';
    } else {
      mapTopProgressEl.style.display = 'none';
      if (mapTopProgressBarEl) mapTopProgressBarEl.style.width = '0%';
      if (mapTopProgressAbortBtnEl) {
        mapTopProgressAbortBtnEl.style.display = 'none';
        mapTopProgressAbortBtnEl.disabled = false;
      }
    }
  }
}

/** Offline-modus: gjer nedlastingsknappen grå (men trykkbar, så me kan forklara kvifor). */
function updateDownloadButtonOfflineState() {
  const blocked = isOfflineMode();
  const btn = document.getElementById('download-offline-area-btn');
  if (btn) {
    btn.classList.toggle('is-offline-blocked', blocked);
    btn.setAttribute('aria-disabled', blocked ? 'true' : 'false');
    btn.title = blocked ? t('map.offline.download_blocked') : t('map.offline_download_this');
  }
}
updateDownloadButtonOfflineState();
window.addEventListener('network_mode_changed', () => {
  updateDownloadButtonOfflineState();
  applyNetworkModeToMap({ force: true });
  refreshMapExpiredAlert({ runCleanup: true });
});
window.addEventListener('online', () => {
  refreshMapExpiredAlert({ runCleanup: true });
});
window.addEventListener('storage', (e) => {
  updateDownloadButtonOfflineState();
  if (!e || !e.key || e.key === 'network_mode_v1' || e.key === 'offline_mode_v1') {
    applyNetworkModeToMap();
    refreshMapExpiredAlert({ runCleanup: true });
  }
});

async function startOfflineAreaDownload() {
  if (isDownloadingArea) return;
  if (isOfflineMode()) {
    openMessageModal(t('map.offline.download_blocked'));
    return;
  }
  if (!currentOfflineBounds) return;
  const targetBounds = { ...currentOfflineBounds };

  const activeTemplate = KARTVERKET_TOPO_URL_TEMPLATE;
  const allTiles = calculateTilesForBounds(targetBounds, OFFLINE_ZOOM_LEVELS, activeTemplate);
  const totalTilesCount = allTiles.length;
  const targetAreaId = formatAreaId(targetBounds);

  // 1. Sjekk hardt flistak (800) og totalgrenser (maks 10 område / 4 000 fliser) før nedlasting
  const existingAreas = await ensureOfflineAreaTileTimestamps().catch(() => []);
  const limits = checkOfflineAreaLimits(existingAreas, totalTilesCount, {
    replaceAreaId: targetAreaId,
  });
  if (!limits.allowed) {
    if (limits.reason === 'tile_cap') {
      openMessageModal(t('map.offline.limit_tiles_reached', { max: limits.maxTilesPerArea }));
    } else if (limits.reason === 'max_areas') {
      openMessageModal(t('map.offline.max_areas_reached', { max: limits.maxAreas }));
    } else {
      openMessageModal(t('map.offline.max_total_tiles_reached', {
        projected: limits.projectedTileCount,
        max: limits.maxTotalTiles,
      }));
    }
    return;
  }

  let cache = null;
  if (typeof caches !== 'undefined') {
    try { cache = await caches.open(MAP_TILE_CACHE_NAME); } catch (_) {}
  }

  const tilesToDownload = [];
  if (cache) {
    for (const tileItem of allTiles) {
      const tileUrl = typeof tileItem === 'string' ? tileItem : tileItem.url;
      if (tileUrl) {
        const inCache = await cache.match(tileUrl);
        if (!inCache) tilesToDownload.push(tileItem);
      } else { tilesToDownload.push(tileItem); }
    }
  } else {
    tilesToDownload.push(...allTiles);
  }

  // 2. Sjekk ledig lagringskvote før nedlasting startar
  if (tilesToDownload.length > 0) {
    const quota = await checkStorageQuotaForTiles(tilesToDownload.length);
    if (!quota.ok) {
      openMessageModal(t('map.offline.quota_low', {
        needMb: formatOfflineMB(quota.requiredBytes),
        availMb: formatOfflineMB(quota.availableBytes || 0),
      }));
      return;
    }
  }

  isDownloadingArea = true;
  activeDownloadAbortController = typeof AbortController === 'function' ? new AbortController() : null;
  if (downloadOfflineBtn) {
    downloadOfflineBtn.disabled = true;
    setDownloadOfflineBtnText(t('map.offline.downloading_locations'));
  }
  setTileDownloadProgressVisible(true, t('map.offline.downloading_locations'), 10, { abortable: true });

  try {
    const signal = activeDownloadAbortController?.signal;
    const existingOfflineSites = await getOfflineLocationsInBounds(targetBounds).catch(() => []);
    let sitesInArea = [], savedInfo = null, sitesAlreadyDownloaded = false;
    const showOthersPrivate = shouldShowOthersPrivateSites();

    if (isOfflineMode()) {
      sitesInArea = existingOfflineSites;
      sitesAlreadyDownloaded = existingOfflineSites.length > 0;
      let pubCount = 0, privCount = 0;
      existingOfflineSites.forEach((s) => { if (isPrivateSite(s) || s.isMine) privCount++; else pubCount++; });
      savedInfo = { publicCount: pubCount, privateCount: privCount, name: t('map.offline_downloaded_area') };
    } else {
      let isLoggedIn = hasActiveAoLogin();
      let fetchedSites = [];
      try {
        if (isLoggedIn) isLoggedIn = await ensureAoPrivateSites();
        if (!signal?.aborted) {
          fetchedSites = await fetchAoSitesByBounds(targetBounds, false, signal ? { signal } : {});
        }
      } catch (err) { }

      // Dersom brukaren avbraut under lokasjonshenting, lagrar me ikkje område i IndexedDB
      if (signal?.aborted) {
        openDownloadModal(0, 0, false, totalTilesCount, 0, {
          aborted: true,
          cached: 0,
          total: totalTilesCount,
          failed: 0,
        });
        return;
      }

      const fallbackSites = [...existingOfflineSites, ...currentRenderedSites];
      const filteredSites = filterSitesForOfflineDownload(mergeCachedSites(fallbackSites, fetchedSites), [], {
        isLoggedIn,
        showOthersPrivate,
        cachedPrivateSites: isLoggedIn ? getCachedPrivateSites() : [],
      });
      sitesInArea = filterSitesInBounds(filteredSites, targetBounds);
    }

    const tilesAlreadyDownloaded = tilesToDownload.length === 0;
    let failedCount = 0;
    let tileResult = null;

    if (tilesAlreadyDownloaded) {
      if (downloadOfflineBtn) setDownloadOfflineBtnText(t('map.offline.tiles_already_saved'));
    } else {
      setTileDownloadProgressVisible(true, `${t('map.offline.downloading_tiles')} (0/${tilesToDownload.length})`, 25, { abortable: true });
      tileResult = await downloadTilesInBatches(tilesToDownload, {
        batchSize: MAX_TILE_BATCH_SIZE,
        cacheName: MAP_TILE_CACHE_NAME,
        signal,
        onProgress: ({ completed, total }) => {
          const pct = total > 0 ? 25 + (completed / total) * 70 : 50;
          const progressText = `${t('map.offline.downloading_tiles_short')} (${completed}/${total}) …`;
          setTileDownloadProgressVisible(true, progressText, pct, { abortable: true });
          if (downloadOfflineBtn) setDownloadOfflineBtnText(progressText);
        },
      });
      failedCount = tileResult.failed || 0;
    }

    // Ikkje lagra eit uferdig/avbrote område med 180-dagars TTL og fullt flistal i IndexedDB
    if (signal?.aborted || tileResult?.aborted) {
      openDownloadModal(
        0,
        0,
        false,
        totalTilesCount,
        failedCount,
        tileResult || { aborted: true, cached: 0, total: totalTilesCount, failed: 0 },
      );
      return;
    }

    if (!isOfflineMode()) {
      const minRequiredCached = tileResult && tileResult.total > 0 ? Math.ceil(tileResult.total * 0.95) : 0;
      const tilesSucceededCleanly =
        !tilesAlreadyDownloaded &&
        Boolean(tileResult) &&
        !tileResult.aborted &&
        !tileResult.quotaExceeded &&
        !tileResult.rateLimited &&
        !tileResult.serviceUnavailable &&
        (tileResult.failed === 0 || (tileResult.total > 0 && tileResult.cached >= minRequiredCached));

      savedInfo = await saveOfflineAreaLocations(targetBounds, sitesInArea, {
        showOthersPrivate,
        allSites: currentRenderedSites,
        tileCount: totalTilesCount,
        resetTileTimestamps: tilesSucceededCleanly,
      });
    }

    clearFallbackTileMemo();
    renderSites(sitesInArea, { fitToBounds: false });
    await updateOfflineDarkOverlay();
    await refreshMapExpiredAlert({ runCleanup: false });
    openDownloadModal(
      savedInfo.publicCount,
      savedInfo.privateCount,
      sitesAlreadyDownloaded && tilesAlreadyDownloaded,
      totalTilesCount,
      failedCount,
      tileResult,
    );
  } catch (e) {
    openMessageModal(t('map.offline.error_network', { failed: totalTilesCount, total: totalTilesCount }));
  } finally {
    activeDownloadAbortController = null;
    setTileDownloadProgressVisible(false);
    isDownloadingArea = false;
    if (downloadOfflineBtn) {
      downloadOfflineBtn.disabled = false;
      setDownloadOfflineBtnText(t('map.offline_download_btn'));
    }
  }
}

if (downloadOfflineBtn) {
  downloadOfflineBtn.addEventListener('click', startOfflineAreaDownload);
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function refreshSingleOfflineAreaTiles(area) {
  if (!area || !area.bounds || isDownloadingArea) return;
  // Lukk «Nedlasta område» med ein gong slik at verken topp-framdriftsvisaren
  // (med Avbryt-knapp) eller resultatmodalen hamnar bak bakgrunnssløringa.
  closeDownloadedAreasModal();

  if (isOfflineMode() || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    openMessageModal(t('map.offline.download_blocked'));
    return;
  }

  const areaName = area.name || t('map.offline_downloaded_area');
  const allTiles = calculateTilesForBounds(area.bounds, OFFLINE_ZOOM_LEVELS, KARTVERKET_TOPO_URL_TEMPLATE);
  const existingAreas = await ensureOfflineAreaTileTimestamps().catch(() => []);
  const limits = checkOfflineAreaLimits(existingAreas, allTiles.length, {
    replaceAreaId: area.areaId,
  });
  if (!limits.allowed) {
    if (limits.reason === 'tile_cap') {
      openMessageModal(t('map.offline.refresh_over_tile_cap', { max: limits.maxTilesPerArea }));
      return;
    }
    if (limits.reason === 'max_total_tiles') {
      openMessageModal(t('map.offline.max_total_tiles_reached', {
        projected: limits.projectedTileCount,
        max: limits.maxTotalTiles,
      }));
      return;
    }
  }

  const quota = await checkStorageQuotaForTiles(allTiles.length);
  if (!quota.ok) {
    openMessageModal(t('map.offline.quota_low', {
      needMb: formatOfflineMB(quota.requiredBytes),
      availMb: formatOfflineMB(quota.availableBytes || 0),
    }));
    return;
  }

  isDownloadingArea = true;
  activeDownloadAbortController = typeof AbortController === 'function' ? new AbortController() : null;
  if (mapTopProgressAbortBtnEl) mapTopProgressAbortBtnEl.disabled = false;
  setTileDownloadProgressVisible(true, `${t('map.areas_refreshing')} (0/${allTiles.length})`, 15, { abortable: true });

  let resultMessage = null;
  try {
    const result = await downloadTilesInBatches(allTiles, {
      batchSize: MAX_TILE_BATCH_SIZE,
      cacheName: MAP_TILE_CACHE_NAME,
      forceRefresh: true,
      signal: activeDownloadAbortController?.signal,
      onProgress: ({ completed, total }) => {
        const pct = total > 0 ? 15 + (completed / total) * 80 : 50;
        setTileDownloadProgressVisible(true, `${t('map.areas_refreshing')} (${completed}/${total})`, pct, { abortable: true });
      },
    });

    // Krev at flisnedlastinga faktisk lukkast skikkeleg (ingen hard-stop og minst 95 % av flisene cacha)
    // før 180-dagars TTL blir nullstilt.
    const minRequiredCached = result.total > 0 ? Math.ceil(result.total * 0.95) : 0;
    const succeededCleanly =
      !result.aborted &&
      !result.quotaExceeded &&
      !result.rateLimited &&
      !result.serviceUnavailable &&
      (result.failed === 0 || (result.total > 0 && result.cached >= minRequiredCached));
    if (succeededCleanly) {
      await updateOfflineAreaTileTimestamps(area.areaId, { tileCount: allTiles.length });
    }

    clearFallbackTileMemo();
    await updateOfflineDarkOverlay();
    await refreshMapExpiredAlert({ runCleanup: false });
    if (downloadedAreasModalBackdrop && downloadedAreasModalBackdrop.style.display === 'flex') {
      await renderDownloadedAreasList();
    }

    if (result.aborted) {
      resultMessage = t('map.offline.aborted_msg', { cached: result.cached, total: result.total });
    } else if (result.quotaExceeded) {
      resultMessage = t('map.offline.error_quota', { cached: result.cached, total: result.total });
    } else if (result.rateLimited || result.stopReason === 'rate_limit' || result.stopReason === 'forbidden') {
      resultMessage = t('map.offline.error_rate_limit', {
        status: result.failedStatus || '429',
        cached: result.cached,
        total: result.total,
      });
    } else if (result.serviceUnavailable || result.stopReason === 'service_unavailable') {
      resultMessage = t('map.offline.error_service_unavailable', {
        status: result.failedStatus || '503',
        cached: result.cached,
        total: result.total,
      });
    } else if (!succeededCleanly && result.failed > 0) {
      resultMessage = t('map.offline.error_network', { failed: result.failed, total: result.total });
    } else if (result.failed > 0) {
      resultMessage = `${t('map.areas_refresh_done', { name: areaName, cached: result.cached, total: result.total })}\n\n${t('map.offline.error_network', { failed: result.failed, total: result.total })}`;
    } else {
      resultMessage = t('map.areas_refresh_done', { name: areaName, cached: result.cached, total: result.total });
    }
  } catch (err) {
    console.error('Feil ved oppdatering av kartfliser:', err);
    resultMessage = t('map.offline.error_network', { failed: allTiles.length, total: allTiles.length });
  } finally {
    activeDownloadAbortController = null;
    setTileDownloadProgressVisible(false);
    isDownloadingArea = false;
  }

  if (resultMessage) {
    openMessageModal(resultMessage);
  }
}

async function renderDownloadedAreasList() {
  if (!downloadedAreasListEl) return;
  downloadedAreasListEl.innerHTML = `<div style="padding:14px;text-align:center;color:#64748b;font-size:14px;">${t('map.areas_loading')}</div>`;

  try {
    const areas = await ensureOfflineAreaTileTimestamps();
    if (!areas || areas.length === 0) {
      downloadedAreasListEl.innerHTML = `<div style="padding:24px 12px;text-align:center;color:#64748b;font-size:14px;">${t('map.areas_empty')}</div>`;
      return;
    }

    const canRefreshOnline = !isOfflineMode() && (typeof navigator === 'undefined' || navigator.onLine !== false);
    downloadedAreasListEl.innerHTML = '';
    areas.forEach((area) => {
      const itemEl = document.createElement('div');
      itemEl.className = 'downloaded-area-item';
      itemEl.style.cssText = 'display:flex;align-items:center;justify-content:space-between;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;gap:8px;';

      const { widthM, heightM } = getBoundsDimensionsMeters(area.bounds || {});
      const dimStr = `${formatKm(widthM)} × ${formatKm(heightM)} km`;
      const count = area.totalCount != null ? area.totalCount : ((area.publicCount || 0) + (area.privateCount || 0));
      const areaName = area.name || t('map.offline_downloaded_area');
      const expiry = getAreaTileExpiryStatus(area);

      let expiryText;
      let expiryStyle;
      if (expiry.expired) {
        expiryText = t('map.areas_expired');
        expiryStyle = 'display:inline-block;margin-top:4px;padding:2px 7px;border-radius:5px;font-size:11px;font-weight:700;background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;';
      } else if (expiry.expiringSoon) {
        expiryText = expiry.daysLeft === 1
          ? t('map.areas_day_left_one')
          : t('map.areas_days_left', { days: expiry.daysLeft });
        expiryStyle = 'display:inline-block;margin-top:4px;padding:2px 7px;border-radius:5px;font-size:11px;font-weight:700;background:#fffbeb;color:#b45309;border:1px solid #fde68a;';
      } else {
        expiryText = t('map.areas_days_left', { days: expiry.daysLeft });
        expiryStyle = 'display:inline-block;margin-top:4px;padding:2px 7px;border-radius:5px;font-size:11px;font-weight:600;background:#f1f5f9;color:#475569;border:1px solid #e2e8f0;';
      }

      const infoWrap = document.createElement('div');
      infoWrap.style.cssText = 'flex:1;cursor:pointer;min-width:0;';
      infoWrap.setAttribute('role', 'button');
      infoWrap.setAttribute('tabindex', '0');
      infoWrap.setAttribute('title', t('map.areas_center_title'));
      infoWrap.innerHTML = `
        <div style="font-weight:700;font-size:15px;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(areaName)}</div>
        <div style="font-size:12px;color:#64748b;margin-top:2px;">${t('map.areas_sites_count', { count, dim: dimStr })}</div>
        <div class="downloaded-area-expiry" style="${expiryStyle}">${escapeHtml(expiryText)}</div>
      `;

      // Eit trykk på eit område sentrerer og justerer zoom for dette området
      infoWrap.addEventListener('click', () => {
        if (downloadedAreasModalBackdrop) downloadedAreasModalBackdrop.style.display = 'none';
        if (area.bounds) {
          const { north, south, east, west } = area.bounds;
          map.fitBounds([[south, west], [north, east]], { padding: [30, 30], maxZoom: 15 });
        }
      });

      const actionsWrap = document.createElement('div');
      actionsWrap.style.cssText = 'display:flex;align-items:center;gap:6px;flex-shrink:0;';

      // Oppfriskingsknapp: lastar ned kartflisene på nytt og nullstiller 180-dagars TTL (berre aktiv online)
      const refreshBtn = document.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.className = 'downloaded-area-refresh-btn';
      refreshBtn.disabled = !canRefreshOnline;
      refreshBtn.setAttribute('aria-label', t('map.areas_refresh_aria', { name: areaName }));
      refreshBtn.setAttribute(
        'title',
        canRefreshOnline ? t('map.areas_refresh_aria', { name: areaName }) : t('map.areas_refresh_offline_title'),
      );
      refreshBtn.style.cssText = canRefreshOnline
        ? 'width:40px;height:40px;display:flex;align-items:center;justify-content:center;background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe;border-radius:6px;cursor:pointer;font-size:16px;flex-shrink:0;'
        : 'width:40px;height:40px;display:flex;align-items:center;justify-content:center;background:#f1f5f9;color:#94a3b8;border:1px solid #e2e8f0;border-radius:6px;cursor:not-allowed;font-size:16px;flex-shrink:0;opacity:0.65;';
      refreshBtn.textContent = '🔄';
      refreshBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!canRefreshOnline || isDownloadingArea) return;
        refreshBtn.disabled = true;
        await refreshSingleOfflineAreaTiles(area);
      });

      // Eit trykk på søppelbøtteikon til høgre for området slettar området frå lokal cache/offline område
      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.setAttribute('aria-label', t('map.areas_delete_aria', { name: areaName }));
      deleteBtn.setAttribute('title', t('map.areas_delete_aria', { name: areaName }));
      deleteBtn.style.cssText = 'width:40px;height:40px;display:flex;align-items:center;justify-content:center;background:#fee2e2;color:#dc2626;border:1px solid #fecaca;border-radius:6px;cursor:pointer;font-size:16px;flex-shrink:0;';
      deleteBtn.innerHTML = '🗑️';

      deleteBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        deleteBtn.disabled = true;
        try {
          await deleteOfflineArea(area.areaId);
          await renderDownloadedAreasList();
          await updateOfflineDarkOverlay();
          await refreshMapExpiredAlert({ runCleanup: false });
          const remaining = await getAllOfflineLocations().catch(() => []);
          renderSites(remaining, { fitToBounds: false });
        } catch (err) {
          console.error('Feil ved sletting av område:', err);
          deleteBtn.disabled = false;
        }
      });

      actionsWrap.appendChild(refreshBtn);
      actionsWrap.appendChild(deleteBtn);
      itemEl.appendChild(infoWrap);
      itemEl.appendChild(actionsWrap);
      downloadedAreasListEl.appendChild(itemEl);
    });
  } catch (err) {
    downloadedAreasListEl.innerHTML = `<div style="padding:14px;text-align:center;color:#dc2626;font-size:13px;">${t('map.areas_load_error')}</div>`;
  }
}

function openDownloadedAreasModal() {
  if (!downloadedAreasModalBackdrop || isDownloadingArea) return;
  downloadedAreasModalBackdrop.style.display = 'flex';
  renderDownloadedAreasList();
}

function closeDownloadedAreasModal() {
  if (downloadedAreasModalBackdrop) downloadedAreasModalBackdrop.style.display = 'none';
}

if (offlineAreasListBtn) {
  offlineAreasListBtn.addEventListener('click', openDownloadedAreasModal);
}
if (closeDownloadedAreasBtn) {
  closeDownloadedAreasBtn.addEventListener('click', closeDownloadedAreasModal);
}
if (downloadedAreasModalBackdrop) {
  downloadedAreasModalBackdrop.addEventListener('click', (e) => {
    if (e.target === downloadedAreasModalBackdrop) closeDownloadedAreasModal();
  });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && downloadedAreasModalBackdrop && downloadedAreasModalBackdrop.style.display === 'flex') {
    closeDownloadedAreasModal();
  }
});

const EXPIRED_ALERT_DISMISS_KEY = 'kryss_expired_map_alert_dismissed';
const mapExpiredAlertEl = document.getElementById('map-expired-alert');
const mapExpiredAlertOpenBtn = document.getElementById('map-expired-alert-open');
const mapExpiredAlertTextEl = document.getElementById('map-expired-alert-text');
const mapExpiredAlertDismissBtn = document.getElementById('map-expired-alert-dismiss');

if (mapExpiredAlertOpenBtn) {
  mapExpiredAlertOpenBtn.addEventListener('click', openDownloadedAreasModal);
}
if (mapExpiredAlertDismissBtn) {
  mapExpiredAlertDismissBtn.addEventListener('click', () => {
    try { sessionStorage.setItem(EXPIRED_ALERT_DISMISS_KEY, '1'); } catch { /* ignorer */ }
    if (mapExpiredAlertEl) {
      mapExpiredAlertEl.hidden = true;
      mapExpiredAlertEl.style.display = 'none';
    }
  });
}

async function refreshMapExpiredAlert({ runCleanup = false } = {}) {
  try {
    const onlineNow = !isOfflineMode() && (typeof navigator === 'undefined' || navigator.onLine !== false);
    if (!onlineNow) {
      if (mapExpiredAlertEl) {
        mapExpiredAlertEl.hidden = true;
        mapExpiredAlertEl.style.display = 'none';
      }
      return;
    }

    let expiredCount = 0;
    if (runCleanup) {
      const res = await cleanupExpiredAreaTilesIfOnline();
      expiredCount = res.expiredAreaCount || 0;
      if (res.deletedTiles > 0) {
        await updateOfflineDarkOverlay();
      }
    } else {
      const areas = await ensureOfflineAreaTileTimestamps();
      expiredCount = areas.filter((a) => a && getAreaTileExpiryStatus(a).expired).length;
    }

    let dismissed = false;
    try { dismissed = sessionStorage.getItem(EXPIRED_ALERT_DISMISS_KEY) === '1'; } catch { dismissed = false; }

    if (mapExpiredAlertEl) {
      if (expiredCount > 0 && !dismissed) {
        if (mapExpiredAlertTextEl) {
          mapExpiredAlertTextEl.textContent = expiredCount === 1
            ? t('map.expired_banner_text', { n: expiredCount })
            : t('map.expired_banner_plural', { n: expiredCount });
        }
        mapExpiredAlertEl.hidden = false;
        mapExpiredAlertEl.style.display = 'flex';
      } else {
        mapExpiredAlertEl.hidden = true;
        mapExpiredAlertEl.style.display = 'none';
      }
    }
  } catch {
    // Aldri blokker kartet ved varselsjekk
  }
}

refreshMapExpiredAlert({ runCleanup: true });

try {
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('openAreas') === '1') {
    openDownloadedAreasModal();
  }
} catch {
  // Ignorer ugyldig URL-parameter
}
}

startMapUI();

// toggle-labels-btn (tekst/tittel) blir eigd av anvendVisning(), ikkje statisk
// data-i18n-markup — den les allereie aktivt språk via t()/tFor(), men må køyrast
// på nytt for at eit språkbyte skal visast utan full sideoppfrisking.
document.addEventListener('i18n:language-changed', () => {
  if (isObservationsOverviewMode) return;
  if (typeof anvendVisning === 'function') anvendVisning();
  if (typeof updateDownloadButtonOfflineState === 'function') updateDownloadButtonOfflineState();
});
