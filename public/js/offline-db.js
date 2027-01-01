/**
 * Persistent offline-database (IndexedDB) for nedlasta AO-lokalitetar og kartområde.
 *
 * AO-lokalitetar og sjølve områdemetadataene i IndexedDB vert ALDRI sletta automatisk.
 * Nedlasta kartfliser i Cache API fungerer som ein mellombels felt-cache med 180 dagars
 * utløpstid (TTL). Utløpte kartfliser vert BERRE rydda når brukaren er online, og aldri
 * medan brukaren er offline i felt.
 */

import {
  filterSitesInBounds,
  mergeCachedSites,
  createCenteredBounds,
  calculateTilesForBounds,
  countTilesForBounds,
  checkOfflineAreaLimits,
  downloadTilesInBatches,
  filterSitesForOfflineDownload,
  dropOthersPrivateSites,
  determineAreaName,
  OFFLINE_ZOOM_LEVELS,
  MAX_TILE_BATCH_SIZE,
  KARTVERKET_TOPO_URL_TEMPLATE,
  KB_PER_FLIS,
  PASSIVE_TILE_CACHE_NAME,
} from './offline-area.js';
import { haversine } from './utils.js';
import { t } from './i18n.js';

export const OFFLINE_DB_NAME = 'kryss_offline_db';
export const OFFLINE_DB_VERSION = 1;
export const OFFLINE_AREAS_STORE = 'areas';
export const OFFLINE_LOCATIONS_STORE = 'locations';
export const OFFLINE_MODE_KEY = 'offline_mode_v1';
export const NETWORK_MODE_KEY = 'network_mode_v1';
export const NETWORK_MODES = ['online', 'hybrid', 'offline'];
// Modus ved aller første oppstart (ingenting lagret ennå). Samme verdi brukes i sw.js.
export const DEFAULT_NETWORK_MODE = 'hybrid';
// Service Worker registreres ALLTID med nøyaktig denne URL-en (samme som i index.html).
// En avvikende URL får nettleseren til å bytte ut workeren ved sidebytte, og da mister
// den modusen sin fra minnet. Versjonert URL omgår Cloudflares edge-cache av /sw.js,
// og versjonen oppdateres sammen med de andre treffene ved release.
export const SERVICE_WORKER_URL = '/sw.js?v=0.50.4';

// Trykk på et push-varsel mens appen er åpen: service workeren ber vinduet bytte
// side når WindowClient.navigate() ikke virker (appvinduet på iPhone). Bare egne sider.
if (typeof navigator !== 'undefined' && navigator.serviceWorker
    && typeof navigator.serviceWorker.addEventListener === 'function') {
  navigator.serviceWorker.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || data.type !== 'aapne-url' || typeof data.url !== 'string') return;
    try {
      const maal = new URL(data.url, location.origin);
      if (maal.origin === location.origin && maal.href !== location.href) location.href = maal.href;
    } catch {
      // ugyldig adresse — bli stående
    }
  });
}
export const NETWORK_MODE_CACHE_URL = 'https://kryss.local/__network_mode__';
export const MAP_TILE_CACHE_NAME = 'kryss-kartverket-tiles-v1';
export { PASSIVE_TILE_CACHE_NAME };
export const OPPORTUNISTIC_AREA_ID = 'opportunistic';

// Mellombels felt-cache for nedlasta kartfliser: 180 dagar (6 månader) TTL.
export const TILE_TTL_DAYS = 180;
export const TILE_TTL_MS = TILE_TTL_DAYS * 24 * 60 * 60 * 1000;
export const TILE_EXPIRING_SOON_DAYS = 14;

/**
 * Er «Vis andres private lokasjoner» slått på i innstillingene? Samme nøkkel som
 * shouldShowOthersPrivateSites() i location.js (som ikke kan importeres herfra uten
 * sirkulær avhengighet). Av som standard.
 */
function readShowOthersPrivate() {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem('showPrivateSitesOnMap') === '1';
  } catch {
    return false;
  }
}

// Fallback i minne kun dersom IndexedDB ikke eksisterer i kjøremiljøet (f.eks. eldre JSDOM uten IDB)
const memoryFallback = {
  areas: new Map(),
  locations: new Map(),
};

// Minne-cache for dedupliserte lokalitetar lese frå IndexedDB (unngår gjentekne store.getAll()).
let cachedAllOfflineLocations = null;

/**
 * Tøm minne-cachen for lagra offline-lokalitetar etter skriving eller sletting.
 */
export function invalidateOfflineLocationsCache() {
  cachedAllOfflineLocations = null;
}

/**
 * Normaliser en modusverdi til 'online', 'hybrid' eller 'offline'.
 * @param {string|boolean} mode
 * @returns {'online'|'hybrid'|'offline'}
 */
export function normalizeNetworkMode(mode) {
  if (mode === true) return 'offline';
  if (mode === false) return 'online';
  const str = typeof mode === 'string' ? mode.trim().toLowerCase() : '';
  if (str === 'hybrid' || str === 'offline' || str === 'online') {
    return str;
  }
  return DEFAULT_NETWORK_MODE;
}

/**
 * Hent gjeldende nettverksmodus ('online' | 'hybrid' | 'offline').
 * Bakoverkompatibel med eldre OFFLINE_MODE_KEY ('1' -> 'offline').
 * @returns {'online'|'hybrid'|'offline'}
 */
export function getNetworkMode() {
  try {
    const raw = localStorage.getItem(NETWORK_MODE_KEY);
    const stored = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (stored === 'online' || stored === 'hybrid' || stored === 'offline') {
      if (raw !== stored) {
        localStorage.setItem(NETWORK_MODE_KEY, stored);
      }
      return stored;
    }
    if (localStorage.getItem(OFFLINE_MODE_KEY) === '1') {
      localStorage.setItem(NETWORK_MODE_KEY, 'offline');
      return 'offline';
    }
    // Første oppstart: lagre standardmodusen slik at alle sider og Service Worker
    // fra da av leser samme lagrede verdi (én kilde til sannhet).
    localStorage.setItem(NETWORK_MODE_KEY, DEFAULT_NETWORK_MODE);
  } catch {
    // Ignorer localStorage-feil
  }
  return DEFAULT_NETWORK_MODE;
}

/**
 * Synkroniser gjeldende nettverksmodus til Service Worker og Cache API
 * slik at kartflis-forespørsler håndteres med riktig strategi (Network-First, Cache-First, Cache-Only).
 * @param {'online'|'hybrid'|'offline'} mode
 */
export async function syncNetworkModeToServiceWorker(mode) {
  const normalized = normalizeNetworkMode(mode);

  try {
    if (typeof caches !== 'undefined' && caches && typeof caches.open === 'function') {
      const cache = await caches.open(MAP_TILE_CACHE_NAME);
      if (cache && typeof cache.put === 'function' && typeof Response !== 'undefined') {
        await cache.put(
          NETWORK_MODE_CACHE_URL,
          new Response(normalized, { headers: { 'Content-Type': 'text/plain' } }),
        );
      }
    }
  } catch {
    // Ignorer dersom Cache API ikke er tilgjengelig i kjøremiljøet
  }

  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker) {
      const msg = { type: 'SET_NETWORK_MODE', mode: normalized };
      if (navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage(msg);
      }
      if (navigator.serviceWorker.ready && typeof navigator.serviceWorker.ready.then === 'function') {
        navigator.serviceWorker.ready
          .then((reg) => {
            if (reg && reg.active) {
              reg.active.postMessage(msg);
            }
          })
          .catch(() => {});
      }
    }
  } catch {
    // Ignorer dersom Service Worker ikke støttes
  }
}

export const SW_UPDATE_CHECK_MIN_INTERVAL_MS = 60 * 1000;
export const SW_AUTO_RELOAD_COOLDOWN_MS = 30 * 1000;
const SW_LAST_RELOAD_TS_KEY = 'kryss_sw_last_reload_ts';
const SW_UPDATE_BANNER_ID = 'kryss-sw-update-banner';

let swUpdateListenersBound = false;
let lastSwUpdateCheckMs = 0;
let swControllerChangeHandled = false;

/**
 * Fjern mellombels `?_fresh=...` frå adressefeltet etter tvungen fersk lasting,
 * utan å røra andre query-parametrar (t.d. `gruppe` eller `nx_date`).
 */
export function cleanFreshQueryParam() {
  try {
    if (typeof window === 'undefined' || !window.location || !window.location.search) return false;
    const params = new URLSearchParams(window.location.search);
    if (!params.has('_fresh')) return false;
    params.delete('_fresh');
    const qs = params.toString();
    const cleaned = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash || ''}`;
    if (window.history && typeof window.history.replaceState === 'function') {
      window.history.replaceState(null, '', cleaned);
      return true;
    }
  } catch {
    // Ignorer URL-/history-feil
  }
  return false;
}

function isElementVisible(el) {
  if (!el || el.hidden) return false;
  if (el.style && el.style.display === 'none') return false;
  return true;
}

/**
 * Sjekk om brukaren er midt i skriving, opptak, omvising eller ein åpen modal,
 * slik at me ikkje lastar sida på nytt brått midt i registreringa.
 */
export function isUserBusyForAutoReload() {
  if (typeof document === 'undefined' || !document.body) return false;
  if (document.body.classList?.contains('felt-kb-open')) return true;
  if (document.body.dataset?.kryssTour === '1') return true;

  const activeEl = document.activeElement;
  if (activeEl && activeEl !== document.body && activeEl !== document.documentElement) {
    const tag = typeof activeEl.tagName === 'string' ? activeEl.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || activeEl.isContentEditable) {
      return true;
    }
  }

  for (const id of ['edit-modal', 'medobs-modal', 'extra-fields-modal', 'photo-editor-modal', 'audio-recording-overlay', 'tale-opptak-overlay']) {
    const el = document.getElementById(id);
    if (el && isElementVisible(el) && el.style && el.style.display && el.style.display !== 'none') {
      return true;
    }
  }

  for (const id of ['species-input', 'quick-species-input', 'obs-comment', 'comment', 'notes', 'felt-species-search']) {
    const el = document.getElementById(id);
    if (el && typeof el.value === 'string' && el.value.trim().length > 0) {
      return true;
    }
  }

  return false;
}

function hasRecentAutoReload(nowMs = Date.now()) {
  try {
    if (typeof sessionStorage === 'undefined') return false;
    const raw = sessionStorage.getItem(SW_LAST_RELOAD_TS_KEY);
    const ts = raw ? Number(raw) : 0;
    return Number.isFinite(ts) && ts > 0 && nowMs - ts < SW_AUTO_RELOAD_COOLDOWN_MS;
  } catch {
    return false;
  }
}

function markAutoReloadTimestamp(nowMs = Date.now()) {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(SW_LAST_RELOAD_TS_KEY, String(nowMs));
    }
  } catch {
    // Ignorer lagringsfeil
  }
}

/**
 * Vis eit kompakt, tommelvennleg banner når ein ny versjon er klar men brukaren
 * held på med noko som ikkje bør avbrytast med automatisk omlasting.
 */
export function showSwUpdateReadyBanner({ onReload } = {}) {
  if (typeof document === 'undefined' || !document.body) return null;
  const existing = document.getElementById(SW_UPDATE_BANNER_ID);
  if (existing) return existing;

  const banner = document.createElement('div');
  banner.id = SW_UPDATE_BANNER_ID;
  banner.className = 'kryss-sw-update-banner';
  banner.setAttribute('role', 'status');
  banner.setAttribute('aria-live', 'polite');

  const text = document.createElement('span');
  text.className = 'kryss-sw-update-banner__text';
  text.textContent = t('settings.update.ready_banner');

  const reloadBtn = document.createElement('button');
  reloadBtn.type = 'button';
  reloadBtn.className = 'kryss-sw-update-banner__reload';
  reloadBtn.textContent = t('settings.update.reload_now_btn');
  reloadBtn.addEventListener('click', () => {
    markAutoReloadTimestamp();
    if (typeof onReload === 'function') {
      onReload();
    } else if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
      window.location.reload();
    }
  });

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'kryss-sw-update-banner__close';
  closeBtn.setAttribute('aria-label', t('common.close'));
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', () => {
    banner.remove();
  });

  banner.append(text, reloadBtn, closeBtn);
  document.body.appendChild(banner);
  return banner;
}

/**
 * Sjekk om det ligg ein ny Service Worker på serveren når appen er online.
 * Begrensa med minimumsintervall for å unngå unødige kall ved raske appbytte.
 */
export async function checkForServiceWorkerUpdate({ force = false, now = Date.now() } = {}) {
  if (isOfflineMode()) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return false;
  if (!force && lastSwUpdateCheckMs > 0 && now - lastSwUpdateCheckMs < SW_UPDATE_CHECK_MIN_INTERVAL_MS) {
    return false;
  }
  if (typeof navigator.serviceWorker.getRegistration !== 'function') return false;

  lastSwUpdateCheckMs = now;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg && typeof reg.update === 'function') {
      await reg.update();
      return true;
    }
  } catch {
    // Ignorer nettverks- eller oppdateringsfeil
  }
  return false;
}

/**
 * Koplar opp automatisk SW-oppdatering for både produksjon og utvikling:
 * - Sjekkar etter ny versjon ved retur frå bakgrunnen, bfcache og `online`.
 * - Lastar sida på nytt éin gong når ny SW tek over — med mindre brukaren er
 *   midt i registrering/skriving; då visast eit «Last inn på nytt»-banner.
 */
export function setupServiceWorkerAutoUpdate(options = {}) {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return;
  if (swUpdateListenersBound && !options.forceRebind) return;
  swUpdateListenersBound = true;

  const hadInitialController =
    typeof options.hadInitialController === 'boolean'
      ? options.hadInitialController
      : Boolean(navigator.serviceWorker.controller);
  const reloadFn =
    typeof options.reloadFn === 'function'
      ? options.reloadFn
      : () => {
          if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
            window.location.reload();
          }
        };

  if (typeof navigator.serviceWorker.addEventListener === 'function') {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadInitialController || swControllerChangeHandled) return;
      if (isOfflineMode()) return;
      if (!navigator.serviceWorker.controller) return;
      if (hasRecentAutoReload()) return;

      swControllerChangeHandled = true;
      if (isUserBusyForAutoReload()) {
        showSwUpdateReadyBanner({ onReload: reloadFn });
        return;
      }
      markAutoReloadTimestamp();
      reloadFn();
    });
  }

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' || document.hidden === false) {
        checkForServiceWorkerUpdate().catch(() => {});
      }
    });
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pageshow', (ev) => {
      if (ev && ev.persisted) {
        checkForServiceWorkerUpdate().catch(() => {});
      }
    });
    window.addEventListener('online', () => {
      checkForServiceWorkerUpdate().catch(() => {});
    });
  }
}

export function resetSwAutoUpdateForTests() {
  swUpdateListenersBound = false;
  lastSwUpdateCheckMs = 0;
  swControllerChangeHandled = false;
}

/**
 * Registrer Service Worker (alltid med samme URL) og synkroniser lagret nettverksmodus
 * til den. Kalles av alle sider ved innlasting, slik at UI og Service Worker alltid
 * leser samme verdi fra localStorage.
 * @returns {Promise<void>}
 */
export async function initNetworkModeAndServiceWorker() {
  cleanFreshQueryParam();
  const mode = getNetworkMode();
  let hadExistingSw = false;
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker) {
      // Hvis siden (f.eks. index.html) allerede har registrert /sw.js, ikke overskriv
      // med en potensielt annen ?v=-streng (som ellers utløser controllerchange-loop).
      const existingReg =
        typeof navigator.serviceWorker.getRegistration === 'function'
          ? await navigator.serviceWorker.getRegistration().catch(() => null)
          : null;
      const existingScript =
        existingReg?.installing?.scriptURL ||
        existingReg?.waiting?.scriptURL ||
        existingReg?.active?.scriptURL ||
        '';
      hadExistingSw = existingScript.includes('/sw.js');
      if (!hadExistingSw) {
        await navigator.serviceWorker.register(SERVICE_WORKER_URL, { updateViaCache: 'none' }).catch(() => {});
      }
    }
  } catch {
    // Ignorer dersom Service Worker ikke støttes
  }
  await syncNetworkModeToServiceWorker(mode).catch(() => {});
  setupServiceWorkerAutoUpdate();
  if (hadExistingSw) {
    checkForServiceWorkerUpdate().catch(() => {});
  }
}

/**
 * Sett nettverksmodus ('online' | 'hybrid' | 'offline') og varsle lyttere.
 * @param {'online'|'hybrid'|'offline'|boolean} mode
 * @returns {'online'|'hybrid'|'offline'} Ny nettverksmodus
 */
export function setNetworkMode(mode) {
  const next = normalizeNetworkMode(mode);
  try {
    localStorage.setItem(NETWORK_MODE_KEY, next);
    if (next === 'offline') {
      localStorage.setItem(OFFLINE_MODE_KEY, '1');
    } else {
      localStorage.removeItem(OFFLINE_MODE_KEY);
    }
  } catch (e) {
    console.warn('[offline-db] Kunne ikke lagre nettverksmodus i localStorage:', e);
  }

  syncNetworkModeToServiceWorker(next).catch(() => {});

  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent('network_mode_changed', {
        detail: {
          mode: next,
          online: next === 'online',
          hybrid: next === 'hybrid',
          offline: next === 'offline',
        },
      }),
    );
    window.dispatchEvent(
      new CustomEvent('offline_mode_changed', {
        detail: { offline: next === 'offline', mode: next },
      }),
    );
  }
  return next;
}

/**
 * Ruller til neste nettverksmodus i rekkefølgen: online -> hybrid -> offline -> online.
 * @returns {'online'|'hybrid'|'offline'} Ny nettverksmodus
 */
export function cycleNetworkMode() {
  const current = getNetworkMode();
  const idx = NETWORK_MODES.indexOf(current);
  const next = NETWORK_MODES[(idx + 1) % NETWORK_MODES.length];
  return setNetworkMode(next);
}

/**
 * Sjekk om appen er i Online-modus (Network-First).
 * @returns {boolean}
 */
export function isOnlineMode() {
  return getNetworkMode() === 'online';
}

/**
 * Sjekk om appen er i Hybrid-modus (Cache-First med nettverk som fallback).
 * @returns {boolean}
 */
export function isHybridMode() {
  return getNetworkMode() === 'hybrid';
}

/**
 * Sjekk om appen er i streng Offline-modus (Strict Cache-Only).
 * @returns {boolean}
 */
export function isOfflineMode() {
  return getNetworkMode() === 'offline';
}

/**
 * Skru Offline-modus av eller på og varsle lyttere via CustomEvent('offline_mode_changed').
 * Beholdes for bakoverkompatibilitet.
 * @param {boolean} enabled
 * @returns {boolean} Ny offline-tilstand
 */
export function setOfflineMode(enabled) {
  const next = Boolean(enabled);
  setNetworkMode(next ? 'offline' : 'online');
  return next;
}

/**
 * Generer en deterministisk ID for en bounding box.
 * @param {{ north: number, south: number, east: number, west: number }} bounds
 * @returns {string}
 */
export function formatAreaId(bounds) {
  if (!bounds) return 'bbox_unknown';
  const n = Number(bounds.north).toFixed(4);
  const s = Number(bounds.south).toFixed(4);
  const e = Number(bounds.east).toFixed(4);
  const w = Number(bounds.west).toFixed(4);
  return `bbox_${n}_${s}_${e}_${w}`;
}

/**
 * Åpne IndexedDB-databasen (oppretter object stores ved første kjøring).
 * @returns {Promise<IDBDatabase|null>}
 */
export function openOfflineDb() {
  const idb = typeof indexedDB !== 'undefined'
    ? indexedDB
    : (typeof window !== 'undefined' && window.indexedDB ? window.indexedDB : null);

  if (!idb) {
    return Promise.resolve(null);
  }

  return new Promise((resolve, reject) => {
    try {
      const request = idb.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(OFFLINE_AREAS_STORE)) {
          db.createObjectStore(OFFLINE_AREAS_STORE, { keyPath: 'areaId' });
        }
        if (!db.objectStoreNames.contains(OFFLINE_LOCATIONS_STORE)) {
          const locStore = db.createObjectStore(OFFLINE_LOCATIONS_STORE, { keyPath: 'key' });
          locStore.createIndex('areaId', 'areaId', { unique: false });
          locStore.createIndex('siteId', 'siteId', { unique: false });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Kunne ikke åpne IndexedDB'));
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Bygg en stabil lagringsnøkkel for en lokalitet innenfor et område.
 * @param {Object} site
 * @param {string} areaId
 * @param {number} index
 * @returns {{ key: string, siteId: string }}
 */
function buildLocationKeys(site, areaId, index) {
  const rawId = site && site.id != null ? String(site.id).trim() : '';
  const latStr = site && site.lat != null ? Number(site.lat).toFixed(5) : '0';
  const lonStr = site && site.lon != null ? Number(site.lon).toFixed(5) : '0';
  const nameStr = site && site.name ? String(site.name).trim() : `site_${index}`;
  const siteId = rawId || `${nameStr}_${latStr}_${lonStr}`;
  return {
    key: `${areaId}::${siteId}`,
    siteId,
  };
}

/**
 * Lagre nedlastede lokaliteter for en valgt bounding box i den persistente offline-databasen.
 * Merk (tag) hver lokalitet med både `areaId` og `boundingBox`-koordinatene.
 *
 * @param {{ north: number, south: number, east: number, west: number }} bounds
 * @param {Array<Object>} sites
 * @returns {Promise<{ areaId: string, bounds: Object, savedCount: number, publicCount: number, privateCount: number }>}
 */
export async function saveOfflineAreaLocations(bounds, sites, options = {}) {
  if (!bounds || typeof bounds.north !== 'number' || typeof bounds.south !== 'number') {
    throw new Error('Ugyldig bounding box for offline-lagring');
  }

  const normalizedBounds = {
    north: Number(bounds.north),
    south: Number(bounds.south),
    east: Number(bounds.east),
    west: Number(bounds.west),
  };
  const areaId = formatAreaId(normalizedBounds);
  const downloadedAt = new Date().toISOString();
  // Siste skanse: andres private lokaliteter lagres aldri uten at innstillingen er på,
  // uansett hvilken kodevei som kalte oss.
  const showOthersPrivate =
    typeof options.showOthersPrivate === 'boolean' ? options.showOthersPrivate : readShowOthersPrivate();
  // AO3-lokaliteter ligger i det kontoavgrensede mellomlageret, ikke i den delte offline-databasen.
  const validSites = dropOthersPrivateSites(Array.isArray(sites) ? sites.filter(s => s && !s.fraAo3) : [], showOthersPrivate);

  let publicCount = 0;
  let privateCount = 0;

  const records = validSites.map((site, idx) => {
    const raw = site.raw && typeof site.raw === 'object' ? site.raw : site;
    const isPriv = Boolean(
      site.isMine ||
      site.isPrivate === true ||
      site.isPrivate === 'true' ||
      raw.isPrivate === true ||
      raw.isPrivate === 'true' ||
      raw.IsPrivate === true ||
      raw.IsPrivate === 'true',
    );
    if (isPriv) {
      privateCount++;
    } else {
      publicCount++;
    }

    const { key, siteId } = buildLocationKeys(site, areaId, idx);
    const taggedSite = {
      ...site,
      areaId,
      boundingBox: { ...normalizedBounds },
      downloadedAt,
    };

    return {
      key,
      siteId,
      areaId,
      bounds: { ...normalizedBounds },
      downloadedAt,
      isPrivate: isPriv,
      isMine: Boolean(site.isMine),
      lat: Number(site.lat),
      lon: Number(site.lon),
      name: site.name || '',
      site: taggedSite,
    };
  });

  const areaName =
    typeof options.name === 'string' && options.name.trim()
      ? options.name.trim()
      : determineAreaName(validSites, options.allSites || []);

  const nowMs = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now();
  // Når eit eksisterande område blir oppdatert (t.d. nye lokalitetar via syncOfflineAreas),
  // skal eksisterande TTL-tidsstempel behaldast uendra med mindre kallaren eksplisitt ber
  // om resetTileTimestamps eller oppgir nye tidsstempel.
  const existingAreas = await getOfflineAreas().catch(() => []);
  const existingArea = existingAreas.find((a) => a && String(a.areaId) === areaId) || null;
  const resetTimestamps = Boolean(options.resetTileTimestamps);

  const tilesDownloadedAt =
    typeof options.tilesDownloadedAt === 'string' && options.tilesDownloadedAt
      ? options.tilesDownloadedAt
      : !resetTimestamps && existingArea && typeof existingArea.tilesDownloadedAt === 'string' && existingArea.tilesDownloadedAt
        ? existingArea.tilesDownloadedAt
        : new Date(nowMs).toISOString();
  const tilesExpiresAt =
    typeof options.tilesExpiresAt === 'string' && options.tilesExpiresAt
      ? options.tilesExpiresAt
      : !resetTimestamps && existingArea && typeof existingArea.tilesExpiresAt === 'string' && existingArea.tilesExpiresAt
        ? existingArea.tilesExpiresAt
        : new Date(nowMs + TILE_TTL_MS).toISOString();
  const tilesExpiredCleanedAt =
    options.tilesExpiredCleanedAt !== undefined
      ? options.tilesExpiredCleanedAt
      : !resetTimestamps && existingArea && existingArea.tilesExpiredCleanedAt !== undefined
        ? existingArea.tilesExpiredCleanedAt
        : null;
  const tileCount =
    typeof options.tileCount === 'number' && Number.isFinite(options.tileCount) && options.tileCount >= 0
      ? options.tileCount
      : !resetTimestamps && existingArea && typeof existingArea.tileCount === 'number' && Number.isFinite(existingArea.tileCount)
        ? existingArea.tileCount
        : countTilesForBounds(normalizedBounds, OFFLINE_ZOOM_LEVELS);

  const areaRecord = {
    areaId,
    name: areaName,
    bounds: { ...normalizedBounds },
    publicCount,
    privateCount,
    totalCount: records.length,
    downloadedAt,
    tileCount,
    tilesDownloadedAt,
    tilesExpiresAt,
    tilesExpiredCleanedAt,
  };

  const db = await openOfflineDb().catch(() => null);
  if (db) {
    await new Promise((resolve, reject) => {
      const tx = db.transaction([OFFLINE_AREAS_STORE, OFFLINE_LOCATIONS_STORE], 'readwrite');
      const areasStore = tx.objectStore(OFFLINE_AREAS_STORE);
      const locationsStore = tx.objectStore(OFFLINE_LOCATIONS_STORE);

      try {
        if (typeof IDBKeyRange !== 'undefined' && typeof locationsStore.delete === 'function') {
          locationsStore.delete(IDBKeyRange.bound(`${areaId}::`, `${areaId}::\uffff`));
        }
      } catch {
        // Ignorer dersom kjøremiljøet ikke støtter IDBKeyRange.bound
      }

      areasStore.put(areaRecord);
      records.forEach((rec) => {
        locationsStore.put(rec);
      });

      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        const err = tx.error;
        db.close();
        reject(err || new Error('Kunne ikke lagre offline-område i IndexedDB'));
      };
    });
  } else {
    // Kun reserve i minne dersom IndexedDB ikkje er tilgjengeleg
    for (const [k, v] of memoryFallback.locations.entries()) {
      if (v && v.areaId === areaId) {
        memoryFallback.locations.delete(k);
      }
    }
    memoryFallback.areas.set(areaId, areaRecord);
    records.forEach((rec) => {
      memoryFallback.locations.set(rec.key, rec);
    });
  }

  invalidateOfflineLocationsCache();

  return {
    areaId,
    name: areaName,
    bounds: normalizedBounds,
    savedCount: records.length,
    publicCount,
    privateCount,
  };
}

/**
 * Lagre lokaliteter som er lastet inn under vanlig bruk (utenom eksplisitt nedlasting av offline-område)
 * slik at disse også blir tilgjengelige i Hybrid- og Offline-modus.
 * Oppretter IKKE en oppføring i OFFLINE_AREAS_STORE, slik at synkronisering av offline-områder
 * kun laster ned fliser for brukerens eksplisitt lagrede offline-bokser.
 *
 * @param {Array<Object>} sites
 * @param {{ north: number, south: number, east: number, west: number }|null} [bounds=null]
 * @returns {Promise<{ savedCount: number }>}
 */
export async function saveOpportunisticOfflineLocations(sites, bounds = null) {
  // Andres private lokaliteter lagres ikke automatisk med mindre innstillingen er på.
  const validSites = dropOthersPrivateSites(
    Array.isArray(sites)
      ? sites.filter(
          (s) =>
            s &&
            !s.fraAo3 &&
            typeof s === 'object' &&
            typeof s.name === 'string' &&
            s.name.trim() &&
            !Number.isNaN( parseFloat(s.lat) ) &&
            !Number.isNaN( parseFloat(s.lon) ),
        )
      : [],
    readShowOthersPrivate(),
  );

  if (validSites.length === 0) {
    return { savedCount: 0 };
  }

  const downloadedAt = new Date().toISOString();
  const normalizedBounds =
    bounds &&
    typeof bounds.north === 'number' &&
    typeof bounds.south === 'number' &&
    typeof bounds.east === 'number' &&
    typeof bounds.west === 'number'
      ? {
          north: Number(bounds.north),
          south: Number(bounds.south),
          east: Number(bounds.east),
          west: Number(bounds.west),
        }
      : null;

  const records = validSites.map((site, idx) => {
    const raw = site.raw && typeof site.raw === 'object' ? site.raw : site;
    const isPriv = Boolean(
      site.isMine ||
      site.isPrivate === true ||
      site.isPrivate === 'true' ||
      raw.isPrivate === true ||
      raw.isPrivate === 'true' ||
      raw.IsPrivate === true ||
      raw.IsPrivate === 'true',
    );
    const { key, siteId } = buildLocationKeys(site, OPPORTUNISTIC_AREA_ID, idx);
    const taggedSite = {
      ...site,
      areaId: site.areaId || OPPORTUNISTIC_AREA_ID,
      ...(normalizedBounds && !site.boundingBox ? { boundingBox: { ...normalizedBounds } } : {}),
      downloadedAt: site.downloadedAt || downloadedAt,
    };

    return {
      key,
      siteId,
      areaId: OPPORTUNISTIC_AREA_ID,
      bounds: normalizedBounds,
      downloadedAt,
      isPrivate: isPriv,
      isMine: Boolean(site.isMine),
      lat: Number(site.lat),
      lon: Number(site.lon),
      name: site.name || '',
      site: taggedSite,
    };
  });

  const db = await openOfflineDb().catch(() => null);
  let persistedInDb = false;
  if (db) {
    persistedInDb = await new Promise((resolve, reject) => {
      const tx = db.transaction([OFFLINE_LOCATIONS_STORE], 'readwrite');
      const locationsStore = tx.objectStore(OFFLINE_LOCATIONS_STORE);

      records.forEach((rec) => {
        locationsStore.put(rec);
      });

      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        const err = tx.error;
        db.close();
        reject(err || new Error('Kunne ikke lagre opportunistiske lokaliteter i IndexedDB'));
      };
    }).catch(() => false);
  }
  if (!persistedInDb) {
    records.forEach((rec) => {
      memoryFallback.locations.set(rec.key, rec);
    });
  }

  invalidateOfflineLocationsCache();

  return { savedCount: records.length };
}

/**
 * Hent alle lagrede lokaliteter fra offline-databasen (deduplisert på siteId).
 * @returns {Promise<Array<Object>>} Liste med site-objekter (med `areaId` og `boundingBox`)
 */
export async function getAllOfflineLocations() {
  if (cachedAllOfflineLocations !== null) {
    const copy = cachedAllOfflineLocations.map((s) => ({ ...s }));
    return dropOthersPrivateSites(copy, readShowOthersPrivate());
  }

  const db = await openOfflineDb().catch(() => null);
  let rawRecords = [];
  let loadedFromIdb = false;

  if (db) {
    rawRecords = await new Promise((resolve, reject) => {
      const tx = db.transaction([OFFLINE_LOCATIONS_STORE], 'readonly');
      const store = tx.objectStore(OFFLINE_LOCATIONS_STORE);
      const req = store.getAll();

      req.onsuccess = () => {
        db.close();
        loadedFromIdb = true;
        resolve(Array.isArray(req.result) ? req.result : []);
      };
      req.onerror = () => {
        const err = req.error;
        db.close();
        reject(err || new Error('Kunne ikke lese lokaliteter fra IndexedDB'));
      };
    }).catch(() => []);
  }

  if (!rawRecords.length && memoryFallback.locations.size > 0) {
    rawRecords = Array.from(memoryFallback.locations.values());
    loadedFromIdb = false;
  }

  // Dedupliser på siteId slik at samme lokalitet i overlappende bokser kun vises én gang.
  // Foretrekk oppføringer fra eksplisitt nedlastede områder fremfor 'opportunistic' for metadata.
  const bySiteId = new Map();
  rawRecords.forEach((rec) => {
    if (!rec || !rec.site) return;
    const dedupKey = rec.siteId || rec.key;
    const existing = bySiteId.get(dedupKey);
    if (!existing) {
      bySiteId.set(dedupKey, rec.site);
    } else {
      const preferIncomingArea =
        existing.areaId === OPPORTUNISTIC_AREA_ID &&
        rec.areaId &&
        rec.areaId !== OPPORTUNISTIC_AREA_ID;
      const mergedIsMine = Boolean(existing.isMine || rec.site.isMine);
      if (preferIncomingArea) {
        bySiteId.set(dedupKey, { ...existing, ...rec.site, isMine: mergedIsMine });
      } else if (mergedIsMine && !existing.isMine) {
        bySiteId.set(dedupKey, { ...existing, isMine: true });
      }
    }
  });

  const deduped = Array.from(bySiteId.values());
  if (loadedFromIdb) {
    cachedAllOfflineLocations = deduped.map((s) => ({ ...s }));
  }

  // Slås «Vis andres private» av etter en nedlasting, skal tidligere lagrede private
  // lokaliteter fra andre heller ikke dukke opp igjen (kart, forslag, autocomplete).
  return dropOthersPrivateSites(deduped, readShowOthersPrivate());
}

/**
 * Fjern eigne private lokalitetar (id > 0) frå IndexedDB og minne-cache når dei
 * ikkje lenger finst i det ferske svaret frå /api/ao-private-sites.
 * @param {Set<string>|Array<string|number>} validPrivateIds
 * @returns {Promise<number>} Talet på fjerna oppføringar
 */
export async function pruneDeletedPrivateOfflineLocations(validPrivateIds) {
  const validSet = validPrivateIds instanceof Set
    ? validPrivateIds
    : new Set(Array.from(validPrivateIds || []).map((id) => String(id)));

  const skalFjernast = (rec) => {
    const site = rec && rec.site;
    if (!site || (!site.isMine && !site.fraAo3)) return false;
    const rawId = rec.siteId != null ? rec.siteId : site.id;
    const numId = Number(rawId);
    if (!Number.isFinite(numId) || numId <= 0) return false;
    return !validSet.has(String(rawId));
  };

  let fjerna = 0;
  for (const [k, rec] of Array.from(memoryFallback.locations.entries())) {
    if (skalFjernast(rec)) {
      memoryFallback.locations.delete(k);
      fjerna += 1;
    }
  }

  const db = await openOfflineDb().catch(() => null);
  if (!db) return fjerna;

  try {
    const fjernaDb = await new Promise((resolve) => {
      const tx = db.transaction([OFFLINE_LOCATIONS_STORE], 'readwrite');
      const store = tx.objectStore(OFFLINE_LOCATIONS_STORE);
      const req = store.getAll();
      let count = 0;
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? req.result : [];
        for (const rec of rows) {
          if (skalFjernast(rec) && rec.key != null) {
            store.delete(rec.key);
            count += 1;
          }
        }
      };
      tx.oncomplete = () => { db.close(); resolve(count); };
      tx.onerror = () => { db.close(); resolve(0); };
      tx.onabort = () => { db.close(); resolve(0); };
    });
    if (fjernaDb > 0) invalidateOfflineLocationsCache();
    return fjerna + fjernaDb;
  } catch {
    return fjerna;
  }
}

/**
 * Hent lagrede offline-lokaliteter filtrert innenfor en gitt bounding box.
 * Hvis `bounds` ikke oppgis, returneres alle lagrede lokaliteter.
 *
 * @param {{ north: number, south: number, east: number, west: number }} [bounds]
 * @returns {Promise<Array<Object>>}
 */
export async function getOfflineLocationsInBounds(bounds) {
  const allSites = await getAllOfflineLocations();
  if (!bounds) return allSites;
  return filterSitesInBounds(allSites, bounds);
}

/**
 * Hent lagrede offline-lokaliteter nær en gitt posisjon (lat, lon) innenfor en radius (meter).
 * Brukes bl.a. i Hybrid-modus (Cache-First) for å sjekke om posisjonen allerede har lokaliteter i IndexedDB.
 *
 * @param {number} lat
 * @param {number} lon
 * @param {number} [radiusMeters=1000]
 * @returns {Promise<Array<Object>>}
 */
export async function getOfflineLocationsNear(lat, lon, radiusMeters = 1000) {
  const numLat = Number(lat);
  const numLon = Number(lon);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLon)) return [];

  const effRadius = Number(radiusMeters) > 0 ? Number(radiusMeters) : 1000;
  const searchBounds = createCenteredBounds(numLat, numLon, effRadius * 2, effRadius * 2);
  const inBox = await getOfflineLocationsInBounds(searchBounds);
  if (!inBox.length) return [];

  return inBox.filter((s) => {
    const sLat = parseFloat(s.lat);
    const sLon = parseFloat(s.lon);
    if (Number.isNaN(sLat) || Number.isNaN(sLon)) return false;
    const dist = haversine(numLat, numLon, sLat, sLon);
    return dist == null || dist <= effRadius * 1.5;
  });
}

/**
 * Hent lokaliteter for en gitt posisjon og radius i henhold til aktiv nettverksmodus:
 * - 'online' (Network-First): Hent fra nettverk (med fallback til IndexedDB ved nettverksfeil).
 * - 'hybrid': Suppler lokale treff fra nettverket; bruk lokale treff ved nettverksfeil.
 *   Delvise cachetreff beviser ikke full dekning av radiusen.
 * - 'offline' (Strict Cache-Only): Strengt kun fra IndexedDB, aldri nettverkskall.
 *
 * @param {number} lat
 * @param {number} lon
 * @param {number} [radiusMeters=1000]
 * @param {Object} [deps={}]
 * @param {Function} [deps.fetchOnline] - async (lat, lon, radiusMeters) => Array
 * @param {Function} [deps.ensureTokens] - async () => boolean
 * @param {Function} [deps.onCachedSites] - vis lokale treff før nettverkskallet
 * @param {'online'|'hybrid'|'offline'} [deps.mode] - overstyr nettverksmodus
 * @param {boolean} [deps.persistOpportunistic=false] - lagre nettverkstreff opportunistisk i IndexedDB
 * @returns {Promise<{ sites: Array<Object>, source: 'cache'|'network', mode: 'online'|'hybrid'|'offline' }>}
 */
export async function fetchLocationsWithNetworkMode(lat, lon, radiusMeters = 1000, deps = {}) {
  const mode = deps.mode ? normalizeNetworkMode(deps.mode) : getNetworkMode();

  if (mode === 'offline') {
    const allOffline = await getAllOfflineLocations().catch(() => []);
    return { sites: allOffline, source: 'cache', mode };
  }

  // Enkeltlokaliteter beviser ikke at hele den nye radiusen er lastet ned.
  const cachedNear = mode === 'hybrid' || deps.onCachedSites
    ? await getOfflineLocationsNear(lat, lon, radiusMeters).catch(() => [])
    : [];
  deps.onCachedSites?.(cachedNear);

  // 'online' (Network-First)
  try {
    if (typeof deps.ensureTokens === 'function') {
      await deps.ensureTokens();
    }
    const networkSites =
      typeof deps.fetchOnline === 'function'
        ? await deps.fetchOnline(lat, lon, radiusMeters)
        : [];
    const fresh = Array.isArray(networkSites) ? networkSites : [];
    if (mode === 'hybrid' && fresh.length === 0 && cachedNear.length > 0) {
      return { sites: cachedNear, source: 'cache', mode };
    }
    const list = mode === 'hybrid' ? mergeCachedSites(cachedNear, fresh) : fresh;
    if (deps.persistOpportunistic && list.length > 0) {
      await saveOpportunisticOfflineLocations(list).catch(() => {});
    }
    return { sites: list, source: 'network', mode };
  } catch (err) {
    const fallbackOffline = await getOfflineLocationsNear(lat, lon, radiusMeters).catch(() => []);
    if (fallbackOffline.length > 0) {
      return { sites: fallbackOffline, source: 'cache', mode };
    }
    throw err;
  }
}

/**
 * Hent alle nedlastede områder (bounding boxes) fra offline-databasen.
 * @returns {Promise<Array<Object>>}
 */
export async function getOfflineAreas() {
  const db = await openOfflineDb().catch(() => null);
  if (db) {
    const records = await new Promise((resolve, reject) => {
      const tx = db.transaction([OFFLINE_AREAS_STORE], 'readonly');
      const store = tx.objectStore(OFFLINE_AREAS_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        db.close();
        resolve(Array.isArray(req.result) ? req.result : []);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    }).catch(() => []);
    if (records.length > 0) return records;
  }
  return Array.from(memoryFallback.areas.values());
}

/**
 * Rekn ut utløpsstatus (180-dagars TTL) for kartflisene til eit lagra offline-område.
 * Område som manglar `tilesExpiresAt` (lagra før oppdateringa) blir behandla som ferske
 * (180 dagar att) inntil første migrering lagrar tidsstempel.
 */
export function getAreaTileExpiryStatus(area, now = Date.now()) {
  const safeNow = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
  const rawExpires = area && area.tilesExpiresAt;
  let expiresAtMs = null;

  if (typeof rawExpires === 'number' && Number.isFinite(rawExpires)) {
    expiresAtMs = rawExpires;
  } else if (typeof rawExpires === 'string' && rawExpires.trim()) {
    const parsed = Date.parse(rawExpires);
    if (!Number.isNaN(parsed)) expiresAtMs = parsed;
  }

  if (expiresAtMs === null) {
    return {
      daysLeft: TILE_TTL_DAYS,
      expired: false,
      expiringSoon: false,
      tilesExpiresAtMs: safeNow + TILE_TTL_MS,
      tilesCleaned: false,
      hasTimestamp: false,
    };
  }

  const msLeft = expiresAtMs - safeNow;
  const expired = msLeft <= 0;
  const daysLeft = expired ? 0 : Math.ceil(msLeft / (24 * 60 * 60 * 1000));
  const expiringSoon = !expired && daysLeft <= TILE_EXPIRING_SOON_DAYS;

  return {
    daysLeft,
    expired,
    expiringSoon,
    tilesExpiresAtMs: expiresAtMs,
    tilesCleaned: Boolean(area && area.tilesExpiredCleanedAt),
    hasTimestamp: true,
  };
}

async function putOfflineAreaRecords(updatedRecords) {
  if (!Array.isArray(updatedRecords) || updatedRecords.length === 0) return;

  for (const rec of updatedRecords) {
    if (rec && rec.areaId) {
      memoryFallback.areas.set(String(rec.areaId), rec);
    }
  }

  const db = await openOfflineDb().catch(() => null);
  if (!db) return;

  await new Promise((resolve) => {
    try {
      const tx = db.transaction([OFFLINE_AREAS_STORE], 'readwrite');
      const store = tx.objectStore(OFFLINE_AREAS_STORE);
      for (const rec of updatedRecords) {
        if (rec && rec.areaId) store.put(rec);
      }
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); resolve(); };
    } catch {
      try { db.close(); } catch { /* ignorer */ }
      resolve();
    }
  });
}

/**
 * Bakoverkompatibel migrering for eksisterande offline-område utan `tilesExpiresAt`:
 * startar ein fersk 180-dagars nedteljing ved første innlasting etter oppdatering,
 * slik at ingenting blir sletta brått. Rører aldri lokalitetane i IndexedDB.
 */
export async function ensureOfflineAreaTileTimestamps(options = {}) {
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now();
  const areas = await getOfflineAreas().catch(() => []);
  if (!Array.isArray(areas) || areas.length === 0) return [];

  const toUpdate = [];
  const result = areas.map((area) => {
    if (!area || !area.areaId) return area;
    const hasExpires = Boolean(area.tilesExpiresAt);
    const hasTileCount = typeof area.tileCount === 'number' && Number.isFinite(area.tileCount);
    if (hasExpires && hasTileCount) return area;

    const updated = {
      ...area,
      tileCount: hasTileCount
        ? area.tileCount
        : area.bounds
          ? countTilesForBounds(area.bounds, OFFLINE_ZOOM_LEVELS)
          : 0,
      tilesDownloadedAt: area.tilesDownloadedAt || new Date(now).toISOString(),
      tilesExpiresAt: area.tilesExpiresAt || new Date(now + TILE_TTL_MS).toISOString(),
      tilesExpiredCleanedAt: area.tilesExpiredCleanedAt || null,
    };
    toUpdate.push(updated);
    return updated;
  });

  if (toUpdate.length > 0) {
    await putOfflineAreaRecords(toUpdate);
  }
  return result;
}

/**
 * Nullstill 180-dagars TTL for eit lagra område etter manuell oppfrisking av kartfliser.
 */
export async function updateOfflineAreaTileTimestamps(areaId, options = {}) {
  if (!areaId) return null;
  const strId = String(areaId);
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now();
  const areas = await getOfflineAreas().catch(() => []);
  const target = areas.find((a) => a && String(a.areaId) === strId);
  if (!target) return null;

  const tileCount =
    typeof options.tileCount === 'number' && Number.isFinite(options.tileCount)
      ? options.tileCount
      : target.bounds
        ? countTilesForBounds(target.bounds, OFFLINE_ZOOM_LEVELS)
        : target.tileCount || 0;

  const updated = {
    ...target,
    tileCount,
    tilesDownloadedAt: new Date(now).toISOString(),
    tilesExpiresAt: new Date(now + TILE_TTL_MS).toISOString(),
    tilesExpiredCleanedAt: null,
  };
  await putOfflineAreaRecords([updated]);
  return updated;
}

/**
 * Fjern kartfliser frå Cache API for sletta eller utløpte område, men BERRE for fliser
 * som ikkje overlappar med andre aktive (ikkje-utløpte) offline-område.
 */
export async function pruneTilesNotCoveredByActiveAreas(
  removedBoundsList,
  activeAreas,
  options = {},
) {
  const boundsList = (Array.isArray(removedBoundsList) ? removedBoundsList : []).filter(Boolean);
  if (boundsList.length === 0) {
    return { checked: 0, deleted: 0, keptByOverlap: 0 };
  }

  const cacheName = options.cacheName || MAP_TILE_CACHE_NAME;
  const cacheStorage =
    options.cacheStorage !== undefined
      ? options.cacheStorage
      : typeof caches !== 'undefined'
        ? caches
        : null;

  if (!cacheStorage || typeof cacheStorage.open !== 'function') {
    return { checked: 0, deleted: 0, keptByOverlap: 0 };
  }

  const zoomLevels = Array.isArray(options.zoomLevels) ? options.zoomLevels : OFFLINE_ZOOM_LEVELS;
  const template = options.tileUrlTemplate || KARTVERKET_TOPO_URL_TEMPLATE;

  const keepUrls = new Set();
  for (const area of Array.isArray(activeAreas) ? activeAreas : []) {
    if (!area || !area.bounds) continue;
    const tiles = calculateTilesForBounds(area.bounds, zoomLevels, template);
    for (const tile of tiles) {
      keepUrls.add(tile.url);
    }
  }

  const candidateUrls = new Set();
  for (const bounds of boundsList) {
    const tiles = calculateTilesForBounds(bounds, zoomLevels, template);
    for (const tile of tiles) {
      candidateUrls.add(tile.url);
    }
  }

  let cache = null;
  try {
    cache = await cacheStorage.open(cacheName);
  } catch {
    return { checked: candidateUrls.size, deleted: 0, keptByOverlap: 0 };
  }
  if (!cache || typeof cache.delete !== 'function') {
    return { checked: candidateUrls.size, deleted: 0, keptByOverlap: 0 };
  }

  let deleted = 0;
  let keptByOverlap = 0;
  for (const url of candidateUrls) {
    if (keepUrls.has(url)) {
      keptByOverlap += 1;
      continue;
    }
    try {
      const removed = await cache.delete(url);
      if (removed) deleted += 1;
    } catch {
      // Ignorer einskildfeil ved opprydding
    }
  }

  return {
    checked: candidateUrls.size,
    deleted,
    keptByOverlap,
  };
}

/**
 * Rydd kartfliser for utløpte offline-område — BERRE når brukaren er online.
 *
 * VIKTIG for feltbruk og låg serverlast:
 * - Slettar ALDRI kartfliser medan brukaren er offline (eller i streng Offline-modus).
 * - Slettar ALDRI sjølve offline-området eller AO-lokalitetane i IndexedDB.
 * - Lastar ALDRI ned utløpte område på nytt automatisk i bakgrunnen.
 * - Held på fliser som overlappar med andre aktive (ikkje-utløpte) område.
 */
export async function cleanupExpiredAreaTilesIfOnline(options = {}) {
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now();
  const isOnline =
    typeof options.isOnline === 'boolean'
      ? options.isOnline
      : !isOfflineMode() && (typeof navigator === 'undefined' || navigator.onLine !== false);

  if (!isOnline) {
    return {
      skippedOffline: true,
      expiredAreaCount: 0,
      cleanedAreas: 0,
      deletedTiles: 0,
      keptByOverlap: 0,
      expiredAreas: [],
    };
  }

  const areas = await ensureOfflineAreaTileTimestamps({ now });
  const activeAreas = [];
  const expiredAreas = [];
  const expiredToClean = [];

  for (const area of areas) {
    if (!area) continue;
    const status = getAreaTileExpiryStatus(area, now);
    if (status.expired) {
      expiredAreas.push(area);
      if (!area.tilesExpiredCleanedAt && area.bounds) {
        expiredToClean.push(area);
      }
    } else {
      activeAreas.push(area);
    }
  }

  let deletedTiles = 0;
  let keptByOverlap = 0;

  if (expiredToClean.length > 0) {
    const pruneResult = await pruneTilesNotCoveredByActiveAreas(
      expiredToClean.map((a) => a.bounds),
      activeAreas,
      {
        cacheStorage: options.cacheStorage,
        cacheName: options.cacheName,
      },
    );
    deletedTiles = pruneResult.deleted;
    keptByOverlap = pruneResult.keptByOverlap;

    const cleanedAtIso = new Date(now).toISOString();
    const updatedRecords = expiredToClean.map((area) => ({
      ...area,
      tilesExpiredCleanedAt: cleanedAtIso,
    }));
    await putOfflineAreaRecords(updatedRecords);
  }

  return {
    skippedOffline: false,
    expiredAreaCount: expiredAreas.length,
    cleanedAreas: expiredToClean.length,
    deletedTiles,
    keptByOverlap,
    expiredAreas,
  };
}

/**
 * Hent alle lagra offline-område der kartflisene har passert 180-dagars TTL.
 */
export async function getExpiredOfflineAreas(options = {}) {
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now();
  const areas = await ensureOfflineAreaTileTimestamps({ now });
  return areas.filter((area) => area && getAreaTileExpiryStatus(area, now).expired);
}

/**
 * Sjekk ledig nettlesarlagring via `navigator.storage.estimate()` før nedlasting startar.
 * Returnerer `{ ok: true }` dersom det er nok plass eller API-et manglar i nettlesaren.
 */
export async function checkStorageQuotaForTiles(tileCount, options = {}) {
  const safeCount = Math.max(0, Math.floor(Number(tileCount) || 0));
  const bytesPerTile = Number(options.bytesPerTile) || KB_PER_FLIS * 1024;
  const headroomBytes =
    typeof options.headroomBytes === 'number' && options.headroomBytes >= 0
      ? options.headroomBytes
      : 5 * 1024 * 1024;
  const requiredBytes = safeCount * bytesPerTile;

  const estimateFn =
    typeof options.estimateFn === 'function'
      ? options.estimateFn
      : typeof navigator !== 'undefined' &&
          navigator.storage &&
          typeof navigator.storage.estimate === 'function'
        ? () => navigator.storage.estimate()
        : null;

  if (!estimateFn) {
    return {
      ok: true,
      unsupported: true,
      requiredBytes,
      availableBytes: null,
      usage: null,
      quota: null,
    };
  }

  try {
    const estimate = await estimateFn();
    const usage = typeof estimate?.usage === 'number' && Number.isFinite(estimate.usage) ? estimate.usage : null;
    const quota = typeof estimate?.quota === 'number' && Number.isFinite(estimate.quota) ? estimate.quota : null;
    if (quota === null || quota <= 0 || usage === null) {
      return {
        ok: true,
        unsupported: false,
        requiredBytes,
        availableBytes: null,
        usage,
        quota,
      };
    }
    const availableBytes = Math.max(0, quota - usage);
    const ok = availableBytes >= requiredBytes + headroomBytes;
    return {
      ok,
      unsupported: false,
      requiredBytes,
      availableBytes,
      usage,
      quota,
    };
  } catch {
    return {
      ok: true,
      unsupported: true,
      requiredBytes,
      availableBytes: null,
      usage: null,
      quota: null,
    };
  }
}

/**
 * Slett eit spesifikt nedlasta offline-område, tilhøyrande lokalitetar i IndexedDB
 * og kartflisene til området frå Cache API — men BERRE fliser som ikkje overlappar
 * med andre aktive (ikkje-utløpte) offline-område.
 *
 * @param {string} areaId
 * @param {Object} [options={}]
 * @returns {Promise<{ deleted: boolean, deletedTiles?: number, keptByOverlap?: number }>}
 */
export async function deleteOfflineArea(areaId, options = {}) {
  if (!areaId) return { deleted: false };
  const strId = String(areaId);
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now();

  // Les eksisterande område før sletting for å kunna finna overlapp med andre aktive område.
  // I offline-modus vernar me òg fliser for andre utløpte område som ikkje er rydda enno,
  // slik at brukaren aldri mister kartfliser i felt.
  const isOffline =
    typeof options.isOffline === 'boolean'
      ? options.isOffline
      : isOfflineMode() || (typeof navigator !== 'undefined' && navigator.onLine === false);
  const existingAreas = await getOfflineAreas().catch(() => []);
  const targetArea = existingAreas.find((a) => a && String(a.areaId) === strId) || null;
  const remainingActiveAreas = existingAreas.filter((a) => {
    if (!a || String(a.areaId) === strId) return false;
    if (!getAreaTileExpiryStatus(a, now).expired) return true;
    return isOffline && !a.tilesExpiredCleanedAt;
  });

  // Fjern fra memory fallback
  invalidateOfflineLocationsCache();
  memoryFallback.areas.delete(strId);
  for (const [k, v] of memoryFallback.locations.entries()) {
    if (v && v.areaId === strId) {
      memoryFallback.locations.delete(k);
    }
  }

  const db = await openOfflineDb().catch(() => null);
  if (db) {
    await new Promise((resolve, reject) => {
      const tx = db.transaction([OFFLINE_AREAS_STORE, OFFLINE_LOCATIONS_STORE], 'readwrite');
      const areasStore = tx.objectStore(OFFLINE_AREAS_STORE);
      const locationsStore = tx.objectStore(OFFLINE_LOCATIONS_STORE);

      areasStore.delete(strId);

      try {
        if (typeof IDBKeyRange !== 'undefined' && typeof locationsStore.delete === 'function') {
          locationsStore.delete(IDBKeyRange.bound(`${strId}::`, `${strId}::\uffff`));
        } else {
          const req = locationsStore.getAll();
          req.onsuccess = () => {
            const list = Array.isArray(req.result) ? req.result : [];
            list.forEach((rec) => {
              if (rec && rec.areaId === strId) {
                locationsStore.delete(rec.key);
              }
            });
          };
        }
      } catch {
        // Ignorer slettefeil for enkeltoppføringer
      }

      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        const err = tx.error;
        db.close();
        reject(err || new Error('Kunne ikke slette område fra IndexedDB'));
      };
    }).catch(() => {});
  }

  let deletedTiles = 0;
  let keptByOverlap = 0;
  if (targetArea && targetArea.bounds) {
    const pruneResult = await pruneTilesNotCoveredByActiveAreas(
      [targetArea.bounds],
      remainingActiveAreas,
      {
        cacheStorage: options.cacheStorage,
        cacheName: options.cacheName,
      },
    );
    deletedTiles = pruneResult.deleted;
    keptByOverlap = pruneResult.keptByOverlap;
  }

  return { deleted: true, deletedTiles, keptByOverlap };
}

const MAX_TILE_SIZE_SAMPLES = 40;
const TILE_SIZE_BATCH = 12;

function estimateJsonBytes(value) {
  if (!Array.isArray(value) || value.length === 0) return 0;
  try {
    const json = JSON.stringify(value);
    if (typeof TextEncoder === 'function') {
      return new TextEncoder().encode(json).length;
    }
    return json.length * 2;
  } catch {
    return 0;
  }
}

async function readResponseByteSize(resp) {
  if (!resp || typeof resp !== 'object') return 0;
  try {
    const rawCl = resp.headers && typeof resp.headers.get === 'function'
      ? resp.headers.get('content-length')
      : null;
    if (rawCl != null && rawCl !== '') {
      const cl = parseInt(rawCl, 10);
      if (Number.isFinite(cl) && cl > 0) return cl;
    }
  } catch {
    // Hald fram til blob/arrayBuffer
  }
  try {
    if (typeof resp.blob === 'function') {
      const blob = await resp.blob();
      if (blob && Number.isFinite(blob.size) && blob.size > 0) return blob.size;
    }
  } catch {
    // Ignorer og prøv arrayBuffer
  }
  try {
    if (typeof resp.arrayBuffer === 'function') {
      const buf = await resp.arrayBuffer();
      if (buf && Number.isFinite(buf.byteLength) && buf.byteLength > 0) return buf.byteLength;
    }
  } catch {
    // Kunne ikkje måla responsen
  }
  return 0;
}

/**
 * Formater byte til lesbart MB-tal med norsk komma (t.d. «14,8», «< 0,1», «0,0»).
 *
 * @param {number} bytes
 * @returns {string}
 */
export function formatOfflineMB(bytes) {
  const b = Number(bytes);
  if (!Number.isFinite(b) || b <= 0) return '0,0';
  const mb = b / (1024 * 1024);
  if (mb < 0.05) return '< 0,1';
  return mb.toFixed(1).replace('.', ',');
}

/**
 * Beregn hvor mange lokaliteter, offline-områder og kartfliser som er lagret
 * lokalt på enheten, samt størrelse i byte (målt eller anslått).
 *
 * @param {Object} [options={}]
 * @param {CacheStorage|null} [options.cacheStorage] - overstyrbar window.caches (for tester)
 * @param {string} [options.cacheName=MAP_TILE_CACHE_NAME]
 * @returns {Promise<{ locationsCount: number, areasCount: number, tilesCount: number, locationsBytes: number, tilesBytes: number, totalBytes: number, isEstimated: boolean }>}
 */
export async function getOfflineStorageStats(options = {}) {
  const [locations, areas] = await Promise.all([
    getAllOfflineLocations().catch(() => []),
    getOfflineAreas().catch(() => []),
  ]);

  const safeLocations = Array.isArray(locations) ? locations : [];
  const safeAreas = Array.isArray(areas) ? areas : [];
  const locationsBytes = estimateJsonBytes(safeLocations) + estimateJsonBytes(safeAreas);

  const cacheName = options.cacheName || MAP_TILE_CACHE_NAME;
  const cacheStorage =
    options.cacheStorage !== undefined
      ? options.cacheStorage
      : typeof caches !== 'undefined'
        ? caches
        : null;

  let tilesCount = 0;
  let tilesBytes = 0;
  let isEstimated = false;

  if (cacheStorage && typeof cacheStorage.open === 'function') {
    try {
      const cache = await cacheStorage.open(cacheName);
      if (cache && typeof cache.keys === 'function') {
        const keys = await cache.keys();
        if (Array.isArray(keys)) {
          const tileKeys = keys.filter((req) => {
            const url = typeof req === 'string' ? req : req?.url || '';
            return url !== NETWORK_MODE_CACHE_URL && !url.includes('__network_mode__');
          });
          tilesCount = tileKeys.length;

          if (tilesCount > 0) {
            if (typeof cache.match === 'function') {
              const sampleKeys = [];
              if (tilesCount <= MAX_TILE_SIZE_SAMPLES) {
                sampleKeys.push(...tileKeys);
              } else {
                const step = (tilesCount - 1) / (MAX_TILE_SIZE_SAMPLES - 1);
                for (let i = 0; i < MAX_TILE_SIZE_SAMPLES; i += 1) {
                  sampleKeys.push(tileKeys[Math.round(i * step)]);
                }
              }

              let measuredCount = 0;
              let measuredBytes = 0;
              for (let i = 0; i < sampleKeys.length; i += TILE_SIZE_BATCH) {
                const batch = sampleKeys.slice(i, i + TILE_SIZE_BATCH);
                const sizes = await Promise.all(
                  batch.map(async (req) => {
                    try {
                      const resp = await cache.match(req);
                      return await readResponseByteSize(resp);
                    } catch {
                      return 0;
                    }
                  }),
                );
                for (const sz of sizes) {
                  if (sz > 0) {
                    measuredCount += 1;
                    measuredBytes += sz;
                  }
                }
              }

              if (measuredCount === tilesCount) {
                tilesBytes = measuredBytes;
                isEstimated = false;
              } else if (measuredCount > 0) {
                tilesBytes = Math.round((measuredBytes / measuredCount) * tilesCount);
                isEstimated = true;
              } else {
                tilesBytes = tilesCount * KB_PER_FLIS * 1024;
                isEstimated = true;
              }
            } else {
              tilesBytes = tilesCount * KB_PER_FLIS * 1024;
              isEstimated = true;
            }
          }
        }
      }
    } catch {
      tilesCount = 0;
      tilesBytes = 0;
      isEstimated = false;
    }
  }

  return {
    locationsCount: safeLocations.length,
    areasCount: safeAreas.length,
    tilesCount,
    locationsBytes,
    tilesBytes,
    totalBytes: locationsBytes + tilesBytes,
    isEstimated,
  };
}

/**
 * Synkroniser alle lagrede offline-områder (bounding boxes) ved å:
 * 1. Hente ferske lokaliteter fra AO API (med gjeldende autentiseringsregler: offentlige vs. private)
 *    og oppdatere IndexedDB.
 * 2. Laste ned eventuelle manglende kartfliser (zoom 12 og 15) for hvert lagret område til Cache API.
 *
 * @param {Object} [deps={}]
 * @param {Function} [deps.fetchSitesByBounds] - async (bounds) => Array
 * @param {Function} [deps.checkLoggedIn] - () => boolean
 * @param {Function} [deps.ensureTokens] - async () => boolean
 * @param {Function} [deps.getShowOthersPrivate] - () => boolean
 * @param {Function} [deps.getPrivateSitesCache] - () => Array
 * @param {string} [deps.tileUrlTemplate] - URL-mal for kartfliser som skal synkroniserast
 * @param {CacheStorage|null} [deps.cacheStorage] - overstyrbar window.caches (for tester)
 * @param {Function|null} [deps.fetchTileFn] - overstyrbar fetch for kartfliser (for tester)
 * @param {Function|null} [deps.onProgress] - callback ({ areaIndex, totalAreas, phase, completedTiles, totalTiles, syncedLocations })
 * @returns {Promise<{ syncedAreas: number, totalLocations: number, totalTilesCached: number }>}
 */
export async function syncOfflineAreas(deps = {}) {
  const now = typeof deps.now === 'number' && Number.isFinite(deps.now) ? deps.now : Date.now();
  const signal = deps.signal || null;
  const areas = await ensureOfflineAreaTileTimestamps({ now }).catch(() => getOfflineAreas().catch(() => []));
  const validAreas = Array.isArray(areas) ? areas.filter((a) => a && a.bounds) : [];
  const totalAreas = validAreas.length;

  if (totalAreas === 0) {
    return {
      syncedAreas: 0,
      totalLocations: 0,
      totalTilesCached: 0,
      skippedExpiredAreas: 0,
      skippedOverLimitAreas: 0,
      aborted: false,
      stopReason: null,
      rateLimited: false,
      serviceUnavailable: false,
      quotaExceeded: false,
      failedStatus: null,
    };
  }

  if (signal && signal.aborted) {
    return {
      syncedAreas: 0,
      totalLocations: 0,
      totalTilesCached: 0,
      skippedExpiredAreas: 0,
      skippedOverLimitAreas: 0,
      aborted: true,
      stopReason: 'aborted',
      rateLimited: false,
      serviceUnavailable: false,
      quotaExceeded: false,
      failedStatus: null,
    };
  }

  let isLoggedIn = typeof deps.checkLoggedIn === 'function' ? Boolean(deps.checkLoggedIn()) : false;
  if (isLoggedIn && typeof deps.ensureTokens === 'function') {
    try {
      const tokenOk = await deps.ensureTokens();
      if (typeof tokenOk === 'boolean') {
        isLoggedIn = tokenOk;
      }
    } catch {
      // Hald fram med eksisterande status
    }
  }

  const showOthersPrivate =
    typeof deps.getShowOthersPrivate === 'function' ? Boolean(deps.getShowOthersPrivate()) : false;
  const cachedPrivateSites =
    isLoggedIn && typeof deps.getPrivateSitesCache === 'function'
      ? deps.getPrivateSitesCache()
      : [];
  const onProgress = typeof deps.onProgress === 'function' ? deps.onProgress : null;
  const forceRefreshExpired = Boolean(deps.forceRefreshExpired);

  const cacheStorage =
    deps.cacheStorage !== undefined
      ? deps.cacheStorage
      : typeof caches !== 'undefined'
        ? caches
        : null;
  let tileCache = null;
  if (cacheStorage && typeof cacheStorage.open === 'function') {
    try {
      tileCache = await cacheStorage.open(MAP_TILE_CACHE_NAME);
    } catch {
      tileCache = null;
    }
  }

  let syncedAreas = 0;
  let totalLocations = 0;
  let totalTilesCached = 0;
  let skippedExpiredAreas = 0;
  let skippedOverLimitAreas = 0;
  let aborted = false;
  let stopReason = null;
  let rateLimited = false;
  let serviceUnavailable = false;
  let quotaExceeded = false;
  let failedStatus = null;

  for (let i = 0; i < totalAreas; i += 1) {
    if (signal && signal.aborted) {
      aborted = true;
      stopReason = stopReason || 'aborted';
      break;
    }

    const area = validAreas[i];
    const bounds = area.bounds;
    const areaIndex = i + 1;

    if (onProgress) {
      onProgress({
        areaIndex,
        totalAreas,
        phase: 'locations',
        completedTiles: 0,
        totalTiles: 0,
        syncedLocations: totalLocations,
      });
    }

    // 1. Hent oppdaterte lokalitetar frå AO API og oppdater IndexedDB (utan å nullstilla flis-TTL)
    let fetchedSites = [];
    if (typeof deps.fetchSitesByBounds === 'function') {
      try {
        fetchedSites = await deps.fetchSitesByBounds(bounds, false, signal ? { signal } : {});
      } catch (err) {
        if (signal && signal.aborted) {
          aborted = true;
          stopReason = 'aborted';
          break;
        }
        fetchedSites = [];
      }
    }

    if (signal && signal.aborted) {
      aborted = true;
      stopReason = 'aborted';
      break;
    }

    const existingInArea = await getOfflineLocationsInBounds(bounds).catch(() => []);
    const ownPrivateInBounds = filterSitesInBounds(cachedPrivateSites, bounds);

    const filteredSites = filterSitesForOfflineDownload(mergeCachedSites(existingInArea, fetchedSites), [], {
      isLoggedIn,
      showOthersPrivate,
      cachedPrivateSites: ownPrivateInBounds,
    });
    const sitesInArea = filterSitesInBounds(filteredSites, bounds);

    const savedInfo = await saveOfflineAreaLocations(bounds, sitesInArea, {
      showOthersPrivate,
      now,
    });
    totalLocations += savedInfo.savedCount;

    // 2. Utløpte område skal ikkje få kartflisene lasta ned på nytt automatisk ved synkronisering
    // utan at brukaren eksplisitt ber om oppfrisking.
    const expiry = getAreaTileExpiryStatus(area, now);
    if (expiry.expired && !forceRefreshExpired) {
      skippedExpiredAreas += 1;
      syncedAreas += 1;
      continue;
    }

    // 3. Rekn ut fliser og handhev flistak (800) og totalgrenser (10 område / 4 000 fliser) før nedlasting
    const template = deps.tileUrlTemplate || KARTVERKET_TOPO_URL_TEMPLATE;
    const tiles = calculateTilesForBounds(bounds, OFFLINE_ZOOM_LEVELS, template);
    const limits = checkOfflineAreaLimits(validAreas, tiles.length, {
      replaceAreaId: area.areaId,
      now,
    });
    if (!limits.allowed) {
      skippedOverLimitAreas += 1;
      syncedAreas += 1;
      if (limits.reason === 'max_areas' || limits.reason === 'max_total_tiles') {
        stopReason = limits.reason;
        break;
      }
      continue;
    }

    // 4. Tell manglande fliser og sjekk lagringskvote før nedlasting startar
    let missingTileCount = tiles.length;
    if (!forceRefreshExpired && tileCache && typeof tileCache.match === 'function') {
      let missing = 0;
      for (const tileItem of tiles) {
        const tileUrl = typeof tileItem === 'string' ? tileItem : tileItem?.url;
        if (!tileUrl) {
          missing += 1;
          continue;
        }
        try {
          const hit = await tileCache.match(tileUrl);
          if (!hit) missing += 1;
        } catch {
          missing += 1;
        }
      }
      missingTileCount = missing;
    }

    if (missingTileCount > 0) {
      const quota = await checkStorageQuotaForTiles(missingTileCount, {
        estimateFn: deps.estimateFn,
      });
      if (!quota.ok) {
        quotaExceeded = true;
        stopReason = 'quota';
        syncedAreas += 1;
        break;
      }
    }

    if (onProgress) {
      onProgress({
        areaIndex,
        totalAreas,
        phase: 'tiles',
        completedTiles: 0,
        totalTiles: tiles.length,
        syncedLocations: totalLocations,
      });
    }

    const shouldForceRefresh = expiry.expired && forceRefreshExpired;
    const tileSummary = await downloadTilesInBatches(tiles, {
      batchSize: MAX_TILE_BATCH_SIZE,
      cacheName: MAP_TILE_CACHE_NAME,
      cacheStorage: deps.cacheStorage,
      fetchFn: deps.fetchTileFn,
      forceRefresh: shouldForceRefresh,
      signal,
      batchDelayMs: deps.batchDelayMs,
      maxRetries: deps.maxRetries,
      baseBackoffMs: deps.baseBackoffMs,
      circuitBreakerThreshold: deps.circuitBreakerThreshold,
      serviceErrorBreakerThreshold: deps.serviceErrorBreakerThreshold,
      sleepFn: deps.sleepFn,
      onProgress: ({ completed, total }) => {
        if (onProgress) {
          onProgress({
            areaIndex,
            totalAreas,
            phase: 'tiles',
            completedTiles: completed,
            totalTiles: total,
            syncedLocations: totalLocations,
          });
        }
      },
    });

    totalTilesCached += tileSummary.cached;
    syncedAreas += 1;

    // Nullstill 180-dagars TTL berre dersom flisene faktisk vart oppfriska med forceRefresh utan feil
    if (
      shouldForceRefresh &&
      !tileSummary.aborted &&
      !tileSummary.quotaExceeded &&
      !tileSummary.rateLimited &&
      !tileSummary.serviceUnavailable &&
      tileSummary.failed === 0 &&
      tileSummary.cached > 0
    ) {
      await updateOfflineAreaTileTimestamps(area.areaId, { now, tileCount: tiles.length }).catch(() => {});
    }

    // Stopp løkka med ein gong ved avbrot, kvote-, rate-limit-, 403- eller 503/504-feil
    if (tileSummary.aborted || (signal && signal.aborted)) {
      aborted = true;
      stopReason = 'aborted';
      break;
    }
    if (tileSummary.quotaExceeded || tileSummary.stopReason === 'quota') {
      quotaExceeded = true;
      stopReason = 'quota';
      break;
    }
    if (
      tileSummary.rateLimited ||
      tileSummary.stopReason === 'rate_limit' ||
      tileSummary.stopReason === 'forbidden'
    ) {
      rateLimited = true;
      stopReason = tileSummary.stopReason || 'rate_limit';
      failedStatus = tileSummary.failedStatus;
      break;
    }
    if (tileSummary.serviceUnavailable || tileSummary.stopReason === 'service_unavailable') {
      serviceUnavailable = true;
      stopReason = 'service_unavailable';
      failedStatus = tileSummary.failedStatus;
      break;
    }
  }

  return {
    syncedAreas,
    totalLocations,
    totalTilesCached,
    skippedExpiredAreas,
    skippedOverLimitAreas,
    aborted,
    stopReason,
    rateLimited,
    serviceUnavailable,
    quotaExceeded,
    failedStatus,
  };
}

/**
 * Tøm offline-databasen manuelt (kun ved eksplisitt brukerhandling eller i tester).
 * Kalles ALDRI automatisk.
 * @returns {Promise<void>}
 */
export async function clearOfflineDatabase() {
  invalidateOfflineLocationsCache();
  memoryFallback.areas.clear();
  memoryFallback.locations.clear();

  const db = await openOfflineDb().catch(() => null);
  if (!db) return;

  await new Promise((resolve, reject) => {
    const tx = db.transaction([OFFLINE_AREAS_STORE, OFFLINE_LOCATIONS_STORE], 'readwrite');
    tx.objectStore(OFFLINE_AREAS_STORE).clear();
    tx.objectStore(OFFLINE_LOCATIONS_STORE).clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

/**
 * Slett ALLE offline-data (både IndexedDB for lokaliteter/områder og Service Worker Cache API for kartfliser).
 * Må KUN kalles når brukeren eksplisitt har bekreftet sletting i sikkerhetsmodalen.
 *
 * @param {Object} [options={}]
 * @param {CacheStorage|null} [options.cacheStorage] - overstyrbar window.caches (for tester)
 * @param {string} [options.cacheName=MAP_TILE_CACHE_NAME]
 * @returns {Promise<{ clearedLocations: boolean, clearedTiles: boolean }>}
 */
export async function clearAllOfflineData(options = {}) {
  await clearOfflineDatabase();

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('ao_bbox_cache_v1');
    }
  } catch {
    // Ignorer localStorage-feil
  }

  const cacheName = options.cacheName || MAP_TILE_CACHE_NAME;
  const cacheStorage =
    options.cacheStorage !== undefined
      ? options.cacheStorage
      : typeof caches !== 'undefined'
        ? caches
        : null;

  let clearedTiles = false;
  if (cacheStorage && typeof cacheStorage.delete === 'function') {
    try {
      clearedTiles = await cacheStorage.delete(cacheName);
    } catch {
      clearedTiles = false;
    }
    if (cacheName === MAP_TILE_CACHE_NAME) {
      try {
        await cacheStorage.delete(PASSIVE_TILE_CACHE_NAME);
      } catch {
        // Ignorer feil ved sletting av passiv fliscache
      }
    }
  }

  // Gjenopprett gjeldende nettverksmodus-flagg i Cache API / Service Worker
  await syncNetworkModeToServiceWorker(getNetworkMode()).catch(() => {});

  return {
    clearedLocations: true,
    clearedTiles: Boolean(clearedTiles),
  };
}

/**
 * Rydd app-cacher ved «Hent nyeste versjon» uten å slette lagrede offline-kartfliser.
 * Sikrer at kun «Slett offline-data» fjerner nedlastede kartfliser.
 *
 * @param {CacheStorage|null} [customCacheStorage]
 * @returns {Promise<Array<string>>} Liste med slettede cache-navn
 */
export async function clearAppCachesPreservingMapTiles(customCacheStorage) {
  const cacheStorage =
    customCacheStorage !== undefined
      ? customCacheStorage
      : typeof caches !== 'undefined'
        ? caches
        : null;

  if (!cacheStorage || typeof cacheStorage.keys !== 'function') {
    return [];
  }

  const keys = await cacheStorage.keys();
  const keysToDelete = (Array.isArray(keys) ? keys : []).filter(
    (key) =>
      key !== MAP_TILE_CACHE_NAME &&
      key !== PASSIVE_TILE_CACHE_NAME &&
      key !== 'transformers-cache' &&
      key !== 'kryss-whisper-runtime-v1',
  );

  await Promise.all(keysToDelete.map((key) => cacheStorage.delete(key)));
  return keysToDelete;
}


// Hver side som importerer denne modulen synkroniserer lagret modus til Service Worker
// ved innlasting, og følger med når en annen fane endrer modus.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e) => {
    if (e && e.key === NETWORK_MODE_KEY) {
      syncNetworkModeToServiceWorker(getNetworkMode()).catch(() => {});
    }
  });
  initNetworkModeAndServiceWorker().catch(() => {});
}
