/**
 * API-modul for kommunikasjon med backend
 */

import { haversine } from './utils.js';
import { kontoKontekst, sammeKontoKontekst } from './arbeidsliste-sesjon.js';
import { pruneDeletedPrivateOfflineLocations } from './offline-db.js';

// localStorage-basert cache for artssøk med 1 års TTL
const SPECIES_CACHE_PREFIX = 'species_';
const SPECIES_CACHE_TTL = 365 * 24 * 60 * 60 * 1000; // 1 år
const SPECIES_CACHE_SCHEMA_KEY = 'kryss_species_cache_v2';

// Cache for private lokasjoner
const PRIVATE_SITES_KEY = 'ao_private_sites';
// AO3-rådata (polygon, nøyaktighet) for brukerens egne lokaliteter, per konto. Egen nøkkel fordi
// PRIVATE_SITES_KEY fylles fra AOs brukerliste, som mangler polygon. Bare på denne enheten:
// den felles lokale basen på serveren deles av alle brukere og skal aldri ha andres private.
const EGNE_RAW_KEY = 'ao_egne_raw_v1';
const PRIVATE_SITES_TTL = 24 * 60 * 60 * 1000; // 24 timer
// En TOM cache får mye kortere levetid enn en full. To grunner:
//
// 1. Den kan være resultatet av et degradert svar lagret av en eldre versjon
//    (før `needsLogin`), og da er brukeren låst ut av sine egne lokaliteter i
//    et helt døgn — også etter at hun har logget inn på nytt.
// 2. «Null private lokaliteter» endrer seg i det brukeren oppretter sin første.
//
// 10 minutter er valgt for å slippe å gjeninnføre feilen fra v1.53.19: en
// bruker som FAKTISK har null private lokaliteter skal ikke få et nytt
// nettverkskall ved hver panorering på kartet. Ett kall per tiende minutt er
// en helt annen sak enn ett per panorering.
const PRIVATE_SITES_EMPTY_TTL = 10 * 60 * 1000; // 10 minutter
let privatOppslag = null;
let mislykketPrivatOppslag = null;

// Cache for offentlige/bbox-lokaliteter hentet ved panorering på kartet
// (map.js). Helt offentlige AO-lokaliteter opprettes svært sjelden (appen har
// eksistert i 15 år) — 7 dagers TTL dekker Espens bruksmønster («95 % av
// tiden på Bømlo») uten reell fare for at nye lokaliteter forblir usynlige
// lenge. Brukerens EGNE nyopprettede lokasjoner er upåvirket av denne cachen:
// de legges rett inn i PRIVATE_SITES_KEY over ved opprettelse (se
// createAoSite under) og slås sammen med bbox-resultatet ved hver visning,
// uansett hvor gammelt selve bbox-cache-treffet er.
const BBOX_CACHE_KEY = 'ao_bbox_cache_v1';
const BBOX_CACHE_TTL = 7 * 24 * 60 * 60 * 1000; // 7 dager
// Holdt lavt med vilje: hver AO-respons kan inneholde opptil 1000 sites
// (maxSites, se src/api_handlers.py) med fullt `raw`-objekt hver (polygoner
// m.m.) — i en tett by kan én eneste slik respons bli flere hundre KB. Et
// par favorittsteder (Espens Bømlo-bruk) er det reelle målet, ikke en
// generell flate-cache over hele landet, så 5 gir god nok dekning uten å
// presse localStorage-kvoten (typisk 5–10 MB per origin, delt med resten
// av appens egne cacher) i verstefall-scenarioet.
const BBOX_CACHE_MAX_ENTRIES = 5;
// Et cachet treff gjenbrukes kun for et senter innenfor denne avstanden fra
// det som faktisk ble hentet — nok til å dekke normal GPS-unøyaktighet og
// småpanorering, uten å late som et helt annet sted er «det samme».
const BBOX_CACHE_MATCH_DISTANCE_M = 300;

export function ryddGammeltPassord() {
  try {
    localStorage.removeItem('ao_password');
  } catch {
    // localStorage utilgjengelig
  }
}

ryddGammeltPassord();

/**
 * Tøm gammal artssøk-cache éin gong slik at eventuelle forureina treff
 * (t.d. plantar og ikkje-norske artar frå ufiltrert Artskart2-oppslag i
 * v0.5.0–v0.7.1) ikkje heng att i 1-års-cachen på eininga til brukaren.
 */
export function ryddUtdatertArtscache() {
  try {
    if (localStorage.getItem(SPECIES_CACHE_SCHEMA_KEY) === '1') return;
    if (typeof localStorage.length === 'number' && typeof localStorage.key === 'function') {
      const tilSletting = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(SPECIES_CACHE_PREFIX)) {
          tilSletting.push(key);
        }
      }
      for (const key of tilSletting) {
        localStorage.removeItem(key);
      }
    }
    localStorage.setItem(SPECIES_CACHE_SCHEMA_KEY, '1');
  } catch {
    // localStorage utilgjengeleg
  }
}

ryddUtdatertArtscache();

function _kodeAo3CookiesHeader(cookies) {
  if (!cookies || typeof cookies !== 'object') return '';
  try {
    const json = JSON.stringify(cookies);
    if (typeof TextEncoder === 'function') {
      const bytes = new TextEncoder().encode(json);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin);
    }
    return btoa(unescape(encodeURIComponent(json)));
  } catch {
    return '';
  }
}

export function aoAuthHeaders(tokens = null) {
  let t = tokens;
  if (!t) {
    try {
      t = JSON.parse(localStorage.getItem('ao_tokens') || '{}');
    } catch {
      t = {};
    }
  }
  const headers = {};
  if (t && t.loginToken) headers['X-AO-Login-Token'] = t.loginToken;
  if (t && t.authCookie) headers['X-AO-Auth-Cookie'] = t.authCookie;
  const uid = t && (t.userId || t.ao3UserId);
  if (uid) headers['X-AO-User-Id'] = String(uid);
  const ao3Hdr = _kodeAo3CookiesHeader(t && t.ao3Cookies);
  if (ao3Hdr) headers['X-AO3-Cookies'] = ao3Hdr;
  try {
    const savedUsername = localStorage.getItem('ao_username');
    if (savedUsername) headers['X-AO-Username'] = savedUsername;
  } catch {
    // localStorage utilgjengelig
  }
  return headers;
}

export function aoAuthBody(tokens = null) {
  let t = tokens;
  if (!t) {
    try {
      t = JSON.parse(localStorage.getItem('ao_tokens') || '{}');
    } catch {
      t = {};
    }
  }
  const body = {};
  if (t && t.loginToken) body.loginToken = t.loginToken;
  if (t && t.authCookie) body.authCookie = t.authCookie;
  if (t && t.ao3Cookies && typeof t.ao3Cookies === 'object') body.ao3Cookies = t.ao3Cookies;
  if (t && t.ao3UserId) body.ao3UserId = t.ao3UserId;
  return body;
}

/**
 * Sjekk om brukeren er innlogget på Artsobservasjoner (har gyldige AO2- eller AO3-tokens).
 * @returns {boolean}
 */
export function hasActiveAoLogin() {
  try {
    const tokens = JSON.parse(localStorage.getItem('ao_tokens') || '{}');
    return Boolean(
      tokens && (
        (tokens.loginToken && tokens.authCookie)
        || (tokens.ao3Cookies && tokens.ao3UserId)
      )
    );
  } catch {
    return false;
  }
}

/**
 * Hent cachet liste over brukerens private lokasjoner
 * @returns {Array} - Liste med {id, name, lat, lon, acc}, eller tom liste
 */
export function getCachedPrivateSites() {
  try {
    if (!hasActiveAoLogin()) return [];
    const item = localStorage.getItem(PRIVATE_SITES_KEY);
    if (!item) return [];
    const { ts, sites, konto } = JSON.parse(item);
    if (konto && !sammeKontoKontekst(konto)) return [];
    if (Date.now() - ts > PRIVATE_SITES_TTL) return [];
    if (!Array.isArray(sites)) return [];
    const raw = hentEgneRaw();
    return sites.map(s => (s && !s.raw && raw[s.id] ? { ...s, raw: raw[s.id] } : s));
  } catch {
    return [];
  }
}

function hentEgneRaw() {
  try {
    const { konto, raw } = JSON.parse(localStorage.getItem(EGNE_RAW_KEY) || '{}');
    return konto && sammeKontoKontekst(konto) && raw ? raw : {};
  } catch {
    return {};
  }
}

function lagreEgneRaw(sites) {
  try {
    const raw = hentEgneRaw();
    sites.forEach(s => { if (s && s.id != null && s.raw) raw[s.id] = s.raw; });
    localStorage.setItem(EGNE_RAW_KEY, JSON.stringify({ konto: kontoKontekst(), raw }));
  } catch {
    // Full eller utilgjengelig localStorage: polygonet kommer da fra AO neste gang i stedet
  }
}

/**
 * Sjekk om private lokasjoner er hentet og fortsatt friske — UAVHENGIG av om
 * resultatet var tomt. `getCachedPrivateSites().length === 0` klarer ikke å
 * skille «aldri hentet ennå» fra «hentet, brukeren har faktisk null private
 * lokasjoner» — for en bruker uten egne private lokasjoner var den andre
 * tilstanden PERMANENT, og ga et ekte, ekstra nettverkskall til
 * `/api/ao-private-sites` ved HVER eneste kall til ensureAoTokens() (altså
 * hver panorering på kartet), for alltid. Brukt i stedet for lengde-sjekken
 * der ensureAoTokens() avgjør om fetchAndCachePrivateSites() trengs.
 * @returns {boolean}
 */
export function hasFreshPrivateSitesCache() {
  try {
    const item = localStorage.getItem(PRIVATE_SITES_KEY);
    if (!item) return false;
    const { ts, sites, konto, ufullstendig } = JSON.parse(item);
    if (konto && !sammeKontoKontekst(konto)) return false;
    if (ufullstendig) return false;
    const tomCache = !Array.isArray(sites) || sites.length === 0;
    const levetid = tomCache ? PRIVATE_SITES_EMPTY_TTL : PRIVATE_SITES_TTL;
    return Date.now() - ts <= levetid;
  } catch {
    return false;
  }
}

/**
 * Hent og cache alle brukerens private lokasjoner fra AO
 * Kjøres i bakgrunnen etter innlogging
 */
export function lagrePrivateAoLokaliteter(sites, via, { ufullstendig = false } = {}) {
  if (via === 'ao3') sites = sites.map(site => ({ ...site, fraAo3: true }));
  const innslag = { ts: Date.now(), sites, konto: kontoKontekst() };
  // En ufullstendig liste (se createAoSite) skal brukes, men aldri regnes som fersk,
  // ellers hentes resten av lokalitetene ikke før om et døgn.
  if (ufullstendig) innslag.ufullstendig = true;
  localStorage.setItem(PRIVATE_SITES_KEY, JSON.stringify(innslag));
}

/**
 * Fjern éin sletta privat lokalitet frå lokal cache slik at liste og kart
 * blir oppdaterte med ein gong.
 * @param {string|number} siteId
 * @returns {boolean} true viss lokaliteten låg i cachen og vart fjerna
 */
export function removeCachedPrivateSite(siteId) {
  if (siteId == null) return false;
  try {
    const raw = localStorage.getItem(PRIVATE_SITES_KEY);
    if (!raw) return false;
    const innslag = JSON.parse(raw);
    if (!innslag || !Array.isArray(innslag.sites)) return false;
    const target = String(siteId);
    const nextSites = innslag.sites.filter((s) => !s || String(s.id) !== target);
    if (nextSites.length === innslag.sites.length) return false;
    innslag.sites = nextSites;
    localStorage.setItem(PRIVATE_SITES_KEY, JSON.stringify(innslag));
    return true;
  } catch {
    return false;
  }
}

/**
 * Oppdater lagrede AO-tokens med det serveren eventuelt sendte tilbake etter en
 * stille sesjonsfornyelse — BÅDE en ny `.ASPXAUTHNO` og et eventuelt nytt, rotert
 * `logintoken`. AO gir et logintoken nøyaktig ÉN vellykket stille revival (se
 * docs/ao-token-autentisering.md korreksjon 6); uten å lagre det roterte tokenet
 * her ville enheten brukt opp sin ene sjanse og falt tilbake til passord for
 * alltid i stedet for å kunne fornyes via token igjen neste gang.
 * @param {{refreshedAuthCookie?: string, refreshedLoginToken?: string}} data
 * @returns {object|null} de oppdaterte tokens, eller null hvis ingenting å oppdatere
 */
export function oppdaterAoTokensFraRespons(data) {
  if (!data || (!data.refreshedAuthCookie && !data.refreshedLoginToken && !data.refreshedAo3Cookies)) return null;
  try {
    const tokens = JSON.parse(localStorage.getItem('ao_tokens') || '{}');
    if (data.refreshedAuthCookie) tokens.authCookie = data.refreshedAuthCookie;
    if (data.refreshedLoginToken) tokens.loginToken = data.refreshedLoginToken;
    if (data.refreshedAo3Cookies && typeof data.refreshedAo3Cookies === 'object') {
      tokens.ao3Cookies = { ...(tokens.ao3Cookies || {}), ...data.refreshedAo3Cookies };
    }
    localStorage.setItem('ao_tokens', JSON.stringify(tokens));
    return tokens;
  } catch (e) {
    console.warn('[AO] Kunne ikke lagre fornyede AO-tokens:', e);
    return null;
  }
}

async function hentPrivateLokaliteter(tokens) {
  try {
    const hasAo2 = Boolean(tokens.authCookie);
    const hasAo3 = Boolean(tokens.ao3Cookies && tokens.ao3UserId);
    if (!hasAo2 && !hasAo3) return;
    const headers = aoAuthHeaders(tokens);
    const resp = await fetch('/api/ao-private-sites', { headers });
    if (resp.ok) return await resp.json();
  } catch {
    // AO3 kan fortsatt ha en fungerende innlogging.
  }
}

let _sistSynketKonto = null;

function _ryddEgneRaw(gyldigeIder) {
  try {
    const raw = hentEgneRaw();
    let endra = false;
    for (const idKey of Object.keys(raw)) {
      const num = Number(idKey);
      if (num > 0 && !gyldigeIder.has(String(idKey))) {
        delete raw[idKey];
        endra = true;
      }
    }
    if (endra) {
      localStorage.setItem(EGNE_RAW_KEY, JSON.stringify({ konto: kontoKontekst(), raw }));
    }
  } catch {
    // Ignorer utilgjengelig localStorage
  }
}

function _sendPrivatOppdatert(sites, via, deletedIds = []) {
  try {
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('ao:private-sites-updated', { detail: { sites, via, deletedIds } }));
    }
  } catch {
    // Ignorer i testmiljø utan window/CustomEvent
  }
}

export async function fetchAndCachePrivateSites() {
  if (!hasActiveAoLogin()) return false;
  if (privatOppslag && sammeKontoKontekst(privatOppslag.konto)) return privatOppslag.svar;
  const konto = kontoKontekst();
  const sammeKonto = () => sammeKontoKontekst(konto);
  const oppslag = { konto };
  privatOppslag = oppslag;
  oppslag.svar = (async () => {
    try {
      const tokens = JSON.parse(localStorage.getItem('ao_tokens') || '{}');
      if (!sammeKonto()) return false;
      const data = await hentPrivateLokaliteter(tokens);
      if (!sammeKonto()) return false;
      const gjeldande = JSON.parse(localStorage.getItem('ao_tokens') || '{}');
      if (data && (data.refreshedAuthCookie || data.refreshedLoginToken || data.refreshedAo3Cookies)) {
        const sameAo2 = tokens.authCookie && tokens.authCookie === gjeldande.authCookie;
        const sameAo3 = tokens.ao3UserId && tokens.ao3UserId === gjeldande.ao3UserId;
        if (sameAo2 || sameAo3) {
          oppdaterAoTokensFraRespons(data);
        }
      }
      if (!sammeKonto() || !Array.isArray(data?.sites) || data.needsLogin || data.degradert) return false;
      // Behald usende lokale lokalitetar (id < 0 med newSiteInfo), men fjern alle
      // synkroniserte (id > 0) som ikkje lenger finst i svaret frå AO.
      const forrige = getCachedPrivateSites();
      const serverIder = new Set(data.sites.map((s) => String(s.id)));
      const deletedIds = forrige
        .filter((s) => s && Number(s.id) > 0 && !serverIder.has(String(s.id)))
        .map((s) => String(s.id));
      const usende = forrige.filter(
        (s) => s && Number(s.id) < 0 && s.newSiteInfo && !serverIder.has(String(s.id)),
      );
      const sammenslaatt = [...usende, ...data.sites];
      _ryddEgneRaw(serverIder);
      lagrePrivateAoLokaliteter(sammenslaatt, data.via);
      pruneDeletedPrivateOfflineLocations(serverIder).catch(() => {});
      _sistSynketKonto = konto;
      _sendPrivatOppdatert(sammenslaatt, data.via, deletedIds);
      return true;
    } catch {
      return false;
    }
  })();
  try {
    const ok = await oppslag.svar;
    if (sammeKonto()) mislykketPrivatOppslag = ok ? null : { konto, til: Date.now() + 5 * 60_000 };
    return ok;
  } finally {
    if (privatOppslag === oppslag) privatOppslag = null;
  }
}

export async function ensureAoPrivateSites() {
  if (!hasActiveAoLogin()) return false;
  if (hasFreshPrivateSitesCache()) {
    // Synkroniser éin gong per sideøkt i bakgrunnen slik at slettingar og nye
    // lokalitetar frå AO (eller andre einingar) slår gjennom utan 24t venting.
    if (!_sistSynketKonto || !sammeKontoKontekst(_sistSynketKonto)) {
      _sistSynketKonto = kontoKontekst();
      fetchAndCachePrivateSites().catch(() => {});
    }
    return true;
  }
  if (mislykketPrivatOppslag && Date.now() < mislykketPrivatOppslag.til
      && sammeKontoKontekst(mislykketPrivatOppslag.konto)) {
    return false;
  }
  return fetchAndCachePrivateSites();
}

/**
 * Hent fra localStorage cache
 */
function getCachedSpecies(key) {
  try {
    const item = localStorage.getItem(SPECIES_CACHE_PREFIX + key);
    if (!item) return null;
    const { data, ts } = JSON.parse(item);
    if (Date.now() - ts > SPECIES_CACHE_TTL) {
      localStorage.removeItem(SPECIES_CACHE_PREFIX + key);
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

/**
 * Lagre i localStorage cache
 */
function setCachedSpecies(key, data) {
  try {
    localStorage.setItem(SPECIES_CACHE_PREFIX + key, JSON.stringify({ data, ts: Date.now() }));
  } catch {
    // localStorage full eller utilgjengelig - ignorer
  }
}

/**
 * Søk etter arter i Artsobservasjoner
 * @param {string} term - Søkestreng
 * @param {boolean} includeSubtaxa - Om undertaxa skal inkluderes
 * @returns {Promise<Array>} - Liste med arter
 */
export async function searchSpecies(term, includeSubtaxa = false, speciesGroup = '8') {
  const q = term.trim();

  if (q.length < 2) {
    return [];
  }

  const rawGroup = String(speciesGroup || '8').trim();
  const gruppe = /^\d+$/.test(rawGroup) ? rawGroup : '8';

  // Cache-nøkkel: behold eksisterende format for fugl ('8'), prefiks for andre grupper
  const baseKey = `${q.toLowerCase()}::${includeSubtaxa ? 'sub' : 'nosub'}`;
  const cacheKey = gruppe === '8' ? baseKey : `${gruppe}::${baseKey}`;

  // Sjekk cache
  const cached = getCachedSpecies(cacheKey);
  if (cached) {
    return cached;
  }

  let url = `/api/species?search=${encodeURIComponent(q)}`;
  url += `&dontIncludeSubSpecies=${includeSubtaxa ? 'false' : 'true'}`;
  if (gruppe !== '8') {
    url += `&speciesGroup=${encodeURIComponent(gruppe)}`;
  }

  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`);
  }

  const data = await resp.json();
  const result = Array.isArray(data) ? data : [];

  // Lagre i cache
  setCachedSpecies(cacheKey, result);

  return result;
}

/**
 * Auto-relogin med lagrede credentials
 * @returns {Promise<boolean>} - true hvis relogin var vellykket
 */
async function tryAutoRelogin() {
  // Kalles kun når backend har et token fra før og eksplisitt avviser det
  // (authRequired) — altså en reell token-utløpsrelogin, ikke "aldri logget inn".
  if (!await loggInnMedLagretLegitimasjon('token-avvist')) return false;
  await fetchAndCachePrivateSites();
  return true;
}

/**
 * Når kartet svarer fra den lokale basen (data.lokal), mangler brukerens egne private
 * lokaliteter polygon. Hent dem fra AO i bakgrunnen og meld fra med en hendelse som
 * map.js fletter inn. Blokkerer aldri det raske svaret.
 */
function hentEgneIBakgrunnen(url, headers, konto, signal) {
  fetch(`${url}&kilde=egne`, signal ? { headers, signal } : { headers })
    .then(r => (r.ok ? r.json() : null))
    .then(d => {
      if (!d || !Array.isArray(d.sites) || !d.sites.length || !sammeKontoKontekst(konto)) return;
      lagreEgneRaw(d.sites); // neste gang kommer polygonet med en gang, fra getCachedPrivateSites()
      window.dispatchEvent(new CustomEvent('ao_egne_lokaliteter', { detail: { sites: d.sites } }));
    })
    .catch(() => {});
}

let aktivLokalitetStream = null;
let aktivLokalitetStreamKey = '';
let aktivLokalitetRevision = null;
let sisteLokalitetStreamBounds = null;
let lokalitetStreamListenersBound = false;

function erOfflineModusAktiv() {
  try {
    if (localStorage.getItem('offline_mode_v1') === '1') return true;
    const mode = (localStorage.getItem('network_mode_v1') || '').trim().toLowerCase();
    return mode === 'offline';
  } catch {
    return false;
  }
}

export function lukkLokalitetsStream() {
  if (aktivLokalitetStream) {
    try {
      aktivLokalitetStream.close();
    } catch {
      // Ignorer lukkefeil
    }
  }
  aktivLokalitetStream = null;
  aktivLokalitetStreamKey = '';
}

function bindLokalitetsStreamLivssyklus() {
  if (lokalitetStreamListenersBound || typeof window === 'undefined') return;
  lokalitetStreamListenersBound = true;
  window.addEventListener('pagehide', lukkLokalitetsStream);
  const handterModusEndring = () => {
    if (erOfflineModusAktiv()) {
      lukkLokalitetsStream();
    } else if (sisteLokalitetStreamBounds) {
      abonnerPaLokalitetsOppdateringar(sisteLokalitetStreamBounds, aktivLokalitetRevision);
    }
  };
  window.addEventListener('offline_mode_changed', handterModusEndring);
  window.addEventListener('network_mode_changed', handterModusEndring);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        lukkLokalitetsStream();
      } else if (sisteLokalitetStreamBounds && !erOfflineModusAktiv()) {
        abonnerPaLokalitetsOppdateringar(sisteLokalitetStreamBounds, aktivLokalitetRevision);
      }
    });
  }
}

/**
 * Abonner på nye/oppdaterte offentlege lokalitetar via SSE (/api/ao-sites-stream).
 * Gjenbrukar open straum for same kartrute og lukkar automatisk i offline/bakgrunnsfane.
 */
export function abonnerPaLokalitetsOppdateringar(bounds, sinceRevision = null) {
  if (!bounds || typeof EventSource !== 'function') return;
  const north = Number(bounds.north);
  const south = Number(bounds.south);
  const east = Number(bounds.east);
  const west = Number(bounds.west);
  if ([north, south, east, west].some((v) => !Number.isFinite(v)) || south > north || west > east) {
    return;
  }

  bindLokalitetsStreamLivssyklus();
  sisteLokalitetStreamBounds = { north, south, east, west };
  if (Number.isInteger(sinceRevision) && sinceRevision >= 0) {
    aktivLokalitetRevision = aktivLokalitetRevision == null
      ? sinceRevision
      : Math.max(aktivLokalitetRevision, sinceRevision);
  }

  if (erOfflineModusAktiv() || (typeof document !== 'undefined' && document.hidden)) {
    lukkLokalitetsStream();
    return;
  }

  const r = (v) => v.toFixed(3);
  const streamKey = `${r(north)}:${r(south)}:${r(east)}:${r(west)}`;
  if (
    aktivLokalitetStream &&
    aktivLokalitetStreamKey === streamKey &&
    aktivLokalitetStream.readyState !== EventSource.CLOSED
  ) {
    return;
  }

  lukkLokalitetsStream();
  const params = new URLSearchParams({
    north: r(north),
    south: r(south),
    east: r(east),
    west: r(west),
  });
  if (aktivLokalitetRevision != null) {
    params.set('since', String(aktivLokalitetRevision));
  }

  let es;
  try {
    es = new EventSource(`/api/ao-sites-stream?${params.toString()}`);
  } catch {
    return;
  }
  aktivLokalitetStream = es;
  aktivLokalitetStreamKey = streamKey;

  es.addEventListener('sites', (event) => {
    try {
      const payload = JSON.parse(event.data || '{}');
      const rev = Number(payload.revision);
      if (Number.isInteger(rev) && rev >= 0) {
        aktivLokalitetRevision = aktivLokalitetRevision == null
          ? rev
          : Math.max(aktivLokalitetRevision, rev);
      }
      const sites = Array.isArray(payload.sites)
        ? payload.sites.filter((s) => s && typeof s === 'object' && typeof s.name === 'string' && s.name.trim() && !s.isPrivate)
        : [];
      if (!sites.length) return;
      window.dispatchEvent(new CustomEvent('ao_oppdaterte_lokaliteter', {
        detail: { sites, revision: Number.isInteger(rev) ? rev : aktivLokalitetRevision },
      }));
    } catch {
      // Ignorer ugyldig SSE-payload
    }
  });
}

/**
 * Hent AO-lokaliteter nær posisjon
 * @param {number} lat - Breddegrad
 * @param {number} lon - Lengdegrad
 * @param {number} sizeMeters - Radius i meter
 * @param {boolean} isRetry - Om dette er et retry etter auto-relogin
 * @returns {Promise<Array>} - Liste med lokaliteter
 */
export async function fetchAoSites(lat, lon, sizeMeters = 1000, isRetry = false, options = {}) {
  const signal = options && options.signal ? options.signal : undefined;
  const konto = kontoKontekst();
  let url = `/api/ao-sites?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&size=${encodeURIComponent(sizeMeters)}`;

  // Hent tokens fra localStorage og send som headers
  const headers = {};
  let hadTokens = false;
  try {
    const savedTokens = JSON.parse(localStorage.getItem('ao_tokens') || '{}');
    if (savedTokens.userId) {
      headers['X-AO-User-Id'] = savedTokens.userId;
    }
    if (savedTokens.loginToken) {
      headers['X-AO-Login-Token'] = savedTokens.loginToken;
      hadTokens = true;
    }
    if (savedTokens.authCookie) {
      headers['X-AO-Auth-Cookie'] = savedTokens.authCookie;
    }
    const savedUsername = localStorage.getItem('ao_username');
    if (savedUsername) headers['X-AO-Username'] = savedUsername;
  } catch (e) {
    // Ignorer feil ved parsing
  }

  const resp = await fetch(url, signal ? { headers, signal } : { headers });
  if (!resp.ok) {
    return [];
  }

  const data = await resp.json();
  if (!data || !sammeKontoKontekst(konto)) return [];
  if (data.lokal && hadTokens) hentEgneIBakgrunnen(url, headers, konto, signal);
  if (data.lokal) {
    const numLat = Number(lat);
    const numLon = Number(lon);
    const radius = Math.max(100, Number(sizeMeters) || 1000);
    if (Number.isFinite(numLat) && Number.isFinite(numLon)) {
      const dLat = radius / 111320;
      const dLon = radius / (111320 * Math.max(0.1, Math.cos((numLat * Math.PI) / 180)));
      abonnerPaLokalitetsOppdateringar(
        { north: numLat + dLat, south: numLat - dLat, east: numLon + dLon, west: numLon - dLon },
        data.revision,
      );
    }
  }

  // Håndter refreshed auth cookie / rotert logintoken hvis mottatt
  if (data.refreshedAuthCookie || data.refreshedLoginToken) {
    const savedTokens = oppdaterAoTokensFraRespons(data);
    if (savedTokens) {
      console.log('[AO] Oppdaterte auth cookie/logintoken fra sliding expiration');
      // Varsla opne komponentar i same fane om oppdaterte AO-tokens
      window.dispatchEvent(new CustomEvent('ao_tokens_updated', {
        detail: { source: 'ao-sites', tokens: savedTokens }
      }));
    }
  }

  // Backend håndterer all auth-refresh (sliding → logintoken → credentials).
  // Frontend prøver kun auto-relogin som siste utvei når backend eksplisitt sier authRequired
  // OG backend ikke allerede refreshet (unngår dobbel-refresh race condition).
  if (!isRetry && data.authRequired && !data.refreshedAuthCookie && hadTokens) {
    console.log('[AO] Backend indikerer ugyldig auth, prøver frontend auto-relogin...');
    const reloginOk = await tryAutoRelogin();
    if (!sammeKontoKontekst(konto) || (signal && signal.aborted)) return [];
    if (reloginOk) {
      return fetchAoSites(lat, lon, sizeMeters, true, options);
    }
    // Nettbrudd eller et uforståelig svar betyr ikke at sesjonen er utløpt.
    // Behold tokenene; bare eksplisitt utlogging eller kontobytte skal fjerne dem.
  }

  if (!data || !Array.isArray(data.sites)) {
    return [];
  }

  return data.sites.filter(s => s && typeof s.name === 'string' && s.name.trim());
}

/**
 * Hent alle AO-lokaliteter (offentlige og private) innenfor en eksplisitt bounding box.
 * Sender både senterpunkt/radius og eksakte north/south/east/west-koordinater til /api/ao-sites.
 *
 * @param {{ north: number, south: number, east: number, west: number }} bounds
 * @param {boolean} [isRetry=false]
 * @returns {Promise<Array>}
 */
export async function fetchAoSitesByBounds(bounds, isRetry = false, options = {}) {
  if (!bounds) return [];
  const signal = options && options.signal ? options.signal : undefined;
  const konto = kontoKontekst();
  const north = Number(bounds.north);
  const south = Number(bounds.south);
  const east = Number(bounds.east);
  const west = Number(bounds.west);
  if ([north, south, east, west].some(v => isNaN(v))) return [];

  const centerLat = (north + south) / 2;
  const centerLon = (east + west) / 2;
  const heightM = haversine(south, centerLon, north, centerLon) || 2500;
  const widthM = haversine(centerLat, west, centerLat, east) || 2500;
  const sizeMeters = Math.ceil(Math.max(widthM, heightM) / 2);

  const params = new URLSearchParams({
    lat: String(centerLat),
    lon: String(centerLon),
    size: String(sizeMeters),
    north: String(north),
    south: String(south),
    east: String(east),
    west: String(west),
  });
  const url = `/api/ao-sites?${params.toString()}`;

  const headers = {};
  let hadTokens = false;
  try {
    const savedTokens = JSON.parse(localStorage.getItem('ao_tokens') || '{}');
    if (savedTokens.userId) headers['X-AO-User-Id'] = savedTokens.userId;
    if (savedTokens.loginToken) {
      headers['X-AO-Login-Token'] = savedTokens.loginToken;
      hadTokens = true;
    }
    if (savedTokens.authCookie) headers['X-AO-Auth-Cookie'] = savedTokens.authCookie;
    const savedUsername = localStorage.getItem('ao_username');
    if (savedUsername) headers['X-AO-Username'] = savedUsername;
  } catch (e) {
    // Ignorer feil ved parsing
  }

  const resp = await fetch(url, signal ? { headers, signal } : { headers });
  if (!resp.ok) return [];

  const data = await resp.json();
  if (!data || !sammeKontoKontekst(konto)) return [];
  if (data.lokal && hadTokens) hentEgneIBakgrunnen(url, headers, konto, signal);
  if (data.lokal) abonnerPaLokalitetsOppdateringar({ north, south, east, west }, data.revision);

  if (data.refreshedAuthCookie || data.refreshedLoginToken) {
    const savedTokens = oppdaterAoTokensFraRespons(data);
    if (savedTokens) {
      window.dispatchEvent(new CustomEvent('ao_tokens_updated', {
        detail: { source: 'ao-sites-bbox', tokens: savedTokens }
      }));
    }
  }

  if (!isRetry && data.authRequired && !data.refreshedAuthCookie && hadTokens) {
    const reloginOk = await tryAutoRelogin();
    if (!sammeKontoKontekst(konto) || (signal && signal.aborted)) return [];
    if (reloginOk) {
      return fetchAoSitesByBounds(bounds, true, options);
    }
    // Et usikkert gjeninnloggingsforsøk skal ikke slette lagret sesjon.
  }

  if (!data || !Array.isArray(data.sites)) return [];
  return data.sites.filter(s => s && typeof s.name === 'string' && s.name.trim());
}

function getBboxCacheEntries() {
  try {
    const raw = JSON.parse(localStorage.getItem(BBOX_CACHE_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch (e) {
    return [];
  }
}

function saveBboxCacheEntries(entries) {
  try {
    localStorage.setItem(BBOX_CACHE_KEY, JSON.stringify(entries));
  } catch (e) {
    // localStorage full/utilgjengelig — cachen er kun en optimalisering,
    // ikke kritisk om den ikke lar seg lagre (samme prinsipp som ellers i
    // denne fila, se setCachedSpecies).
  }
}

/**
 * Som fetchAoSites(), men med en lokal 7-dagers cache for å spare gjentatte
 * kall til samme kartområde over tid (se BBOX_CACHE_TTL over). Cacher den RÅ
 * AO-responsen (kun offentlige/bbox-lokaliteter) — brukerens egne private
 * lokasjoner ligger i en helt separat, alltid fersk cache
 * (getCachedPrivateSites) og slås sammen med resultatet herfra ved hver
 * visning, uavhengig av hvor gammelt selve bbox-treffet er.
 *
 * Et cache-treff krever at et tidligere hentet punkt ligger innenfor
 * BBOX_CACHE_MATCH_DISTANCE_M fra `lat,lon` OG dekket minst `radiusMeters` —
 * en cachet liste hentet med en MINDRE radius enn det som nå trengs
 * inneholder ikke nødvendigvis alt som skal vises, og brukes derfor ikke.
 *
 * Partisjonert på innlogget AO-brukernavn (eller "anonym" hvis ingen): selve
 * AO-svaret markerer `isMine` ut fra HVEM som spør, ikke bare hvor. Uten
 * dette ville en logg-inn/logg-ut eller brukerbytte kunne gjenbruke et
 * cachet svar beregnet for en annen identitet — egne lokasjoner ville da
 * feilaktig vist som andres (eller omvendt) i opptil 7 dager.
 *
 * @param {number} lat
 * @param {number} lon
 * @param {number} radiusMeters
 * @returns {Promise<Array>}
 */
export async function fetchAoSitesCached(lat, lon, radiusMeters, options = {}) {
  const now = Date.now();
  const userKey = localStorage.getItem('ao_username') || '__anon__';
  const entries = getBboxCacheEntries().filter(e => now - e.ts < BBOX_CACHE_TTL);

  const hit = entries.find(e => {
    if (e.userKey !== userKey) return false;
    if (e.radius < radiusMeters) return false;
    const dist = haversine(lat, lon, e.lat, e.lon);
    return dist != null && dist <= BBOX_CACHE_MATCH_DISTANCE_M;
  });
  if (hit) {
    // Svar fra lokal base mangler egne lokaliteters polygon; hent dem også ved cache-treff.
    if (hit.sites.some(s => s && s._source === 'local_db')) {
      fetchAoSites(lat, lon, radiusMeters, false, options).catch(() => {});
    }
    return hit.sites;
  }

  const sites = await fetchAoSites(lat, lon, radiusMeters, false, options);

  // Ikke cache et tomt resultat: backend degraderer alltid ekstern-API-feil
  // til en tom, men HTTP 200-liste (se CLAUDE.md, "External API Error
  // Handling") — en forbigående AO-feil er derfor umulig å skille fra et
  // genuint tomt område her. Å cache den ville låst fast en tilfeldig
  // glipp som "bekreftet tomt" i opptil 7 dager. Et ekte tomt område er
  // uansett billig å spørre på nytt — ingen treff å hente uansett.
  if (sites.length > 0) {
    const updated = [{ lat, lon, radius: radiusMeters, sites, userKey, ts: now }, ...entries];
    saveBboxCacheEntries(updated.slice(0, BBOX_CACHE_MAX_ENTRIES));
  }

  return sites;
}

/**
 * Opprett ny AO-lokasjon
 * @param {string} name - Navn på lokasjon
 * @param {number} lat - Breddegrad
 * @param {number} lon - Lengdegrad
 * @param {number} accuracy - Nøyaktighet i meter
 * @returns {Promise<Object>} - {success, siteId, message}
 */
/**
 * Sikre at ao_tokens er satt — logg inn automatisk hvis de mangler
 * @returns {Promise<boolean>} true hvis tokens er tilgjengelige
 */
/**
 * Logg inn på AO med legitimasjonen som ligger lagret på enheten, og LAGRE
 * tokenene.
 *
 * Skilt ut fra `ensureAoTokens()` fordi den bare logger inn når tokens MANGLER.
 * En utløpt sesjon har fortsatt tokens i localStorage, og da hjalp den ikke —
 * brukeren satt igjen med en side som sa «logg inn», uten noen vei videre.
 * Sider som får et «sesjonen er utløpt»-svar fra serveren kaller denne direkte
 * og prøver på nytt.
 *
 * @returns {Promise<boolean>} false hvis det ikke finnes lagret legitimasjon,
 *   eller AO avviste den.
 * @param {string} [reason] - Hvorfor denne relogin-en skjer (kun til logging på
 *   serveren, aldri sensitivt). Brukes til å måle hvor ofte brukere ender opp
 *   med å levere passordet på nytt fordi et token ble avvist som utløpt, mot
 *   hvor ofte det skjer fordi det aldri fantes et token i utgangspunktet.
 */
export async function loggInnMedLagretLegitimasjon(_reason = 'ukjent') {
  ryddGammeltPassord();
  return false;
}

export async function ensureAoTokens() {
  let ok = hasActiveAoLogin();

  if (!ok) {
    ok = await loggInnMedLagretLegitimasjon('mangler-token');
    if (!ok) return false;
  }

  // Både «tokens akkurat etablert» og «tokens fantes fra før, men cachen med
  // private lokasjoner er ALDRI HENTET (eller utløpt)» skal utløse henting —
  // ellers ser en bruker som logget inn et helt annet sted (f.eks.
  // Innstillinger, som ikke selv lagrer tokens) ingen private lokaliteter før
  // neste sideinnlasting. `hasFreshPrivateSitesCache()` — IKKE
  // `getCachedPrivateSites().length === 0` — avgjør dette: en bruker som
  // faktisk har null private lokasjoner ville ellers sett denne betingelsen
  // være sann for alltid, og fått et ekte, ekstra nettverkskall til
  // /api/ao-private-sites ved HVER eneste ensureAoTokens()-kall (altså hver
  // panorering på kartet) i uendelig tid — oppdaget som «kartet føles sakte
  // selv med cache» i felt, v1.53.19.
  //
  // MÅ ventes på (ikke fire-and-forget): kalleren gjør typisk fetchAoSites()
  // rett etter ensureAoTokens() returnerer, og setAoSiteSuggestions() leser
  // cachen synkront for å markere isMine. Uten await var dette en race —
  // kartet kunne rekke å tegne markørene (som grå «privat», ikke gul «min»)
  // før nettverkskallet til /api/ao-private-sites var ferdig.
  if (ok) await ensureAoPrivateSites();
  return ok;
}

export async function postAoMedFornyelse(url, ekstra = {}) {
  const kall = async () => {
    const t = JSON.parse(localStorage.getItem('ao_tokens') || '{}');
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...aoAuthBody(t), ...ekstra }),
    });
    const data = await resp.json();
    oppdaterAoTokensFraRespons(data);
    return data;
  };
  try {
    let data = await kall();
    if (data && data.needsLogin && await loggInnMedLagretLegitimasjon('token-avvist')) {
      data = await kall();
    }
    return data;
  } catch {
    return null;
  }
}

export async function createAoSite(name, lat, lon, accuracy) {
  const savedTokens = JSON.parse(localStorage.getItem('ao_tokens') || '{}');

  // AO3-først: nye private lokalitetar blir sende direkte med i første POST /core/Sightings
  // via siteId: 0 og newSiteInfo, så me lagrar han lokalt med negativ tempId til eksport.
  if (savedTokens.ao3Cookies && savedTokens.ao3UserId) {
    const tempId = -Date.now();
    const newSiteInfo = {
      siteName: name,
      longitude: lon,
      latitude: lat,
      isPolygon: false,
      polygonCoordinates: null,
      accuracy: accuracy || 50,
    };
    const newSite = {
      id: tempId,
      name,
      lat,
      lon,
      isMine: true,
      isPrivate: true,
      pendingAo3Create: true,
      newSiteInfo,
    };
    const komplett = hasFreshPrivateSitesCache();
    const existing = getCachedPrivateSites().filter((s) => s.id !== tempId);
    lagrePrivateAoLokaliteter([newSite, ...existing], 'ao3', { ufullstendig: !komplett });
    return {
      success: true,
      siteId: tempId,
      siteName: name,
      via: 'ao3',
      pending: true,
      newSiteInfo,
      message: `Lokalitet "${name}" klar — blir oppretta i AO ved første innsending`,
    };
  }

  const loginToken = savedTokens.loginToken;
  const authCookie = savedTokens.authCookie;

  if (!loginToken || !authCookie) {
    return { success: false, message: 'Ikke innlogget på AO' };
  }

  // Må leses FØR opprettingen: var lista over egne lokaliteter tom eller utløpt, er det
  // ikke nok å legge den nye inn foran «det som finnes» (se under).
  const haddeFerskListe = hasFreshPrivateSitesCache();

  const resp = await fetch('/api/ao-create-site', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, lat, lon, accuracy, loginToken, authCookie }),
  });

  const data = await resp.json();

  // Oppdater refreshed auth cookie
  if (data.refreshedAuthCookie) {
    savedTokens.authCookie = data.refreshedAuthCookie;
    localStorage.setItem('ao_tokens', JSON.stringify(savedTokens));
  }

  // En helt ny privat lokasjon dukker ALDRI opp i /api/ao-sites (anonymt
  // ByBoundingBox-kall ser den aldri, og lokal-DB-cachen er en sjelden
  // batch-import) — kun i denne 24-timers-cachen. Uten en oppdatering her
  // ville nyopprettede private lokasjoner vært usynlige i «Velg lokasjon»
  // helt til cachen tilfeldigvis ble tom og fylt på nytt.
  //
  // Legger til lokalt fra det vi allerede vet (unngår en runde-tripp mot
  // AOs read-endepunkt rett etter en write — et refetch her kunne i verste
  // fall komme tilbake uten den splitter nye siden og stille la bugen bestå).
  // Var lista tom eller utløpt FØR opprettingen, ga «legg til foran det som finnes» en
  // liste med bare den nye lokaliteten, lagret som fersk i 24 timer. Da hentes hele
  // lista først, og den nye legges til uansett (dekker en eventuell forsinkelse hos AO).
  // Feiler hentingen, lagres lista som ufullstendig, så den hentes på nytt neste gang.
  if (data.success && data.siteId) {
    try {
      const newSite = { id: data.siteId, name: data.siteName || name, lat, lon, acc: accuracy };
      const komplett = haddeFerskListe || await fetchAndCachePrivateSites();
      const existing = getCachedPrivateSites().filter(s => s.id !== data.siteId);
      lagrePrivateAoLokaliteter([newSite, ...existing], undefined, { ufullstendig: !komplett });
    } catch (e) {
      // localStorage utilgjengelig — ikke kritisk, tas igjen ved neste normale refresh
    }
  }

  return data;
}

/**
 * Logg sidevisning til server
 */
export function logPageView() {
  fetch('/api/logview', { method: 'POST' }).catch(() => {});
}

/**
 * Last aktiviteter fra JSON-fil
 * @returns {Promise<Array>} - Liste med aktiviteter
 */
export async function loadActivities() {
  const resp = await fetch('/data/activities.json');
  return await resp.json();
}

const FALLBACK_SPECIES_GROUPS_INDEX = {
  defaultGroupId: '8',
  groups: [
    {
      id: '8',
      nameNb: 'Fugler',
      nameNn: 'Fuglar',
      icon: '🦉',
      enabled: true,
      requiresPrivateSite: false,
      hasOfflineSpecies: true,
      csvTemplate: 'bird',
      listsFile: '/data/activities.json',
    },
    {
      id: '11',
      nameNb: 'Pattedyr',
      nameNn: 'Pattedyr',
      icon: '🦌',
      enabled: true,
      requiresPrivateSite: true,
      hasOfflineSpecies: true,
      csvTemplate: 'standard',
      speciesFile: '/data/artsgrupper/arter_11.json',
      listsFile: '/data/artsgrupper/gruppe_11.json',
      voiceSeedNames: [
        'elg', 'rådyr', 'hjort', 'rødrev', 'ekorn', 'hare', 'grevling', 'gaupe',
        'ulv', 'jerv', 'brunbjørn', 'oter', 'bever', 'piggsvin', 'flaggermus',
        'steinkobbe', 'havert', 'nise', 'mink', 'røyskatt', 'mår', 'snømus',
        'lemen', 'markmus', 'skogmus', 'spissmus', 'rein', 'moskus', 'villsvin', 'ilder',
      ],
    },
    {
      id: '9',
      nameNb: 'Amfibier og reptiler',
      nameNn: 'Amfibium og reptil',
      icon: '🐸',
      enabled: true,
      requiresPrivateSite: true,
      hasOfflineSpecies: true,
      csvTemplate: 'standard',
      speciesFile: '/data/artsgrupper/arter_9.json',
      listsFile: '/data/artsgrupper/gruppe_9.json',
      voiceSeedNames: [
        'buttsnutefrosk', 'spissnutefrosk', 'nordpadde', 'damfrosk',
        'liten salamander', 'stor salamander', 'hoggorm', 'buorm',
        'slettsnok', 'stålorm', 'nordfirfisle', 'frosk', 'padde',
        'salamander', 'firfisle', 'orm', 'snok',
      ],
    },
    {
      id: '14',
      nameNb: 'Fisk',
      nameNn: 'Fisk',
      icon: '🐟',
      enabled: true,
      requiresPrivateSite: true,
      hasOfflineSpecies: true,
      csvTemplate: 'standard',
      speciesFile: '/data/artsgrupper/arter_14.json',
      listsFile: '/data/artsgrupper/gruppe_14.json',
    },
    {
      id: '7',
      nameNb: 'Virvelløse dyr',
      nameNn: 'Virvellause dyr',
      icon: '🦋',
      enabled: true,
      requiresPrivateSite: true,
      hasOfflineSpecies: true,
      csvTemplate: 'standard',
      speciesFile: '/data/artsgrupper/arter_7.json',
      listsFile: '/data/artsgrupper/gruppe_7.json',
    },
    {
      id: '1',
      nameNb: 'Karplanter',
      nameNn: 'Karplantar',
      icon: '🌿',
      enabled: true,
      requiresPrivateSite: true,
      hasOfflineSpecies: true,
      csvTemplate: 'standard',
      speciesFile: '/data/artsgrupper/arter_1.json',
      listsFile: '/data/artsgrupper/gruppe_1.json',
    },
    {
      id: '4',
      nameNb: 'Sopp',
      nameNn: 'Sopp',
      icon: '🍄',
      enabled: true,
      requiresPrivateSite: true,
      hasOfflineSpecies: true,
      csvTemplate: 'standard',
      speciesFile: '/data/artsgrupper/arter_4.json',
      listsFile: '/data/artsgrupper/gruppe_4.json',
    },
    {
      id: '2',
      nameNb: 'Moser',
      nameNn: 'Mosar',
      icon: '🌱',
      enabled: true,
      requiresPrivateSite: true,
      hasOfflineSpecies: true,
      csvTemplate: 'standard',
      speciesFile: '/data/artsgrupper/arter_2.json',
      listsFile: '/data/artsgrupper/gruppe_2.json',
    },
    {
      id: '3',
      nameNb: 'Lav',
      nameNn: 'Lav',
      icon: '🪨',
      enabled: true,
      requiresPrivateSite: true,
      hasOfflineSpecies: true,
      csvTemplate: 'standard',
      speciesFile: '/data/artsgrupper/arter_3.json',
      listsFile: '/data/artsgrupper/gruppe_3.json',
    },
    {
      id: '5',
      nameNb: 'Alger',
      nameNn: 'Algar',
      icon: '🌊',
      enabled: true,
      requiresPrivateSite: true,
      hasOfflineSpecies: true,
      csvTemplate: 'standard',
      speciesFile: '/data/artsgrupper/arter_5.json',
      listsFile: '/data/artsgrupper/gruppe_5.json',
    },
  ],
};

let _speciesGroupsIndexCache = null;
const _speciesGroupListsCache = new Map();

export function getCachedSpeciesGroupsIndex() {
  return _speciesGroupsIndexCache || FALLBACK_SPECIES_GROUPS_INDEX;
}

export function getCachedSpeciesGroupLists(speciesGroup = '8') {
  const raw = String(speciesGroup || '8').trim();
  const gid = /^\d+$/.test(raw) ? raw : '8';
  return _speciesGroupListsCache.get(gid) || null;
}

/**
 * Last artsgruppe-registeret fra /data/artsgrupper/index.json (med trygg fallback).
 * @returns {Promise<{defaultGroupId: string, groups: Array<Object>}>}
 */
export async function loadSpeciesGroupsIndex() {
  if (_speciesGroupsIndexCache) return _speciesGroupsIndexCache;
  try {
    const resp = await fetch('/data/artsgrupper/index.json');
    if (resp.ok) {
      const data = await resp.json();
      if (data && Array.isArray(data.groups) && data.groups.length > 0) {
        _speciesGroupsIndexCache = data;
        return _speciesGroupsIndexCache;
      }
    }
  } catch (e) {
    console.warn('Kunne ikke laste artsgruppe-registeret, bruker fallback:', e);
  }
  return FALLBACK_SPECIES_GROUPS_INDEX;
}

/**
 * Last verdilister (aktiviteter, alder/stadium, kjønn, enheter, funnmåter) for valgt artsgruppe.
 * Fungerer for alle aktiverte artsgrupper definert i /data/artsgrupper/index.json.
 * @param {string|number} speciesGroup - Artsgruppe-ID (f.eks. '8' = fugl, '11' = pattedyr)
 * @returns {Promise<Object>}
 */
export async function loadSpeciesGroupLists(speciesGroup = '8') {
  const raw = String(speciesGroup || '8').trim();
  const gid = /^\d+$/.test(raw) ? raw : '8';

  if (_speciesGroupListsCache.has(gid)) {
    return _speciesGroupListsCache.get(gid);
  }

  if (gid === '8') {
    const activities = await loadActivities();
    const res = { speciesGroupId: 8, name: 'Fugler', activities };
    _speciesGroupListsCache.set('8', res);
    return res;
  }

  const index = await loadSpeciesGroupsIndex();
  const meta = (index.groups || []).find(g => String(g.id) === gid);
  const candidates = [];
  if (meta && meta.listsFile) candidates.push(meta.listsFile);
  candidates.push(`/data/artsgrupper/gruppe_${gid}.json`);
  if (gid === '11') candidates.push('/data/pattedyr_lister.json');

  for (const url of [...new Set(candidates)]) {
    try {
      const resp = await fetch(url);
      if (resp.ok) {
        const data = await resp.json();
        _speciesGroupListsCache.set(gid, data);
        return data;
      }
    } catch (_) {
      // Prøv neste kandidat
    }
  }

  return {
    speciesGroupId: Number(gid),
    name: (meta && meta.nameNb) || `Artsgruppe ${gid}`,
    activities: [],
    stages: [],
    genders: [],
    units: [],
    discoveryMethods: [],
  };
}

/**
 * Førehandslast artsgruppeindeks og verdilister for valde artsgrupper i bakgrunnen
 * slik at bytte av artsgruppe ved artssøk skjer utan merkande forseinking.
 * @param {Array<string|number>} groupIds
 * @returns {Promise<void>}
 */
export async function preloadSpeciesGroupLists(groupIds = []) {
  const ids = [...new Set((Array.isArray(groupIds) ? groupIds : []).map((x) => String(x || '').trim()).filter((x) => /^\d+$/.test(x)))];
  if (!ids.length) return;
  await loadSpeciesGroupsIndex().catch(() => {});
  await Promise.allSettled(ids.map((gid) => loadSpeciesGroupLists(gid)));
}
