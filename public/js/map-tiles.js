/**
 * Felles kartgrunnlag og flis-cache for både hovedkartet (map.js) og
 * minikartet i tommelmodus (felt-layout.js).
 *
 * Sikrer at begge kartene bruker nøyaktig de samme basislagene (OpenStreetMap,
 * Kartverket Topo og Kartverket Gråtone), det samme Cache API-lageret og den
 * samme dynamiske over-/underzoom-fallbacken, slik at nedlastede offline-kart
 * fungerer sømløst overalt.
 */

import {
  KARTVERKET_TOPO_URL_TEMPLATE,
  MAP_TILE_CACHE_NAME,
} from './offline-area.js?v=v1.75.5';
import {
  getNetworkMode,
  isOfflineMode,
} from './offline-db.js?v=v1.75.5';

export { KARTVERKET_TOPO_URL_TEMPLATE, MAP_TILE_CACHE_NAME };

export const OSM_URL_TEMPLATE = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
export const KARTVERKET_GRAYSCALE_URL_TEMPLATE =
  'https://cache.kartverket.no/v1/wmts/1.0.0/topograatone/default/webmercator/{z}/{y}/{x}.png';

// Gjennomsiktig 1×1 PNG: tom flis uten nettverkskall.
export const BLANK_TILE_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

export const MAP_BASELAYER_STORAGE_KEY = 'ao_map_baselayer_v1';
export const MAP_BASELAYER_ORDER = [
  'OpenStreetMap',
  'Kartverket Topo',
  'Kartverket Gråtone',
];

const FALLBACK_MIN_ZOOM = 8;
const FALLBACK_MAX_ZOOM = 19;
const FALLBACK_MAX_ZOOM_DELTA = 2;
const FALLBACK_MAX_UNDERZOOM_SCALE = 4; // maks 4×4 = 16 barnefliser
const MAX_GENERATED_FALLBACK_TILES = 80;
const TILE_PX = 256;

// Små minne-cacher: avkodede bilder (foreldrefliser gjenbrukes av mange nabofliser) og
// ferdige fallback-fliser (Leaflet ber om samme flis igjen ved panorering).
const decodedTileImages = new Map();
const generatedFallbackTiles = new Map();

function revokeBlobUrl(url) {
  if (!url || typeof url !== 'string' || !url.startsWith('blob:')) return;
  try {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  } catch {
    // Ignorer revoke-feil
  }
}

function rememberBounded(map, key, value, max) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > max) map.delete(map.keys().next().value);
}

function rememberBoundedFallbackUrl(key, value) {
  if (generatedFallbackTiles.has(key)) {
    const prev = generatedFallbackTiles.get(key);
    generatedFallbackTiles.delete(key);
    if (prev && prev !== value) revokeBlobUrl(prev);
  }
  generatedFallbackTiles.set(key, value);
  while (generatedFallbackTiles.size > MAX_GENERATED_FALLBACK_TILES) {
    const oldestKey = generatedFallbackTiles.keys().next().value;
    const oldestUrl = generatedFallbackTiles.get(oldestKey);
    generatedFallbackTiles.delete(oldestKey);
    revokeBlobUrl(oldestUrl);
  }
}

async function objectUrlFromResponse(resp) {
  if (!resp || resp.type === 'opaque') return null;
  const blob = await resp.blob();
  if (!blob || blob.size === 0) return null;
  return URL.createObjectURL(blob);
}

function canvasToBlobUrl(canvas, isCancelled) {
  return new Promise((resolve) => {
    if (!canvas || typeof canvas.toBlob !== 'function' || isCancelled()) {
      resolve(null);
      return;
    }
    try {
      canvas.toBlob((blob) => {
        if (!blob || isCancelled()) {
          resolve(null);
          return;
        }
        try {
          resolve(URL.createObjectURL(blob));
        } catch {
          resolve(null);
        }
      }, 'image/png');
    } catch {
      resolve(null);
    }
  });
}

function attachTileBlobRevoke(tile, objectUrl) {
  if (!objectUrl || !objectUrl.startsWith('blob:')) return;
  let revoked = false;
  const revoke = () => {
    if (revoked) return;
    revoked = true;
    if (tile._kryssRevoke === revoke) tile._kryssRevoke = null;
    revokeBlobUrl(objectUrl);
  };
  tile._kryssRevoke = revoke;
  tile.addEventListener('load', revoke, { once: true });
  tile.addEventListener('error', revoke, { once: true });
}

/**
 * Les brukerens sist valgte kartlag fra localStorage (null dersom ikke satt).
 */
export function loadPreferredBaseLayerName() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const saved = localStorage.getItem(MAP_BASELAYER_STORAGE_KEY);
    if (saved && MAP_BASELAYER_ORDER.includes(saved)) return saved;
  } catch {
    // Ignorer localStorage-feil
  }
  return null;
}

/**
 * Lagre valgt kartlag slik at hovedkartet og tommelmodus holder seg i synk.
 */
export function savePreferredBaseLayerName(name) {
  if (!name || !MAP_BASELAYER_ORDER.includes(name)) return;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(MAP_BASELAYER_STORAGE_KEY, name);
    }
  } catch {
    // Ignorer localStorage-feil
  }
}

/**
 * Finn hvilket basislag som skal være aktivt ved oppstart eller nettverksbytte:
 *  - I offline-modus velges Kartverket Topo (det laget offline-områder laster ned).
 *  - Ellers brukes brukerens lagrede valg, med OpenStreetMap som standard (likt map.js).
 */
export function resolveInitialBaseLayerName({ offline = isOfflineMode() } = {}) {
  if (offline) return 'Kartverket Topo';
  return loadPreferredBaseLayerName() || 'OpenStreetMap';
}

export function getBaseLayerUrlTemplate(layerName) {
  if (layerName === 'Kartverket Topo') return KARTVERKET_TOPO_URL_TEMPLATE;
  if (layerName === 'Kartverket Gråtone') return KARTVERKET_GRAYSCALE_URL_TEMPLATE;
  return OSM_URL_TEMPLATE;
}

export function getBaseLayerAttributionHtml(layerName) {
  if (!layerName || layerName === 'OpenStreetMap') {
    return '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>';
  }
  return '<a href="https://www.kartverket.no/" target="_blank" rel="noopener">© Kartverket</a>';
}

/** Bygg ferdig flis-URL fra mal og koordinater. */
export function buildTileUrl(template, coords) {
  let u = template
    .replace(/\{z\}/g, coords.z)
    .replace(/\{x\}/g, coords.x)
    .replace(/\{y\}/g, coords.y);
  if (u.includes('{s}')) {
    const s = 'abc'[Math.abs(coords.x + coords.y) % 3];
    u = u.replace(/\{s\}/g, s);
  }
  return u;
}

/** Hent og avkod en flis fra cachen. Returnerer null hvis den mangler eller er ubrukelig. */
function loadCachedTileImage(url, cache) {
  if (decodedTileImages.has(url)) {
    const hit = decodedTileImages.get(url);
    rememberBounded(decodedTileImages, url, hit, 48); // «nylig brukt»
    return hit;
  }
  const promise = (async () => {
    const resp = await cache.match(url);
    // Opake svar (no-cors) kan ikke leses til Canvas — blob() blir tom.
    if (!resp || resp.type === 'opaque') return null;
    const blob = await resp.blob();
    if (!blob || blob.size === 0) return null;
    const objectUrl = URL.createObjectURL(blob);
    try {
      return await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Image load error'));
        img.src = objectUrl;
      });
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  })().catch(() => null);
  rememberBounded(decodedTileImages, url, promise, 48);
  return promise;
}

function newTileCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = TILE_PX;
  canvas.height = TILE_PX;
  return canvas;
}

/** Forstørr riktig del av foreldreflisen (cachet nivå fz) til en flis på nivå coords.z. */
async function buildOverzoomTile(coords, fz, getTileUrlFn, cache, isCancelled) {
  if (isCancelled()) return null;
  const scale = Math.pow(2, coords.z - fz);
  const img = await loadCachedTileImage(
    getTileUrlFn({ x: Math.floor(coords.x / scale), y: Math.floor(coords.y / scale), z: fz }),
    cache,
  );
  if (!img || isCancelled()) return null;
  const srcW = (img.naturalWidth || TILE_PX) / scale;
  const srcH = (img.naturalHeight || TILE_PX) / scale;
  const canvas = newTileCanvas();
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(
    img,
    (coords.x % scale) * srcW,
    (coords.y % scale) * srcH,
    srcW,
    srcH,
    0,
    0,
    TILE_PX,
    TILE_PX,
  );
  return canvas;
}

/** Sett sammen barnefliser fra et høyere cachet nivå fz. */
async function buildUnderzoomTile(coords, fz, getTileUrlFn, cache, isCancelled) {
  if (isCancelled()) return null;
  const scale = Math.pow(2, fz - coords.z);
  if (scale > FALLBACK_MAX_UNDERZOOM_SCALE) return null;

  const jobs = [];
  for (let dx = 0; dx < scale; dx++) {
    for (let dy = 0; dy < scale; dy++) {
      jobs.push(
        loadCachedTileImage(
          getTileUrlFn({ x: coords.x * scale + dx, y: coords.y * scale + dy, z: fz }),
          cache,
        ).then((img) => ({ img, dx, dy })),
      );
    }
  }
  const results = await Promise.all(jobs);
  if (isCancelled()) return null;

  const size = TILE_PX / scale;
  const canvas = newTileCanvas();
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;

  let drawn = 0;
  results.forEach(({ img, dx, dy }) => {
    if (!img) return;
    ctx.drawImage(
      img,
      0,
      0,
      img.naturalWidth || TILE_PX,
      img.naturalHeight || TILE_PX,
      dx * size,
      dy * size,
      size,
      size,
    );
    drawn++;
  });
  return { canvas, drawn, total: jobs.length };
}

/**
 * Finn fallback-flis som blob-URL og marker om kallaren eig URL-en (delvis flis)
 * eller om han blir halden i generatedFallbackTiles.
 */
async function resolveDynamicFallbackTile(coords, getTileUrlFn, cache, isCancelled = () => false) {
  if (typeof window === 'undefined' || !('caches' in window) || !cache || isCancelled()) {
    return null;
  }

  const memoKey = getTileUrlFn(coords);
  if (generatedFallbackTiles.has(memoKey)) {
    const cachedUrl = generatedFallbackTiles.get(memoKey);
    rememberBoundedFallbackUrl(memoKey, cachedUrl); // «nylig brukt»
    return { url: cachedUrl, owned: false };
  }

  // Avgrens til næraste zoom-nivå (±2). Prioriter overzoom (1 foreldreflis)
  // framfor underzoom (opptil 4×4 = 16 barnefliser).
  const minZ = Math.max(FALLBACK_MIN_ZOOM, coords.z - FALLBACK_MAX_ZOOM_DELTA);
  const maxZ = Math.min(FALLBACK_MAX_ZOOM, coords.z + FALLBACK_MAX_ZOOM_DELTA);
  const zooms = [];
  for (let z = minZ; z <= maxZ; z++) if (z !== coords.z) zooms.push(z);
  zooms.sort((a, b) => {
    const aIsOver = a < coords.z ? 0 : 1;
    const bIsOver = b < coords.z ? 0 : 1;
    if (aIsOver !== bIsOver) return aIsOver - bIsOver;
    return Math.abs(coords.z - a) - Math.abs(coords.z - b);
  });

  let partial = null; // beste ufullstendige underzoom-flis (med hull)
  let result = null;

  for (const fz of zooms) {
    if (isCancelled()) return null;
    try {
      if (fz < coords.z) {
        const over = await buildOverzoomTile(coords, fz, getTileUrlFn, cache, isCancelled);
        if (isCancelled()) return null;
        if (over) {
          result = over;
          break;
        }
      } else {
        const under = await buildUnderzoomTile(coords, fz, getTileUrlFn, cache, isCancelled);
        if (isCancelled()) return null;
        if (under && under.drawn === under.total) {
          result = under.canvas;
          break;
        }
        if (under && under.drawn > 0 && (!partial || under.drawn > partial.drawn)) partial = under;
      }
    } catch (e) {
      console.warn('Fallback over-/underzoom feilet:', e);
    }
  }

  if (isCancelled()) return null;
  const isPartialResult = !result && Boolean(partial);
  if (isPartialResult) result = partial.canvas;
  if (!result) return null;

  const objectUrl = await canvasToBlobUrl(result, isCancelled);
  if (!objectUrl) return null;
  if (isCancelled()) {
    revokeBlobUrl(objectUrl);
    return null;
  }

  // Kun fullstendige fliser huskes; en flis med hull skal regnes ut på nytt.
  if (!isPartialResult) {
    rememberBoundedFallbackUrl(memoKey, objectUrl);
    return { url: objectUrl, owned: false };
  }
  return { url: objectUrl, owned: true };
}

/**
 * Generer en manglende flis dynamisk fra fliser som ligger i cachen (over-/underzooming
 * med Canvas). Brukes når bare enkelte zoom-nivåer (12 og 15) er lastet ned.
 */
export async function getDynamicFallbackTile(coords, getTileUrlFn, cache, isCancelled = () => false) {
  const fallback = await resolveDynamicFallbackTile(coords, getTileUrlFn, cache, isCancelled);
  return fallback ? fallback.url : null;
}

/** Tøm huskede fallback-fliser (kalles etter nedlasting/retur fra kart, så nye fliser brukes). */
export function clearFallbackTileMemo() {
  for (const url of generatedFallbackTiles.values()) {
    revokeBlobUrl(url);
  }
  generatedFallbackTiles.clear();
  decodedTileImages.clear();
}

/**
 * Lag et Leaflet TileLayer som bruker Cache API (MAP_TILE_CACHE_NAME) og
 * over-/underzooming i hybrid- og offline-modus — nøyaktig som hovedkartet.
 *
 * Faller tilbake til vanlig L.tileLayer dersom L.TileLayer.extend mangler
 * (for eksempel i enkle enhetstest-mocker).
 */
export function createCachedTileLayer(L, urlTemplate, options = {}, hooks = {}) {
  const onTileResult = typeof hooks.onTileResult === 'function' ? hooks.onTileResult : null;

  const settFlisKilde = (tile, src) => {
    if (tile._kryssCancelled) return;
    if (onTileResult) {
      if (src === BLANK_TILE_DATA_URL) {
        onTileResult(false);
      } else {
        tile.addEventListener('load', () => onTileResult(true), { once: true });
        tile.addEventListener('error', () => onTileResult(false), { once: true });
      }
    }
    tile.src = src;
  };

  if (!L || !L.TileLayer || typeof L.TileLayer.extend !== 'function') {
    return L && typeof L.tileLayer === 'function' ? L.tileLayer(urlTemplate, options) : null;
  }

  const CachedTileLayer = L.TileLayer.extend({
    _handleKryssTileUnload(e) {
      const t = e && e.tile;
      if (!t) return;
      t._kryssCancelled = true;
      if (typeof t._kryssRevoke === 'function') {
        t._kryssRevoke();
      }
    },

    createTile(coords, done) {
      if (!this._kryssUnloadBound && typeof this.on === 'function') {
        this._kryssUnloadBound = true;
        this.on('tileunload', this._handleKryssTileUnload, this);
      }

      const tile = document.createElement('img');
      tile._kryssCancelled = false;
      L.DomEvent.on(tile, 'load', L.Util.bind(this._tileOnLoad, this, done, tile));
      L.DomEvent.on(tile, 'error', L.Util.bind(this._tileOnError, this, done, tile));

      if (this.options.crossOrigin || this.options.crossOrigin === '') {
        tile.crossOrigin = this.options.crossOrigin === true ? '' : this.options.crossOrigin;
      }
      tile.alt = '';
      tile.setAttribute('role', 'presentation');

      try {
        const url = this.getTileUrl(coords);
        const mode = getNetworkMode();
        const hasCaches = typeof window !== 'undefined' && 'caches' in window && window.caches;
        const isCancelled = () => Boolean(tile._kryssCancelled);

        // Prioritet når flisa skal hentes fra cachen (offline/hybrid/nettverksfeil):
        //   valgt lag → 1. Kartverket Topo → 2. OpenStreetMap → 3. Kartverket Gråtone.
        // For hvert lag prøves først eksakt flis, så over-/underzoom fra cachede nivåer,
        // før neste lag. Topo brukes altså så langt det rekker, og OSM/Gråtone fyller hullene.
        const templatesToTry = [
          urlTemplate,
          KARTVERKET_TOPO_URL_TEMPLATE,
          OSM_URL_TEMPLATE,
          KARTVERKET_GRAYSCALE_URL_TEMPLATE,
        ].filter((tpl, idx, arr) => arr.indexOf(tpl) === idx);

        const resolveFromCache = async (cache, { skipUrl = null } = {}) => {
          for (const tpl of templatesToTry) {
            if (isCancelled()) return null;
            const exactUrl = buildTileUrl(tpl, coords);
            // a) Eksakt flis i dette laget (hopp over URL som alt er slått opp)
            if (exactUrl !== skipUrl) {
              const exact = await cache.match(exactUrl);
              if (isCancelled()) return null;
              if (exact) {
                if (exact.type === 'opaque') {
                  // Opake svar (no-cors) kan ikkje lesast til Canvas — unngå fallback-skann for dette laget.
                  continue;
                }
                const objectUrl = await objectUrlFromResponse(exact);
                if (isCancelled()) {
                  if (objectUrl) revokeBlobUrl(objectUrl);
                  return null;
                }
                if (objectUrl) {
                  attachTileBlobRevoke(tile, objectUrl);
                  return objectUrl;
                }
              }
            }
            // b) Mangler flisa for innstilt zoom-nivå: over-/underzoom fra cachede nivåer
            try {
              const fallback = await resolveDynamicFallbackTile(
                coords,
                (c) => buildTileUrl(tpl, c),
                cache,
                isCancelled,
              );
              if (isCancelled()) {
                if (fallback && fallback.owned) revokeBlobUrl(fallback.url);
                return null;
              }
              if (fallback && fallback.url) {
                if (fallback.owned) attachTileBlobRevoke(tile, fallback.url);
                return fallback.url;
              }
            } catch (e) {
              console.warn('Over-/underzoom feilet:', e);
            }
          }
          return null;
        };

        // Online uten Cache API: last flisa normalt
        if (!hasCaches) {
          settFlisKilde(tile, url);
          return tile;
        }

        // Online-modus: last ferskeste flis fra nettverket først; fall tilbake til
        // nedlastet offline-cache hvis nettverket svikter (f.eks. manglende dekning).
        if (mode === 'online') {
          tile.addEventListener(
            'error',
            async () => {
              if (isCancelled()) return;
              try {
                const cache = await window.caches.open(MAP_TILE_CACHE_NAME);
                if (isCancelled()) return;
                const resolved = await resolveFromCache(cache);
                if (resolved && !isCancelled()) settFlisKilde(tile, resolved);
              } catch {
                // Flis forblir tom
              }
            },
            { once: true },
          );
          settFlisKilde(tile, url);
          return tile;
        }

        window.caches.open(MAP_TILE_CACHE_NAME).then(async (cache) => {
          if (isCancelled()) return;
          // Hybrid: bruk lokal cache hvis eksakt flis finnes, ellers hent fra nettverk.
          // Feiler nettverket (ingen dekning), bruk det som ligger i cachen i stedet.
          if (mode === 'hybrid') {
            const exactSelected = await cache.match(url);
            if (isCancelled()) return;
            if (exactSelected) {
              if (exactSelected.type !== 'opaque') {
                const objectUrl = await objectUrlFromResponse(exactSelected);
                if (isCancelled()) {
                  if (objectUrl) revokeBlobUrl(objectUrl);
                  return;
                }
                if (objectUrl) {
                  attachTileBlobRevoke(tile, objectUrl);
                  settFlisKilde(tile, objectUrl);
                  return;
                }
              } else {
                // Opakt svar kan ikkje lesast til Canvas — hent direkte frå nettverk
                // utan å falla ned i full fallback-skann.
                settFlisKilde(tile, url);
                return;
              }
            }
            tile.addEventListener(
              'error',
              async () => {
                if (isCancelled()) return;
                try {
                  const resolved = await resolveFromCache(cache, { skipUrl: url });
                  if (resolved && !isCancelled()) settFlisKilde(tile, resolved);
                } catch {
                  /* flis blir stående tom */
                }
              },
              { once: true },
            );
            settFlisKilde(tile, url);
            return;
          }

          // Offline-modus (cache-only): aldri nettverk. Ingenting brukbart = tom flis.
          const resolved = await resolveFromCache(cache);
          if (isCancelled()) return;
          settFlisKilde(tile, resolved || BLANK_TILE_DATA_URL);
        }).catch(() => {
          if (isCancelled()) return;
          // Cache API feilet. Offline: tom flis; ellers last normalt.
          settFlisKilde(tile, mode === 'offline' ? BLANK_TILE_DATA_URL : url);
        });
      } catch (err) {
        console.error('Kritisk feil under opptegning av flis:', err);
        setTimeout(() => this._tileOnError(done, tile, err), 0);
      }

      return tile;
    },
  });

  return new CachedTileLayer(urlTemplate, options);
}

/**
 * Opprett de tre felles basislagene (OpenStreetMap, Kartverket Topo, Kartverket Gråtone)
 * med lik konfigurasjon for både hovedkartet og minikartet i tommelmodus.
 */
export function createBaseMapLayers(L, hooks = {}) {
  const kartverketTopoLayer = createCachedTileLayer(
    L,
    KARTVERKET_TOPO_URL_TEMPLATE,
    {
      attribution: 'Kart: © <a href="https://www.kartverket.no/" target="_blank" rel="noopener">Kartverket</a>',
      minZoom: 0,
      maxZoom: 19,
      maxNativeZoom: 18,
      crossOrigin: 'anonymous',
    },
    hooks,
  );

  const kartverketGrayscaleLayer = createCachedTileLayer(
    L,
    KARTVERKET_GRAYSCALE_URL_TEMPLATE,
    {
      attribution: 'Kart: © <a href="https://www.kartverket.no/" target="_blank" rel="noopener">Kartverket</a>',
      minZoom: 0,
      maxZoom: 19,
      maxNativeZoom: 18,
      crossOrigin: 'anonymous',
    },
    hooks,
  );

  const osmLayer = createCachedTileLayer(
    L,
    OSM_URL_TEMPLATE,
    {
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> bidragsytere',
      minZoom: 0,
      maxZoom: 19,
      crossOrigin: 'anonymous',
    },
    hooks,
  );

  return {
    OpenStreetMap: osmLayer,
    'Kartverket Topo': kartverketTopoLayer,
    'Kartverket Gråtone': kartverketGrayscaleLayer,
  };
}
