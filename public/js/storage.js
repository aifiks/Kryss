/**
 * Storage-modul for localStorage-håndtering
 */
import { hentAktivFellestur } from './fellestur-client.js';
import { lastSpeil, lagreSpeilOgSynk, hentTurMedobservatorer } from './fellestur-sync.js';
import { translateDedicatedSubspeciesToNynorsk } from './species-matcher.js';
import { engelskArtsnavn, lastEngelskeArtsnavn } from './engelske-artsnavn.js';
import { aktivInnhentetListe, lagreEndringerIInnhentetListe, lesInnhentetListe } from './arbeidsliste-lokal.js';
import { t, getLanguage, setLanguage, isNynorsk, getDictionary } from './i18n.js';
import { isOfflineMode } from './offline-db.js';

export { isNynorsk };

// Start hentinga tidleg, så engelske artsnamn er klare når listene vert teikna.
if (getLanguage() === 'en') lastEngelskeArtsnavn();
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('i18n:language-changed', (e) => {
    if (e?.detail?.language === 'en') lastEngelskeArtsnavn();
  });
}

const STORAGE_KEY = 'fugleobservasjoner_v1';
const MEDOBS_KEY = 'medobs_list_v1';
const AO_SIZE_KEY = 'ao_search_radius_v1';
const ACTIVITY_PILLS_KEY = 'activityPills_v1';
const SENT_KEY = 'sent_observations_v1';
const LOCATION_SORT_KEY = 'location_sort_mode_v1';
const AO_DIRECT_AUTO_CLEAR_KEY = 'ao_direct_auto_clear_v1';
export const LAST_KNOWN_POSITION_KEY = 'ao_last_known_position_v1';
const CURRENT_PLACE_KEY = 'current_place_v1';

/**
 * Teknisk skildring av siste feila saveObservations()-kall (t.d.
 * "QuotaExceededError: ..."). Reint diagnostisk — blir vist i feilmeldinga i
 * redigeringsmodalen slik at ei feilmelding ikkje feilaktig peikar på full
 * lagringsplass når den eigentlege årsaka er noko anna (t.d. eit felt som ikkje
 * lèt seg JSON-serialisera).
 */
export let lastSaveError = null;

// Sendt-loggen husker hva som faktisk ble sendt, slik at arbeidslista trygt kan
// tømmes etterpå. Holdes bevisst kort — den er en kvittering, ikke et arkiv.
export const SENT_MAX_DAYS = 7;
export const SENT_MAX_OBS = 200;

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Last medobservatører fra localStorage.
 * Aktive medobservatører nullstilles automatisk neste dag.
 * @returns {Array} - Liste med medobservatører
 */
export function loadMedobs() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(MEDOBS_KEY) || 'null');
    if (!raw) return [];

    // Gammelt format: array av strings
    if (Array.isArray(raw) && raw.length && typeof raw[0] === 'string') {
      return raw.slice(0, 10).map((n) => ({ name: n, active: false }));
    }

    // Nytt format: { date: 'YYYY-MM-DD', list: [...] }
    if (raw && typeof raw === 'object' && !Array.isArray(raw) && raw.list) {
      const list = Array.isArray(raw.list) ? raw.list : [];
      if (raw.date !== todayStr()) {
        // Ny dag — deaktiver alle
        return list.map((it) => ({ ...it, active: false }));
      }
      return list;
    }

    // Gammelt format: direkte array av objekter
    if (Array.isArray(raw)) {
      return raw.map((it) => ({ ...it, active: false }));
    }

    return [];
  } catch (e) {
    console.warn('Kunne ikke laste medobservatører', e);
    return [];
  }
}

function _writeMedobsLocal(list) {
  window.localStorage.setItem(MEDOBS_KEY, JSON.stringify({ date: todayStr(), list }));
}

/**
 * Lagre medobservatører til localStorage med dagens dato.
 * @param {Array} list - Liste med medobservatører
 */
export function saveMedobs(list) {
  try {
    _writeMedobsLocal(list);
    syncMedobsToServer(list);
  } catch (e) {
    console.warn('Kunne ikke lagre medobservatører', e);
  }
}

// Serverbackup av medobs-lista, nøklet på AO-brukernavn — se src/medobs_store.py
// og public/medobs.html sin egen (identiske) syncToServer(). De fleste bygger
// lista nettopp HER, via coobserver-picker.js i felt, ikke ved å besøke
// /medobs.html — uten denne synken ville backupen aldri truffet den brukeren
// som faktisk trenger den. Debounced og fire-and-forget: en mislykket backup
// skal aldri kunne forstyrre selve registreringen. I streng Offline-modus
// gjøres det bevisst ALDRI noe nettverkskall herfra (appens eget løfte, se
// offline-db.js) — lista lagres fortsatt lokalt, den blir bare liggende usynket
// til brukeren går ut av Offline-modus igjen.
//
// Lista merkes «usynket» (MEDOBS_USYNKET_KEY = brukernavnet) til serveren har
// bekreftet lagringen. Da vet refreshMedobsFromServer() at den lokale lista er
// nyere — en endring gjort offline/uten nett ble ellers overskrevet av serverens
// eldre liste neste gang medobs-vinduet ble åpnet (funnet 25.11.2026).
function _medobsAuthTokens() {
  try {
    const t = JSON.parse(window.localStorage.getItem('ao_tokens') || '{}');
    if (!t || typeof t !== 'object') return null;
    const auth = {};
    if (t.ao3Cookies && typeof t.ao3Cookies === 'object') {
      auth.ao3Cookies = t.ao3Cookies;
      if (t.ao3UserId) auth.ao3UserId = t.ao3UserId;
    }
    if (t.loginToken && t.authCookie) {
      auth.loginToken = t.loginToken;
      auth.authCookie = t.authCookie;
    }
    if (auth.ao3Cookies || auth.loginToken) return auth;
  } catch { /* ingen lagring */ }
  return null;
}

function _oppdaterMedobsTokens(data) {
  if (!data || (!data.refreshedAo3Cookies && !data.refreshedAuthCookie && !data.refreshedLoginToken)) return;
  try {
    const t = JSON.parse(window.localStorage.getItem('ao_tokens') || '{}');
    if (data.refreshedAo3Cookies && typeof data.refreshedAo3Cookies === 'object') {
      t.ao3Cookies = { ...(t.ao3Cookies || {}), ...data.refreshedAo3Cookies };
    }
    if (data.refreshedAuthCookie) t.authCookie = data.refreshedAuthCookie;
    if (data.refreshedLoginToken) t.loginToken = data.refreshedLoginToken;
    window.localStorage.setItem('ao_tokens', JSON.stringify(t));
  } catch { /* ingen lagring */ }
}

const MEDOBS_USYNKET_KEY = 'medobs_usynket_v1';
let _medobsSyncDebounce = null;
function syncMedobsToServer(list) {
  const username = (window.localStorage.getItem('ao_username') || '').trim();
  if (!username) return;
  try { window.localStorage.setItem(MEDOBS_USYNKET_KEY, username); } catch { /* ingen lagring */ }
  if (isOfflineMode()) return;
  const auth = _medobsAuthTokens();
  if (!auth) return;
  clearTimeout(_medobsSyncDebounce);
  _medobsSyncDebounce = setTimeout(() => {
    _medobsSyncDebounce = null;
    const ferskAuth = _medobsAuthTokens();
    if (!ferskAuth) return;
    fetch('/api/medobs-save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, list, ...ferskAuth }),
    })
      .then(async (resp) => {
        const data = await resp.json().catch(() => null);
        _oppdaterMedobsTokens(data);
        // Bare når ingen nyere endring venter på tur — ellers er lista fortsatt usynket.
        if (resp.ok && _medobsSyncDebounce === null) {
          try { window.localStorage.removeItem(MEDOBS_USYNKET_KEY); } catch { /* ingen lagring */ }
        }
      })
      .catch(() => {});
  }, 800);
}

// Gjenoppretting fra server — den andre halvdelen av synken. Kjøres automatisk
// én gang når storage.js først lastes på en side (modulen er en singleton per
// sidelast, så dette treffer uansett hvilken av de tre medobs-brukerne — index.html
// sin modal, coobserver-picker.js, eller /medobs.html — som laster inn modulen først).
// KUN når localStorage er tom (fersk installasjon/ny enhet) OG et AO-brukernavn
// finnes — ellers ville dette vært en ekte multi-enhet-synk med konfliktrisiko,
// noe denne featuren bevisst IKKE er (se CLAUDE.md). Varsler ferdige lyttere via
// CustomEvent('medobs:restored') siden gjenopprettingen er asynkron og kan bli
// ferdig etter at en liste allerede er tegnet tom på skjermen.
let _medobsRestoreAttempted = false;
export function ensureMedobsRestored() {
  if (_medobsRestoreAttempted) return;
  _medobsRestoreAttempted = true;
  try {
    if (isOfflineMode()) return;
    if (window.localStorage.getItem(MEDOBS_KEY)) return;
    const username = (window.localStorage.getItem('ao_username') || '').trim();
    const auth = _medobsAuthTokens();
    if (!username || !auth) return;
    fetch('/api/medobs-load', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, ...auth }),
    })
      .then((resp) => (resp.ok ? resp.json() : null))
      .then((data) => {
        _oppdaterMedobsTokens(data);
        const list = Array.isArray(data && data.list) ? data.list : [];
        if (list.length === 0) return;
        // Noen kan ha rukket å lagre noe lokalt mens kallet pågikk — ikke overskriv det.
        if (window.localStorage.getItem(MEDOBS_KEY)) return;
        // «Aktiv» gjenopprettes bevisst IKKE: det er dagens valg på DENNE enheten,
        // og serverens flagg kan være fra en tidligere dag (se refreshMedobsFromServer).
        _writeMedobsLocal(list.map((it) => {
          const rad = { name: it.name || '', alias: it.alias || '', active: false };
          if (Number(it.ao3Id) > 0) rad.ao3Id = Number(it.ao3Id);
          return rad;
        }));
        document.dispatchEvent(new CustomEvent('medobs:restored'));
      })
      .catch(() => {});
  } catch (e) {
    console.warn('Kunne ikke gjenopprette medobservatører fra server', e);
  }
}

ensureMedobsRestored();

function _normalizeMedobsForCompare(list) {
  return JSON.stringify((list || []).map((it) => ({
    name: it.name || '',
    alias: it.alias || '',
    ...(Number(it.ao3Id) > 0 ? { ao3Id: Number(it.ao3Id) } : {}),
  })));
}

/**
 * Hent nyeste medobs-liste fra server og bruk den LOKALT hvis den faktisk er
 * annerledes enn det som allerede ligger i localStorage. I motsetning til
 * ensureMedobsRestored() (kun fersk/tom installasjon) kjøres denne hver gang
 * noen eksplisitt ÅPNER medobs-modalen — svaret på «sjekker den serveren ved
 * åpning?» skal være ja, ikke bare ved reinstallering.
 *
 * Bevisst siste-skriver-vinner, ingen ekte konfliktløsning (se CLAUDE.md): et
 * annet nettbrett kan ha en nyere liste, og den vinner da over det som står
 * lokalt her. Lite praktisk risiko — det er navn på folk, lett å legge til på
 * nytt — og et bevisst enklere valg enn en full synk-protokoll.
 *
 * @returns {Promise<boolean>} true hvis lista faktisk ble oppdatert (kall-stedet
 *   bør da tegne den på nytt), false ved uendret/offline/feil/ikke innlogget.
 */
export async function refreshMedobsFromServer() {
  if (isOfflineMode()) return false;
  const username = (window.localStorage.getItem('ao_username') || '').trim();
  const auth = _medobsAuthTokens();
  if (!username || !auth) return false;
  // Lokale endringer serveren ikke har bekreftet, er nyere: send dem i stedet for å hente.
  if (window.localStorage.getItem(MEDOBS_USYNKET_KEY) === username) {
    syncMedobsToServer(loadMedobs());
    return false;
  }
  try {
    const resp = await fetch('/api/medobs-load', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, ...auth }),
    });
    if (!resp.ok) return false;
    const data = await resp.json();
    _oppdaterMedobsTokens(data);
    const serverList = Array.isArray(data && data.list) ? data.list : [];
    if (serverList.length === 0) return false;

    // Serveren eier navn, alias og rekkefølge — ALDRI «aktiv». Flagget er dagens
    // valg på denne enheten: serveren beholder gårsdagens `active: true`, mens
    // loadMedobs() nullstiller det ved ny dag. Ble serverens flagg tatt inn her,
    // ble gårsdagens medobservatører aktive igjen hver gang modalen ble åpnet, og
    // et ferskt kryss kunne overskrives av en server-lagring som ennå ikke var
    // sendt (800 ms debounce). Lokalt flagg beholdes derfor per navn.
    const lokal = loadMedobs();
    const lokaltAktiv = new Set(lokal.filter((it) => it && it.active).map((it) => it.name));
    const normalizedServer = serverList.map((it) => ({
      name: it.name || '',
      alias: it.alias || '',
      active: lokaltAktiv.has(it.name || ''),
      ...(Number(it.ao3Id) > 0 ? { ao3Id: Number(it.ao3Id) } : {}),
    }));
    if (_normalizeMedobsForCompare(normalizedServer) === _normalizeMedobsForCompare(lokal)) return false;

    _writeMedobsLocal(normalizedServer);
    return true;
  } catch (e) {
    console.warn('Kunne ikke hente medobservatører fra server', e);
    return false;
  }
}

/**
 * Legg medobservatører til på én observasjon uten å fjerne dem som står der.
 * Brukt av «Legg til på alle obs» i medobs-modalen. Tidligere overskrev knappen
 * hele lista, og mistet dermed både andre medobservatører og aliaset.
 * @param {Array} eksisterende - obs.coObservers (strenger eller {name, alias}, gjerne med '')
 * @param {Array} nye - strenger eller {name, alias}
 * @returns {Array} 10 plasser, tomme som ''
 */
export function leggTilMedobservatorer(eksisterende, nye) {
  const navnPaa = (it) => (it && typeof it === 'object' ? it.name : it) || '';
  const res = (Array.isArray(eksisterende) ? eksisterende : []).filter((it) => navnPaa(it));
  const har = new Set(res.map(navnPaa));
  (nye || []).forEach((it) => {
    const navn = navnPaa(it);
    if (navn && !har.has(navn) && res.length < 10) { res.push(it); har.add(navn); }
  });
  while (res.length < 10) res.push('');
  return res.slice(0, 10);
}

/**
 * Hent standard medobservatører for nye observasjoner
 * @returns {Array<string>} - Array med 10 medobservatør-navn (tomme strenger hvis ingen)
 */
export function defaultCoObservers({ inkluderFellestur = true } = {}) {
  const l = loadMedobs();
  // Alias (unikt hos AO) og eventuell ao3Id sendast med når dei finst, ellers berre namnet.
  const active = (l || [])
    .filter((it) => it && it.name && it.active)
    .map((it) => {
      const idNum = Number(it.ao3Id) > 0 ? Number(it.ao3Id) : 0;
      if (!it.alias && !idNum) return it.name;
      const obj = { name: it.name };
      if (it.alias) obj.alias = it.alias;
      if (idNum) obj.ao3Id = idNum;
      return obj;
    });

  // Aktiv fellestur: gruppa krediteres automatisk på hver nye observasjon,
  // uten at man må huke dem av som medobs hver gang. Lokale aktive medobs
  // (huket av manuelt) går foran, innenfor samme 10-plasser-tak.
  if (inkluderFellestur && hentAktivFellestur()) {
    const turMedobs = hentTurMedobservatorer();
    const activeNames = active.map((it) => (it && typeof it === 'object' ? it.name : it));
    (turMedobs || []).forEach((navn) => {
      if (navn && !activeNames.includes(navn)) { active.push(navn); activeNames.push(navn); }
    });
  }

  const res = Array(10).fill('');
  for (let i = 0; i < Math.min(10, active.length); i++) {
    res[i] = active[i];
  }
  return res;
}

/**
 * Lagre observasjoner direkte til den private arbeidslista (utan å ruten
 * gjennom fellestur-speilet). Brukast for eigne funn under fellestur og
 * redigering i Lista di-fana.
 * @param {Array} observations
 * @returns {boolean}
 */
export function lagrePrivatArbeidsliste(observations) {
  if (!window.localStorage) return false;
  try {
    const payload = { version: 1, observations: Array.isArray(observations) ? observations : [] };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    lastSaveError = null;
    return true;
  } catch (e) {
    lastSaveError = `${e.name || 'Feil'}: ${e.message || e}`;
    console.warn('Kunne ikke lagre privat arbeidsliste til localStorage', e);
    return false;
  }
}

/**
 * Lagre observasjoner til localStorage
 * @param {Array} observations - Liste med observasjoner
 * @returns {boolean} true hvis lagringen faktisk lyktes. En full localStorage
 *   (f.eks. store bilder på iOS Safari, som har lavere kvote) kaster ved
 *   setItem — det skjedde tidligere helt stille, og et nettopp lagt til
 *   bilde kunne forsvinne uten at brukeren fikk vite det.
 */
export function saveObservations(observations) {
  const innhentet = aktivInnhentetListe();
  if (!innhentet && hentAktivFellestur()) return lagreSpeilOgSynk(observations);

  if (!window.localStorage) return false;

  try {
    if (innhentet) {
      lagreEndringerIInnhentetListe(observations);
    } else {
      const payload = { version: 1, observations };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    }
    lastSaveError = null;
    return true;
  } catch (e) {
    lastSaveError = `${e.name || 'Feil'}: ${e.message || e}`;
    console.warn('Kunne ikke lagre til localStorage', e);
    return false;
  }
}

export function lesPrivatArbeidsliste() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw === null) return [];
  try {
    const payload = JSON.parse(raw);
    if (Array.isArray(payload?.observations)) return payload.observations;
  } catch {
    // Behold uleselig innhold i lagringen.
  }
  throw new Error(t('transfer.local_err_private_unreadable'));
}

export function lesArbeidslisteForOverforing() {
  if (aktivInnhentetListe()) {
    const liste = lesInnhentetListe();
    if (!liste) throw new Error(t('transfer.local_err_copy_missing'));
    return liste.observations;
  }
  return lesPrivatArbeidsliste();
}

/**
 * Last observasjoner fra localStorage
 * @returns {Array} - Liste med observasjoner
 */
export function loadObservations() {
  if (!aktivInnhentetListe() && hentAktivFellestur()) return lastSpeil();

  if (!window.localStorage) return [];

  try {
    return lesArbeidslisteForOverforing();
  } catch (e) {
    console.warn('Kunne ikke lese fra localStorage', e);
    return [];
  }
}

/**
 * Fjern for gamle og for mange poster fra sendt-loggen.
 * Nyeste sending først i lista.
 * @param {Array} batches - Sendinger, nyeste først
 * @returns {Array} - Beskåret liste
 */
function pruneSentBatches(batches) {
  const grense = Date.now() - SENT_MAX_DAYS * 86400000;
  const ferske = batches.filter((b) => {
    const t = Date.parse(b && b.ts);
    return !isNaN(t) && t >= grense;
  });

  // Behold nyeste sendinger til vi når obs-taket
  const beholdt = [];
  let antall = 0;
  for (const b of ferske) {
    const n = Array.isArray(b.obs) ? b.obs.length : 0;
    if (beholdt.length && antall + n > SENT_MAX_OBS) break;
    beholdt.push(b);
    antall += n;
  }
  return beholdt;
}

/**
 * Legg en fullført sending til i sendt-loggen.
 * Kalles ved vellykket publisering — før arbeidslista eventuelt tømmes.
 * @param {Array} observations - Observasjonene som ble sendt
 */
export function appendSentBatch(observations) {
  if (!window.localStorage || !Array.isArray(observations) || !observations.length) return;

  try {
    const batches = loadSentBatches();
    batches.unshift({
      ts: new Date().toISOString(),
      obs: JSON.parse(JSON.stringify(observations)),
    });
    window.localStorage.setItem(SENT_KEY, JSON.stringify({
      version: 1,
      batches: pruneSentBatches(batches),
    }));
  } catch (e) {
    // Full localStorage skal aldri velte appen — sendingen er allerede fullført
    console.warn('Kunne ikke lagre sendt-logg', e);
  }
}

/**
 * Hent sendt-loggen, nyeste sending først. Gamle poster filtreres bort.
 * @returns {Array<{ts: string, obs: Array}>}
 */
export function loadSentBatches() {
  if (!window.localStorage) return [];

  try {
    const raw = window.localStorage.getItem(SENT_KEY);
    if (!raw) return [];

    const payload = JSON.parse(raw);
    if (!payload || !Array.isArray(payload.batches)) return [];

    return pruneSentBatches(payload.batches.filter((b) => b && Array.isArray(b.obs)));
  } catch (e) {
    console.warn('Kunne ikke lese sendt-logg', e);
    return [];
  }
}

/**
 * Lagre søkeradius til localStorage
 * @param {number} radius - Radius i meter
 */
export function saveAoSearchRadius(radius) {
  if (!window.localStorage) return;

  try {
    window.localStorage.setItem(AO_SIZE_KEY, String(radius));
  } catch (e) {
    console.warn('Kunne ikke lagre søkeradius', e);
  }
}

/**
 * Last søkeradius fra localStorage
 * @returns {number} - Radius i meter (default 1000)
 */
export function loadAoSearchRadius() {
  if (!window.localStorage) return 1000;

  try {
    const raw = window.localStorage.getItem(AO_SIZE_KEY);
    if (!raw) return 1000;

    const radius = parseFloat(raw);
    if (isNaN(radius) || radius < 500 || radius > 3000) return 1000;

    return radius;
  } catch (e) {
    console.warn('Kunne ikke lese søkeradius', e);
    return 1000;
  }
}

/**
 * Lagre valgt sorteringsmodus for lokasjonsforslag
 * @param {string} mode - 'standard' eller 'avstand'
 */
export function saveLocationSortMode(mode) {
  if (!window.localStorage) return;

  try {
    window.localStorage.setItem(LOCATION_SORT_KEY, mode);
  } catch (e) {
    console.warn('Kunne ikke lagre sorteringsmodus', e);
  }
}

/**
 * Last valgt sorteringsmodus for lokasjonsforslag
 * @returns {string} - 'standard' eller 'avstand' (default 'avstand')
 */
export function loadLocationSortMode() {
  if (!window.localStorage) return 'avstand';

  try {
    const raw = window.localStorage.getItem(LOCATION_SORT_KEY);
    return raw === 'standard' ? 'standard' : 'avstand';
  } catch (e) {
    return 'avstand';
  }
}

/**
 * Lagre om lista skal tømmes automatisk (uten spørsmål) ved vellykket
 * direktepublisering til AO.
 * @param {boolean} value
 */
export function saveAoDirectAutoClear(value) {
  if (!window.localStorage) return;

  try {
    window.localStorage.setItem(AO_DIRECT_AUTO_CLEAR_KEY, value ? '1' : '0');
  } catch (e) {
    console.warn('Kunne ikke lagre auto-tøm-valg', e);
  }
}

/**
 * Last om lista skal tømmes automatisk ved vellykket direktepublisering.
 * Default av — brukeren må aktivt slå det på.
 * @returns {boolean}
 */
export function loadAoDirectAutoClear() {
  if (!window.localStorage) return false;

  try {
    return window.localStorage.getItem(AO_DIRECT_AUTO_CLEAR_KEY) === '1';
  } catch (e) {
    return false;
  }
}

/**
 * Lagre om antall-feltet kan stå tomt ved registrering (sticky «ukjent
 * antall»-avkrysning i hovedskjemaet). Av som standard — moderatorer har
 * historisk klaget på antallsløse funn, se docs/ukjent-antall-og-uoppgitt-aktivitet.md.
 * @param {boolean} value
 */
export function saveAllowUnknownCount(value) {
  if (!window.localStorage) return;

  try {
    window.localStorage.setItem('allow_unknown_count_v1', value ? '1' : '0');
  } catch (e) {
    console.warn('Kunne ikke lagre ukjent-antall-valg', e);
  }
}

/**
 * Lagre om klokkeslettet ved feltregistrering skal rundes til nærmeste
 * 5 minutter. Av som standard.
 * @param {boolean} value
 */
export function saveRoundTime5(value) {
  try {
    window.localStorage.setItem('round_time_5min_v1', value ? '1' : '0');
  } catch (e) {
    console.warn('Kunne ikke lagre avrundingsvalg', e);
  }
}

/**
 * Last om klokkeslettet ved feltregistrering skal rundes til nærmeste 5 minutter.
 * @returns {boolean}
 */
export function loadRoundTime5() {
  try {
    return window.localStorage.getItem('round_time_5min_v1') === '1';
  } catch (e) {
    return false;
  }
}

/**
 * Lagra om appen skal spørja «Stadfest / Avbryt» før funn blir sende til AO.
 * Av som standard. Vern mot å trykkja Send ved eit uhell.
 * @param {boolean} value
 */
export function saveBekreftSending(value) {
  try {
    window.localStorage.setItem('bekreft_sending_v1', value ? '1' : '0');
  } catch (e) {
    console.warn('Kunne ikkje lagra valet om stadfesting før sending', e);
  }
}

/** @returns {boolean} true dersom appen skal spørja før funn blir sende til AO */
export function loadBekreftSending() {
  try {
    return window.localStorage.getItem('bekreft_sending_v1') === '1';
  } catch (e) {
    return false;
  }
}

/**
 * Last om antall-feltet kan stå tomt ved registrering.
 * @returns {boolean}
 */
export function loadAllowUnknownCount() {
  if (!window.localStorage) return false;

  try {
    return window.localStorage.getItem('allow_unknown_count_v1') === '1';
  } catch (e) {
    return false;
  }
}

/**
 * Lagre valgt appspråk ('nb'/'nn'). Tynn re-eksport av i18n.js sin
 * setLanguage() - all språklagring skjer der nå, se
 * docs/i18n-arkitektur-analyse.md. Beholdt her under samme navn som
 * speciesDisplayName()/activityDisplayName() allerede importeres fra, og
 * fordi eksisterende kallsteder (species-search.js) fortsatt bruker den
 * boolske varianten for det smale art-spesifikke valget.
 * @param {'nb'|'nn'|boolean} lang
 */
export function saveLanguage(lang) {
  setLanguage(lang === true || lang === '1' ? 'nn' : lang === false || lang === '0' ? 'nb' : lang);
}

/**
 * Last valgt appspråk ('nb'/'nn'). Tynn re-eksport av i18n.js sin
 * getLanguage().
 * @returns {'nb'|'nn'}
 */
export function loadLanguage() {
  return getLanguage();
}

/**
 * Lagre om nynorske artsnavn skal brukes som visningsnavn i artssøket (kun
 * offline-lista, se docs/ for kildeanalyse). Rent visuelt - endrer ALDRI
 * hvilket navn som faktisk lagres/sendes til AO ved publisering (det er
 * alltid bokmål, jf. observations.js sin CSV-eksport og speciesDisplayName()
 * under, som holder disse to bevisst atskilt).
 *
 * Delegerer til samme språkvalg som resten av appen (setLanguage()) - et
 * eget, atskilt flagg for "nynorske artsnavn" ga tidligere en app som kunne
 * stå i bokmål med nynorske artsnavn, en kombinasjon ingen UI-tekst noensinne
 * tilbød å velge og som derfor bare var en kilde til forvirring.
 * @param {boolean} value
 */
export function saveNynorskArtsnavn(value) {
  setLanguage(value ? 'nn' : 'nb');
}

/**
 * Last om nynorske artsnavn skal brukes som visningsnavn i artssøket. Default av.
 * @returns {boolean}
 */
export function loadNynorskArtsnavn() {
  return isNynorsk();
}

/**
 * Navnet som skal VISES til brukeren for en art - nynorsk hvis innstillingen
 * er på og arten har et (fra offline-lista), ellers bokmål. Brukes overalt
 * arten vises i grensesnittet (søkeresultater, ③-lista, registrerings-toast).
 *
 * Helt bevisst ALDRI brukt for selve lagringen/publiseringen: `species.taxonName`
 * er og skal forbli det eneste feltet som sendes til AO (se observations.js
 * sin CSV-eksport, som leser taxonName direkte - ikke denne funksjonen).
 * Uten dette skillet ville registrering av f.eks. "fiskemåse" (nynorsk) blitt
 * sendt til AO som teksten "fiskemåse", som AO mest sannsynlig ikke kjenner
 * igjen (AO matcher navn på tekst, se kråke/svartkråke-unntaket i
 * observations.js).
 * @param {{taxonName?: string, nynorsk?: string}} species
 * @returns {string}
 */
export function speciesDisplayName(species, userLanguage = undefined) {
  if (!species) return '';
  const activeLang = userLanguage !== undefined && userLanguage !== null && userLanguage !== ''
    ? (typeof userLanguage === 'boolean' ? (userLanguage ? 'nn' : 'nb') : String(userLanguage).trim().toLowerCase())
    : getLanguage();

  if (activeLang === 'en') {
    const engelsk = species.nameEng
      || engelskArtsnavn(species.taxonName || species.nameNob || species.norwegian);
    if (engelsk) return engelsk;
  }

  const useNynorsk = activeLang === 'nn' || activeLang === 'nno' || activeLang === 'nynorsk';

  if (useNynorsk) {
    const nno = species.nameNno || species.nynorsk;
    if (nno) return nno;
    const nob = species.taxonName || species.nameNob || species.norwegian || '';
    if (nob) {
      const trans = translateDedicatedSubspeciesToNynorsk(nob);
      if (trans && trans.toLowerCase() !== nob.toLowerCase()) {
        return trans;
      }
    }
  }
  return species.taxonName || species.nameNob || species.norwegian || '';
}

/**
 * Visingsnamn når me berre har namnestrengen frå AO. Bokmål og nynorsk visest
 * uendra; på engelsk blir namnet slått opp i IOC-lista.
 * @param {string} taxonName
 * @returns {string}
 */
export function artsnavnFraAo(taxonName) {
  return getLanguage() === 'en' ? speciesDisplayName({ taxonName }) : (taxonName || '');
}

/**
 * Vent på engelske artsnamn før ei liste vert teikna. Gjer ingenting på norsk,
 * og ventar høgst tre sekund så dårleg dekning aldri held att sida.
 */
export function ventPaaArtsnavn() {
  if (getLanguage() !== 'en') return Promise.resolve();
  return Promise.race([lastEngelskeArtsnavn(), new Promise((r) => setTimeout(r, 3000))]);
}

/**
 * Eldre aliaser som ikke ligger som egne activity.*-nøkler i i18n, men som
 * fortsatt kan finnes i lagrede observasjoner eller eldre hurtigknapper.
 */
const ACTIVITY_ALIASES = {
  'Stationær': 'activity.23',
  'Overflyvende': 'activity.24',
};

const ACTIVITY_BOKMAL_OVERRIDES = {
  // Noen nynorsk-verdier er identiske med flere bokmål-nøkler (f.eks.
  // 'Stasjonær' for både 'Stasjonær' og 'Stationær') - sikre at identitet
  // slår alias, og at Ø/NØ/SØ-retningene mapper til hovedformen.
  'Stasjonær': 'Stasjonær',
  'Overflygande': 'Overflygende',
  'Trekkjande mot Ø': 'Trekkende mot Ø',
  'Trekkjande mot NØ': 'Trekkende mot NØ',
  'Trekkjande mot SØ': 'Trekkende mot SØ',
};

function buildActivityMaps() {
  const nb = getDictionary('nb');
  const nn = getDictionary('nn');
  const en = getDictionary('en');
  const toNn = {};
  const toEn = {};
  const toNb = {};

  const register = (key, aliasNb = null) => {
    const labelNb = aliasNb || nb[key];
    if (!labelNb) return;
    if (nn && nn[key] !== undefined) {
      toNn[labelNb] = nn[key];
      if (!toNb[nn[key]]) toNb[nn[key]] = nb[key] || labelNb;
    }
    if (en && en[key] !== undefined) {
      toEn[labelNb] = en[key];
      if (!toNb[en[key]]) toNb[en[key]] = nb[key] || labelNb;
    }
  };

  register('index.common.not_specified');
  for (const key of Object.keys(nb)) {
    if (key.startsWith('activity.')) register(key);
  }
  for (const [aliasNb, targetKey] of Object.entries(ACTIVITY_ALIASES)) {
    register(targetKey, aliasNb);
  }
  Object.assign(toNb, ACTIVITY_BOKMAL_OVERRIDES);
  return { toNn, toEn, toNb };
}

/**
 * Nynorsk-oversettelse av AO-aktivitetskodene fra i18n-ordbøkene (nb.js / nn.js).
 * Nøkkel er det kanoniske bokmål-navnet AO selv bruker, verdi er
 * nynorsk-visningsnavnet - samme retning som speciesDisplayName() over.
 */
const ACTIVITY_MAPS = buildActivityMaps();
export const ACTIVITY_NYNORSK_MAP = ACTIVITY_MAPS.toNn;
const ACTIVITY_ENGLISH_MAP = ACTIVITY_MAPS.toEn;
const ACTIVITY_BOKMAL_MAP = ACTIVITY_MAPS.toNb;

/**
 * Visningsnavn for en AO-aktivitetskode, etter aktivt språk (eller
 * `userLanguage` hvis gitt - samme mønster som speciesDisplayName()).
 * @param {string} label
 * @param {string} [userLanguage]
 * @returns {string}
 */
export function activityDisplayName(label, userLanguage) {
  if (!label) return '';
  const lang = userLanguage !== undefined ? userLanguage : getLanguage();
  const trimmed = label.trim();
  const canonical = activityBokmalName(label);
  if (lang === 'nn') {
    return ACTIVITY_NYNORSK_MAP[label] || ACTIVITY_NYNORSK_MAP[trimmed] || ACTIVITY_NYNORSK_MAP[canonical] || label;
  }
  if (lang === 'en') {
    return ACTIVITY_ENGLISH_MAP[canonical] || ACTIVITY_ENGLISH_MAP[label] || ACTIVITY_ENGLISH_MAP[trimmed] || canonical;
  }
  return canonical;
}

/**
 * Konverterer et eventuelt nynorsk eller engelsk aktivitetsnavn tilbake til det kanoniske
 * bokmål-navnet AO forventer. Brukes når en <option> sin viste tekst er
 * oversatt, men verdien som lagres/sendes må være AO-formen - se
 * activityDisplayName() over for motsatt retning.
 * @param {string} label
 * @returns {string}
 */
export function activityBokmalName(label) {
  if (!label) return '';
  const trimmed = label.trim();
  return ACTIVITY_BOKMAL_MAP[label] || ACTIVITY_BOKMAL_MAP[trimmed] || label;
}

const GENDER_I18N_KEYS = [
  'index.common.not_specified',
  'index.common.gender_hann',
  'index.common.gender_hunn',
  'index.common.gender_hunnfarget',
  'index.common.gender_i_par',
  'index.common.gender_tvekjonnet',
  'index.common.gender_arbeider',
];

function buildTranslationMaps(keys, protectedCanonicals = []) {
  const nb = getDictionary('nb');
  const nn = getDictionary('nn');
  const en = getDictionary('en');
  const toNn = {};
  const toEn = {};
  const toNb = {};
  const canonicals = new Set(protectedCanonicals);
  for (const key of keys) {
    if (nb[key]) canonicals.add(nb[key]);
  }
  for (const key of keys) {
    const labelNb = nb[key];
    if (!labelNb) continue;
    const labelNn = nn && nn[key];
    const labelEn = en && en[key];
    if (labelNn !== undefined) {
      toNn[labelNb] = labelNn;
      if (!toNb[labelNn] && !canonicals.has(labelNn)) toNb[labelNn] = labelNb;
    }
    if (labelEn !== undefined) {
      toEn[labelNb] = labelEn;
      if (!toNb[labelEn] && !canonicals.has(labelEn)) toNb[labelEn] = labelNb;
    }
  }
  return { toNn, toEn, toNb };
}

function buildPrefixedTranslationMaps(prefix, protectedCanonicals = []) {
  const nb = getDictionary('nb');
  const keys = ['index.common.not_specified'];
  for (const key of Object.keys(nb)) {
    if (key.startsWith(prefix)) keys.push(key);
  }
  return buildTranslationMaps(keys, protectedCanonicals);
}

// Kanoniske fuglekodar hjå AO som er identiske på engelsk/norsk og ikkje må
// mappast om til pattedyr-/plantekodar (t.d. 'Adult' ≠ 'Voksen').
const PROTECTED_STAGE_CANONICALS = ['Adult', 'Egg', 'Pulli'];

const { toNn: GENDER_NYNORSK_MAP, toEn: GENDER_ENGLISH_MAP, toNb: GENDER_BOKMAL_MAP } = buildTranslationMaps(GENDER_I18N_KEYS);
const { toNn: AGE_NYNORSK_MAP, toEn: AGE_ENGLISH_MAP, toNb: AGE_BOKMAL_MAP } = buildPrefixedTranslationMaps('index.common.stage_', PROTECTED_STAGE_CANONICALS);

/**
 * Visningsnavn for AO-kjønnskode ('Hann', 'Hunn', 'Hunnfarget', 'I par').
 * Lagret/sendt verdi skal alltid være kanonisk bokmål.
 * @param {string} label
 * @param {string} [userLanguage]
 * @returns {string}
 */
export function genderDisplayName(label, userLanguage) {
  if (!label) return '';
  const lang = userLanguage !== undefined ? userLanguage : getLanguage();
  const trimmed = String(label).trim();
  const canonical = genderBokmalName(label);
  if (lang === 'nn') {
    return GENDER_NYNORSK_MAP[label] || GENDER_NYNORSK_MAP[trimmed] || GENDER_NYNORSK_MAP[canonical] || label;
  }
  if (lang === 'en') {
    return GENDER_ENGLISH_MAP[canonical] || GENDER_ENGLISH_MAP[label] || GENDER_ENGLISH_MAP[trimmed] || canonical;
  }
  return canonical;
}

/**
 * Konverterer et eventuelt nynorsk eller engelsk kjønnsnavn tilbake til kanonisk bokmål.
 * @param {string} label
 * @returns {string}
 */
export function genderBokmalName(label) {
  if (!label) return '';
  const trimmed = String(label).trim();
  return GENDER_BOKMAL_MAP[label] || GENDER_BOKMAL_MAP[trimmed] || label;
}

/**
 * Visningsnavn for AO-alders-/stadiumskode (f.eks. 'Voksen' -> 'Vaksen').
 * Fuglekoder som 'Adult', 'Egg', 'Pulli', '1K' osv. er like på begge målformer.
 * Lagret/sendt verdi skal alltid være kanonisk bokmål.
 * @param {string} label
 * @param {string} [userLanguage]
 * @returns {string}
 */
export function ageDisplayName(label, userLanguage) {
  if (!label) return '';
  const lang = userLanguage !== undefined ? userLanguage : getLanguage();
  const trimmed = String(label).trim();
  const canonical = ageBokmalName(label);
  if (lang === 'nn') {
    return AGE_NYNORSK_MAP[label] || AGE_NYNORSK_MAP[trimmed] || AGE_NYNORSK_MAP[canonical] || label;
  }
  if (lang === 'en') {
    return AGE_ENGLISH_MAP[canonical] || AGE_ENGLISH_MAP[label] || AGE_ENGLISH_MAP[trimmed] || canonical;
  }
  return canonical;
}

/**
 * Konverterer et eventuelt nynorsk eller engelsk alders-/stadiumsnavn tilbake til kanonisk bokmål.
 * @param {string} label
 * @returns {string}
 */
export function ageBokmalName(label) {
  if (!label) return '';
  const trimmed = String(label).trim();
  return AGE_BOKMAL_MAP[label] || AGE_BOKMAL_MAP[trimmed] || label;
}

const { toNn: UNIT_NYNORSK_MAP, toEn: UNIT_ENGLISH_MAP, toNb: UNIT_BOKMAL_MAP } = buildPrefixedTranslationMaps('unit.');
const { toNn: DISCOVERY_METHOD_NYNORSK_MAP, toEn: DISCOVERY_METHOD_ENGLISH_MAP, toNb: DISCOVERY_METHOD_BOKMAL_MAP } = buildPrefixedTranslationMaps('discovery_method.');

/**
 * Visningsnavn for AO-enhet (pattedyr, f.eks. 'Individer' -> 'Individ').
 * Lagret/sendt verdi skal alltid være kanonisk bokmål.
 * @param {string} label
 * @param {string} [userLanguage]
 * @returns {string}
 */
export function unitDisplayName(label, userLanguage) {
  if (!label) return '';
  const lang = userLanguage !== undefined ? userLanguage : getLanguage();
  const trimmed = String(label).trim();
  const canonical = unitBokmalName(label);
  if (lang === 'nn') {
    return UNIT_NYNORSK_MAP[label] || UNIT_NYNORSK_MAP[trimmed] || UNIT_NYNORSK_MAP[canonical] || label;
  }
  if (lang === 'en') {
    return UNIT_ENGLISH_MAP[canonical] || UNIT_ENGLISH_MAP[label] || UNIT_ENGLISH_MAP[trimmed] || canonical;
  }
  return canonical;
}

/**
 * Konverterer et eventuelt nynorsk eller engelsk enhetsnavn tilbake til kanonisk bokmål.
 * @param {string} label
 * @returns {string}
 */
export function unitBokmalName(label) {
  if (!label) return '';
  const trimmed = String(label).trim();
  return UNIT_BOKMAL_MAP[label] || UNIT_BOKMAL_MAP[trimmed] || label;
}

/**
 * Visningsnavn for AO-metode (DiscoveryMethod, pattedyr, f.eks. 'Hørt' -> 'Høyrt').
 * Lagret/sendt verdi skal alltid være kanonisk bokmål.
 * @param {string} label
 * @param {string} [userLanguage]
 * @returns {string}
 */
export function discoveryMethodDisplayName(label, userLanguage) {
  if (!label) return '';
  const lang = userLanguage !== undefined ? userLanguage : getLanguage();
  const trimmed = String(label).trim();
  const canonical = discoveryMethodBokmalName(label);
  if (lang === 'nn') {
    return DISCOVERY_METHOD_NYNORSK_MAP[label] || DISCOVERY_METHOD_NYNORSK_MAP[trimmed] || DISCOVERY_METHOD_NYNORSK_MAP[canonical] || label;
  }
  if (lang === 'en') {
    return DISCOVERY_METHOD_ENGLISH_MAP[canonical] || DISCOVERY_METHOD_ENGLISH_MAP[label] || DISCOVERY_METHOD_ENGLISH_MAP[trimmed] || canonical;
  }
  return canonical;
}

/**
 * Konverterer et eventuelt nynorsk eller engelsk metodenavn tilbake til kanonisk bokmål.
 * @param {string} label
 * @returns {string}
 */
export function discoveryMethodBokmalName(label) {
  if (!label) return '';
  const trimmed = String(label).trim();
  return DISCOVERY_METHOD_BOKMAL_MAP[label] || DISCOVERY_METHOD_BOKMAL_MAP[trimmed] || label;
}

/**
 * Gamle, kuraterte forkortelses-forslag (nøkla på value, inntil 5 tegn).
 * Blir ikkje lenger foreslått, men vert brukt til å kjenna att kortnamn som
 * eit tidlegare forslag har fylt inn, slik at «Foreslå forkortelser» kan
 * byta dei ut utan å overskriva kortnamn brukaren har skrive sjølv.
 */
const LEGACY_ACTIVITY_SHORT_SUGGESTIONS = {
  '': 'Ingen', '23': 'Stasj', '22': 'Rast', '24': 'Overf', '25': 'Nær',
  '32': 'Trekk', '52': 'Sang', '57': 'Svøm', '86': 'Hvil', '80': 'Drek',
  '85': 'Unge', '27': 'Lyd'
};

export const ACTIVITY_SHORT_MAX_DEFAULT = 3;
export const ACTIVITY_SHORT_MAX_LIMIT = 5;
const ACTIVITY_SHORT_MAX_KEY = 'activityShortMaxLen_v1';

function clampShortMax(n) {
  const v = parseInt(n, 10);
  if (!Number.isFinite(v)) return ACTIVITY_SHORT_MAX_DEFAULT;
  return Math.min(ACTIVITY_SHORT_MAX_LIMIT, Math.max(1, v));
}

/**
 * Foreslår kortnamn (alltid store bokstavar) for ein aktivitet.
 *
 * Grunnregel: Aktivitetar på eitt ord får berre 1 bokstav. Aktivitetar på
 * fleire ord får første bokstav frå kvart ord (delt på mellomrom og «/»,
 * komma og andre skiljeteikn vert ignorerte), avkorta til `maxLen`.
 *
 * Spesialreglar (overstyrer grunnregelen):
 * - «Trekkande mot <retning>»: «mot» vert utelate og heile retninga vert
 *   behalden (t.d. «TSA», «TNV»), avkorta til `maxLen`.
 * - «Lokkelyd, øvrige/andre lydar»: alltid «L».
 * - «Song/spel i hekketid og passande hekkebiotop»: «Song/spel» tel som eitt
 *   ord, slik at ein får «SIH» ved maks lengd 3.
 *
 * Grunnregelen gir elles «SSI» for «Song/spel, ikkje hekking» og «RIH» for
 * «Revir, ikkje hekking» ved maks lengd 3.
 *
 * @param {string} label - Visningsnamn (nynorsk eller bokmål) på aktiviteten.
 * @param {number|string} [maxLen=3] - Maks tal teikn (1–5).
 * @param {string} [value=''] - AO-aktivitetskode, brukt til sikrare treff på spesialreglar.
 * @returns {string}
 */
export function suggestActivityShort(label, maxLen = ACTIVITY_SHORT_MAX_DEFAULT, value = '') {
  const max = clampShortMax(maxLen);
  const text = String(label ?? '').trim();
  if (!text) return '';
  const code = String(value ?? '').trim();
  const upper = (str) => str.toLocaleUpperCase('nb');

  if (code === '27' || /^lokkelyd/i.test(text)) return 'L';

  const direction = text.match(/^trekk\S*\s+mot\s+(\S+)/i);
  if (direction) {
    const dir = direction[1].replace(/[^\p{L}]/gu, '');
    return upper('T' + dir).slice(0, max);
  }

  const letters = text
    .split(/[\s/]+/)
    .map((word) => (word.match(/\p{L}/u) || [''])[0])
    .filter(Boolean);

  if (code === '19' || /^(sang|song)\/(spill|spel)\s+i\s+hekketid/i.test(text)) {
    letters.splice(1, 1); // «Sang/spill» tel som eitt ord
  }

  if (letters.length === 0) return '';
  if (letters.length === 1) return upper(letters[0]);
  return upper(letters.join('')).slice(0, max);
}

/**
 * Er gjeldande kortnamn tomt eller eit tidlegare automatisk forslag (for ein
 * av maks lengdene 1–5, eller det gamle kuraterte forslaget)? Då kan eit nytt
 * forslag trygt byta det ut. Eigne kortnamn gir `false`.
 * @param {string} current
 * @param {string} label
 * @param {string} [value='']
 * @returns {boolean}
 */
export function isAutoSuggestedShort(current, label, value = '') {
  const cur = String(current ?? '').trim();
  if (!cur) return true;
  if (cur === LEGACY_ACTIVITY_SHORT_SUGGESTIONS[String(value ?? '')]) return true;
  for (let n = 1; n <= ACTIVITY_SHORT_MAX_LIMIT; n++) {
    if (suggestActivityShort(label, n, value) === cur) return true;
  }
  return false;
}

/** Les valt maks lengd (1–5) for «Foreslå forkortelser». Standard er 3. */
export function loadShortMaxLen() {
  try {
    return clampShortMax(localStorage.getItem(ACTIVITY_SHORT_MAX_KEY));
  } catch (e) {
    return ACTIVITY_SHORT_MAX_DEFAULT;
  }
}

/** Lagre valt maks lengd (1–5) for «Foreslå forkortelser». */
export function saveShortMaxLen(n) {
  try {
    localStorage.setItem(ACTIVITY_SHORT_MAX_KEY, String(clampShortMax(n)));
  } catch (e) {
    console.warn('Kunne ikke lagre maks lengde for forkortelser', e);
  }
}

const ACTIVITY_PILLS_MAMMALS_KEY = 'activityPills_mammals_v1';

export const DEFAULT_MAMMAL_ACTIVITY_PILLS = [
  { label: 'Svømmende', value: '57' },
  { label: 'Hvilende', value: '86' },
  { label: 'Næringssøkende', value: '25' },
  { label: 'Drektig hunn', value: '80' },
  { label: 'Hunn med unge(r)', value: '85' },
  { label: 'Lokkelyd, øvrige lyder', value: '27' }
];

export const MAX_ACTIVITY_PILLS = 20;
export const MAX_ACTIVITY_PILLS_PER_ROW = 10;

function activityPillsKey(speciesGroup = '8') {
  const gid = String(speciesGroup || '8').trim();
  if (gid === '8') return ACTIVITY_PILLS_KEY;
  if (gid === '11') return ACTIVITY_PILLS_MAMMALS_KEY;
  return `activityPills_group_${gid}_v1`;
}

export const ACTIVITY_ROW1_COUNT_PREFIX = 'ao_felt_act_row1_v1_';

export function loadActivityRow1Count(speciesGroup = '8') {
  const gid = String(speciesGroup || '8').trim();
  try {
    const raw = localStorage.getItem(`${ACTIVITY_ROW1_COUNT_PREFIX}${gid}`);
    if (raw === null || raw === '') return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

export function saveActivityRow1Count(count, speciesGroup = '8') {
  const gid = String(speciesGroup || '8').trim();
  const clean = Math.max(0, Math.round(Number(count) || 0));
  try {
    localStorage.setItem(`${ACTIVITY_ROW1_COUNT_PREFIX}${gid}`, String(clean));
  } catch {
    // Ignorer ved full lagring
  }
  return clean;
}

/**
 * Lagra konfigurasjon av aktivitetssnøggknappar (inntil 20 totalt, 10 per rad)
 * @param {Array<{label: string, value: string, short?: string}>} pills - Array av pill-objekt.
 *   `short` er valfritt kortnamn (maks 5 teikn) som visast på snøggknappen i staden for fullt namn.
 * @param {string|number} [speciesGroup='8'] - Artsgruppe ('8' = fugl, '11' = pattedyr)
 */
export function saveActivityPills(pills, speciesGroup = '8') {
  try {
    const config = {
      version: 1,
      pills: pills.slice(0, MAX_ACTIVITY_PILLS).map(p => {
        const pill = { label: p.label, value: p.value };
        const short = (p.short || '').trim().slice(0, 5);
        if (short) pill.short = short; // tomt kortnavn utelates → vis fullt navn
        return pill;
      })
    };
    localStorage.setItem(activityPillsKey(speciesGroup), JSON.stringify(config));
  } catch (e) {
    console.warn('Kunne ikke lagre aktivitetspills', e);
  }
}

/**
 * Lasta konfigurasjon av aktivitetssnøggknappar
 * @param {string|number} [speciesGroup='8'] - Artsgruppe-ID ('8' = fugl, '11' = pattedyr, m.fl.)
 * @param {Array<{label: string, value: string}>|null} [fallbackPills=null] - Standardpiller fra index.json for andre grupper
 * @returns {Array<{label: string, value: string, short?: string}>}
 */
export function loadActivityPills(speciesGroup = '8', fallbackPills = null) {
  const gid = String(speciesGroup || '8').trim();
  try {
    const raw = localStorage.getItem(activityPillsKey(gid));
    if (raw) {
      const config = JSON.parse(raw);
      if (config.version === 1 && Array.isArray(config.pills)) {
        return config.pills.slice(0, MAX_ACTIVITY_PILLS);
      }
    }
  } catch (e) {
    console.warn('Kunne ikke laste aktivitetspills', e);
  }

  if (gid === '11') {
    return (Array.isArray(fallbackPills) && fallbackPills.length ? fallbackPills : DEFAULT_MAMMAL_ACTIVITY_PILLS)
      .map(p => ({ ...p }));
  }

  if (gid !== '8') {
    return Array.isArray(fallbackPills) ? fallbackPills.map(p => ({ ...p })) : [];
  }

  // Migrer fra gammelt system (kun fugl)
  return migrateFromOldPillCount();
}

/**
 * Del ein flat liste med snøggknappar i to rader (Rad 1 og Rad 2), kvar avgrensa
 * til `maxPerRow`. Dersom `customRow1Count` manglar, får Rad 1 `Math.floor(n / 2)`
 * og Rad 2 resten (flest nedst, nærast tommelen).
 * @param {Array} pills
 * @param {number|null} [customRow1Count=null]
 * @param {number} [maxPerRow=MAX_ACTIVITY_PILLS_PER_ROW]
 * @returns {[Array, Array]}
 */
export function splitPillsIntoTwoRows(pills, customRow1Count = null, maxPerRow = MAX_ACTIVITY_PILLS_PER_ROW) {
  const list = Array.isArray(pills) ? pills.slice(0, MAX_ACTIVITY_PILLS) : [];
  const total = list.length;
  const minRow0 = Math.max(0, total - maxPerRow);
  const maxRow0 = Math.min(maxPerRow, total);
  const rawSplit = customRow1Count !== null && Number.isInteger(customRow1Count)
    ? customRow1Count
    : Math.floor(total / 2);
  const split = Math.min(maxRow0, Math.max(minRow0, rawSplit));
  return [list.slice(0, split), list.slice(split)];
}

export const STAGE_PILLS_KEY_PREFIX = 'stagePills_group_';
export const STAGE_ROW1_COUNT_PREFIX = 'ao_felt_stage_row1_v1_';

export const DEFAULT_PLANT_STAGE_PILLS = [
  { label: 'Knoppskyting', value: '35' },
  { label: 'Fullt utviklede blad', value: '36' },
  { label: 'Blomsterknopper', value: '37' },
  { label: 'Blomstring', value: '38' },
  { label: 'Avblomstret', value: '39' },
  { label: 'I frukt', value: '40' },
];

function stagePillsKey(speciesGroup = '1') {
  const gid = String(speciesGroup || '1').trim();
  return `${STAGE_PILLS_KEY_PREFIX}${gid}_v1`;
}

export function loadStageRow1Count(speciesGroup = '1') {
  const gid = String(speciesGroup || '1').trim();
  try {
    const raw = localStorage.getItem(`${STAGE_ROW1_COUNT_PREFIX}${gid}`);
    if (raw === null || raw === '') return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

export function saveStageRow1Count(count, speciesGroup = '1') {
  const gid = String(speciesGroup || '1').trim();
  const clean = Math.max(0, Math.round(Number(count) || 0));
  try {
    localStorage.setItem(`${STAGE_ROW1_COUNT_PREFIX}${gid}`, String(clean));
  } catch {
    // Ignorer ved full lagring
  }
  return clean;
}

/**
 * Lagra konfigurasjon av snøggknappar for livsstadium (inntil 20 totalt, 10 per rad).
 * `label` er alltid kanonisk bokmålsnamn frå `gruppe_<id>.json` slik at
 * lagring og eksport til Artsobservasjoner vert rett.
 * @param {Array<{label: string, value: string, short?: string}>} pills
 * @param {string|number} [speciesGroup='1']
 */
export function saveStagePills(pills, speciesGroup = '1') {
  try {
    const config = {
      version: 1,
      pills: (Array.isArray(pills) ? pills : []).slice(0, MAX_ACTIVITY_PILLS).map((p) => {
        const pill = { label: ageBokmalName(p.label || ''), value: String(p.value ?? '') };
        const short = (p.short || '').trim().slice(0, ACTIVITY_SHORT_MAX_LIMIT);
        if (short) pill.short = short;
        return pill;
      }),
    };
    localStorage.setItem(stagePillsKey(speciesGroup), JSON.stringify(config));
  } catch (e) {
    console.warn('Kunne ikke lagre livsstadium-knapper', e);
  }
}

/**
 * Lasta konfigurasjon av snøggknappar for livsstadium.
 * @param {string|number} [speciesGroup='1']
 * @param {Array<{label: string, value: string, short?: string}>|null} [fallbackPills=null]
 * @returns {Array<{label: string, value: string, short?: string}>}
 */
export function loadStagePills(speciesGroup = '1', fallbackPills = null) {
  const gid = String(speciesGroup || '1').trim();
  try {
    const raw = localStorage.getItem(stagePillsKey(gid));
    if (raw) {
      const config = JSON.parse(raw);
      if (config.version === 1 && Array.isArray(config.pills)) {
        return config.pills.slice(0, MAX_ACTIVITY_PILLS).map((p) => ({
          ...p,
          label: ageBokmalName(p.label || ''),
        }));
      }
    }
  } catch (e) {
    console.warn('Kunne ikke laste livsstadium-knapper', e);
  }
  if (gid === '1') {
    return (Array.isArray(fallbackPills) && fallbackPills.length ? fallbackPills : DEFAULT_PLANT_STAGE_PILLS)
      .map((p) => ({ ...p }));
  }
  return Array.isArray(fallbackPills) ? fallbackPills.map((p) => ({ ...p })) : [];
}

/**
 * Foreslår kortnamn (store bokstavar) for eit livsstadium.
 * Fleire ord: forbokstav frå kvart ord (t.d. «Fullt utvikla blad» → «FUB»).
 * Eitt ord: første `maxLen` bokstavar (t.d. «Blomstring» → «BLO») for å unngå kollisjonar.
 * @param {string} label
 * @param {number|string} [maxLen=3]
 * @returns {string}
 */
export function suggestStageShort(label, maxLen = ACTIVITY_SHORT_MAX_DEFAULT) {
  const max = clampShortMax(maxLen);
  const text = String(label ?? '').trim();
  if (!text) return '';
  const upper = (str) => str.toLocaleUpperCase('nb');
  const words = text
    .split(/[\s/]+/)
    .map((w) => w.replace(/[^\p{L}]/gu, ''))
    .filter(Boolean);
  if (words.length === 0) return '';
  if (words.length === 1) return upper(words[0]).slice(0, max);
  return upper(words.map((w) => w[0]).join('')).slice(0, max);
}

/**
 * Er gjeldande kortnamn for livsstadium tomt eller eit tidlegare automatisk forslag?
 * @param {string} current
 * @param {string} label
 * @returns {boolean}
 */
export function isAutoSuggestedStageShort(current, label) {
  const cur = String(current ?? '').trim();
  if (!cur) return true;
  for (let n = 1; n <= ACTIVITY_SHORT_MAX_LIMIT; n++) {
    if (suggestStageShort(label, n) === cur) return true;
  }
  return false;
}

/**
 * Migrer fra gammelt activityPillCount til nytt system
 * @returns {Array<{label: string, value: string}>}
 */
function migrateFromOldPillCount() {
  const oldCount = localStorage.getItem('activityPillCount');

  // Standard pills (matching observation-commit.js hardkoded array)
  const defaultPills = [
    { label: 'Stasjonær', value: '23' },
    { label: 'Rastende', value: '22' },
    { label: 'Overflygende', value: '24' },
    { label: 'Næringssøkende', value: '25' },
    { label: 'Trekkende', value: '32' },
    { label: 'Sang/spill', value: '52' }
  ];

  if (oldCount) {
    const count = parseInt(oldCount, 10);
    if (count >= 1 && count <= 6) {
      return defaultPills.slice(0, count);
    }
  }

  // Standard for heilt nye brukarar: 6 første (to rader med siderulling synlege frå start)
  return defaultPills.slice(0, 6);
}

/**
 * Lagre siste kjente brukerposisjon til localStorage.
 * Lagrer kun gyldige posisjoner som ikke er merket som fallback.
 * @param {Object} pos - { lat, lon, accuracy }
 * @returns {boolean}
 */
export function saveLastKnownPosition(pos) {
  if (!pos || typeof pos !== 'object') return false;
  if (pos.isFallback) return false;
  const lat = Number(pos.lat);
  const lon = Number(pos.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;

  try {
    const payload = {
      lat,
      lon,
      accuracy: typeof pos.accuracy === 'number' && Number.isFinite(pos.accuracy) ? pos.accuracy : null,
      timestamp: Date.now(),
    };
    window.localStorage.setItem(LAST_KNOWN_POSITION_KEY, JSON.stringify(payload));
    return true;
  } catch (e) {
    console.warn('Kunne ikke lagre siste kjente posisjon til localStorage', e);
    return false;
  }
}

/**
 * Fjern lagret brukerposisjon når brukeren nekter posisjonstilgang i nettleseren,
 * slik at gammel posisjon ikke blir stående og ser ut som fersk GPS.
 */
export function clearLastKnownPosition() {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(LAST_KNOWN_POSITION_KEY);
  } catch (_) {}
  try {
    const rawMapData = window.localStorage.getItem('mapData');
    if (rawMapData) {
      const parsed = JSON.parse(rawMapData);
      if (parsed && parsed.userPosition) {
        delete parsed.userPosition;
        window.localStorage.setItem('mapData', JSON.stringify(parsed));
      }
    }
  } catch (_) {}
}

/**
 * Hent siste kjente brukerposisjon fra localStorage.
 * Returnerer null dersom ingen gyldig posisjon er lagret.
 * @returns {{lat: number, lon: number, accuracy: number|null, timestamp: number|null}|null}
 */
export function loadLastKnownPosition() {
  if (typeof window === 'undefined' || !window.localStorage) return null;

  try {
    const raw = window.localStorage.getItem(LAST_KNOWN_POSITION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const lat = Number(parsed.lat);
        const lon = Number(parsed.lon);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          return {
            lat,
            lon,
            accuracy: typeof parsed.accuracy === 'number' && Number.isFinite(parsed.accuracy) ? parsed.accuracy : null,
            timestamp: parsed.timestamp || null,
          };
        }
      }
    }
  } catch (e) {
    console.warn('Kunne ikke lese siste kjente posisjon fra localStorage', e);
  }

  // Backup-sjekk fra mapData dersom nøkkelen ikke finnes ennå
  try {
    const rawMapData = window.localStorage.getItem('mapData');
    if (rawMapData) {
      const md = JSON.parse(rawMapData);
      if (md && md.userPosition && !md.userPosition.isFallback) {
        const lat = Number(md.userPosition.lat);
        const lon = Number(md.userPosition.lon);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          return {
            lat,
            lon,
            accuracy: typeof md.userPosition.accuracy === 'number' ? md.userPosition.accuracy : null,
            timestamp: null,
          };
        }
      }
    }
  } catch (_) {}

  return null;
}

// Hvor lenge en lagret "gjeldende lokasjon" regnes som fersk (se
// saveCurrentPlace/loadCurrentPlace). Lang nok til å dekke en vanlig økt i
// felt med et par refresher innimellom, kort nok til at en lokasjon fra en
// tidligere feltdag ikke dukker opp uoppfordret neste gang appen åpnes.
export const CURRENT_PLACE_TTL = 6 * 60 * 60 * 1000; // 6 timer

/**
 * Lagra kva lokalitet brukaren har valt akkurat no, felles på tvers av alle
 * artsgrupper (fugl og andre grupper), uavhengig av om det allereie ligg ei
 * observasjon på lokaliteten i arbeidslista.
 *
 * `isMine` og `isPrivate` blir lagra både på toppnivå og i `coords` (når
 * koordinatar finst), slik at byte til ei artsgruppe som krev privat lokalitet
 * kan avgjera om lokaliteten skal haldast eller nullstillast — sjølv utan GPS
 * eller koordinatobjekt.
 *
 * @param {string} placeName
 * @param {string|number|null} [placeId=null]
 * @param {object|null} [placeCoords=null]
 * @param {{isMine?: boolean, isPrivate?: boolean}|null} [options=null]
 * @returns {boolean}
 */
export function saveCurrentPlace(placeName, placeId = null, placeCoords = null, options = null) {
  const name = typeof placeName === 'string' ? placeName.trim() : '';
  if (!name) return false;

  try {
    const payload = { placeName: name, placeId: placeId ?? null, timestamp: Date.now() };
    const optMine = options && typeof options.isMine === 'boolean' ? options.isMine : undefined;
    const optPriv = options && typeof options.isPrivate === 'boolean' ? options.isPrivate : undefined;
    const coordMine = placeCoords && typeof placeCoords.isMine === 'boolean' ? placeCoords.isMine : undefined;
    const coordPriv = placeCoords && typeof placeCoords.isPrivate === 'boolean' ? placeCoords.isPrivate : undefined;

    const isMine = optMine !== undefined ? optMine : coordMine;
    const isPrivate = optPriv !== undefined
      ? optPriv
      : (coordPriv !== undefined ? coordPriv : (isMine === true ? true : undefined));

    if (typeof isMine === 'boolean') payload.isMine = isMine;
    if (typeof isPrivate === 'boolean') payload.isPrivate = isPrivate;

    if (
      placeCoords &&
      typeof placeCoords === 'object' &&
      Number.isFinite(Number(placeCoords.lat)) &&
      Number.isFinite(Number(placeCoords.lon))
    ) {
      const coords = {
        lat: Number(placeCoords.lat),
        lon: Number(placeCoords.lon),
      };
      if (Number.isFinite(Number(placeCoords.acc)) && Number(placeCoords.acc) > 0) {
        coords.acc = Number(placeCoords.acc);
      }
      if (Array.isArray(placeCoords.polygon) && placeCoords.polygon.length >= 3) {
        coords.polygon = placeCoords.polygon;
      }
      if (typeof isMine === 'boolean') {
        coords.isMine = isMine;
      }
      if (typeof isPrivate === 'boolean') {
        coords.isPrivate = isPrivate;
      }
      if (typeof placeCoords.isSuper === 'boolean') {
        coords.isSuper = placeCoords.isSuper;
      }
      if (typeof placeCoords.municipality === 'string' && placeCoords.municipality.trim()) {
        coords.municipality = placeCoords.municipality.trim();
      }
      if (typeof placeCoords.county === 'string' && placeCoords.county.trim()) {
        coords.county = placeCoords.county.trim();
      }
      payload.coords = coords;
    }
    window.localStorage.setItem(CURRENT_PLACE_KEY, JSON.stringify(payload));
    // Rydd bort gammal separat nøkkel slik at éi felles kjelde alltid gjeld
    try { window.localStorage.removeItem(CURRENT_PRIVATE_PLACE_KEY); } catch (_) {}
    return true;
  } catch (e) {
    console.warn('Kunne ikkje lagra gjeldande lokalitet til localStorage', e);
    return false;
  }
}

/**
 * Fjern lagra «gjeldande lokalitet» (t.d. når brukaren tømmer feltet aktivt
 * eller byter frå ålmenn lokalitet til ei artsgruppe som krev privat lokalitet).
 * Skriv ein tidsstempla nullstillingsmarkør slik at fallbacks ikkje vekkjer til
 * live ein gammal lokalitet frå siste observasjon ved byte tilbake.
 */
export function clearCurrentPlace() {
  try {
    window.localStorage.setItem(
      CURRENT_PLACE_KEY,
      JSON.stringify({ cleared: true, timestamp: Date.now() })
    );
    window.localStorage.removeItem(CURRENT_PRIVATE_PLACE_KEY);
  } catch (_) {}
}

/**
 * Returnerer true dersom gjeldande lokalitet vart aktivt nullstilt innanfor
 * CURRENT_PLACE_TTL (t.d. ved byte frå ålmenn lokalitet til artsgruppe som
 * krev privat lokalitet, eller når brukaren tømde lokalitetsfeltet).
 * @returns {boolean}
 */
export function isCurrentPlaceCleared() {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    const raw = window.localStorage.getItem(CURRENT_PLACE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || parsed.cleared !== true) return false;
    return typeof parsed.timestamp === 'number' && Date.now() - parsed.timestamp <= CURRENT_PLACE_TTL;
  } catch (_) {
    return false;
  }
}

function parseStoredPlacePayload(parsed, { forcePrivate = false } = {}) {
  if (!parsed || typeof parsed !== 'object' || parsed.cleared === true) return null;
  const name = typeof parsed.placeName === 'string' ? parsed.placeName.trim() : '';
  if (!name) return null;
  if (typeof parsed.timestamp !== 'number' || Date.now() - parsed.timestamp > CURRENT_PLACE_TTL) return null;

  const isMine = forcePrivate
    ? true
    : (typeof parsed.isMine === 'boolean'
        ? parsed.isMine
        : (typeof parsed.coords?.isMine === 'boolean' ? parsed.coords.isMine : undefined));
  const isPrivate = forcePrivate
    ? true
    : (typeof parsed.isPrivate === 'boolean'
        ? parsed.isPrivate
        : (typeof parsed.coords?.isPrivate === 'boolean' ? parsed.coords.isPrivate : undefined));

  const res = {
    placeName: name,
    placeId: parsed.placeId ?? null,
    ...(typeof isMine === 'boolean' ? { isMine } : {}),
    ...(typeof isPrivate === 'boolean' ? { isPrivate } : {}),
  };

  if (
    parsed.coords &&
    typeof parsed.coords === 'object' &&
    Number.isFinite(Number(parsed.coords.lat)) &&
    Number.isFinite(Number(parsed.coords.lon))
  ) {
    res.coords = {
      lat: Number(parsed.coords.lat),
      lon: Number(parsed.coords.lon),
      ...(Number.isFinite(Number(parsed.coords.acc)) && Number(parsed.coords.acc) > 0
        ? { acc: Number(parsed.coords.acc) }
        : {}),
      ...(Array.isArray(parsed.coords.polygon) && parsed.coords.polygon.length >= 3
        ? { polygon: parsed.coords.polygon }
        : {}),
      ...(typeof isMine === 'boolean' ? { isMine } : {}),
      ...(typeof isPrivate === 'boolean' ? { isPrivate } : {}),
      ...(typeof parsed.coords.isSuper === 'boolean' ? { isSuper: parsed.coords.isSuper } : {}),
      ...(typeof parsed.coords.municipality === 'string' && parsed.coords.municipality.trim()
        ? { municipality: parsed.coords.municipality.trim() }
        : {}),
      ...(typeof parsed.coords.county === 'string' && parsed.coords.county.trim()
        ? { county: parsed.coords.county.trim() }
        : {}),
    };
  }
  return res;
}

/**
 * Hent felles sist lagra «gjeldande lokalitet», eller null dersom ingen finst,
 * lokaliteten er nullstilt, eller ho er eldre enn CURRENT_PLACE_TTL.
 * @returns {{placeName: string, placeId: string|number|null, isMine?: boolean, isPrivate?: boolean, coords?: {lat: number, lon: number, acc?: number, polygon?: Array, isMine?: boolean, isPrivate?: boolean, isSuper?: boolean}}|null}
 */
export function loadCurrentPlace() {
  if (typeof window === 'undefined' || !window.localStorage) return null;

  try {
    const raw = window.localStorage.getItem(CURRENT_PLACE_KEY);
    if (raw) {
      return parseStoredPlacePayload(JSON.parse(raw));
    }
    // Migrerings-fallback dersom ein tidlegare versjon berre skreiv til gammal nøkkel
    const legacyRaw = window.localStorage.getItem(CURRENT_PRIVATE_PLACE_KEY);
    if (legacyRaw) {
      return parseStoredPlacePayload(JSON.parse(legacyRaw), { forcePrivate: true });
    }
    return null;
  } catch (e) {
    console.warn('Kunne ikkje lesa gjeldande lokalitet frå localStorage', e);
    return null;
  }
}

const CURRENT_PRIVATE_PLACE_KEY = 'current_private_place_v1';

/**
 * Avgjer om ein vald lokalitet er ein privat lokalitet som kan behaldast ved
 * byte til ei artsgruppe som krev privat lokalitet (alle grupper utanom fugl).
 *
 * @param {object|null} place - Lokalitetsobjekt (t.d. frå loadCurrentPlace())
 * @param {Iterable<string|number>|Set<string>|null} [ownPrivateSiteIds=null] - Kjende ID-ar for brukaren sine eigne private lokalitetar
 * @returns {boolean}
 */
export function isPrivatePlace(place, ownPrivateSiteIds = null) {
  if (!place || typeof place !== 'object') return false;
  const name = typeof place.placeName === 'string' ? place.placeName.trim() : '';
  if (!name) return false;

  const isMine = typeof place.isMine === 'boolean'
    ? place.isMine
    : (typeof place.coords?.isMine === 'boolean' ? place.coords.isMine : undefined);
  const isPrivate = typeof place.isPrivate === 'boolean'
    ? place.isPrivate
    : (typeof place.coords?.isPrivate === 'boolean' ? place.coords.isPrivate : undefined);

  if (isMine === true) return true;

  // Nyoppretta lokalitet lokalt (negativ mellombels ID) er alltid eigen privat lokalitet
  const numId = place.placeId != null && place.placeId !== '' ? Number(place.placeId) : NaN;
  if (Number.isFinite(numId) && numId < 0) return true;

  // Slå opp mot cacha liste over brukaren sine eigne private lokalitetar
  if (place.placeId != null && place.placeId !== '' && ownPrivateSiteIds) {
    const targetId = String(place.placeId);
    const idSet = ownPrivateSiteIds instanceof Set
      ? ownPrivateSiteIds
      : new Set(Array.from(ownPrivateSiteIds, (id) => String(id)));
    if (idSet.has(targetId)) return true;
  }

  // Eksplisitt merkt privat (og ikkje eksplisitt «andres» via isMine: false)
  if (isPrivate === true && isMine !== false) return true;

  return false;
}

/**
 * Hent felles vald lokalitet for ei gitt artsgruppe etter hovudregelen:
 * - Fugl ('8'): behald alltid gjeldande lokalitet (både ålmenn og privat).
 * - Andre artsgrupper (krev privat lokalitet):
 *   - Behald gjeldande lokalitet uendra dersom ho er privat.
 *   - Nullstill lokalitetsvalet dersom gjeldande lokalitet er ålmenn (grøn)
 *     eller ikkje privat, slik at ingen lokalitet er vald i GUI før brukaren
 *     vel ein privat lokalitet.
 *
 * @param {string|number} [speciesGroupId='8']
 * @param {Iterable<string|number>|Set<string>|null} [ownPrivateSiteIds=null]
 * @returns {{ place: object|null, cleared: boolean }}
 */
export function resolveCurrentPlaceForSpeciesGroup(speciesGroupId = '8', ownPrivateSiteIds = null) {
  const gid = String(speciesGroupId || '8').trim() || '8';
  const current = loadCurrentPlace();
  if (!current) {
    return { place: null, cleared: false };
  }
  if (gid === '8') {
    return { place: current, cleared: false };
  }
  if (isPrivatePlace(current, ownPrivateSiteIds)) {
    return { place: current, cleared: false };
  }
  clearCurrentPlace();
  return { place: null, cleared: true };
}

/**
 * Bakoverkompatibel wrapper: lagrar no til den felles lokalitetsnøkkelen
 * (`current_place_v1`) med privat-flagg slik at same private lokalitet blir
 * med vidare ved byte tilbake til fugl eller andre artsgrupper.
 * @param {string} placeName
 * @param {string|number|null} [placeId=null]
 * @param {object|null} [placeCoords=null]
 * @returns {boolean}
 */
export function saveCurrentPrivatePlace(placeName, placeId = null, placeCoords = null) {
  return saveCurrentPlace(placeName, placeId, placeCoords, { isMine: true, isPrivate: true });
}

/**
 * Bakoverkompatibel wrapper: tømmer felles vald lokalitet.
 */
export function clearCurrentPrivatePlace() {
  clearCurrentPlace();
}

/**
 * Bakoverkompatibel wrapper: hentar felles vald lokalitet berre dersom ho er
 * ein privat lokalitet (returnerer null for ålmenne lokalitetar utan å sletta).
 * @param {Iterable<string|number>|Set<string>|null} [ownPrivateSiteIds=null]
 * @returns {object|null}
 */
export function loadCurrentPrivatePlace(ownPrivateSiteIds = null) {
  const current = loadCurrentPlace();
  if (!current || !isPrivatePlace(current, ownPrivateSiteIds)) return null;
  return current;
}


