/**
 * Service Worker for Kryss (PWA app-shell og kartflis-cache).
 */

const CACHE_NAME = 'kryss-v573';
const MAP_TILE_CACHE_NAME = 'kryss-kartverket-tiles-v1';
const PASSIVE_TILE_CACHE_NAME = 'kryss-passive-tiles-v1';
const PASSIVE_TILE_CACHE_MAX_ENTRIES = 400;
const TRANSFORMERS_CACHE_NAME = 'transformers-cache';
const WHISPER_RUNTIME_CACHE_NAME = 'kryss-whisper-runtime-v1';
const NYTTAAR_PUSH_CACHE_NAME = 'nyttaar-push-events-v1';
const NETWORK_MODE_CACHE_URL = 'https://kryss.local/__network_mode__';

const STATIC_ASSETS = [
'/',
'/index.html',
'/arter.html',
'/mine-arter.html',
'/vilkar.html',
'/map.html',
'/settings.html',
'/temaveljar.html',
'/aktivitetsknappar.html',
'/profil.html',
'/artsobservasjoner.html',
'/help.html',
'/sendt.html',
'/fellestur.html',
'/mine-delinger.html',
'/medobs.html',
'/varsler.html',
'/feedback.html',
'/changelog.html',
'/om.html',
'/style.css',
'/manifest.json',
'/favicon.png',
'/icon-192.png',
'/icon-512.png',
'/apple-touch-icon.png',
'/css/1-tokens.css',
'/css/2-base.css',
'/css/3-layout.css',
'/css/4-components.css',
'/css/5-utilities.css',
'/css/6-animations.css',
'/css/7-page-specific.css',
'/css/8-felt-layout.css',
'/css/9-felt-sider.css',
'/css/nyttaar.css',
'/js/theme.js',
'/js/palette-studio.js',
'/js/main.js',
'/js/felt-layout.js',
'/js/onboarding-tour.js',
'/js/arter.js',
'/js/force-update.js',
'/js/gruppe-skjema.js',
'/js/species-group-nav.js',
'/js/species-group-prefs.js',
'/js/medobs-modal.js',
'/js/extra-fields-modal.js',
'/js/header-plass.js',
'/js/modal-tastatur.js',
'/js/tale.js',
'/js/tale-matcher.js',
'/js/speech-learning.js',
'/js/species-phenology.js',
'/js/audio-recorder.js',
'/js/whisper-manager.js',
'/js/whisper-worker.js',
'/js/whisper-settings-ui.js',
'/js/ao-status.js',
'/js/ao3-health.js',
'/img/ao-favicon.png',
'/img/vipe-logo.png',
'/img/kryss-vipe-farge.png',
'/img/dagens-funn-ikon.png',
'/js/api.js',
'/js/i18n.js',
'/js/i18n/nb.js',
'/js/i18n/nn.js',
'/js/i18n/en.js',
'/js/engelske-artsnavn.js',
'/js/ui.js',
'/js/storage.js',
'/js/settings-backup.js',
'/js/location.js',
'/js/stedsnavn.js',
'/js/observations.js',
'/js/obs-rad.js',
'/js/flytt-funn.js',
'/js/gruppe-redigering.js',
'/js/form-state.js',
'/js/species-search.js',
'/js/observation-commit.js',
'/js/pill-rullehint.js',
'/js/pill-sortering.js',
'/js/haptics.js',
'/js/export-operations.js',
'/js/ao2-fields.js',
'/js/share.js',
'/js/arbeidsliste-lokal.js',
'/js/arbeidsliste-sesjon.js',
'/js/arbeidsliste-overforing.js',
'/js/visits.js',
'/js/news-splash.js',
'/js/push-varsel.js',
'/js/species_offline.js',
'/js/species-matcher.js',
'/js/version.js',
'/js/photo-picker.js',
'/js/bilde-editor.js',
'/js/sendt-handlinger.js',
'/js/sendt-visning.js',
'/js/sett-her.js',
'/js/bilde-rediger-modal.js',
'/js/coobserver-picker.js',
'/js/project-picker.js',
'/js/ao-observer-autocomplete.js',
'/js/autocomplete.js',
'/js/celebrate.js',
'/js/datetime-helpers.js',
'/js/edit-modal.js',
'/js/fellestur-client.js',
'/js/fellestur-sync.js',
'/js/fellestur.js',
'/js/map.js',
'/js/map-tiles.js',
'/js/offline-area.js',
'/js/offline-db.js',
'/js/private-sites-ui.js',
// map.js importerer denne. Står den ikke her, blir den slettet ved neste
// versjon (activate rydder alle andre cacher), og da feiler ES-modul-importen
// offline — hele map.js evalueres aldri, og kartet blir blankt.
'/js/kart-visning.js',
'/js/funn-kart.js',
'/js/rarity.js',
'/js/utils.js',
// main.js og artsobservasjoner.html importerer denne. Står den ikke her, blir
// den slettet ved neste versjon (activate rydder alle andre cacher), og
// modul-importen feiler offline — samme fallgruve som kart-visning.js over.
'/js/ao-messages.js',
'/js/ao-species-stats.js',
'/js/mine-arter-filter.js',
'/js/hordaland-rules.js',
'/js/nyttaar-mode.js',
'/js/nyttaar-effects.js',
'/js/nyttaar-push.js',
'/js/nyttaar.js',
'/data/activities.json',
'/data/norske_arter.json',
'/data/norske_arter_hierarki.json',
'/data/ao-hordaland-rules.json',
'/data/pattedyr_lister.json',
'/data/nyttaar_arter_180.json',
'/data/artsgrupper/index.json',
'/data/artsgrupper/gruppe_1.json',
'/data/artsgrupper/gruppe_2.json',
'/data/artsgrupper/gruppe_3.json',
'/data/artsgrupper/gruppe_4.json',
'/data/artsgrupper/gruppe_5.json',
'/data/artsgrupper/gruppe_7.json',
'/data/artsgrupper/gruppe_9.json',
'/data/artsgrupper/gruppe_11.json',
'/data/artsgrupper/gruppe_14.json',
'/data/artsgrupper/arter_3.json',
'/data/artsgrupper/arter_5.json',
'/data/artsgrupper/arter_9.json',
'/data/artsgrupper/arter_11.json',
'/data/artsgrupper/arter_14.json',
'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
'https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.css',
'https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.Default.css',
'https://unpkg.com/leaflet.markercluster@1.5.3/dist/leaflet.markercluster.js',
'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png',
'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-red.png',
'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-blue.png',
'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-yellow.png',
'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-grey.png',
'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-orange.png',
'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-green.png'
];

// Større offline-artslister (> 100 KB) blir mellomlagra i bakgrunnen utan å
// blokkera PWA-installasjonen, og blir uansett mellomlagra ved første bruk.
const OPTIONAL_OFFLINE_SPECIES_ASSETS = [
'/data/artsgrupper/arter_1.json',
'/data/artsgrupper/arter_2.json',
'/data/artsgrupper/arter_4.json',
'/data/artsgrupper/arter_7.json',
];

let currentNetworkMode = null;
let forceClearing = false;

function normalizeSwMode(mode) {
const str = typeof mode === 'string' ? mode.trim().toLowerCase() : '';
if (str === 'online' || str === 'hybrid' || str === 'offline') {
return str;
}
return 'hybrid'; // Samme standard som DEFAULT_NETWORK_MODE i offline-db.js
}

async function fetchAssetWithTimeout(asset, timeoutMs) {
const hasAbort = typeof AbortController === 'function';
const controller = hasAbort ? new AbortController() : null;
const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
try {
const opts = controller ? { cache: 'no-cache', signal: controller.signal } : { cache: 'no-cache' };
const resp = await fetch(asset, opts);
if (!resp || !resp.ok) throw new Error(`Kunne ikke laste ${asset}`);
return resp;
} finally {
if (timer) clearTimeout(timer);
}
}

const TILE_FETCH_TIMEOUT_MS = 4500;
const APP_SHELL_FETCH_TIMEOUT_MS = 5500;
const HYBRID_APP_SHELL_TIMEOUT_MS = 1500;
const HYBRID_NAVIGATION_TIMEOUT_MS = 3500;
const EXTERNAL_ASSET_FETCH_TIMEOUT_MS = 5500;

async function fetchWithTimeout(request, init, timeoutMs) {
const hasAbort = typeof AbortController === 'function' && typeof setTimeout === 'function';
if (!hasAbort) {
return init ? fetch(request, init) : fetch(request);
}
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), timeoutMs);
try {
const opts = init ? { ...init, signal: controller.signal } : { signal: controller.signal };
return await fetch(request, opts);
} finally {
clearTimeout(timer);
}
}

function isI18nPath(pathname) {
return pathname === '/js/i18n.js' || pathname.startsWith('/js/i18n/');
}

async function cacheAssetsInBatches(cache, assets, batchSize, timeoutMs) {
let hadFailure = false;
for (let i = 0; i < assets.length; i += batchSize) {
const batch = assets.slice(i, i + batchSize);
const results = await Promise.allSettled(
batch.map(async (asset) => {
const fetchUrl =
typeof asset === 'string' && !asset.includes('?') && isI18nPath(asset)
? `${asset}?_sw=${encodeURIComponent(CACHE_NAME)}`
: asset;
const resp = await fetchAssetWithTimeout(fetchUrl, timeoutMs);
const cleanResp = resp && resp.redirected ? await cleanRedirectedResponse(resp) : resp;
await cache.put(asset, cleanResp);
}),
);
if (results.some((r) => r.status === 'rejected')) {
hadFailure = true;
}
}
return !hadFailure;
}

self.addEventListener('install', (event) => {
event.waitUntil(
(async () => {
try {
// Står appen i offline-modus akkurat nå og cachen allerede er intakt, hoppes
// forhåndslastingen over. Hvis cachen er tom, må vi forhåndslaste app-skallet.
const modeCache = await caches.open(MAP_TILE_CACHE_NAME);
const appCache = await caches.open(CACHE_NAME);
const hasIndex = Boolean(await appCache.match('/index.html', { ignoreVary: true }));
if ((await resolveSwNetworkMode(modeCache)) === 'offline' && hasIndex) {
await self.skipWaiting();
return;
}
const cache = await caches.open(CACHE_NAME);
const localAssets = STATIC_ASSETS.filter(
(asset) => new URL(asset, self.location.origin).origin === self.location.origin,
);
const externalAssets = STATIC_ASSETS.filter(
(asset) => new URL(asset, self.location.origin).origin !== self.location.origin,
);
const allLocalOk = await cacheAssetsInBatches(cache, localAssets, 8, 10000);
if (!allLocalOk) throw new Error('Oppdateringen av appskallet er ufullstendig');
// Eksterne kartressurser og større artslister er valgfrie og lastes i bakgrunnen uten å blokkere installasjon/PWA
cacheAssetsInBatches(cache, externalAssets, 4, 3500).catch(() => {});
cacheAssetsInBatches(cache, OPTIONAL_OFFLINE_SPECIES_ASSETS, 2, 15000).catch(() => {});
} catch (error) {
await caches.delete(CACHE_NAME);
throw error;
}
await self.skipWaiting();
})(),
);
});

self.addEventListener('activate', (event) => {
event.waitUntil(
(async () => {
try {
const keys = await caches.keys();
await Promise.all(
keys
.filter((key) =>
key !== CACHE_NAME &&
key !== MAP_TILE_CACHE_NAME &&
key !== PASSIVE_TILE_CACHE_NAME &&
key !== TRANSFORMERS_CACHE_NAME &&
key !== WHISPER_RUNTIME_CACHE_NAME &&
key !== NYTTAAR_PUSH_CACHE_NAME
)
.map((key) => caches.delete(key)),
);
} catch {
// Ignorer oppryddingsfeil
}
await self.clients.claim();
})(),
);
});

self.addEventListener('message', (event) => {
const data = event && event.data;
if (data && data.type === 'SET_NETWORK_MODE') {
currentNetworkMode = normalizeSwMode(data.mode);
return;
}
if (data && data.type === 'FORCE_CLEAR_CACHES') {
forceClearing = true;
const clearPromise = caches.keys().then((keys) => Promise.all(
keys
.filter((key) =>
key !== MAP_TILE_CACHE_NAME &&
key !== PASSIVE_TILE_CACHE_NAME &&
key !== TRANSFORMERS_CACHE_NAME &&
key !== WHISPER_RUNTIME_CACHE_NAME &&
key !== NYTTAAR_PUSH_CACHE_NAME,
)
.map((key) => caches.delete(key)),
)).catch(() => {});
if (typeof event.waitUntil === 'function') {
event.waitUntil(clearPromise);
}
if (event.ports && event.ports[0]) {
clearPromise
.then(() => event.ports[0].postMessage({ ok: true }))
.catch(() => event.ports[0].postMessage({ ok: false }));
}
}
});

// Push-varsler (foreløpig kun nyheter, sendt for hånd — se src/push_varsel.py).
// Et push-varsel MÅ vises: Chrome og Safari straffer en worker som tar imot push
// uten å vise noe, og iOS trekker abonnementet tilbake etter noen få ganger.
self.addEventListener('push', (event) => {
let data = {};
try {
data = event.data ? event.data.json() : {};
} catch {
data = { body: event.data ? event.data.text() : '' };
}
const title = data.title || 'Kryss';
event.waitUntil(
self.registration.showNotification(title, {
body: data.body || '',
icon: '/icon-192.png',
tag: data.tag || 'nyheter',
renotify: Boolean(data.renotify),
data: { url: data.url || '/' },
}),
);
});

self.addEventListener('notificationclick', (event) => {
event.notification.close();
const target = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin);
// Bare egne sider: et varsel skal aldri kunne åpne en fremmed adresse.
const url = target.origin === self.location.origin ? target.href : self.location.origin + '/';
event.waitUntil(
(async () => {
const vinduer = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
for (const vindu of vinduer) {
if (new URL(vindu.url).origin === self.location.origin && 'focus' in vindu) {
await vindu.focus();
if (vindu.url !== url) {
vindu.postMessage({ type: 'aapne-url', url });
if ('navigate' in vindu) {
try { await vindu.navigate(url); } catch { /* beskjeden over dekker dette */ }
}
}
return;
}
}
await self.clients.openWindow(url);
})(),
);
});

/**
 * Sjekk om en URL er en kartflis-forespørsel som skal håndteres av kartflis-strategien.
 * @param {string} urlString
 * @returns {boolean}
 */
function isMapTileRequest(urlString) {
try {
const url = new URL(urlString);
return (
url.hostname.includes('cache.kartverket.no') ||
url.hostname.includes('tile.openstreetmap.org')
);
} catch {
return false;
}
}

/**
 * Sjekk om en forespørsel gjelder appens egne statiske filer eller navigasjon (app-shell).
 * @param {Request} request
 * @returns {boolean}
 */
function isAppShellRequest(request) {
try {
const url = new URL(request.url);
if (url.origin !== self.location.origin) return false;
if (url.pathname.startsWith('/api/')) return false;
if (url.pathname === '/nx' || url.pathname.startsWith('/nx/')) return false;
if (url.pathname === '/nyttaar' || url.pathname === '/nyttars-x' || url.pathname === '/nyttaar.html') return false;
if (url.pathname === '/s' || url.pathname.startsWith('/s/')) return false;
if (url.pathname === '/d' || url.pathname.startsWith('/d/')) return false;
if (url.pathname.startsWith('/og-bilde/')) return false;
return true;
} catch {
return false;
}
}

/**
 * Finn gjeldende nettverksmodus ('online' | 'hybrid' | 'offline') i Service Worker.
 * Leser først fra minne, deretter fra Cache API-oppføringen dersom SW har startet på nytt.
 * @param {Cache|null} cache
 * @returns {Promise<'online'|'hybrid'|'offline'>}
 */
async function resolveSwNetworkMode(cache) {
if (currentNetworkMode) {
return currentNetworkMode;
}
if (cache && typeof cache.match === 'function') {
try {
const modeResp = await cache.match(NETWORK_MODE_CACHE_URL);
if (modeResp && typeof modeResp.text === 'function') {
const text = await modeResp.text();
currentNetworkMode = normalizeSwMode(text);
return currentNetworkMode;
}
} catch {
// Ignorer feil ved lesing av lagret modus
}
}
return 'hybrid';
}

function isSwQuotaExceededError(err) {
if (!err) return false;
if (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
if (err.code === 22 || err.code === 1014) return true;
return /quota/i.test(String(err.message || ''));
}

let passiveTrimPromise = null;
let passiveTrimReschedule = false;

/**
 * Hald passiv kartflis-cache innanfor maksgrensa (400 fliser, FIFO) ved å sletta
 * dei eldste oppføringane først. Serialisert med ein enkel in-flight-lås slik at
 * parallelle kartfliskall ikkje køyrer mange samtidige keys()/delete()-løp mot same cache.
 * Rører aldri nedlasta feltområde i MAP_TILE_CACHE_NAME.
 */
async function trimPassiveTileCache(passiveCache, maxEntries = PASSIVE_TILE_CACHE_MAX_ENTRIES) {
if (!passiveCache || typeof passiveCache.keys !== 'function' || typeof passiveCache.delete !== 'function') {
return 0;
}
if (passiveTrimPromise) {
passiveTrimReschedule = true;
return passiveTrimPromise;
}
passiveTrimPromise = (async () => {
let totalDeleted = 0;
try {
do {
passiveTrimReschedule = false;
const keys = await passiveCache.keys();
if (!Array.isArray(keys) || keys.length <= maxEntries) continue;
const excess = keys.slice(0, keys.length - maxEntries);
await Promise.all(excess.map((req) => passiveCache.delete(req).catch(() => false)));
totalDeleted += excess.length;
} while (passiveTrimReschedule);
return totalDeleted;
} catch {
return totalDeleted;
} finally {
passiveTrimPromise = null;
passiveTrimReschedule = false;
}
})();
return passiveTrimPromise;
}

/**
 * Lagre ei passivt cacha panoreringsflis i PASSIVE_TILE_CACHE_NAME med FIFO-grense
 * og rein handtering av QuotaExceededError (ryddar eldste halvpart og prøver éin gong til).
 */
async function storeInPassiveTileCache(passiveCache, url, response) {
if (!passiveCache || typeof passiveCache.put !== 'function' || !response) return false;
const clone = () => (typeof response.clone === 'function' ? response.clone() : response);
try {
await passiveCache.put(url, clone());
await trimPassiveTileCache(passiveCache, PASSIVE_TILE_CACHE_MAX_ENTRIES);
return true;
} catch (err) {
if (isSwQuotaExceededError(err) && typeof passiveCache.keys === 'function' && typeof passiveCache.delete === 'function') {
try {
const keys = await passiveCache.keys();
if (Array.isArray(keys) && keys.length > 0) {
const half = Math.max(1, Math.ceil(keys.length / 2));
await Promise.all(keys.slice(0, half).map((req) => passiveCache.delete(req).catch(() => false)));
await passiveCache.put(url, clone());
return true;
}
} catch {
// Lagringskvota er framleis full — returner svaret utan å krasja
}
}
return false;
}
}

/**
 * Slå opp kartflis i aktivt nedlasta feltområde først, deretter i passiv panorerings-cache.
 * Passiv cache trimmar reint etter innsetjingsrekkjefølgje (FIFO) utan delete+put på lesetreff,
 * slik at ei flis aldri kan gå tapt dersom Service Worker stoppar midt i eit oppslag.
 */
async function matchTileCaches(fieldCache, passiveCache, url) {
if (fieldCache && typeof fieldCache.match === 'function') {
try {
const fieldHit = await fieldCache.match(url);
if (fieldHit) return fieldHit;
} catch {
// Hald fram til passiv cache
}
}
if (passiveCache && typeof passiveCache.match === 'function') {
try {
const passiveHit = await passiveCache.match(url);
if (passiveHit) {
return passiveHit;
}
} catch {
// Ignorer oppslagsfeil
}
}
return null;
}

async function handleMapTileFetch(request) {
const fieldCache = await openCacheSafe(MAP_TILE_CACHE_NAME);
const mode = await resolveSwNetworkMode(fieldCache);

// Eksplisitt batch-nedlasting frå downloadTilesInBatches() brukar cache: 'no-store'
// og skriv sjølv éin gong til MAP_TILE_CACHE_NAME. Service Worker skal då ikkje
// skriva same flis på nytt i passiv cache (fjernar dobbel cache.put()).
if (request && request.cache === 'no-store') {
if (mode === 'offline') {
return new Response('', {
status: 504,
statusText: 'Offline Mode (Strict Cache Only)',
});
}
try {
return await fetchWithTimeout(request, undefined, TILE_FETCH_TIMEOUT_MS);
} catch {
return new Response('', {
status: 504,
statusText: 'Tile Network Timeout',
});
}
}

const passiveCache = await openCacheSafe(PASSIVE_TILE_CACHE_NAME);

// 1. Offline-modus (Strict Cache-Only): Strengt kun fra lokalt mellomlager
if (mode === 'offline') {
const cachedResponse = await matchTileCaches(fieldCache, passiveCache, request.url);
if (cachedResponse) {
return cachedResponse;
}
return new Response('', {
status: 504,
statusText: 'Offline Mode (Strict Cache Only)',
});
}

// 2. Hybrid-modus (Cache-First): Sjekk feltområde og passiv cache først, nettverk som fallback
if (mode === 'hybrid') {
const cachedResponse = await matchTileCaches(fieldCache, passiveCache, request.url);
if (cachedResponse) {
return cachedResponse;
}
try {
const netResponse = await fetchWithTimeout(request, undefined, TILE_FETCH_TIMEOUT_MS);
if (netResponse && (netResponse.ok || netResponse.type === 'opaque')) {
await storeInPassiveTileCache(passiveCache, request.url, netResponse);
}
return netResponse;
} catch {
return new Response('', {
status: 504,
statusText: 'Tile Network Timeout',
});
}
}

// 3. Online-modus (Network-First): Hent ferskaste flis frå nettverket først,
// og lagre passivt i eigen avgrensa cache (maks 400 fliser) — men ikkje dupliser
// fliser som allereie ligg i nedlasta feltområde (kryss-kartverket-tiles-v1).
try {
const netResponse = await fetchWithTimeout(request, undefined, TILE_FETCH_TIMEOUT_MS);
if (netResponse && (netResponse.ok || netResponse.type === 'opaque')) {
let alreadyInFieldCache = false;
if (fieldCache && typeof fieldCache.match === 'function') {
try {
alreadyInFieldCache = Boolean(await fieldCache.match(request.url));
} catch {
alreadyInFieldCache = false;
}
}
if (!alreadyInFieldCache) {
await storeInPassiveTileCache(passiveCache, request.url, netResponse);
}
}
return netResponse;
} catch (err) {
const cachedResponse = await matchTileCaches(fieldCache, passiveCache, request.url);
if (cachedResponse) {
return cachedResponse;
}
throw err;
}
}

/**
 * Fjern `redirected`-flagget frå eit svar før det blir levert til ei navigasjon
 * (ellers avviser Chromium svaret med ERR_FAILED fordi `redirect` er 'manual').
 * @param {Response} response
 * @returns {Promise<Response>}
 */
async function cleanRedirectedResponse(response) {
if (!response || !response.redirected) return response;
try {
const body = await response.clone().arrayBuffer();
const headers = new Headers(response.headers);
headers.delete('content-encoding');
headers.delete('content-length');
return new Response(body, {
status: response.status,
statusText: response.statusText,
headers,
});
} catch {
return response;
}
}

/**
 * Slå opp en app-shell-forespørsel i mellomlageret (med fallback til forsiden ved navigasjon).
 * `ignoreVary: true` sikrar treff sjølv om serveren sender `Vary: Accept-Encoding` og
 * nettlesaren har anna `Accept-Encoding` ved navigasjon enn ved installasjon.
 * @returns {Promise<Response|null>}
 */
async function matchAppShell(cache, request) {
if (!cache) return null;
try {
const url = new URL(request.url);
const matchOpts = { ignoreSearch: true, ignoreVary: true };
const cached =
(await cache.match(request, { ignoreVary: true })) ||
(await cache.match(request, matchOpts)) ||
(await cache.match(url.pathname, matchOpts)) ||
(await cache.match(request.url, matchOpts));
if (cached) {
return request.mode === 'navigate' ? await cleanRedirectedResponse(cached) : cached;
}
if (request.mode === 'navigate') {
const fallback =
(await cache.match('/', matchOpts)) ||
(await cache.match('/index.html', matchOpts)) ||
null;
return fallback ? await cleanRedirectedResponse(fallback) : null;
}
} catch {
// Ignorer oppslagsfeil
}
return null;
}

async function openCacheSafe(name) {
try {
return await caches.open(name);
} catch {
return null;
}
}

async function handleAppShellFetch(request) {
const cache = await openCacheSafe(CACHE_NAME);
const isReloadRequest = request && request.cache === 'reload';

// Bruk bare eksakt cachetreff for versjonerte appfiler i produksjon. En ny ?v= skal
// hentes fra nettet selv om en eldre eller uversjonert kopi ligger i cachen.
// På dev/preview-verter (localhost / AI Studio) endres JS uten versjonsbump, så der
// må filene alltid revalideres mot serveren når appen er online.
// i18n-filer (/js/i18n.js og /js/i18n/*.js) blir alltid revaliderte når appen er
// online/hybrid, så nye tekstnøklar etter oppdatering ikkje gir engelske nøkkelnamn.
const url = new URL(request.url);
const isI18nAsset = isI18nPath(url.pathname);
const isDevHost =
  url.hostname === 'localhost' ||
  url.hostname === '127.0.0.1' ||
  url.hostname.startsWith('ais-dev-') ||
  url.hostname.startsWith('ais-pre-');
if (!isReloadRequest && cache && !isDevHost && !isI18nAsset && request.mode !== 'navigate' && /^\?v=v?\d+\.\d+\.\d+$/.test(url.search) &&
    (/^\/js\/.+\.js$/.test(url.pathname) || url.pathname === '/style.css' || /^\/css\/.+\.css$/.test(url.pathname))) {
const cached = await cache.match(request, { ignoreVary: true }).catch(() => null);
if (cached) return cached;
}

// Offline-modus (Strict Cache-Only): ALDRI nettverk — heller ikke for å revalidere
// appfilene. Før gikk hver side-, JS-, CSS- og JSON-forespørsel til nettverket
// (cache: 'no-cache') selv i offline-modus, og brukte dermed mobildata.
const mode = await resolveSwNetworkMode(await openCacheSafe(MAP_TILE_CACHE_NAME));
if (mode === 'offline') {
const cached = await matchAppShell(cache, request);
if (cached) return cached;
// Fallback dersom cachen er tom/mangler ressursen: prøv nettverket for å unngå
// at appen låses permanent i en 504-feiltilstand.
try {
const netResponse = await fetch(request);
if (cache && netResponse && netResponse.ok) {
cache.put(request, typeof netResponse.clone === 'function' ? netResponse.clone() : netResponse).catch(() => {});
}
return netResponse;
} catch {
return new Response('', { status: 504, statusText: 'Offline Mode (Strict Cache Only)' });
}
}

// Stale-While-Revalidate for store, sjeldan endra /data/*-filer i hybrid-modus:
// lever cacha artsliste straks og forny ho i bakgrunnen utan å blokkera brukaren.
if (!isReloadRequest && mode === 'hybrid' && cache && url.pathname.startsWith('/data/')) {
const cachedData = await cache.match(request, { ignoreVary: true }).catch(() => null);
if (cachedData) {
const refreshPromise = fetchWithTimeout(
request,
{ cache: 'no-cache' },
APP_SHELL_FETCH_TIMEOUT_MS,
)
.then((netResponse) => {
if (!forceClearing && netResponse && netResponse.ok) {
return cache.put(
request,
typeof netResponse.clone === 'function' ? netResponse.clone() : netResponse,
);
}
return undefined;
})
.catch(() => {});
if (typeof refreshPromise.catch === 'function') {
refreshPromise.catch(() => {});
}
return cachedData;
}
}

const hasFreshParam = url.searchParams.has('_fresh');
const isNavigationRequest = request.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('.html');
const fetchTimeoutMs = mode === 'hybrid'
  ? (hasFreshParam ? APP_SHELL_FETCH_TIMEOUT_MS : isNavigationRequest ? HYBRID_NAVIGATION_TIMEOUT_MS : HYBRID_APP_SHELL_TIMEOUT_MS)
  : APP_SHELL_FETCH_TIMEOUT_MS;
const fetchCacheMode = (isReloadRequest || hasFreshParam) ? 'reload' : 'no-cache';
try {
const netResponse = await fetchWithTimeout(
request,
{ cache: fetchCacheMode },
fetchTimeoutMs,
);
const safeResponse = request.mode === 'navigate' && netResponse && netResponse.redirected
? await cleanRedirectedResponse(netResponse)
: netResponse;
if (cache && !isReloadRequest && !forceClearing && safeResponse && safeResponse.ok) {
try {
await cache.put(
request,
typeof safeResponse.clone === 'function' ? safeResponse.clone() : safeResponse,
);
if (hasFreshParam && isNavigationRequest) {
await cache.put(
url.pathname,
typeof safeResponse.clone === 'function' ? safeResponse.clone() : safeResponse,
);
if (url.pathname === '/') {
await cache.put(
'/index.html',
typeof safeResponse.clone === 'function' ? safeResponse.clone() : safeResponse,
);
}
}
if (isI18nAsset && url.search) {
await cache.put(
url.pathname,
typeof safeResponse.clone === 'function' ? safeResponse.clone() : safeResponse,
);
}
} catch {
// Ignorer lagringsfeil
}
}
return safeResponse;
} catch (err) {
const cached = await matchAppShell(cache, request);
if (cached) return cached;
throw err;
}
}

/**
 * Appens egne /api/-kall (alle metoder). I offline-modus går de aldri til nettverket;
 * i øvrige moduler sendes de uendret videre.
 */
async function handleApiFetch(request) {
const allowBypass = request.method === 'POST'
  && ['/api/ao-login', '/api/ao-import-stream', '/api/ao3-import'].includes(new URL(request.url).pathname)
  && request.headers.get('x-allow-offline-network') === '1';
if (allowBypass) {
return fetch(request);
}

const mode = await resolveSwNetworkMode(await openCacheSafe(MAP_TILE_CACHE_NAME));
if (mode === 'offline') {
return new Response(JSON.stringify({ error: 'Offline-modus: ingen nettverkskall' }), {
status: 503,
statusText: 'Offline Mode',
headers: { 'Content-Type': 'application/json' },
});
}
return fetch(request);
}

function isApiRequest(request) {
try {
const url = new URL(request.url);
return url.origin === self.location.origin && url.pathname.startsWith('/api/');
} catch {
return false;
}
}

/**
 * Eksterne ressurser som ikke er kartfliser (Leaflet fra unpkg, markørikoner m.m.).
 * Offline-modus: kun fra mellomlager. Ellers: nettverk, og en kopi lagres så de
 * finnes lokalt neste gang appen brukes offline.
 */
function isExternalAssetRequest(request) {
try {
const url = new URL(request.url);
if (url.origin === self.location.origin) return false;
return ['script', 'style', 'image', 'font'].includes(request.destination);
} catch {
return false;
}
}

async function handleExternalAssetFetch(request) {
const cache = await openCacheSafe(CACHE_NAME);
const mode = await resolveSwNetworkMode(await openCacheSafe(MAP_TILE_CACHE_NAME));
if (mode === 'offline') {
try {
const cached =
cache &&
((await cache.match(request, { ignoreVary: true })) ||
(await cache.match(request, { ignoreSearch: true, ignoreVary: true })) ||
(await cache.match(request.url, { ignoreVary: true })));
if (cached) return cached;
} catch {
// Ignorer oppslagsfeil
}
// Fallback dersom ressursen mangler i cachen: prøv nettverket for å unngå
// at appen og kartet låses i en 504-feiltilstand (f.eks. ved nylig oppdatert eller tømt cache).
try {
const netResponse = await fetch(request);
if (cache && netResponse && (netResponse.ok || netResponse.type === 'opaque')) {
try {
await cache.put(request.url, netResponse.clone());
} catch {
// Ignorer kvote-/lagringsfeil
}
}
return netResponse;
} catch {
return new Response('', { status: 504, statusText: 'Offline Mode (Strict Cache Only)' });
}
}
try {
const netResponse = await fetchWithTimeout(request, undefined, EXTERNAL_ASSET_FETCH_TIMEOUT_MS);
if (cache && netResponse && (netResponse.ok || netResponse.type === 'opaque')) {
try {
await cache.put(request.url, netResponse.clone());
} catch {
// Ignorer kvote-/lagringsfeil
}
}
return netResponse;
} catch (err) {
try {
const cached =
cache &&
((await cache.match(request, { ignoreVary: true })) ||
(await cache.match(request, { ignoreSearch: true, ignoreVary: true })) ||
(await cache.match(request.url, { ignoreVary: true })));
if (cached) return cached;
} catch {
// Ignorer
}
throw err;
}
}

/**
 * Transformers.js- og ONNX Runtime-filer (.js/.mjs/.wasm) fra jsDelivr.
 * Lagres i egen cache (WHISPER_RUNTIME_CACHE_NAME) med Cache-First slik at
 * offline NB-Whisper-workeren starter uten nettverkskall i felt.
 */
function isWhisperRuntimeRequest(request) {
try {
const url = new URL(request.url);
if (url.hostname !== 'cdn.jsdelivr.net') return false;
return (
url.pathname.includes('@huggingface/transformers') ||
url.pathname.includes('onnxruntime-web')
);
} catch {
return false;
}
}

async function handleWhisperRuntimeFetch(request) {
const cache = await openCacheSafe(WHISPER_RUNTIME_CACHE_NAME);
if (cache) {
try {
const cached = (await cache.match(request)) || (await cache.match(request.url));
if (cached) return cached;
} catch {
// Ignorer oppslagsfeil
}
}
const mode = await resolveSwNetworkMode(await openCacheSafe(MAP_TILE_CACHE_NAME));
if (mode === 'offline') {
return new Response('', { status: 504, statusText: 'Offline Mode (Whisper Runtime Not Cached)' });
}
const netResponse = await fetch(request);
if (cache && netResponse && (netResponse.ok || netResponse.type === 'opaque')) {
try {
await cache.put(
request.url,
typeof netResponse.clone === 'function' ? netResponse.clone() : netResponse,
);
} catch {
// Ignorer kvote-/lagringsfeil
}
}
return netResponse;
}

self.addEventListener('fetch', (event) => {
const { request } = event;

// /api/-kall (også POST) må sjekkes FØR GET-filteret, ellers slipper de forbi
// offline-sperren.
if (isApiRequest(request)) {
event.respondWith(handleApiFetch(request));
return;
}

if (request.method !== 'GET') return;

if (isMapTileRequest(request.url)) {
event.respondWith(handleMapTileFetch(request));
return;
}

if (isWhisperRuntimeRequest(request)) {
event.respondWith(handleWhisperRuntimeFetch(request));
return;
}

if (isAppShellRequest(request)) {
event.respondWith(handleAppShellFetch(request));
return;
}

if (isExternalAssetRequest(request)) {
event.respondWith(handleExternalAssetFetch(request));
}
});
